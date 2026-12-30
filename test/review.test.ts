import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { nameAfterGroups } from "../src/communities/group-names.ts";
import worker from "../src/index.ts";
import { givenReasons, lastReason } from "../src/review/reject-reasons.ts";
import { review } from "../src/review/review.ts";
import { sessionCookie } from "../src/review/session.ts";

const db = env.DB;
const site = "https://gangseer.example";
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.
const week = 7 * 86_400;

type Row = Record<string, string | number | null>;

/** A cookie from a real sign-in. */
let cookie: string;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function row(table: string, where: string): Promise<Row | null> {
	return db.prepare(`SELECT * FROM ${table} WHERE ${where}`).first<Row>();
}

async function count(table: string): Promise<number | null> {
	return db.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");
}

function get(path: string, headers: Record<string, string> = { Cookie: cookie }) {
	return exports.default.fetch(new Request(site + path, { headers, redirect: "manual" }));
}

function post(
	path: string,
	fields: Record<string, string> = {},
	headers: Record<string, string> = {},
): Promise<Response> {
	return exports.default.fetch(
		new Request(site + path, {
			method: "POST",
			body: new URLSearchParams(fields),
			headers: { Origin: site, Cookie: cookie, ...headers },
			redirect: "manual",
		}),
	);
}

async function signIn(typed: string): Promise<Response> {
	return post("/review/sign-in", { key: typed }, { Cookie: "" });
}

function pageWithKey(path: string, reviewKey: string | undefined, init?: RequestInit) {
	const url = new URL(site + path);
	return review(new Request(url, init), url, { DB: db, REVIEW_KEY: reviewKey }, {});
}

/** The number of the latest decision, which its Undo button sends. */
async function latest(): Promise<string> {
	return String(await db.prepare("SELECT max(id) AS id FROM decisions").first<number>("id"));
}

async function undoLatest(): Promise<Response> {
	return post("/review/undo", { decision: await latest() });
}

const details = {
	decision: "approved",
	name: "Tin Lantern",
	summary: "Old games by lamplight.",
	type: "retro",
	language: "pt-br",
	region: "br",
};

function approve(id: number, fields: Record<string, string> = {}): Promise<Response> {
	return post(`/review/finds/${id}`, { ...details, ...fields });
}

/** Everything a visitor could see of the listings, in one text. */
async function publicPages(...ids: Array<unknown>): Promise<string> {
	const paths = ["/communities", "/communities?evidence=second-hand", "/", "/submit", "/report"];
	const responses = await Promise.all(
		[...paths, ...ids.map((id) => `/communities/${String(id)}`)].map((path) => get(path, {})),
	);
	return (await Promise.all(responses.map((response) => response.text()))).join("\n");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"looks",
		"prepared_finds",
		"decisions",
		"reports",
		"lead_mentions",
		"removals",
		"candidates",
		"checks",
		"mentions",
		"community_tags",
		"community_links",
		"detail_sources",
		"communities",
	];
	await db.batch(
		[...tables, "sources", "settings"].map((table) => db.prepare(`DELETE FROM ${table}`)),
	);
	await run(`INSERT INTO sources (id, name, can_display) VALUES
		(1, 'Suggestion form', 1), (2, 'Mentions', 1)`);
	await run("DELETE FROM tags");
	await run(`INSERT INTO tags (tag, label, group_name) VALUES
		('cozy', 'Cozy games', 'Genre'), ('role-playing', 'Role-playing (RPG)', 'Genre'),
		('pc', 'PC', 'Played on'), ('in-person', 'In-person events', 'Into'),
		('retro', 'Retro', 'Into')`);
	await run("INSERT INTO settings VALUES ('second_hand_shown_for_days', 1000)");
	await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
		(1, 'https://harbor.example/', 'harbor.example', 'Harbor', 'measured', 'listed')`);
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id, found_from, found_at) VALUES
		(1, 'https://tin.example/', 'tin.example', 'Tin Lantern', 1, NULL, 1700000000),
		(2, NULL, NULL, 'Whisper Den', 2, 1, unixepoch()),
		(3, NULL, NULL, 'Nobody Said', 1, NULL, unixepoch())`);
	const response = await signIn(key);
	cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const pages = [
	"/review",
	"/review/reports",
	"/review/decisions",
	"/review/crawler",
	"/review/crawler/2023-11-14",
	"/review/finds/1",
	"/review/tags",
	"/review/tags/retro",
];
const forms = [
	"/review/finds/1",
	"/review/reports",
	"/review/undo",
	"/review/tags",
	"/review/tags/retro",
	"/review/sign-out",
	"/review/nothing-here",
];

describe("signing in", () => {
	it("sets a cookie that only this site's server can read, for a week", async () => {
		const response = await signIn(` ${key}\n`);
		expect(response.status).toBe(303);
		expect(response.headers.get("Location")).toBe("/review");
		const set = response.headers.get("Set-Cookie") ?? "";
		expect(set).toMatch(/^__Host-review=\d+\.[0-9a-f]{64}; /);
		expect(set.split("; ").slice(1).toSorted()).toEqual([
			"HttpOnly",
			`Max-Age=${week}`,
			"Path=/",
			"SameSite=Strict",
			"Secure",
		]);
		expect(set).not.toContain(key);
	});

	it.each(["", "wrong", key.slice(0, -1), `${key}x`, key.toUpperCase()])(
		"refuses a wrong key: %s",
		async (typed) => {
			const response = await signIn(typed);
			expect(response.status).toBe(403);
			expect(response.headers.get("Set-Cookie")).toBeNull();
			const body = await response.text();
			expect(body).toContain("That is not the right key.");
			expect(typed === "" || !body.includes(typed)).toBe(true);
		},
	);

	it.each([
		[undefined, "missing"],
		["", "missing"],
		[" ".repeat(40), "missing"],
		["short", "too short"],
		["x".repeat(31), "too short"],
	])(
		"is closed while the key is missing or too short, and says which: %o",
		async (badKey, problem) => {
			const attempts = [
				pageWithKey("/review", badKey),
				pageWithKey("/review/sign-in", badKey, {
					method: "POST",
					headers: { Origin: site },
					body: new URLSearchParams({ key: badKey ?? "" }),
				}),
				pageWithKey("/review", badKey, {
					headers: { Cookie: await sessionCookie(badKey || "-", Date.now() / 1000) },
				}),
			];
			for (const response of await Promise.all(attempts)) {
				expect(response.status).toBe(503);
				expect(response.headers.get("Set-Cookie")).toBeNull();
				expect(response.headers.get("Cache-Control")).toBe("no-store");
				expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
				const body = await response.text();
				expect(body).toContain("The review queue is closed");
				expect(body).toContain(`Its key is ${problem}.`);
			}
		},
	);

	it("never writes the key or the cookie to the log", async () => {
		const logs = (["log", "warn", "error"] as const).map((level) =>
			vi.spyOn(console, level).mockReturnValue(),
		);
		await signIn(key);
		await signIn("wrong");
		await get("/review");
		expect(logs.flatMap((log) => log.mock.calls)).toEqual([]);
	});

	it("signs out", async () => {
		const response = await post("/review/sign-out");
		expect(response.status).toBe(303);
		expect(response.headers.get("Set-Cookie")).toContain("__Host-review=; Max-Age=0;");
	});
});

async function isOpen(value: string): Promise<boolean> {
	return (await (await get("/review", { Cookie: value })).text()).includes("Sign out");
}

describe("a session", () => {
	it("opens the queue, also among other cookies", async () => {
		expect(await isOpen(cookie)).toBe(true);
		expect(await isOpen(`theme=night; ${cookie}; x=1`)).toBe(true);
	});

	it("ends after a week, whatever the browser says", async () => {
		const now = Date.now();
		vi.useFakeTimers({ toFake: ["Date"], now: now + (week - 60) * 1000 });
		expect(await isOpen(cookie)).toBe(true);
		vi.setSystemTime(now + (week + 60) * 1000);
		expect(await isOpen(cookie)).toBe(false);
	});

	it("can't be tampered with", async () => {
		const [name = "", value = ""] = cookie.split("=");
		const [expires = "", signature = ""] = value.split(".");
		const last = signature.endsWith("0") ? "1" : "0";
		const tampered = [
			`${Number(expires) + 1}.${signature}`,
			`${expires}.${signature.slice(0, -1)}${last}`,
			`${expires}.${"0".repeat(64)}`,
			`${expires}.`,
			expires,
			`${expires}.${signature}0`,
			`0${expires}.${signature}`,
			signature,
			"",
		];
		for (const attempt of tampered) {
			expect(await isOpen(`${name}=${attempt}`)).toBe(false);
		}
		expect(await isOpen(`review=${value}`)).toBe(false);
	});

	it("ends when the key changes", async () => {
		const response = await pageWithKey("/review", `another-${key}`, {
			headers: { Cookie: cookie },
		});
		expect(await response.text()).toContain("<h1>Sign in</h1>");
	});
});

describe("a visitor who is signed out", () => {
	it.each([...pages, "/review/finds/999", "/review/nothing-here"])(
		"sees only the sign-in form at %s",
		async (path) => {
			const response = await get(path, {});
			expect(response.status).toBe(path === "/review" ? 200 : 403);
			expect(await response.text()).toBe(await (await get("/review", {})).text());
		},
	);

	it("gets the same page however much is waiting", async () => {
		const before = await (await get("/review", {})).text();
		await run("DELETE FROM candidates");
		expect(await (await get("/review", {})).text()).toBe(before);
	});

	it.each(forms)("can't send the form at %s", async (path) => {
		const fields = { ...details, key: "harbor.example", requested: "5" };
		const response = await post(path, fields, { Cookie: "" });
		expect(response.status).toBe(403);
		expect(await response.text()).toContain("You are signed out, so nothing was changed.");
		expect(await count("decisions")).toBe(0);
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "pending" });
	});

	it("never causes a look in the database", async () => {
		const guarded = {
			...env,
			DB: new Proxy(db, {
				get: () => {
					throw new Error("The database was used");
				},
			}),
		};
		for (const path of [...pages, "/review/nothing-here"]) {
			const response = await worker.fetch(
				new Request(site + path),
				guarded,
				createExecutionContext(),
			);
			expect(response.status).toBeLessThan(500);
		}
	});
});

