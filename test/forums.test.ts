import { describe, expect, it } from "vite-plus/test";
import type { Page } from "../src/crawler/fetch.ts";
import {
	readDiscourseTotals,
	readFrontPage,
	readMastodonWeeks,
	readRecentTopics,
	readTotals,
} from "../src/crawler/forums.ts";
import { readCount } from "../src/crawler/numbers.ts";
import {
	discoursePage,
	ipBoardPage,
	lemmyPage,
	mastodonPage,
	phpbbPage,
	phpbbStatistics,
	smfPage,
	xenforoPage,
	xenforoPortal,
} from "./made-up.ts";

const now = Date.UTC(2027, 4, 4) / 1000;

function page(text: string, url = "https://kettle.example/"): Page {
	return { url: new URL(url), type: "text/html", text };
}

function topic(created: string, last: string, pinned = false): object {
	return {
		created_at: created,
		last_posted_at: last,
		pinned,
		last_poster_username: "TidalAnvil",
	};
}

describe("counts", () => {
	it.each([
		["12345", 12_345],
		["1,234,567", 1_234_567],
		["1.234.567", 1_234_567],
		["1 234 567", 1_234_567],
		["1\u00a0234\u202f567", 1_234_567],
		["1&nbsp;234", 1234],
		["1’234’567", 1_234_567],
		["12,34,567", 1_234_567],
		["١٬٢٣٤٬٥٦٧", 1_234_567],
		["۱۲۳۴", 1234],
		["१२३", 123],
		["0", 0],
	])("read %s", (text, expected) => {
		expect(readCount(text)).toBe(expected);
	});

	it.each([
		"12.3k",
		"1,2 k",
		"3M",
		"1,2 Tsd.",
		"12.34",
		"1,234.5",
		"1.234,567",
		"",
		"many",
		"-5",
		"1 2",
	])("don't guess %j", (text) => {
		expect(readCount(text)).toBeUndefined();
	});
});

describe("phpBB", () => {
	it("shows its totals on the front page", async () => {
		const found = await readFrontPage(page(phpbbPage(phpbbStatistics)), now);
		expect(found).toMatchObject({ software: "phpBB", posts: 54_321, members: 65, online: 7 });
		expect(found.recentUrl?.href).toBe("https://kettle.example/app.php/feed/topics");
		expect(JSON.stringify(found)).not.toMatch(/CopperBadger|MoonlitOtter/);
	});

	it("has missing totals, not zeros, without the statistics block", async () => {
		const found = await readFrontPage(page(phpbbPage("")), now);
		expect(found.software).toBe("phpBB");
		expect(found.posts).toBeUndefined();
		expect(found.members).toBeUndefined();
	});

	it("has missing totals when a style changed their order", async () => {
		const changed = phpbbStatistics.replace("54321", "65").replace("987", "54321");
		const found = await readFrontPage(page(phpbbPage(changed)), now);
		expect(found.posts).toBeUndefined();
	});

	it("uses the latest date on the page that is not in the future", async () => {
		const dates = ["2027-05-01T08:00:00+00:00", "2027-05-02T08:00:00+00:00", "2027-06-01T08:00:00Z"]
			.map((date) => `<time datetime="${date}">x</time>`)
			.join("");
		const found = await readFrontPage(page(phpbbPage(phpbbStatistics, dates)), now);
		expect(found.lastPostAt).toBe(Date.UTC(2027, 4, 2, 8) / 1000);
	});
});

