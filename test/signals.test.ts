import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { findCommunity } from "../src/communities/community.ts";
import { readFilters } from "../src/communities/filters.ts";
import { findCommunities } from "../src/communities/query.ts";
import type { Reading } from "../src/communities/readings.ts";
import { recentAverage, totalHeldUntil } from "../src/communities/readings.ts";
import type { Counted, Signals, Status } from "../src/communities/signals.ts";
import { calculateSignals, findStatus } from "../src/communities/signals.ts";
import { signalsPanel, statusLine } from "../src/communities/signals-page.ts";
import { saveReading } from "../src/crawler/checks.ts";
import { readStatusSettings } from "../src/settings.ts";
import { madeUpSettings, madeUpStatusSettings, saveSettings } from "./made-up.ts";

const db = env.DB;

/** The last day of a week, as old readings are thinned to weeks. */
const today = 7 * 3000 - 1;
const limits = madeUpStatusSettings;

type Total = [daysAgo: number, posts: number];

function readings(totals: Array<Total>): Array<Reading> {
	return totals.map(([daysAgo, posts]) => ({ day: today - daysAgo, posts_total: posts }));
}

/** A community that was checked today, and whose latest post was today. */
function counted(totals: Array<Total>, changes: Partial<Counted> = {}): Counted {
	return {
		members: 200,
		posts_total: totals.at(-1)?.[1] ?? null,
		last_post_day: today,
		last_checked_at: today * 86_400,
		...changes,
	};
}

function signalsOf(totals: Array<Total>, changes: Partial<Counted> = {}): Signals {
	const community = counted(totals, changes);
	const found = readings(totals);
	return calculateSignals(community, found, recentAverage(found, totalHeldUntil(community), today));
}

function statusOf(totals: Array<Total>, changes: Partial<Counted> = {}): Status | null {
	const { last_checked_at: checkedAt } = counted(totals, changes);
	return findStatus(signalsOf(totals, changes), checkedAt, today, limits);
}

/** One reading a day for ten weeks, with the posts of each day given by its age. */
function daily(postsOn: (daysAgo: number) => number, start = 1000): Array<Total> {
	let total = start;
	return Array.from({ length: 71 }, (_, index) => {
		const daysAgo = 70 - index;
		total += daysAgo === 70 ? 0 : postsOn(daysAgo);
		return [daysAgo, total];
	});
}

/** Leaves the last reading of each week, as the crawler does with old ones. */
function thinned(totals: Array<Total>): Array<Total> {
	const week = ([daysAgo]: Total): number => Math.floor((today - daysAgo) / 7);
	return totals.filter((total, index) => {
		const next = totals[index + 1];
		return next === undefined || week(next) !== week(total);
	});
}

/** Leaves out the days that added nothing, as the crawler does. */
function changed(totals: Array<Total>): Array<Total> {
	return totals.filter(([, posts], index) => index === 0 || posts !== totals[index - 1]?.[1]);
}

const nothing: Signals = {
	freshness: null,
	intensity: null,
	steadiness: null,
	trend: null,
	recentAtMost: null,
	totalsUntil: null,
};

const weeks = (totals: Array<Total>): [number, number] | null => {
	const { steadiness } = signalsOf(totals);
	return steadiness && [steadiness.least, steadiness.most];
};

const trend = (totals: Array<Total>): [number, number] | null => {
	const found = signalsOf(totals).trend;
	return found && [found.before, found.recent];
};

const checked = (daysAgo: number): Partial<Counted> => ({
	last_checked_at: (today - daysAgo) * 86_400,
	last_post_day: today - 400,
});

const text = (signals: Signals, reach = 0): string =>
	signalsPanel(signals, reach)
		.toString()
		.replaceAll(/<[^>]*>/g, " ")
		.replaceAll(/\s+/g, " ");

