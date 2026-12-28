import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { saveLeads } from "../src/discovery/leads.ts";
import { submit } from "../src/forms/submit.ts";
import {
	discoursePage,
	lemmyPage,
	madeUpSettings,
	phpbbPage,
	phpbbStatistics,
	saveSettings,
	smfPage,
} from "./made-up.ts";

const db = env.DB;
const site = "https://gangseer.example";
const gap = madeUpSettings.crawler_site_gap_seconds * 1000;
const start = Date.UTC(2090, 0, 2, 9);
const today = Math.floor(start / 86_400_000);

/** Obviously made up, as the real ones are private. */
const filterSettings = {
	looks_per_day: 9,
	filter_enabled: 1,
	filter_active_within_days: 44,
	filter_min_active: 2,
	filter_event_within_days: 444,
	filter_check_percent: 50,
};

type Answer = () => Response;
type Row = Record<string, string | number | null>;

let answers: Record<string, Answer | Error>;
let sent: Array<{ url: string; at: number }>;
let crawlerName = 0;
let crawler: ReturnType<typeof exports.Crawler.getByName>;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function text(body: string): Answer {
	return () => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function redirectTo(location: string): Answer {
	return () => new Response(null, { status: 301, headers: { Location: location } });
}

function iso(daysAgo: number): string {
	return new Date(start - daysAgo * 86_400_000).toISOString();
}

function times(...daysAgo: Array<number>): string {
	return daysAgo.map((days) => `<time datetime="${iso(days)}">x</time>`).join("");
}

function feed(...daysAgo: Array<number>): Answer {
	const items = daysAgo.map((days) => {
		const date = new Date(start - days * 86_400_000).toUTCString();
		return `<item><title>Secret words</title><pubDate>${date}</pubDate></item>`;
	});
	return text(`<rss version="2.0">${items.join("")}</rss>`);
}

function website(body: string, head = ""): Answer {
	return text(`<html><head><title>Copper Kettle</title>${head}</head>
		<body><a href="/about">About</a>${body}</body></html>`);
}

const commentFeed = '<link rel="alternate" type="application/rss+xml" href="/comments/feed/">';
/** The page of one topic, in a forum in a folder. It names no feeds. */
const oldThread = text(`<html><body class="phpbb"><a href="./viewforum.php?f=2">Old consoles</a>
	phpBB ${times(3000, 2999)}</body></html>`);

async function addLead(id: number, url: string, more: { name?: string; source?: number } = {}) {
	await run(
		`INSERT INTO candidates (id, url, url_key, name, source_id, found_at)
		VALUES (?1, ?2, ?3, ?4, ?5, ?1)`,
		id,
		url,
		url.replace(/^https?:\/\//, "").replace(/\/$/, ""),
		more.name ?? null,
		more.source ?? 1,
	);
}

function look(id = 1): Promise<Row | null> {
	return db.prepare("SELECT * FROM looks WHERE candidate_id = ?").bind(id).first<Row>();
}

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

/** The pages that were opened, without robots.txt. */
function opened(): Array<string> {
	return sent.flatMap(({ url }) => (url.endsWith("/robots.txt") ? [] : [url]));
}

/** Decides whether leads are picked as checks. */
function pick(isPicked: boolean): void {
	vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
		if (array !== null) {
			new Uint8Array(array.buffer).fill(isPicked ? 0 : 255);
		}
		return array;
	});
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = ["looks", "decisions", "removals", "candidates", "checks", "lane_weeks", "lanes"];
	await db.batch(
		[...tables, "detail_sources", "communities", "sources", "settings", "games"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
	await run("INSERT INTO sources (id, name) VALUES (1, 'Made-up list'), (2, 'Suggestion form')");
	await saveSettings(madeUpSettings);
	await saveSettings(filterSettings);
	vi.useFakeTimers({ toFake: ["Date"], now: start });
	answers = {};
	sent = [];
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const { url } = new Request(input);
		sent.push({ url, at: Date.now() });
		const found = answers[url];
		return found instanceof Error
			? Promise.reject(found)
			: Promise.resolve(found?.() ?? new Response(null, { status: 404 }));
	});
	pick(false);
	crawlerName += 1;
	crawler = exports.Crawler.getByName(`looking ${crawlerName}`);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

async function marks(): Promise<Array<unknown>> {
	return (await db.prepare("SELECT unopened FROM candidates ORDER BY id").raw()).flat();
}

describe("a lead that can't be opened", () => {
	it("is marked when the site refuses, and not when it opens", async () => {
		await addLead(1, "https://tin.example/");
		await addLead(2, "https://copper.example/");
		answers["https://tin.example/"] = () => new Response(null, { status: 403 });
		answers["https://copper.example/"] = text(phpbbPage(phpbbStatistics, times(1, 2)));
		await crawl();
		expect(await marks()).toEqual(["refused", null]);
	});

	it("isn't visited on a platform that is never opened", async () => {
		await addLead(1, "https://discord.gg/madeup");
		await crawl();
		expect(sent).toEqual([]);
		expect(await marks()).toEqual(["platform"]);
		expect(await look()).toBeNull();
	});

	it("isn't followed to such a platform, or to a site that asked to be left out", async () => {
		await addLead(1, "https://tin.example/");
		await addLead(2, "https://copper.example/");
		await run("INSERT INTO removals (url_key) VALUES ('asked.example')");
		answers["https://tin.example/"] = redirectTo("https://discord.gg/madeup");
		answers["https://copper.example/"] = redirectTo("https://asked.example/");
		await crawl();
		expect(opened()).toEqual(["https://tin.example/", "https://copper.example/"]);
		expect(sent).toHaveLength(4);
		expect(await marks()).toEqual(["platform", null]);
		expect(await look(1)).toMatchObject({ verdict: "unsure", reason: "failed" });
		expect(await look(2)).toMatchObject({ verdict: "unsure", reason: "failed" });
	});
});

describe("a lead in a forum", () => {
	it("is kept when its page is dead but the forum index is lively", async () => {
		await addLead(1, "https://tin.example/forum/viewtopic.php?t=5");
		answers["https://tin.example/forum/viewtopic.php?t=5"] = oldThread;
		answers["https://tin.example/forum/"] = text(phpbbPage(phpbbStatistics, times(1, 3, 900)));
		await crawl();
		expect(opened()).toEqual([
			"https://tin.example/forum/viewtopic.php?t=5",
			"https://tin.example/forum/",
		]);
		expect(await look()).toMatchObject({
			verdict: "keep",
			reason: "active",
			pages: 2,
			latest_day: today - 1,
			filtered_at: null,
		});
	});

	it("is dropped when both are old, with the reason and the date", async () => {
		await addLead(1, "https://tin.example/forum/viewtopic.php?t=5");
		answers["https://tin.example/forum/viewtopic.php?t=5"] = oldThread;
		answers["https://tin.example/forum/"] = text(
			`<html><body>phpBB <a href="./viewforum.php?f=2">Old</a> ${times(700, 800)}</body></html>`,
		);
		await crawl();
		expect(await look()).toMatchObject({
			verdict: "drop",
			reason: "quiet",
			latest_day: today - 700,
			is_trial: 0,
			is_check: 0,
			restored_at: null,
		});
		expect((await look())?.["filtered_at"]).toBeGreaterThan(start / 1000);
		// Nobody has decided anything, and the row is still there.
		expect(await db.prepare("SELECT decision FROM candidates").first("decision")).toBe("pending");
	});

	it("waits between requests, and reads robots.txt first", async () => {
		await addLead(1, "https://tin.example/forum/viewtopic.php?t=5");
		answers["https://tin.example/robots.txt"] = text("User-agent: *\nDisallow: /secret");
		answers["https://tin.example/forum/viewtopic.php?t=5"] = oldThread;
		answers["https://tin.example/forum/"] = oldThread;
		await crawl();
		expect(sent[0]?.url).toBe("https://tin.example/robots.txt");
		expect(sent).toHaveLength(3);
		for (const [index, { at }] of sent.entries()) {
			expect(at - (sent[index - 1]?.at ?? 0)).toBeGreaterThanOrEqual(gap);
		}
	});

	it("goes to a person when no page has a date", async () => {
		await addLead(1, "https://tin.example/");
		answers["https://tin.example/"] = text(phpbbPage(phpbbStatistics));
		answers["https://tin.example/app.php/feed?sid=1"] = text("<feed></feed>");
		await crawl();
		expect(await look()).toMatchObject({
			verdict: "unsure",
			reason: "undated",
			pages: 2,
			latest_day: null,
			filtered_at: null,
		});
	});

	it("isn't judged by a list of new topics, which misses the latest replies", async () => {
		await addLead(1, "https://tin.example/");
		answers["https://tin.example/"] = text(`<html><head>
			<link rel="alternate" type="application/rss+xml" href="/syndication.php"></head>
			<body><a href="/forumdisplay.php?fid=1">Tin</a></body></html>`);
		answers["https://tin.example/syndication.php"] = feed(700, 800);
		await crawl();
		expect(opened()).toHaveLength(2);
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "undated" });
	});

	it.each([
		[[1, 2, 900], "keep", "active"],
		[[1, 500, 900], "drop", "quiet"],
		// The list may be too short to show all that is recent.
		[[1], "unsure", "undated"],
	] as const)("is judged by its latest posts, %o days old", async (days, verdict, reason) => {
		await addLead(1, "https://kettle.example/");
		answers["https://kettle.example/"] = text(smfPage("12 Posts in 6 Topics by 9 Members"));
		answers["https://kettle.example/index.php?action=.xml;type=rss2;sa=recent;limit=30"] = feed(
			...days,
		);
		await crawl();
		expect(await look()).toMatchObject({ verdict, reason });
	});

	it("is judged by the latest topics of a Discourse site", async () => {
		await addLead(1, "https://fog.example/t/hello/12");
		answers["https://fog.example/t/hello/12"] = text(discoursePage);
		const topics = [
			{ created_at: iso(900), last_posted_at: iso(800) },
			{ created_at: iso(900), last_posted_at: iso(1), pinned: true },
		];
		answers["https://fog.example/latest.json"] = text(JSON.stringify({ topic_list: { topics } }));
		await crawl();
		expect(await look()).toMatchObject({ verdict: "drop", reason: "quiet", pages: 2 });
	});
});

