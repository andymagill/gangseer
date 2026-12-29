import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { linkErrands } from "../src/discovery/links.ts";
import { saveLeads } from "../src/discovery/leads.ts";
import { findUnseen, sendToPerson } from "../src/discovery/looks.ts";
import { rejectStaleLinks } from "../src/discovery/stale-links.ts";
import { updateBackingHourly } from "../src/discovery/unbacked.ts";
import { countWaiting, oneFind, waitingFinds } from "../src/review/queue.ts";

const db = env.DB;
const day = 86_400;
const now = 20_100 * day;
const later = now + 5 * day;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

/** Hands over the front page of a community, as the crawler does after opening it. */
async function look(id: number, html: string, at = now): Promise<void> {
	const url = await db
		.prepare("SELECT url FROM communities WHERE id = ?")
		.bind(id)
		.first<string>("url");
	const page = { url: new URL(url ?? ""), type: "text/html", text: `<body>${html}</body>` };
	await linkErrands.read(db, { key: String(id), url: url ?? "" }, { page }, at);
}

const fog = '<a href="https://fog.example/">Foggy Compass</a>';
const chat = '<a href="https://discord.gg/marmor">Marmor Parade</a>';
const plain = '<a href="/rules">Rules</a>';

/** The addresses in the review queue. */
async function queue(): Promise<Array<string | null>> {
	const finds = await waitingFinds(db, 1);
	expect((await countWaiting(db)).finds).toBe(finds.length);
	return finds.map(({ url_key: key }) => key);
}

async function unbacked(): Promise<Array<string>> {
	const { results } = await db
		.prepare("SELECT url_key FROM candidates WHERE unbacked = 1 ORDER BY url_key")
		.all<{ url_key: string }>();
	return results.map(({ url_key: key }) => key);
}