const isKept = async (path: string): Promise<boolean> => {
	const request = new Request(site + path);
	await caches.default.put(request, await get(path)).catch(() => undefined);
	return (await caches.default.match(request)) !== undefined;
};

describe("every answer", () => {
	it("stays out of caches and search engines", async () => {
		await run("INSERT INTO removals (url_key) VALUES ('harbor.example')");
		const signedOut = { Cookie: "" };
		const answers = await Promise.all([
			...pages.flatMap((path) => [get(path), get(path, {})]),
			get("/review/nothing-here"),
			get("/review?page=9"),
			get("/review/finds/999"),
			signIn(key),
			signIn("wrong"),
			...forms.flatMap((path) => [post(path), post(path, {}, signedOut)]),
			post("/review/finds/1", { decision: "rejected" }),
			post("/review/undo", {}, { Origin: "https://elsewhere.example" }),
			post("/review/undo", { decision: "1".repeat(20_000) }),
			exports.default.fetch(new Request(`${site}/review`, { method: "PUT" })),
			exports.default.fetch(new Request(`${site}/review`, { method: "HEAD" })),
		]);
		const statuses = new Set(answers.map(({ status }) => status));
		expect([...statuses].toSorted((a, b) => a - b)).toEqual([200, 303, 400, 403, 404, 405, 413]);
		for (const { headers } of answers) {
			expect(headers.get("Cache-Control")).toBe("no-store");
			expect(headers.get("X-Robots-Tag")).toBe("noindex");
			expect(headers.get("Content-Security-Policy")).toContain("default-src 'none'");
			// These would overrule Cache-Control.
			expect(headers.has("CDN-Cache-Control")).toBe(false);
			expect(headers.has("Cloudflare-CDN-Cache-Control")).toBe(false);
		}
	});

	it("is refused by a cache that follows the rules", async () => {
		expect(await isKept("/submit")).toBe(true);
		for (const path of pages) {
			expect(await isKept(path)).toBe(false);
		}
	});

	it("has no link from the public pages", async () => {
		expect(await publicPages(1)).not.toContain("/review");
	});
});

describe("a form", () => {
	it.each(["https://elsewhere.example", "null", ""])(
		"is refused when it comes from elsewhere: %s",
		async (origin) => {
			for (const path of [...forms, "/review/sign-in"]) {
				const response = await post(path, { ...details, key }, { Origin: origin });
				expect(response.status).toBe(403);
				expect(response.headers.get("Set-Cookie")).toBeNull();
			}
			expect(await count("decisions")).toBe(0);
		},
	);

	it("is refused when it is very long", async () => {
		expect((await approve(1, { summary: "a".repeat(20_000) })).status).toBe(413);
		expect((await signIn("a".repeat(20_000))).status).toBe(413);
	});

	it.each([
		["/review/finds/1", {}],
		["/review/finds/1", { decision: "listed" }],
		["/review/finds/1", { decision: "pending" }],
		// Adult content is no longer a reason to turn a find down.
		["/review/finds/1", { decision: "adult" }],
		["/review/reports", { decision: "close" }],
		["/review/reports", { report: "x", decision: "close" }],
		["/review/reports", { report: "1", decision: "approved" }],
		["/review/undo", {}],
		["/review/undo", { decision: "1 OR 1=1" }],
	])("is refused when it makes no sense: %s %o", async (path, fields) => {
		expect((await post(path, fields)).status).toBe(400);
		expect(await count("decisions")).toBe(0);
	});

	it("gets no answer for finds that don't exist", async () => {
		expect((await approve(999)).status).toBe(404);
		expect((await post("/review/finds/999", { decision: "rejected" })).status).toBe(404);
		expect((await post("/review/undo", { decision: "999" })).status).toBe(409);
	});
});

describe("the queue", () => {
	it("shows what waits, oldest first, with where it came from", async () => {
		const body = await (await get("/review")).text();
		expect(body.indexOf("Tin Lantern")).toBeLessThan(body.indexOf("Whisper Den"));
		expect(body).toContain("<strong>3 finds</strong>");
		expect(body).toContain("Reports (0)");
		expect(body).toContain("From Suggestion form");
		expect(body).toContain("Nov 14, 2023");
		expect(body).toMatch(/href="https:\/\/tin\.example\/"\s+rel="noreferrer noopener"/);
		expect(body).toMatch(/mentioned by\s+<a href="\/communities\/1"\s*><bdi\s*>Harbor<\/bdi>/);
		expect(body).toMatch(/can take\s+ten\s+minutes/);
	});

	it("shows what sorting suggested and why, and later how often that was right", async () => {
		await run(`UPDATE candidates SET scope = 'single',
			scope_reason = '{"code":"named-after-game","game":"<Kettle> Quest"}' WHERE id = 1`);
		for (const path of ["/review", "/review/finds/1"]) {
			const body = await (await get(path)).text();
			expect(body).toMatch(
				/Suggestion: single-game\.<\/strong> It is named after one game or series, <bdi>&lt;Kettle&gt; Quest</,
			);
			// The other finds were never sorted.
			expect(body.split("Suggestion:")).toHaveLength(2);
		}
		expect(await (await get("/review/decisions")).text()).toContain("No find that was sorted");
		await approve(1, { decision: "parked" });
		const body = await (await get("/review/decisions")).text();
		expect(body).toMatch(/Suggested: <\/span>single-game/);
		expect(body).toMatch(/Multi-game:<\/strong> 0\s+suggested, you agreed with 0/);
		expect(body).toMatch(/Single-game:<\/strong> 1\s+suggested, you agreed with 1/);
	});

	it("has pages", async () => {
		await db.batch(
			Array.from({ length: 30 }, (_, index) =>
				db
					.prepare("INSERT INTO candidates (name, source_id, found_at) VALUES (?, 1, ?)")
					.bind(`Pile ${index + 1}.`, 4_000_000_000 + index),
			),
		);
		const first = await (await get("/review")).text();
		const second = await (await get("/review?page=2")).text();
		expect(first).toContain('href="/review?page=2"');
		expect(first).toContain("Pile 21.");
		expect(first).not.toContain("Pile 22.");
		expect(second).toContain("Pile 22.");
		expect(second).toContain('href="/review?page=1"');
		expect(second).not.toContain("page=3");
		const beyond = await get("/review?page=999999999999999");
		expect(beyond.headers.get("Location")).toBe("/review");
		expect((await get("/review?page=-1")).status).toBe(200);
	});

	it("shows possible duplicates with their status", async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(5, 'https://tin.example/forum', 'tin.example/forum', 'Same host', 'measured', 'parked'),
			(6, 'https://other.example/', 'other.example', 'TIN LANTERN', 'measured', 'listed'),
			(7, 'https://tin.example.net/', 'tin.example.net', 'Longer host', 'measured', 'listed')`);
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id, decision, decided_at) VALUES
			(5, 'https://tin.example/?a=1', 'tin.example?a=1', 'Earlier', 1, 'rejected', 5)`);
		await run("INSERT INTO removals (url_key, status) VALUES ('tin.example/old', 'approved')");
		const body = (await (await get("/review/finds/1")).text()).replaceAll(/\s+/g, " ");
		expect(body).toContain("Listing, parked, same site: <bdi >Same host</bdi>");
		expect(body).toContain("Listing, listed, same name: <bdi >TIN LANTERN</bdi>");
		expect(body).toContain("Find, rejected, same site: <bdi >Earlier</bdi>");
		expect(body).toContain("Taken down, approved, same site:");
		expect(body).not.toContain("Longer host");
	});

	it("doesn't take groups on a shared site for duplicates of each other", async () => {
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id) VALUES
			(5, 'https://steamcommunity.com/groups/made-up-teapots', 'steamcommunity.com/groups/made-up-teapots', 'Teapots', 1),
			(6, 'https://steamcommunity.com/groups/made-up-kettles', 'steamcommunity.com/groups/made-up-kettles', 'Kettles', 1),
			(7, 'https://steamcommunity.com/groups/made-up-Teapots', 'steamcommunity.com/groups/made-up-Teapots', 'Pots', 1),
			(8, 'https://steamcommunity.com/groups/made-up-brews', 'steamcommunity.com/groups/made-up-brews', 'Teapots', 1),
			(9, 'https://lemmy.example/c/teapots', 'lemmy.example/c/teapots', 'Tea', 1),
			(10, 'https://lemmy.example/c/kettles', 'lemmy.example/c/kettles', 'Boilers', 1),
			(11, 'https://lemmy.example/', 'lemmy.example', 'The whole server', 1)`);
		const steam = await textOf(5);
		expect(steam).not.toContain("Kettles");
		// Steam doesn't tell capitals apart, and the same name still counts.
		expect(steam).toContain("Find, waiting, same site: <bdi >Pots</bdi>");
		expect(steam).toContain("Find, waiting, same name: <bdi >Teapots</bdi>");
		const lemmy = await textOf(9);
		expect(lemmy).not.toContain("Boilers");
		expect(lemmy).toContain("Find, waiting, same site: <bdi >The whole server</bdi>");
	});

	it("has the address of the find in its own", async () => {
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id) VALUES
			(5, 'https://tin.example/a%C3%A9/b?c=1', 'tin.example/a%C3%A9/b?c=1', 'Kettles', 1)`);
		const queue = await (await get("/review")).text();
		expect(queue).toContain('href="/review/finds/tin.example"');
		// A group known by name alone has no address.
		expect(queue).toContain('href="/review/finds/2"');
		const address = /\/review\/finds\/tin\.example\/[^"]+/.exec(queue)?.[0] ?? "";
		expect(await (await get(address)).text()).toContain("Kettles");
		expect((await get("/review/finds/other.example")).status).toBe(404);
		expect((await get("/review/finds/%E0%A4%A")).status).toBe(404);
		const response = await post(address, { decision: "rejected" });
		expect(response.headers.get("Location")).toBe("/review?done=rejected#main");
	});

	it("ignores case in other alphabets too", async () => {
		await run("UPDATE candidates SET name = 'КЛУБ «ДИСКЕТА»' WHERE id = 1");
		await run("UPDATE communities SET name = 'Клуб «дискета»'");
		expect(await (await get("/review/finds/1")).text()).toContain("same name");
	});

	it("shows only a few of many duplicates", async () => {
		await db.batch(
			Array.from({ length: 9 }, (_, index) =>
				db
					.prepare(
						`INSERT INTO candidates (url, url_key, name, source_id)
						VALUES ('https://tin.example/' || ?1, 'tin.example/' || ?1, 'Tin Lantern', 1)`,
					)
					.bind(`c${index}`),
			),
		);
		const body = await (await get("/review/finds/1")).text();
		expect(body.match(/same site and same name/g)).toHaveLength(5);
		expect(body).toContain("<li>And more</li>");
	});

	it("escapes hostile names and never links to anything but web addresses", async () => {
		const hostile = `"><script>alert(1)</script><img src=x onerror='alert(2)'>`;
		await run("UPDATE candidates SET name = ?, url = 'javascript:alert(3)' WHERE id = 1", hostile);
		await run("UPDATE communities SET name = ?", hostile);
		await run("UPDATE sources SET name = ? || id", hostile);
		await run("INSERT INTO removals (url_key, status) VALUES (?, 'approved')", hostile);
		await reportListing("harmful", hostile);
		await post("/review/finds/2", { decision: "rejected" });
		const typed = await approve(3, { name: hostile, summary: hostile, language: hostile });
		const bodies = await Promise.all([
			typed.text(),
			...pages.map(async (path) => (await get(path)).text()),
		]);
		for (const body of bodies) {
			expect(body).not.toContain("<script>alert");
			expect(body).not.toContain("<img src=x");
			expect(body).not.toContain('href="javascript:');
		}
		expect(bodies.join("")).toContain("&lt;script&gt;alert");
		expect((await approve(1)).status).toBe(409);
	});
});