describe("a lead on a server that many share", () => {
	it("is judged by its own latest comments", async () => {
		await addLead(1, "https://moss.example/c/teapots");
		answers["https://moss.example/c/teapots"] = text(lemmyPage);
		const posts = [1, 2, 3, 4, 5].map((days) => ({
			post: { published: iso(900) },
			counts: { newest_comment_time: iso(days) },
		}));
		answers[
			"https://moss.example/api/v3/post/list?community_name=teapots&sort=NewComments&limit=20"
		] = text(JSON.stringify({ posts }));
		await crawl();
		expect(await look()).toMatchObject({ verdict: "keep", reason: "active", pages: 2 });
	});
});

describe("a lead on a website", () => {
	it("is dropped without a forum or comments, once its front page was seen", async () => {
		await addLead(1, "https://copper.example/news/1");
		answers["https://copper.example/news/1"] = website(times(1, 2, 3));
		answers["https://copper.example/"] = website(times(1, 2, 3));
		await crawl();
		expect(opened()).toHaveLength(2);
		expect(await look()).toMatchObject({ verdict: "drop", reason: "no-forum", pages: 2 });
	});

	it("gets no more than three pages in all", async () => {
		await addLead(1, "https://copper.example/news/1");
		answers["https://copper.example/news/1"] = website("", commentFeed);
		answers["https://copper.example/"] = website('<a href="/talk/">Forum</a>', commentFeed);
		answers["https://copper.example/talk/"] = text(phpbbPage(""));
		answers["https://copper.example/app.php/feed"] = feed(1, 2);
		await crawl();
		expect(opened()).toEqual([
			"https://copper.example/news/1",
			"https://copper.example/",
			"https://copper.example/talk/",
		]);
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "undated", pages: 3 });
	});

	it("is judged by the forum it links to, also on a subdomain", async () => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website('<a href="https://forum.copper.example/">Go</a>');
		answers["https://forum.copper.example/"] = text(phpbbPage(phpbbStatistics, times(1, 2)));
		await crawl();
		expect(sent.map(({ url }) => url)).toContain("https://forum.copper.example/robots.txt");
		expect(await look()).toMatchObject({ verdict: "keep", reason: "active", pages: 2 });
	});

	it.each([
		[[1, 2], "keep", "active"],
		[[500, 600], "drop", "no-forum"],
		[[], "drop", "no-forum"],
		[[1], "unsure", "undated"],
	] as const)("is judged by its comments, %o days old", async (days, verdict, reason) => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website("", commentFeed);
		answers["https://copper.example/comments/feed/"] = feed(...days);
		await crawl();
		expect(await look()).toMatchObject({ verdict, reason });
	});

	it.each([
		["a forum that we can't read", '<a href="/foro/">Foro</a>', "undated"],
		["comments without dates", '<div id="disqus_thread"></div>', "undated"],
		["a forum elsewhere", '<a href="https://pewter.example/x">フォーラム</a>', "elsewhere"],
	])("goes to a person with %s", async (_, body, reason) => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website(body);
		answers["https://copper.example/foro/"] = website("Hola");
		await crawl();
		expect(await look()).toMatchObject({ verdict: "unsure", reason });
		expect(sent.some(({ url }) => url.includes("pewter"))).toBe(false);
	});

	it("goes to a person when the page is empty without its scripts", async () => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = text('<div id="app"></div><script src="/a.js"></script>');
		await crawl();
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "unreadable", pages: 1 });
	});
});

