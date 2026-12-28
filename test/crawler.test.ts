import {
	applyD1Migrations,
	createExecutionContext,
	createScheduledController,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import type { Errand, ErrandKind, Opened } from "../src/crawler/errands.ts";
import { errandKinds } from "../src/crawler/errands.ts";
import { userAgent } from "../src/crawler/fetch.ts";
import worker from "../src/index.ts";
import {
	discoursePage,
	lemmyPage,
	mastodonPage,
	madeUpSettings,
	phpbbPage,
	phpbbStatistics,
	saveSettings,
	smfPage,
	xenforoPage,
	xenforoPortal,
} from "./made-up.ts";

const db = env.DB;
const gap = madeUpSettings.crawler_site_gap_seconds * 1000;

// Far ahead of the real clock, so that no timer goes off by itself during a test.
const start = Date.UTC(2090, 0, 2, 9);
const today = Math.floor(start / 86_400_000);

// Made anew for each request, because a response belongs to the request that made it.
type Answer = Error | (() => Response);
interface Sent {
	url: string;
	at: number;
}

type Row = Record<string, string | number | null>;

let answers: Record<string, Answer>;
let sent: Array<Sent>;
let crawlerName = 0;
let crawler: ReturnType<typeof exports.Crawler.getByName>;

function answer(input: RequestInfo | URL): Promise<Response> {
	const url = new Request(input).url;
	sent.push({ url, at: Date.now() });
	const found = answers[url];
	if (found instanceof Error) {
		return Promise.reject(found);
	}
	return Promise.resolve(found?.() ?? new Response(null, { status: 404 }));
}

function htmlPage(text: string): Answer {
	return () => new Response(text, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function redirectTo(location: string): Answer {
	return () => new Response(null, { status: 301, headers: { Location: location } });
}

function status(code: number, headers?: Record<string, string>): Answer {
	return () => new Response(null, { status: code, headers });
}

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function addCommunity(id: number, address: string): Promise<void> {
	await run(
		`INSERT INTO communities (id, url, url_key, name, evidence)
		VALUES (?1, ?2, ?2, 'Community ' || ?1, 'measured')`,
		id,
		address,
	);
	await run("INSERT INTO checks (community_id) VALUES (?)", id);
}

function community(id: number): Promise<Row | null> {
	return db
		.prepare("SELECT * FROM communities JOIN checks ON community_id = id WHERE id = ?")
		.bind(id)
		.first<Row>();
}

/** Lets the timer go off, at the right time, until the crawler has nothing left to do. */
async function runTimers(): Promise<void> {
	for (let turns = 0; turns < 200; turns += 1) {
		const next = await runInDurableObject(crawler, (_, state) => state.storage.getAlarm());
		if (next === null) {
			return;
		}
		vi.setSystemTime(Math.max(next, Date.now()));
		await runDurableObjectAlarm(crawler);
	}
	throw new Error("The crawler never stopped");
}

async function crawl(): Promise<void> {
	await crawler.wake();
	await runTimers();
}

function goToDay(day: number): void {
	vi.setSystemTime(start + (day - today) * 86_400_000);
}

/** Checks a community whose latest post is this old, and returns the days until the next check. */
async function everyDays(daysAgo: number): Promise<Row[string] | undefined> {
	await run("UPDATE communities SET last_checked_at = NULL, posts_total = NULL");
	await run("DELETE FROM history");
	const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
	answers["https://tin.example/"] = htmlPage(
		phpbbPage(phpbbStatistics, `<time datetime="${date}">x</time>`),
	);
	await crawl();
	goToDay(Math.floor(Date.now() / 86_400_000) + 1);
	return (await community(1))?.["every_days"];
}

function feed(days: Array<number>): Answer {
	const items = days.map((day) => {
		const date = new Date(day * 86_400_000).toUTCString();
		return `<item><pubDate>${date}</pubDate></item>`;
	});
	return () => new Response(`<rss>${items.join("")}</rss>`);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"crawl_days",
		"history",
		"checks",
		"detail_status",
		"community_links",
		"removals",
		"communities",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await saveSettings(madeUpSettings);
	vi.useFakeTimers({ toFake: ["Date"], now: start });
	vi.spyOn(globalThis, "fetch").mockImplementation(answer);
	answers = {};
	sent = [];
	crawlerName += 1;
	crawler = exports.Crawler.getByName(`crawler ${crawlerName}`);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("a check", () => {
	beforeEach(async () => {
		await addCommunity(1, "https://tin.example/");
		answers["https://tin.example/"] = htmlPage(
			phpbbPage(phpbbStatistics, '<time datetime="2090-01-01T10:00:00Z">Sunday</time>'),
		);
	});

	it("reads robots.txt first and stores the numbers", async () => {
		await crawl();
		expect(sent.map(({ url }) => url)).toEqual([
			"https://tin.example/robots.txt",
			"https://tin.example/",
		]);
		expect(await community(1)).toMatchObject({
			software: "phpBB",
			posts_total: 54_321,
			members: 65,
			online: 7,
			last_post_day: today - 1,
			last_checked_at: Math.floor((start + gap) / 1000),
			every_days: madeUpSettings.crawler_lively_every_days,
			failures: 0,
		});
		const { results } = await db.prepare("SELECT * FROM history").all();
		expect(results).toEqual([
			{
				community_id: 1,
				day: today,
				posts_total: 54_321,
				members: 65,
				online: 7,
				new_topics: null,
			},
		]);
	});

	it("says who is asking", async () => {
		await crawl();
		for (const [, init] of vi.mocked(fetch).mock.calls) {
			expect(new Headers(init?.headers).get("User-Agent")).toBe(userAgent);
			expect(init?.redirect).toBe("manual");
		}
	});

	it("does nothing while the crawler is off", async () => {
		await saveSettings({ ...madeUpSettings, crawler_enabled: 0 });
		await crawl();
		expect(sent).toEqual([]);
	});

	it("stops when the crawler is switched off halfway", async () => {
		await crawler.wake();
		await runDurableObjectAlarm(crawler);
		await saveSettings({ ...madeUpSettings, crawler_enabled: 0 });
		await runTimers();
		expect(sent).toHaveLength(1);
		await saveSettings(madeUpSettings);
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: 54_321 });
	});

	it("skips communities that aren't approved for visits, or that asked to leave", async () => {
		await run("DELETE FROM checks");
		await crawl();
		await run("INSERT INTO checks (community_id) VALUES (1)");
		await run("INSERT INTO removals (url_key) VALUES ('https://tin.example/')");
		goToDay(today + 1);
		await crawl();
		await run("DELETE FROM removals");
		await run("UPDATE communities SET status = 'removed'");
		goToDay(today + 2);
		await crawl();
		expect(sent).toEqual([]);
	});

	it("isn't repeated before it is due", async () => {
		await crawl();
		const requests = sent.length;
		await crawl();
		goToDay(today + 1);
		await crawl();
		expect(sent).toHaveLength(requests);
		goToDay(today + 2);
		await crawl();
		expect(sent.length).toBeGreaterThan(requests);
	});

	it("adds no history row when nothing changed", async () => {
		await crawl();
		goToDay(today + 2);
		await crawl();
		expect(await db.prepare("SELECT count(*) AS n FROM history").first("n")).toBe(1);
		expect(await community(1)).toMatchObject({
			last_checked_at: Math.floor((start + 2 * 86_400_000 + gap) / 1000),
		});
		// Only the time of the check was written.
		expect(
			await db
				.prepare("SELECT rows_written FROM crawl_days WHERE day = ?")
				.bind(today + 2)
				.first(),
		).toEqual({ rows_written: 1 });
	});

	it("leaves the status of details alone", async () => {
		await crawl();
		expect((await db.prepare("SELECT * FROM detail_status").all()).results).toEqual([]);
		// Even when the last look for a detail failed long ago, and the numbers are new.
		await run(
			`INSERT INTO detail_status (community_id, detail, tried_day, failures)
			VALUES (1, 'activity', 20000, 3)`,
		);
		await run("UPDATE communities SET posts_total = 1, members = 1");
		goToDay(today + 2);
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: 54_321, members: 65 });
		expect((await db.prepare("SELECT * FROM detail_status").all()).results).toEqual([
			{
				community_id: 1,
				detail: "activity",
				confirmed_day: null,
				tried_day: 20_000,
				failures: 3,
				corrected: 0,
			},
		]);
	});

	it("happens less often as a community falls silent", async () => {
		expect(await everyDays(1)).toBe(madeUpSettings.crawler_lively_every_days);
		expect(await everyDays(20)).toBe(madeUpSettings.crawler_quiet_every_days);
		expect(await everyDays(200)).toBe(madeUpSettings.crawler_dormant_every_days);
	});

	it("thins old daily readings to weekly ones", async () => {
		// Three full weeks of daily readings that are past the limit, and one that isn't.
		const monday = Math.floor((today - madeUpSettings.history_daily_for_days) / 7) * 7;
		await run(
			`WITH RECURSIVE days (day) AS (SELECT ?1 - 21 UNION ALL SELECT day + 1 FROM days WHERE day < ?1 + 6)
			INSERT INTO history (community_id, day, posts_total, new_topics) SELECT 1, day, day, 1 FROM days`,
			monday,
		);
		await crawl();
		const { results } = await db
			.prepare("SELECT day, posts_total, new_topics FROM history WHERE day < ? ORDER BY day")
			.bind(today)
			.all<{ day: number; posts_total: number; new_topics: number }>();
		const old = results.filter(({ day }) => day < monday);
		expect(old.map(({ day }) => day)).toEqual([monday - 15, monday - 8, monday - 1]);
		expect(old.map((row) => row.posts_total)).toEqual(old.map(({ day }) => day));
		expect(old.map((row) => row.new_topics)).toEqual([7, 7, 7]);
		expect(results.length - old.length).toBe(7);
	});
});

