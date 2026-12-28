import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import type { BoardName } from "../src/boards/boards.ts";
import { boardAddress, boards, readBoardView } from "../src/boards/boards.ts";
import { findJump, postsByWeek } from "../src/boards/jumps.ts";
import { findBoard } from "../src/boards/query.ts";
import { rankCommunities } from "../src/boards/rank.ts";
import type { Known } from "../src/boards/score.ts";
import { scoreCommunity } from "../src/boards/score.ts";
import type { BoardSettings } from "../src/settings.ts";
import { readBoardSettings } from "../src/settings.ts";
import {
	madeUpBoardSettings as settings,
	madeUpSettings,
	madeUpStatusSettings as limits,
	madeUpVisitorSettings,
	saveSettings,
} from "./made-up.ts";

const db = env.DB;
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.
/** The last day of a week, long before any real one. */
const today = 7 * 3000 - 1;

function run(sql: string, ...values: Array<string | number | null>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

const steady = (): number => 6;
const growing = (daysAgo: number): number => (daysAgo < 28 ? 9 : 5);

/** A listing with a reading a day for ten weeks, and the posts of each day given by its age. */
async function add(
	id: number,
	postsOn: (daysAgo: number) => number,
	details: {
		members?: number | null;
		language?: string | null;
		tags?: Array<string>;
		founded?: number | null;
		evidence?: string;
		status?: string;
	} = {},
): Promise<void> {
	const { members = 100, language = null, tags = [], founded = null } = details;
	const { evidence = "measured", status = "listed" } = details;
	let total = 1000;
	const totals = Array.from({ length: 71 }, (_, index) => {
		total += index === 0 ? 0 : postsOn(70 - index);
		return { day: today - 70 + index, total };
	});
	const isMeasured = evidence === "measured";
	await run(
		`INSERT INTO communities (id, url, url_key, name, evidence, status, language, members,
			posts_total, last_post_day, last_checked_at, founded_year, founded_source_id)
		VALUES (?1, 'https://c' || ?2 || '.example/', 'c' || ?2 || '.example', 'Tin Harbor ' || ?2, ?3,
			?4, ?5, ?6, ?7, ?8, ?9, ?10, iif(?10 IS NULL, NULL, 1))`,
		id,
		String(id),
		evidence,
		status,
		language,
		isMeasured ? members : null,
		isMeasured ? total : null,
		isMeasured ? today : null,
		today * 86_400,
		founded,
	);
	await run(
		`INSERT INTO history (community_id, day, posts_total)
		SELECT ?1, value ->> 'day', value ->> 'total' FROM json_each(?2)`,
		id,
		JSON.stringify(totals),
	);
	for (const tag of tags) {
		await run("INSERT INTO community_tags VALUES (?, ?)", id, tag);
	}
}

/** Goes on for some days, with the same number of posts on each. */
async function goOn(id: number, days: number, posts: number, from = today): Promise<number> {
	for (let day = from + 1; day <= from + days; day += 1) {
		await run(
			`INSERT INTO history (community_id, day, posts_total)
			SELECT id, ?2, posts_total + ?3 FROM communities WHERE id = ?1`,
			id,
			day,
			posts,
		);
		await run(
			`UPDATE communities SET posts_total = posts_total + ?3, last_post_day = ?2,
				last_checked_at = ?2 * 86400 WHERE id = ?1`,
			id,
			day,
			posts,
		);
	}
	return from + days;
}

/** The IDs on a board, best first. */
async function ranked(path: string, day = today): Promise<Array<number>> {
	const view = readBoardView(new URL(path, "https://a.example/communities/boards/"));
	const { ranked: found } = await findBoard(
		db,
		view ?? { board: "liveliness" },
		{ ...settings, board_min_ranked: 1 },
		day,
	);
	return found.map(({ id }) => id);
}

async function holds(): Promise<Array<Record<string, string | number | null>>> {
	const { results } = await db
		.prepare("SELECT community_id, change, day, was, became, decision FROM board_holds ORDER BY id")
		.all<Record<string, string | number | null>>();
	return results;
}

const weeks = (...posts: Array<number | null>) =>
	posts.map((count, index) => ({ day: 7 * index, posts: count }));

/** Two weeks ago, one day had far more posts. */
const jump = (daysAgo: number): number => (daysAgo === 10 ? 5000 : 6);

const decide = (decision: string | null): Promise<D1Result> =>
	run(
		"UPDATE board_holds SET decision = ?1, decided_at = iif(?1 IS NULL, NULL, unixepoch())",
		decision,
	);

const setYear = (year: number, source: number | null = 1): Promise<D1Result> =>
	run("UPDATE communities SET founded_year = ?, founded_source_id = ?", year, source);

const address = (query: string): string => {
	const view = readBoardView(new URL(`https://a.example/communities/boards/growing${query}`));
	return view === undefined ? "" : boardAddress(view);
};

/** Cached pages would hide changes, so each request has a host of its own. */
let requests = 0;
async function request(path: string, init: RequestInit = {}): Promise<Response> {
	requests += 1;
	return await exports.default.fetch(
		new Request(`https://boards-${requests}.example${path}`, { redirect: "manual", ...init }),
	);
}

async function open(path: string): Promise<string> {
	const response = await request(path);
	expect(response.status, path).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["Date"], now: (today * 86_400 + 3600) * 1000 });
	const tables = [
		"board_numbers",
		"board_holds",
		"history",
		"mentions",
		"community_tags",
		"old_tags",
		"tags",
		"communities",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run("INSERT INTO sources (id, name, can_display) VALUES (1, 'Gangseer', 1)");
	await run(`INSERT INTO tags (tag, label, group_name) VALUES ('retro', 'Retro', 'Into'),
		('pc', 'PC', 'Played on')`);
	await saveSettings({ ...settings, ...limits });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("the settings", () => {
	it("switch the boards off when they are missing, or make no sense", async () => {
		const error = vi.spyOn(console, "error").mockReturnValue();
		expect(await readBoardSettings(db)).toEqual(settings);
		const wrongs: Array<Partial<BoardSettings>> = [
			{ board_places: 26 },
			{ board_jump_percent: 0 },
			{ board_gems_intensity_weight: 0, board_gems_steadiness_weight: 0 },
		];
		for (const wrong of wrongs) {
			await saveSettings({ ...settings, ...wrong });
			expect(await readBoardSettings(db)).toBeUndefined();
			await saveSettings(settings);
		}
		expect(error).toHaveBeenCalledTimes(3);
		await run("DELETE FROM settings WHERE name = 'board_places'");
		expect(await readBoardSettings(db)).toBeUndefined();
		expect(error).toHaveBeenCalledTimes(3);
	});
});

describe("the scores", () => {
	const known: Known = {
		signals: {
			freshness: { least: 0, most: 0 },
			intensity: 60,
			steadiness: { least: 8, most: 8, first: today - 55, last: today },
			trend: { recent: 200, before: 100, first: today - 56, last: today },
			recentAtMost: 200,
			totalsUntil: today,
		},
		status: "growing",
		postsPerDay: 7,
		members: 100,
		reach: 0,
		foundedYear: 2001,
		lastCheckedAt: today * 86_400,
	};
	const score = (changes: Partial<Known>, others: Partial<BoardSettings> = {}) =>
		scoreCommunity({ ...known, ...changes }, { ...settings, ...others }, limits, today);
	const signals = (changes: Partial<Known["signals"]>) => ({
		signals: { ...known.signals, ...changes },
	});

	it("exist for a community that we know enough about", () => {
		const scores = score({});
		expect(scores.liveliness).toBeGreaterThan(0);
		expect(scores.hiddenGems).toBeGreaterThan(0);
		expect(scores.growing).toBeGreaterThan(1);
		expect(scores.longestRunning).toBe(2001);
	});

	it("go by activity, so that a small group beats a large one with a few more posts", () => {
		const small = score({ postsPerDay: 7, members: 40, ...signals({ intensity: 500 }) });
		const large = score({ postsPerDay: 9, members: 90_000, ...signals({ intensity: 0.3 }) });
		expect(small.liveliness).toBeGreaterThan(large.liveliness ?? Infinity);
	});

	it("still tell the very busiest apart", () => {
		const busy = score({ postsPerDay: 900, ...signals({ intensity: 5000 }) });
		const busier = score({ postsPerDay: 1900, ...signals({ intensity: 9000 }) });
		expect(busier.liveliness).toBeGreaterThan(busy.liveliness ?? Infinity);
		expect(busier.hiddenGems).toBeGreaterThan(busy.hiddenGems ?? Infinity);
	});

	it("never take unknown for zero", () => {
		expect(score(signals({ intensity: null }))).toMatchObject({
			liveliness: null,
			hiddenGems: null,
		});
		// Then it isn't needed.
		const without = { board_liveliness_intensity_weight: 0 };
		expect(score(signals({ intensity: null }), without).liveliness).not.toBeNull();
		expect(score({ postsPerDay: null }).liveliness).toBeNull();
		expect(score({ members: null }).hiddenGems).toBeNull();
		expect(score(signals({ trend: null })).growing).toBeNull();
		expect(score({ foundedYear: null }).longestRunning).toBeNull();
		expect(score({ status: null })).toMatchObject({ liveliness: null, growing: null });
	});

	it("keep large and well-known communities off the hidden gems", () => {
		expect(score({ members: settings.board_gems_most_members + 1 }).hiddenGems).toBeNull();
		expect(score({ reach: settings.board_gems_most_reach + 1 }).hiddenGems).toBeNull();
	});

	it("rate growth from very few posts lower", () => {
		const trend = (recent: number, before: number) =>
			score(signals({ trend: { recent, before, first: 0, last: 0 } })).growing ?? 0;
		expect(trend(30, 3)).toBeLessThan(trend(900, 300));
		expect(trend(900, 300)).toBeGreaterThan(trend(600, 300));
		expect(trend(settings.board_min_posts - 1, 1)).toBe(0);
		expect(score({ status: "steady" }).growing).toBeNull();
	});

	it("leave out communities that are quiet or only active, or checked too long ago", () => {
		for (const status of ["active", "quiet"] as const) {
			expect(score({ status })).toEqual({
				liveliness: null,
				hiddenGems: null,
				growing: null,
				longestRunning: 2001,
			});
		}
		const dormant = limits.status_dormant_after_days;
		expect(score(signals({ freshness: { least: 1, most: dormant } })).longestRunning).toBeNull();
		const old = (today - limits.status_checked_within_days - 1) * 86_400;
		expect(score({ lastCheckedAt: old }).longestRunning).toBeNull();
	});
});

describe("a jump", () => {
	it("is a week with far more posts than a usual one before", () => {
		expect(findJump(weeks(10, 12, 8, 10, 11, 400, 500, 10, 10), [], settings)).toEqual({
			day: 35,
			was: 10,
			became: 500,
		});
		expect(findJump(weeks(10, 12, 8, 10, 11, 14, 20, 30, 25), [], settings)).toBeNull();
		// Many times more, but still few.
		expect(findJump(weeks(1, 0, 1, 0, 1, 9, 1, 0, 1), [], settings)).toBeNull();
		// Slowing down is no jump.
		expect(findJump(weeks(400, 400, 400, 400, 10, 10, 10, 10), [], settings)).toBeNull();
	});

	it("can't be ruled out while too few weeks are known", () => {
		expect(findJump([], [], settings)).toBeNull();
		expect(findJump(weeks(null, null, 5, 5, 5, 5, 5, 5), [], settings)).toBeUndefined();
		expect(findJump(weeks(5, 5, 5, 5, 5, null, 5, 5), [], settings)).toBeUndefined();
		expect(findJump(weeks(null, 5, 5, 5, 5, 5, 5, 5), [], settings)).toBeNull();
	});

	it("is measured against what a person said is real", () => {
		const counts = weeks(10, 10, 10, 10, 10, 400, 420, 410, 390);
		expect(findJump(counts, [{ day: 35, became: 400 }], settings)).toBeNull();
		expect(findJump(counts, [{ day: 49, became: 400 }], settings)?.day).toBe(35);
		const again = weeks(10, 10, 10, 10, 10, 400, 420, 4000, 390);
		expect(findJump(again, [{ day: 35, became: 400 }], settings)?.day).toBe(49);
	});

	it("is looked for in the same weeks from day to day", () => {
		const readings = Array.from({ length: 71 }, (_, day) => ({ day, posts_total: 3 * day }));
		const found = postsByWeek(readings);
		expect(found.map(({ day }) => day)).toEqual([14, 21, 28, 35, 42, 49, 56, 63, 70]);
		expect(found.map(({ posts }) => posts)).toEqual([21, 21, 21, 21, 21, 21, 21, 21, 3]);
		expect(postsByWeek(readings.slice(0, 70)).map(({ day }) => day)).toEqual([
			14, 21, 28, 35, 42, 49, 56, 63,
		]);
	});
});

describe("ranking", () => {
	it("fills each board with those that belong there, best first", async () => {
		await add(1, steady, { members: 5000, founded: 1999 });
		await add(2, growing, { members: 50, founded: 2004 });
		await add(3, () => 20, { members: 80 });
		await add(4, () => 0, { founded: 1985 });
		await add(5, () => 90, { evidence: "second-hand" });
		await add(6, () => 90, { status: "hidden", founded: 1980 });
		await add(7, () => 30, { members: null });
		await rankCommunities(db, today);
		expect(await ranked("liveliness")).toEqual([3, 2, 1]);
		expect(await ranked("hidden-gems")).toEqual([3, 2]);
		expect(await ranked("growing")).toEqual([2]);
		// The fourth has had no post for as long as we know, but its last one is recent.
		expect(await ranked("longest-running")).toEqual([4, 1, 2]);
		await run("UPDATE communities SET status = 'removed' WHERE id = 3");
		expect(await ranked("liveliness")).toEqual([2, 1]);
	});

	it("leaves out communities with too few readings", async () => {
		await add(1, steady, { founded: 1999 });
		await run("DELETE FROM history WHERE day < ?", today - 30);
		await rankCommunities(db, today);
		expect(await ranked("liveliness")).toEqual([]);
		expect(await ranked("longest-running")).toEqual([1]);
	});

	it("doesn't show numbers that were worked out long ago", async () => {
		await add(1, steady);
		await rankCommunities(db, today);
		expect(await ranked("liveliness", today + 2)).toEqual([1]);
		expect(await ranked("liveliness", today + 3)).toEqual([]);
	});

	it("happens once a day, and only with the settings", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		await add(1, steady);
		await run("DELETE FROM settings WHERE name = 'status_steady_weeks'");
		await rankCommunities(db, today);
		expect(await ranked("liveliness")).toEqual([]);
		await saveSettings(limits);
		await rankCommunities(db, today);
		await run("UPDATE board_numbers SET liveliness = 77");
		await rankCommunities(db, today);
		expect(await db.prepare("SELECT liveliness FROM board_numbers").first("liveliness")).toBe(77);
		await rankCommunities(db, today + 1);
		expect(await db.prepare("SELECT liveliness FROM board_numbers").first("liveliness")).not.toBe(
			77,
		);
	});

	it("is done by the crawler's hourly call, without visiting anyone", async () => {
		await add(1, steady);
		const fetched = vi.spyOn(globalThis, "fetch");
		const crawler = exports.Crawler.getByName("boards");
		await crawler.wake();
		expect(await ranked("liveliness")).toEqual([]);
		await saveSettings(madeUpSettings);
		await crawler.wake();
		expect(await ranked("liveliness")).toEqual([1]);
		expect(fetched).not.toHaveBeenCalled();
	});

	it("shares a rank among communities that began in the same year", async () => {
		await add(1, steady, { founded: 1999 });
		await add(2, steady, { founded: 1999 });
		await add(3, steady, { founded: 2005 });
		await rankCommunities(db, today);
		const { ranked: found } = await findBoard(db, { board: "longest-running" }, settings, today);
		expect(found.map(({ rank }) => rank)).toEqual([1, 1, 3]);
	});
});