const add = (id: number, evidence: string, status = "listed"): D1PreparedStatement =>
	db
		.prepare(
			`INSERT INTO communities (id, url, url_key, name, evidence, status)
			VALUES (?1, 'https://c' || ?1 || '.example', 'c' || ?1 || '.example', 'Tin Harbor ' || ?1, ?2, ?3)`,
		)
		.bind(id, evidence, status);

const open = async (path: string): Promise<string> => {
	const response = await exports.default.fetch(new Request(`https://signals.example${path}`));
	expect(response.status).toBe(200);
	return await response.text();
};

describe("signals without enough readings", () => {
	it("are all unknown before the first check", () => {
		expect(signalsOf([], { members: null, last_post_day: null, last_checked_at: null })).toEqual(
			nothing,
		);
	});

	it("only know the latest post after one reading", () => {
		expect(signalsOf([[0, 500]])).toEqual({
			...nothing,
			freshness: { least: 0, most: 0 },
			totalsUntil: today,
		});
	});
});

describe("freshness", () => {
	const flat: Array<Total> = [[70, 100]];

	it("counts the days without a post up to the latest check, not up to today", () => {
		const changes = { last_post_day: today - 50, last_checked_at: (today - 20) * 86_400 };
		expect(signalsOf(flat, changes).freshness).toEqual({ least: 30, most: 30 });
	});

	it("doesn't trust the last visible post when the total rose after it", () => {
		const totals: Array<Total> = [
			[70, 100],
			[12, 100],
			[10, 130],
		];
		const freshness = { least: 10, most: 12 };
		expect(signalsOf(totals, { last_post_day: today - 200 }).freshness).toEqual(freshness);
		expect(signalsOf(totals, { last_post_day: null }).freshness).toEqual(freshness);
		// Nobody knows what happened after the last total.
		expect(signalsOf(totals, { last_post_day: null, posts_total: null }).freshness).toEqual({
			least: 0,
			most: 12,
		});
	});

	it("has only a lower limit when no post was ever seen", () => {
		expect(signalsOf(flat, { last_post_day: null }).freshness).toEqual({
			least: 70,
			most: Infinity,
		});
	});

	it("is unknown for a date in the future", () => {
		expect(signalsOf([], { last_post_day: today + 9 }).freshness).toBeNull();
	});
});

describe("intensity", () => {
	const totals: Array<Total> = [
		[30, 100],
		[0, 160],
	];

	it("is posts a month for every 100 members", () => {
		expect(signalsOf(totals).intensity).toBeCloseTo(30);
		expect(signalsOf([[40, 100]]).intensity).toBe(0);
	});

	it("is unknown without members, or without posts a day", () => {
		expect(signalsOf(totals, { members: null }).intensity).toBeNull();
		expect(signalsOf(totals, { members: 0 }).intensity).toBeNull();
		expect(signalsOf([[0, 160]]).intensity).toBeNull();
		// The total fell.
		expect(signalsOf([...totals.slice(0, 1), [0, 90]]).intensity).toBeNull();
	});
});

