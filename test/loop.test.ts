import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { laneErrands } from "../src/discovery/lanes.ts";
import { hasRoom, saveLeads } from "../src/discovery/leads.ts";
import type { LoopLane, Results } from "../src/discovery/loop.ts";
import { chooseLanes, noResults, scoreLane, varyLanes } from "../src/discovery/loop.ts";
import type { DiscoverySettings } from "../src/settings.ts";
import { deleteTag, mergeTag } from "../src/review/tags.ts";
import { saveSettings } from "./made-up.ts";

const db = env.DB;
const today = 43_834;
const week = Math.floor(today / 7);

/** Obviously made up. The real values are private and must never be copied here. */
const settings: DiscoverySettings = {
	discovery_recent_weeks: 3,
	discovery_start_requests: 11,
	discovery_start_listed: 1,
	discovery_start_second_hand: 1,
	discovery_credit_listed: 9,
	discovery_credit_second_hand: 2,
	discovery_untried_percent: 25,
	discovery_rare_percent: 77,
	discovery_slow_requests: 22,
	discovery_slow_times: 5,
	discovery_variations_per_day: 3,
	discovery_most_waiting: 6,
};

function lane(id: number, changes: Partial<LoopLane> = {}, results: Partial<Results> = {}) {
	return {
		id,
		sourceId: 1,
		phrase: `phrase ${id}`,
		language: "",
		tag: null,
		address: "https://directory.example/{phrase}?in={language}",
		triedDay: today - 50,
		isUnfinished: false,
		repeatDays: 7,
		requestsPerDay: 99,
		variedFrom: null,
		rarity: 0,
		...changes,
		results: { ...noResults, ...results },
	};
}

const choose = (lanes: Array<LoopLane>, limit: number, day = today): Array<number> =>
	chooseLanes(lanes, settings, limit, day).map(({ id }) => id);

type Row = Record<string, string | number | null>;

