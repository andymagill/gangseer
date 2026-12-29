// Checks every kind of page against the WCAG 2.2 A and AA rules that can be tested automatically.
// Keyboard use, screen readers and contrast in context still need a person: docs/setup.md says how.
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, inject, it, vi } from "vite-plus/test";
import { html } from "../src/html.ts";
import { layout } from "../src/layout.ts";
import { openAddresses } from "../src/open/pages.ts";
import styles from "../src/site.css?raw";
import { tagCard } from "../src/tag-card.ts";
import {
	madeUpBoardSettings,
	madeUpStatusSettings,
	madeUpVisitorSettings,
	saveSettings,
} from "./made-up.ts";

const db = env.DB;
const site = "https://gangseer.example";
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.
const today = Math.floor(Date.now() / 86_400_000);

function isFetcher(value: unknown): value is Fetcher {
	return typeof value === "object" && value !== null && "fetch" in value;
}

/** Runs axe-core in Node. vitest.config.ts adds it for the tests only, so Env doesn't name it. */
function findChecker(): Fetcher {
	const binding = "ACCESSIBILITY" in env ? env.ACCESSIBILITY : undefined;
	if (!isFetcher(binding)) {
		throw new Error("vitest.config.ts must add the ACCESSIBILITY binding");
	}
	return binding;
}

const checker = findChecker();

let reviewCookie = "";

function send(path: string, init: RequestInit = {}): Promise<Response> {
	return exports.default.fetch(new Request(site + path, { redirect: "manual", ...init }));
}

function post(path: string, fields: Record<string, string>, cookie = ""): Promise<Response> {
	return send(path, {
		method: "POST",
		body: new URLSearchParams(fields),
		headers: { Origin: site, Cookie: cookie, "CF-Connecting-IP": "203.0.113.5" },
	});
}

/** What axe-core finds wrong with the page, one line for each problem. */
async function problemsIn(response: Response, path: string): Promise<Array<string>> {
	expect(response.headers.get("Content-Type"), path).toBe("text/html; charset=utf-8");
	const answer = await checker.fetch("https://checker.example/", {
		method: "POST",
		body: await response.text(),
		headers: { "X-Address": site + path },
	});
	return await answer.json<Array<string>>();
}