describe("steadiness", () => {
	it("counts the weeks with new posts", () => {
		expect(weeks(daily(() => 3))).toEqual([8, 8]);
		expect(weeks(daily(() => 0))).toEqual([0, 0]);
		// Posts in the first and the last of the eight weeks.
		expect(weeks(daily((ago) => (ago === 55 || ago === 0 ? 5 : 0)))).toEqual([2, 2]);
		// One day before the first week.
		expect(weeks(daily((ago) => (ago === 56 ? 5 : 0)))).toEqual([0, 0]);
	});

	it("says which days it covers", () => {
		expect(signalsOf(daily(() => 3)).steadiness).toMatchObject({ first: today - 55, last: today });
	});

	it("leaves out a week that isn't over", () => {
		const { steadiness } = signalsOf(
			daily(() => 3),
			{
				last_checked_at: (today + 3) * 86_400,
			},
		);
		expect(steadiness).toEqual({ least: 8, most: 8, first: today - 55, last: today });
	});

	it("needs readings from before the first week", () => {
		expect(weeks(daily(() => 3).slice(15))).toEqual([8, 8]);
		expect(weeks(daily(() => 3).slice(16))).toBeNull();
	});

	it.each([
		["busy", (): number => 4],
		["now and then", (ago: number): number => (ago % 17 === 0 ? 1 : 0)],
	])("is the same once readings are thinned to weeks: %s", (_, postsOn) => {
		const all = daily(postsOn);
		expect(weeks(thinned(all))).toEqual(weeks(all));
		expect(weeks(thinned(changed(all)))).toEqual(weeks(changed(all)));
		// Readings that were never stored can only make the answer less exact.
		const [least = 0, most = 0] = weeks(changed(all)) ?? [];
		const [exact = 0] = weeks(all) ?? [];
		expect(least).toBeLessThanOrEqual(exact);
		expect(most).toBeGreaterThanOrEqual(exact);
	});

	it("says how much is open after a long gap", () => {
		// Thirty posts somewhere in four weeks.
		expect(
			weeks([
				[70, 100],
				[28, 100],
				[0, 130],
			]),
		).toEqual([1, 4]);
		// A single post can only be in one of them.
		expect(
			weeks([
				[70, 100],
				[28, 100],
				[0, 101],
			]),
		).toEqual([1, 1]);
		// It can also be from before the eight weeks.
		expect(
			weeks([
				[70, 100],
				[49, 101],
			]),
		).toEqual([0, 1]);
	});

	it("leaves a week open when posts were deleted", () => {
		expect(weeks(daily((ago) => (ago === 3 ? -50 : 0)))).toEqual([0, 1]);
		expect(weeks(daily((ago) => (ago === 3 ? -50 : 2)))).toEqual([8, 8]);
	});
});

describe("trend", () => {
	it("compares the latest four weeks with the four before", () => {
		const totals = daily((ago) => (ago < 28 ? 3 : 2));
		expect(trend(totals)).toEqual([56, 84]);
		expect(signalsOf(totals).trend).toMatchObject({ first: today - 56, last: today });
	});

	it("needs a total from eight weeks ago", () => {
		expect(trend(daily(() => 2).slice(14))).toEqual([56, 56]);
		expect(trend(daily(() => 2).slice(15))).toBeNull();
	});

	it("places posts between readings up to two weeks apart", () => {
		const every = (days: number): Array<Total> =>
			daily(() => 2).filter(([ago]) => ago % days === 0);
		expect(trend(every(12))).toEqual([56, 56]);
		expect(trend(thinned(daily(() => 2)))).toEqual([56, 56]);
		expect(trend(every(15))).toBeNull();
	});

	it("counts an unchanged total as no posts, however long it lasts", () => {
		expect(trend([[70, 100]])).toEqual([0, 0]);
	});

	it("is unknown when posts were deleted during either period", () => {
		expect(trend(daily((ago) => (ago === 5 ? -1 : 9)))).toBeNull();
		expect(trend(daily((ago) => (ago === 50 ? -1 : 9)))).toBeNull();
		expect(trend(daily((ago) => (ago === 60 ? -1 : 9)))).toEqual([252, 252]);
	});

	it("still knows the most posts there can have been after a long gap", () => {
		const { trend: unknown, recentAtMost } = signalsOf([
			[70, 100],
			[40, 100],
			[10, 107],
		]);
		expect(unknown).toBeNull();
		expect(recentAtMost).toBe(7);
	});
});

