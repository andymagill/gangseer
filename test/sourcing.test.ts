import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import type { Findings, Row } from "../src/discovery/carry-over.ts";
import {
	copiedTables,
	findingsOf,
	insertRows,
	quote,
	saveFindings,
} from "../src/discovery/carry-over.ts";
import { madeUpSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
// Far ahead of the real clock, so that no timer goes off by itself during a test.
const start = Date.UTC(2091, 0, 2, 9);
const today = Math.floor(start / 86_400_000);
const now = start / 1000;

let answers: Record<string, () => Response>;
let sent: Array<string>;
let crawlerName = 0;
let crawler: ReturnType<typeof exports.Crawler.getByName>;

async function rows(sql: string): Promise<Array<Row>> {
	return (await db.prepare(sql).all<Row>()).results;
}

/** Each find, and the other sources that found it. */
async function saved(): Promise<Array<Row | { url_key: Row[string]; found_by: unknown }>> {
	return (await rows("SELECT url_key, found_by FROM candidates ORDER BY url_key")).map((row) => ({
		url_key: row["url_key"] ?? null,
		found_by: row["found_by"] === null ? null : (JSON.parse(String(row["found_by"])) as unknown),
	}));
}

async function runAll(statements: Array<string>): Promise<void> {
	for (const sql of statements) {
		await db.prepare(sql).run();
	}
}

const set = (name: string, value: number): Promise<void> =>
	runAll([`INSERT OR REPLACE INTO settings VALUES ('${name}', ${value})`]);

async function crawl(): Promise<void> {
	await crawler.wake();
	for (let turns = 0; turns < 300; turns += 1) {
		const next = await runInDurableObject(crawler, (_, state) => state.storage.getAlarm());
		if (next === null) {
			return;
		}
		vi.setSystemTime(Math.max(next, Date.now()));
		await runDurableObjectAlarm(crawler);
	}
	throw new Error("The crawler never stopped");
}

/** The groups that were opened. */
const opened = (): Array<string> =>
	sent.filter((url) => url.startsWith("https://group-") && !url.endsWith("/robots.txt"));

/** A list with this many groups, and how many people were active in each. */
function addGroups(...active: Array<number | null>): void {
	const groups = active.map((people, at) => ({
		url: `https://group-${at + 1}.example/`,
		name: `Group ${at + 1}`,
		people,
	}));
	answers["https://directory.example/list"] = () => Response.json(groups);
}

async function clear(): Promise<void> {
	const tables = [
		"crawl_days",
		"looks",
		"find_tags",
		"lane_weeks",
		"candidates",
		"lanes",
		"community_links",
	];
	await db.batch(
		[...tables, "discovery_sources", "removals", "communities", "sources", "settings"].map(
			(table) => db.prepare(`DELETE FROM ${table}`),
		),
	);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await clear();
	await saveSettings(madeUpSettings);
	await saveSettings({
		discovery_lanes_per_day: 9,
		looks_per_day: 9,
		filter_active_within_days: 44,
		filter_min_active: 5,
		filter_event_within_days: 333,
		filter_check_percent: 50,
	});
	await runAll([
		`INSERT INTO sources (id, name, license, license_url, credit_text, terms)
		VALUES (1, 'Made-up directory', 'Made-up', 'https://directory.example/license', '', 'Made-up')`,
		`INSERT INTO discovery_sources (source_id, enabled, terms_read_day, can_keep, reader, options,
			address, requests_per_day, pages_per_lane, repeat_days)
		VALUES (1, 1, 1, 1, 'json', '{"number": "people", "days": "7"}',
			'https://directory.example/list', 50, 3, 7)`,
		"INSERT INTO lanes (id, source_id, phrase, language) VALUES (10, 1, '', '')",
	]);
	vi.useFakeTimers({ toFake: ["Date"], now: start });
	answers = {};
	sent = [];
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const { url } = new Request(input);
		sent.push(url);
		return Promise.resolve(answers[url]?.() ?? new Response(null, { status: 404 }));
	});
	crawlerName += 1;
	crawler = exports.Crawler.getByName(`sourcing ${crawlerName}`);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("new finds", () => {
	it("are visited on the day that they were found", async () => {
		addGroups(null, null);
		await crawl();
		expect(opened()).toEqual(["https://group-1.example/", "https://group-2.example/"]);
		expect(await rows("SELECT reason FROM looks")).toHaveLength(2);
	});

	it("are visited up to the daily limit, however often the crawler wakes up", async () => {
		await set("looks_per_day", 2);
		addGroups(null, null, null);
		await crawl();
		expect(opened()).toHaveLength(2);
		await crawl();
		expect(opened()).toHaveLength(2);
		vi.setSystemTime(start + 86_400_000);
		await crawl();
		expect(opened()).toHaveLength(3);
	});

	it("are visited once when the crawler is called while it plans", async () => {
		addGroups();
		await crawl();
		await runAll([
			`INSERT INTO candidates (url, url_key, source_id, found_at)
			VALUES ('https://group-1.example/', 'group-1.example', 1, ${now})`,
		]);
		await Promise.all([crawler.wake(), crawler.wake(), crawler.wake()]);
		const planned = await runInDurableObject(crawler, (_, state) =>
			[...state.storage.kv.list<{ errands?: Array<unknown> }>({ prefix: "site:" })].flatMap(
				([, site]) => site.errands ?? [],
			),
		);
		expect(planned).toHaveLength(1);
	});

	it("aren't visited while that is switched off", async () => {
		await set("looks_per_day", 0);
		addGroups(null);
		await crawl();
		expect(opened()).toEqual([]);
	});

	it("are saved in the day's numbers once everything is done", async () => {
		addGroups(null);
		await crawl();
		// Two of each: robots.txt and a page.
		expect(await rows("SELECT day, requests FROM crawl_days")).toEqual([
			{ day: today, requests: 4 },
		]);
	});
});

