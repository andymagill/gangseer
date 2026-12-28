import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { badgeFor, findBadgeWord } from "../src/badge/badge.ts";
import { badgeImage, badgeWord } from "../src/badge/image.ts";
import { statuses } from "../src/communities/signals.ts";
import worker from "../src/index.ts";
import { madeUpStatusSettings, madeUpVisitorSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const site = "https://gangseer.example";
const secret = "made-up-secret"; // As in vitest.config.ts.
const today = Math.floor(Date.now() / 86_400_000);

/** Everything that isn't a measured community that the site shows. */
const notShown = [
	["hidden", 5],
	["removed", 6],
	["second-hand", 7],
	["withheld", 8],
	["missing", 999],
] as const;

function request(path: string, init?: RequestInit): Promise<Response> {
	return exports.default.fetch(new Request(site + path, { redirect: "manual", ...init }));
}

async function pathOf(id: number, key = secret): Promise<string> {
	return (await badgeFor(id, site, key)).path;
}

interface Answer {
	status: number;
	headers: Array<[string, string]>;
	body: string;
}

/** The whole answer, to compare one with another. */
async function answerTo(path: string): Promise<Answer> {
	const response = await request(path);
	return {
		status: response.status,
		headers: [...response.headers],
		body: await response.text(),
	};
}

function wordIn(image: string): string | undefined {
	return /<title>([^<]+)<\/title>/.exec(image)?.[1];
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	await saveSettings(madeUpStatusSettings);
	const add = `INSERT INTO communities (id, url, url_key, name, evidence, status, members,
		posts_total, last_post_day, last_checked_at) VALUES`;
	const row = (id: number, evidence: string, status: string, total: number, lastPost: number) =>
		db.prepare(`${add} (${id}, 'https://c${id}.example', 'c${id}.example', 'Teapot League ${id}',
			'${evidence}', '${status}', 48213, ${total}, ${lastPost}, unixepoch())`);
	await db.batch([
		row(1, "measured", "listed", 9000, today), // Growing
		row(2, "measured", "listed", 9000, today), // Steady
		row(3, "measured", "listed", 9000, today - 200), // Dormant
		db.prepare(`INSERT INTO communities (id, url, url_key, name, evidence, status)
			VALUES (4, 'https://c4.example', 'c4.example', 'Teapot League 4', 'measured', 'listed')`),
		row(5, "measured", "hidden", 9000, today),
		row(6, "measured", "removed", 9000, today),
		db.prepare(`INSERT INTO communities (id, url, url_key, name, evidence, status)
			VALUES (7, 'https://c7.example', 'c7.example', 'Teapot League 7', 'second-hand', 'listed')`),
		row(8, "measured", "listed", 9000, today),
		row(9, "measured", "listed", 9000, today), // Active, because it has no readings
		db.prepare("INSERT INTO sources (id, name, can_display) VALUES (1, 'Closed list', 0)"),
	]);
	const read = db.prepare("INSERT INTO history (community_id, day, posts_total) VALUES (?, ?, ?)");
	const readings = Array.from({ length: 11 }, (_, index) => ({
		week: index,
		day: 7 * (10 - index),
	}));
	await db.batch([
		...[1, 5, 6, 8].flatMap((id) =>
			readings.map(({ week, day }) => read.bind(id, today - day, 5000 + 40 * week ** 2)),
		),
		...readings.map(({ week, day }) => read.bind(2, today - day, 8000 + 100 * week)),
		...readings.map(({ day }) => read.bind(3, today - day, 9000)),
		db.prepare(
			"INSERT INTO detail_sources (community_id, detail, source_id) VALUES (8, 'name', 1)",
		),
	]);
});

beforeEach(() => {
	vi.restoreAllMocks();
});

describe("the word on a badge", () => {
	it("never says or hints that a community is inactive", () => {
		expect(statuses.map((status) => [status, badgeWord(status)])).toEqual([
			["growing", "Growing"],
			["steady", "Active"],
			["active", "Active"],
			["quiet", "Listed"],
			["dormant", "Listed"],
			["archived", "Listed"],
		]);
		expect(badgeWord(null)).toBe("Listed");
	});

	it.each([
		["growing", 1, "Growing"],
		["steady", 2, "Active"],
		["active", 9, "Active"],
		["dormant", 3, "Listed"],
		["not yet read", 4, "Listed"],
	])("comes from the readings: %s", async (_, id, word) => {
		const response = await request(await pathOf(id));
		expect(response.status).toBe(200);
		expect(wordIn(await response.text())).toBe(`Gangseer: ${word}`);
	});

	it.each(notShown)("is missing for a %s one", async (_, id) => {
		expect(await findBadgeWord(db, id, today)).toBeNull();
	});
});