describe("status", () => {
	const even = daily(() => 2);

	it("is growing when there are clearly more posts than before", () => {
		// The made-up settings ask for a third more, and for 22 posts.
		expect(statusOf(daily((ago) => (ago < 28 ? 4 : 3)))).toBe("growing");
		expect(statusOf(daily((ago) => (ago < 28 ? 5 : 4)))).toBe("steady");
		expect(statusOf(daily((ago) => (ago < 28 ? 1 : 0)))).toBe("growing");
		expect(statusOf(daily((ago) => (ago < 28 && ago % 7 < 5 ? 1 : 0)))).toBe("quiet");
	});

	it("is steady with new posts in enough weeks, and quiet with fewer", () => {
		expect(statusOf(even)).toBe("steady");
		expect(statusOf(daily((ago) => (ago < 35 && ago % 7 === 0 ? 1 : 0)))).toBe("steady");
		expect(statusOf(daily((ago) => (ago < 28 && ago % 7 === 0 ? 1 : 0)))).toBe("quiet");
		expect(statusOf([[70, 100]])).toBe("quiet");
	});

	it("is known for a quiet community whose readings are far apart", () => {
		expect(
			statusOf([
				[70, 100],
				[45, 101],
				[20, 102],
			]),
		).toBe("quiet");
	});

	it.each<[number, Status | null]>([
		[110, "quiet"],
		[111, "dormant"],
		[554, "dormant"],
		[555, "archived"],
	])("depends on the latest post, %s days ago", (daysAgo, expected) => {
		expect(statusOf([[70, 100]], { last_post_day: today - daysAgo })).toBe(expected);
	});

	it("can be dormant without any totals", () => {
		expect(statusOf([], { last_post_day: today - 200, members: null })).toBe("dormant");
	});

	it("isn't dormant when only hidden sections are busy", () => {
		expect(statusOf(even, { last_post_day: today - 600 })).toBe("steady");
	});

	it("is active when there was a recent post, but more than one possible answer", () => {
		// The first reading, and a forum that shows no totals.
		expect(statusOf([[0, 100]])).toBe("active");
		expect(statusOf([])).toBe("active");
		expect(statusOf(even.slice(30))).toBe("active");
		// Deleted posts.
		expect(statusOf(daily((ago) => (ago === 5 ? -1 : 9)))).toBe("active");
		// Many posts after a long gap.
		expect(
			statusOf([
				[70, 100],
				[40, 100],
				[10, 900],
			]),
		).toBe("active");
	});

	it.each<[number, number, Status | null]>([
		[44, 0, "active"],
		[45, 0, null],
		[44, 44, "active"],
		// Recent when it was checked, but not any more.
		[45, 45, null],
		[78, 78, null],
	])(
		"needs a recent post to be active: %s days ago, checked %s days ago",
		(post, check, expected) => {
			const days = { last_post_day: today - post, last_checked_at: (today - check) * 86_400 };
			expect(statusOf([], days)).toBe(expected);
			expect(statusOf([[check, 100]], days)).toBe(expected);
		},
	);

	it("is unknown when there is more than one possible answer and no recent post", () => {
		// The day of the latest post isn't known.
		expect(statusOf([], { last_post_day: null })).toBeNull();
		expect(statusOf([[0, 100]], { last_post_day: null })).toBeNull();
		// The latest post can be from any day in the long gap.
		expect(
			statusOf(
				[
					[80, 100],
					[50, 100],
					[10, 900],
				],
				{ last_post_day: null },
			),
		).toBeNull();
		// Silent for long, but dormant or archived?
		expect(statusOf([[200, 100]], { last_post_day: null })).toBeNull();
		expect(statusOf([[600, 100]], { last_post_day: null })).toBe("archived");
	});

	it("is unknown when the latest check is too old", () => {
		expect(statusOf([], checked(77))).toBe("dormant");
		expect(statusOf([], checked(78))).toBeNull();
		expect(statusOf([], { last_checked_at: null })).toBeNull();
	});

	it("doesn't use totals that the site stopped showing long ago", () => {
		const old = even.map(([ago, posts]): Total => [ago + 78, posts]);
		expect(statusOf(old, { posts_total: null })).toBe("active");
		expect(statusOf(old, { posts_total: null, last_post_day: today - 45 })).toBeNull();
	});

	it("is unknown without the private settings", () => {
		expect(findStatus(signalsOf(even), today * 86_400, today, undefined)).toBeNull();
		expect(findStatus(signalsOf([]), today * 86_400, today, undefined)).toBeNull();
	});
});