/** The finds, with their verdicts. */
const found = () =>
	rows(`SELECT active_people, active_days, verdict, reason, pages, is_trial FROM candidates
		LEFT JOIN looks ON candidate_id = id ORDER BY id`);

describe("a number of active people from a source", () => {
	it("is kept, and is enough to keep a find without a visit", async () => {
		addGroups(5, 4);
		await crawl();
		expect(opened()).toEqual(["https://group-2.example/"]);
		expect(await found()).toMatchObject([
			{
				active_people: 5,
				active_days: 7,
				verdict: "keep",
				reason: "counted",
				pages: 0,
				is_trial: 1,
			},
			{ active_people: 4, active_days: 7, verdict: "unsure", reason: "failed" },
		]);
	});

	it("needs no visits to be left for the day", async () => {
		await set("looks_per_day", 0);
		addGroups(5);
		await crawl();
		expect(await found()).toMatchObject([{ reason: "counted" }]);
	});

	it("doesn't count when it covers too long, or without the thresholds", async () => {
		await runAll([
			`UPDATE discovery_sources SET options = '{"number": "people", "days": "45"}'`,
			"DELETE FROM settings WHERE name = 'looks_per_day'",
		]);
		addGroups(500);
		await crawl();
		expect(await found()).toMatchObject([{ active_people: 500, active_days: 45, reason: null }]);
		await runAll([
			`UPDATE discovery_sources SET options = '{"number": "people", "days": "7"}'`,
			"DELETE FROM settings WHERE name = 'filter_min_active'",
		]);
		vi.setSystemTime(start + 8 * 86_400_000);
		await crawl();
		expect(await found()).toMatchObject([{ active_people: 500, active_days: 7, reason: null }]);
	});

	it("isn't kept without the days that it covers", async () => {
		await runAll([`UPDATE discovery_sources SET options = '{"number": "people"}'`]);
		addGroups(500);
		await crawl();
		expect(await found()).toMatchObject([{ active_people: null, active_days: null }]);
	});

	it("is brought up to date while the find waits", async () => {
		addGroups(5);
		await crawl();
		vi.setSystemTime(start + 8 * 86_400_000);
		addGroups(6);
		await crawl();
		expect(await found()).toMatchObject([{ active_people: 6, reason: "counted" }]);
	});
});