/** A page's structured data about one event. */
function event(daysAgo: number): string {
	return `<script type="application/ld+json">{"@graph":[{"@type":["Thing","SocialEvent"],
		"name":"Secret words","startDate":"${iso(daysAgo)}"}]}</script>`;
}

describe("an event group", () => {
	it.each([
		[-30, "keep", "event"],
		[400, "keep", "event"],
		[500, "drop", "no-event"],
	])("is judged by an event %i days ago", async (days, verdict, reason) => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website(event(days));
		await crawl();
		expect(await look()).toMatchObject({ verdict, reason });
	});

	it("isn't dropped for one old event while its front page shows a new one", async () => {
		await addLead(1, "https://copper.example/2080/");
		answers["https://copper.example/2080/"] = website(event(3000));
		answers["https://copper.example/"] = website(event(5));
		await crawl();
		expect(await look()).toMatchObject({ verdict: "keep", reason: "event" });
	});

	it("goes to a person when its events have no dates", async () => {
		await addLead(1, "https://copper.example/", { name: "Copper LAN-Party" });
		answers["https://copper.example/"] = website("Every autumn");
		await crawl();
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "undated" });
	});
});

describe("a site that can't be read", () => {
	const page = "https://tin.example/";
	it.each<[string, Record<string, Answer | Error>, string]>([
		[
			"robots.txt",
			{ "https://tin.example/robots.txt": text("User-agent: *\nDisallow: /") },
			"refused",
		],
		["a bot check", { [page]: text("<title>Just a moment...</title>") }, "refused"],
		["a refusal", { [page]: () => new Response(null, { status: 403 }) }, "refused"],
		["a login", { [page]: redirectTo("/login") }, "refused"],
		["an error", { [page]: () => new Response(null, { status: 500 }) }, "failed"],
		["no answer", { [page]: new Error("made up") }, "failed"],
		["a missing page", {}, "failed"],
		[
			"a move",
			{ [page]: redirectTo("https://pewter.example/"), "https://pewter.example/": website("") },
			"moved",
		],
	])("goes to a person: %s", async (_, given, reason) => {
		answers = given;
		await addLead(1, page);
		await crawl();
		expect(await look()).toMatchObject({ verdict: "unsure", reason, filtered_at: null });
		expect(opened().length).toBeLessThanOrEqual(2);
	});

	it("goes to a person too when only the second page is refused", async () => {
		await addLead(1, "https://tin.example/forum/viewtopic.php?t=5");
		answers["https://tin.example/robots.txt"] = text("User-agent: *\nDisallow: /forum/$");
		answers["https://tin.example/forum/viewtopic.php?t=5"] = oldThread;
		await crawl();
		expect(opened()).toHaveLength(1);
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "refused" });
	});

	it("isn't asked again for another lead", async () => {
		await addLead(1, page);
		answers[page] = () => new Response(null, { status: 403 });
		await crawl();
		const before = sent.length;
		await addLead(2, "https://tin.example/other");
		vi.setSystemTime(start + 86_400_000);
		await crawl();
		expect(sent).toHaveLength(before);
		expect(await look(2)).toBeNull();
	});

	it("isn't asked again for other leads of the same day either", async () => {
		await addLead(1, page);
		await addLead(2, "https://tin.example/other");
		await addLead(3, "https://copper.example/");
		answers[page] = () => new Response(null, { status: 403 });
		answers["https://copper.example/"] = redirectTo("https://tin.example/third");
		vi.spyOn(console, "error").mockReturnValue();
		await crawl();
		expect(sent.map(({ url }) => url).filter((url) => url.startsWith("https://tin."))).toEqual([
			"https://tin.example/robots.txt",
			page,
		]);
		expect(await look(2)).toMatchObject({ verdict: "unsure", reason: "refused", pages: 0 });
		expect(await look(3)).toMatchObject({ verdict: "unsure", reason: "refused" });
	});
});