describe("SMF", () => {
	it.each([
		[
			"12,345 Posts in 678 Topics by 90 Members - Latest Member: <strong>VelvetTurnip</strong>",
			12_345,
			90,
		],
		[
			"12.345 Beiträge in 678 Themen von 90 Mitgliedern - Neuestes Mitglied: <strong>X</strong>",
			12_345,
			90,
		],
		["1.090 Üye tarafından 678 konuda 12.345 mesaj - Son üye: <strong>X</strong>", 12_345, 1090],
		["12&nbsp;345 messages dans 678 sujets par 1&nbsp;090 membres", 12_345, 1090],
		["Members: 1,090 Posts: 12,345 Topics: 678", 12_345, 1090],
	])("reads %s", async (line, posts, members) => {
		const found = await readFrontPage(page(smfPage(line)), now);
		expect(found).toMatchObject({ software: "SMF", posts, members });
		expect(found.recentUrl?.href).toBe(
			"https://kettle.example/index.php?action=.xml;type=rss2;sa=news",
		);
		expect(JSON.stringify(found)).not.toContain("VelvetTurnip");
	});

	it("has missing totals in a language it doesn't know", async () => {
		const found = await readFrontPage(page(smfPage("12,345 Foo in 678 Bar by 90 Baz")), now);
		expect(found.software).toBe("SMF");
		expect(found.posts).toBeUndefined();
	});
});

describe("XenForo", () => {
	it("reads totals by their place, in any language", async () => {
		const found = await readFrontPage(
			page(
				xenforoPage(`<dl class="pairs pairs--justified count--threads"><dt>Themen</dt><dd>1.234</dd></dl>
				<dl class="pairs pairs--justified count--messages"><dt>Beiträge</dt><dd>56.789</dd></dl>
				<dl class="pairs pairs--justified count--users"><dt>Mitglieder</dt><dd>321</dd></dl>
				<dl class="pairs"><dt>Neuestes Mitglied</dt><dd><a>SaltedRaven</a></dd></dl>`),
			),
			now,
		);
		expect(found).toMatchObject({
			software: "XenForo",
			posts: 56_789,
			members: 321,
			lastPostAt: Date.UTC(2027, 4, 3, 8) / 1000,
		});
		expect(JSON.stringify(found)).not.toContain("SaltedRaven");
	});
});

describe("the front page of a XenForo site that isn't its forum list", () => {
	it("leads to that list", async () => {
		const front = await readFrontPage(page(xenforoPortal), now);
		expect(front.posts).toBeUndefined();
		expect(front.indexUrl?.href).toBe("https://kettle.example/forums/");
	});

	it("leads nowhere when it doesn't link to one, or is the list itself", async () => {
		expect((await readFrontPage(page(xenforoPage("")), now)).indexUrl).toBeUndefined();
		const list = page(xenforoPortal, "https://kettle.example/forums/");
		expect((await readFrontPage(list, now)).indexUrl).toBeUndefined();
	});
});

describe("IP.Board", () => {
	const newest = "<dt>Newest Member</dt><dd class='memberlink'><a>RustyHeron</a></dd>";

	it("reads totals by their place", async () => {
		const found = await readFrontPage(
			page(
				ipBoardPage(`<dt>Total Posts</dt><dd>45,678</dd><dt>Total Members</dt><dd>1,234</dd>
				${newest}<dt>Record Online Users</dt><dd>99</dd>`),
			),
			now,
		);
		expect(found).toMatchObject({
			software: "IP.Board",
			posts: 45_678,
			members: 1234,
			lastPostAt: Date.UTC(2027, 4, 3, 8) / 1000,
		});
		expect(JSON.stringify(found)).not.toContain("RustyHeron");
	});

	it("has missing totals when their order was changed", async () => {
		const found = await readFrontPage(
			page(ipBoardPage(`<dt>Members</dt><dd>1,234</dd>${newest}<dt>Posts</dt><dd>45,678</dd>`)),
			now,
		);
		expect(found.software).toBe("IP.Board");
		expect(found.posts).toBeUndefined();
		expect(found.members).toBeUndefined();
	});
});

describe("Invision Community", () => {
	it("gives only dates, because its totals are rounded", async () => {
		const found = await readFrontPage(
			page(
				`<body class="ipsApp"><strong>12.3k</strong><time datetime="2027-05-03T08:00:00Z">x</time>`,
			),
			now,
		);
		expect(found.software).toBe("Invision Community");
		expect(found.posts).toBeUndefined();
		expect(found.lastPostAt).toBe(Date.UTC(2027, 4, 3, 8) / 1000);
	});
});

