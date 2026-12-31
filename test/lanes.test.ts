import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { fillAddress } from "../src/discovery/reader.ts";
import { readers } from "../src/discovery/readers.ts";
import { madeUpSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const home = "https://directory.example";
const longest = madeUpSettings.crawler_dormant_every_days;

// Far ahead of the real clock, so that no timer goes off by itself during a test.
const start = Date.UTC(2090, 0, 2, 9);
const today = Math.floor(start / 86_400_000);

type Value = string | number | null;
type Row = Record<string, Value>;

let answers: Record<string, () => Response>;
let sent: Array<string>;
let crawlerName = 0;
let crawler: ReturnType<typeof exports.Crawler.getByName>;

function run(sql: string, ...values: Array<Value>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function addRow(table: string, row: Row): Promise<void> {
	const names = Object.keys(row);
	await run(
		`INSERT INTO ${table} (${names.join()}) VALUES (${names.map(() => "?").join()})`,
		...Object.values(row),
	);
}

/** A source that may be used, with one lane. */
async function addSource(id: number, setup: Row = {}, rules: Row = {}): Promise<void> {
	await addRow("sources", {
		id,
		name: `Made-up directory ${id}`,
		license: "Made-up License",
		license_url: `${home}/license`,
		credit_text: "",
		terms: "Made-up terms",
		...rules,
	});
	await addRow("discovery_sources", {
		source_id: id,
		enabled: 1,
		terms_read_day: 1,
		can_keep: 1,
		reader: "links",
		address: `${home}/list`,
		requests_per_day: 50,
		pages_per_lane: 10,
		repeat_days: 7,
		...setup,
	});
	await addLane(id * 10, id);
}

function addLane(id: number, source: number, phrase = "", language = ""): Promise<void> {
	return addRow("lanes", { id, source_id: source, phrase, language });
}

function change(set: string): Promise<D1Result> {
	return run(`UPDATE discovery_sources SET ${set}`);
}

function source(id = 1): Promise<Row | null> {
	return db.prepare("SELECT * FROM discovery_sources WHERE source_id = ?").bind(id).first<Row>();
}

function lane(id = 10): Promise<Row | null> {
	return db.prepare("SELECT * FROM lanes WHERE id = ?").bind(id).first<Row>();
}

async function finds(): Promise<Array<Row>> {
	return (await db.prepare("SELECT * FROM candidates ORDER BY id").all<Row>()).results;
}

function page(text: string): () => Response {
	return () => new Response(text, { headers: { "Content-Type": "text/html" } });
}

function redirectTo(location: string): () => Response {
	return () => new Response(null, { status: 302, headers: { Location: location } });
}

/** A list of this many pages, each with a link to one group. */
function addPages(count: number, path = "/list"): void {
	for (let number = 1; number <= count; number += 1) {
		const address = home + path + (number === 1 ? "" : `?page=${number}`);
		const next = number < count ? `<a rel="next" href="?page=${number + 1}">Next</a>` : "";
		answers[address] = page(
			`<a href="https://group-${number}.example/">Group ${number}</a>${next}`,
		);
	}
}

/** Lets the crawler plan a day and work until nothing is left. */
async function crawl(day = today): Promise<void> {
	vi.setSystemTime(Math.max(start + (day - today) * 86_400_000, Date.now()));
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

/** An item of a list in JSON, with how many people were active. */
const counted = (name: string, active?: number | string) => ({
	url: `https://${name}.example/`,
	name,
	counts: { active },
});

/** The pages that were opened, without robots.txt. */
function opened(): Array<string> {
	return sent.filter((url) => !url.endsWith("/robots.txt")).map((url) => url.replace(home, ""));
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"crawl_days",
		"checks",
		"history",
		"candidates",
		"removals",
		"communities",
		"lane_weeks",
		"lanes",
		"discovery_sources",
		"sources",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await saveSettings(madeUpSettings);
	await run("INSERT OR REPLACE INTO settings VALUES ('discovery_lanes_per_day', 33)");
	vi.useFakeTimers({ toFake: ["Date"], now: start });
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const { url } = new Request(input);
		sent.push(url);
		return Promise.resolve(answers[url]?.() ?? new Response(null, { status: 404 }));
	});
	answers = {};
	sent = [];
	crawlerName += 1;
	crawler = exports.Crawler.getByName(`lanes ${crawlerName}`);
});