describe("approving a find", () => {
	it("lists it with the details, and lets the crawler visit it", async () => {
		const response = await approve(1);
		expect(response.status).toBe(303);
		expect(response.headers.get("Location")).toBe("/review?done=approved#main");
		const find = await row("candidates", "id = 1");
		expect(find).toMatchObject({ decision: "approved" });
		expect(find?.["decided_at"]).toBeGreaterThan(1_700_000_000);
		expect(await row("communities", `id = ${find?.["community_id"]}`)).toMatchObject({
			url: "https://tin.example/",
			url_key: "tin.example",
			name: "Tin Lantern",
			summary: "Old games by lamplight.",
			type: "retro",
			language: "pt-BR",
			region: "BR",
			scope: "multi",
			evidence: "measured",
			status: "listed",
		});
		expect(await row("checks", "true")).toMatchObject({
			community_id: find?.["community_id"],
			problem: null,
		});
		expect(await publicPages(find?.["community_id"])).toContain("Tin Lantern");
	});

	it.each([
		["a platform", "url = 'https://www.reddit.com/r/madeup'"],
		["a chat server", "url = 'https://discord.gg/made-up'"],
		["a site that refused", "unopened = 'bot-check'"],
	])("lists %s without letting the crawler visit it, and says so", async (_, change) => {
		await run(`UPDATE candidates SET ${change} WHERE id = 1`);
		expect(await (await get("/review")).text()).not.toContain("Approve and crawl");
		expect(await (await get("/review/finds/1")).text()).toContain(
			"It will be listed without numbers",
		);
		expect((await approve(1)).status).toBe(303);
		expect(await listingOf(1)).toMatchObject({ status: "listed", evidence: "measured" });
		expect(await count("checks")).toBe(0);
	});

	it("says on the buttons that the crawler will visit", async () => {
		expect(await (await get("/review")).text()).toContain("Approve and crawl");
		const form = await (await get("/review/finds/1")).text();
		expect(form).toContain("Approve and crawl");
		expect(form).toContain("Approving also lets the crawler visit it.");
	});

	it("parks single-game communities out of sight", async () => {
		await approve(1, { decision: "parked" });
		const find = await row("candidates", "id = 1");
		expect(find).toMatchObject({ decision: "parked" });
		expect(await row("communities", "url_key = 'tin.example'")).toMatchObject({
			scope: "single",
			status: "parked",
		});
		expect(await count("checks")).toBe(0);
		expect(await publicPages(find?.["community_id"])).not.toContain("Tin Lantern");
	});

	it("lists a group without an address as second-hand, with its mention", async () => {
		expect((await approve(2, { name: "Whisper Den" })).status).toBe(303);
		const id = (await row("candidates", "id = 2"))?.["community_id"];
		expect(await row("communities", `id = ${id}`)).toMatchObject({
			url: null,
			evidence: "second-hand",
			status: "listed",
		});
		expect(await row("mentions", `community_id = ${id}`)).toMatchObject({
			mentioned_by: 1,
			how: "name",
			last_seen_day: Math.floor(Date.now() / 86_400_000),
		});
		expect(await publicPages(id)).toContain("Whisper Den");
	});

	it("needs an address or a mention, but parking doesn't", async () => {
		expect((await approve(3)).status).toBe(409);
		expect(await count("communities")).toBe(1);
		const form = await (await get("/review/finds/3")).text();
		expect(form).toContain("It can only be parked.");
		expect(form).not.toContain('value="approved"');
		expect((await approve(3, { decision: "parked" })).status).toBe(303);
	});

	it.each([
		["name", " "],
		["name", "a".repeat(101)],
		["summary", "a".repeat(301)],
		["type", "guild"],
		["language", "english"],
		["language", "xx"],
		["language", "en_US'"],
		["region", "Brazil"],
		["region", "ZZ"],
		["region", "002"],
	])("is refused with a reason when the %s is %s", async (field, value) => {
		const response = await approve(1, { [field]: value });
		expect(response.status).toBe(422);
		const body = await response.text();
		expect(body).toContain("<title>Not sent: ");
		expect(body).toContain(`id="${field}-problem"`);
		expect(body.match(/aria-invalid="true"/g)).toHaveLength(1);
		expect(body).toContain("Old games by lamplight.".slice(0, field === "summary" ? 0 : 23));
		expect(await count("communities")).toBe(1);
		expect(await count("decisions")).toBe(0);
	});

	it("can say that it is international and in several languages", async () => {
		expect((await approve(1, { language: "mul", region: "001" })).status).toBe(303);
		expect(await listingOf(1)).toMatchObject({ language: "mul", region: "001" });
	});

	it("only needs a name", async () => {
		const fields = { name: "Tin", summary: "", type: "", language: "", region: "" };
		expect((await approve(1, fields)).status).toBe(303);
		expect(await row("communities", "url_key = 'tin.example'")).toMatchObject({
			summary: null,
			type: null,
			language: null,
			region: null,
		});
	});

	it.each(["pending", "approved"])(
		"is refused for a community with a removal that is %s",
		async (status) => {
			await run("INSERT INTO removals (url_key, status) VALUES ('tin.example', ?)", status);
			for (const decision of ["approved", "parked"]) {
				const response = await approve(1, { decision });
				expect(response.status).toBe(409);
				expect(await response.text()).toContain("We took this community down");
			}
			expect(await count("communities")).toBe(1);
			expect((await post("/review/finds/1", { decision: "rejected" })).status).toBe(303);
		},
	);

	it("is possible again after a removal was rejected", async () => {
		await run("INSERT INTO removals (url_key, status) VALUES ('tin.example', 'rejected')");
		expect((await approve(1)).status).toBe(303);
	});

	it("is refused when the address has a listing", async () => {
		await run("UPDATE communities SET url_key = 'tin.example'");
		const response = await approve(1);
		expect(response.status).toBe(409);
		expect(await response.text()).toContain("Another listing already has this address");
		expect(await row("communities", "id = 1")).toMatchObject({ name: "Harbor" });
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "pending" });
	});
});

const foggyListing = () =>
	row("communities", "id = (SELECT community_id FROM candidates WHERE id = 5)");