describe("a run on a copy", () => {
	const nothing = { scope: "unclear", is_new: 1, tags: "[]", read_for_tags: 0 };
	const lookedAt = {
		looked_at: now,
		verdict: "keep",
		reason: "active",
		pages: 1,
		limits: "[]",
		is_trial: 1,
		is_check: 0,
	};
	const find = (name: string, more: Row = {}): Row => ({
		...nothing,
		url: `https://${name}.example/`,
		url_key: `${name}.example`,
		name,
		source_id: 1,
		lane_id: 10,
		found_at: now,
		...more,
	});
	const none = { finds: [], lanes: [], weeks: [], sources: [], hits: [] } satisfies Findings;
	const save = (after: Partial<Findings>, before: Partial<Findings> = {}): Promise<void> =>
		runAll(saveFindings({ ...none, ...before }, { ...none, ...after }));

	it("starts with the same rows, whatever is in them", async () => {
		await runAll([
			`INSERT INTO communities (id, url, url_key, name, evidence)
			VALUES (1, 'https://tin.example/', 'tin.example', 'It''s "{🎮}"; -- \\ テスト', 'measured')`,
			`INSERT INTO candidates (id, url, url_key, name, source_id, found_from, lane_id, found_at)
			VALUES (7, 'https://zinc.example/', 'zinc.example', NULL, 1, 1, 10, 5)`,
		]);
		const tables = await Promise.all(
			copiedTables.map(async (name) => ({ name, rows: await rows(`SELECT * FROM ${name}`) })),
		);
		await clear();
		await runAll(
			tables.flatMap(({ name, rows: copied }) =>
				insertRows(
					name,
					Object.keys(copied[0] ?? {}),
					copied.map((row) => Object.values(row)),
				),
			),
		);
		for (const { name, rows: copied } of tables) {
			expect(await rows(`SELECT * FROM ${name}`), name).toEqual(copied);
		}
	});

	it("splits what is too long for one command", async () => {
		const long = Array.from({ length: 30 }, (_, at) => [`made-up-${at}`, "x".repeat(1500)]);
		const statements = insertRows("sources", ["name", "terms"], long);
		expect(statements.length).toBeGreaterThan(1);
		expect(Math.max(...statements.map(({ length }) => length))).toBeLessThan(25_000);
		await runAll(statements);
		expect(await rows("SELECT id FROM sources")).toHaveLength(31);
	});

	it("gives what the crawler found, and saving that again changes nothing", async () => {
		const before = await Promise.all(Object.values(findingsOf(0, now)).map((sql) => rows(sql)));
		addGroups(5, null);
		await crawl();
		const queries = findingsOf(0, now);
		const after = {
			finds: await rows(queries.finds),
			lanes: await rows(queries.lanes),
			weeks: await rows(queries.weeks),
			sources: await rows(queries.sources),
		};
		expect(after.finds).toMatchObject([
			{ url_key: "group-1.example", is_new: 1, reason: "counted", active_people: 5 },
			{ url_key: "group-2.example", is_new: 1, reason: "failed", active_people: null },
		]);

		const everything = () =>
			Promise.all(
				["candidates", "looks", "lanes", "lane_weeks", "discovery_sources"].map((table) =>
					rows(`SELECT * FROM ${table}`),
				),
			);
		const [finds, looks, lanes, weeks, sources] = await everything();
		// The database as it was before the run, which the copy was made of.
		await runAll([
			"DELETE FROM looks",
			"DELETE FROM lane_weeks",
			"DELETE FROM candidates",
			"UPDATE lanes SET tried_day = NULL, next_url = NULL, pages = 0",
			"UPDATE discovery_sources SET request_day = NULL, requests = 0",
		]);
		const [, oldLanes = [], oldWeeks = [], oldSources = []] = before;
		await save(after, { lanes: oldLanes, weeks: oldWeeks, sources: oldSources });
		const saved = await everything();
		expect(saved[0]).toHaveLength(2);
		expect(saved[0]).toEqual(
			finds?.map((row, at) => ({ ...row, id: saved[0]?.[at]?.["id"] ?? null })),
		);
		expect(saved[1]).toEqual(
			looks?.map((row, at) => ({
				...row,
				candidate_id: saved[1]?.[at]?.["candidate_id"] ?? null,
			})),
		);
		expect(saved.slice(2)).toEqual([lanes, weeks, sources]);

		await save({ finds: after.finds });
		expect(await rows("SELECT id FROM candidates")).toHaveLength(2);
	});

	it("never adds what is known by now, or changes what a person decided", async () => {
		await runAll([
			`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
				(1, 'https://listed.example/', 'listed.example', 'Listed', 'measured', 'listed'),
				(2, 'https://other.example/', 'other.example', 'Other', 'measured', 'listed')`,
			`INSERT INTO community_links (community_id, kind, url, url_key)
			VALUES (2, 'chat', 'https://place.example/', 'place.example')`,
			"INSERT INTO removals (url_key, status) VALUES ('gone.example', 'approved')",
			`INSERT INTO candidates (url, url_key, name, source_id, found_at, decision, decided_at) VALUES
				('https://no.example/', 'no.example', 'No', 1, 5, 'rejected', 6),
				('https://waiting.example/', 'waiting.example', 'Waiting', 1, 5, 'pending', NULL)`,
		]);
		const names = ["listed", "place", "gone", "no", "waiting", "new"];
		await save({
			finds: names.map((name) => find(name, { ...lookedAt, active_people: 9, active_days: 7 })),
		});
		expect(
			await rows(`SELECT name, found_at, decision, active_people, reason FROM candidates
				LEFT JOIN looks ON candidate_id = id ORDER BY candidates.id`),
		).toEqual([
			{ name: "No", found_at: 5, decision: "rejected", active_people: null, reason: null },
			{ name: "Waiting", found_at: 5, decision: "pending", active_people: 9, reason: "active" },
			{ name: "new", found_at: now, decision: "pending", active_people: 9, reason: "active" },
		]);
	});

	it("keeps an earlier verdict, and doesn't bring back a find that is gone", async () => {
		await runAll([
			`INSERT INTO candidates (id, url, url_key, name, source_id, found_at)
			VALUES (3, 'https://tin.example/', 'tin.example', 'Tin', 1, 5)`,
			"INSERT INTO looks (candidate_id, looked_at, verdict, reason) VALUES (3, 5, 'drop', 'quiet')",
		]);
		await save({
			finds: [find("tin", { ...lookedAt, is_new: 0 }), find("lost", { ...lookedAt, is_new: 0 })],
		});
		expect(await rows("SELECT candidate_id, reason FROM looks")).toEqual([
			{ candidate_id: 3, reason: "quiet" },
		]);
	});

	it("adds the other sources that found known finds, keeping the latest day of each", async () => {
		await runAll([
			`INSERT INTO candidates (url, url_key, source_id, found_at, decision, decided_at, found_by)
			VALUES ('https://tin.example/', 'tin.example', 1, 5, 'rejected', 6, '{"3": 100}'),
				('https://zinc.example/', 'zinc.example', 1, 5, 'pending', NULL, NULL)`,
		]);
		const hits = [
			// The source that found it first is no other source.
			{ url_key: "tin.example", found_by: '{"3": 90, "4": 120, "1": 120}' },
			{ url_key: "zinc.example", found_by: '{"1": 120}' },
			{ url_key: "lost.example", found_by: '{"3": 120}' },
		];
		const expected = [
			{ url_key: "tin.example", found_by: { 3: 100, 4: 120 } },
			{ url_key: "zinc.example", found_by: null },
		];
		await save({ hits });
		expect(await saved()).toEqual(expected);
		await save({ hits });
		expect(await saved()).toEqual(expected);
	});

	it("gives the known finds that another source turned up during the run", async () => {
		await runAll([
			`INSERT INTO candidates (url, url_key, source_id, found_at, decision, decided_at, found_by)
			VALUES ('https://tin.example/', 'tin.example', 1, 5, 'parked', 6, '{"3":${today}}'),
				('https://old.example/', 'old.example', 1, 5, 'pending', NULL, '{"3": ${today - 1}}')`,
		]);
		expect(await rows(findingsOf(0, now).hits)).toEqual([
			{ url_key: "tin.example", found_by: `{"3":${today}}` },
		]);
	});

	it("adds its effort to what the crawler did in the meantime", async () => {
		const week = Math.floor(today / 7);
		await runAll([
			`UPDATE discovery_sources SET request_day = ${today}, requests = 6`,
			`INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES (10, ${week}, 6, 2)`,
		]);
		const source = {
			source_id: 1,
			request_day: today,
			failures: 0,
			problem: null,
			retry_day: null,
		};
		await save(
			{
				sources: [{ ...source, requests: 9 }],
				weeks: [{ lane_id: 10, week, requests: 9, found: 4 }],
			},
			{
				sources: [{ ...source, requests: 5 }],
				weeks: [{ lane_id: 10, week, requests: 5, found: 1 }],
			},
		);
		expect(await rows("SELECT requests FROM discovery_sources")).toEqual([{ requests: 10 }]);
		expect(await rows("SELECT requests, found FROM lane_weeks")).toEqual([
			{ requests: 10, found: 5 },
		]);
	});

	it("can't break out of its text", async () => {
		expect(quote("it's; '' --")).toBe("'it''s; '''' --'");
		await save({ finds: [find("tin", { name: "'); DELETE FROM sources; --" })] });
		expect(await rows("SELECT name FROM candidates")).toEqual([
			{ name: "'); DELETE FROM sources; --" },
		]);
		expect(await rows("SELECT id FROM sources")).toHaveLength(1);
	});
});