describe("requests to one site", () => {
	it("are spaced out, even for several communities", async () => {
		for (const id of [1, 2, 3]) {
			const url = `https://${id === 3 ? "www." : ""}boards.example/${id}/`;
			await addCommunity(id, url);
			answers[url] = htmlPage(phpbbPage(phpbbStatistics));
		}
		await crawl();
		expect(sent.length).toBeGreaterThan(6);
		for (const [index, { at }] of sent.entries()) {
			expect(at - (sent[index - 1]?.at ?? 0)).toBeGreaterThanOrEqual(gap);
		}
		expect(await community(3)).toMatchObject({ posts_total: 54_321 });
	});

	it("wait longer when the site asks for it", async () => {
		await addCommunity(1, "https://tin.example/");
		answers["https://tin.example/robots.txt"] = () =>
			new Response("User-agent: *\nCrawl-delay: 300");
		answers["https://tin.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		const times = sent.map(({ at }) => at);
		expect((times[1] ?? 0) - (times[0] ?? 0)).toBe(300_000);
		expect((times[2] ?? 0) - (times[1] ?? 0)).toBe(300_000);
	});

	it("don't hold up other sites", async () => {
		await addCommunity(1, "https://tin.example/");
		await addCommunity(2, "https://kettle.example/");
		await crawl();
		expect(sent[0]?.at).toBe(sent[1]?.at);
	});
});

const serverTotals = (posts: number) => (): Response =>
	Response.json({ stats: { user_count: 70, status_count: posts } });

describe("other pages", () => {
	it("are opened for Discourse", async () => {
		await addCommunity(1, "https://foggy.example/");
		answers["https://foggy.example/"] = htmlPage(discoursePage);
		answers["https://foggy.example/about.json"] = () =>
			Response.json({
				about: {
					stats: { posts_count: 900, users_count: 80, posts_last_day: 3, posts_30_days: 44 },
				},
			});
		await crawl();
		expect(sent).toHaveLength(3);
		expect(await community(1)).toMatchObject({
			posts_total: 900,
			last_post_day: today,
			lately_days: 30,
			lately_posts: 44,
			lately_people: null,
		});
	});

	it("are opened for a community on Lemmy", async () => {
		await addCommunity(1, "https://moss.example/c/teapots");
		answers["https://moss.example/c/teapots"] = htmlPage(lemmyPage);
		answers["https://moss.example/api/v3/community?name=teapots"] = () =>
			Response.json({ community_view: { counts: { subscribers: 80, posts: 40, comments: 300 } } });
		const list = "community_name=teapots&sort=NewComments&limit=20";
		const time = new Date((today - 3) * 86_400_000).toISOString();
		answers[`https://moss.example/api/v3/post/list?${list}`] = () =>
			Response.json({ posts: [{ post: { published: time }, counts: {} }] });
		await crawl();
		expect(sent).toHaveLength(4);
		expect(await community(1)).toMatchObject({
			software: "Lemmy",
			posts_total: 340,
			members: 80,
			last_post_day: today - 3,
			problem: null,
		});
	});

	it("show that a community isn't on Lemmy after all", async () => {
		await addCommunity(1, "https://moss.example/c/teapots");
		answers["https://moss.example/c/teapots"] = htmlPage("<h1>Teapots</h1>");
		await crawl();
		expect(await community(1)).toMatchObject({
			software: null,
			posts_total: null,
			last_checked_at: null,
			problem: "no-numbers",
		});
	});

	it("give a Mastodon server its last post once its total has grown, a day later", async () => {
		await addCommunity(1, "https://brass.example/");
		answers["https://brass.example/"] = htmlPage(mastodonPage);
		answers["https://brass.example/api/v1/instance"] = serverTotals(8100);
		await crawl();
		expect(await community(1)).toMatchObject({
			software: "Mastodon",
			posts_total: 8100,
			members: 70,
			last_post_day: null,
			every_days: madeUpSettings.crawler_lively_every_days,
		});
		await run("UPDATE checks SET every_days = 1");
		goToDay(today + 1);
		answers["https://brass.example/api/v1/instance"] = serverTotals(8105);
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: 8105, last_post_day: today + 1 });

		await run("UPDATE checks SET every_days = 1");
		goToDay(today + 2);
		answers["https://brass.example/api/v1/instance/activity"] = () =>
			Response.json(
				[1, 8, 15, 22, 29].map((ago) => ({
					week: String((today + 2 - ago) * 86_400),
					statuses: "20",
				})),
			);
		await crawl();
		expect(await community(1)).toMatchObject({ lately_days: 28, lately_posts: 80 });
	});

	it("give the number of new topics when there are no totals", async () => {
		await addCommunity(1, "https://kettle.example/");
		answers["https://kettle.example/"] = htmlPage(smfPage("Nothing to see"));
		const address = "https://kettle.example/index.php?action=.xml;type=rss2;sa=news";
		answers[address] = feed([today - 1, today - 2]);
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: null, last_post_day: today - 1 });
		goToDay(today + 2);
		answers[address] = feed([today + 2, today + 1, today - 1]);
		await crawl();
		const { results } = await db.prepare("SELECT day, new_topics FROM history").all();
		expect(results).toEqual([{ day: today + 2, new_topics: 2 }]);
	});

	it("are left alone when robots.txt closes them", async () => {
		await addCommunity(1, "https://tin.example/");
		answers["https://tin.example/robots.txt"] = () =>
			new Response("User-agent: *\nDisallow: /app.php");
		answers["https://tin.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(sent).toHaveLength(2);
		expect(await community(1)).toMatchObject({ posts_total: 54_321, failures: 0 });
	});
});