describe("a find that approved communities link to", () => {
	const day = Math.floor(Date.now() / 86_400_000);

	beforeEach(async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status, language) VALUES
			(2, 'https://marmor.example/', 'marmor.example', 'Marmor', 'measured', 'listed', 'de')`);
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id, found_from, unopened) VALUES
			(5, 'https://fog.example/', 'fog.example', 'Foggy Compass', 1, 1, 'login')`);
		await run(
			"INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day) VALUES (5, 1, ?1), (5, 2, ?1 - 3)",
			day,
		);
	});

	it("comes first when there are several, with who mentioned it and when", async () => {
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		expect(body.indexOf("Foggy Compass")).toBeLessThan(body.indexOf("Tin Lantern"));
		expect(body).toContain("Possible second-hand listing.</strong> It needs a login.");
		expect(body).toMatch(/Harbor<\/bdi><\/a\s*>, last seen <time datetime="\d{4}-\d\d-\d\d"/);
		expect(body).toMatch(/<bdi lang="de"\s*>Marmor<\/bdi>/);
		await run("DELETE FROM lead_mentions WHERE mentioned_by = 2");
		const single = await (await get("/review")).text();
		expect(single.indexOf("Foggy Compass")).toBeGreaterThan(single.indexOf("Tin Lantern"));
	});

	it("shows how well it is backed, counting each site once", async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(3, 'https://marmor.example/forum', 'marmor.example/forum', 'Marmor Forum', 'measured', 'listed')`);
		await run(
			"INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day) VALUES (5, 3, ?1)",
			day,
		);
		// The source that found it first is no other source, so it is left out.
		await run(
			`UPDATE candidates SET found_by = json_object('2', ?1, '1', ?1 - 1, '99', ?1) WHERE id = 5`,
			day,
		);
		const body = (await (await get("/review/finds/5")).text()).replaceAll(/\s+/g, " ");
		expect(body).toContain(
			"Backing:</strong> Linked from 2 separate sites, found by 1 directory or search.",
		);
		expect(body).toMatch(/Also found by <bdi>Mentions<\/bdi> \(last <time datetime="[\d-]+" >/);
		expect(body).not.toContain("<bdi>Suggestion form</bdi> (last");
		// One link and one source back nothing beyond themselves.
		expect(await (await get("/review/finds/1")).text()).not.toContain("Backing:");
	});

	it.each([
		"UPDATE communities SET status = 'removed' WHERE id = 2",
		"UPDATE communities SET status = 'hidden' WHERE id = 2",
		"INSERT INTO removals (url_key) VALUES ('marmor.example')",
	])("never shows, counts or saves a mention by one that is gone: %s", async (sql) => {
		await run(sql);
		await run("UPDATE candidates SET found_from = 2 WHERE id = 5");
		const body = await (await get("/review")).text();
		expect(body).not.toContain("Marmor");
		expect(body.indexOf("Foggy Compass")).toBeGreaterThan(body.indexOf("Tin Lantern"));
		await approve(5, { decision: "second-hand" });
		expect(await count("mentions")).toBe(1);
		expect(await row("mentions", "true")).toMatchObject({ mentioned_by: 1 });
	});

	it("can be listed as second-hand, with all its mentions", async () => {
		expect(await (await get("/review/finds/5")).text()).toContain('value="second-hand"');
		expect((await approve(5, { decision: "second-hand" })).status).toBe(303);
		const listing = await foggyListing();
		expect(listing).toMatchObject({
			url: "https://fog.example/",
			evidence: "second-hand",
			status: "listed",
		});
		expect(await count("checks")).toBe(0);
		const { results } = await db.prepare("SELECT * FROM mentions ORDER BY mentioned_by").all();
		const mention = { community_id: listing?.["id"], how: "link", source_id: null };
		expect(results).toEqual([
			{ ...mention, mentioned_by: 1, last_seen_day: day },
			{ ...mention, mentioned_by: 2, last_seen_day: day - 3 },
		]);
		const page = await (await get(`/communities/${listing?.["slug"]}`, {})).text();
		expect(page).toContain("Second-hand");
		expect(page).toContain("Marmor");
	});

	it("can also be a normal listing, and a second try can change that", async () => {
		await approve(5);
		expect(await foggyListing()).toMatchObject({ evidence: "measured" });
		await undoLatest();
		await approve(5, { decision: "second-hand" });
		expect(await foggyListing()).toMatchObject({ evidence: "second-hand" });
		await undoLatest();
		await approve(5);
		expect(await foggyListing()).toMatchObject({ evidence: "measured" });
		expect(await count("mentions")).toBe(2);
	});

	it.each([
		"UPDATE candidates SET unopened = NULL WHERE id = 5",
		"DELETE FROM lead_mentions",
		"UPDATE communities SET status = 'removed'",
	])("isn't second-hand when we opened it or nobody mentions it: %s", async (sql) => {
		await run(sql);
		expect(await (await get("/review/finds/5")).text()).not.toContain('value="second-hand"');
		expect((await approve(5, { decision: "second-hand" })).status).toBe(409);
		expect(await foggyListing()).toBeNull();
		expect(await count("decisions")).toBe(0);
	});

	it("isn't second-hand when its earlier listing has numbers", async () => {
		await approve(5);
		await undoLatest();
		await run(
			"UPDATE communities SET posts_total = 5, last_checked_at = 5 WHERE status = 'hidden'",
		);
		expect((await approve(5, { decision: "second-hand" })).status).toBe(409);
		expect((await approve(5)).status).toBe(303);
	});
});

it("doesn't show or save the mention of a name by a community that was removed", async () => {
	await run("UPDATE communities SET status = 'removed'");
	expect(await (await get("/review")).text()).not.toContain("Harbor");
	expect((await approve(2)).status).toBe(409);
	expect((await approve(2, { decision: "parked" })).status).toBe(303);
	expect(await count("mentions")).toBe(0);
});

describe("two decisions at once", () => {
	it("make one listing after a double click", async () => {
		const responses = await Promise.all([approve(1), approve(1), approve(1)]);
		expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([
			303, 409, 409,
		]);
		expect(await count("communities")).toBe(2);
		expect(await count("decisions")).toBe(1);
	});

	it("also for a group that has only a name", async () => {
		await Promise.all([approve(2), approve(2)]);
		expect(await count("communities")).toBe(2);
		expect(await count("mentions")).toBe(1);
	});

	it("keep the first one when they differ", async () => {
		await Promise.all([
			approve(1),
			approve(1, { decision: "parked" }),
			post("/review/finds/1", { decision: "rejected" }),
		]);
		expect(await count("decisions")).toBe(1);
		const made = await row("decisions", "true");
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: made?.["decision"] });
		expect(await count("communities")).toBe(
			made?.["decision"] === "approved" || made?.["decision"] === "parked" ? 2 : 1,
		);
	});

	it("say so when the first one was in another tab", async () => {
		await post("/review/finds/1", { decision: "rejected" });
		const response = await approve(1);
		expect(response.status).toBe(409);
		expect(await response.text()).toContain("Someone decided this already: it is rejected.");
		expect(await count("communities")).toBe(1);
	});

	it("undo only once, and never a later decision", async () => {
		await post("/review/finds/1", { decision: "rejected" });
		const old = await latest();
		const statuses = (
			await Promise.all([
				post("/review/undo", { decision: old }),
				post("/review/undo", { decision: old }),
			])
		).map(({ status }) => status);
		expect(statuses.toSorted((a, b) => a - b)).toEqual([303, 409]);
		await post("/review/finds/1", { decision: "rejected" });
		expect((await post("/review/undo", { decision: old })).status).toBe(409);
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "rejected" });
	});
});

describe("turning a find down", () => {
	it("keeps it off the site", async () => {
		const response = await post("/review/finds/1", { decision: "rejected" });
		expect(response.headers.get("Location")).toBe("/review?done=rejected#main");
		expect(await row("candidates", "id = 1")).toMatchObject({
			decision: "rejected",
			community_id: null,
		});
		expect(await count("communities")).toBe(1);
		const body = await (await get("/review/decisions")).text();
		expect(body).toMatch(/class="made made-rejected"[^>]*>Rejected<\/span/);
		expect(body).toMatch(/<time datetime="\d{4}-/);
		expect(await (await get("/review")).text()).not.toContain("Tin Lantern");
	});

	it("offers no button for adult content", async () => {
		expect(await (await get("/review")).text()).not.toContain('value="adult"');
		expect(await (await get("/review/finds/1")).text()).not.toContain('value="adult"');
	});
});

async function reasonsKept(): Promise<Array<unknown>> {
	const { results } = await db.prepare("SELECT reason FROM decisions ORDER BY id").all<Row>();
	return results.map(({ reason }) => reason);
}

describe("the reason for turning a find down", () => {
	it.each(Object.entries(givenReasons))(
		"can be %s, picked from the button to reject",
		async (reason, label) => {
			const button = `name="reason" value="${reason}"`;
			expect(await (await get("/review")).text()).toContain(button);
			expect(await (await get("/review/finds/1")).text()).toContain(button);
			const response = await post("/review/finds/1", { reason });
			expect(response.headers.get("Location")).toBe("/review?done=rejected#main");
			expect(await row("candidates", "id = 1")).toMatchObject({ decision: "rejected" });
			expect(await row("decisions", "true")).toMatchObject({ decision: "rejected", reason });
			expect(await (await get("/review/decisions")).text()).toContain(
				`<div class="quiet">${label}</div>`,
			);
		},
	);

	it("is never needed, but the button always opens the choice", async () => {
		for (const path of ["/review", "/review/finds/1"]) {
			const body = await (await get(path)).text();
			const menus = body.match(/<details class="reject".*?<\/details>/gs) ?? [];
			expect(menus[0]).toMatch(/<summary class="button[^"]*">Reject</);
			expect(menus[0]).toMatch(/value="rejected">.*No reason/s);
			// There is no other way to reject.
			expect(body.split('value="rejected"')).toHaveLength(menus.length + 1);
		}
		await post("/review/finds/1", { decision: "rejected" });
		expect(await reasonsKept()).toEqual([null]);
	});

	it.each([
		{ reason: "" },
		{ reason: "they were rude" },
		{ reason: "toString" },
		// Only the system gives this one.
		{ reason: "no-group" },
		{ reason: "shop", decision: "approved" },
	])("is one of the fixed words and comes alone: %o", async (fields) => {
		expect((await post("/review/finds/1", { ...details, decision: "", ...fields })).status).toBe(
			400,
		);
		expect(await count("decisions")).toBe(0);
	});

	it("stays when the decision is undone and made again, until there is a new one", async () => {
		await post("/review/finds/1", { reason: "shop" });
		await undoLatest();
		expect(await (await get("/review")).text()).toContain("As before: Shop or company");
		await post("/review/finds/1", { decision: "rejected" });
		await undoLatest();
		await post("/review/finds/1", { reason: "quiet" });
		await undoLatest();
		await post("/review/finds/1", { decision: "rejected" });
		// Another find has none of it.
		await post("/review/finds/3", { decision: "rejected" });
		expect(await reasonsKept()).toEqual(["shop", null, "shop", null, "quiet", null, "quiet", null]);
	});

	it("isn't taken over from the system", async () => {
		await run(
			"INSERT INTO decisions (candidate_id, decision, reason) VALUES (1, 'rejected', 'no-group')",
		);
		expect(await (await get("/review")).text()).not.toContain("As before");
		await post("/review/finds/1", { decision: "rejected" });
		expect(await reasonsKept()).toEqual(["no-group", null]);
		expect(await (await get("/review/decisions")).text()).toContain("Address of no group");
	});

	it("only goes with the rejection of a find", async () => {
		await expect(
			run("INSERT INTO decisions (candidate_id, decision, reason) VALUES (1, 'approved', 'shop')"),
		).rejects.toThrow("CHECK");
	});

	it("is looked up without reading every decision", async () => {
		const { results } = await db
			.prepare(`EXPLAIN QUERY PLAN SELECT ${lastReason("find.id")} FROM candidates AS find`)
			.all<{ detail: string }>();
		expect(results.map(({ detail }) => detail).join("\n")).toContain("INDEX decisions_candidate");
	});
});

describe("undoing a decision about a find", () => {
	it("takes the listing down, and approving again brings the same one back", async () => {
		await approve(1);
		const id = (await row("candidates", "id = 1"))?.["community_id"];
		await run("INSERT INTO history (community_id, day, posts_total) VALUES (?, 20000, 5)", id);
		expect(await count("checks")).toBe(1);

		expect((await undoLatest()).status).toBe(303);
		expect(await row("candidates", "id = 1")).toMatchObject({
			decision: "pending",
			decided_at: null,
			community_id: id,
		});
		expect(await row("communities", `id = ${id}`)).toMatchObject({ status: "hidden" });
		expect(await publicPages(id)).not.toContain("Tin Lantern");
		// The crawler also visits hidden listings, so its permission goes too.
		expect(await count("checks")).toBe(0);
		const form = await (await get(`/review/finds/1`)).text();
		expect(form).toContain("It had a listing before");
		expect(form).toContain("Old games by lamplight.");
		expect(form).not.toContain("Possible duplicates");

		expect((await approve(1, { name: "Tin Lantern Club" })).status).toBe(303);
		expect(await row("candidates", "id = 1")).toMatchObject({ community_id: id });
		expect(await row("communities", `id = ${id}`)).toMatchObject({
			name: "Tin Lantern Club",
			status: "listed",
		});
		expect(await count("checks")).toBe(1);
		expect(await count("history")).toBe(1);
		await run("DELETE FROM history");
		const { results } = await db.prepare("SELECT decision FROM decisions ORDER BY id").all<Row>();
		expect(results.map(({ decision }) => decision)).toEqual(["approved", "undone", "approved"]);
	});

	it("puts one that was rejected back in the queue", async () => {
		await post("/review/finds/1", { decision: "rejected" });
		await undoLatest();
		expect(await (await get("/review")).text()).toContain("Tin Lantern");
	});

	it("works for second-hand groups, without a second mention", async () => {
		await approve(2);
		await undoLatest();
		await approve(2);
		expect(await count("communities")).toBe(2);
		expect(await count("mentions")).toBe(1);
	});

	it("is offered for the latest decision only", async () => {
		await approve(1);
		await undoLatest();
		await approve(1);
		const body = await (await get("/review/decisions")).text();
		expect(body.match(/action="\/review\/undo"/g)).toHaveLength(1);
		expect(body).toContain("Put back in the queue");
	});
});

const listing = (): Promise<Row | null> => row("communities", "id = 1");

/** Reports a listing, and gives the number of the report. */
async function reportListing(problem: string, note: string | null = null, id = 1): Promise<number> {
	const { meta } = await run(
		"INSERT INTO reports (community_id, problem, note, reported_at) VALUES (?, ?, ?, 1700000000)",
		id,
		problem,
		note,
	);
	return meta.last_row_id;
}

function handle(report: number, decision: "take-down" | "close"): Promise<Response> {
	return post("/review/reports", { report: String(report), decision });
}

/** Prepares a find, the way docs/setup.md explains. */
async function prepare(id: number, fields: Row = {}): Promise<void> {
	const prepared = {
		candidate_id: id,
		advice: "approved",
		reason: "Several games, and a post today.",
		name: null,
		summary: "Lamps & games.",
		type: "retro",
		language: "de",
		region: "AT",
		prepared_at: 1000,
		...fields,
	};
	const names = Object.keys(prepared);
	await run(
		`INSERT INTO prepared_finds (${names.join()}) VALUES (${names.map(() => "?").join()})`,
		...Object.values(prepared),
	);
}

const listingOf = (find: number): Promise<Row | null> =>
	row("communities", `id = (SELECT community_id FROM candidates WHERE id = ${find})`);

async function tagsOf(find: number): Promise<Array<unknown>> {
	const { results } = await db
		.prepare(
			`SELECT tag FROM community_tags
			WHERE community_id = (SELECT community_id FROM candidates WHERE id = ?) ORDER BY tag`,
		)
		.bind(find)
		.all<Row>();
	return results.map(({ tag }) => tag);
}

/** What the page of a find says. */
async function textOf(find: number): Promise<string> {
	return (await (await get(`/review/finds/${find}`)).text()).replaceAll(/\s+/g, " ");
}

/** Approves these finds together, as if the page was opened at `until`. */
function approveTicked(finds: Array<number>, until = 1000): Promise<Response> {
	const fields = new URLSearchParams({ until: String(until) });
	for (const find of finds) {
		fields.append("find", String(find));
	}
	return exports.default.fetch(
		new Request(`${site}/review/recommended`, {
			method: "POST",
			body: fields,
			headers: { Origin: site, Cookie: cookie },
			redirect: "manual",
		}),
	);
}

/** The finds that start with a tick on the review page. */
const tickedOn = (body: string): Array<number> =>
	[...body.matchAll(/name="find" value="(\d+)" checked/g)].map(([, id]) => Number(id));

/** The finds with buttons of their own. */
const inQueue = (body: string): Array<string> => [
	...new Set(
		[...body.matchAll(/method="post" action="\/review\/finds\/([^"]+)"/g)].map(
			([, find = ""]) => find,
		),
	),
];

/** Presses a button of a find in the queue, with nothing but what the page put in its form. */
async function press(find: string, decision: string): Promise<Response> {
	const body = await (await get("/review")).text();
	const form = body.split(`action="/review/finds/${find}"`)[1]?.split("</form>")[0] ?? "";
	expect(form).toContain(`value="${decision}"`);
	const fields = [...form.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(
		([, name = "", value = ""]) => [name, value.replaceAll("&amp;", "&")],
	);
	return post(`/review/finds/${find}`, { ...Object.fromEntries(fields), decision });
}

/** Sends the form for editing with these boxes ticked. A browser sends one field for each. */
async function sendTicked(...tags: Array<string>): Promise<Response> {
	const fields = new URLSearchParams(details);
	for (const tag of tags) {
		fields.append("tags", tag);
	}
	return exports.default.fetch(
		new Request(`${site}/review/finds/1`, {
			method: "POST",
			body: fields,
			headers: { Origin: site, Cookie: cookie },
			redirect: "manual",
		}),
	);
}

describe("a prepared find", () => {
	it("shows its details, a recommendation and the reason, and is approved with one press", async () => {
		await prepare(1);
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		expect(tickedOn(body)).toEqual([1]);
		expect(body).toContain("Several games, and a post today.");
		for (const text of ["Retro", "German", "Austria", "Lamps &amp; games."]) {
			expect(body).toContain(text);
		}
		expect((await approveTicked([1])).headers.get("Location")).toBe(
			"/review?done=recommended#main",
		);
		expect(await listingOf(1)).toMatchObject({
			name: "Tin Lantern",
			summary: "Lamps & games.",
			type: "retro",
			language: "de",
			region: "AT",
			status: "listed",
		});
		expect(await count("checks")).toBe(1);
	});

	it("shows its tags in words, and saves them with one press", async () => {
		await prepare(1, { tags: '["retro","role-playing"]' });
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		expect(body).toContain("Tags:</span> Retro, Role-playing (RPG)<");
		await approveTicked([1]);
		expect(await tagsOf(1)).toEqual(["retro", "role-playing"]);
	});

	it("starts the form with its tags ticked, and saves the boxes that are", async () => {
		await prepare(1, { tags: '["retro","role-playing"]' });
		const form = (await (await get("/review/finds/1")).text()).replaceAll(/\s+/g, " ");
		const ticked = [...form.matchAll(/name="tags" value="([^"]+)" checked/g)];
		expect(ticked.map(([, tag]) => tag)).toEqual(["role-playing", "retro"]);

		expect((await sendTicked("retro", "in-person", "retro")).status).toBe(303);
		expect(await tagsOf(1)).toEqual(["in-person", "retro"]);

		// The next time it goes by the listing, and a box without a tick takes the tag off.
		await undoLatest();
		await sendTicked("in-person", "cozy");
		expect(await tagsOf(1)).toEqual(["cozy", "in-person"]);
		await undoLatest();
		await sendTicked();
		expect(await tagsOf(1)).toEqual([]);
	});

	it("refuses a tag that isn't in the list, and says which", async () => {
		const response = await approve(1, { tags: "retro teapots" });
		expect(response.status).toBe(422);
		expect(await response.text()).toContain("Not in the list of tags: teapots.");
		expect(await count("decisions")).toBe(0);
	});

	it("leaves out what isn't known, and never asks for it", async () => {
		await run("UPDATE candidates SET name = NULL WHERE id = 1");
		await prepare(1, { summary: null, type: null, language: null, region: null });
		const body = await (await get("/review")).text();
		expect(body).not.toContain("review-facts");
		expect(body).not.toContain("Unknown");
		expect((await approveTicked([1])).status).toBe(303);
		expect(await listingOf(1)).toMatchObject({ name: "tin.example", summary: null, type: null });
	});

	it("starts the form with the same details, which can be changed", async () => {
		await prepare(1, { name: "Better name" });
		const form = await (await get("/review/finds/1")).text();
		expect(form).toContain('value="Better name"');
		expect(form).toContain("Lamps &amp; games.");
		await approve(1, { summary: "Mine" });
		expect(await listingOf(1)).toMatchObject({ summary: "Mine" });
	});

	it("goes by the earlier listing once there was one", async () => {
		await prepare(1);
		await approve(1, { region: "" });
		await undoLatest();
		await approveTicked([1]);
		expect(await listingOf(1)).toMatchObject({ language: "pt-BR", region: null });
	});

	it.each([
		["parked", "park as single-game"],
		["rejected", "reject"],
	])("can have another recommendation: %s", async (advice, text) => {
		await prepare(1, { advice });
		const body = await (await get("/review")).text();
		expect(body).toContain(`Recommended: ${text}.`);
		expect(body).not.toContain("/review/recommended");
		expect(body).toMatch(
			advice === "rejected"
				? /<summary class="button main-button">Reject</
				: new RegExp(`class="button main-button"\\s+name="decision"\\s+value="${advice}"`),
		);
		await press("tin.example", advice);
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: advice });
	});

	it("can't recommend leaving out adult content", async () => {
		await expect(prepare(1, { advice: "adult" })).rejects.toThrow();
	});

	it("comes before those that aren't prepared", async () => {
		await prepare(2);
		const body = await (await get("/review")).text();
		expect(body.indexOf("Whisper Den")).toBeLessThan(body.indexOf("Not prepared yet"));
		expect(body.indexOf("Not prepared yet")).toBeLessThan(body.indexOf("Tin Lantern"));
	});

	it("offers no approval that would be refused", async () => {
		await prepare(1);
		await run("INSERT INTO removals (url_key) VALUES ('tin.example')");
		const body = await (await get("/review")).text();
		expect(body).toContain("We took this community down");
		expect(body).not.toContain("/review/recommended");
		expect(body.split("Not prepared yet")[0]).not.toContain('value="approved"');
	});
});

describe("what a find asks for", () => {
	const notice = "Listed by the [Lamplighters](https://lamps.example/)";

	beforeEach(async () => {
		await run("UPDATE candidates SET notice = ?, terms = 'Ask before use' WHERE id = 1", notice);
		await run(`UPDATE sources SET license = 'Lamp License', credit_text = 'From the lamp list',
			terms = 'Ten pages a day' WHERE id = 1`);
	});

	it("is shown before the decision, with the rules of its source", async () => {
		const queue = await textOf(1);
		expect(queue).toContain("Ask before use");
		expect(queue).toContain("From the lamp list");
		const page = await (await get("/review/finds/1")).text();
		for (const text of [notice, "Ask before use", "Lamp License", "Ten pages a day"]) {
			expect(page).toContain(text);
		}
	});

	it("stays when it is approved with one press, and only the notice is public", async () => {
		await prepare(1);
		await press("tin.example", "approved");
		for (const path of ["/communities", "/communities/tin-lantern"]) {
			const page = await (await get(path, {})).text();
			expect(page).toMatch(/Listed by the <a href="https:\/\/lamps.example\/"[^>]*>Lamplighters/);
			expect(page).not.toContain("Ask before use");
		}
		await undoLatest();
		expect(await publicPages()).not.toContain("Lamplighters");
	});

	it("can be changed and emptied in the form", async () => {
		await approve(1, { notice: " By\nhand ", terms: "" });
		expect(await row("candidates", "id = 1")).toMatchObject({ notice: "By hand", terms: null });
		expect(await publicPages()).toContain("By hand");
	});

	it("is refused when it is too long, and nothing typed is lost", async () => {
		const typed = `Mine ${"a".repeat(500)}`;
		const response = await approve(1, { notice: typed, terms: "Typed terms" });
		expect(response.status).toBe(422);
		const page = await response.text();
		expect(page).toContain(typed);
		expect(page).toContain("Typed terms");
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "pending", notice });
	});

	it("keeps a find with special terms from being approved together with others", async () => {
		await prepare(1);
		expect(tickedOn(await (await get("/review")).text())).toEqual([]);
		await approveTicked([1]);
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "pending" });
		await run("UPDATE candidates SET terms = NULL WHERE id = 1");
		await approveTicked([1]);
		expect(await row("candidates", "id = 1")).toMatchObject({ decision: "approved", notice });
	});
});

describe("approving all that is recommended", () => {
	beforeEach(async () => {
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id) VALUES
			(11, 'https://copper.example/', 'copper.example', 'Copper Kettle', 1),
			(12, 'https://pewter.example/', 'pewter.example', 'Pewter Spoon', 1),
			(13, 'https://brass.example/', 'brass.example', 'Brass Band', 1)`);
		await prepare(1);
		await prepare(11, { language: "fr", region: null, tags: '["pc"]' });
		await prepare(12, { advice: "rejected" });
	});

	it("takes one press, and leaves the others", async () => {
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		expect(body).toContain("2 finds are recommended for approval");
		expect(tickedOn(body)).toEqual([1, 11]);
		// Each find is on the page once.
		expect(body).not.toContain('action="/review/finds/tin.example"');
		expect(body).toContain('action="/review/finds/pewter.example"');
		expect((await approveTicked([1, 11])).headers.get("Location")).toBe(
			"/review?done=recommended#main",
		);
		expect(await listingOf(1)).toMatchObject({ name: "Tin Lantern", language: "de", region: "AT" });
		expect(await listingOf(11)).toMatchObject({
			url: "https://copper.example/",
			name: "Copper Kettle",
			language: "fr",
			region: null,
			evidence: "measured",
			status: "listed",
		});
		expect(await tagsOf(1)).toEqual([]);
		expect(await tagsOf(11)).toEqual(["pc"]);
		const { results } = await db
			.prepare("SELECT id FROM candidates WHERE decision = 'pending' ORDER BY id")
			.all<Row>();
		expect(results.map(({ id }) => id)).toEqual([2, 3, 12, 13]);
		expect(await count("decisions")).toBe(2);
		expect(await count("checks")).toBe(2);
		expect(await publicPages()).toContain("Copper Kettle");
	});

	it("lets the crawler visit only those that it can open, and says how many", async () => {
		await run("UPDATE candidates SET unopened = 'login' WHERE id = 11");
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		expect(
			body.match(/The crawler won&#39;t visit it\.|The crawler won't visit it\./g),
		).toHaveLength(1);
		await approveTicked([1, 11]);
		const listing = await listingOf(1);
		const { results } = await db.prepare("SELECT community_id FROM checks").all<Row>();
		expect(results).toEqual([{ community_id: listing?.["id"] }]);
	});

	it("can be undone one by one", async () => {
		await approveTicked([1, 11]);
		await undoLatest();
		expect(await listingOf(11)).toMatchObject({ status: "hidden" });
		expect(await listingOf(1)).toMatchObject({ status: "listed" });
		// It can be approved again, among others that are new.
		await run("UPDATE candidates SET name = 'Changed' WHERE id = 11");
		await prepare(13);
		await approveTicked([11, 13]);
		expect(await listingOf(11)).toMatchObject({ name: "Copper Kettle", status: "listed" });
		expect(await listingOf(13)).toMatchObject({ name: "Brass Band" });
		expect(await count("communities")).toBe(4);
	});

	it("leaves out what got a tag after the page was opened", async () => {
		await run(`INSERT INTO find_tags (candidate_id, tag, basis, added_at)
			VALUES (11, 'cozy', '{"name":true}', 1001)`);
		await approveTicked([1, 11]);
		expect(await listingOf(1)).not.toBeNull();
		expect(await listingOf(11)).toBeNull();
	});

	it("leaves out what was prepared after the page was opened", async () => {
		await run("UPDATE prepared_finds SET prepared_at = 1001 WHERE candidate_id = 11");
		expect((await approveTicked([1, 11])).headers.get("Location")).toBe(
			"/review?done=recommended-in-part#main",
		);
		expect(await listingOf(1)).not.toBeNull();
		expect(await listingOf(11)).toBeNull();
	});

	it("leaves out what can't be listed", async () => {
		await run("INSERT INTO removals (url_key) VALUES ('tin.example')");
		await run("UPDATE communities SET url_key = 'copper.example' WHERE id = 1");
		await prepare(13, { type: "guild" });
		await run(
			`UPDATE prepared_finds SET advice = 'approved', tags = '["teapots"]' WHERE candidate_id = 12`,
		);
		await prepare(2);
		expect(await (await get("/review")).text()).not.toContain("recommended for approval");
		expect((await approveTicked([1, 2, 11, 12, 13])).status).toBe(409);
		expect(await count("communities")).toBe(1);
	});

	it("happens once after a double click", async () => {
		const responses = await Promise.all([approveTicked([1, 11]), approveTicked([1, 11])]);
		expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([303, 409]);
		expect(await count("decisions")).toBe(2);
		expect(await count("communities")).toBe(3);
	});

	it("leaves the ones without a tick, and asks for at least one", async () => {
		expect((await approveTicked([11])).headers.get("Location")).toBe(
			"/review?done=recommended#main",
		);
		expect(await listingOf(1)).toBeNull();
		expect(await listingOf(11)).not.toBeNull();
		const none = await approveTicked([]);
		expect(none.status).toBe(422);
		expect(await none.text()).toContain("Tick at least one find.");
		expect(await count("decisions")).toBe(1);
	});

	it("shows what each listing would say, and what speaks against it", async () => {
		await run("UPDATE candidates SET name = 'Tin Lantern' WHERE id = 13");
		const body = (await (await get("/review")).text()).replaceAll(/\s+/g, " ");
		const own = body.split('name="find" value="1"')[1]?.split("</li> <li>")[0] ?? "";
		for (const text of [
			'<a href="/review/finds/tin.example">',
			"https://tin.example/",
			"Lamps &amp; games.",
			"German",
			"Several games, and a post today.",
			"Possible duplicate:</strong> <bdi>Tin Lantern</bdi> (find, same name)",
		]) {
			expect(own).toContain(text);
		}
	});

	it("takes at most 50, and keeps the others in the queue, each find once", async () => {
		await db.batch(
			Array.from({ length: 80 }, (_, index) => 100 + index).map((id) =>
				db
					.prepare(
						"INSERT INTO candidates (id, url, url_key, source_id, found_at) VALUES (?, ?, ?, 1, ?)",
					)
					.bind(id, `https://n${id}.example/`, `n${id}.example`, id),
			),
		);
		await run(`INSERT INTO prepared_finds (candidate_id, advice, reason, prepared_at)
			SELECT id, 'approved', 'Busy.', 1000 FROM candidates WHERE id >= 100`);
		const seen: Array<string> = [];
		for (const page of [1, 2]) {
			const body = await (await get(`/review?page=${page}`)).text();
			expect(tickedOn(body)).toHaveLength(page === 1 ? 50 : 0);
			expect(body.includes(`page=${page + 1}"`)).toBe(page === 1);
			seen.push(...inQueue(body));
		}
		// 80 new ones and the 6 from before, without the 50 in the panel.
		expect(seen).toHaveLength(36);
		expect(new Set(seen).size).toBe(36);
		expect(seen.filter((find) => find.startsWith("n1")).toSorted()[0]).toBe("n150.example");
	});

	it("needs to know what was on the page", async () => {
		expect((await post("/review/recommended")).status).toBe(400);
		expect((await post("/review/recommended", { until: "1000" }, { Cookie: "" })).status).toBe(403);
		expect(await count("decisions")).toBe(0);
	});
});

