import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { recordEffort, saveLeads } from "../src/discovery/leads.ts";

const db = env.DB;
const now = 3_786_998_400;

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await db.batch(
		[
			"candidates",
			"removals",
			"community_links",
			"communities",
			"lane_weeks",
			"lanes",
			"sources",
		].map((table) => db.prepare(`DELETE FROM ${table}`)),
	);
	await db.batch([
		db.prepare("INSERT INTO sources (id, name) VALUES (1, 'Made-up directory')"),
		db.prepare("INSERT INTO lanes (id, source_id, phrase) VALUES (2, 1, 'made up')"),
	]);
});

describe("saving leads", () => {
	it("keeps the lane and the time", async () => {
		const lead = { url: "https://www.tin.example/?sid=1", name: " Tin\n Fans ", sourceId: 1 };
		expect(await saveLeads(db, [{ ...lead, laneId: 2 }], now)).toBe(1);
		expect(await db.prepare("SELECT * FROM candidates").first()).toMatchObject({
			url: "https://www.tin.example/?sid=1",
			url_key: "tin.example",
			name: "Tin Fans",
			source_id: 1,
			lane_id: 2,
			found_at: now,
			decision: "pending",
		});
	});

	it("names a find after its group, not one of its places", async () => {
		const leads = [
			{ url: "https://tin.example/", name: "Tin Lantern Forums", sourceId: 1 },
			{ url: "https://copper.example/", name: "The Forums", sourceId: 1 },
			{ url: "https://pewter.example/", sourceId: 1 },
			{ url: "https://discord.gg/kettle", name: "Tin Kettle: Discord", sourceId: 1 },
			{ url: "https://discord.gg/town", name: "Springfield: Discord", sourceId: 1 },
		];
		expect(await saveLeads(db, leads, now)).toBe(5);
		const { results } = await db
			.prepare("SELECT name FROM candidates ORDER BY url_key")
			.all<{ name: string | null }>();
		expect(results.map(({ name }) => name)).toEqual([
			"The Forums",
			"Tin Kettle",
			"Springfield: Discord",
			null,
			"Tin Lantern",
		]);
	});

	it("leaves out the places of a listing, until its approval is undone", async () => {
		await db.batch([
			db.prepare(
				`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
					(1, 'https://listed.example/', 'listed.example', 'Listed', 'measured', 'listed'),
					(2, 'https://gone.example/', 'gone.example', 'Gone', 'measured', 'removed')`,
			),
			db.prepare(
				`INSERT INTO community_links (community_id, url, kind) VALUES
					(1, 'https://discord.gg/listed', 'chat'),
					(1, 'https://www.reddit.com/r/listed/', 'other'),
					(1, 'https://steamcommunity.com/groups/listed', 'other'),
					(2, 'https://t.me/gone', 'chat')`,
			),
		]);
		const leads = [
			"https://discord.gg/listed/",
			"https://reddit.com/r/listed",
			"https://steamcommunity.com/groups/listed?utm_source=a",
			"https://t.me/gone",
		].map((url) => ({ url, sourceId: 1 }));
		expect(await saveLeads(db, leads, now)).toBe(0);
		await db.prepare("UPDATE communities SET status = 'hidden'").run();
		expect(await saveLeads(db, leads, now)).toBe(4);
	});

	it("leaves out what is known, removed or no public address", async () => {
		await db.batch([
			db.prepare(
				`INSERT INTO communities (url, url_key, name, evidence)
				VALUES ('https://listed.example/', 'listed.example', 'Listed', 'measured')`,
			),
			db.prepare("INSERT INTO removals (url_key) VALUES ('asked.example')"),
			db.prepare("INSERT INTO removals (url_key, status) VALUES ('kept.example', 'rejected')"),
			db.prepare(
				`INSERT INTO candidates (url, url_key, source_id, decision, found_at, decided_at)
				VALUES ('https://no.example/', 'no.example', 1, 'rejected', 1, 1),
					('https://parked.example/', 'parked.example', 1, 'parked', 1, 1)`,
			),
		]);
		const addresses = [
			"https://listed.example/",
			"https://asked.example/",
			"https://no.example/",
			"https://parked.example/",
			"https://127.0.0.1/",
			"mailto:name@tin.example",
			"https://kept.example/",
			"https://new.example/",
			"http://www.new.example",
		];
		expect(
			await saveLeads(
				db,
				addresses.map((url) => ({ url, sourceId: 1 })),
				now,
			),
		).toBe(2);
		expect(await saveLeads(db, [], now)).toBe(0);
	});
});

/** Each find, and the other sources that found it. */
async function foundBy(): Promise<Array<[string, unknown]>> {
	const { results } = await db
		.prepare("SELECT url_key, found_by FROM candidates ORDER BY url_key")
		.all<{ url_key: string; found_by: string | null }>();
	return results.map(({ url_key: key, found_by: by }) => [
		key,
		by === null ? null : (JSON.parse(by) as unknown),
	]);
}

describe("finding a known address again", () => {
	const day = Math.floor(now / 86_400);

	beforeEach(async () => {
		await db.batch([
			db.prepare("INSERT INTO sources (id, name) VALUES (3, 'Made-up search')"),
			db.prepare("INSERT INTO lanes (id, source_id, phrase) VALUES (4, 3, 'made up')"),
			db.prepare(
				`INSERT INTO candidates (url, url_key, source_id, decision, found_at, decided_at) VALUES
					('https://waits.example/', 'waits.example', 1, 'pending', 1, NULL),
					('https://no.example/', 'no.example', 1, 'rejected', 1, 1),
					('https://parked.example/', 'parked.example', 1, 'parked', 1, 1)`,
			),
		]);
	});

	it("notes each other source that found it, with the latest day, whatever was decided", async () => {
		const leads = ["https://waits.example/", "https://no.example/", "http://www.parked.example"];
		expect(
			await saveLeads(
				db,
				leads.map((url) => ({ url, sourceId: 3, laneId: 4 })),
				now,
			),
		).toBe(0);
		const once = [
			["no.example", { 3: day }],
			["parked.example", { 3: day }],
			["waits.example", { 3: day }],
		];
		expect(await foundBy()).toEqual(once);
		// The same day writes nothing, a later one moves the day on.
		await saveLeads(db, [{ url: leads[0] ?? "", sourceId: 3, laneId: 4 }], now + 60);
		expect(await foundBy()).toEqual(once);
		await saveLeads(db, [{ url: leads[0] ?? "", sourceId: 3, laneId: 4 }], now + 86_400);
		expect((await foundBy())[2]).toEqual(["waits.example", { 3: day + 1 }]);
	});

	it("leaves out the source that found it first, links of communities, and a new find", async () => {
		await saveLeads(
			db,
			[
				{ url: "https://waits.example/", sourceId: 1, laneId: 2 },
				// From a link, which lead_mentions keeps.
				{ url: "https://no.example/", sourceId: 3 },
				{ url: "https://new.example/", sourceId: 3, laneId: 4 },
			],
			now,
		);
		expect(await foundBy()).toEqual([
			["new.example", null],
			["no.example", null],
			["parked.example", null],
			["waits.example", null],
		]);
	});
});

it("adds up what a lane did in a week", async () => {
	await recordEffort(db, 2, { requests: 1, found: 0 }, now);
	await recordEffort(db, 2, { requests: 2, found: 3 }, now + 60);
	expect((await db.prepare("SELECT * FROM lane_weeks").all()).results).toMatchObject([
		{ lane_id: 2, week: Math.floor(now / 604_800), requests: 3, found: 3 },
	]);
});
