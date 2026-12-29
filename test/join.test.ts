import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { findLinks } from "../src/communities/community.ts";
import { findCredits } from "../src/communities/credits.ts";
import { findDueChecks } from "../src/crawler/checks.ts";
import { fillDetails } from "../src/details/fill.ts";
import { findListings } from "../src/details/listings.ts";
import { saveVisit } from "../src/details/save.ts";
import { linkErrands } from "../src/discovery/links.ts";
import { saveLeads } from "../src/discovery/leads.ts";
import type { Item } from "../src/review/decide.ts";
import { list, takeDown, turnDown, undo } from "../src/review/decide.ts";
import {
	joinFind,
	joinsMade,
	likelyListings,
	mergeListing,
	mergeObstacle,
	oneListing,
	searchListings,
	undoJoin,
} from "../src/review/join.ts";
import { countWaiting, waitingFinds } from "../src/review/queue.ts";
import { madeUpDetailSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const now = Math.floor(Date.UTC(2090, 0, 2, 9) / 1000);
const today = Math.floor(now / 86_400);

type Row = Record<string, string | number | null>;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function rows(sql: string, ...values: Array<unknown>): Promise<Array<Row>> {
	const { results } = await db
		.prepare(sql)
		.bind(...values)
		.all<Row>();
	return results;
}

async function values(sql: string, ...bound: Array<unknown>): Promise<Array<unknown>> {
	return (await rows(sql, ...bound)).map((row) => Object.values(row)[0]);
}

const status = (id: number): Promise<string | null> =>
	db.prepare("SELECT status FROM communities WHERE id = ?").bind(id).first<string>("status");

const links = (id: number): Promise<Array<Row>> =>
	rows(
		"SELECT url, url_key, kind, source_id FROM community_links WHERE community_id = ? ORDER BY url",
		id,
	);

const tags = (id: number): Promise<Array<unknown>> =>
	values("SELECT tag FROM community_tags WHERE community_id = ? ORDER BY tag", id);

const watched = [
	"candidates",
	"checks",
	"communities",
	"community_links",
	"community_tags",
	"decisions",
	"detail_sources",
	"detail_status",
	"history",
	"lead_mentions",
	"mentions",
	"removals",
	"reports",
];

/** Everything that a join could change, apart from `joins` itself. */
async function snapshot(): Promise<Record<string, Array<string>>> {
	const results = await db.batch(watched.map((table) => db.prepare(`SELECT * FROM ${table}`)));
	return Object.fromEntries(
		results.map(({ results: found }, index) => [
			watched[index],
			found.map((row) => JSON.stringify(row)).toSorted(),
		]),
	);
}

const latest = async (): Promise<number> =>
	Number((await values("SELECT max(id) FROM joins"))[0] ?? 0);

const waitingIds = async (): Promise<Array<number>> =>
	(await waitingFinds(db, 1)).map(({ id }) => id);

const undoLatest = async (): Promise<boolean> => undoJoin(db, await latest());

/** Hands the front page of a listing over, as the crawler does after opening it. */
async function look(id: number, ...addresses: Array<[url: string, text: string]>): Promise<void> {
	const url = String((await values("SELECT url FROM communities WHERE id = ?", id))[0]);
	const text = addresses.map(([href, words]) => `<a href="${href}">${words}</a>`).join(" ");
	await linkErrands.read(
		db,
		{ key: String(id), url },
		{ page: { url: new URL(url), type: "text/html", text: `<html><body>${text}</body></html>` } },
		now,
	);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

// 1 is the forum, 2 a second listing of the same community, 3 and 4 are others. Find 1 is its chat.
beforeEach(async () => {
	const tables = [
		"joins",
		"looks",
		"prepared_finds",
		"link_looks",
		"decisions",
		"reports",
		"lead_mentions",
		"candidates",
		"removals",
		"checks",
		"history",
		"mentions",
		"community_tags",
		"community_links",
		"detail_sources",
		"detail_status",
		"communities",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run(`INSERT INTO sources (id, name, can_display, credit_text) VALUES
		(1, 'Links from communities', 1, NULL), (2, 'Gangseer', 1, NULL), (3, 'Reviewer', 1, NULL),
		(4, 'Made-up directory', 1, 'From the made-up directory'), (5, 'Not allowed', 0, NULL)`);
	await run("INSERT INTO settings VALUES ('links_per_day', 5), ('links_every_days', 13)");
	await run(`INSERT INTO communities (id, slug, url, url_key, name, summary, evidence, status) VALUES
		(1, 'tin-lantern-forum', 'https://tin.example/', 'tin.example', 'Tin Lantern Forum', 'Typed.', 'measured', 'listed'),
		(2, 'tin-lanterns', 'https://lantern.example/forum/', 'lantern.example/forum', 'Tin Lanterns', 'Typed too.', 'measured', 'listed'),
		(3, 'copper-kettle', 'https://copper.example/', 'copper.example', 'Copper Kettle', NULL, 'measured', 'listed'),
		(4, 'foggy-compass', 'https://fog.example/', 'fog.example', 'Foggy Compass', NULL, 'measured', 'listed')`);
	await run("INSERT INTO checks (community_id) VALUES (1), (2), (3), (4)");
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id, unopened) VALUES
		(1, 'https://discord.gg/tin', 'discord.gg/tin', 'Tin Lanterns Discord', 1, 'platform'),
		(2, 'https://marmor.example/', 'marmor.example', 'Marmor Parade', 4, NULL),
		(3, NULL, NULL, 'Whisper Den', 1, NULL)`);
	await run(
		`INSERT INTO candidates (id, url, url_key, name, source_id, decision, decided_at, community_id)
		SELECT id + 10, url, url_key, name, 1, 'approved', 5, id FROM communities`,
	);
	await run(
		`INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day) VALUES (1, 1, 10), (1, 3, 11), (1, 4, 12), (2, 2, 13), (2, 3, 9)`,
	);
});

/** Find 1, to be approved. */
const item: Item = {
	id: 1,
	details: {
		name: "Tin Chat",
		summary: null,
		type: null,
		language: null,
		region: null,
		tags: [],
	},
	visit: false,
};

describe("a find that is part of a listing", () => {
	it("becomes one of its places, with who linked to it", async () => {
		await run("INSERT INTO mentions VALUES (1, 4, 'name', 7, 4)");
		expect(await joinFind(db, 1, 1)).toBe(true);
		expect(await links(1)).toEqual([
			{ url: "https://discord.gg/tin", url_key: "discord.gg/tin", kind: "chat", source_id: null },
		]);
		expect(await rows("SELECT * FROM mentions ORDER BY mentioned_by")).toEqual([
			{ community_id: 1, mentioned_by: 3, how: "link", last_seen_day: 11, source_id: null },
			{ community_id: 1, mentioned_by: 4, how: "name", last_seen_day: 7, source_id: 4 },
		]);
		expect(await values("SELECT decision FROM candidates WHERE id = 1")).toEqual(["pending"]);
		expect(await waitingIds()).not.toContain(1);
		expect(await countWaiting(db)).toMatchObject({ finds: 2 });
	});

	it("waits again after undoing, as if nothing had happened", async () => {
		await run("INSERT INTO mentions VALUES (1, 4, 'name', 7, 4)");
		const before = await snapshot();
		await joinFind(db, 1, 1);
		expect(await snapshot()).not.toEqual(before);
		expect(await undoLatest()).toBe(true);
		expect(await snapshot()).toEqual(before);
		expect(await waitingIds()).toContain(1);
		expect(await undoLatest()).toBe(false);
		// The same can be done again.
		expect(await joinFind(db, 1, 1)).toBe(true);
	});

	it.each([
		["https://marmor.example/", "marmor.example", "site"],
		["https://wiki.marmor.example/", "wiki.marmor.example", "wiki"],
		["https://marmor.example/wiki/Start", "marmor.example/wiki/Start", "wiki"],
		["https://marmor.example/wikipedia-night", "marmor.example/wikipedia-night", "site"],
		["https://steamcommunity.com/groups/marmor", "steamcommunity.com/groups/marmor", "other"],
	])("says what the address is, and never a forum: %s", async (url, key, kind) => {
		await run("UPDATE candidates SET url = ?, url_key = ? WHERE id = 2", url, key);
		await joinFind(db, 2, 1);
		expect(await links(1)).toMatchObject([{ url, url_key: key, kind }]);
	});

	it("keeps the source of the address for its credit, unless that can't be displayed", async () => {
		await joinFind(db, 2, 1);
		expect(await links(1)).toMatchObject([{ source_id: 4 }]);
		expect(await findCredits(db, { listings: [1], linksOf: [1] })).toMatchObject([
			{ text: "From the made-up directory" },
		]);
		await undoLatest();
		await run("UPDATE candidates SET source_id = 5 WHERE id = 2");
		await joinFind(db, 2, 1);
		expect(await links(1)).toMatchObject([{ source_id: null }]);
		expect(await findLinks(db, 1)).toHaveLength(2);
	});

	it("happens once, however often it is sent", async () => {
		const outcomes = await Promise.all([
			joinFind(db, 1, 1),
			joinFind(db, 1, 1),
			joinFind(db, 1, 3),
		]);
		expect(outcomes.filter(Boolean)).toHaveLength(1);
		expect(await joinFind(db, 1, 1)).toBe(false);
		expect(await values("SELECT count(*) FROM joins")).toEqual([1]);
		expect(await values("SELECT count(*) FROM community_links")).toEqual([1]);
	});

	it.each([
		"UPDATE candidates SET decision = 'rejected', decided_at = 5 WHERE id = 1",
		"UPDATE candidates SET url = NULL, url_key = NULL WHERE id = 1",
		"UPDATE candidates SET url = 'irc://tin.example/' WHERE id = 1",
		"INSERT INTO removals (url_key, status) VALUES ('discord.gg/tin', 'approved')",
		"INSERT INTO communities (url, url_key, name, evidence) VALUES ('https://discord.gg/tin', 'discord.gg/tin', 'X', 'second-hand')",
		"INSERT INTO community_links (community_id, url, kind) VALUES (3, 'https://discord.gg/tin', 'chat')",
		"UPDATE communities SET status = 'hidden' WHERE id = 1",
		"UPDATE communities SET status = 'removed' WHERE id = 1",
		"INSERT INTO removals (url_key) VALUES ('tin.example')",
	])("is refused when there is something in the way: %s", async (sql) => {
		await run(sql);
		const before = await snapshot();
		expect(await joinFind(db, 1, 1)).toBe(false);
		expect(await snapshot()).toEqual(before);
		expect(await latest()).toBe(0);
	});

	it("is refused for what doesn't exist", async () => {
		expect(await joinFind(db, 99, 1)).toBe(false);
		expect(await joinFind(db, 1, 99)).toBe(false);
		expect(await undoJoin(db, 99)).toBe(false);
	});

	it("can be part of a parked listing", async () => {
		await run("UPDATE communities SET status = 'parked' WHERE id = 1");
		expect(await joinFind(db, 1, 1)).toBe(true);
	});

	it("can't be approved or parked while it is joined", async () => {
		await joinFind(db, 1, 1);
		expect(await list(db, [item], "approved")).toBe(false);
		expect(await list(db, [item], "parked")).toBe(false);
		expect(await values("SELECT count(*) FROM decisions")).toEqual([0]);
		await undoLatest();
		expect(await list(db, [item], "approved")).toBe(true);
	});

	it("is either approved or joined when both happen at once", async () => {
		const outcomes = await Promise.all([list(db, [item], "approved"), joinFind(db, 1, 1)]);
		expect(outcomes.filter(Boolean)).toHaveLength(1);
		expect(await values("SELECT count(*) FROM decisions")).toEqual([outcomes[0] ? 1 : 0]);
	});

	it("can't be turned down in another tab while it is joined", async () => {
		await joinFind(db, 1, 1);
		expect(await turnDown(db, 1)).toBe(false);
		expect(await undoLatest()).toBe(true);
		expect(await turnDown(db, 1)).toBe(true);
	});

	it("can be joined to another listing when the first is no longer approved", async () => {
		await joinFind(db, 1, 3);
		const approval = await run(
			"INSERT INTO decisions (candidate_id, decision) VALUES (13, 'approved')",
		);
		await undo(db, approval.meta.last_row_id);
		expect(await waitingIds()).toContain(1);
		expect(await joinFind(db, 1, 1)).toBe(true);
		expect(await links(3)).toEqual([]);
		expect(await links(1)).toHaveLength(1);
		expect(await joinsMade(db, 1)).toMatchObject([
			{ into: { id: 1 }, undone_at: null, can_undo: 1 },
			{ into: { id: 3 }, undone_at: expect.any(Number), can_undo: 0 },
		]);
	});
});

/** Gives listing 2 something of everything, some of which listing 1 has too. */
async function fill(): Promise<void> {
	await run(`INSERT INTO community_links (community_id, url, kind, source_id) VALUES
		(1, 'https://t.me/tin', 'chat', 4),
		(2, 'https://t.me/tin/', 'chat', 1),
		(2, 'https://discord.gg/tin', 'chat', 2),
		(2, 'https://board.lantern.example/', 'forum', NULL),
		(2, 'https://wiki.lantern.example/', 'wiki', 1),
		(2, 'https://lantern.example/forum', 'forum', 1),
		(2, 'https://tin.example', 'site', 4),
		(2, 'https://steamcommunity.com/groups/tin', 'other', 4)`);
	await run(`INSERT INTO community_tags VALUES (1, 'retro'), (2, 'retro'), (2, 'pc'), (2, 'cozy')`);
	await run(`INSERT INTO mentions VALUES
		(1, 3, 'name', 20, 4), (2, 3, 'link', 30, NULL), (2, 4, 'name', 31, 4), (2, 1, 'link', 32, NULL),
		(1, 2, 'link', 33, NULL), (3, 2, 'name', 34, 4), (4, 2, 'link', 35, NULL), (4, 1, 'link', 21, NULL)`);
	await run(
		"INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day) VALUES (1, 2, 40), (11, 2, 41), (12, 1, 42)",
	);
	await run(
		"UPDATE lead_mentions SET from_friends = 1 WHERE candidate_id = 2 AND mentioned_by = 2",
	);
	await run("INSERT INTO history VALUES (2, 100, 5, 6, 7, 8)");
	await run(`INSERT INTO detail_sources (community_id, detail, source_id) VALUES
		(2, 'tags', 3), (2, 'address', 4)`);
	await run(`INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day) VALUES
		(1, 'links', 5, 5), (2, 'links', 5, 5)`);
}

describe("a listing that is merged into another", () => {
	it("gives the other one what that lacks", async () => {
		await fill();
		const own = await rows("SELECT * FROM communities WHERE id = 1");
		expect(await mergeListing(db, 2, 1)).toBe(true);
		expect(await links(1)).toEqual([
			{
				url: "https://board.lantern.example/",
				url_key: "board.lantern.example",
				kind: "other",
				source_id: null,
			},
			{ url: "https://discord.gg/tin", url_key: "discord.gg/tin", kind: "chat", source_id: null },
			{
				url: "https://lantern.example/forum/",
				url_key: "lantern.example/forum",
				kind: "other",
				source_id: 4,
			},
			{
				url: "https://steamcommunity.com/groups/tin",
				url_key: "steamcommunity.com/groups/tin",
				kind: "other",
				source_id: 4,
			},
			{ url: "https://t.me/tin", url_key: "t.me/tin", kind: "chat", source_id: 4 },
			{
				url: "https://wiki.lantern.example/",
				url_key: "wiki.lantern.example",
				kind: "wiki",
				source_id: null,
			},
		]);
		expect(await tags(1)).toEqual(["cozy", "pc", "retro"]);
		expect(await rows("SELECT * FROM mentions WHERE community_id = 1 ORDER BY 2")).toEqual([
			{ community_id: 1, mentioned_by: 2, how: "link", last_seen_day: 33, source_id: null },
			{ community_id: 1, mentioned_by: 3, how: "name", last_seen_day: 20, source_id: 4 },
			{ community_id: 1, mentioned_by: 4, how: "name", last_seen_day: 31, source_id: 4 },
		]);
		expect(await rows("SELECT * FROM mentions WHERE mentioned_by = 1 ORDER BY 1")).toEqual([
			{ community_id: 2, mentioned_by: 1, how: "link", last_seen_day: 32, source_id: null },
			{ community_id: 3, mentioned_by: 1, how: "name", last_seen_day: 34, source_id: 4 },
			{ community_id: 4, mentioned_by: 1, how: "link", last_seen_day: 21, source_id: null },
		]);
		expect(await rows("SELECT * FROM lead_mentions WHERE mentioned_by = 1 ORDER BY 1")).toEqual([
			{ candidate_id: 1, mentioned_by: 1, last_seen_day: 10, from_friends: null },
			{ candidate_id: 2, mentioned_by: 1, last_seen_day: 13, from_friends: 1 },
			{ candidate_id: 12, mentioned_by: 1, last_seen_day: 42, from_friends: null },
		]);
		expect(await rows("SELECT * FROM communities WHERE id = 1")).toEqual(own);
		expect(await status(2)).toBe("hidden");
		// What it had stays with it.
		expect(await links(2)).toHaveLength(7);
		expect(await tags(2)).toHaveLength(3);
		expect(await values("SELECT count(*) FROM checks WHERE community_id = 2")).toEqual([1]);
	});

	it.each(["listed", "parked"])("is as it was after undoing: %s", async (was) => {
		await fill();
		await run("UPDATE communities SET status = ? WHERE id = 2", was);
		const before = await snapshot();
		await mergeListing(db, 2, 1);
		expect(await snapshot()).not.toEqual(before);
		expect(await undoLatest()).toBe(true);
		expect(await snapshot()).toEqual(before);
		expect(await undoLatest()).toBe(false);
		expect(await snapshot()).toEqual(before);
		// Again, and the other way around.
		expect(await mergeListing(db, 1, 2)).toBe(true);
		expect(await undoLatest()).toBe(true);
		expect(await snapshot()).toEqual(before);
	});

	it("leaves what the other one got in the meantime", async () => {
		await fill();
		await mergeListing(db, 2, 1);
		await run("INSERT INTO community_tags VALUES (1, 'in-person')");
		await run(`INSERT INTO community_links (community_id, url, kind) VALUES
			(1, 'https://new.example/', 'other')`);
		await undoLatest();
		expect(await tags(1)).toEqual(["in-person", "retro"]);
		expect((await links(1)).map(({ url }) => url)).toEqual([
			"https://new.example/",
			"https://t.me/tin",
		]);
	});

	it("happens once, and only in one direction", async () => {
		await fill();
		const outcomes = await Promise.all([
			mergeListing(db, 2, 1),
			mergeListing(db, 2, 1),
			mergeListing(db, 1, 2),
			mergeListing(db, 2, 3),
		]);
		expect(outcomes.filter(Boolean)).toHaveLength(1);
		expect(await values("SELECT count(*) FROM joins")).toEqual([1]);
		const undone = await Promise.all([undoLatest(), undoLatest()]);
		expect(undone.filter(Boolean)).toHaveLength(1);
	});

	it.each([
		["UPDATE communities SET status = 'hidden' WHERE id = 1", undefined],
		["UPDATE communities SET status = 'removed' WHERE id = 1", undefined],
		["INSERT INTO removals (url_key) VALUES ('tin.example')", undefined],
		["UPDATE communities SET status = 'hidden' WHERE id = 2", "gone"],
		["UPDATE communities SET status = 'removed' WHERE id = 2", "gone"],
		["INSERT INTO removals (url_key, status) VALUES ('lantern.example/forum', 'approved')", "gone"],
		["INSERT INTO reports (community_id, problem) VALUES (2, 'wrong')", "reported"],
	])("is refused when there is something in the way: %s", async (sql, reason) => {
		await run(sql);
		const before = await snapshot();
		expect(await mergeListing(db, 2, 1)).toBe(false);
		expect(await snapshot()).toEqual(before);
		expect(await latest()).toBe(0);
		expect(await mergeObstacle(db, 2)).toBe(reason);
	});

	it("can't be merged into itself, or be one that doesn't exist", async () => {
		expect(await mergeListing(db, 1, 1)).toBe(false);
		expect(await mergeListing(db, 1, 99)).toBe(false);
		expect(await mergeListing(db, 99, 1)).toBe(false);
		expect(await mergeObstacle(db, 99)).toBe("gone");
	});

	it("isn't a listing of its own any more", async () => {
		expect(await mergeObstacle(db, 2)).toBeUndefined();
		expect(await oneListing(db, 2)).toEqual({
			id: 2,
			slug: "tin-lanterns",
			name: "Tin Lanterns",
			language: null,
			url: "https://lantern.example/forum/",
			status: "listed",
		});
		await mergeListing(db, 2, 1);
		expect(await mergeObstacle(db, 2)).toBe("merged");
		expect(await oneListing(db, 2)).toBeUndefined();
		expect(await joinFind(db, 1, 2)).toBe(false);
		expect(await mergeListing(db, 3, 2)).toBe(false);
	});

	it("can be known only by name", async () => {
		await run(`INSERT INTO communities (id, name, evidence, status) VALUES
			(5, 'Whisper Den', 'second-hand', 'listed'), (6, 'Whispers', 'second-hand', 'parked')`);
		await run("INSERT INTO mentions VALUES (5, 3, 'name', 50, NULL), (6, 4, 'name', 51, NULL)");
		await run(
			"INSERT INTO community_links (community_id, url, kind) VALUES (5, 'https://t.me/den', 'chat')",
		);
		const before = await snapshot();
		// Both ways around, because the other one has no address to compare with then.
		for (const [from, into] of [
			[5, 1],
			[5, 6],
			[1, 5],
		] as const) {
			expect(await mergeListing(db, from, into)).toBe(true);
			await undoLatest();
			expect(await snapshot()).toEqual(before);
		}
		await mergeListing(db, 5, 1);
		expect(await links(1)).toMatchObject([{ url: "https://t.me/den" }]);
		expect(await values("SELECT mentioned_by FROM mentions WHERE community_id = 1")).toEqual([3]);
	});
});

const setTagSource = (id: number, from: number): Promise<D1Result> =>
	run(
		"INSERT INTO detail_sources (community_id, detail, source_id) VALUES (?, 'tags', ?)",
		id,
		from,
	);

describe("tags of a merged listing", () => {
	beforeEach(async () => {
		await run("INSERT INTO community_tags VALUES (1, 'retro'), (2, 'pc')");
	});

	it.each([
		["nobody's", undefined, undefined, true],
		["the reviewer's", 3, undefined, true],
		["our own", 2, 4, true],
		["those of the same directory", 4, 4, true],
		["those of a directory", 4, undefined, false],
		["those of a directory, next to the reviewer's", 4, 3, false],
	])("are shared when no credit gets lost: %s", async (_, theirs, own, isShared) => {
		if (theirs !== undefined) {
			await setTagSource(2, theirs);
		}
		if (own !== undefined) {
			await setTagSource(1, own);
		}
		const before = await snapshot();
		expect(await mergeListing(db, 2, 1)).toBe(true);
		expect(await tags(1)).toEqual(isShared ? ["pc", "retro"] : ["retro"]);
		await undoLatest();
		expect(await snapshot()).toEqual(before);
	});

	it.each([1, 2])("stay where they are when those of listing %i are withheld", async (id) => {
		await setTagSource(id, 5);
		const before = await snapshot();
		expect(await mergeListing(db, 2, 1)).toBe(true);
		expect(await tags(1)).toEqual(id === 1 ? [] : ["retro"]);
		await undoLatest();
		expect(await snapshot()).toEqual(before);
	});

	it("take a summary that we made ourselves with them, which is then written again", async () => {
		await run(
			"INSERT INTO detail_sources (community_id, detail, source_id) VALUES (1, 'summary', 2)",
		);
		await mergeListing(db, 2, 1);
		expect(await values("SELECT summary FROM communities WHERE id = 1")).toEqual([null]);
		const [listing] = await findListings(db, 1);
		expect(listing?.details).toContainEqual(
			expect.objectContaining({ detail: "summary", known: false, fillable: true }),
		);
	});
});

describe("several joins", () => {
	it("are undone from the last to the first", async () => {
		await fill();
		await joinFind(db, 2, 3);
		const before = await snapshot();
		// The first becomes part of the second, which becomes part of the third.
		await mergeListing(db, 2, 1);
		const first = await latest();
		const between = await snapshot();
		await mergeListing(db, 1, 3);
		const second = await latest();
		const after = await snapshot();
		expect((await links(3)).map(({ url_key: key }) => key)).toEqual(
			expect.arrayContaining([
				"tin.example",
				"lantern.example/forum",
				"discord.gg/tin",
				"t.me/tin",
			]),
		);
		expect(await tags(3)).toEqual(["cozy", "pc", "retro"]);
		expect(await joinsMade(db, 1)).toMatchObject([
			{ id: second, can_undo: 1 },
			{ id: first, can_undo: 0 },
			{ kind: "find", can_undo: 1 },
		]);

		expect(await undoJoin(db, first)).toBe(false);
		expect(await snapshot()).toEqual(after);
		expect(await undoJoin(db, second)).toBe(true);
		expect(await snapshot()).toEqual(between);
		expect(await undoJoin(db, first)).toBe(true);
		expect(await snapshot()).toEqual(before);
	});

	it("to one listing can be undone in any order", async () => {
		await fill();
		const before = await snapshot();
		await mergeListing(db, 2, 1);
		const first = await latest();
		await joinFind(db, 2, 1);
		const second = await latest();
		expect(await undoJoin(db, first)).toBe(true);
		expect(await links(1)).toHaveLength(2);
		expect(await undoJoin(db, second)).toBe(true);
		expect(await snapshot()).toEqual(before);
	});

	it("are listed with what was joined, latest first", async () => {
		await run("UPDATE communities SET language = 'pt-BR' WHERE id = 2");
		await joinFind(db, 1, 1);
		await mergeListing(db, 2, 1);
		await undoLatest();
		const into = { id: 1, slug: "tin-lantern-forum", name: "Tin Lantern Forum", language: null };
		expect(await joinsMade(db, 1)).toEqual([
			{
				id: await latest(),
				into,
				kind: "listing",
				name: "Tin Lanterns",
				language: "pt-BR",
				url: "https://lantern.example/forum/",
				joined_at: expect.any(Number),
				undone_at: expect.any(Number),
				can_undo: 0,
			},
			{
				id: (await latest()) - 1,
				into,
				kind: "find",
				name: "Tin Lanterns Discord",
				language: null,
				url: "https://discord.gg/tin",
				joined_at: expect.any(Number),
				undone_at: null,
				can_undo: 1,
			},
		]);
		await run(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30)
			INSERT INTO joins (into_id, candidate_id, added, undone_at) SELECT 1, 1, '{}', 5 FROM n`);
		expect(await joinsMade(db, 1)).toHaveLength(25);
		expect(await joinsMade(db, 2)).toHaveLength(8);
	});
});