describe("a report", () => {
	it("shows what is wrong, and with which listing", async () => {
		await reportListing("wrong", "It moved last year");
		await reportListing("gone");
		const body = await (await get("/review/reports")).text();
		expect(body).toContain("<strong>2 reports</strong>");
		expect(body).toContain("Reports (2)");
		expect(body).toContain("Something is wrong or out of date");
		expect(body).toContain("It moved last year");
		expect(body).toContain("No note.");
		expect(body).toContain('href="https://harbor.example/" rel="noreferrer noopener"');
		expect(await publicPages(1)).not.toContain("It moved last year");
	});

	it("goes when it is closed, and leaves the listing and other reports alone", async () => {
		const report = await reportListing("wrong", "Prank");
		await reportListing("gone");
		const response = await handle(report, "close");
		expect(response.headers.get("Location")).toBe("/review/reports?done=closed#main");
		expect(await listing()).toMatchObject({ status: "listed" });
		expect(await row("reports", "true")).toMatchObject({ problem: "gone" });
		expect(await count("reports")).toBe(1);
		expect(await count("decisions")).toBe(0);
	});

	it("takes the listing down for good, with every report about it", async () => {
		const report = await reportListing("harmful", "Look at the front page");
		await reportListing("personal");
		const response = await handle(report, "take-down");
		expect(response.headers.get("Location")).toBe("/review/reports?done=taken-down#main");
		expect(await listing()).toMatchObject({ status: "removed" });
		expect(await count("reports")).toBe(0);
		expect(await row("removals", "true")).toMatchObject({
			url_key: "harbor.example",
			status: "approved",
			note: null,
		});
		const suggestion = await post("/submit", { address: "harbor.example" });
		expect(suggestion.status).toBe(409);
	});

	it("is handled once", async () => {
		const report = await reportListing("gone");
		const responses = await Promise.all([handle(report, "take-down"), handle(report, "close")]);
		expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([303, 409]);
		expect((await handle(report, "take-down")).status).toBe(409);
		expect((await handle(report, "close")).status).toBe(409);
	});

	it("can't take down a group without an address", async () => {
		await run(
			"INSERT INTO communities (id, name, evidence, status) VALUES (7, 'Den', 'second-hand', 'listed')",
		);
		const report = await reportListing("harmful", null, 7);
		expect(await (await get("/review/reports")).text()).not.toContain('value="take-down"');
		expect((await handle(report, "take-down")).status).toBe(409);
		expect(await count("reports")).toBe(1);
		expect(await count("removals")).toBe(0);
	});
});

