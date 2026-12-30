import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { linkErrands } from "../src/discovery/links.ts";
import { groupName, hasWholeSite, sortLinks } from "../src/discovery/page-links.ts";
import { markUnopened } from "../src/discovery/unopened.ts";
import { madeUpSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const start = Date.UTC(2090, 0, 2, 9);
const today = Math.floor(start / 86_400_000);
const now = Math.floor(start / 1000);
const every = 13;
const source = "Links from communities";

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

const page = (...links: Array<string>): string =>
	`<html><head><title>Boards</title></head><body>${links.join("\n")}</body></html>`;

/** Hands a front page over, as the crawler does after opening it. */
async function look(text: string, id = 1, at = now, address?: string): Promise<void> {
	const url = address ?? (await rows("SELECT url FROM communities WHERE id = ?", id))[0]?.["url"];
	const opened = { page: { url: new URL(String(url)), type: "text/html", text } };
	await linkErrands.read(db, { key: String(id), url: String(url) }, opened, at);
}

const tables = [
	"decisions",
	"looks",
	"prepared_finds",
	"lead_mentions",
	"link_looks",
	"candidates",
	"removals",
	"checks",
	"crawl_days",
	"mentions",
	"community_links",
	"detail_status",
	"communities",
	"sources",
	"settings",
];

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run(
		"INSERT INTO sources (id, name, can_display) VALUES (1, ?, 1), (2, 'Other', 1)",
		source,
	);
	await run("INSERT INTO settings VALUES ('links_per_day', 5), ('links_every_days', ?)", every);
	await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
		(1, 'https://tin.example/', 'tin.example', 'Tin Lantern', 'measured', 'listed'),
		(2, 'https://copper.example/', 'copper.example', 'Copper Kettle', 'measured', 'listed')`);
	await run("INSERT INTO checks (community_id) VALUES (1), (2)");
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const sorted = (html: string, address = "https://tin.example/") =>
	sortLinks({ url: new URL(address), text: html }, { url: new URL(address), name: "Tin Lantern" });

describe("sorting links", () => {
	it("keeps other groups, with their names", async () => {
		const { own, groups } = await sorted(
			page(
				'<a href="https://marmor.example/forum/">Marmor &amp; Sons</a>',
				'<a href="//fog.example/"><img src="x.png" alt="Foggy Compass"></a>',
				'<a href="https://kettle.example/">Click here</a>',
				'<a href="https://plain.example/">https://plain.example/</a>',
			),
		);
		expect(own).toEqual([]);
		expect(groups).toEqual([
			{
				url: "https://marmor.example/forum/",
				name: "Marmor & Sons",
				neverOpened: false,
				isFriend: false,
			},
			{ url: "https://fog.example/", name: "Foggy Compass", neverOpened: false, isFriend: false },
			{ url: "https://kettle.example/", name: undefined, neverOpened: false, isFriend: false },
			{ url: "https://plain.example/", name: undefined, neverOpened: false, isFriend: false },
		]);
	});

	it("leaves out what is no community", async () => {
		const { own, groups } = await sorted(
			page(
				'<a href="/viewforum.php?f=2">Old consoles</a>',
				'<a href="https://files.tin.example/">Files</a>',
				'<a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a>',
				'<a href="https://t.me/share?url=x">Share</a>',
				'<a href="https://checker.example/?uri=https%3A%2F%2Ftin.example%2F">Valid page</a>',
				'<a href="https://shop.marmor.example/">Marmor Shop</a>',
				'<a href="https://fog.example/map.zip">Fog map</a>',
				'<a href="https://fog.example/viewtopic.php?t=4">One topic</a>',
				'<div class="copyright">Style by <a href="https://themes.example/">Theme Maker</a></div>',
				'<a rel="nofollow" href="https://a.example/">A</a>',
				'<a rel="noopener ugc" href="https://b.example/">B</a>',
				'<a rel="sponsored" href="https://c.example/">C</a>',
				'<a href="mailto:someone@d.example">Mail</a> <a href="https://127.0.0.1/">Number</a>',
				'<a href="javascript:alert(1)">Script</a> <a href="https://[bad">Broken</a>',
			),
		);
		expect({ own, groups }).toEqual({ own: [], groups: [] });
	});

	it.each([
		"https://status.fog.example/",
		"https://samelogin.fog.example/start",
		"https://fog.example/register",
		"https://fog.example/privacy-policy.html",
		"https://fog.example/login/",
		"https://social.example/@TidalAnvil",
		"https://social.example/users/TidalAnvil",
		"https://track.example/visit.php?id=4&to=https%3A%2F%2Ffog.example%2F",
		"https://fog.example/?fogaff_id=1&aff_id=12",
		"https://url.fog.example/DarBd",
	])("leaves out an account, a person, a service and a paid visit: %s", async (address) => {
		expect(await sorted(page(`<a href="${address}">Fog</a>`))).toMatchObject({
			groups: [],
			leftOut: [address],
		});
	});

	it.each([
		"https://url.fog.example/",
		"https://loginsane.example/",
		"https://fog.example/?staff=1",
		"https://fog.example/contact/lens-club/",
		"https://members.fog.example/",
	])("keeps an address that only looks like one of those: %s", async (address) => {
		expect((await sorted(page(`<a href="${address}">Fog</a>`))).groups).toHaveLength(1);
	});

	it.each([
		["<h2>Sponsoren</h2>", false],
		["<h3>Our <b>sponsors</b></h3>", false],
		["<h2>スポンサー</h2>", false],
		["<h2>Our Affiliates</h2>", true],
		["<h2>Partners and sponsors</h2>", true],
		["<h2>We found a new sponsor for the summer party</h2>", true],
		["<h2>Sponsors</h2><h2>Friends</h2>", true],
		["<h2>Sponsors</h2></div><footer>", true],
		['<div class="topSponsors">', false],
	])("goes by the heading above a link: %s", async (before, isGroup) => {
		const { groups } = await sorted(
			page(`<div>${before}<p><a href="https://fog.example/">Foggy Compass</a></p></div>`),
		);
		expect(groups).toHaveLength(isGroup ? 1 : 0);
	});

	it.each([
		["<h2>Our Partners</h2>", true],
		["<h3>Freunde &amp; Partner</h3>", true],
		["<h2>Amigos</h2>", true],
		['<div class="partner-logos">', true],
		['<ul id="friendsOfOurs">', true],
		// Nothing says which of the two it is.
		["<h2>Sponsors and partners</h2>", false],
		// The words have to stand alone.
		["<h2>Amiga links</h2>", false],
		["<h2>A friendly reminder</h2>", false],
		['<div class="user-friendly">', false],
		["<h2>We met our friends at the summer party</h2>", false],
		["<h2>Partners</h2><h2>News</h2>", false],
		["<h2>Partners</h2></div><footer>", false],
		["", false],
	])("knows a part for partners or friends: %s", async (before, isFriend) => {
		const { groups } = await sorted(
			page(
				`<div>${before}<a href="https://fog.example/">Foggy Compass</a>
				<a href="https://discord.gg/marmor">Marmor Parade</a></div>`,
			),
		);
		expect(groups).toMatchObject([
			{ name: "Foggy Compass", isFriend },
			{ name: "Marmor Parade", isFriend },
		]);
	});

	it("takes a group for a friend when one of several links says so", async () => {
		const { groups } = await sorted(
			page(
				'<a href="https://fog.example/forum/">Foggy Compass</a>',
				"<h2>Partners</h2>",
				'<a href="https://fog.example/">Foggy Compass</a>',
				"<h2>News</h2>",
				'<a href="https://fog.example/a/">Fog</a>',
			),
		);
		expect(groups).toMatchObject([{ url: "https://fog.example/", isFriend: true }]);
	});

	it("still knows its own chat below its sponsors", async () => {
		const { own } = await sorted(
			page("<h2>Sponsors</h2>", '<a href="https://discord.gg/lantern">Our Discord</a>'),
		);
		expect(own).toEqual([{ url: "https://discord.gg/lantern", kind: "chat" }]);
	});

	it.each([
		['title="Foggy Compass">Foggy Compass', "Foggy Compass"],
		['title="Fog on Air">Air', "Fog on Air"],
		['aria-label="Foggy Compass"><img alt="FOGGY COMPASS">', "Foggy Compass"],
		['title="fog.example"><img alt="Foggy Compass">', "Foggy Compass"],
		['title="Fog.example">Fog.example', "Fog.example"],
		['title="Fog"><img alt="Compass Club">', "Fog Compass Club"],
	])("says a name once: %s", async (link, name) => {
		const { groups } = await sorted(page(`<a href="https://fog.example/" ${link}</a>`));
		expect(groups).toMatchObject([{ name }]);
	});

	it("takes one address of each site, the shortest", async () => {
		const { groups } = await sorted(
			page(
				'<a href="https://fog.example/news/today">News of Fog</a>',
				'<a href="https://www.fog.example/#top">Foggy Compass</a>',
				'<a href="https://fog.example/about">About Fog</a>',
			),
		);
		expect(groups).toEqual([
			{
				url: "https://www.fog.example/",
				name: "Foggy Compass",
				neverOpened: false,
				isFriend: false,
			},
		]);
	});

	it.each([
		["", true],
		["Join our Discord!", true],
		["Unser Discord-Server", true],
		["公式Discord", true],
		["The Tin Lantern Discord", true],
		["Join Our Discord Come hang out with us and stay up to date! Join Server", true],
		["Chat about lamps on our official Discord server", true],
		["JOIN OUR DISCORD AND HANG OUT", true],
		["Join our Discord, hosted by Marmor Parade", false],
		["join our discord with marmor parade", false],
		["Our friends have a Discord", false],
		["Join our partner Discord", false],
		["Come hang out and stay up to date", false],
		["Our lamp club has a Discord", false],
		["Pixel Tin Lantern Fans", false],
		["Marmor Parade", false],
	])("knows its own chat by the text of the link: %s", async (text, isOwn) => {
		const { own, groups } = await sorted(
			page(`<a href="https://discord.com/invite/AbC12">${text}</a>`),
		);
		const url = "https://discord.gg/AbC12";
		expect(own).toEqual(isOwn ? [{ url, kind: "chat" }] : []);
		expect(groups).toEqual(isOwn ? [] : [{ url, name: text, neverOpened: true, isFriend: false }]);
	});

	it.each([
		["Tin Lantern Forums", "Official Tin Lantern Discord Server", true],
		["The Tin Lantern Community", "Tin Lantern Discord", true],
		["Tin Lantern Forums", "Tin Lantern Tin Lantern Discord", true],
		["TinOldLantern", "Discord TOL Discord", true],
		["Tin Old Lantern", "Join the TOL Discord", true],
		["Tin Lantern Forums", "Lantern Discord", false],
		["Tin Lantern Forums", "Tin Lantern Fans Discord", false],
		["Tin Lantern", "TL Discord", false],
		// Nothing but everyday words is left without them.
		["The Forum", "Marmor Discord", false],
	])("knows its own chat by a short name of %s: %s", async (name, text, isOwn) => {
		const link = page(`<a href="https://discord.gg/AbC12">${text}</a>`);
		const look = (address: string) =>
			sortLinks({ url: new URL(address), text: link }, { url: new URL(address), name });
		expect((await look("https://tin.example/")).own).toHaveLength(isOwn ? 1 : 0);
		// Members post on a site that many share, so the full name is needed there.
		expect((await look("https://lemmy.example/c/tin")).own).toEqual([]);
	});

	it.each([
		["https://www.reddit.com/r/TinLanternSub", "Tin Lantern Forums", true],
		["https://www.reddit.com/r/thetinlantern", "The Tin Lantern", true],
		["https://steamcommunity.com/groups/tin-lantern", "TinLantern", true],
		["https://www.reddit.com/r/TinLantern2", "Tin Lantern", false],
		["https://www.reddit.com/r/TinLanternFans", "Tin Lantern", false],
		["https://www.reddit.com/r/lantern", "Tin Lantern", false],
		// Too short to mean anything.
		["https://www.reddit.com/r/tin", "Tin", false],
	])("knows its own group by its address: %s for %s", async (url, name, isOwn) => {
		const link = page(`<a href="${url}">Follow what we are up to</a>`);
		const look = (address: string) =>
			sortLinks({ url: new URL(address), text: link }, { url: new URL(address), name });
		const { own, groups } = await look("https://tin.example/");
		expect(own).toEqual(isOwn ? [{ url, kind: "other" }] : []);
		expect(groups).toHaveLength(isOwn ? 0 : 1);
		// There, a member can have posted it.
		expect((await look("https://lemmy.example/c/tin")).own).toEqual([]);
	});

	it("knows a sub on Reddit by the text of the link", async () => {
		const link = page('<a href="https://www.reddit.com/r/lamps">Join our Reddit Sub</a>');
		expect((await sorted(link)).own).toMatchObject([{ url: "https://www.reddit.com/r/lamps" }]);
	});

	it("doesn't take an invitation to our chat for its own when there are two", async () => {
		const links = ["one", "two"].map(
			(code) => `<a href="https://discord.gg/${code}">Join our Discord and hang out</a>`,
		);
		expect(await sorted(page(...links))).toMatchObject({ own: [], groups: [] });
		// On a site that many share, a member can have written it.
		const [first = ""] = links;
		expect((await sorted(page(first), "https://lemmy.example/c/lantern")).own).toEqual([]);
	});

	it("doesn't guess which of several chats is its own", async () => {
		const other = '<a href="https://discord.gg/other">Marmor Parade</a>';
		const first = '<a href="https://discord.gg/one"><i></i></a>';
		const second = '<a href="https://discord.gg/two">Discord</a>';
		const named = '<a href="https://discord.gg/two">Tin Lantern</a>';
		expect((await sorted(page(first, second, other))).own).toEqual([]);
		expect((await sorted(page(first, other))).own).toMatchObject([
			{ url: "https://discord.gg/one" },
		]);
		const { own, groups } = await sorted(page(first, named, other));
		expect(own).toMatchObject([{ url: "https://discord.gg/two" }]);
		expect(groups).toMatchObject([{ url: "https://discord.gg/other" }]);
	});

	it("takes only what names the community from a page on a site that many share", async () => {
		const { own, groups } = await sorted(
			page(
				'<a href="https://discord.gg/server">Discord</a>',
				'<a href="https://t.me/lantern">The Tin Lantern Telegram</a>',
				'<a href="https://news.example/">What a member posted</a>',
			),
			"https://lemmy.example/c/lantern",
		);
		expect(own).toEqual([{ url: "https://t.me/lantern", kind: "chat" }]);
		expect(groups).toEqual([]);
	});

	it.each([
		["https://tin.example/", "https://wiki.tin.example/Start", true],
		["https://forum.tin.example/", "https://wiki.tin.example/", true],
		["https://forum.tin.example/", "https://tin.example/wiki/", true],
		["https://tin.example/forum/index.php", "https://tin.example/wiki/Main", true],
		["https://host.example/lantern/", "https://host.example/lantern/wiki/", true],
		// These could be anyone's.
		["https://host.example/lantern/", "https://host.example/wiki/", false],
		["https://lantern.host.example/", "https://wiki.host.example/", false],
		["https://tin.example/", "https://tin.example/wikipedia-night", false],
	])("knows the wiki on its own domain: %s and %s", async (address, wiki, isOwn) => {
		const { own } = await sorted(page(`<a href="${wiki}">Wiki</a>`), address);
		expect(own).toEqual(isOwn ? [{ url: wiki, kind: "wiki" }] : []);
	});

	it("takes someone else's wiki as another group", async () => {
		const { own, groups } = await sorted(page('<a href="https://wiki.fog.example/">Our wiki</a>'));
		expect(own).toEqual([]);
		expect(groups).toMatchObject([{ url: "https://wiki.fog.example/" }]);
	});

	it("copes with hostile pages", async () => {
		const many = Array.from(
			{ length: 5000 },
			(_, index) => `<a href="https://s${index}.example/">${"x".repeat(500)}`,
		);
		const { groups } = await sorted(many.join(""));
		expect(groups).toHaveLength(100);
		expect(groups[0]?.name?.length).toBeLessThanOrEqual(200);
		expect((await sorted('<a href="https://x.example/?%E0%A4%A">Odd</a>')).groups).toHaveLength(1);
	});

	it("knows which addresses share a site", () => {
		expect(hasWholeSite(new URL("https://tin.example/forum/"))).toBe(true);
		expect(hasWholeSite(new URL("https://tin.example/lantern/"))).toBe(false);
	});

	it("knows a shorter name for a group that is named after one of its places", () => {
		expect(groupName("Tin Lantern Forums")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern - Forum")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern | Message Boards")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern 4 BBS")).toBe("Tin Lantern 4");
		expect(groupName("Rote Blechlaterne Foren")).toBe("Rote Blechlaterne");
		expect(groupName("Жестяной фонарь Форум")).toBe("Жестяной фонарь");
		expect(groupName("ブリキの灯籠フォーラム")).toBe("ブリキの灯籠");
		expect(groupName("Tin Lantern (Forum)")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern: Discord")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern (Facebook Group)")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern Official Discord-Server")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern on Reddit")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern Steam Group")).toBe("Tin Lantern");
		expect(groupName("Tin Lantern Forum Discord")).toBe("Tin Lantern");
		expect(groupName("ブリキの灯籠 Discord")).toBe("ブリキの灯籠");
		// Nothing to leave out, or nothing left that says whose it is.
		for (const name of [
			"Tin Lantern",
			"Forum Tin Lantern",
			"Tinforums",
			"The Forums",
			"2001 Forum",
			"Join our Reddit Sub",
			// One word alone may be a town, or a company with a forum.
			"Lantern Forums",
			"Lantern: Discord",
			"Lantern & Discord",
			// These words are part of the name.
			"Tin Lantern Group",
			"Tin Lantern Gaming",
			"Discord Lantern Day",
			"Tin Lantern Full Steam",
		]) {
			expect(groupName(name)).toBeUndefined();
		}
	});
});

const planned = async (day = today, limit = 9): Promise<Array<string>> =>
	(await linkErrands.plan(db, day, limit)).map(({ key }) => key);

describe("the plan", () => {
	it("goes to the front pages of approved communities", async () => {
		expect(await linkErrands.plan(db, today, 9)).toEqual([
			{ key: "1", url: "https://tin.example/" },
			{ key: "2", url: "https://copper.example/" },
		]);
		expect(await planned(today, 1)).toEqual(["1"]);
	});

	it.each([
		"UPDATE communities SET status = 'hidden' WHERE id = 1",
		"UPDATE communities SET status = 'parked' WHERE id = 1",
		"UPDATE communities SET status = 'removed' WHERE id = 1",
		"UPDATE communities SET evidence = 'second-hand' WHERE id = 1",
		"INSERT INTO removals (url_key) VALUES ('tin.example')",
		"INSERT INTO removals (url_key, status) VALUES ('tin.example', 'approved')",
		// Nobody let the crawler visit it.
		"DELETE FROM checks WHERE community_id = 1",
		// It refused the crawler, which stays away for a while.
		`UPDATE checks SET failures = 1, problem = 'login', retry_day = ${today + 1} WHERE community_id = 1`,
	])("leaves out any other, also when that changes on the way: %s", async (sql) => {
		await run(sql);
		expect(await planned()).toEqual(["2"]);
		if (!sql.includes("checks")) {
			await look(page('<a href="https://fog.example/">Fog</a>'));
			expect(await rows("SELECT * FROM candidates")).toEqual([]);
			expect(await rows("SELECT * FROM link_looks")).toEqual([]);
		}
	});

	it("comes back after the days in the setting, longest ago first", async () => {
		await look(page(), 1);
		expect(await planned()).toEqual(["2"]);
		await look(page(), 2, now + 86_400);
		expect(await planned(today + every - 1)).toEqual([]);
		expect(await planned(today + every)).toEqual(["1"]);
		expect(await planned(today + every + 1)).toEqual(["1", "2"]);
	});

	it.each([
		"DELETE FROM settings WHERE name = 'links_every_days'",
		"UPDATE settings SET value = 0 WHERE name = 'links_every_days'",
		"UPDATE settings SET value = 1.5 WHERE name = 'links_every_days'",
		"DELETE FROM sources WHERE id = 1",
	])("is empty until everything is set up: %s", async (sql) => {
		vi.spyOn(console, "error").mockReturnValue();
		await run(sql);
		expect(await planned()).toEqual([]);
	});
});

const leads = () =>
	rows(`SELECT url, name, source_id, found_from, found_at, decision, unopened
		FROM candidates ORDER BY id`);
const leadMentions = () =>
	rows(`SELECT url_key, mentioned_by, last_seen_day FROM lead_mentions
		JOIN candidates ON id = candidate_id ORDER BY url_key, mentioned_by`);

describe("a look at the links", () => {
	it("saves new leads with who mentioned them and when", async () => {
		await look(
			page(
				'<a href="https://fog.example/">Foggy Compass</a>',
				'<a href="https://discord.gg/marmor">Marmor Parade</a>',
			),
		);
		const lead = { source_id: 1, found_from: 1, found_at: now, decision: "pending" };
		expect(await leads()).toEqual([
			{ ...lead, url: "https://fog.example/", name: "Foggy Compass", unopened: null },
			{ ...lead, url: "https://discord.gg/marmor", name: "Marmor Parade", unopened: "platform" },
		]);
		expect(await leadMentions()).toEqual([
			{ url_key: "discord.gg/marmor", mentioned_by: 1, last_seen_day: today },
			{ url_key: "fog.example", mentioned_by: 1, last_seen_day: today },
		]);
	});

	it("remembers every community that links to a lead, and the latest day", async () => {
		const text = page('<a href="https://fog.example/">Foggy Compass</a>');
		await look(text, 1);
		await look(text, 2);
		await look(text, 1, now + 3 * 86_400);
		// An old answer never sets the day back.
		await look(text, 1, now + 86_400);
		expect(await leads()).toHaveLength(1);
		expect(await leadMentions()).toEqual([
			{ url_key: "fog.example", mentioned_by: 1, last_seen_day: today + 3 },
			{ url_key: "fog.example", mentioned_by: 2, last_seen_day: today },
		]);
	});

	it("takes back what it no longer counts as a group, and corrects names", async () => {
		const before = page(
			'<a href="https://fog.example/">Fog Fog</a>',
			'<a href="https://drinks.example/">Drinks</a>',
			'<a href="https://chairs.example/">Chairs</a>',
			'<a href="https://kept.example/">Kept</a>',
		);
		await look(before, 1);
		await look(page('<a href="https://chairs.example/">Chairs</a>'), 2);
		const idOf = "(SELECT id FROM candidates WHERE url_key = ?)";
		await run(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages)
			VALUES (${idOf}, 5, 'unsure', 'undated', 1)`,
			"drinks.example",
		);
		await run(
			`INSERT INTO prepared_finds (candidate_id, advice, reason) VALUES (${idOf}, 'approved', 'x')`,
			"kept.example",
		);
		const after = page(
			'<a href="https://fog.example/">Foggy Compass</a>',
			"<h2>Sponsors</h2>",
			'<a href="https://drinks.example/">Drinks</a>',
			'<a href="https://chairs.example/">Chairs</a>',
			'<a href="https://kept.example/">Kept</a>',
		);
		await look(after, 1);
		// Another community links to one of the others, and a person worked on the last one.
		expect(await leads()).toMatchObject([
			{ url: "https://fog.example/", name: "Foggy Compass" },
			{ url: "https://chairs.example/" },
			{ url: "https://kept.example/" },
		]);
		expect(await rows("SELECT * FROM looks")).toEqual([]);
		// A page that just stopped linking to them says nothing about what they are.
		await look(page('<a href="/rules">Rules</a>'), 1);
		expect(await leads()).toHaveLength(3);
	});

	it("names a lead after its group, also when it corrects the name", async () => {
		await look(page('<a href="https://fog.example/">Foggy Compass Forums</a>'));
		expect(await leads()).toMatchObject([{ name: "Foggy Compass" }]);
		await run("UPDATE candidates SET name = 'Fog'");
		await look(page('<a href="https://fog.example/">Foggy Compass - Forum</a>'));
		expect(await leads()).toMatchObject([{ name: "Foggy Compass" }]);
	});

	it("writes nothing when nothing changed", async () => {
		const text = page(
			'<a href="https://fog.example/">Fog</a>',
			'<a href="https://discord.gg/marmor">Marmor Parade</a>',
			'<a href="https://t.me/tin">Telegram</a>',
			'<a href="/wiki/">Wiki</a>',
			'<a href="https://copper.example/">Copper Kettle</a>',
		);
		await look(text);
		await run("CREATE TABLE writes (name TEXT)");
		const watched = ["lead_mentions", "link_looks", "candidates", "mentions", "community_links"];
		const triggers = watched.flatMap((table) =>
			["INSERT", "UPDATE", "DELETE"].map((change) =>
				db.prepare(`CREATE TRIGGER watch_${table}_${change} AFTER ${change} ON ${table}
					BEGIN INSERT INTO writes VALUES ('${change} ${table}'); END`),
			),
		);
		await db.batch(triggers);
		await look(text);
		const written = await rows("SELECT * FROM writes");
		await db.batch([
			...watched.flatMap((table) =>
				["INSERT", "UPDATE", "DELETE"].map((change) =>
					db.prepare(`DROP TRIGGER watch_${table}_${change}`),
				),
			),
			db.prepare("DROP TABLE writes"),
		]);
		expect(written).toEqual([]);
	});

	it("doesn't bring back what was turned down, and keeps a listing's mention fresh", async () => {
		await run(`INSERT INTO candidates (id, url, url_key, source_id, decision, decided_at)
			VALUES (9, 'https://no.example/', 'no.example', 2, 'rejected', 5)`);
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(3, 'https://discord.gg/marmor', 'discord.gg/marmor', 'Marmor Parade', 'second-hand', 'listed')`);
		await run("INSERT INTO mentions VALUES (3, 1, 'name', ?, 2)", today - 100);
		await look(
			page(
				'<a href="https://no.example/">No</a>',
				'<a href="https://discord.gg/marmor">Marmor Parade</a>',
				'<a href="https://copper.example/">Copper Kettle</a>',
			),
		);
		expect(await leads()).toHaveLength(1);
		expect(await leadMentions()).toEqual([]);
		expect(await rows("SELECT * FROM mentions ORDER BY community_id")).toEqual([
			{ community_id: 2, mentioned_by: 1, how: "link", last_seen_day: today, source_id: null },
			{ community_id: 3, mentioned_by: 1, how: "link", last_seen_day: today, source_id: null },
		]);
	});

	it("takes a lone invitation to a listed group as a mention, not as its own chat", async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(3, 'https://discord.gg/marmor', 'discord.gg/marmor', 'Marmor Parade', 'second-hand', 'listed')`);
		await look(page('<a href="https://discord.gg/marmor">Discord</a>'));
		expect(await rows("SELECT * FROM community_links")).toEqual([]);
		expect(await rows("SELECT community_id FROM mentions")).toEqual([{ community_id: 3 }]);
	});

	it.each(["pending", "approved"])(
		"saves nothing about a community with a removal that is %s",
		async (status) => {
			await run(
				`INSERT INTO removals (url_key, status) VALUES ('fog.example', ?1),
					('host.example/fog', ?1), ('copper.example', ?1), ('discord.gg/gone', ?1)`,
				status,
			);
			await look(
				page(
					'<a href="https://fog.example/about">Fog</a>',
					'<a href="https://host.example/fog/rules">Fog rules</a>',
					'<a href="https://copper.example/">Copper Kettle</a>',
					'<a href="https://discord.gg/gone">Discord</a>',
				),
			);
			expect(await leads()).toEqual([]);
			expect(await rows("SELECT * FROM mentions")).toEqual([]);
			expect(await rows("SELECT * FROM community_links")).toEqual([]);
			// Another group on a shared host has nothing to do with it.
			await look(page('<a href="https://host.example/other/">Other</a>'));
			expect(await leads()).toMatchObject([{ url: "https://host.example/other/" }]);
		},
	);

	it("saves nothing from another site or after a problem, but waits all the same", async () => {
		await look(page('<a href="https://fog.example/">Fog</a>'), 1, now, "https://moved.example/");
		const errand = { key: "2", url: "https://copper.example/" };
		await linkErrands.read(db, errand, { problem: "login" }, now);
		expect(await leads()).toEqual([]);
		expect(await planned()).toEqual([]);
	});
});