describe("looking", () => {
	const names = [
		"looks_per_day",
		"filter_active_within_days",
		"filter_min_active",
		"filter_event_within_days",
		"filter_check_percent",
	];
	it.each(names)("doesn't start without the setting %s", async (name) => {
		const log = vi.spyOn(console, "error").mockReturnValue();
		await addLead(1, "https://copper.example/");
		await run("DELETE FROM settings WHERE name = ?", name);
		await crawl();
		await run("INSERT INTO settings VALUES (?, -7)", name);
		vi.setSystemTime(start + 86_400_000);
		await crawl();
		expect(sent).toEqual([]);
		expect(await look()).toBeNull();
		expect(log.mock.calls.flat().join(" ")).toContain(name);
		expect(log.mock.calls.flat().join(" ")).not.toContain("-7");
	});

	it("drops nothing when a threshold disappears halfway", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website("");
		await crawler.wake();
		await run("DELETE FROM settings WHERE name = 'filter_min_active'");
		await runTimers();
		expect(await look()).toBeNull();
	});

	it("leaves out suggestions, decided finds, names and removed communities", async () => {
		await addLead(1, "https://a.example/", { source: 2 });
		await addLead(2, "https://b.example/");
		await run("UPDATE candidates SET decision = 'rejected', decided_at = 1 WHERE id = 2");
		await run("INSERT INTO candidates (name, source_id) VALUES ('Whisper Den', 1)");
		await addLead(4, "https://c.example/forum/viewtopic.php?t=1");
		await run("INSERT INTO removals (url_key) VALUES ('c.example/forum')");
		await crawl();
		expect(sent).toEqual([]);
	});

	it("stops before a page of someone who asked to leave in the meantime", async () => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website('<a href="https://forum.copper.example/">Go</a>');
		await crawler.wake();
		await run("INSERT INTO removals (url_key) VALUES ('forum.copper.example')");
		await runTimers();
		expect(opened()).toEqual(["https://copper.example/"]);
		expect(await look()).toMatchObject({ verdict: "unsure", reason: "refused" });
	});

	it("happens once for each lead, oldest first and no more than a day's share", async () => {
		await run("UPDATE settings SET value = 1 WHERE name = 'looks_per_day'");
		await addLead(2, "https://b.example/");
		await addLead(1, "https://a.example/");
		await crawl();
		expect(opened()).toEqual(["https://a.example/"]);
		for (const day of [1, 2, 3]) {
			vi.setSystemTime(start + day * 86_400_000);
			await crawl();
		}
		expect(opened()).toEqual(["https://a.example/", "https://b.example/"]);
	});

	it("leaves a lead alone that a person decided in the meantime", async () => {
		await addLead(1, "https://copper.example/");
		answers["https://copper.example/"] = website("");
		await crawler.wake();
		await run("UPDATE candidates SET decision = 'approved', decided_at = 1");
		await runTimers();
		expect(await look()).toBeNull();
	});

	it("counts as effort for the lane, and stores no text from a page", async () => {
		await run("INSERT INTO lanes (id, source_id, phrase) VALUES (7, 1, 'made up')");
		await addLead(1, "https://kettle.example/");
		await run("UPDATE candidates SET lane_id = 7");
		answers["https://kettle.example/"] = text(smfPage("Secret words"));
		answers["https://kettle.example/index.php?action=.xml;type=rss2;sa=recent;limit=30"] = feed(
			500,
			600,
		);
		await crawl();
		expect(await db.prepare("SELECT requests, found FROM lane_weeks").first()).toEqual({
			requests: 2,
			found: 0,
		});
		const stored = await runInDurableObject(crawler, (_, state) =>
			JSON.stringify([...state.storage.kv.list()]),
		);
		expect(stored + JSON.stringify(await look())).not.toContain("Secret");
	});

	it("suggests a scope from the same page while sorting has its settings", async () => {
		await addLead(1, "https://tin.example/");
		answers["https://tin.example/"] = text(phpbbPage(phpbbStatistics, times(1, 2)));
		await saveSettings({
			sorting_min_sections: 5,
			sorting_min_games: 7,
			sorting_dominant_percent: 77,
			sorting_min_purpose_sections: 3,
		});
		await crawl();
		expect(await db.prepare("SELECT scope_reason FROM candidates").first("scope_reason")).toBe(
			'{"code":"few-sections","sections":1}',
		);
	});

	it("survives a failing database once, without counting a page twice", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		await addLead(1, "https://copper.example/news/1");
		answers["https://copper.example/news/1"] = website("");
		answers["https://copper.example/"] = website("");
		await crawler.wake();
		await run(
			"CREATE TRIGGER full BEFORE INSERT ON looks BEGIN SELECT RAISE(ABORT, 'made up'); END",
		);
		// The rules, the page, and then the front page, whose verdict can't be saved.
		for (const step of [0, 1, 2]) {
			vi.setSystemTime(start + step * gap);
			await runDurableObjectAlarm(crawler);
		}
		expect(opened()).toHaveLength(2);
		expect(await look()).toBeNull();
		await run("DROP TRIGGER full");
		await runTimers();
		expect(await look()).toMatchObject({ reason: "no-forum", pages: 2 });
	});
});