describe("a listing that was taken down", () => {
	it.each(["listed", "hidden", "parked"])("is %s again when undone", async (status) => {
		const report = await reportListing("other");
		await run("UPDATE communities SET status = ?", status);
		await handle(report, "take-down");
		const body = await (await get("/review/decisions")).text();
		expect(body).toContain("Taken down after a report");
		expect((await undoLatest()).status).toBe(303);
		expect(await listing()).toMatchObject({ status });
		expect(await (await get("/review/decisions")).text()).toContain("Put back on the site");
		// And it can be taken down again.
		await handle(await reportListing("other"), "take-down");
		expect(await listing()).toMatchObject({ status: "removed" });
		expect((await undoLatest()).status).toBe(303);
		expect(await listing()).toMatchObject({ status });
	});

	it("can't be approved as a find until that is undone", async () => {
		await approve(1);
		const id = Number((await row("candidates", "id = 1"))?.["community_id"]);
		const approval = await latest();
		await handle(await reportListing("harmful", null, id), "take-down");
		const down = await latest();
		await post("/review/undo", { decision: approval });
		expect((await approve(1)).status).toBe(409);
		// Its approval was undone in the meantime, so undoing this doesn't show it.
		await post("/review/undo", { decision: down });
		expect(await row("communities", `id = ${id}`)).toMatchObject({ status: "hidden" });
		expect(await publicPages(id)).not.toContain("Tin Lantern");
		expect((await approve(1)).status).toBe(303);
	});
});