async function expectNoProblems(response: Response, path: string): Promise<void> {
	expect(await problemsIn(response, path), path).toEqual([]);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const statements = [
		`INSERT INTO settings VALUES ('second_hand_shown_for_days', 1000),
			('submissions_waiting', 50), ('reports_waiting', 50), ('highlight_days', 9),
			('highlight_places', 2), ('highlight_quiet_places', 1), ('highlight_min_listings', 1),
			('highlight_listings_weight', 3), ('highlight_visits_weight', 4), ('tag_min_listings', 2)`,
		`INSERT INTO sources (id, name, credit_text, can_display) VALUES
			(1, 'Suggestion form', NULL, 1), (2, 'Open list', 'Links from the Open list', 1)`,
		`INSERT INTO tags (tag, label, group_name) VALUES
			('co-op', 'Co-op', 'Play style'), ('retro', 'Retro', 'Focus'), ('indie', 'Indie', 'Focus')`,
		`INSERT INTO communities (id, url, url_key, name, summary, type, language, region, evidence,
			status, members, posts_total, last_post_day, last_checked_at) VALUES
			(1, 'https://harbor.example/', 'harbor.example', 'Pixel Harbor', 'Old boats, old games.',
				'retro', 'pt-BR', 'BR', 'measured', 'listed', 1234, 5600, ${today - 3}, unixepoch()),
			(2, 'https://lantern.example/', 'lantern.example', 'ランタン広場', 'Strategy by night.',
				'genre', 'ja', 'JP', 'measured', 'listed', NULL, NULL, NULL, NULL),
			(3, 'https://souk.example/', 'souk.example', 'سوق الألعاب', NULL, 'regional', 'ar', 'EG',
				'measured', 'listed', 88, 900, ${today - 200}, unixepoch())`,
		`INSERT INTO communities (id, url, url_key, name, type, language, evidence, status) VALUES
			(11, 'https://chat.example/raiders', 'chat.example/raiders', 'Moonlit Raiders', 'clan',
				'de', 'second-hand', 'listed')`,
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES
			(11, 1, 'link', ${today - 2}), (3, 1, 'link', ${today - 5})`,
		`INSERT INTO community_links (community_id, url, kind, source_id) VALUES
			(1, 'https://wiki.harbor.example', 'wiki', 2)`,
		"INSERT INTO games (id, name) VALUES (1, 'Mudlark')",
		"INSERT INTO community_games VALUES (1, 1)",
		"INSERT INTO community_tags VALUES (1, 'co-op'), (1, 'retro'), (2, 'co-op'), (2, 'indie')",
		`INSERT INTO history (community_id, day, posts_total) VALUES
			(1, ${today - 50}, 4000), (1, ${today - 20}, 5000), (1, ${today}, 5600)`,
		`INSERT INTO candidates (id, url, url_key, name, source_id, found_from, found_at) VALUES
			(1, 'https://tin.example/', 'tin.example', 'Tin Lantern', 1, NULL, unixepoch() - 86400),
			(2, NULL, NULL, 'Whisper Den', 2, 1, unixepoch()),
			(3, 'https://drum.example/', 'drum.example', 'Drum Circle', 2, NULL, unixepoch()),
			(4, 'https://quiet.example/', 'quiet.example', 'Quiet Corner', 2, NULL, unixepoch())`,
		`INSERT INTO prepared_finds (candidate_id, advice, reason, summary, type, language, region,
			tags) VALUES (1, 'approved', 'Several games, and a post today.', 'Lamps and games.',
			'retro', 'de', 'AT', '["retro"]')`,
		`INSERT INTO find_tags (candidate_id, tag, basis)
			VALUES (1, 'co-op', '{"description":true,"sections":3}')`,
		`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages, latest_day, filtered_at)
			VALUES (4, unixepoch(), 'drop', 'quiet', 2, ${today - 400}, unixepoch())`,
		"INSERT INTO reports (community_id, problem, note) VALUES (3, 'gone', 'It has closed.')",
		"UPDATE communities SET founded_year = 1990 + id WHERE id < 4",
		`INSERT INTO board_holds (id, community_id, change, day, was, became, decision, decided_at)
			VALUES (1, 2, 'posts', ${today - 9}, 30, 4000, NULL, NULL),
			(2, 3, 'founded', ${today - 9}, 2004, 1993, 'real', unixepoch())`,
		`INSERT INTO board_numbers (community_id, day, liveliness, hidden_gems, growing,
			longest_running, posts_per_day, intensity, steady_weeks, posts_recent, posts_before,
			posts_hold, founded_hold) VALUES
			(1, ${today}, 3, 3, 3, 1991, 20, 48, 8, 560, 400, NULL, NULL),
			(2, ${today}, 2, 2, 2, NULL, 9, 30, 8, 240, 10, 1, NULL),
			(3, ${today}, 1, 1, NULL, 1993, 0.5, 17, 6, 14, 15, NULL, 2)`,
	];
	await db.batch(statements.map((sql) => db.prepare(sql)));
	await saveSettings(madeUpBoardSettings);
	const signedIn = await post("/review/sign-in", { key });
	reviewCookie = signedIn.headers.get("Set-Cookie")?.split(";")[0] ?? "";
	// A decision, so that the page of decisions has one to show.
	const decided = await post("/review/finds/3", { reason: "shop" }, reviewCookie);
	expect(decided.status).toBeLessThan(400);
	// The others straight in the database, so that the page shows each kind.
	await db.batch(
		[
			`INSERT INTO candidates (id, url, url_key, name, source_id, found_at, decision, decided_at)
				VALUES (5, 'https://fern.example/', 'fern.example', 'Fern Hall', 2, 0, 'approved', 1),
				(6, 'https://moss.example/', 'moss.example', '苔の間', 2, 0, 'parked', 1),
				(7, 'https://dusk.example/', 'dusk.example', NULL, 2, 0, 'adult', 1)`,
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages)
				VALUES (5, 1, 'drop', 'quiet', 2)`,
			"INSERT INTO removals (url_key, status) VALUES ('gone.example', 'approved')",
			`INSERT INTO decisions (candidate_id, removal_key, decision, suggested) VALUES
				(5, NULL, 'approved', 'multi'), (6, NULL, 'parked', 'single'), (7, NULL, 'adult', NULL),
				(4, NULL, 'undone', 'unclear'), (NULL, 'gone.example', 'approved', NULL)`,
			// An approval that can be edited, found by a search on the second day of 1970.
			`INSERT INTO communities (id, url, url_key, name, language, evidence, status) VALUES
				(22, 'https://reed.example/', 'reed.example', '葦の舟', 'ja', 'measured', 'listed')`,
			`INSERT INTO discovery_sources (source_id, reader, address, requests_per_day, pages_per_lane,
				repeat_days, failures, problem, retry_day)
				VALUES (2, 'links', 'https://list.example/', 9, 9, 9, 1, 'busy', 99999)`,
			"INSERT INTO lanes (id, source_id, phrase, language) VALUES (1, 2, 'teapots', 'ja')",
			"INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES (1, 0, 5, 1)",
			`INSERT INTO candidates (id, url, url_key, name, source_id, lane_id, found_from, found_at,
				decision, decided_at, community_id) VALUES
				(8, 'https://reed.example/', 'reed.example', '葦の舟', 2, 1, 1, 90000, 'approved', 1, 22)`,
			"INSERT INTO decisions (candidate_id, decision) VALUES (8, 'approved')",
			"INSERT INTO crawl_days VALUES (1, 9, 8, 2, 1, 40, 5000000, 9, 9)",
			`INSERT INTO checks (community_id, failures, problem, retry_day, moved_to)
				VALUES (1, 3, 'moved', 99999, 'https://pier.example/')`,
			// One join that can be undone, one that can't while the first holds, and one that was.
			`INSERT INTO communities (id, url, url_key, name, language, evidence, status) VALUES
				(21, 'https://attic.example/', 'attic.example', '屋根裏', 'ja', 'measured', 'hidden')`,
			`INSERT INTO joins (into_id, candidate_id, community_id, status_was, added, joined_at,
				undone_at) VALUES (21, 7, NULL, NULL, '[]', 1700000000, NULL),
				(1, NULL, 21, 'listed', '[]', 1700100000, NULL),
				(2, 6, NULL, NULL, '[]', 1700200000, 1700300000)`,
		].map((sql) => db.prepare(sql)),
	);
	await saveSettings(madeUpStatusSettings);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("accessibility", () => {
	it.each([...openAddresses, "/report?address=https%3A%2F%2Fharbor.example%2F"])(
		"of the open page %s",
		async (path) => {
			await expectNoProblems(await send(path), path);
		},
	);

	it("of the page that isn't found", async () => {
		const response = await send("/nowhere");
		expect(response.status).toBe(404);
		await expectNoProblems(response, "/nowhere");
	});

	it.each([
		["/communities", "a list"],
		["/communities?tag=retro&sort=name", "a filtered list"],
		["/communities?q=nothing+like+this", "an empty list"],
		["/communities?evidence=second-hand", "the second-hand groups"],
		["/communities/1", "a community with readings"],
		["/communities/2", "a community without readings"],
		["/communities/3", "a community with a status"],
		["/communities/11", "a second-hand group"],
		["/communities/boards/liveliness", "a leaderboard"],
		["/communities/boards/hidden-gems", "a leaderboard by size"],
		["/communities/boards/longest-running", "a leaderboard by age"],
		["/communities/boards/growing", "a leaderboard with too few to rank"],
		["/communities/boards/liveliness?tag=retro", "a leaderboard with a limit"],
	])("of %s (%s)", async (path) => {
		const response = await send(path);
		expect(response.status, path).toBe(200);
		await expectNoProblems(response, path);
	});

	it("covers a status", async () => {
		for (const path of ["/communities", "/communities/3"]) {
			expect(await (await send(path)).text(), path).toContain("Status: <strong>Dormant</strong>");
		}
	});

	it("covers the tags that the list points out", async () => {
		expect(await (await send("/communities")).text()).toContain("Worth a look");
	});

	it("covers leaderboards with and without a ranking", async () => {
		const ranking = await (await send("/communities/boards/liveliness")).text();
		expect(ranking).toContain("سوق الألعاب");
		expect(await (await send("/communities/boards/growing")).text()).toContain("Too few to rank");
	});

	it.each([
		["/submit", { address: "not an address" }, 422],
		["/submit", { address: "https://tin.example/" }, 409],
		["/report", { address: "not an address", note: "" }, 422],
		["/report", { address: "https://harbor.example/", problem: "wrong", note: "Old name." }, 200],
	])("of the answer to %s with %o", async (path, fields, status) => {
		const response = await post(path, fields);
		expect(response.status).toBe(status);
		await expectNoProblems(response, path);
	});

	it("of the page after a suggestion", async () => {
		// The form asks Cloudflare's name service whether the domain exists.
		vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ Status: 0 }));
		const response = await post("/submit", { address: "https://new.example/", name: "New" });
		expect(response.status).toBe(200);
		await expectNoProblems(response, "/submit");
	});

	it.each([
		"/review",
		"/review/finds/1",
		"/review/finds/2",
		"/review/reports",
		"/review/decisions",
		"/review/filtered",
		"/review/tags",
		"/review/tags/co-op",
		"/review/tags/retro",
		"/review/finds/1?tag=retro",
		"/review/boards",
		"/review/crawler",
		"/review/crawler/1970-01-02",
		"/review/crawler/1970-01-03",
		"/review/finds/8",
		"/review/join?find=1",
		"/review/join?find=1&q=harbor",
		"/review/join?find=1&q=nothing+like+this",
		"/review/join?find=2",
		"/review/join?listing=1&q=a",
		"/review/join?listing=3",
		"/review/join?listing=21",
		"/review/listings",
		"/review/listings?q=a",
	])("of the review page %s", async (path) => {
		const response = await send(path, { headers: { Cookie: reviewCookie } });
		expect(response.status, path).toBe(200);
		await expectNoProblems(response, path);
	});

	it("covers every kind of decision", async () => {
		const response = await send("/review/decisions", { headers: { Cookie: reviewCookie } });
		const page = await response.text();
		for (const kind of ["approved", "parked", "rejected", "adult", "undone"]) {
			expect(page).toContain(`class="made made-${kind}"`);
		}
		expect(page).toContain("Taken down after a report");
		expect(page).toContain("Shop or company");
		expect(page).toContain("The filter's verdict was");
	});

	it("covers the form for an approved listing, also with a problem", async () => {
		const headers = { Cookie: reviewCookie };
		const decisions = await (await send("/review/decisions", { headers })).text();
		expect(decisions).toContain('href="/review/finds/reed.example"');
		const response = await post(
			"/review/finds/8",
			{ decision: "edited", name: "", language: "nope" },
			reviewCookie,
		);
		expect(response.status).toBe(422);
		await expectNoProblems(response, "/review/finds/8");
	});

	it("covers every kind of join", async () => {
		const response = await send("/review/decisions", { headers: { Cookie: reviewCookie } });
		const page = await response.text();
		expect(page).toContain('name="join"');
		expect(page).toContain("Undone on");
		expect(page).toContain("The other listing was merged or taken down later");
	});

	// No page picks a tag with a card yet.
	it("of a picked tag card", async () => {
		const card = tagCard({
			href: "/",
			label: "Retro",
			facts: [{ count: 2, one: "listing", many: "listings" }],
			picked: true,
		});
		const page = layout({
			title: "Cards",
			content: html`<h1>Cards</h1>
				<ul class="cartridges">
					<li>${card}</li>
				</ul>`,
		});
		const headers = { "Content-Type": "text/html; charset=utf-8" };
		await expectNoProblems(new Response(page, { headers }), "/");
	});

	it("of the review sign-in", async () => {
		await expectNoProblems(await send("/review"), "/review");
		await expectNoProblems(await post("/review/sign-in", { key: "wrong" }), "/review/sign-in");
	});

	it("of the visitor check, with each of its problems", async () => {
		// The settings are kept for a minute, so the check needs a later time.
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
		await saveSettings({ ...madeUpVisitorSettings, visitor_free_allowance: 0 });
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({ success: false, "error-codes": ["invalid-input-response"] }),
		);
		const check = await send("/communities/1");
		expect(await check.clone().text()).toContain("Quick check");
		await expectNoProblems(check, "/communities/1");
		const failed = await send("/communities/1", {
			method: "POST",
			body: new URLSearchParams({ "cf-turnstile-response": "a-token" }),
		});
		expect(await failed.clone().text()).toContain("That didn&#39;t work");
		await expectNoProblems(failed, "/communities/1");
		const usedUp = await send("/communities/1", {
			method: "POST",
			body: new URLSearchParams({ "without-check": "yes" }),
		});
		expect(usedUp.status).toBe(429);
		await expectNoProblems(usedUp, "/communities/1");
	});

	it("finds problems when there are some", async () => {
		const broken = new Response("<!DOCTYPE html><html><body><img src=a.png><input></body></html>", {
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});
		expect(await problemsIn(broken, "/")).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/^html-has-lang: /),
				expect.stringMatching(/^image-alt: /),
				expect.stringMatching(/^label: /),
			]),
		);
	});
});