describe("Discourse", () => {
	it("has its totals on another page", async () => {
		const found = await readFrontPage(page(discoursePage, "https://foggy.example/c/news"), now);
		expect(found.totalsUrl?.href).toBe("https://foggy.example/about.json");
		const about = {
			about: {
				stats: {
					posts_count: 4321,
					users_count: 210,
					posts_last_day: 0,
					posts_30_days: 201,
					active_users_30_days: 27,
					participating_users_30_days: 21,
				},
				admins: [{ username: "TidalAnvil" }],
			},
		};
		const totals = await readDiscourseTotals(page(JSON.stringify(about)), now);
		expect(totals).toEqual({
			posts: 4321,
			members: 210,
			lastPostAt: undefined,
			lately: { days: 30, posts: 201, people: 21 },
		});
	});

	it("has missing totals when they are hidden", async () => {
		for (const text of ['{"about":{"can_see_about_stats":false}}', "<p>Oops</p>", "null", "[]"]) {
			const totals = await readDiscourseTotals(page(text), now);
			expect(totals.posts).toBeUndefined();
			expect(totals.members).toBeUndefined();
		}
	});

	it("lists recent topics, with old ones pinned at the top", async () => {
		const latest = {
			topic_list: {
				topics: [
					topic("2020-01-01T00:00:00Z", "2020-01-01T00:00:00Z", true),
					topic("2027-05-02T00:00:00Z", "2027-05-03T06:00:00Z"),
					topic("2027-05-02T12:00:00Z", "2027-05-02T12:00:00Z"),
				],
			},
		};
		const text = JSON.stringify(latest);
		const lastPostAt = Date.UTC(2027, 4, 3, 6) / 1000;
		const since = Date.UTC(2027, 4, 2, 13) / 1000;
		expect(await readRecentTopics(page(text), null, now)).toEqual({ lastPostAt });
		expect(await readRecentTopics(page(text), since, now)).toEqual({ lastPostAt, newTopics: 0 });
		// Both topics are newer than this, so there may have been more.
		expect(await readRecentTopics(page(text), since - 86_400 * 2, now)).toEqual({ lastPostAt });
	});
});

describe("feeds", () => {
	it("give the number of new topics", async () => {
		const atom = `<feed><updated>2027-05-03T23:00:00+00:00</updated>
			<entry><author><name>TidalAnvil</name></author><updated>2027-05-03T10:00:00+00:00</updated>
			<published>2027-05-03T09:00:00+00:00</published></entry>
			<entry><published>2027-05-01T09:00:00+00:00</published></entry></feed>`;
		const since = Date.UTC(2027, 4, 2) / 1000;
		expect(await readRecentTopics(page(atom), since, now)).toEqual({
			lastPostAt: Date.UTC(2027, 4, 3, 10) / 1000,
			newTopics: 1,
		});
	});

	it("can be RSS", async () => {
		const rss = `<rss><channel><pubDate>Mon, 03 May 2027 22:00:00 GMT</pubDate>
			<item><pubDate>Sun, 02 May 2027 10:00:00 +0200</pubDate></item></channel></rss>`;
		expect((await readRecentTopics(page(rss), null, now)).lastPostAt).toBe(
			Date.UTC(2027, 4, 2, 8) / 1000,
		);
	});
});

it("recognizes nothing on other pages", async () => {
	expect(await readFrontPage(page("<html><p>Buy phpBB themes</p></html>"), now)).toEqual({});
});

const lemmyPost = (published: string, commented: string, pinned = false): object => ({
	post: { published, featured_community: pinned, featured_local: false },
	counts: { newest_comment_time: commented },
	creator: { name: "TidalAnvil" },
});