const approvalOf = async (find: number): Promise<number> =>
	(await run("INSERT INTO decisions (candidate_id, decision) VALUES (?, 'approved')", find)).meta
		.last_row_id;

describe("other decisions in the meantime", () => {
	it("keep a listing off the site when its approval was undone", async () => {
		await mergeListing(db, 2, 1);
		expect(await undo(db, await approvalOf(12))).toBe(true);
		// Its address still belongs to the other one, so it doesn't wait.
		expect(await waitingIds()).not.toContain(12);
		expect(await undoLatest()).toBe(true);
		expect(await status(2)).toBe("hidden");
		expect(await waitingIds()).toContain(12);
	});

	it("keep a parked listing away when its decision was undone", async () => {
		await run("UPDATE communities SET status = 'parked' WHERE id = 2");
		await run("UPDATE candidates SET decision = 'parked' WHERE id = 12");
		await mergeListing(db, 2, 1);
		await undoLatest();
		expect(await status(2)).toBe("parked");
		await mergeListing(db, 2, 1);
		await run("UPDATE candidates SET decision = 'pending', decided_at = NULL WHERE id = 12");
		await undoLatest();
		expect(await status(2)).toBe("hidden");
	});

	it("never put a merged listing back on the site by approving it again", async () => {
		await mergeListing(db, 2, 1);
		await undo(db, await approvalOf(12));
		await undo(db, await approvalOf(11));
		expect(await list(db, [{ ...item, id: 12 }], "approved")).toBe(false);
		expect(await undoLatest()).toBe(true);
		expect(await list(db, [{ ...item, id: 12 }], "approved")).toBe(true);
	});

	it("leave a listing that was taken down itself", async () => {
		await mergeListing(db, 2, 1);
		await run("UPDATE communities SET status = 'removed' WHERE id = 2");
		expect(await undoLatest()).toBe(true);
		expect(await status(2)).toBe("removed");
		expect(await links(1)).toEqual([]);
	});

	it("keep all of a community away when it is taken down, until that is undone", async () => {
		await joinFind(db, 1, 1);
		const find = await latest();
		await mergeListing(db, 2, 1);
		const listing = await latest();
		await run("INSERT INTO reports (id, community_id, problem) VALUES (1, 1, 'harmful')");
		expect(await takeDown(db, 1)).toBe(true);

		expect(await undoJoin(db, find)).toBe(false);
		expect(await undoJoin(db, listing)).toBe(false);
		expect((await joinsMade(db, 1)).map((made) => made.can_undo)).toEqual([0, 0]);
		expect(await waitingIds()).not.toContain(1);
		expect(await joinFind(db, 1, 3)).toBe(false);
		// Nor do they come back from other pages.
		await look(
			3,
			["https://discord.gg/tin", "Tin Lantern"],
			["https://lantern.example/forum/", "Tin Lanterns"],
		);
		expect(await links(3)).toEqual([]);
		expect(await values("SELECT community_id FROM mentions WHERE mentioned_by = 3")).not.toContain(
			2,
		);
		expect(
			await saveLeads(
				db,
				[
					{ url: "https://lantern.example/forum/", sourceId: 1 },
					{ url: "https://discord.gg/tin", sourceId: 1 },
				],
				now,
			),
		).toBe(0);

		const [down] = await values("SELECT max(id) FROM decisions");
		expect(await undo(db, Number(down))).toBe(true);
		expect(await undoJoin(db, find)).toBe(true);
		expect(await undoJoin(db, listing)).toBe(true);
		expect(await status(2)).toBe("listed");
	});
});