describe("the public pages", () => {
	it("never show anything that wasn't approved", async () => {
		await run("UPDATE candidates SET name = 'Secret ' || id");
		expect(await publicPages(1, 2, 3, 4)).not.toContain("Secret");
		await post("/review/finds/1", { decision: "rejected" });
		await approve(2, { name: "Secret 2", decision: "parked" });
		await post("/review/finds/3", { decision: "rejected" });
		const ids = [1, 2, 3, 4, (await row("candidates", "id = 2"))?.["community_id"]];
		expect(await publicPages(...ids)).not.toContain("Secret");
	});
});

async function giveTag(tag: string, basis: string): Promise<void> {
	await run("INSERT INTO find_tags (candidate_id, tag, basis) VALUES (1, ?, ?)", tag, basis);
}

const firstFind = async (): Promise<string> => (await get("/review/finds/1")).text();

describe("the tags that a find got by itself", () => {
	beforeEach(async () => {
		await run(`INSERT INTO tags (tag, label, group_name) VALUES
			('co-op', 'Co-op', 'Play style'), ('competitive', 'Competitive', 'Play style')`);
	});

	it("are ticked beside the prepared ones, with what they go by", async () => {
		await prepare(1, { tags: '["retro"]' });
		await giveTag("co-op", '{"name":true}');
		await giveTag("competitive", '{"description":true,"sections":3}');
		const page = await (await get("/review/finds/1")).text();
		expect(
			[...page.matchAll(/value="([a-z-]+)"\s+checked/g)].map(([, tag]) => tag).toSorted(),
		).toEqual(["co-op", "competitive", "retro"]);
		const queue = await (await get("/review?tag=co-op")).text();
		for (const body of [page, queue]) {
			expect(body.replaceAll(/\s+/g, " ")).toContain(
				"Tagged by itself:</strong> Co-op, going by its name; Competitive, going by its title or description and 3 sections.",
			);
		}
	});

	it("can be taken off, and stay off", async () => {
		await giveTag("co-op", '{"name":true}');
		await approve(1, { tags: "retro" });
		expect(await tagsOf(1)).toEqual(["retro"]);
		const last = await db.prepare("SELECT max(id) AS id FROM decisions").first<{ id: number }>();
		await post("/review/undo", { decision: String(last?.id) });
		const page = await (await get("/review/finds/1")).text();
		expect(page).not.toMatch(/value="co-op"\s+checked/);
		expect(page).not.toContain("Tagged by itself");
	});

	it("say why there are none, only while the tags exist", async () => {
		expect(await firstFind()).toContain("couldn&#39;t be read for a play style");
		await run("UPDATE candidates SET read_for_tags = 1");
		expect(await firstFind()).toContain("No sign of a play style");
		await prepare(1, { tags: '["co-op"]' });
		expect(await firstFind()).not.toContain("No sign of a play style");
		await run("DELETE FROM tags WHERE group_name = 'Play style'");
		expect(await firstFind()).not.toContain("play style");
	});
});