function run(sql: string, ...values: Array<string | number | null>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function rows(sql: string): Promise<Array<Row>> {
	return (await db.prepare(sql).all<Row>()).results;
}

/** A find of a lane in a certain week, with a listing when it was approved. */
async function addFind(id: number, laneId: number, decision: string, evidence = "measured") {
	if (decision === "approved") {
		await run(
			`INSERT INTO communities (id, url, url_key, name, evidence, status, language)
			VALUES (?1, 'https://c' || CAST(?1 AS INTEGER) || '.example/', 'c' || CAST(?1 AS INTEGER) || '.example', 'C', ?2, 'listed', 'en')`,
			id,
			evidence,
		);
	}
	await run(
		`INSERT INTO candidates
			(id, url, url_key, source_id, lane_id, found_at, decision, decided_at, community_id)
		VALUES (?1, 'https://c' || CAST(?1 AS INTEGER) || '.example/', 'c' || CAST(?1 AS INTEGER) || '.example', 1, ?2, ?3, ?4,
			iif(?4 = 'pending', NULL, 1), iif(?4 = 'approved', ?1, NULL))`,
		id,
		laneId,
		week * 604_800 + 5,
		decision,
	);
}

const plan = async (limit = 9): Promise<Array<string>> =>
	(await laneErrands.plan(db, today, limit)).map(({ key }) => key);

const score = (results: Partial<Results>, rarity = 0): number =>
	scoreLane(lane(1, { rarity }, results), settings);

const vary = (lanes: Array<LoopLane>, limit = 9) => varyLanes(lanes, settings, limit);

describe("the score of a lane", () => {
	it("goes by approved finds for the effort", () => {
		const good = score({ requests: 10, found: 3, listed: 3 });
		expect(good).toBeGreaterThan(score({ requests: 40, found: 3, listed: 3 }));
		expect(good).toBeGreaterThan(score({ requests: 10, found: 30 }));
		expect(score({})).toBeGreaterThan(score({ requests: 10 }));
	});

	it("rates second-hand finds apart from full listings", () => {
		const full = { requests: 10, found: 2, listed: 2 };
		const secondHand = { requests: 10, found: 2, secondHand: 2 };
		expect(score(full)).toBeGreaterThan(score(secondHand));
		expect(score(secondHand)).toBeGreaterThan(score({ requests: 10, found: 2 }));
		const without = { ...settings, discovery_credit_second_hand: 0 };
		expect(scoreLane(lane(1, {}, secondHand), without)).toBe(
			scoreLane(lane(1, {}, { requests: 10, found: 2 }), without),
		);
	});

	it("doesn't blame a lane for finds that nobody has judged yet", () => {
		expect(score({ requests: 10, found: 4, waiting: 4 })).toBe(score({}));
		expect(score({ requests: 10, found: 4, waiting: 2 })).toBe(score({ requests: 5, found: 4 }));
	});

	it("is higher for rare languages and tags", () => {
		expect(score({}, 1)).toBeGreaterThan(score({}, 0.5));
		expect(score({}, 0.5)).toBeGreaterThan(score({}));
	});
});

describe("the choice of lanes", () => {
	const good = { requests: 10, found: 5, listed: 5 };
	const bad = { requests: 10, found: 5 };

	it("prefers good lanes, and leaves out those that aren't due", () => {
		const lanes = [
			lane(1, {}, bad),
			lane(2, {}, good),
			lane(3, { triedDay: today - 6 }, good),
			lane(4, { triedDay: today - 6, isUnfinished: true }, good),
			lane(5),
		];
		expect(choose(lanes, 3)).toEqual([2, 4, 5]);
		expect(choose(lanes, 9)).toEqual([2, 4, 5, 1]);
	});

	it("keeps some places for lanes that were never tried", () => {
		const lanes = [1, 2, 3, 4, 5, 6].map((id) =>
			id > 4 ? lane(id, { triedDay: null }) : lane(id, {}, good),
		);
		expect(choose(lanes, 4)).toEqual([5, 1, 2, 3]);
		// Even with one place a day, their turn comes on one day in four.
		const days = [0, 1, 2, 3].map((day) => choose(lanes, 1, today + day)[0] ?? 0);
		expect(days.filter((id) => id > 4)).toHaveLength(1);
	});

	it("gives places that one kind can't fill to the other", () => {
		expect(choose([lane(1, { triedDay: null }), lane(2, { triedDay: null })], 4)).toHaveLength(2);
		expect(choose([lane(1), lane(2), lane(3), lane(4)], 4)).toHaveLength(4);
	});

	it("lets the sources take turns among equals, each within its limit", () => {
		const lanes = [
			lane(1, { requestsPerDay: 2 }),
			lane(2, { requestsPerDay: 2 }),
			lane(3, { requestsPerDay: 2 }),
			lane(4, { sourceId: 2 }),
		];
		expect(choose(lanes, 9)).toEqual([1, 4, 2]);
	});

	it("slows down lanes that cost a lot and lead to nothing", () => {
		const cost = { requests: 22, found: 1 };
		expect(choose([lane(1, { triedDay: today - 34 }, cost)], 9)).toEqual([]);
		expect(choose([lane(1, { triedDay: today - 35 }, cost)], 9)).toEqual([1]);
		expect(choose([lane(1, { triedDay: today - 7 }, { ...cost, waiting: 1 })], 9)).toEqual([1]);
		expect(choose([lane(1, { triedDay: today - 7 }, { ...cost, secondHand: 1 })], 9)).toEqual([1]);
	});

	it("tries variations of good lanes before other new ones", () => {
		const lanes = [
			lane(1, { triedDay: null }),
			lane(2, { triedDay: null, variedFrom: 3 }),
			lane(3, { triedDay: today }, good),
		];
		expect(choose(lanes, 9)).toEqual([2, 1]);
	});
});

describe("variations", () => {
	const good = { requests: 10, found: 5, listed: 5 };

	it("mix the phrases and languages of the same source, the rarest first", () => {
		const lanes = [
			lane(1, { phrase: "teapots", language: "en", tag: "tea" }, good),
			lane(2, { phrase: "kettles", language: "fi", tag: "kettle", rarity: 1 }),
			lane(3, { phrase: "spoons", language: "en", tag: null }),
			lane(4, { phrase: "forks", language: "is", sourceId: 2, rarity: 1 }),
		];
		expect(vary(lanes)).toEqual([
			{ sourceId: 1, phrase: "teapots", language: "fi", tag: "tea", variedFrom: 1 },
			{ sourceId: 1, phrase: "kettles", language: "en", tag: "kettle", variedFrom: 1 },
		]);
	});

	it("never make an address that is the same", () => {
		const address = "https://directory.example/{phrase}";
		const lanes = [
			lane(1, { address, phrase: "teapots", language: "en" }, good),
			lane(2, { address, phrase: "teapots", language: "fi" }),
			lane(3, { address, phrase: "kettles", language: "fi" }),
		];
		expect(vary(lanes).map(({ phrase, language }) => [phrase, language])).toEqual([
			["kettles", "en"],
		]);
	});

	it("come from successful lanes only, in turns, and up to the limit", () => {
		const lanes = [1, 2, 3, 4].map((id) => lane(id, { language: `x${id}` }, id < 3 ? good : {}));
		expect(vary(lanes).map(({ variedFrom }) => variedFrom)).toEqual([1, 2, 1]);
		expect(vary([lane(1, { language: "en" }), lane(2, { language: "fi" })])).toEqual([]);
	});

	it("wait while there are enough untried lanes", () => {
		const lanes = [
			lane(1, { language: "en" }, good),
			lane(2, { language: "fi", triedDay: null }),
			lane(3, { triedDay: null }),
		];
		expect(vary(lanes, 2)).toEqual([]);
		expect(vary(lanes, 3)).not.toEqual([]);
	});
});

it("shifts toward good lanes over time, also when they change, and still tries new ones", () => {
	// A small generator with a fixed start, so that every run is the same.
	let seed = 7;
	const random = (): number => {
		seed = (seed * 16_807) % 2_147_483_647;
		return seed / 2_147_483_647;
	};
	const count = 90;
	const change = 210;
	// One lane in six is good. After a while, others are. The results of five weeks count.
	const isGood = (id: number, day: number): boolean => id % 6 === (day < change ? 1 : 2);
	const visits: Array<{ id: number; day: number; listed: number }> = [];
	const triedDays = new Map<number, number>();

	const lanesOn = (day: number): Array<LoopLane> =>
		// The last ones are added late.
		Array.from({ length: day < 100 ? count - 10 : count }, (_, index) => {
			const id = index + 1;
			const recent = visits.filter((visit) => visit.id === id && visit.day > day - 35);
			return lane(
				id,
				{ sourceId: id % 3, triedDay: triedDays.get(id) ?? null, repeatDays: 2 },
				{
					requests: recent.length * 4,
					found: recent.length * 2,
					listed: recent.reduce((sum, { listed }) => sum + listed, 0),
				},
			);
		});
	for (let day = 1; day <= 420; day += 1) {
		for (const { id } of chooseLanes(lanesOn(day), settings, 6, day)) {
			visits.push({ id, day, listed: random() < (isGood(id, day) ? 0.7 : 0.03) ? 1 : 0 });
			triedDays.set(id, day);
		}
	}
	const share = (from: number, to: number): number => {
		const during = visits.filter(({ day }) => day >= from && day < to);
		return during.filter(({ id, day }) => isGood(id, day)).length / during.length;
	};
	expect(share(1, 15)).toBeLessThan(0.35);
	expect(share(150, change)).toBeGreaterThan(0.6);
	expect(share(360, 420)).toBeGreaterThan(0.6);
	// The late ones were all tried, and within two weeks.
	for (let id = count - 9; id <= count; id += 1) {
		expect(visits.find((visit) => visit.id === id)?.day).toBeLessThan(114);
	}
});

describe("the loop in the database", () => {
	beforeAll(async () => {
		await applyD1Migrations(db, inject("migrations"));
	});

	beforeEach(async () => {
		vi.restoreAllMocks();
		const tables = [
			"looks",
			"candidates",
			"community_tags",
			"communities",
			"lane_weeks",
			"lanes",
			"old_tags",
			"tags",
		];
		await db.batch(
			[...tables, "discovery_sources", "sources", "settings"].map((table) =>
				db.prepare(`DELETE FROM ${table}`),
			),
		);
		await saveSettings(settings);
		await run(`INSERT INTO sources (id, name, license, license_url, credit_text, terms)
			VALUES (1, 'Made-up directory', 'Made up', 'https://directory.example/license', '', 'Made up')`);
		await run(`INSERT INTO discovery_sources (source_id, enabled, terms_read_day, can_keep, reader,
				address, requests_per_day, pages_per_lane, repeat_days)
			VALUES (1, 1, 1, 1, 'links', 'https://directory.example/{phrase}', 50, 5, 7)`);
		await run("INSERT INTO tags VALUES ('tea', 'Tea', 'Made up'), ('kettle', 'Kettle', 'Made up')");
		await run(
			`INSERT INTO lanes (id, source_id, phrase, language, tag, tried_day) VALUES
				(1, 1, 'spoons', 'en', NULL, ?1), (2, 1, 'teapots', 'en', NULL, ?1),
				(3, 1, 'forks', 'en', NULL, ?1)`,
			today - 9,
		);
		await run(
			`INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES
				(1, ?1, 8, 2), (2, ?1, 8, 2), (3, ?1, 8, 2)`,
			week,
		);
	});

	it("counts approvals by the week of the find, and again after a change", async () => {
		await addFind(1, 2, "approved");
		await addFind(2, 2, "approved", "second-hand");
		await addFind(3, 1, "rejected");
		await addFind(4, 3, "pending");
		expect(await plan()).toEqual(["2", "3", "1"]);
		const counts = "SELECT approved, second_hand FROM lane_weeks WHERE lane_id = 2";
		expect(await rows(counts)).toEqual([{ approved: 1, second_hand: 1 }]);
		await run("UPDATE communities SET status = 'removed'");
		await plan();
		expect(await rows(counts)).toEqual([{ approved: 0, second_hand: 0 }]);
	});

	it("goes by recent weeks only", async () => {
		await addFind(1, 2, "approved");
		await run("UPDATE candidates SET found_at = found_at - 3 * 604800");
		await run("UPDATE lane_weeks SET week = week - 3 WHERE lane_id = 2");
		await run("UPDATE lane_weeks SET requests = 0 WHERE lane_id = 1");
		expect(await plan()).toEqual(["1", "2", "3"]);
	});

	it("adds variations for the next day, once", async () => {
		await run("UPDATE lanes SET language = 'fi', tag = 'tea' WHERE id = 3");
		await addFind(1, 2, "approved");
		expect(await plan()).toHaveLength(3);
		const added = "SELECT phrase, language, tag, varied_from FROM lanes WHERE id > 3";
		expect(await rows(added)).toEqual([
			{ phrase: "forks", language: "en", tag: "tea", varied_from: 2 },
		]);
		expect(await plan()).toHaveLength(4);
		expect(await rows(added)).toHaveLength(1);
	});

	it("favors languages and tags with few listings", async () => {
		await addFind(1, 1, "approved");
		await run("DELETE FROM lane_weeks");
		await run("DELETE FROM candidates");
		await run("INSERT INTO community_tags VALUES (1, 'kettle')");
		await run("UPDATE lanes SET language = 'en-GB', tag = 'kettle' WHERE id = 1");
		await run("UPDATE lanes SET language = '' WHERE id = 2");
		await run("UPDATE lanes SET language = 'fi' WHERE id = 3");
		expect(await plan(1)).toEqual(["3"]);
		await run("UPDATE lanes SET language = 'en', tag = 'tea' WHERE id = 2");
		await run("DELETE FROM lanes WHERE id = 3");
		expect(await plan(1)).toEqual(["2"]);
	});

	it("falls back to taking turns when a setting is missing", async () => {
		const error = vi.spyOn(console, "error").mockReturnValue();
		await addFind(1, 2, "approved");
		await run("DELETE FROM settings WHERE name = 'discovery_slow_times'");
		expect(await plan()).toEqual(["1", "2", "3"]);
		expect(error).toHaveBeenCalledOnce();
		await run("DELETE FROM settings WHERE name = 'discovery_recent_weeks'");
		expect(await plan()).toEqual(["1", "2", "3"]);
		expect(error).toHaveBeenCalledOnce();
	});

	it("looks for nothing while enough finds wait, not counting those that were filtered", async () => {
		for (let id = 1; id <= 6; id += 1) {
			await addFind(id, 1, "pending");
		}
		expect(await hasRoom(db)).toBe(false);
		expect(await plan()).toEqual([]);
		await run(`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages, filtered_at)
			VALUES (1, 1, 'drop', 'too-quiet', 1, 1)`);
		expect(await plan()).toHaveLength(3);
	});

	it("saves only as many leads as there is room for", async () => {
		await addFind(1, 1, "pending");
		await addFind(2, 1, "rejected");
		// The first two are known, so they don't take up any room.
		const leads = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => ({
			url: `https://c${id}.example/`,
			sourceId: 1,
		}));
		expect(await saveLeads(db, leads, 1)).toBe(5);
		expect(await saveLeads(db, leads, 1)).toBe(0);
		await run("DELETE FROM settings WHERE name = 'discovery_most_waiting'");
		expect(await saveLeads(db, leads, 1)).toBe(3);
	});

	it("follows a tag that is merged or deleted", async () => {
		await run("UPDATE lanes SET tag = 'tea' WHERE id = 1");
		await mergeTag(db, "tea", "kettle");
		expect(await rows("SELECT tag FROM lanes WHERE id = 1")).toEqual([{ tag: "kettle" }]);
		await deleteTag(db, "kettle");
		expect(await rows("SELECT tag FROM lanes WHERE id = 1")).toEqual([{ tag: null }]);
	});
});