const keys = (plan: Array<{ key: string }>): Array<string> => plan.map(({ key }) => key);

describe("the crawler", () => {
	it("doesn't visit a merged listing, but still visits other hidden ones", async () => {
		await run("UPDATE communities SET status = 'hidden' WHERE id = 4");
		await mergeListing(db, 2, 1);
		const due = async (): Promise<Array<number>> =>
			(await findDueChecks(db, today, 9)).checks.map(({ id }) => id);
		expect(await due()).toEqual([1, 3, 4]);
		// Its address became a place of the other one, whose own address is still the one to read.
		expect((await findDueChecks(db, today, 9)).checks[0]?.url).toBe("https://tin.example/");
		await undoLatest();
		expect(await due()).toEqual([1, 2, 3, 4]);
	});

	it("doesn't look at its links or fill in its details", async () => {
		await saveSettings(madeUpDetailSettings);
		await mergeListing(db, 2, 1);
		expect(keys(await linkErrands.plan(db, today, 9)).toSorted()).toEqual(["1", "3", "4"]);
		expect(keys(await fillDetails.plan(db, today, 9)).toSorted()).toEqual(["1", "3", "4"]);
		// Also when it was planned before.
		const before = await snapshot();
		await look(2, ["https://t.me/lantern", "Telegram"], ["https://new.example/", "New"]);
		expect(await snapshot()).toEqual(before);
	});

	it("never lets go of what was joined by hand", async () => {
		await fill();
		await joinFind(db, 2, 1);
		await mergeListing(db, 2, 1);
		const before = await links(1);
		await look(1, ["https://copper.example/", "Copper Kettle"]);
		expect(await links(1)).toEqual(before);
		// Neither when its page calls some of them its own, and later doesn't.
		await look(1, ["https://discord.gg/tin", "Discord"]);
		await look(1, ["https://copper.example/", "Copper Kettle"]);
		expect(await links(1)).toEqual(before);
		await saveVisit(
			db,
			1,
			{ links: [{ url: "https://t.me/elsewhere", kind: "chat" }] },
			[],
			1,
			today,
		);
		expect(await links(1)).toEqual(before);
	});

	it("doesn't bring a joined find or a merged listing back as a lead", async () => {
		await joinFind(db, 1, 1);
		await mergeListing(db, 2, 1);
		const finds = await values("SELECT count(*) FROM candidates");
		for (const id of [1, 3]) {
			await look(
				id,
				["https://discord.gg/tin", "Tin Lantern"],
				["https://lantern.example/forum/", "Tin Lanterns"],
			);
		}
		expect(await values("SELECT count(*) FROM candidates")).toEqual(finds);
		expect(await waitingIds()).toEqual([2, 3]);
		// A link to a place of a listing is a mention of the listing, and it never mentions itself.
		expect(
			await rows(
				"SELECT community_id, mentioned_by, last_seen_day FROM mentions WHERE mentioned_by IN (1, 3)",
			),
		).toEqual([{ community_id: 1, mentioned_by: 3, last_seen_day: today }]);
	});
});