describe("an unusual jump", () => {
	const posts: Array<BoardName> = ["liveliness", "hidden-gems"];

	beforeEach(async () => {
		await add(1, jump, { founded: 1999 });
		await add(2, steady, { founded: 2003 });
		await rankCommunities(db, today);
	});

	it("keeps a community off the boards that it affects until it is decided", async () => {
		expect(await holds()).toEqual([
			{
				community_id: 1,
				change: "posts",
				day: today - 13,
				was: 42,
				became: 5036,
				decision: null,
			},
		]);
		for (const board of posts) {
			expect(await ranked(board)).toEqual([2]);
		}
		expect(await ranked("longest-running")).toEqual([1, 2]);
		await decide("real");
		expect(await ranked("liveliness")).toEqual([1, 2]);
		await decide("not-real");
		expect(await ranked("liveliness")).toEqual([2]);
	});

	it("asks once, also on the days after", async () => {
		await goOn(1, 3, 6);
		for (const day of [1, 2, 3]) {
			await rankCommunities(db, today + day);
		}
		expect(await holds()).toHaveLength(1);
		await decide("real");
		await rankCommunities(db, today + 4);
		expect(await holds()).toHaveLength(1);
		expect(await ranked("liveliness", today + 4)).toContain(1);
		// Undoing it works at once.
		await decide(null);
		expect(await ranked("liveliness", today + 4)).not.toContain(1);
	});

	it("asks again when there are far more posts still", async () => {
		await decide("real");
		await goOn(1, 1, 80_000);
		await rankCommunities(db, today + 1);
		expect((await holds()).map(({ decision, became }) => [decision, became])).toEqual([
			["real", 5036],
			[null, 80_000],
		]);
		expect(await ranked("growing", today + 1)).toEqual([]);
	});

	it("no longer matters once the numbers don't include it", async () => {
		const later = await goOn(1, 50, 6);
		await rankCommunities(db, later);
		expect(await holds()).toEqual([]);
		expect(await ranked("liveliness", later)).toEqual([1]);
	});

	it("is remembered with its decision afterwards", async () => {
		await decide("not-real");
		const later = await goOn(1, 50, 6);
		await rankCommunities(db, later);
		expect(await holds()).toHaveLength(1);
		expect(await ranked("liveliness", later)).toEqual([1]);
	});
});