describe("signals on the page", () => {
	it("say in words that they are not yet known", () => {
		expect(text(nothing).match(/Not yet known/g)).toHaveLength(3);
		expect(text(nothing)).toContain("Reach None found");
	});

	it("leave the status out until one is known", () => {
		expect(statusLine(null)).toBe(false);
		expect(statusLine("active").toString()).toBe(
			'<p class="status status-active">Status: <strong>Active</strong></p>',
		);
	});

	it.each([
		[84, 56, "Up 50%"],
		[28, 56, "Down 50%"],
		[56, 56, "No change"],
		[0, 0, "No change"],
		[9, 0, "Up from none"],
	])("describe %s posts after %s", (recent, before, expected) => {
		expect(text({ ...nothing, trend: { recent, before, first: 1, last: 57 } })).toContain(expected);
	});

	it("show what is certain about the weeks, and small numbers", () => {
		const steadiness = { least: 1, most: 4, first: 0, last: 55 };
		expect(text({ ...nothing, steadiness })).toContain("At least 1 of 8 weeks");
		expect(text({ ...nothing, steadiness: { ...steadiness, least: 4 } })).toContain(
			" 4 of 8 weeks",
		);
		expect(text({ ...nothing, steadiness: { ...steadiness, least: 0 } })).toContain(
			"Up to 4 of 8 weeks",
		);
		expect(text({ ...nothing, intensity: 0.2 }, 1)).toMatch(
			/Under 1 post .* 1 Listed community that links to it/,
		);
		expect(text({ ...nothing, intensity: 0 })).toContain("0 posts");
	});
});