const search = async (words: string, without?: number): Promise<Array<number>> =>
	(await searchListings(db, words, without)).map(({ id }) => id);

describe("the search", () => {
	it.each([
		["", []],
		["   ", []],
		["https://", []],
		["tin", [1, 2]],
		["LANTERNS", [2]],
		["lantern", [2, 1]],
		["forum tin", [1]],
		["tin kettle", []],
		["Tin Lanterns", [2]],
		["copper.exam", [3]],
		["https://www.Copper.example/", [3]],
		["http://lantern.example/forum", [2]],
		["www.fog.example", [4]],
		["/communities/tin-lanterns", [2]],
		["https://gangseer.example/communities/tin-lanterns?x=1", [2]],
		["https://gangseer.example/communities/3", [3]],
		["%", []],
		["t_n", []],
	])("finds a part of a name or address: '%s'", async (words, found) => {
		expect(await search(words)).toEqual(found);
	});

	it("ignores case in every alphabet, and takes signs as they are", async () => {
		await run("UPDATE communities SET name = 'Чайная Лига', slug = 'чайная-лига' WHERE id = 3");
		await run("UPDATE communities SET name = ? WHERE id = 4", String.raw`100%_\ "Fog"`);
		expect(await search("чайная")).toEqual([3]);
		expect(await search("ЛИГА чайная")).toEqual([3]);
		expect(
			await search("/communities/%D1%87%D0%B0%D0%B9%D0%BD%D0%B0%D1%8F-%D0%BB%D0%B8%D0%B3%D0%B0"),
		).toEqual([3]);
		expect(await search(String.raw`%_\ "fog"`)).toEqual([4]);
	});

	it("takes long words, and any address of a group on a platform", async () => {
		await run("UPDATE communities SET url_key = 'discord.gg/AbC' WHERE id = 4");
		expect(await search("https://discord.com/invite/AbC")).toEqual([4]);
		expect(await search(`https://${"a".repeat(180)}.example/`)).toEqual([]);
	});

	it("leaves out what nothing can be joined to", async () => {
		await run("UPDATE communities SET status = 'parked' WHERE id = 1");
		expect(await search("tin")).toEqual([1, 2]);
		expect(await search("tin", 1)).toEqual([2]);
		await mergeListing(db, 2, 1);
		expect(await search("tin")).toEqual([1]);
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		expect(await search("tin")).toEqual([]);
	});

	it("shows the best 24", async () => {
		await run(`WITH RECURSIVE n (i) AS (SELECT 10 UNION ALL SELECT i + 1 FROM n WHERE i < 49)
			INSERT INTO communities (id, name, evidence, status) SELECT i, 'A tin ' || i, 'second-hand', 'listed' FROM n`);
		const found = await search("tin");
		expect(found).toHaveLength(24);
		expect(found.slice(0, 3)).toEqual([1, 2, 10]);
	});
});

