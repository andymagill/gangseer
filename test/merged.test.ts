import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { badgeFor } from "../src/badge/badge.ts";
import { findCurrent, findFrontAddresses } from "../src/fronts.ts";
import { madeUpStatusSettings, madeUpVisitorSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const secret = "made-up-secret"; // As in vitest.config.ts.
const day = 86_400_000;
const longSlug = "чайная-лига";

/** Each test starts two days later, so that no kept setting carries over. */
let now = Date.parse("2027-03-01T08:00:00Z");

/** Cached pages and names would hide changes, so each request has an address of its own. */
let site = "";
let sites = 0;
function newSite(): void {
	sites += 1;
	site = `https://test-${sites}.gangseer.example`;
}

function open(path: string, init?: RequestInit): Promise<Response> {
	newSite();
	return exports.default.fetch(new Request(site + path, { redirect: "manual", ...init }));
}

function send(path: string, fields: Record<string, string>): Promise<Response> {
	newSite();
	const body = new URLSearchParams(fields).toString();
	return exports.default.fetch(
		new Request(site + path, {
			method: "POST",
			redirect: "manual",
			headers: {
				Origin: site,
				"Content-Type": "application/x-www-form-urlencoded",
				"Content-Length": String(body.length),
				"CF-Connecting-IP": "203.0.113.5",
			},
			body,
		}),
	);
}

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

/** Merges as the review queue does, as far as the public pages can tell. */
async function merge(from: number, into: number): Promise<void> {
	await run("UPDATE communities SET status = 'hidden' WHERE id = ?", from);
	await run(
		"INSERT INTO joins (into_id, community_id, status_was, added) VALUES (?, ?, 'listed', '{}')",
		into,
		from,
	);
}

/** Where an address leads to, or the status of the answer when it doesn't lead anywhere. */
async function leadsTo(path: string): Promise<string | number> {
	const response = await open(path);
	return response.headers.get("Location") ?? response.status;
}

/** What the badge of a listing says. */
async function word(listing: number | string): Promise<string | undefined> {
	const { path } = await badgeFor(listing, "https://gangseer.example", secret);
	const response = await open(path);
	expect(response.status).toBe(200);
	return /<title>([^<]+)<\/title>/.exec(await response.text())?.[1];
}

/** The listing that a report about an address is filed for, or null when it is refused. */
async function reported(address: string): Promise<number | null> {
	await run("DELETE FROM reports");
	const response = await send("/report", { address, problem: "wrong" });
	const id = await db.prepare("SELECT community_id FROM reports").first<number>("community_id");
	expect(response.status).toBe(id === null ? 422 : 200);
	return id;
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	now += 2 * day;
	vi.useFakeTimers({ toFake: ["Date"], now });
	await db.batch(
		["joins", "reports", "history", "mentions", "communities", "settings"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
	await run(
		`INSERT INTO communities (id, slug, url, url_key, name, evidence, status) VALUES
			(1, 'teapot-forum', 'https://forum.example/', 'forum.example', 'Teapot Forum', 'measured', 'listed'),
			(2, 'teapot-chat', 'https://chat.example/', 'chat.example', 'Teapot Chat', 'measured', 'listed'),
			(3, NULL, 'https://wiki.example/', 'wiki.example', 'Teapot Wiki', 'measured', 'listed'),
			(4, ?, 'https://league.example/', 'league.example', 'Чайная лига', 'measured', 'listed')`,
		longSlug,
	);
	await saveSettings({ ...madeUpStatusSettings, reports_waiting: 5 });
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("the page of a merged listing", () => {
	it("leads to the listing that it is part of now", async () => {
		await merge(2, 1);
		expect(await leadsTo("/communities/teapot-chat")).toBe("/communities/teapot-forum");
		expect(await leadsTo("/communities/2")).toBe("/communities/teapot-forum");
		expect(await leadsTo("/communities/teapot-forum")).toBe(200);
		expect(await leadsTo("/communities/1")).toBe("/communities/teapot-forum");
	});

	it("has moved for good, but browsers ask again, so that undoing works", async () => {
		await merge(2, 1);
		const response = await open("/communities/teapot-chat");
		expect(response.status).toBe(301);
		expect(response.headers.get("Cache-Control")).toBe("no-cache");
		expect(await response.text()).toBe("");
		const head = await open("/communities/teapot-chat", { method: "HEAD" });
		expect(head.status).toBe(301);
		// A name in place of a number is an ordinary redirect, as before.
		expect((await open("/communities/1")).status).toBe(302);
		// This is kept for ten minutes, and nothing else on the way is kept at all.
		const names = await exports.CommunityNames.fetch(`${site}/teapot-chat`);
		expect(names.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=600");
	});

	it("leads there at once after several merges", async () => {
		await merge(2, 1);
		await merge(1, 4);
		const address = `/communities/${encodeURIComponent(longSlug)}`;
		expect(await leadsTo("/communities/teapot-chat")).toBe(address);
		expect(await leadsTo("/communities/teapot-forum")).toBe(address);
		expect(await leadsTo(address)).toBe(200);
	});

	it("leads to a number while the listing has no name in its address", async () => {
		await merge(2, 3);
		expect(await leadsTo("/communities/teapot-chat")).toBe("/communities/3");
		expect(await leadsTo("/communities/3")).toBe(200);
	});

	it("is back once the merge is undone", async () => {
		await merge(2, 1);
		await run("UPDATE joins SET undone_at = unixepoch()");
		// Hidden for another reason.
		expect(await leadsTo("/communities/teapot-chat")).toBe(404);
		await run("UPDATE communities SET status = 'listed' WHERE id = 2");
		expect(await (await open("/communities/teapot-chat")).text()).toContain("Teapot Chat");
	});

	it.each(["hidden", "parked", "removed"])(
		"isn't found while the listing that it leads to is %s",
		async (status) => {
			await merge(2, 1);
			await run("UPDATE communities SET status = ? WHERE id = 1", status);
			const response = await open("/communities/teapot-chat");
			expect(response.status).toBe(404);
			expect(response.headers.get("Location")).toBeNull();
			expect(await response.text()).toBe(await (await open("/communities/no-such-page")).text());
		},
	);

	it("isn't found once the listing was taken down itself", async () => {
		await merge(2, 1);
		await run("UPDATE communities SET status = 'removed' WHERE id = 2");
		expect(await leadsTo("/communities/teapot-chat")).toBe(404);
		expect(await leadsTo("/communities/2")).toBe(404);
	});

	it("leads there too while only the front of the old page is still cached", async () => {
		await merge(2, 1);
		newSite();
		const response = await exports.CommunityPages.fetch(
			new Request(`${site}/communities/teapot-chat`, { redirect: "manual" }),
		);
		expect(response.status).toBe(301);
		expect(response.headers.get("Location")).toBe("/communities/teapot-forum");
		expect(response.headers.get("Cache-Control")).toBe("no-cache");
	});

	it("isn't in the site map", async () => {
		await merge(2, 1);
		const addresses = await findFrontAddresses(db, Math.floor(now / day));
		expect(addresses).toContain("/communities/teapot-forum");
		expect(addresses).not.toContain("/communities/teapot-chat");
	});
});

describe("the page of a merged listing, with the visitor check", () => {
	beforeEach(async () => {
		await merge(2, 1);
		await saveSettings(madeUpVisitorSettings);
		vi.spyOn(globalThis, "fetch").mockImplementation(() =>
			Promise.resolve(Response.json({ success: true })),
		);
	});

	it("leads visitors and search engines without a pass to the front of the other page", async () => {
		const response = await open("/communities/teapot-chat");
		expect(response.status).toBe(301);
		expect(response.headers.get("Location")).toBe("/communities/teapot-forum");
		expect(await response.text()).toBe("");
		expect(JSON.stringify([...response.headers])).not.toMatch(/Teapot Forum|forum\.example/);
		const front = await open("/communities/teapot-forum");
		expect(front.status).toBe(200);
		expect(front.headers.get("Link")).toBe(`<${site}/communities/teapot-forum>; rel="canonical"`);
		const text = await front.text();
		expect(text).toContain("Quick check");
		expect(text).toContain("Teapot Forum");
		expect(text).not.toContain("forum.example/");
	});

	it("leads visitors with a pass to the page itself", async () => {
		const sent = await send("/communities/teapot-forum", {
			"cf-turnstile-response": "a-token-12345",
		});
		expect(sent.status).toBe(303);
		const headers = { Cookie: sent.headers.get("Set-Cookie")?.split(";")[0] ?? "" };
		const response = await open("/communities/teapot-chat", { headers });
		expect(response.status).toBe(301);
		expect(response.headers.get("Location")).toBe("/communities/teapot-forum");
		const page = await (await open("/communities/teapot-forum", { headers })).text();
		expect(page).not.toContain("Quick check");
		expect(page).toContain("https://forum.example/");
	});

	it("leaves the site map to the other one", async () => {
		const map = await (await open("/sitemap.xml")).text();
		expect(map).toContain("/communities/teapot-forum<");
		expect(map).not.toContain("teapot-chat");
	});
});

describe("the badge of a merged listing", () => {
	beforeEach(async () => {
		// The first listing is steady, and the others have no readings.
		const today = Math.floor(now / day);
		await run(
			`UPDATE communities SET posts_total = 9000, last_post_day = ?, last_checked_at = ? WHERE id = 1`,
			today,
			Math.floor(now / 1000),
		);
		const read = db.prepare(
			"INSERT INTO history (community_id, day, posts_total) VALUES (1, ?, ?)",
		);
		await db.batch(
			Array.from({ length: 11 }, (_, week) =>
				read.bind(today - 7 * (10 - week), 8000 + 100 * week),
			),
		);
	});

	it("goes on with the word of the listing that it is part of now", async () => {
		expect(await word("teapot-chat")).toBe("Gangseer: Listed");
		await merge(2, 1);
		// Also the badges from when addresses held numbers.
		expect([await word("teapot-chat"), await word(2)]).toEqual([
			"Gangseer: Active",
			"Gangseer: Active",
		]);
		expect(await word("teapot-forum")).toBe("Gangseer: Active");
	});

	it("follows several merges, and says nothing about a listing that isn't shown", async () => {
		await merge(4, 2);
		await merge(2, 1);
		expect(await word(longSlug)).toBe("Gangseer: Active");
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		expect(await word(longSlug)).toBe("Gangseer");
	});

	it("has its own word again once the merge is undone", async () => {
		await merge(2, 1);
		await run("UPDATE joins SET undone_at = unixepoch()");
		await run("UPDATE communities SET status = 'listed' WHERE id = 2");
		expect(await word("teapot-chat")).toBe("Gangseer: Listed");
	});
});

describe("a report about a merged listing", () => {
	it.each(["/communities/teapot-chat", "/communities/2", "https://chat.example", "chat.example"])(
		"is about the listing that it is part of now: %s",
		async (address) => {
			await merge(2, 1);
			expect(await reported(address)).toBe(1);
			await merge(1, 4);
			expect(await reported(address)).toBe(4);
		},
	);

	it("is refused while that one isn't shown", async () => {
		await merge(2, 1);
		await run("UPDATE communities SET status = 'parked' WHERE id = 1");
		expect(await reported("/communities/teapot-chat")).toBeNull();
		expect(await reported("chat.example")).toBeNull();
	});

	it("is about the listing itself once the merge is undone", async () => {
		await merge(2, 1);
		await run("UPDATE joins SET undone_at = unixepoch()");
		expect(await reported("chat.example")).toBeNull();
		await run("UPDATE communities SET status = 'listed' WHERE id = 2");
		expect(await reported("chat.example")).toBe(2);
	});
});

it("finds nothing at an address that never stood for a listing", async () => {
	expect(await findCurrent(db, 999)).toBeUndefined();
	expect(await findCurrent(db, "no-such-page")).toBeUndefined();
});