describe("Lemmy", () => {
	it("answers about one community, wherever it is from", async () => {
		const found = await readFrontPage(page(lemmyPage, "https://moss.example/c/Teapots"), now);
		expect(found).toMatchObject({ software: "Lemmy" });
		expect(found.totalsUrl?.href).toBe("https://moss.example/api/v3/community?name=Teapots");
		expect(found.recentUrl?.search).toContain("community_name=Teapots&sort=NewComments");
		const other = await readFrontPage(
			page(lemmyPage, "https://moss.example/c/tea@fog.example"),
			now,
		);
		expect(other.totalsUrl?.searchParams.get("name")).toBe("tea@fog.example");
	});

	it.each(["", "c/", "u/TidalAnvil", "post/12", "c/teapots/extra"])(
		"has nothing to read at /%s",
		async (path) => {
			expect(await readFrontPage(page(lemmyPage, `https://moss.example/${path}`), now)).toEqual({});
		},
	);

	it("is guessed from the address when the page has another look", async () => {
		const found = await readFrontPage(page("<h1>Teapots</h1>", "https://moss.example/c/tea"), now);
		expect(found).toMatchObject({ software: "Lemmy", isGuess: true });
	});

	it("counts posts and comments together", async () => {
		const answer = {
			community_view: {
				community: { name: "teapots" },
				counts: { subscribers: 90, users_active_month: 12, posts: 40, comments: 300 },
			},
		};
		expect(await readTotals("Lemmy", page(JSON.stringify(answer)), now)).toEqual({
			posts: 340,
			members: 90,
			lately: { days: 30, people: 12 },
		});
	});

	it("has no total when a part of it is missing", async () => {
		for (const text of ['{"community_view":{"counts":{"posts":4}}}', '{"error":"no"}', "<p>"]) {
			expect(await readTotals("Lemmy", page(text), now)).toEqual({});
		}
	});

	it("goes by the latest comment, and not by what is pinned", async () => {
		const posts = [
			lemmyPost("2027-05-01T00:00:00Z", "2027-05-03T20:00:00Z", true),
			lemmyPost("2027-04-02T00:00:00.297254Z", "2027-05-02T06:00:00.142432Z"),
			lemmyPost("2027-05-01T00:00:00Z", "2027-05-01T00:00:00Z"),
		];
		const recent = await readRecentTopics(page(JSON.stringify({ posts })), null, now);
		expect(recent.lastPostAt).toBe(Date.UTC(2027, 4, 2, 6) / 1000);
	});
});

function readWeeks(answer: object): ReturnType<typeof readMastodonWeeks> {
	return readMastodonWeeks(page(JSON.stringify(answer)), now);
}

describe("Mastodon", () => {
	it("answers about the whole server", async () => {
		const found = await readFrontPage(page(mastodonPage, "https://brass.example/"), now);
		expect(found).toMatchObject({ software: "Mastodon" });
		expect(found.totalsUrl?.href).toBe("https://brass.example/api/v1/instance");
		const answer = {
			title: "Brass",
			stats: { user_count: 70, status_count: 8100, domain_count: 9 },
		};
		expect(await readTotals("Mastodon", page(JSON.stringify(answer)), now)).toEqual({
			posts: 8100,
			members: 70,
		});
	});

	it("adds up its last four full weeks", async () => {
		const week = 7 * 86_400;
		const answer = Array.from({ length: 12 }, (_, index) => ({
			week: String(now - 1000 - index * week),
			statuses: String(index === 0 ? 3 : 100 + index),
			logins: "9",
		}));
		expect(await readWeeks(answer)).toEqual({ days: 28, posts: 101 + 102 + 103 + 104 });
		expect(await readWeeks(answer.toReversed())).toMatchObject({ posts: 410 });
		// A new server, one that stopped counting, and one that says no.
		expect(await readWeeks(answer.slice(0, 4))).toBeUndefined();
		expect(await readWeeks(answer.slice(3))).toBeUndefined();
		expect(await readWeeks({ error: "no" })).toBeUndefined();
	});

	it.each(["@TidalAnvil", "@TidalAnvil/12", "tags/teapots"])(
		"doesn't give the numbers of the server to /%s",
		async (path) => {
			const url = `https://brass.example/${path}`;
			expect(await readFrontPage(page(mastodonPage, url), now)).toEqual({});
		},
	);
});