afterEach(async () => {
	await run("DELETE FROM settings WHERE name = 'discovery_lanes_per_day'");
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("a lane", () => {
	it("saves each lead with its lane and the time", async () => {
		await addSource(1);
		answers[`${home}/list`] = page(`
			<a href="/about">About us</a> <a href="https://www.directory.example/more">More</a>
			<a href="mailto:name@tin.example">Mail</a> <a href="https://192.0.2.1/">Bare number</a>
			<a href="https://tin.example/?a=1&amp;b=2"><img src="x.png"></a>
			<a href="https://tin.example/?b=2&amp;a=1"> Tin &amp;\n <b>Kettle</b>\u202E </a>
			<a href="https://long.example/">${"x".repeat(99)}😀</a>`);
		await crawl();
		const [week, ...others] = (await db.prepare("SELECT * FROM lane_weeks").all()).results;
		expect(others).toEqual([]);
		expect(week).toMatchObject({ lane_id: 10, requests: 2, found: 2 });
		expect(await finds()).toMatchObject([
			{
				url_key: "tin.example?a=1&b=2",
				name: "Tin & Kettle",
				source_id: 1,
				lane_id: 10,
				found_at: Math.floor(Date.now() / 1000),
				decision: "pending",
			},
			{ url_key: "long.example", name: "x".repeat(99) },
		]);
	});

	it("doesn't add what is listed, turned down, parked or removed", async () => {
		await addSource(1);
		await run(
			`INSERT INTO communities (url, url_key, name, evidence)
			VALUES ('https://listed.example/', 'listed.example', 'Listed', 'measured')`,
		);
		await run(
			`INSERT INTO candidates (url, url_key, source_id, decision, decided_at)
			VALUES ('https://no.example/', 'no.example', 1, 'rejected', 1),
				('https://parked.example/', 'parked.example', 1, 'parked', 1)`,
		);
		await run("INSERT INTO removals (url_key) VALUES ('asked.example')");
		answers[`${home}/list`] = page(
			["listed", "no", "parked", "asked", "new"]
				.map((name) => `<a href="https://${name}.example/">${name}</a>`)
				.join(""),
		);
		await crawl();
		expect((await finds()).map((find) => find["url_key"])).toEqual([
			"no.example",
			"parked.example",
			"new.example",
		]);
	});

	it("reads page after page, up to the most for a lane", async () => {
		await addSource(1, { pages_per_lane: 3 });
		addPages(5);
		await crawl();
		expect(opened()).toEqual(["/list", "/list?page=2", "/list?page=3"]);
		expect(await finds()).toHaveLength(3);
		expect(await lane()).toMatchObject({ tried_day: today, next_url: null });
	});

	it("never goes on to a page of another site, or the same page again", async () => {
		await addSource(1);
		await addSource(2, { address: `${home}/same` });
		answers[`${home}/list`] = page('<a rel="next" href="https://other.example/">Next</a>');
		answers[`${home}/same`] = page('<a rel="next" href="/same">Next</a>');
		await crawl();
		expect(opened()).toEqual(["/list", "/same"]);
	});

	it("starts again after the source's number of days", async () => {
		await addSource(1);
		addPages(1);
		await crawl();
		await crawl(today + 6);
		expect(opened()).toHaveLength(1);
		await crawl(today + 7);
		expect(opened()).toHaveLength(2);
	});

	it("puts its phrase and language in the address", async () => {
		await addSource(1, { address: `${home}/find?q={phrase}&in={language}&l=en` });
		await addLane(11, 1, "a&b {language} $& ü", "pt-BR");
		answers[`${home}/find?q=&in=&l=en`] = page("");
		await crawl();
		expect(opened()).toEqual([
			"/find?q=&in=&l=en",
			"/find?q=a%26b%20%7Blanguage%7D%20%24%26%20%C3%BC&in=pt-BR&l=en",
		]);
	});
});

describe("the lanes of a day", () => {
	it("are those tried least recently, and the sources take turns", async () => {
		await addSource(1, { address: `${home}/{phrase}` });
		await addSource(2, { address: "https://other.example/{phrase}" });
		await run("UPDATE lanes SET phrase = 'recent', tried_day = ? WHERE id = 10", today - 8);
		await addLane(11, 1, "old");
		await addLane(12, 1, "never");
		await run("UPDATE lanes SET tried_day = ? WHERE id = 11", today - 30);
		await run("UPDATE settings SET value = 3 WHERE name = 'discovery_lanes_per_day'");
		for (const url of [
			`${home}/recent`,
			`${home}/old`,
			`${home}/never`,
			"https://other.example/",
		]) {
			answers[url] = page("");
		}
		await crawl();
		expect(opened().toSorted()).toEqual(["/never", "/old", "https://other.example/"]);
	});

	it("are none without the setting", async () => {
		await addSource(1);
		await run("DELETE FROM settings WHERE name = 'discovery_lanes_per_day'");
		await crawl();
		expect(sent).toEqual([]);
	});
});

describe("a source is left alone", () => {
	it.each([
		["it is switched off", { enabled: 0 }, {}],
		["its results may not be kept", { can_keep: 0 }, {}],
		["nobody read its terms", { terms_read_day: null }, {}],
		["it has no license", {}, { license: null }],
		["its license is blank", {}, { license: " " }],
		["it has no link to the license", {}, { license_url: null }],
		["its terms aren't written down", {}, { terms: null }],
		["nobody looked if it asks for a credit", {}, { credit_text: null }],
	])("while %s", async (_, setup: Row, rules: Row) => {
		await addSource(1, setup, rules);
		await crawl();
		expect(sent).toEqual([]);
	});

	it("while it has no row of its own", async () => {
		await addSource(1);
		await run("DELETE FROM discovery_sources");
		await crawl();
		expect(sent).toEqual([]);
	});

	it.each([
		["the reader", { reader: "made-up" }],
		["an option", { options: '{"linsk":"a"}' }],
		["the value of an option", { options: '{"links":1}' }],
		["the address", { address: "https://127.0.0.1/" }],
	])("when %s makes no sense, and it says so", async (_, setup: Row) => {
		await addSource(1, setup);
		await crawl();
		expect(sent).toEqual([]);
		expect(await source()).toMatchObject({ problem: "setup", retry_day: today + 1 });
	});

	it("when the site asked to be removed", async () => {
		await addSource(1);
		await run("INSERT INTO removals (url_key) VALUES ('directory.example')");
		await crawl();
		expect(sent).toEqual([]);
		expect(await source()).toMatchObject({ problem: "removed", retry_day: today + longest });
	});

	it("as soon as it is switched off", async () => {
		await addSource(1);
		addPages(3);
		await crawler.wake();
		await runDurableObjectAlarm(crawler);
		await change("enabled = 0");
		await crawl();
		expect(sent).toEqual([`${home}/robots.txt`]);
	});

	it("without saving a page that was being opened when its terms changed", async () => {
		await addSource(1);
		addPages(2);
		vi.mocked(fetch).mockImplementation(async (input) => {
			const { url } = new Request(input);
			sent.push(url);
			if (url === `${home}/list`) {
				await change("can_keep = 0");
			}
			return answers[url]?.() ?? new Response(null, { status: 404 });
		});
		await crawl();
		expect(opened()).toEqual(["/list"]);
		expect(await finds()).toEqual([]);
	});
});

describe("the daily limit of a source", () => {
	it("holds for all its lanes and pages together, and counts every request", async () => {
		await addSource(1, { address: `${home}/{phrase}`, requests_per_day: 5 });
		await addLane(11, 1, "a");
		await addLane(12, 1, "b");
		addPages(3, "/");
		addPages(3, "/a");
		addPages(3, "/b");
		await crawl();
		expect(sent).toEqual([
			`${home}/robots.txt`,
			`${home}/`,
			`${home}/?page=2`,
			`${home}/?page=3`,
			`${home}/a`,
		]);
		expect(await source()).toMatchObject({ requests: 5, request_day: today, failures: 0 });
		const effort = await db.prepare("SELECT sum(requests) AS sum FROM lane_weeks").first("sum");
		expect(effort).toBe(5);
	});

	it("lets the lane go on the next day where it stopped", async () => {
		await addSource(1, { requests_per_day: 3, pages_per_lane: 4 });
		addPages(9);
		await crawl();
		expect(await lane()).toMatchObject({ next_url: `${home}/list?page=3`, pages: 2 });
		await crawl(today + 1);
		await crawl(today + 2);
		expect(opened()).toEqual(["/list", "/list?page=2", "/list?page=3", "/list?page=4"]);
		expect(await finds()).toHaveLength(4);
	});

	it("counts redirects, and goes on from there the next day", async () => {
		await addSource(1, { requests_per_day: 2 });
		answers[`${home}/list`] = redirectTo(`${home}/new-list`);
		addPages(1, "/new-list");
		await crawl();
		expect(opened()).toEqual(["/list"]);
		await crawl(today + 1);
		expect(opened()).toEqual(["/list", "/new-list"]);
	});

	it("holds when the crawler is switched off and on", async () => {
		await addSource(1, { requests_per_day: 2 });
		addPages(9);
		await crawl();
		await saveSettings({ ...madeUpSettings, crawler_enabled: 0 });
		await crawl();
		await saveSettings(madeUpSettings);
		await crawl();
		expect(sent).toHaveLength(2);
	});

	it("holds for lanes on several sites at the same time", async () => {
		await addSource(1, { address: "https://{language}.directory.example/", requests_per_day: 3 });
		await run("UPDATE lanes SET language = 'de'");
		await addLane(11, 1, "", "fr");
		await addLane(12, 1, "", "pt");
		for (const language of ["de", "fr", "pt"]) {
			answers[`https://${language}.directory.example/`] = page("");
		}
		await crawl();
		expect(sent).toHaveLength(3);
	});
});

const linkTo = (name: string): string => `<a href="https://${name}.example/">${name}</a>`;

describe("a full review queue", () => {
	const queueLimit = "INSERT OR REPLACE INTO settings VALUES ('discovery_most_waiting', 3)";

	afterEach(async () => {
		await run("DELETE FROM settings WHERE name = 'discovery_most_waiting'");
	});

	it("stops a lane, which goes on with the same page once there is room", async () => {
		await run(queueLimit);
		await addSource(1);
		answers[`${home}/list`] = page(
			`${["a", "b"].map((name) => linkTo(name)).join("")}<a rel="next" href="?page=2">Next</a>`,
		);
		answers[`${home}/list?page=2`] = page(["c", "d", "e"].map((name) => linkTo(name)).join(""));
		await crawl();
		expect((await finds()).map((find) => find["url_key"])).toEqual([
			"a.example",
			"b.example",
			"c.example",
		]);
		expect(await lane()).toMatchObject({ next_url: `${home}/list?page=2`, pages: 1 });

		await crawl(today + 1);
		expect(opened()).toEqual(["/list", "/list?page=2"]);

		await run("UPDATE candidates SET decision = 'rejected', decided_at = 1");
		await crawl(today + 2);
		expect(opened()).toEqual(["/list", "/list?page=2", "/list?page=2"]);
		expect((await finds()).map((find) => find["url_key"]).slice(3)).toEqual([
			"d.example",
			"e.example",
		]);
		expect(await lane()).toMatchObject({ next_url: null });
	});

	it("keeps the place of a lane when it fills up between two pages", async () => {
		await run(queueLimit);
		await addSource(1);
		addPages(5);
		await crawl();
		expect(opened()).toEqual(["/list", "/list?page=2", "/list?page=3"]);
		expect(await lane()).toMatchObject({ next_url: `${home}/list?page=4`, pages: 3 });
	});
});

it("a lane waits until the readings that are due on its site are done", async () => {
	await addSource(1);
	addPages(1);
	await run(
		`INSERT INTO communities (id, url, url_key, name, evidence, status)
		VALUES (7, '${home}/forum', 'directory.example/forum', 'Forum', 'measured', 'listed')`,
	);
	await run("INSERT INTO checks (community_id) VALUES (7)");
	answers[`${home}/forum`] = page("<p>A forum</p>");
	await crawl();
	expect(opened()).toEqual(["/forum", "/list"]);
});

describe("after a problem", () => {
	it("a source waits longer each time, and then goes on", async () => {
		await addSource(1);
		await addLane(11, 1, "other");
		answers[`${home}/list`] = () => new Response(null, { status: 503 });
		await crawl();
		expect(opened()).toHaveLength(1);
		expect(await source()).toMatchObject({ problem: "busy", failures: 1, retry_day: today + 1 });
		await crawl(today + 1);
		expect(await source()).toMatchObject({ failures: 2, retry_day: today + 3 });
		await crawl(today + 2);
		expect(opened()).toHaveLength(2);
		addPages(1);
		await crawl(today + 3);
		expect(await source()).toMatchObject({ failures: 0, problem: null, retry_day: null });
		expect(await finds()).toHaveLength(1);
	});

	it("a refusal stops the visits for much longer", async () => {
		await addSource(1);
		answers[`${home}/robots.txt`] = () => new Response("User-agent: *\nDisallow: /list");
		await crawl();
		await crawl(today + longest - 1);
		expect(opened()).toEqual([]);
		expect(await source()).toMatchObject({ problem: "robots", retry_day: today + longest });
	});

	it("a page that keeps failing uses up the pages of its lane", async () => {
		await addSource(1, { pages_per_lane: 2, repeat_days: 99 });
		answers[`${home}/list`] = () => new Response(null, { status: 500 });
		for (let days = 0; days < 20; days += 1) {
			await crawl(today + days);
		}
		expect(opened()).toHaveLength(2);
	});

	it("a page that was too busy is read again after each rest, and uses up nothing", async () => {
		await addSource(1, { pages_per_lane: 1, repeat_days: 99 });
		answers[`${home}/list`] = () => new Response(null, { status: 429 });
		await crawl();
		expect(await lane()).toMatchObject({ next_url: `${home}/list`, pages: 0 });
		await crawl(today + 1);
		expect(opened()).toHaveLength(2);
		addPages(1);
		await crawl(today + 3);
		expect(await finds()).toHaveLength(1);
		expect(await lane()).toMatchObject({ next_url: null });
		await crawl(today + 4);
		expect(opened()).toHaveLength(3);
	});

	it("nothing on a site that the address now leads to is opened", async () => {
		await addSource(1);
		answers[`${home}/list`] = redirectTo("https://elsewhere.example/list");
		await crawl();
		expect(sent).toEqual([`${home}/robots.txt`, `${home}/list`]);
		expect(await source()).toMatchObject({ problem: "moved", retry_day: today + longest });
	});

	it("the end of a list isn't a problem of the source", async () => {
		await addSource(1);
		addPages(3);
		delete answers[`${home}/list?page=2`];
		await crawl();
		expect(await source()).toMatchObject({ failures: 0 });
		expect(await lane()).toMatchObject({ next_url: null });
	});

	it("a page that the reader can't make sense of counts as one", async () => {
		vi.spyOn(console, "error").mockReturnValue();
		await addSource(1, { reader: "json" });
		await addSource(2, { address: "https://other.example/", options: '{"links":"a[["}' });
		answers[`${home}/list`] = page("<p>Not a list</p>");
		answers["https://other.example/"] = page("");
		await crawl();
		expect(await source(1)).toMatchObject({ problem: "unreadable" });
		expect(await source(2)).toMatchObject({ problem: "unreadable" });
	});
});

/** An entry of a JSON list that says who to credit. */
const entry = (name: string, legal?: Record<string, string>): object => ({
	url: `https://${name}.example/`,
	name,
	legal,
});

describe("a reader", () => {
	const lead = { url: "https://tin.example/", name: "Tin" };

	afterEach(() => {
		delete readers["made-up"];
	});

	it("can be added for a new kind of source", async () => {
		readers["made-up"] = {
			options: ["start"],
			firstPage: (setup, { phrase }) => `${setup.address}${setup.options["start"]}/${phrase}`,
			read: ({ text }) =>
				Promise.resolve(text === "1" ? { leads: [lead], next: `${home}/2` } : { leads: [] }),
		};
		await addSource(1, { reader: "made-up", address: home, options: '{"start":"/0"}' });
		answers[`${home}/0/`] = page("1");
		answers[`${home}/2`] = page("2");
		await crawl();
		expect(opened()).toEqual(["/0/", "/2"]);
		expect(await finds()).toMatchObject([{ ...lead, lane_id: 10 }]);
	});

	it("of links takes only those in the chosen part, with the chosen form", async () => {
		const options = { links: ".list a", matching: "https://*/forum/$", next: "a.more" };
		await addSource(1, { options: JSON.stringify(options) });
		answers[`${home}/list`] = page(`<a href="https://advert.example/forum/">Advert</a>
			<ul class="list"><a href="https://tin.example/forum/">Tin</a>
			<a href="https://tin.example/shop/">Shop</a></ul>
			<a rel="next" href="/wrong">Next</a><a class="more" href="?a=1&amp;b=2">More</a>`);
		await crawl();
		expect(opened()).toEqual(["/list", "/list?a=1&b=2"]);
		expect((await finds()).map((find) => find["url"])).toEqual(["https://tin.example/forum/"]);
	});

	it("of links takes those with any of several forms", async () => {
		const options = { matching: "*://chat.example/invite/ *://*/forum/$" };
		await addSource(1, { options: JSON.stringify(options) });
		answers[`${home}/list`] = page(`<a href="http://chat.example/invite/tin">Tin</a>
			<a href="https://copper.example/forum/">Copper</a>
			<a href="https://chat.example/about">About</a>
			<a href="https://pewter.example/">Pewter</a>`);
		await crawl();
		expect((await finds()).map((find) => find["name"])).toEqual(["Tin", "Copper"]);
	});

	it("of links names each one after the heading above it", async () => {
		await addSource(1, { options: JSON.stringify({ heading: "h2, h3" }) });
		answers[`${home}/list`] = page(`<a href="https://lead.example/">Lead</a>
			<h2>Tin &amp; Bay:</h2><a href="https://tin.example/">Chat</a>
			<h3>Copper</h3><a href="https://copper.example/">https://copper.example/</a>
			<h3>Pewter Players (chat)</h3><a href="https://pewter.example/">Pewter Players</a>
			<h3><a href="https://zinc.example/">Zinc</a></h3>
			<h3>Brass Band</h3>
			<a href="https://facebook.com/groups/12345/">www.facebook.com/groups/12345</a>
			<h3>Steel Street</h3><a href="https://discord.gg/steel"><img src="chat.png"></a>`);
		await crawl();
		expect((await finds()).map((find) => find["name"])).toEqual([
			"Lead",
			"Tin & Bay: Chat",
			"Copper",
			"Pewter Players (chat)",
			"Zinc",
			"Brass Band",
			"Steel Street",
		]);
	});

	it("of JSON takes only addresses with the chosen form", async () => {
		const options = { url: "chat", matching: "https://chat.example/" };
		await addSource(1, { reader: "json", options: JSON.stringify(options) });
		answers[`${home}/list`] = () =>
			Response.json([
				{ name: "tin", chat: "https://chat.example/tin" },
				{ name: "copper", chat: "https://copper.example/" },
				{ name: "pewter", chat: "" },
			]);
		await crawl();
		expect((await finds()).map((find) => find["name"])).toEqual(["tin"]);
	});

	it("of JSON takes only what is about the phrase of the lane", async () => {
		const options = { url: "domain", name: "domain", about: "title description.short" };
		await addSource(1, { reader: "json", options: JSON.stringify(options) });
		await run("UPDATE lanes SET phrase = 'Lantern games'");
		answers[`${home}/list`] = () =>
			Response.json([
				{ domain: "tin.example", description: { short: "All about lantern GAMES" } },
				{ domain: "copper.example", title: "Lantern games", description: null },
				{ domain: "pewter.example", title: "Lanterns", description: { short: "No games" } },
				{ domain: "zinc.example" },
			]);
		await crawl();
		expect((await finds()).map((find) => find["name"])).toEqual(["tin.example", "copper.example"]);
	});

	it("saves addresses without what follows visitors around", async () => {
		await addSource(1);
		answers[`${home}/list`] = page(
			`<a href="https://tin.example/forum?utm_source=list&amp;board=2&amp;fbclid=x#new">Tin</a>`,
		);
		await crawl();
		expect(await finds()).toMatchObject([{ url: "https://tin.example/forum?board=2#new" }]);
	});

	it("saves one address for each group on a platform", async () => {
		await addSource(1);
		answers[`${home}/list`] = page(
			`<a href="https://www.facebook.com/groups/tin-lantern/?locale=nl_NL">Tin Lantern</a>
			<a href="https://facebook.com/groups/tin-lantern">Tin Lantern again</a>`,
		);
		await crawl();
		expect(await finds()).toMatchObject([
			{ url: "https://www.facebook.com/groups/tin-lantern", name: "Tin Lantern" },
		]);
		expect(await finds()).toHaveLength(1);
	});

	it("of JSON takes the list and the next page from where they are", async () => {
		const options = { items: "answer.items", url: "link.to", name: "title", next: "answer.next" };
		await addSource(1, { reader: "json", options: JSON.stringify(options) });
		const items = [
			{ link: { to: "https://tin.example/" }, title: "Tin <b>\nFans" },
			{ link: { to: "copper.example" } },
			{ link: { to: "/own" }, title: "Own page" },
			{ link: { to: 5 } },
			null,
			"text",
		];
		answers[`${home}/list`] = () => Response.json({ answer: { items, next: "/list?from=2" } });
		answers[`${home}/list?from=2`] = () => Response.json({ answer: { items: [] } });
		await crawl();
		expect(opened()).toEqual(["/list", "/list?from=2"]);
		expect(await finds()).toMatchObject([
			{ url: "https://tin.example/", name: "Tin <b> Fans" },
			{ url: "https://copper.example/", name: null },
		]);
		expect(await source()).toMatchObject({ failures: 0 });
	});

	it("of JSON takes over the notice and special terms of each entry", async () => {
		const options = JSON.stringify({ notice: "legal.credit", terms: "legal.terms" });
		await addSource(1, { reader: "json", options });
		answers[`${home}/list`] = () =>
			Response.json([
				entry("tin", { credit: " Listed by\n the Lamplighters ", terms: "Ask before use" }),
				entry("copper"),
				entry("pewter", { credit: "a".repeat(501) }),
			]);
		await crawl();
		expect(await finds()).toMatchObject([
			{ name: "tin", notice: "Listed by the Lamplighters", terms: "Ask before use" },
			{ name: "copper", notice: null, terms: null },
			{
				name: "pewter",
				notice: null,
				terms: "Its notice is too long to show. Read it at the source.",
			},
		]);
	});

	it("of JSON leaves out what has a number that is too low, or none", async () => {
		const options = JSON.stringify({ number: "counts.active", least: "5" });
		await addSource(1, { reader: "json", options });
		answers[`${home}/list`] = () =>
			Response.json([
				counted("tin", 5),
				counted("copper", 4),
				counted("pewter"),
				counted("zinc", "9"),
			]);
		await crawl();
		expect(await finds()).toMatchObject([{ name: "tin" }]);
		expect(await finds()).toHaveLength(1);
	});

	it("takes groups on the source's own site when many share it", async () => {
		await addSource(1);
		answers[`${home}/list`] = page(
			`<a href="/c/lantern">Lantern</a><a href="/about">About</a><a href="/c/lantern/new">New</a>`,
		);
		await crawl();
		expect(await finds()).toMatchObject([{ url: `${home}/c/lantern`, name: "Lantern" }]);
		expect(await finds()).toHaveLength(1);
	});

	it("of JSON needs no options for a plain list", async () => {
		await addSource(1, { reader: "json" });
		answers[`${home}/list`] = () => Response.json([lead]);
		await crawl();
		expect(await finds()).toMatchObject([lead]);
	});

	it("fills in each place once", () => {
		const setup = { address: "https://a.example/{phrase}/{language}/{phrase}", options: {} };
		expect(fillAddress(setup, { phrase: "{language}", language: "de" })).toBe(
			"https://a.example/%7Blanguage%7D/de/%7Blanguage%7D",
		);
	});

	it.each([
		["https://a.example/{phrase}/", "https://a.example/teapots/purple%20%26%20r%C3%B6d/"],
		[
			"https://a.example/find?q={phrase}",
			"https://a.example/find?q=teapots%2Fpurple%20%26%20r%C3%B6d",
		],
		["https://a.example/find#{phrase}", "https://a.example/find#teapots%2Fpurple%20%26%20r%C3%B6d"],
	])("keeps slashes only in the path of %s", (address, filled) => {
		const lane = { phrase: "teapots/purple & röd", language: "" };
		expect(fillAddress({ address, options: {} }, lane)).toBe(filled);
	});

	it("opens a page several levels down", async () => {
		await addSource(1, { address: `${home}/{phrase}/` });
		await addLane(11, 1, "teapots/purple");
		await run("DELETE FROM lanes WHERE id = 10");
		answers[`${home}/teapots/purple/`] = page('<a href="https://tin.example/">Tin</a>');
		await crawl();
		expect(opened()).toEqual(["/teapots/purple/"]);
		expect(await finds()).toMatchObject([{ url: "https://tin.example/" }]);
	});
});