describe("a check that fails", () => {
	const page = "https://tin.example/";

	beforeEach(async () => {
		await addCommunity(1, page);
	});

	it.each<[string, Answer]>([
		["login", status(401)],
		["login", redirectTo("/ucp.php?mode=login")],
		["bot-check", status(403, { "cf-mitigated": "challenge" })],
		["bot-check", htmlPage("<html><head><title>Just a moment...</title></head></html>")],
		["refused", status(403)],
		["busy", status(429)],
		["server-error", status(500)],
		["unreachable", new Error("Network connection lost")],
		["timeout", new DOMException("The operation timed out", "TimeoutError")],
		["private-address", redirectTo("http://10.0.0.8/")],
		["private-address", redirectTo("http://localhost/admin")],
		["wrong-type", status(200, { "Content-Type": "image/png" })],
		["too-large", htmlPage("x".repeat(30_000))],
		["unknown-software", htmlPage("<h1>Welcome</h1>")],
		["no-numbers", htmlPage(phpbbPage(""))],
		["not-found", status(404)],
	])("records %s", async (problem, response) => {
		answers[page] = response;
		await crawl();
		expect(await community(1)).toMatchObject({ problem, failures: 1, posts_total: null });
		expect(sent.map(({ url }) => new URL(url).hostname)).not.toContain("10.0.0.8");
		expect(sent.map(({ url }) => new URL(url).hostname)).not.toContain("localhost");
	});

	it("never opens a page that robots.txt closes", async () => {
		answers["https://tin.example/robots.txt"] = () => new Response("User-agent: *\nDisallow: /");
		await crawl();
		expect(sent).toHaveLength(1);
		expect(await community(1)).toMatchObject({
			problem: "robots",
			retry_day: today + madeUpSettings.crawler_dormant_every_days,
		});
	});

	it("doesn't go on when robots.txt can't be read", async () => {
		answers["https://tin.example/robots.txt"] = status(500);
		await crawl();
		expect(sent).toHaveLength(1);
		expect(await community(1)).toMatchObject({ problem: "server-error" });
	});

	it("is tried again later each time, and forgotten once it works", async () => {
		answers[page] = status(500);
		await crawl();
		expect(await community(1)).toMatchObject({ failures: 1, retry_day: today + 1 });
		goToDay(today + 1);
		await crawl();
		expect(await community(1)).toMatchObject({ failures: 2, retry_day: today + 3 });
		goToDay(today + 3);
		answers[page] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(await community(1)).toMatchObject({ failures: 0, problem: null, retry_day: null });
	});

	it("keeps the last good numbers", async () => {
		answers[page] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		goToDay(today + 50);
		answers[page] = status(500);
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: 54_321, problem: "server-error" });
	});

	it("doesn't stop the others", async () => {
		await addCommunity(2, "https://other.example/");
		answers[page] = new Error("Network connection lost");
		answers["https://other.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(await community(2)).toMatchObject({ posts_total: 54_321 });
		expect(await db.prepare("SELECT due, finished, failed FROM crawl_days").first()).toEqual({
			due: 2,
			finished: 2,
			failed: 1,
		});
	});
});