describe("badge address", () => {
	it("tells nothing without the right code, whatever the ID", async () => {
		const plain = await answerTo(`/badge/999-${"0".repeat(32)}.svg`);
		expect(plain).toMatchObject({ status: 200, body: badgeImage(null) });
		for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 999]) {
			expect(await answerTo(`/badge/${id}-${"0".repeat(32)}.svg`)).toEqual(plain);
			expect(await answerTo(await pathOf(id, "another-secret"))).toEqual(plain);
		}
		// The code of one community doesn't work for another.
		expect(await answerTo((await pathOf(1)).replace("/1-", "/2-"))).toEqual(plain);
	});

	it.each(notShown)("gives the same answer for a %s one, even with its code", async (_, id) => {
		expect(await answerTo(await pathOf(id))).toEqual(
			await answerTo(`/badge/999-${"0".repeat(32)}.svg`),
		);
	});

	it("doesn't read the database for a wrong code, or without a key", async () => {
		const closed = new Proxy(db, {
			get: () => {
				throw new Error("The database was used");
			},
		});
		const open = async (path: string, values: object): Promise<string | undefined> => {
			const response = await worker.fetch(
				new Request(site + path),
				{ ...env, DB: closed, ...values },
				createExecutionContext(),
			);
			return wordIn(await response.text());
		};
		expect(await open(`/badge/1-${"0".repeat(32)}.svg`, {})).toBe("Gangseer");
		expect(await open(await pathOf(1), { TURNSTILE_SECRET_KEY: "" })).toBe("Gangseer");
	});

	it.each([
		"/badge",
		"/badge/",
		"/badge/1",
		"/badge/1.svg",
		"/badge/1-0.svg",
		`/badge/01-${"0".repeat(32)}.svg`,
		`/badge/1-${"0".repeat(32)}`,
	])("isn't found at %s", async (path) => {
		expect((await request(path)).status).toBe(404);
	});

	it("only allows reading", async () => {
		const path = await pathOf(1);
		expect((await request(path, { method: "POST" })).status).toBe(405);
		const head = await request(path, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
	});
});

describe("badge picture", () => {
	it("has no name, number, link, script or anything to load", async () => {
		const image = await (await request(await pathOf(1))).text();
		expect(image).not.toMatch(/Teapot|c1\.example|48,?213|9,?000/);
		expect(image).not.toMatch(/<(a|script|style|image|use|text|foreignObject)\b/);
		expect(image.replace(/xmlns="[^"]+"/, "")).not.toMatch(/https?:|href/);
	});

	it("can be embedded and kept for half a day, without cookies", async () => {
		const { headers } = await request(await pathOf(1));
		expect(headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
		expect(headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
		expect(headers.get("X-Robots-Tag")).toBe("noindex");
		expect(headers.get("Cache-Control")).toBe("public, max-age=43200");
		expect(headers.get("Set-Cookie")).toBeNull();
		expect(headers.get("Vary")).toBeNull();
		const cached = await exports.BadgeWords.fetch(`${site}/1`);
		expect(cached.headers.get("Cache-Control")).toBe("public, max-age=43200");
	});
});

describe("badge on the page of a community", () => {
	it("offers code that works, and leaves out what can change", async () => {
		const page = await (await request("/communities/2")).text();
		const { path, snippet } = await badgeFor(2, site, secret);
		const shown = /<textarea[^>]*readonly[^>]*>\s*([^<]+)<\/textarea/.exec(page)?.[1] ?? "";
		expect(
			shown.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').trim(),
		).toBe(snippet);
		expect(snippet).toContain(`<a href="${site}/communities/2">`);
		expect(snippet).toContain(`src="${site}${path}"`);
		expect(snippet).toContain('referrerpolicy="no-referrer"');
		expect(snippet).toContain('alt="See this community on Gangseer"');
		expect(snippet).not.toMatch(/Teapot|Active|<script/);
		expect(wordIn(await (await request(path)).text())).toBe("Gangseer: Active");
	});

	it("has the name of the community once it has one, and the old address still works", async () => {
		await db.prepare("UPDATE communities SET slug = 'teapot-league' WHERE id = 2").run();
		const { path, snippet } = await badgeFor("teapot-league", site, secret);
		expect(path).toMatch(/^\/badge\/teapot-league-[0-9a-f]{32}\.svg$/);
		expect(snippet).toContain(`<a href="${site}/communities/teapot-league">`);
		expect(await (await request("/communities/teapot-league")).text()).toContain(path);
		for (const address of [path, await pathOf(2)]) {
			expect(wordIn(await (await request(address)).text())).toBe("Gangseer: Active");
		}
		const guessed = `/badge/teapot-league-${"0".repeat(32)}.svg`;
		expect(await answerTo(guessed)).toEqual(await answerTo(`/badge/999-${"0".repeat(32)}.svg`));
		await db.prepare("UPDATE communities SET slug = NULL WHERE id = 2").run();
	});

	it("isn't there for a second-hand group", async () => {
		await saveSettings({ second_hand_shown_for_days: 1000 });
		await db
			.prepare(
				"INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES (7, 1, 'link', ?)",
			)
			.bind(today)
			.run();
		const response = await request("/communities/7");
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain("badge");
	});

	// Last, because the settings for the check are kept for a minute.
	it("stays behind the visitor check, while the picture needs none", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
		await saveSettings(madeUpVisitorSettings);
		const page = await request("/communities/2");
		const text = await page.text();
		expect(text).toContain("Quick check");
		expect(text).not.toContain("/badge/");
		const picture = await request(await pathOf(2));
		expect(picture.status).toBe(200);
		expect(wordIn(await picture.text())).toBe("Gangseer: Active");
		vi.useRealTimers();
	});
});