const links = () => rows("SELECT * FROM community_links ORDER BY url");

describe("a community's own places", () => {
	const text = page(
		'<a href="https://discord.gg/tin">Join us on Discord</a>',
		'<a href="https://tin.example/wiki/">Wiki</a>',
		'<a href="https://www.reddit.com/r/tin/">Reddit</a>',
	);

	it("are attached to its listing and are no leads", async () => {
		await look(text);
		const link = { community_id: 1, source_id: 1 };
		expect(await links()).toEqual([
			{ ...link, url: "https://discord.gg/tin", url_key: "discord.gg/tin", kind: "chat" },
			{ ...link, url: "https://tin.example/wiki/", url_key: "tin.example/wiki", kind: "wiki" },
			{ ...link, url: "https://www.reddit.com/r/tin", url_key: "reddit.com/r/tin", kind: "other" },
		]);
		expect(await leads()).toEqual([]);
	});

	it("go when the page no longer has them, but not those from elsewhere", async () => {
		await run(
			"INSERT INTO community_links (community_id, url, kind, source_id) VALUES (1, 'https://t.me/byhand', 'chat', NULL)",
		);
		await run(
			"INSERT INTO community_links (community_id, url, kind, source_id) VALUES (1, 'https://tin.example/wiki', 'wiki', 2)",
		);
		await look(text);
		await look(page('<a href="https://discord.gg/newer">Discord</a>'));
		expect((await links()).map(({ url }) => url)).toEqual([
			"https://discord.gg/newer",
			"https://t.me/byhand",
			"https://tin.example/wiki",
		]);
		// A page without any link may just need scripts.
		await look(page());
		expect(await links()).toHaveLength(3);
		await look(page('<a href="/rules">Rules</a>'));
		expect((await links()).map(({ url }) => url)).toEqual([
			"https://t.me/byhand",
			"https://tin.example/wiki",
		]);
	});

	it("go when filling in details saved the same chat", async () => {
		await run("INSERT INTO sources (id, name, can_display) VALUES (3, 'Gangseer', 1)");
		await run(`INSERT INTO community_links (community_id, url, kind, source_id) VALUES
			(1, 'https://discord.gg/tin', 'chat', 3), (1, 'https://tin.example/wiki/', 'wiki', 3)`);
		await look(text);
		expect(await links()).toHaveLength(3);
		await look(page('<a href="/rules">Rules</a>'));
		expect((await links()).map(({ url }) => url)).toEqual(["https://tin.example/wiki/"]);
	});

	it("include a community on a Lemmy server, when the link names this one", async () => {
		await look(
			page(
				'<a href="https://lemmy.example/c/tin">Tin Lantern on Lemmy</a>',
				'<a href="https://other-lemmy.example/c/fog">Foggy Compass</a>',
				'<a href="https://third-lemmy.example/c/kettle">Lemmy</a>',
			),
		);
		expect((await links()).map(({ url }) => url)).toEqual(["https://lemmy.example/c/tin"]);
		expect((await leads()).map(({ url }) => url)).toEqual([
			"https://other-lemmy.example/c/fog",
			"https://third-lemmy.example/c/kettle",
		]);
	});

	it("count who linked to them before and after as linking to the listing", async () => {
		const other = '<a href="https://discord.gg/tin">The Lantern chat</a>';
		await look(page(other), 2);
		expect(await leads()).toHaveLength(1);
		await look(text, 1);
		const heard = { community_id: 1, mentioned_by: 2, how: "link", source_id: null };
		expect(await rows("SELECT * FROM mentions")).toEqual([{ ...heard, last_seen_day: today }]);
		await look(page(other), 2, now + 3 * 86_400);
		expect(await rows("SELECT * FROM mentions")).toEqual([{ ...heard, last_seen_day: today + 3 }]);
		expect(await leads()).toHaveLength(1);
	});

	it("are never attached to a second listing", async () => {
		await look(text, 1);
		await look(page('<a href="https://discord.gg/tin">Copper Kettle Discord</a>'), 2);
		expect(await rows("SELECT * FROM community_links WHERE community_id = 2")).toEqual([]);
	});

	it("stay away with a community that was taken down", async () => {
		await look(text, 1);
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		await look(page('<a href="https://discord.gg/tin">Discord</a>'), 2);
		await look(page('<a href="https://www.reddit.com/r/tin/">The Lantern</a>'), 2);
		expect(await rows("SELECT * FROM community_links WHERE community_id = 2")).toEqual([]);
		expect(await leads()).toEqual([]);
		expect(await rows("SELECT * FROM mentions")).toEqual([]);
	});

	it("are left as a person corrected them", async () => {
		await run(
			`INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
			VALUES (1, 'links', 5, 5, 1)`,
		);
		await look(text);
		expect(await links()).toEqual([]);
		expect(await leads()).toEqual([]);
	});

	it("are no leads when another community links to them", async () => {
		await look(text, 1);
		await look(page('<a href="https://discord.gg/tin">The Lantern chat</a>'), 2);
		expect(await leads()).toEqual([]);
	});
});