/** The color of a custom property in one theme. light-dark() holds the day one first. */
function colorOf(name: string, theme: "day" | "night"): string {
	const value = new RegExp(
		`^\\s*${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\);`,
		"m",
	).exec(styles);
	if (value === null) {
		throw new Error(`site.css has no ${name} for both themes`);
	}
	return (theme === "day" ? value[1] : value[2]) ?? "";
}

function luminance(color: string): number {
	const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
		const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** As WCAG defines it, from 1 to 21. */
function contrast(one: string, other: string): number {
	const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);
	return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

describe("contrast", () => {
	// Text needs 4.5 to 1 under WCAG 2.2 AA, and docs/style-guide.md promises at least 5.
	const textPairs: Array<[string, string, string]> = [
		["text on a panel", "--text", "--panel"],
		["quiet text on a panel", "--text-quiet", "--panel"],
		["text in a field", "--text", "--slot"],
		["text on a tag card", "--text", "--shell"],
		["the word on a picked tag card", "#ffffff", "--outline"],
		["text on a selected filter", "--text", "--selected"],
		["white on the main button", "#ffffff", "--action"],
		["white footer links on the page", "#ffffff", "--page"],
	];

	it.each(
		textPairs.flatMap(([use, text, background]) =>
			(["day", "night"] as const).map((theme) => [use, theme, text, background] as const),
		),
	)("is at least 5 to 1 for %s by %s", (_, theme, text, background) => {
		const pick = (color: string) => (color.startsWith("#") ? color : colorOf(color, theme));
		expect(contrast(pick(text), pick(background))).toBeGreaterThanOrEqual(5);
	});

	it.each([
		["poster text", "#1a171f", "#dedbd8", 5],
		["the skip link", "#ffffff", "#140f18", 5],
		// Not text, so WCAG 2.2 AA asks for 3 to 1.
		["the keyboard focus ring against its dark rings", "#35d4e6", "#140f18", 3],
	])("is enough for %s", (_, text, background, least) => {
		expect(styles).toContain(text === "#ffffff" ? background : text);
		expect(contrast(text, background)).toBeGreaterThanOrEqual(least);
	});
});