describe("redirects", () => {
	beforeEach(async () => {
		await addCommunity(1, "http://tin.example/");
	});

	it("are followed within the site", async () => {
		answers["http://tin.example/robots.txt"] = redirectTo("https://www.tin.example/robots.txt");
		answers["http://tin.example/"] = redirectTo("https://www.tin.example/forum/");
		answers["https://www.tin.example/forum/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(await community(1)).toMatchObject({ posts_total: 54_321, failures: 0 });
		for (const [index, { at }] of sent.entries()) {
			expect(at - (sent[index - 1]?.at ?? 0)).toBeGreaterThanOrEqual(gap);
		}
	});

	it("to another site give the new address and no numbers", async () => {
		answers["http://tin.example/"] = redirectTo("https://pewter.example/");
		answers["https://pewter.example/"] = redirectTo("https://pewter.example/forum/");
		answers["https://pewter.example/forum/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(sent.map(({ url }) => url)).toContain("https://pewter.example/robots.txt");
		expect(await community(1)).toMatchObject({
			problem: "moved",
			moved_to: "https://pewter.example/forum/",
			posts_total: null,
		});
	});

	it("to a subdomain of the same site are followed when the path stays", async () => {
		await run("UPDATE communities SET url = 'https://tin.example/boards/' WHERE id = 1");
		answers["https://tin.example/boards/"] = redirectTo("https://www.forum.tin.example/boards/");
		answers["https://www.forum.tin.example/boards/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(sent.map(({ url }) => url)).toContain("https://www.forum.tin.example/robots.txt");
		expect(await community(1)).toMatchObject({
			posts_total: 54_321,
			problem: null,
			moved_to: null,
		});
	});

	it("to another page on a subdomain count as moved", async () => {
		await run("UPDATE communities SET url = 'https://tin.example/boards/' WHERE id = 1");
		answers["https://tin.example/boards/"] = redirectTo("https://help.tin.example/");
		answers["https://help.tin.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(await community(1)).toMatchObject({
			problem: "moved",
			moved_to: "https://help.tin.example/",
			posts_total: null,
		});
	});

	it("are given up when they go round in circles", async () => {
		answers["http://tin.example/"] = redirectTo("http://tin.example/");
		await crawl();
		expect(await community(1)).toMatchObject({ problem: "too-many-redirects" });
		expect(sent.length).toBeLessThan(10);
	});
});

describe("a XenForo site with articles on its front page", () => {
	const totals = `<dl class="count--messages"><dt>Beiträge</dt><dd>56.789</dd></dl>
		<dl class="count--users"><dt>Mitglieder</dt><dd>321</dd></dl>`;

	beforeEach(async () => {
		await addCommunity(1, "https://tin.example/");
		answers["https://tin.example/"] = htmlPage(xenforoPortal);
	});

	it("is read from its forum list", async () => {
		answers["https://tin.example/forums/"] = htmlPage(xenforoPage(totals));
		await crawl();
		expect(await community(1)).toMatchObject({
			posts_total: 56_789,
			members: 321,
			last_post_day: Date.UTC(2027, 4, 3) / 86_400_000,
		});
	});

	it("never counts the date of an article as a post", async () => {
		await crawl();
		expect(sent.map(({ url }) => url)).toContain("https://tin.example/forums/");
		expect(await community(1)).toMatchObject({ problem: "no-numbers", last_post_day: null });
	});
});

describe("a check that is cut off", () => {
	it("is tried once more and then given up", async () => {
		await addCommunity(1, "https://tin.example/");
		vi.spyOn(console, "error").mockReturnValue();
		// A broken page reader stands in for Cloudflare ending the run.
		vi.stubGlobal("HTMLRewriter", undefined);
		answers["https://tin.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(await community(1)).toMatchObject({ problem: "crashed", failures: 1 });
		expect(await db.prepare("SELECT crashed, finished FROM crawl_days").first()).toEqual({
			crashed: 2,
			finished: 1,
		});
	});
});

describe("an errand", () => {
	const seen: Array<{ errand: Errand; opened: Opened }> = [];
	let next: Array<Awaited<ReturnType<ErrandKind["read"]>>>;

	beforeEach(async () => {
		seen.length = 0;
		next = [];
		errandKinds["made-up"] = {
			perDay: "made_up_per_day",
			plan: () => Promise.resolve([{ key: "1", url: "https://tin.example/list", state: 1 }]),
			read(_, errand, opened) {
				seen.push({ errand, opened });
				return Promise.resolve(next.shift());
			},
		};
		await run("INSERT OR REPLACE INTO settings (name, value) VALUES ('made_up_per_day', 3)");
		answers["https://tin.example/list"] = htmlPage("the list");
	});

	afterEach(async () => {
		delete errandKinds["made-up"];
		await run("DELETE FROM settings WHERE name = 'made_up_per_day'");
	});

	it("opens a page after robots.txt, and once a day", async () => {
		await crawl();
		await crawl();
		expect(sent).toEqual([
			{ url: "https://tin.example/robots.txt", at: start },
			{ url: "https://tin.example/list", at: start + gap },
		]);
		expect(seen).toMatchObject([
			{
				errand: { key: "1", url: "https://tin.example/list", state: 1 },
				opened: { page: { text: "the list" } },
			},
		]);
	});

	it("isn't started while its setting is missing, zero or wrong", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		await run("DELETE FROM settings WHERE name = 'made_up_per_day'");
		await crawl();
		for (const [days, value] of [0, -1, 1.5].entries()) {
			await run("INSERT OR REPLACE INTO settings VALUES ('made_up_per_day', ?)", value);
			goToDay(today + days + 1);
			await crawl();
		}
		expect(sent).toEqual([]);
	});

	it("isn't started while the crawler is off", async () => {
		await saveSettings({ ...madeUpSettings, crawler_enabled: 0 });
		await crawl();
		expect(sent).toEqual([]);
	});

	it("waits until the readings of the same site are done", async () => {
		await addCommunity(1, "https://tin.example/");
		answers["https://tin.example/"] = htmlPage(phpbbPage(phpbbStatistics));
		await crawl();
		expect(sent.at(-1)?.url).toBe("https://tin.example/list");
		expect(await community(1)).toMatchObject({ posts_total: 54_321 });
	});

	it("goes on to other pages, with the rules of the site they are on", async () => {
		next = [
			{ url: "https://tin.example/list?page=2", state: 2 },
			{ url: "https://copper.example/", state: 3 },
		];
		answers["https://copper.example/robots.txt"] = () => new Response("User-agent: *\nDisallow: /");
		await crawl();
		expect(sent.map(({ url }) => url)).toEqual([
			"https://tin.example/robots.txt",
			"https://tin.example/list",
			"https://tin.example/list?page=2",
			"https://copper.example/robots.txt",
		]);
		expect(seen.at(-1)).toMatchObject({ errand: { state: 3 }, opened: { problem: "robots" } });
	});

	it("follows a redirect, but not to a login", async () => {
		answers["https://tin.example/list"] = redirectTo("https://copper.example/list");
		answers["https://copper.example/list"] = redirectTo("https://copper.example/login");
		await crawl();
		expect(sent.at(-1)?.url).toBe("https://copper.example/list");
		expect(seen).toMatchObject([{ opened: { problem: "login" } }]);
	});

	it("ends when what it does with the page keeps failing", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		const kind = errandKinds["made-up"];
		if (kind !== undefined) {
			kind.read = () => Promise.reject(new Error("made up"));
		}
		await crawl();
		expect(sent.length).toBeLessThan(5);
	});
});

describe("the timer", () => {
	it("calls the crawler every hour", async () => {
		await addCommunity(1, "https://tin.example/");
		const ctx = createExecutionContext();
		await worker.scheduled(createScheduledController(), env, ctx);
		await waitOnExecutionContext(ctx);
		crawler = exports.Crawler.getByName("crawler");
		await runTimers();
		expect(sent.length).toBeGreaterThan(0);
	});
});

describe("the page about the crawler", () => {
	it("is at the address that the crawler gives", async () => {
		const [address = ""] = /https:[^)]+/.exec(userAgent) ?? [];
		const response = await exports.default.fetch(new Request(address));
		expect(response.status).toBe(200);
		expect(await response.text()).toContain(userAgent);
	});
});