describe("an earlier founding year", () => {
	beforeEach(async () => {
		await add(1, steady, { founded: 2005 });
		await rankCommunities(db, today);
	});

	it("keeps a community off that board only", async () => {
		await setYear(1981);
		// Until it was looked at, neither year is shown.
		expect(await ranked("longest-running")).toEqual([]);
		await rankCommunities(db, today + 1);
		await rankCommunities(db, today + 2);
		expect(await holds()).toEqual([
			{
				community_id: 1,
				change: "founded",
				day: today + 1,
				was: 2005,
				became: 1981,
				decision: null,
			},
		]);
		expect(await ranked("longest-running", today + 2)).toEqual([]);
		expect(await ranked("liveliness", today + 2)).toEqual([1]);
		await run("UPDATE board_holds SET decision = 'real', decided_at = 1");
		await rankCommunities(db, today + 3);
		expect(await ranked("longest-running", today + 3)).toEqual([1]);
	});

	it("is forgotten when the site takes it back", async () => {
		await setYear(1981);
		await rankCommunities(db, today + 1);
		await setYear(2005);
		await rankCommunities(db, today + 2);
		expect(await holds()).toEqual([]);
		expect(await ranked("longest-running", today + 2)).toEqual([1]);
	});

	it("needs no decision when a person set it, or when it is later", async () => {
		await setYear(1981, null);
		await rankCommunities(db, today + 1);
		await setYear(1999);
		await rankCommunities(db, today + 2);
		expect(await holds()).toEqual([]);
		expect(await ranked("longest-running", today + 2)).toEqual([1]);
	});

	it("isn't shown from a source that may not be displayed", async () => {
		expect(await ranked("longest-running")).toEqual([1]);
		await run("UPDATE sources SET can_display = 0");
		expect(await ranked("longest-running")).toEqual([]);
	});
});