const need = (sites: number): Promise<D1Result> =>
	run("INSERT OR REPLACE INTO settings VALUES ('links_backing_sites', ?)", sites);

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"decisions",
		"looks",
		"prepared_finds",
		"lead_mentions",
		"link_looks",
		"candidates",
		"removals",
		"mentions",
		"community_links",
		"communities",
		"lanes",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run(`INSERT INTO sources (id, name, can_display) VALUES
		(1, 'Links from communities', 1), (2, 'Lamp list', 1), (3, 'Suggestion form', 1)`);
	await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
		(1, 'https://tin.example/', 'tin.example', 'Tin Lantern', 'measured', 'listed'),
		(2, 'https://copper.example/a/', 'copper.example/a', 'Copper Kettle', 'measured', 'listed'),
		(3, 'https://copper.example/b/', 'copper.example/b', 'Brass Kettle', 'measured', 'listed')`);
	await need(2);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("a link that nothing backs", () => {
	it("is kept as a mention, but is no find", async () => {
		await look(1, fog + chat);
		expect(await queue()).toEqual([]);
		expect(await unbacked()).toEqual(["discord.gg/marmor", "fog.example"]);
		const { results } = await db
			.prepare("SELECT mentioned_by, last_seen_day, from_friends FROM lead_mentions")
			.all();
		const mention = { mentioned_by: 1, last_seen_day: now / day, from_friends: 0 };
		expect(results).toEqual([mention, mention]);
		// Nobody opens it, and a filter that grows makes no decision about it.
		expect(await findUnseen(db, "Suggestion form", 9)).toEqual([]);
		await run("UPDATE candidates SET url = 'https://github.com/x' WHERE url_key = 'fog.example'");
		await rejectStaleLinks(db);
		expect(await db.prepare("SELECT count(*) AS n FROM decisions").first("n")).toBe(0);
	});

	it("becomes a find once a community on another site has it, found on that day", async () => {
		await look(1, fog + chat);
		await look(2, fog + chat, later);
		expect(await queue()).toEqual(["fog.example", "discord.gg/marmor"]);
		const { results } = await db.prepare("SELECT found_at, found_from FROM candidates").all();
		expect(results).toEqual([
			{ found_at: later, found_from: 1 },
			{ found_at: later, found_from: 1 },
		]);
	});

	it("needs separate sites, as many as the setting says", async () => {
		await look(2, fog);
		await look(3, fog);
		expect(await queue()).toEqual([]);
		await need(3);
		await look(1, fog);
		expect(await queue()).toEqual([]);
		await need(2);
		await updateBackingHourly(db);
		expect(await queue()).toEqual(["fog.example"]);
	});

	it("is a find at once among partners or friends", async () => {
		await look(1, `${chat}<h2>Our partners</h2>${fog}`);
		expect(await queue()).toEqual(["fog.example"]);
		// A later look that only finds it elsewhere takes that back.
		await look(1, fog, later);
		expect(await queue()).toEqual([]);
	});

	it("becomes a find when a directory turns it up, or a visitor suggests it", async () => {
		await look(1, fog + chat);
		await run("INSERT INTO lanes (id, source_id, phrase, language) VALUES (1, 2, 'x', '')");
		await saveLeads(db, [{ url: "https://fog.example/", sourceId: 2, laneId: 1 }], later);
		await sendToPerson(db, "discord.gg/marmor");
		expect(await queue()).toEqual(["discord.gg/marmor"]);
		await updateBackingHourly(db);
		expect(await unbacked()).toEqual([]);
		expect(await queue()).toHaveLength(2);
	});

	it("waits until the queue has room, and takes none before", async () => {
		await run("INSERT INTO settings VALUES ('discovery_most_waiting', 1)");
		await look(1, fog + chat);
		expect(await unbacked()).toHaveLength(2);
		await look(2, fog + chat, later);
		expect(await queue()).toEqual(["fog.example"]);
		await run("DELETE FROM settings WHERE name = 'discovery_most_waiting'");
		await updateBackingHourly(db);
		expect(await queue()).toHaveLength(2);
	});

	it("is told apart where it looks like another find", async () => {
		await look(1, fog);
		await run(`INSERT INTO candidates (id, url, url_key, name, source_id) VALUES
			(99, 'https://other.example/', 'other.example', 'Foggy Compass', 2)`);
		expect((await oneFind(db, 99))?.duplicates.shown).toMatchObject([{ status: "unbacked" }]);
	});
});

describe("switching the rule", () => {
	it("changes nothing while the setting is missing", async () => {
		await run("DELETE FROM settings");
		await look(1, fog + chat);
		expect(await queue()).toHaveLength(2);
		await updateBackingHourly(db);
		expect(await queue()).toHaveLength(2);
	});

	it("takes waiting links that aren't backed out of the queue, and back when it is off", async () => {
		await run("DELETE FROM settings");
		await look(1, fog + chat);
		await need(2);
		await updateBackingHourly(db);
		expect(await queue()).toEqual([]);
		await run("DELETE FROM settings");
		await updateBackingHourly(db);
		expect(await queue()).toHaveLength(2);
	});

	it.each([
		"INSERT INTO prepared_finds (candidate_id, advice, reason) SELECT id, 'approved', 'x' FROM candidates",
		"INSERT INTO looks (candidate_id, restored_at) SELECT id, 1 FROM candidates",
		"INSERT INTO decisions (candidate_id, decision) SELECT id, 'undone' FROM candidates",
		// From before we noted where it stands, so its page has to be looked at first.
		"UPDATE lead_mentions SET from_friends = NULL",
		"UPDATE candidates SET source_id = 2",
	])("leaves the rest alone: %s", async (sql) => {
		await run("DELETE FROM settings");
		await look(1, fog);
		await run(sql);
		await need(2);
		await updateBackingHourly(db);
		expect(await queue()).toEqual(["fog.example"]);
	});

	it("goes by communities that are still approved", async () => {
		await look(1, fog);
		await look(2, fog);
		expect(await queue()).toEqual(["fog.example"]);
		await run("UPDATE communities SET status = 'hidden' WHERE id = 2");
		await updateBackingHourly(db);
		expect(await queue()).toEqual([]);
	});

	it("notes where the link to a decided find stands, to compare the rule with decisions", async () => {
		await look(1, fog);
		await run("UPDATE candidates SET decision = 'rejected', decided_at = 1");
		await look(1, `<h2>Friends</h2>${fog}`, later);
		expect(
			await db.prepare("SELECT from_friends, last_seen_day FROM lead_mentions").first(),
		).toEqual({ from_friends: 1, last_seen_day: now / day });
		expect(await queue()).toEqual([]);
	});

	it("writes nothing when nothing changed, and says so when it fails", async () => {
		await look(1, fog);
		await look(1, plain, later);
		const batch = vi.spyOn(db, "batch");
		await updateBackingHourly(db);
		expect(batch).not.toHaveBeenCalled();
		const error = vi.spyOn(console, "error").mockReturnValue();
		vi.spyOn(db, "prepare").mockImplementation(() => {
			throw new Error("down");
		});
		await updateBackingHourly(db);
		expect(error).toHaveBeenCalledOnce();
	});
});

it("leaves links that nothing backs out of the page about the crawler", async () => {
	await look(1, fog);
	const signedIn = await exports.default.fetch(
		new Request("https://gangseer.example/review/sign-in", {
			method: "POST",
			body: new URLSearchParams({ key: "made-up-review-key-for-the-tests-only" }),
			headers: { Origin: "https://gangseer.example" },
			redirect: "manual",
		}),
	);
	const headers = { Cookie: signedIn.headers.get("Set-Cookie")?.split(";")[0] ?? "" };
	const date = new Date(now * 1000).toISOString().slice(0, 10);
	const page = await exports.default.fetch(
		new Request(`https://gangseer.example/review/crawler/${date}`, { headers }),
	);
	const body = await page.text();
	expect(body).toContain("Nothing new was found on this day.");
	expect(body).toContain("New finds: 0");
});
