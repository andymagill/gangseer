import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { fillDetails } from "../src/details/fill.ts";
import { readLanguage } from "../src/details/language.ts";
import { findListings } from "../src/details/listings.ts";
import type { Found } from "../src/details/page.ts";
import { readDetails } from "../src/details/page.ts";
import { saveVisit, writeSummaries } from "../src/details/save.ts";
import type { Detail, DetailState, Listing } from "../src/details/score.ts";
import { score } from "../src/details/score.ts";
import type { Facts } from "../src/details/summary.ts";
import { composeSummary } from "../src/details/summary.ts";
import { list } from "../src/review/decide.ts";
import { GameNames } from "../src/sorting/games.ts";
import type { Sorting } from "../src/sorting/sort.ts";
import { madeUpDetailSettings, madeUpSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
// Far ahead of the real clock, so that no timer goes off by itself during a test.
const start = Date.UTC(2090, 0, 2, 9);
const now = start / 1000;
const today = Math.floor(now / 86_400);
const address = "https://tin.example/";

const own = 1;
const reviewer = 2;
const directory = 3;

const allDetails: Array<Detail> = [
	"address",
	"type",
	"language",
	"region",
	"activity",
	"summary",
	"games",
	"links",
	"founded",
];

const sortingSettings = {
	sorting_min_sections: 2,
	sorting_min_games: 3,
	sorting_dominant_percent: 90,
	sorting_min_purpose_sections: 1,
};

type Row = Record<string, string | number | null>;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function rows(sql: string): Promise<Array<Row>> {
	return (await db.prepare(sql).all<Row>()).results;
}

function community(id = 1): Promise<Row | null> {
	return db.prepare("SELECT * FROM communities WHERE id = ?").bind(id).first<Row>();
}

async function status(detail: Detail, id = 1): Promise<Row | null> {
	return await db
		.prepare(
			`SELECT confirmed_day, tried_day, failures, corrected FROM detail_status
			WHERE community_id = ? AND detail = ?`,
		)
		.bind(id, detail)
		.first<Row>();
}

/** An approved listing that the crawler may visit. */
async function addCommunity(id: number, url: string, values: Row = {}): Promise<void> {
	const row: Row = {
		id,
		url,
		url_key: url.replace(/^https:\/\//, "").replace(/\/$/, ""),
		name: `Community ${id}`,
		evidence: "measured",
		status: "listed",
		last_checked_at: now,
		last_post_day: today,
		...values,
	};
	const columns = Object.keys(row);
	await run(
		`INSERT INTO communities (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
	await run("INSERT INTO checks (community_id) VALUES (?)", id);
}

function record(detail: string, source: number, id = 1): Promise<D1Result> {
	return run(
		`INSERT INTO detail_sources (community_id, detail, source_id) VALUES (?, ?, ?)
		ON CONFLICT DO UPDATE SET source_id = excluded.source_id`,
		id,
		detail,
		source,
	);
}

function correct(detail: Detail): Promise<D1Result> {
	return run(
		`INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
		VALUES (1, ?1, ?2, ?2, 1)
		ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day,
			tried_day = excluded.tried_day, failures = 0, corrected = 1`,
		detail,
		today,
	);
}

const found: Found = {
	type: "genre",
	language: "de",
	region: "AT",
	games: ["Kettle Quest", "Marmor Parade"],
	links: [{ url: "https://discord.gg/made-up", kind: "chat" }],
	founded: 2004,
};

const frontPage = `<!DOCTYPE html><html lang="de-DE"><head>
<title>Tin Lantern - Strategiespiele</title>
<meta name="description" content="Forum für Strategiespiele. Gegründet 2004.">
<meta name="geo.region" content="AT-9">
<script>var words = "the and of to in is for with this you are from";</script></head><body>
<nav><a href="https://discord.gg/made-up?event=1">Chat</a> <a href="/wiki/">Wiki</a></nav>
<p>Das ist ein Forum für alle, die Strategie mit Freunden spielen und nicht von den Regeln lassen.</p>
<a href="/viewforum.php?f=1">Kettle Quest</a> <a href="/viewforum.php?f=2">Marmor Parade</a>
<a href="/viewforum.php?f=3">Strategie</a> <a href="/viewforum.php?f=4">Allgemeines</a>
</body></html>`;

let answers: Record<string, () => Response>;
let sent: Array<string>;
let crawlerName = 0;

function html(text: string): () => Response {
	return () => new Response(text, { headers: { "Content-Type": "text/html" } });
}

function redirect(to: string): () => Response {
	return () => new Response(null, { status: 301, headers: { Location: to } });
}

let crawler: ReturnType<typeof exports.Crawler.getByName>;

/** Wakes the crawler, does something while its errands wait, and lets it finish. */
async function crawl(meanwhile: () => Promise<void> = () => Promise.resolve()): Promise<void> {
	await crawler.wake();
	await meanwhile();
	for (let turns = 0; turns < 100; turns += 1) {
		const next = await runInDurableObject(crawler, (_, state) => state.storage.getAlarm());
		if (next === null) {
			return;
		}
		vi.setSystemTime(Math.max(next, Date.now()));
		await runDurableObjectAlarm(crawler);
	}
	throw new Error("The crawler never stopped");
}

function goToDay(day: number): void {
	vi.setSystemTime(start + (day - today) * 86_400_000);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"decisions",
		"candidates",
		"crawl_days",
		"history",
		"checks",
		"detail_status",
		"detail_sources",
		"community_links",
		"community_games",
		"community_tags",
		"games",
		"removals",
		"communities",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run(`INSERT INTO sources (id, name, can_display) VALUES
		(1, 'Gangseer', 1), (2, 'Reviewer', 1), (3, 'Made-up directory', 1)`);
	await run("INSERT INTO games (id, name) VALUES (1, 'Kettle Quest'), (2, 'Marmor Parade')");
	await saveSettings(madeUpSettings);
	await saveSettings(madeUpDetailSettings);
	for (const [name, value] of Object.entries({ ...sortingSettings, details_per_day: 5 })) {
		await run("INSERT INTO settings VALUES (?, ?)", name, value);
	}
	vi.useFakeTimers({ toFake: ["Date"], now: start });
	answers = { [address]: html(frontPage) };
	sent = [];
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const { url } = new Request(input);
		sent.push(url);
		return Promise.resolve(answers[url]?.() ?? new Response(null, { status: 404 }));
	});
	crawlerName += 1;
	crawler = exports.Crawler.getByName(`details ${crawlerName}`);
	// Readings aren't due, so that only errands send requests.
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("the completeness score", () => {
	const complete: DetailState = {
		detail: "type",
		known: true,
		fillable: true,
		corrected: false,
		confirmedDay: today,
		triedDay: today,
		failures: 0,
	};
	const listing = (
		changes: Partial<Record<Detail, Partial<DetailState>>>,
		evidence: Listing["evidence"] = "measured",
	): Listing => ({
		evidence,
		details: allDetails.map((detail) => ({ ...complete, detail, ...changes[detail] })),
	});
	const missing = { known: false, confirmedDay: null, triedDay: null };
	const settings = madeUpDetailSettings;

	it("counts all nine details, each with its own points", () => {
		expect(score(listing({}), settings, today)).toEqual({ completeness: 1, wanted: [] });
		for (const detail of allDetails) {
			const { completeness, wanted } = score(listing({ [detail]: missing }), settings, today);
			expect(completeness).toBeCloseTo(1 - settings[`details_points_${detail}`] / 45);
			expect(wanted).toEqual([detail]);
		}
	});

	it("doesn't count a detail without points", () => {
		const free = { ...settings, details_points_region: 0 };
		expect(score(listing({ region: missing }), free, today)).toEqual({
			completeness: 1,
			wanted: [],
		});
	});

	it("doesn't expect of a second-hand group what its page can't show", () => {
		const all = Object.fromEntries(allDetails.map((detail) => [detail, missing]));
		expect(score(listing(all, "second-hand"), settings, today).wanted).toEqual([
			"address",
			"type",
			"language",
			"region",
			"summary",
			"games",
		]);
		const hidden = { activity: missing, links: missing, founded: missing };
		expect(score(listing(hidden, "second-hand"), settings, today).completeness).toBe(1);
	});

	it("counts a detail as outdated after a while, unless a person set it", () => {
		const old = { confirmedDay: today - settings.details_fresh_days };
		const wantedWith = (state: Partial<DetailState>): Array<Detail> =>
			score(listing({ region: state }), settings, today).wanted;
		expect(wantedWith(old)).toEqual(["region"]);
		expect(wantedWith({ confirmedDay: old.confirmedDay + 1 })).toEqual([]);
		expect(wantedWith({ ...old, corrected: true })).toEqual([]);
		expect(wantedWith({ ...old, fillable: false })).toEqual([]);
	});

	it("judges activity by the latest reading", () => {
		const old = { fillable: false, confirmedDay: today - settings.details_activity_days };
		expect(score(listing({ activity: old }), settings, today)).toEqual({
			completeness: 40 / 45,
			wanted: [],
		});
	});

	it("accepts that there is none when a person said so", () => {
		const none = { known: false, corrected: true };
		expect(score(listing({ founded: none }), settings, today).completeness).toBe(1);
	});

	it("leaves a detail alone after each try, and longer after several", () => {
		const wantedAfter = (failures: number, days: number): boolean =>
			score(
				listing({ region: { ...missing, failures, triedDay: today - days } }),
				settings,
				today,
			).wanted.includes("region");
		expect(wantedAfter(1, settings.details_retry_days - 1)).toBe(false);
		expect(wantedAfter(1, settings.details_retry_days)).toBe(true);
		expect(wantedAfter(2, settings.details_retry_days)).toBe(false);
		expect(wantedAfter(3, settings.details_rest_days - 1)).toBe(false);
		expect(wantedAfter(3, settings.details_rest_days)).toBe(true);
	});
});

describe("a summary", () => {
	const none: Facts = {
		type: null,
		language: null,
		region: null,
		software: null,
		founded: null,
		games: [],
		tags: [],
	};

	it("is made of known facts only", () => {
		expect(
			composeSummary({
				type: "retro",
				language: "pt-BR",
				region: "BR",
				software: "phpBB",
				founded: 2004,
				games: ["Kettle Quest", "Marmor Parade", "Zorblax"],
				tags: [],
			}),
		).toBe(
			"A community for older games and systems, in Brazilian Portuguese. Games there include Kettle Quest, Marmor Parade and Zorblax. Region: Brazil. Founded in 2004. Its forum runs on phpBB.",
		);
		expect(composeSummary({ ...none, language: "de", games: ["Zorblax"] })).toBe(
			"A gaming community, in German. Games there include Zorblax.",
		);
	});

	it.each([
		[["pc", "retro", "shooter"], "A community for shooters on PC. Also about retro games."],
		[["pc", "strategy"], "A community for strategy games on PC."],
		[["all-genres", "all-platforms"], "A community for all kinds of games on all platforms."],
		[
			["all-genres", "horror", "all-platforms", "pc"],
			"A community for all kinds of games on all platforms.",
		],
		[["nintendo", "xbox"], "A community for games on Nintendo and Xbox."],
		[["indie", "modding"], "A community for indie games and modding."],
		[["women", "visual-novel"], "A community for visual novels. Meant for women."],
		[["older-players"], "A gaming community. Meant for older players."],
		[["co-op"], "A community for co-op play."],
		[
			["competitive", "co-op", "pc"],
			"A community for games on PC. Also about co-op play and competitive play.",
		],
		[["emulation", "retro"], "A community for emulation and retro games."],
		[["made-up", "arcade"], "A community for games on arcade machines."],
	])("says what the tags %j mean", (tags, text) => {
		expect(composeSummary({ ...none, tags })).toBe(text);
	});

	it("goes by the tags rather than the type", () => {
		const facts = { ...none, type: "genre", language: "es", region: "CL" };
		expect(composeSummary({ ...facts, tags: ["racing"] })).toBe(
			"A community for racing games, in Spanish. Region: Chile.",
		);
		expect(composeSummary({ ...facts, tags: ["made-up"] })).toBe(
			"A community about one kind of game, in Spanish. Region: Chile.",
		);
	});

	it("names several languages and the whole world in words", () => {
		expect(composeSummary({ ...none, language: "mul", region: "001", tags: ["racing"] })).toBe(
			"A community for racing games, in several languages. Region: International.",
		);
	});

	it("isn't written when the facts say next to nothing", () => {
		const facts = { ...none, language: "de", region: "AT", software: "phpBB", founded: 2004 };
		expect(composeSummary(facts)).toBeUndefined();
		expect(composeSummary({ ...facts, tags: ["made-up"] })).toBeUndefined();
	});

	it("never has more than 300 characters", () => {
		const games = Array.from({ length: 9 }, (_, index) => `${"Kettle ".repeat(12)}${index}`);
		const facts = { ...none, type: "audience", language: "de", region: "AT", founded: 2004 };
		const summary = composeSummary({ ...facts, games }) ?? "";
		expect(summary.length).toBeLessThanOrEqual(300);
		expect(summary).toContain("Games there include Kettle");
		expect(composeSummary({ ...facts, games: ["x".repeat(500)] })).not.toContain("Games");
		const tags = `arcade browser handheld home-computer linux nintendo pc playstation tabletop xbox
			fighting horror idle interactive-fiction mmo racing roguelike role-playing shooter simulation
			strategy visual-novel`.split(/\s+/);
		const crowded =
			composeSummary({ ...facts, games, tags: ["retro", ...tags.slice(0, 16)] }) ?? "";
		expect(crowded.length).toBeLessThanOrEqual(300);
		expect(crowded).toMatch(/^A community for .+\.$/);
		// Then the tags beside it have to do.
		expect(composeSummary({ ...facts, tags })).toBeUndefined();
	});
});

describe("the language of a page", () => {
	const german = "Das ist ein Forum für alle, die mit Freunden spielen und nicht allein.";
	const english = "This is the place for all of you who play with friends and not alone.";

	it.each([
		["de", german, "de"],
		["DE-at", german, "de"],
		["en-GB", english, "en"],
		["ja", "ゲーム の 話 を する ところ です。みんな で 遊ぼう。", "ja"],
		["ko", "게임 이야기를 나누는 곳 입니다. 함께 놀아요.", "ko"],
		["zh-Hans", "我们 一起 讨论 各种 游戏", "zh"],
		["nb", "Jeg og du: hva er det som ble etter? Ikke bare mye av det.", "nb"],
		["ru", "Это не только форум, и мы все на нём как дома, что для нас важно", "ru"],
	])("is %s when the attribute and the text agree", (lang, text, code) => {
		expect(readLanguage(lang, text, 4)).toBe(code);
	});

	it.each([
		["the software's default says something else", "en-gb", german],
		["there is no attribute", "", german],
		["the attribute makes no sense", "x y z", german],
		["there is too little text", "de", "Das Forum"],
		["the language isn't known here", "eo", "Tio estas la forumo por ĉiuj"],
	])("isn't known when %s", (_, lang, text) => {
		expect(readLanguage(lang, text, 4)).toBeUndefined();
	});
});

const data = (url: string): string =>
	`<script type="application/ld+json">{"@graph": [{"@type": "Organization", "url": "${url}",
			"foundingDate": "1999-05-01", "address": {"addressCountry": "UK"}}]}</script>`;
const meta = (code: string): string => `<meta name="geo.region" content="${code}">`;
const link = (url: string): string => `<a href="${url}">Join</a>`;
const forums = (...names: Array<string>): string =>
	names.map((name, id) => `<a href="/viewforum.php?f=${id}">${name}</a>`).join("");

describe("a front page", () => {
	const sorting: Sorting = {
		limits: sortingSettings,
		games: new GameNames(["Kettle Quest", "Marmor Parade"]),
	};
	const read = (text: string, url = address, sorted: Sorting | undefined = sorting) =>
		readDetails({ url: new URL(url), type: "text/html", text }, "Tin", 4, sorted, now);

	it("gives what it states", async () => {
		expect(await read(frontPage)).toEqual({
			...found,
			links: [
				{ url: "https://discord.gg/made-up", kind: "chat" },
				{ url: "https://tin.example/wiki/", kind: "wiki" },
			],
		});
	});

	it("gives nothing when it states nothing", async () => {
		for (const text of ["", "<html><body>", "<html lang><title>Tin</title>", '{"a": 1}']) {
			expect(await read(text)).toEqual({});
		}
	});

	it.each([
		["Tin Lantern. Founded in 1999.", 1999],
		["Our forum was established in 1999", 1999],
		["Tin Lantern | est. 1999", 1999],
		["A friendly retro community since 1999.", 1999],
		["Jeux anciens - Fondé en 1999", 1999],
		["Made by the studio founded in 1994", undefined],
		["Tin Works, founded in 1994", undefined],
		["Copyright 1999-2024", undefined],
		["The best games of 1999", undefined],
		["Founded in 1999. Founded in 2001.", undefined],
		["Founded in 1066", undefined],
		["Founded in 2091", undefined],
	])("gives the founding year for %s", async (text, founded) => {
		const page = await read(`<head><title>Tin</title><meta name="description" content="${text}">`);
		expect(page.founded).toBe(founded);
	});

	it("ignores years in what visitors wrote", async () => {
		expect(await read("<body><p>Founded in 1999</p><a href='/t'>Since 1999</a>")).toEqual({});
	});

	it("trusts structured data only about the site itself", async () => {
		expect(await read(data(address))).toEqual({ founded: 1999, region: "GB" });
		expect(await read(data("https://studio.example/"))).toEqual({});
		expect(await read('<script type="application/ld+json">{"url": </script>')).toEqual({});
	});

	it("leaves out a region that is unknown or contradicted", async () => {
		expect((await read(meta("de-by"))).region).toBe("DE");
		expect((await read(meta("XX"))).region).toBeUndefined();
		expect((await read(meta("Austria"))).region).toBeUndefined();
		expect((await read(meta("DE") + meta("AT"))).region).toBeUndefined();
	});

	it("leaves out links that may belong to others", async () => {
		const chat = "https://discord.com/invite/made-up";
		expect((await read(link(chat) + link("https://discord.gg/made-up"))).links).toEqual([
			{ url: "https://discord.gg/made-up", kind: "chat" },
		]);
		for (const text of [
			link(chat) + link("https://discord.gg/another"),
			`<article>${link(chat)}</article>`,
			link("https://discord.com/channels/1"),
			`<a href="${chat}">Marmor Parade</a>`,
			link("https://other.example/wiki/"),
			link("/wiki/Kettle_Quest"),
			link("javascript:alert(1)"),
		]) {
			expect((await read(text)).links, text).toBeUndefined();
		}
		expect(
			(await read(link("https://wiki.tin.example/"), "https://forum.tin.example/")).links,
		).toEqual([{ url: "https://wiki.tin.example/", kind: "wiki" }]);
	});

	it("invents no games, and takes none from news", async () => {
		expect(await read(forums("Zorblax", "Velvet Anvil", "News"))).toEqual({});
		expect((await read(forums("Zorblax", "Kettle Quest", "News"))).games).toEqual(["Kettle Quest"]);
		expect(await read("<h2>Kettle Quest patched</h2><h2>Marmor Parade</h2><h2>News</h2>")).toEqual(
			{},
		);
		expect(
			await read(forums("Kettle Quest", "News"), address, { ...sorting, limits: undefined }),
		).toEqual({});
	});

	it.each([
		["unclosed tags", "<script><article>".repeat(5000)],
		["a long title", `<head><title>${"founded in ".repeat(20_000)}`],
		["many links", '<a href="https://discord.gg/x">'.repeat(10_000)],
	])("can't take long with %s", async (_, text) => {
		await expect(read(text)).resolves.toBeDefined();
	});
});

describe("filling in details", () => {
	it("opens the front page once and saves what it states, with its source", async () => {
		await addCommunity(1, address);
		await crawl();
		expect(sent).toEqual(["https://tin.example/robots.txt", address]);
		expect(await community()).toMatchObject({
			type: "genre",
			language: "de",
			region: "AT",
			founded_year: 2004,
			founded_source_id: own,
			summary:
				"A community about one kind of game, in German. Games there include Kettle Quest and Marmor Parade. Region: Austria. Founded in 2004.",
		});
		expect(await rows("SELECT url, kind, source_id FROM community_links ORDER BY kind")).toEqual([
			{ url: "https://discord.gg/made-up", kind: "chat", source_id: own },
			{ url: "https://tin.example/wiki/", kind: "wiki", source_id: own },
		]);
		expect(await rows("SELECT detail, source_id FROM detail_sources ORDER BY detail")).toEqual(
			["games", "language", "region", "summary", "type"].map((detail) => ({
				detail,
				source_id: own,
			})),
		);
		const done = await rows("SELECT detail, confirmed_day, failures FROM detail_status");
		expect(done).toHaveLength(7);
		for (const row of done) {
			expect(row).toMatchObject({ confirmed_day: today, failures: 0 });
		}
	});

	it("doesn't come back while everything is up to date, and writes nothing", async () => {
		await addCommunity(1, address, { last_checked_at: now + 90 * 86_400 });
		await crawl();
		sent = [];
		const before = await rows("SELECT * FROM detail_status");
		goToDay(today + 1);
		await crawl();
		expect(sent).toEqual([]);
		expect(await rows("SELECT * FROM detail_status")).toEqual(before);
	});

	it("refreshes what it wrote once that is outdated, and the summary with it", async () => {
		await addCommunity(1, address);
		await saveVisit(db, 1, found, [], 1, today - 700);
		await writeSummaries(db, [1], true, today - 1);
		answers[address] = html(
			frontPage.replace("AT-9", "CH").replace(">Marmor Parade<", ">Zorblax<"),
		);
		await crawl();
		expect(await community()).toMatchObject({ region: "CH", language: "de" });
		expect(await rows("SELECT game_id FROM community_games")).toEqual([{ game_id: 1 }]);
		const { summary } = (await community()) ?? {};
		expect(summary).toContain("in German. Games there include Kettle Quest. Region");
		expect(summary).toContain("Region: Switzerland.");
	});

	it("keeps an outdated value that the page no longer states", async () => {
		await addCommunity(1, address);
		await saveVisit(db, 1, found, [], 1, today - 700);
		answers[address] = html("<html><body>");
		await crawl();
		expect(await community()).toMatchObject({ region: "AT", founded_year: 2004 });
		expect(await status("region")).toMatchObject({ confirmed_day: today - 700, failures: 1 });
	});

	it("goes to the least complete listings first", async () => {
		await addCommunity(1, address, { type: "retro", language: "de", region: "AT" });
		await addCommunity(2, "https://copper.example/");
		await addCommunity(3, "https://pewter.example/", { type: "retro" });
		const planned = await fillDetails.plan(db, today, 5);
		expect(planned.map(({ key }) => key)).toEqual(["2", "3", "1"]);
		expect(await fillDetails.plan(db, today, 1)).toEqual([
			{ key: "2", url: "https://copper.example/" },
		]);
	});

	it("leaves a detail alone when it repeatedly can't be found", async () => {
		await addCommunity(1, address);
		answers[address] = html("<html><body>");
		await crawl();
		expect(await status("region")).toEqual({
			confirmed_day: null,
			tried_day: today,
			failures: 1,
			corrected: 0,
		});
		const visits = async (day: number): Promise<number> => {
			sent = [];
			goToDay(day);
			await crawl();
			return sent.filter((url) => url === address).length;
		};
		// So that readings don't count as visits.
		await run("UPDATE communities SET last_checked_at = ?", now + 900 * 86_400);
		expect(await visits(today + 6)).toBe(0);
		expect(await visits(today + 7)).toBe(1);
		expect(await status("region")).toMatchObject({ failures: 2 });
		expect(await visits(today + 14)).toBe(0);
		expect(await visits(today + 83)).toBe(0);
		expect(await visits(today + 84)).toBe(1);
	});

	it("tries again after a site was down, but leaves one that refuses alone for long", async () => {
		await addCommunity(1, address);
		await addCommunity(2, "https://copper.example/");
		answers[address] = () => new Response(null, { status: 500 });
		answers["https://copper.example/robots.txt"] = () => new Response("User-agent: *\nDisallow: /");
		await crawl();
		expect(await status("region", 1)).toMatchObject({ failures: 1 });
		expect(await status("region", 2)).toMatchObject({ failures: 2 });
		expect(sent).not.toContain("https://copper.example/");
	});

	it("takes nothing from another site", async () => {
		await addCommunity(1, address);
		answers[address] = redirect("https://pewter.example/");
		answers["https://pewter.example/"] = html(frontPage);
		await crawl();
		expect(await community()).toMatchObject({ language: null, founded_year: null });
		expect(await status("language")).toMatchObject({ failures: 1 });
	});

	it("leaves out a chat that asked to be removed", async () => {
		await addCommunity(1, address);
		await run("INSERT INTO removals (url_key) VALUES ('discord.gg/made-up')");
		await crawl();
		expect(await rows("SELECT kind FROM community_links")).toEqual([{ kind: "wiki" }]);
	});
});

describe("what isn't visited", () => {
	it.each([
		["a hidden trial forum", "UPDATE communities SET status = 'hidden'"],
		["a parked listing", "UPDATE communities SET status = 'parked'"],
		["one without permission to crawl", "DELETE FROM checks"],
		["one with an open request", "INSERT INTO removals (url_key) VALUES ('tin.example')"],
		[
			"one that was removed",
			"INSERT INTO removals (url_key, status) VALUES ('tin.example', 'approved')",
		],
		[
			"a site that refused the latest check",
			"UPDATE checks SET problem = 'refused', failures = 1, retry_day = 99999",
		],
		["anything without the setting", "DELETE FROM settings WHERE name = 'details_per_day'"],
		["anything while it is zero", "UPDATE settings SET value = 0 WHERE name = 'details_per_day'"],
		["anything without points", "DELETE FROM settings WHERE name = 'details_points_links'"],
		["anything without the source", "DELETE FROM sources WHERE name = 'Gangseer'"],
		[
			"anything while the source is closed",
			"UPDATE sources SET can_display = 0 WHERE name = 'Gangseer'",
		],
	])("is %s", async (_, change) => {
		vi.spyOn(console, "error").mockReturnValue();
		await addCommunity(1, address);
		await run(change);
		await crawl();
		expect(sent).toEqual([]);
		expect(await rows("SELECT * FROM detail_status")).toEqual([]);
	});

	it("is a listing after a rejected request, which is visited", async () => {
		await addCommunity(1, address);
		await run("INSERT INTO removals (url_key, status) VALUES ('tin.example', 'rejected')");
		await crawl();
		expect(sent).toContain(address);
	});

	it("is a second-hand group, which only gets a summary", async () => {
		await run(
			`INSERT INTO communities (id, url, url_key, name, evidence, status, language)
			VALUES (1, ?, 'tin.example', 'Rumor', 'second-hand', 'listed', 'de')`,
			address,
		);
		await run("INSERT INTO checks (community_id) VALUES (1)");
		await run("INSERT INTO community_tags VALUES (1, 'racing')");
		await crawl();
		expect(sent).toEqual([]);
		expect(await community()).toMatchObject({
			summary: "A community for racing games, in German.",
		});
		expect(await rows("SELECT detail FROM detail_status")).toEqual([{ detail: "summary" }]);
	});

	it("saves nothing when the listing is taken down before the page is read", async () => {
		await addCommunity(1, address);
		await crawl(async () => {
			await run("INSERT INTO removals (url_key) VALUES ('tin.example')");
		});
		expect(await community()).toMatchObject({ language: null });
		expect(await rows("SELECT * FROM detail_status")).toEqual([]);
	});
});

describe("what a person set", () => {
	const everything = {
		...found,
		links: [{ url: "https://discord.gg/new", kind: "chat" as const }],
	};

	it("stays when it has no row in detail_status", async () => {
		await addCommunity(1, address, {
			type: "clan",
			language: "fr",
			region: "FR",
			summary: "Written by hand.",
			founded_year: 1998,
		});
		await run("INSERT INTO community_games VALUES (1, 2)");
		await run(
			"INSERT INTO community_links (community_id, url, kind, source_id) VALUES (1, 'https://chat.tin.example/', 'chat', NULL)",
		);
		await saveVisit(db, 1, everything, [], 1, today);
		await writeSummaries(db, [1], true, today);
		expect(await community()).toMatchObject({
			type: "clan",
			language: "fr",
			region: "FR",
			summary: "Written by hand.",
			founded_year: 1998,
			founded_source_id: null,
		});
		expect(await rows("SELECT game_id FROM community_games")).toEqual([{ game_id: 2 }]);
		expect(await rows("SELECT url FROM community_links")).toEqual([
			{ url: "https://chat.tin.example/" },
		]);
		expect(await rows("SELECT * FROM detail_status")).toEqual([]);
		expect(await rows("SELECT * FROM detail_sources")).toEqual([]);
	});

	it("stays when it was corrected while an errand was running", async () => {
		await addCommunity(1, address);
		await crawl(async () => {
			await run("UPDATE communities SET language = 'fr' WHERE id = 1");
			for (const detail of ["language", "region", "games", "links", "founded"] as const) {
				await correct(detail);
			}
		});
		expect(await community()).toMatchObject({
			type: "genre",
			language: "fr",
			region: null,
			founded_year: null,
		});
		expect(await rows("SELECT * FROM community_games")).toEqual([]);
		expect(await rows("SELECT * FROM community_links")).toEqual([]);
		expect(await status("language")).toMatchObject({ corrected: 1, failures: 0 });
	});

	it("stays when it is corrected after the page was judged, right before the write", async () => {
		await addCommunity(1, address);
		await saveVisit(db, 1, found, [], 1, today - 700);
		await writeSummaries(db, [1], true, today - 700);
		const before = await community();
		for (const detail of allDetails) {
			await correct(detail);
		}
		await saveVisit(
			db,
			1,
			{ type: "lan", language: "sv", region: "SE", games: [], links: [], founded: 2020 },
			["type", "region"],
			2,
			today,
		);
		await writeSummaries(db, [1], true, today);
		expect(await community()).toEqual(before);
		expect(await rows("SELECT * FROM community_games")).toHaveLength(2);
		expect(await rows("SELECT * FROM community_links")).toHaveLength(1);
		expect(await rows("SELECT * FROM detail_status WHERE corrected = 0")).toEqual([]);
	});

	it("stays when the review queue changed what an errand had written", async () => {
		await addCommunity(1, address);
		await saveVisit(db, 1, found, [], 1, today - 700);
		await record("language", reviewer);
		await run("UPDATE communities SET language = 'fr' WHERE id = 1");
		await crawl();
		expect(await community()).toMatchObject({ language: "fr", region: "AT" });
	});

	it("stays empty when a person emptied it, or when its source may not be displayed", async () => {
		await addCommunity(1, address, { region: "FR" });
		await record("language", reviewer);
		await record("region", directory);
		await run("UPDATE sources SET can_display = 0 WHERE id = ?", directory);
		await crawl();
		expect(await community()).toMatchObject({ language: null, region: null, type: "genre" });
		await run("UPDATE sources SET can_display = 1 WHERE id = ?", directory);
		expect(await community()).toMatchObject({ region: "FR" });
	});
});

describe("a summary in the database", () => {
	beforeEach(async () => {
		await addCommunity(1, address, { type: "retro", language: "de" });
		await writeSummaries(db, [1], true, today);
	});

	const text = "A community for older games and systems, in German.";

	it("goes when a fact in it is corrected or may no longer be displayed", async () => {
		expect(await community()).toMatchObject({ summary: text });
		await run("UPDATE communities SET language = 'fr'");
		expect(await community()).toMatchObject({ summary: null });
		await writeSummaries(db, [1], true, today);
		await record("type", directory);
		await run("UPDATE sources SET can_display = 0 WHERE id = ?", directory);
		expect(await community()).toMatchObject({ type: null, language: "fr", summary: null });
		await run("INSERT INTO community_games VALUES (1, 1)");
		await writeSummaries(db, [1], true, today);
		await run("DELETE FROM community_games");
		expect(await community()).toMatchObject({ summary: null });
	});

	it("goes when a tag is added or taken away, and follows the tags", async () => {
		await run("INSERT INTO community_tags VALUES (1, 'retro'), (1, 'pc')");
		expect(await community()).toMatchObject({ summary: null });
		await writeSummaries(db, [1], true, today);
		expect(await community()).toMatchObject({
			summary: "A community for games on PC, in German. Also about retro games.",
		});
		await run("DELETE FROM community_tags WHERE tag = 'retro'");
		expect(await community()).toMatchObject({ summary: null });
		await writeSummaries(db, [1], true, today);
		expect(await community()).toMatchObject({ summary: "A community for games on PC, in German." });
	});

	it("loses the tags whose source may no longer be displayed", async () => {
		await run("INSERT INTO community_tags VALUES (1, 'pc')");
		await record("tags", directory);
		await writeSummaries(db, [1], true, today);
		await run("UPDATE sources SET can_display = 0 WHERE id = ?", directory);
		expect(await community()).toMatchObject({ summary: null });
		await writeSummaries(db, [1], true, today);
		expect(await community()).toMatchObject({ summary: text });
	});

	it("stays at a reading, and when someone else wrote it", async () => {
		await run("UPDATE communities SET software = 'phpBB', posts_total = 5");
		expect(await community()).toMatchObject({ summary: text });
		await record("summary", reviewer);
		await run("UPDATE communities SET summary = 'By hand.'");
		await run("UPDATE communities SET language = 'fr'");
		await run("INSERT INTO community_tags VALUES (1, 'pc')");
		await run("DELETE FROM community_tags");
		expect(await community()).toMatchObject({ summary: "By hand." });
	});

	it("isn't written from facts that changed in the meantime", async () => {
		await run("UPDATE communities SET language = 'fr'");
		const prepare = db.prepare.bind(db);
		// The fact changes right after it is read.
		const racing: Pick<D1Database, "prepare" | "batch"> = {
			prepare,
			async batch<T>(statements: Array<D1PreparedStatement>) {
				await run("UPDATE communities SET language = 'es'");
				return db.batch<T>(statements);
			},
		};
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- All that is used.
		await writeSummaries(racing as D1Database, [1], true, today);
		expect(await community()).toMatchObject({ language: "es", summary: null });
	});

	it("isn't written again when it would be the same", async () => {
		const batch = vi.spyOn(db, "batch");
		await writeSummaries(db, [1], false, today + 1);
		expect(batch).not.toHaveBeenCalled();
	});
});

it("fills in a suggested community from its address alone, but only after its approval", async () => {
	await run("INSERT INTO settings VALUES ('submissions_waiting', 3)");
	const response = await exports.default.fetch("https://gangseer.example/submit", {
		method: "POST",
		body: new URLSearchParams({ address }),
		headers: { Origin: "https://gangseer.example" },
	});
	expect(response.status).toBe(200);
	sent = [];
	await crawl();
	goToDay(today + 1);
	await crawl();
	expect(sent).toEqual([]);

	const id = await db.prepare("SELECT id FROM candidates").first<number>("id");
	const details = { summary: null, type: null, language: null, region: null, tags: [] };
	const find = { id: id ?? 0, details: { name: "Tin Lantern", ...details }, visit: true };
	expect(await list(db, [find], "approved")).toBe(true);
	goToDay(today + 2);
	await crawl();
	expect(new Set(sent)).toEqual(new Set(["https://tin.example/robots.txt", address]));
	const listing = (await rows("SELECT * FROM communities"))[0];
	expect(listing).toMatchObject({
		name: "Tin Lantern",
		status: "listed",
		type: "genre",
		language: "de",
		region: "AT",
		founded_year: 2004,
	});
	expect(listing?.["summary"]).toContain("in German");
});

it("finds nothing about a listing that isn't there", async () => {
	expect(await findListings(db, 999)).toEqual([]);
});