describe("limits", () => {
	it("are one language or one tag, at one address", () => {
		expect(address("?tag=Retro&utm_source=a")).toBe("/communities/boards/growing?tag=retro");
		expect(address("?language=PT")).toBe("/communities/boards/growing?language=pt");
		expect(address("?tag=retro&tag=pc")).toBe("/communities/boards/growing?tag=retro");
		expect(address("?tag=retro&language=pt")).toBe("/communities/boards/growing?language=pt");
		expect(address("?tag=%27&language=x&page=2")).toBe("/communities/boards/growing");
	});

	it("narrow a board, and are offered only when enough are left", async () => {
		await add(1, () => 40, { language: "pt-BR", tags: ["retro", "pc"] });
		await add(2, () => 30, { language: "pt", tags: ["retro"] });
		await add(3, () => 20, { language: "en", tags: ["retro"] });
		await run("INSERT INTO old_tags VALUES ('oldies', 'retro')");
		await rankCommunities(db, today);
		expect(await ranked("liveliness")).toEqual([1, 2, 3]);
		expect(await ranked("liveliness?language=pt")).toEqual([1, 2]);
		expect(await ranked("liveliness?tag=pc")).toEqual([1]);
		expect(await ranked("liveliness?tag=oldies")).toEqual([1, 2, 3]);
		const text = await open("/communities/boards/liveliness");
		expect(text).toContain('href="/communities/boards/liveliness?language=pt">Portuguese</a>');
		expect(text).toContain('href="/communities/boards/liveliness?tag=retro">Retro</a>');
		expect(text).not.toContain("/communities/boards/liveliness?tag=pc");
		expect(text).not.toContain("?language=en");
	});
});