const mark = async (...problems: Array<Parameters<typeof markUnopened>[2]>) => {
	for (const problem of problems) {
		await markUnopened(db, 7, problem);
	}
	return (await rows("SELECT unopened FROM candidates WHERE id = 7"))[0]?.["unopened"];
};

describe("marking a lead that can't be opened", () => {
	beforeEach(async () => {
		await run(`INSERT INTO candidates (id, url, url_key, source_id)
			VALUES (7, 'https://fog.example/', 'fog.example', 2)`);
	});

	it("keeps a refusal, until it is opened after all", async () => {
		for (const problem of ["robots", "login", "bot-check", "refused", "platform"] as const) {
			expect(await mark(problem)).toBe(problem);
		}
		expect(await mark("timeout")).toBe("platform");
		expect(await mark(undefined)).toBeNull();
		expect(await mark("not-found")).toBeNull();
	});

	it("leaves decided finds alone", async () => {
		await run("UPDATE candidates SET decision = 'rejected', decided_at = 5");
		expect(await mark("login")).toBeNull();
	});
});

const crawl = async (name: string): Promise<void> => {
	const crawler = exports.Crawler.getByName(name);
	await crawler.wake();
	for (let turns = 0; turns < 20; turns += 1) {
		const next = await runInDurableObject(crawler, (_, state) => state.storage.getAlarm());
		if (next === null) {
			return;
		}
		vi.setSystemTime(Math.max(next, Date.now()));
		await runDurableObjectAlarm(crawler);
	}
};

describe("with the crawler", () => {
	it("opens the front page once, and only while the setting is there", async () => {
		await saveSettings(madeUpSettings);
		await run("UPDATE communities SET last_checked_at = ?", now - 60);
		await run("UPDATE checks SET every_days = 9");
		await run("DELETE FROM checks WHERE community_id = 2");
		vi.useFakeTimers({ toFake: ["Date"], now: start });
		const sent: Array<string> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
			const { url } = new Request(input);
			sent.push(url);
			return Promise.resolve(
				url === "https://tin.example/"
					? new Response(page('<a href="https://fog.example/">Fog</a>'), {
							headers: { "Content-Type": "text/html" },
						})
					: new Response(null, { status: 404 }),
			);
		});
		await run("DELETE FROM settings WHERE name = 'links_per_day'");
		await crawl("links off");
		expect(sent).toEqual([]);
		await run("INSERT INTO settings VALUES ('links_per_day', 5)");
		await crawl("links on");
		// The lead itself is never opened.
		expect(sent).toEqual(["https://tin.example/robots.txt", "https://tin.example/"]);
		expect(await leads()).toMatchObject([{ url: "https://fog.example/" }]);
	});
});