const likely = async (what: { find: number } | { listing: number }): Promise<Array<number>> =>
	(await likelyListings(db, what)).map(({ id }) => id);

describe("the most likely listings", () => {
	it("for a find are those with the same name and those that link to it, latest first", async () => {
		// 1 has the name too, and 2 only the name.
		expect(await likely({ find: 1 })).toEqual([1, 4, 3, 2]);
		expect((await likelyListings(db, { find: 1 }))[0]).toEqual(await oneListing(db, 1));
	});

	it("go by the name that was worked out too", async () => {
		await run("DELETE FROM lead_mentions");
		await run("UPDATE candidates SET name = 'Discord' WHERE id = 1");
		expect(await likely({ find: 1 })).toEqual([]);
		await run(`INSERT INTO prepared_finds (candidate_id, advice, reason, name) VALUES
			(1, 'approved', 'Made up.', 'The Foggy Compass Server')`);
		expect(await likely({ find: 1 })).toEqual([4]);
	});

	it("are on the same site, unless many share it", async () => {
		await run("DELETE FROM lead_mentions");
		await run("UPDATE candidates SET url_key = 'copper.example/chat' WHERE id = 2");
		expect(await likely({ find: 2 })).toEqual([3]);
		await run("UPDATE candidates SET url_key = 'discord.gg/marmor' WHERE id = 2");
		await run("UPDATE communities SET url_key = 'discord.gg/copper' WHERE id = 3");
		expect(await likely({ find: 2 })).toEqual([]);
	});

	it("for a listing are those that mention it, or that it mentions", async () => {
		await run(
			"INSERT INTO mentions VALUES (1, 3, 'link', 5, NULL), (4, 1, 'link', 6, NULL), (3, 1, 'link', 4, NULL)",
		);
		expect(await likely({ listing: 1 })).toEqual([4, 3, 2]);
		await mergeListing(db, 4, 3);
		expect(await likely({ listing: 1 })).toEqual([3, 2]);
	});

	it("are six at most, with room for the same name", async () => {
		await run(`WITH RECURSIVE n (i) AS (SELECT 20 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
			INSERT INTO communities (id, url, url_key, name, evidence, status)
			SELECT i, 'https://s' || i || '.example/', 's' || i || '.example', 'S' || i, 'measured', 'listed' FROM n`);
		await run(
			"INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day) SELECT 1, id, id FROM communities WHERE id >= 20",
		);
		expect(await likely({ find: 1 })).toEqual([1, 29, 28, 27, 26, 2]);
	});

	it("are none for what doesn't exist", async () => {
		expect(await likely({ find: 99 })).toEqual([]);
		expect(await likely({ listing: 99 })).toEqual([]);
	});
});