describe("the page of a board", () => {
	it("doesn't exist while the boards are off, and nothing links to it", async () => {
		await saveSettings({ board_places: 0 });
		for (const { board } of boards) {
			expect((await request(boardAddress({ board }))).status).toBe(404);
		}
		expect(await open("/communities")).not.toContain("/communities/boards");
		await saveSettings(settings);
		expect(await open("/communities")).toContain('href="/communities/boards/liveliness"');
		expect((await request("/communities/boards/nope")).status).toBe(404);
	});

	it("shows no more places than the setting, each with a link to what it means", async () => {
		for (const id of [1, 2, 3, 4, 5]) {
			await add(id, () => 10 * id, { founded: 1990 + id });
		}
		await rankCommunities(db, today);
		const method = await open("/method");
		for (const { board } of boards) {
			expect(method).toContain(`id="board-${board}"`);
		}
		for (const board of ["liveliness", "longest-running"]) {
			const text = await open(`/communities/boards/${board}`);
			expect(text.match(/<li class="community">/g)).toHaveLength(settings.board_places);
			expect(
				text.match(new RegExp(`class="slot rank[^"]*" href="/method#board-${board}"`, "g")),
			).toHaveLength(settings.board_places);
		}
		const response = await request("/communities/boards");
		expect(response.headers.get("Location")).toBe("/communities/boards/liveliness");
	});

	it("says so when there is too little to rank, and names nobody", async () => {
		await add(1, steady);
		await rankCommunities(db, today);
		for (const path of ["", "?tag=retro", "?language=de"]) {
			const text = await open(`/communities/boards/liveliness${path}`);
			expect(text).toContain("Too few to rank yet");
			expect(text).not.toContain("Tin Harbor");
		}
		expect(await open("/communities/boards/growing?language=de")).toContain("German");
	});

	it("never shows a score", async () => {
		await add(1, growing);
		await add(2, growing);
		await rankCommunities(db, today);
		await run("UPDATE board_numbers SET growing = 987.654");
		expect(await open("/communities/boards/growing")).toContain("Up 80%");
		expect(await open("/communities/boards/growing")).not.toMatch(/987/);
	});

	it("keeps its ranks behind the visitor check, and uses a pass as fast as a list", async () => {
		await add(1, steady);
		const response = await request("/communities/boards/liveliness");
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
		// The settings of the check are kept for a minute.
		vi.setSystemTime(Date.now() + 120_000);
		await saveSettings(madeUpVisitorSettings);
		const path = "/communities/boards/liveliness";
		const front = await (await request(path)).text();
		expect(front).toContain("Quick check");
		expect(front).toMatch(/<h1\s*>Liveliest communities<\/h1>/);
		const statuses = [];
		for (let count = 0; count < 3; count += 1) {
			const answer = await request(path, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					"Content-Length": "17",
					"CF-Connecting-IP": "203.0.113.5",
				},
				body: "without-check=yes",
			});
			statuses.push(answer.status);
		}
		const { visitor_free_allowance: free, visitor_list_cost: cost } = madeUpVisitorSettings;
		expect(statuses.filter((status) => status === 200)).toHaveLength(Math.floor(free / cost));
		await saveSettings({ visitor_checks_enabled: 0 });
		vi.setSystemTime(Date.now() + 120_000);
		await request(path);
	});
});