describe("signals from the database", () => {
	const now = Math.floor(Date.now() / 1000);
	const day = Math.floor(now / 86_400);
	beforeAll(async () => {
		await applyD1Migrations(db, inject("migrations"));
	});

	beforeEach(async () => {
		await db.batch([
			...["mentions", "history", "checks", "communities", "settings"].map((table) =>
				db.prepare(`DELETE FROM ${table}`),
			),
			add(1, "measured"),
			add(2, "measured"),
			add(3, "measured"),
			add(4, "measured", "hidden"),
			add(5, "second-hand"),
			db
				.prepare(
					`UPDATE communities SET members = 50, posts_total = 1140, last_post_day = ?,
					last_checked_at = ? WHERE id = 1`,
				)
				.bind(day, now),
			...Array.from({ length: 71 }, (_, index) =>
				db
					.prepare("INSERT INTO history (community_id, day, posts_total) VALUES (1, ?, ?)")
					.bind(day - 70 + index, 1000 + 2 * index),
			),
			db.prepare(`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES
				(1, 2, 'link', 1), (1, 3, 'name', 1), (1, 4, 'link', 1), (1, 5, 'link', 1),
				(5, 1, 'link', ${day})`),
		]);
		await saveSettings(madeUpStatusSettings);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	const inList = async (id: number): Promise<Status | null | undefined> => {
		const filters = readFilters(new URLSearchParams());
		const { communities } = await findCommunities(db, filters, day);
		return communities.find((community) => community.id === id)?.status;
	};

	it("are the same in the list and on the community's page", async () => {
		const community = await findCommunity(db, 1, day);
		expect(community?.status).toBe("steady");
		expect(community?.signals.trend).toMatchObject({ before: 56, recent: 56 });
		expect(community?.signals.intensity).toBeCloseTo(120);
		expect(await inList(1)).toBe("steady");
		expect(await inList(2)).toBeNull();
	});

	it("go back from the latest check, however long ago it was", async () => {
		await db.batch([
			db.prepare("UPDATE history SET day = day - 1000"),
			db.prepare("UPDATE history SET day = day + 940"),
			db
				.prepare("UPDATE communities SET last_checked_at = ?, last_post_day = ? WHERE id = 1")
				.bind(now - 60 * 86_400, day - 60),
		]);
		expect((await findCommunity(db, 1, day))?.status).toBe("steady");
		expect(await inList(1)).toBe("steady");
	});

	it("count only links from listed communities that we have seen", async () => {
		expect((await findCommunity(db, 1, day))?.reach).toBe(1);
		expect((await findCommunity(db, 2, day))?.reach).toBe(0);
	});

	it("survive thinning by the crawler", async () => {
		await db.prepare("INSERT INTO checks (community_id, every_days) VALUES (1, 1)").run();
		const before = await findCommunity(db, 1, day);
		await saveReading(db, 1, { software: "phpBB", posts: 1142, members: 50 }, now, {
			...madeUpSettings,
			history_daily_for_days: 30,
		});
		const left = await db.prepare("SELECT count(*) AS n FROM history").first<number>("n");
		expect(left).toBeLessThan(50);
		const after = await findCommunity(db, 1, day);
		expect(after?.signals.steadiness).toEqual(before?.signals.steadiness);
		expect(after?.status).toBe("steady");
	});

	it.each(Object.keys(madeUpStatusSettings))(
		"leave the site working without the setting %s",
		async (name) => {
			const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
			await db.prepare("DELETE FROM settings WHERE name = ?").bind(name).run();
			expect(await readStatusSettings(db)).toBeUndefined();
			expect(log).toHaveBeenCalledWith(`The setting ${name} is missing`);
			const community = await findCommunity(db, 1, day);
			expect(community?.status).toBeNull();
			expect(community?.signals.trend).not.toBeNull();
			expect(await inList(1)).toBeNull();
		},
	);

	it.each([
		["status_steady_weeks", 9],
		["status_growing_percent", -31],
		["status_checked_within_days", 6.25],
		// Not less than the setting for dormant.
		["status_active_within_days", 111],
		// Not more than it.
		["status_archived_after_days", 111],
	])("name the setting %s when it makes no sense, but not its value", async (name, value) => {
		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await saveSettings({ ...madeUpStatusSettings, [name]: value });
		expect(await readStatusSettings(db)).toBeUndefined();
		expect(log).toHaveBeenCalledOnce();
		expect(log.mock.calls[0]?.[0]).toContain(name);
		expect(log.mock.calls[0]?.[0]).not.toContain(String(value));
	});

	it("show the status on both pages once there is one", async () => {
		await db
			.prepare("UPDATE communities SET last_checked_at = ?, last_post_day = ? WHERE id = 2")
			.bind(now, day - 45)
			.run();
		expect(await inList(2)).toBeNull();
		const page = await open("/communities/2");
		expect(page).toContain('<h2 id="signals">');
		expect(page).not.toMatch(/class="status|Status:/);
		expect((await open("/communities")).match(/class="status /g)).toHaveLength(1);

		await db
			.prepare("UPDATE communities SET last_post_day = ? WHERE id = 2")
			.bind(day - 3)
			.run();
		expect(await open("/communities/2")).toContain('<p class="status status-active">');
		expect(await open("/communities")).toContain('<p class="status status-active">');
	});

	it("are on both pages, but never for a second-hand group", async () => {
		await db.prepare("INSERT INTO settings VALUES ('second_hand_shown_for_days', 50)").run();
		const page = await open("/communities/1");
		expect(page).toContain('<p class="status status-steady">');
		expect(page).toContain('<h2 id="signals">');
		expect(await open("/communities")).toContain('<p class="status status-steady">');
		for (const path of ["/communities/5", "/communities?evidence=second-hand"]) {
			const heard = await open(path);
			expect(heard).toContain("Tin Harbor 5");
			expect(heard).not.toMatch(/class="status|Status:|id="signals"|Steadiness|Not yet known/);
		}
	});
});