const waits = async (): Promise<boolean> => {
	const body = await (await get("/review")).text();
	return [...inQueue(body), ...tickedOn(body).map(String)].includes("4");
};

describe("a find that is a place of a listing", () => {
	beforeEach(async () => {
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id, found_at) VALUES
			(4, 'https://discord.gg/harbor', 'discord.gg/harbor', 'Harbor chat', 1, 1700000000)`);
		await prepare(4);
	});

	it("leaves the queue by itself, and comes back when that no longer holds", async () => {
		expect(await waits()).toBe(true);
		await run(`INSERT INTO community_links (community_id, url, kind)
			VALUES (1, 'https://www.discord.gg/harbor/', 'chat')`);
		expect(await waits()).toBe(false);
		expect(await textOf(4)).toContain("It belongs to a community that is listed already");
		await run("UPDATE communities SET status = 'hidden' WHERE id = 1");
		expect(await waits()).toBe(true);
		await run("UPDATE communities SET status = 'listed' WHERE id = 1");
		expect(await waits()).toBe(false);
		await run("DELETE FROM community_links");
		expect(await waits()).toBe(true);
	});

	it("can't be approved from a page that was opened before", async () => {
		await run(`INSERT INTO community_links (community_id, url, kind)
			VALUES (1, 'https://discord.gg/harbor', 'chat')`);
		await post("/review/finds/4", { ...details, decision: "approved" });
		await approveTicked([4], Math.floor(Date.now() / 1000) + 10);
		expect((await row("candidates", "id = 4"))?.["decision"]).toBe("pending");
		expect(await count("communities")).toBe(1);
	});

	it("can't be approved while the listing is taken down", async () => {
		await run(`INSERT INTO community_links (community_id, url, kind)
			VALUES (1, 'https://discord.gg/harbor', 'chat')`);
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		expect(await waits()).toBe(false);
		expect(await textOf(4)).toContain("We took this community down");
	});
});

const saveEdit = (fields: Record<string, string>): Promise<Response> =>
	approve(1, { decision: "edited", ...fields });
const sourceOfDetail = (detail: string): Promise<string | null> =>
	db
		.prepare(
			`SELECT sources.name FROM detail_sources JOIN sources ON sources.id = source_id
			WHERE community_id = (SELECT community_id FROM candidates WHERE id = 1) AND detail = ?`,
		)
		.bind(detail)
		.first<string>("name");

const decisionsText = async (): Promise<string> => (await get("/review/decisions")).text();

describe("editing an approved listing", () => {
	it("is offered beside the latest approval, while the listing is on the site", async () => {
		const link = 'href="/review/finds/tin.example"';
		await approve(1);
		expect((await decisionsText()).split(link)).toHaveLength(2);
		await undoLatest();
		expect(await decisionsText()).not.toContain(link);
		await approve(1, { decision: "parked" });
		expect(await decisionsText()).not.toContain(link);
		await undoLatest();
		await approve(1);
		expect((await decisionsText()).split(link)).toHaveLength(2);
		await run("UPDATE communities SET status = 'removed' WHERE url_key = 'tin.example'");
		expect(await decisionsText()).not.toContain(link);
	});

	it("starts with what the listing says now", async () => {
		await approve(1, { tags: "retro" });
		await run("UPDATE communities SET region = 'PT' WHERE url_key = 'tin.example'");
		const page = await (await get("/review/finds/tin.example")).text();
		expect(page).toContain("<h1>Edit listing</h1>");
		expect(page).toContain("Old games by lamplight.");
		expect(page).toContain('value="PT"');
		expect(page).toMatch(/value="retro"\s+checked/);
		expect(page).toContain('href="/communities/tin-lantern"');
		expect(page).not.toContain("Someone decided this already");
	});

	it("changes what the listing says, and nothing else", async () => {
		await approve(1, { tags: "retro" });
		const listing = await listingOf(1);
		const id = listing?.["id"];
		await run("UPDATE communities SET members = 12, last_checked_at = 99 WHERE id = ?", id);
		const find = await row("candidates", "id = 1");
		const checks = await row("checks", `community_id = ${id}`);
		const response = await saveEdit({
			name: "Tin Lamp",
			summary: "Newer words.",
			type: "genre",
			language: "de",
			region: "",
			tags: "cozy pc",
			notice: "Lit by hand",
			terms: "Ask first",
		});
		expect(response.status).toBe(303);
		expect(response.headers.get("Location")).toBe("/review/decisions?done=edited#main");
		expect(await listingOf(1)).toEqual({
			...listing,
			name: "Tin Lamp",
			summary: "Newer words.",
			type: "genre",
			language: "de",
			region: null,
			members: 12,
			last_checked_at: 99,
		});
		const { results: tags } = await db
			.prepare("SELECT tag FROM community_tags WHERE community_id = ? ORDER BY tag")
			.bind(id)
			.all();
		expect(tags).toEqual([{ tag: "cozy" }, { tag: "pc" }]);
		expect(await row("candidates", "id = 1")).toEqual({
			...find,
			notice: "Lit by hand",
			terms: "Ask first",
		});
		expect(await row("checks", `community_id = ${id}`)).toEqual(checks);
		expect(await count("decisions")).toBe(1);
		const page = await (await get("/communities/tin-lantern", {})).text();
		expect(page).toContain("Tin Lamp");
		expect(page).not.toContain("Ask first");
	});

	it("is offered beside a report, and goes back to the reports", async () => {
		const link = 'href="/review/finds/tin.example?from=reports"';
		const reportsText = async (): Promise<string> => (await get("/review/reports")).text();
		await approve(1);
		await reportListing("wrong", "The name is old", Number((await listingOf(1))?.["id"]));
		// This one has no find behind it, so there is nothing to edit it with.
		await reportListing("wrong");
		expect((await reportsText()).split(link)).toHaveLength(2);
		expect((await reportsText()).match(/Edit listing</g)).toHaveLength(1);

		const path = "/review/finds/tin.example?from=reports";
		const form = await (await get(path)).text();
		expect(form).toContain(`action="${path}#find"`);
		expect(form).toContain('href="/review/reports">Cancel</a>');
		const edited = { ...details, decision: "edited", name: "Tin Lamp" };
		const refused = await post(path, { ...edited, language: "english" });
		expect(refused.status).toBe(422);
		expect(await refused.text()).toContain(`action="${path}#find"`);
		const saved = await post(path, edited);
		expect(saved.headers.get("Location")).toBe("/review/reports?done=edited-report#main");
		expect(await listingOf(1)).toMatchObject({ name: "Tin Lamp" });
		expect(await count("reports")).toBe(2);

		await run("UPDATE communities SET status = 'hidden' WHERE url_key = 'tin.example'");
		expect(await reportsText()).not.toContain(link);
	});

	it("is offered beside a report about a group without an address", async () => {
		await approve(2, { name: "Whisper Den" });
		await reportListing("wrong", null, Number((await listingOf(2))?.["id"]));
		const body = await (await get("/review/reports")).text();
		expect(body).toContain('href="/review/finds/2?from=reports"');
	});

	it("credits the reviewer for what changed only", async () => {
		await approve(1);
		await run("INSERT INTO sources (id, name, can_display) VALUES (7, 'Lamp list', 1)");
		await run("UPDATE detail_sources SET source_id = 7");
		await saveEdit({ language: "de" });
		expect(await sourceOfDetail("language")).toBe("Reviewer");
		expect(await sourceOfDetail("region")).toBe("Lamp list");
		expect(await sourceOfDetail("name")).toBe("Lamp list");
	});

	it("keeps a word that the reviewer puts back in the name", async () => {
		await run("UPDATE candidates SET name = 'Tin Lantern Forums' WHERE id = 1");
		await approve(1, { name: "Tin Lantern Forums" });
		await nameAfterGroups(db);
		expect(await listingOf(1)).toMatchObject({ name: "Tin Lantern" });
		await saveEdit({ name: "Tin Lantern Forums" });
		await nameAfterGroups(db);
		expect(await listingOf(1)).toMatchObject({ name: "Tin Lantern Forums" });
	});

	it("works for a second-hand group without an address, which stays one", async () => {
		await approve(2, { name: "Whisper Den" });
		expect(await (await get("/review/decisions")).text()).toContain('href="/review/finds/2"');
		expect((await approve(2, { decision: "edited", name: "Whisper Hall" })).status).toBe(303);
		expect(await listingOf(2)).toMatchObject({
			name: "Whisper Hall",
			evidence: "second-hand",
			status: "listed",
		});
	});

	it("is refused with a reason, and nothing typed is lost", async () => {
		await approve(1);
		const before = await listingOf(1);
		const response = await saveEdit({
			name: "Typed name",
			language: "english",
			terms: "x",
			notice: "y",
		});
		expect(response.status).toBe(422);
		const page = await response.text();
		expect(page).toContain("<title>Not sent: ");
		expect(page).toContain('id="language-problem"');
		expect(page).toContain("Typed name");
		expect(page).toContain("Save changes");
		expect(await listingOf(1)).toEqual(before);
	});

	it("is refused when the listing isn't approved, or was taken off the site", async () => {
		expect((await saveEdit({ name: "Too soon" })).status).toBe(409);
		expect(await count("communities")).toBe(1);
		await approve(1);
		await undoLatest();
		expect((await saveEdit({ name: "Too late" })).status).toBe(409);
		await approve(1);
		await run("UPDATE communities SET status = 'removed' WHERE url_key = 'tin.example'");
		expect((await saveEdit({ name: "Taken down" })).status).toBe(409);
		expect(await listingOf(1)).toMatchObject({ name: "Tin Lantern" });
	});
});