/** Two weak leads and a lively one, looked at by the crawler. */
async function lookAtThree(): Promise<void> {
	await addLead(1, "https://copper.example/", { name: "Copper Kettle" });
	await addLead(2, "https://pewter.example/", { name: "Pewter Pals" });
	await addLead(3, "https://tin.example/", { name: "Tin Lantern" });
	answers["https://copper.example/"] = website("");
	answers["https://pewter.example/"] = website("");
	answers["https://tin.example/"] = text(phpbbPage(phpbbStatistics, times(1, 2)));
	await crawl();
}

const kettle = "https://kettle.example/";
/** A site with these words in its menu and its description. */
const club = (words: string): Answer =>
	website(
		`<nav>${words
			.split(",")
			.map((word, index) => `<a href="/${index}">${word}</a>`)
			.join("")}</nav>`,
		`<meta name="description" content="${words}">`,
	);
const givenTags = async (): Promise<Array<unknown>> =>
	(await db.prepare("SELECT tag, basis FROM find_tags ORDER BY tag").raw()).map((row) =>
		row.join(" "),
	);
const wasRead = (): Promise<number | null> =>
	db.prepare("SELECT read_for_tags FROM candidates").first<number>("read_for_tags");

describe("the tags for a play style", () => {
	beforeEach(async () => {
		await run("DELETE FROM old_tags");
		await run("DELETE FROM tags");
		await run(`INSERT INTO tags (tag, label, group_name) VALUES
			('co-op', 'Co-op', 'Play style'), ('competitive', 'Competitive', 'Play style')`);
		await run("UPDATE sources SET can_display = 1");
		await saveSettings({
			sorting_min_sections: 5,
			sorting_min_games: 7,
			sorting_dominant_percent: 77,
			sorting_min_purpose_sections: 2,
		});
	});

	it.each([
		["Co-op nights,Co-op groups", ['co-op {"description":true,"sections":2}']],
		[
			"Co-op nights,Co-op groups,Tournaments,Leagues",
			['co-op {"description":true,"sections":2}', 'competitive {"description":true,"sections":2}'],
		],
		["News,Tournaments", []],
	])("come from the page that is opened anyway: %s", async (words, expected) => {
		await addLead(1, kettle);
		answers[kettle] = club(words);
		await crawl();
		expect(await givenTags()).toEqual(expected);
		expect(await wasRead()).toBe(1);
		expect(opened()).toEqual([kettle]);
	});

	it("aren't given when the page can't be read, and that is known", async () => {
		await addLead(1, kettle);
		answers[kettle] = () => new Response(null, { status: 403 });
		await crawl();
		expect(await givenTags()).toEqual([]);
		expect(await wasRead()).toBe(0);
	});

	it("come from the names of new leads, also on platforms that are never opened", async () => {
		const leads = [
			{ url: "https://discord.gg/kettles", name: "Kettle Co-op", sourceId: 1 },
			{ url: kettle, name: "Kettle Club", sourceId: 1 },
		];
		expect(await saveLeads(db, leads, 1)).toBe(2);
		expect(await givenTags()).toEqual(['co-op {"name":true}']);
	});

	it("come from the name of a suggestion", async () => {
		await saveSettings({ submissions_waiting: 9 });
		const values = new URLSearchParams({ address: kettle, name: "Kettle Esports" });
		expect((await submit(db, values)).status).toBe(200);
		expect(await givenTags()).toEqual(['competitive {"name":true}']);
	});

	it("don't use a name from a source that isn't for display", async () => {
		await run("UPDATE sources SET can_display = 0 WHERE id = 1");
		await saveLeads(db, [{ url: kettle, name: "Kettle Esports", sourceId: 1 }], 1);
		expect(await givenTags()).toEqual([]);
	});

	it("add up when the name and the page both say so", async () => {
		await saveLeads(db, [{ url: kettle, name: "Kettle Co-op", sourceId: 1 }], 1);
		answers[kettle] = club("Co-op nights,Co-op groups");
		await crawl();
		expect(await givenTags()).toEqual(['co-op {"name":true,"description":true,"sections":2}']);
	});

	it("follow a merge, and stay away after a deletion", async () => {
		await run("DELETE FROM tags");
		await run(
			"INSERT INTO tags (tag, label, group_name) VALUES ('versus', 'Versus', 'Play style')",
		);
		await run("INSERT INTO old_tags (tag, merged_into) VALUES ('competitive', 'versus')");
		await saveLeads(db, [{ url: kettle, name: "Co-op Esports", sourceId: 1 }], 1);
		expect(await givenTags()).toEqual(['versus {"name":true}']);
	});

	it("aren't given to a find whose tags a person chose before", async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(1, '${kettle}', 'kettle.example', 'Kettle Co-op', 'measured', 'hidden')`);
		await addLead(1, kettle);
		await run("UPDATE candidates SET community_id = 1");
		answers[kettle] = club("Co-op nights,Co-op groups");
		await crawl();
		expect(await givenTags()).toEqual([]);
	});
});

describe("the review queue", () => {
	const headers: Record<string, string> = { Origin: site };

	async function get(path: string): Promise<string> {
		const response = await exports.default.fetch(new Request(site + path, { headers }));
		return (await response.text()).replaceAll(/\s+/g, " ");
	}

	function post(path: string, fields: Record<string, string>): Promise<Response> {
		const body = new URLSearchParams(fields);
		return exports.default.fetch(
			new Request(site + path, { method: "POST", body, headers, redirect: "manual" }),
		);
	}

	beforeEach(async () => {
		delete headers["Cookie"];
		const response = await post("/review/sign-in", {
			key: "made-up-review-key-for-the-tests-only",
		});
		headers["Cookie"] = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
	});

	it("lists filtered finds apart, and restores one for good", async () => {
		await lookAtThree();
		const queue = await get("/review");
		expect(queue).toContain("<strong>1 find</strong>");
		expect(queue).toContain("Filtered (2)");
		expect(queue).toContain("Tin Lantern");
		expect(queue).not.toContain("Copper Kettle");
		const filtered = await get("/review/filtered");
		expect(filtered).toContain("Copper Kettle");
		expect(filtered).toContain("because it is a website with no forum and no active comments.");
		expect(filtered).toContain("Jan 2, 2090");
		expect(filtered).not.toContain("Tin Lantern");

		const response = await post("/review/filtered", { restore: "1" });
		expect(response.headers.get("Location")).toBe("/review/filtered?done=restored#main");
		expect(await get("/review")).toContain("Copper Kettle");
		expect(await get("/review/filtered")).not.toContain("Copper Kettle");
		expect(await look()).toMatchObject({ reason: "no-forum" });
		expect((await post("/review/filtered", { restore: "1" })).status).toBe(409);
		expect((await post("/review/filtered", { restore: "x" })).status).toBe(400);

		const before = sent.length;
		vi.setSystemTime(start + 86_400_000);
		await crawl();
		expect(sent).toHaveLength(before);
		expect(await get("/review")).toContain("Copper Kettle");
	});

	it("shows how many people a source counted, and no verdict", async () => {
		await addLead(1, "https://tin.example/");
		await run("UPDATE candidates SET active_people = 1234, active_days = 7");
		await run(
			"INSERT INTO looks (candidate_id, looked_at, verdict, reason) VALUES (1, 1, 'keep', 'counted')",
		);
		const page = await get("/review");
		expect(page).toContain("Its source counted 1,234 active people in 7 days.");
		expect(page).not.toContain("counted enough");
	});

	it("restores nothing without the key", async () => {
		await lookAtThree();
		headers["Cookie"] = "";
		expect((await post("/review/filtered", { restore: "1" })).status).toBe(403);
		expect(await look()).toMatchObject({ restored_at: null });
		expect(await get("/review/filtered")).not.toContain("Copper");
	});

	it("still knows filtered finds, and shows one that is a duplicate", async () => {
		await lookAtThree();
		expect(await saveLeads(db, [{ url: "https://copper.example/", sourceId: 1 }], 1)).toBe(0);
		await addLead(4, "https://copper.example/again");
		expect(await get("/review")).toContain("Find, filtered out, same site");
	});

	it("gets a filtered find back when someone suggests it", async () => {
		await lookAtThree();
		const values = new URLSearchParams({ address: "https://copper.example/" });
		expect((await submit(db, values)).status).toBe(409);
		expect(await get("/review")).toContain("Copper Kettle");
	});

	it("shows a check like any other find, and says so after the decision", async () => {
		pick(true);
		await lookAtThree();
		expect(await look()).toMatchObject({ verdict: "drop", is_check: 1, filtered_at: null });
		const paths = ["/review", "/review/finds/1", "/review/finds/3", "/review/decisions"];
		const seen = await Promise.all(paths.map((path) => get(path)));
		expect(seen[0]).toContain("Copper Kettle");
		expect(await get("/review/filtered")).not.toContain("Copper Kettle");
		// The pages are the same as when nobody had looked.
		await run("ALTER TABLE looks RENAME TO away");
		await run("CREATE TABLE looks AS SELECT * FROM away WHERE false");
		expect(await Promise.all(paths.map((path) => get(path)))).toEqual(seen);
		await run("DROP TABLE looks");
		await run("ALTER TABLE away RENAME TO looks");
		await post("/review/finds/1", { decision: "rejected" });
		const decisions = await get("/review/decisions");
		expect(decisions).toContain("The filter's verdict was to leave it out");
		expect(decisions).toContain("You got it to check the filter.");
		expect(await get("/review/filtered")).toContain(
			"<strong>Would have left out:</strong> 1 decided. You approved 0, parked 0 and turned down 1.",
		);
	});

	it.each([undefined, 0, 3])("hides nothing in a trial run (%s)", async (value) => {
		await run("DELETE FROM settings WHERE name = 'filter_enabled'");
		if (value !== undefined) {
			await run("INSERT INTO settings VALUES ('filter_enabled', ?)", value);
		}
		await lookAtThree();
		const queue = await get("/review");
		expect(queue).toContain("<strong>3 finds</strong>");
		expect(queue).not.toMatch(/verdict|no forum/i);
		expect(await look()).toMatchObject({ verdict: "drop", is_trial: 1, filtered_at: null });
		expect(await get("/review/filtered")).toContain("None of the finds it judged");

		const details = { decision: "approved", name: "Copper Kettle" };
		expect((await post("/review/finds/1", details)).status).toBe(303);
		await post("/review/finds/2", { decision: "rejected" });
		await post("/review/finds/3", { decision: "approved", name: "Tin Lantern" });
		const compared = await get("/review/filtered");
		expect(compared).toMatch(
			/Of the 2 finds that you approved, the filter would have lost <strong>1</,
		);
		expect(compared).toContain(
			"<strong>Would keep:</strong> 1 decided. You approved 1, parked 0 and turned down 0.",
		);
		// A new threshold needs a new sample.
		await run("UPDATE settings SET value = 5 WHERE name = 'filter_min_active'");
		expect(await get("/review/filtered")).toContain("None of the finds it judged");
	});

	it("never judges a find again whose decision was undone", async () => {
		await run("UPDATE settings SET value = 0 WHERE name = 'looks_per_day'");
		await lookAtThree();
		await post("/review/finds/1", { decision: "rejected" });
		const made = await db.prepare("SELECT max(id) AS id FROM decisions").first<number>("id");
		await post("/review/undo", { decision: String(made) });
		await run("UPDATE settings SET value = 9 WHERE name = 'looks_per_day'");
		vi.setSystemTime(start + 86_400_000);
		await crawl();
		expect(opened()).not.toContain("https://copper.example/");
		expect(opened()).toContain("https://pewter.example/");
		expect(await get("/review")).toContain("Copper Kettle");
	});
});