describe("the review area", () => {
	let cookie = "";

	const send = (path: string, fields: Record<string, string>): Promise<Response> => {
		const host = "https://review.example";
		return exports.default.fetch(
			new Request(host + path, {
				method: "POST",
				redirect: "manual",
				body: new URLSearchParams(fields),
				headers: { Origin: host, Cookie: cookie },
			}),
		);
	};
	const read = async (path = "/review/boards"): Promise<Response> =>
		await request(path, { headers: { Cookie: cookie } });

	beforeEach(async () => {
		const signedIn = await send("/review/sign-in", { key });
		cookie = signedIn.headers.get("Set-Cookie")?.split(";")[0] ?? "";
		await add(1, jump);
		await rankCommunities(db, today);
	});

	it("shows a change that waits, takes a decision, and can undo it", async () => {
		const text = (await (await read()).text()).replaceAll(/\s+/g, " ");
		expect(text).toContain("Leaderboards (1)");
		expect(text).toContain("5,036 new posts in a week.");
		expect(text).toContain("had 42.");
		const hold = /name="hold" value="(\d+)"/.exec(text)?.[1] ?? "";
		const done = await send("/review/boards", { hold, decision: "real" });
		expect(done.headers.get("Location")).toBe("/review/boards?done=change-real#main");
		expect(await ranked("liveliness")).toEqual([1]);
		expect((await send("/review/boards", { hold, decision: "not-real" })).status).toBe(409);
		expect(await (await read()).text()).toContain("Latest decisions");

		expect((await send("/review/boards", { hold, decision: "undo" })).status).toBe(303);
		expect(await ranked("liveliness")).toEqual([]);
		expect((await send("/review/boards", { hold, decision: "undo" })).status).toBe(409);
		expect((await send("/review/boards", { hold, decision: "not-real" })).status).toBe(303);
		expect(await ranked("liveliness")).toEqual([]);
	});

	it("refuses anything else, and anyone who isn't signed in", async () => {
		expect((await send("/review/boards", { hold: "x", decision: "real" })).status).toBe(400);
		expect((await send("/review/boards", { hold: "1", decision: "maybe" })).status).toBe(400);
		cookie = "";
		expect((await send("/review/boards", { hold: "1", decision: "real" })).status).toBe(403);
		expect((await read()).status).toBe(403);
		expect((await holds())[0]?.["decision"]).toBeNull();
	});

	it("doesn't mention the boards while they are off", async () => {
		await saveSettings({ board_places: 0 });
		expect((await read()).status).toBe(404);
		expect(await (await read("/review")).text()).not.toContain("/review/boards");
	});
});
