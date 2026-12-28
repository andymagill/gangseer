import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it } from "vite-plus/test";
import type { CommunityDetails } from "../src/communities/community.ts";
import { findCommunity } from "../src/communities/community.ts";
import { communityPage } from "../src/communities/community-page.ts";
import { weeklyPosts } from "../src/communities/readings.ts";
import { calculateSignals } from "../src/communities/signals.ts";

const db = env.DB;
const now = Math.floor(Date.now() / 1000);
const today = Math.floor(now / 86_400);

function request(path: string, method = "GET"): Promise<Response> {
	return exports.default.fetch(
		new Request(`https://gangseer.example${path}`, { method, redirect: "manual" }),
	);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const add = `INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES`;
	await db.batch([
		db
			.prepare(
				`INSERT INTO communities (id, url, url_key, name, summary, type, language, region,
				evidence, status, members, posts_total, last_post_day, last_checked_at)
			VALUES (1, 'https://harbor.example', 'harbor.example', 'Pixel Harbor', 'Old boats, old games.',
				'retro', 'pt-BR', 'BR', 'measured', 'listed', 1234, 5600, ?, ?)`,
			)
			.bind(today - 3, now - 7300),
		db.prepare(`${add} (2, 'https://a.example', 'a.example', 'Hidden', 'measured', 'hidden')`),
		db.prepare(`${add} (3, NULL, NULL, 'Rumor', 'second-hand', 'listed')`),
		db.prepare(`${add} (4, 'https://b.example', 'b.example', 'Removed', 'measured', 'removed')`),
		db.prepare(`INSERT INTO sources (id, name, credit_text, can_display) VALUES
			(1, 'Open list', 'Links from the Open list', 1), (2, 'Closed list', 'Never shown', 0)`),
		db.prepare(`INSERT INTO community_links (community_id, url, kind, source_id) VALUES
			(1, 'https://harbor.example', 'forum', NULL),
			(1, 'https://wiki.harbor.example', 'wiki', 1),
			(1, 'https://secret.harbor.example', 'chat', 2)`),
		db.prepare("INSERT INTO games (id, name) VALUES (1, 'Mudlark')"),
		db.prepare("INSERT INTO community_games VALUES (1, 1)"),
		db.prepare("INSERT INTO community_tags VALUES (1, 'co-op')"),
		db
			.prepare(
				"INSERT INTO history (community_id, day, posts_total) VALUES (1, ?, 5000), (1, ?, 5600)",
			)
			.bind(today - 20, today),
	]);
});

describe("community address", () => {
	it("shows a listed community, cached and kept out of search engines", async () => {
		const response = await request("/communities/1");
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
		const cached = await exports.CommunityPages.fetch("https://gangseer.example/communities/1");
		expect(cached.headers.get("Cache-Control")).toContain("s-maxage=");
		expect(await response.text()).toContain("<bdi>Pixel Harbor</bdi>");
	});

	it.each([
		["hidden", "2"],
		["second-hand but never mentioned", "3"],
		["removed", "4"],
		["missing", "999"],
		["misspelled", "01"],
		["misspelled", "1x"],
	])("isn't found for a %s one: %s", async (_, id) => {
		const response = await request(`/communities/${id}`);
		expect(response.status).toBe(404);
		// The same page as anywhere else, so that it never tells that a listing was hidden.
		const text = await response.text();
		expect(text).toContain("<h1>Page not found</h1>");
		expect(text).toBe(await (await request("/missing")).text());
	});

	it("drops anything after the ID", async () => {
		const response = await request("/communities/1?utm_source=a");
		expect(response.headers.get("Location")).toBe("/communities/1");
	});

	it("only allows reading", async () => {
		expect((await request("/communities/1", "POST")).status).toBe(405);
		const head = await request("/communities/1", "HEAD");
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
	});
});

describe("community details", () => {
	it("averages the posts and says which days it used", async () => {
		const community = await findCommunity(db, 1, today);
		expect(community?.average).toEqual({
			posts: 600,
			postsPerDay: 30,
			first: today - 20,
			last: today,
			bySite: false,
		});
	});

	it("leaves out links whose source may not be shown", async () => {
		const community = await findCommunity(db, 1, today);
		expect(community?.links.map(({ url }) => url)).toEqual([
			"https://harbor.example",
			"https://wiki.harbor.example",
		]);
	});
});

describe("weekly posts", () => {
	it("needs readings at most two weeks apart", () => {
		const weeks = weeklyPosts(
			[
				{ day: 100, posts_total: 0 },
				{ day: 130, posts_total: 900 },
				{ day: 144, posts_total: 1040 },
				{ day: 151, posts_total: 1180 },
			],
			null,
		);
		expect(weeks.map(({ day }) => day)).toEqual([102, 109, 116, 123, 130, 137, 144, 151]);
		expect(weeks.map(({ postsPerDay }) => postsPerDay)).toEqual([
			null,
			null,
			null,
			null,
			null,
			10,
			10,
			20,
		]);
	});

	it("are unknown when the total falls, and zero when it stays the same", () => {
		const weeks = weeklyPosts(
			[
				{ day: 100, posts_total: 500 },
				{ day: 107, posts_total: 400 },
				{ day: 114, posts_total: 400 },
			],
			null,
		);
		expect(weeks.slice(-2).map(({ postsPerDay }) => postsPerDay)).toEqual([null, 0]);
	});

	it("count the time between equal totals and up to the latest check as quiet", () => {
		const weeks = weeklyPosts(
			[
				{ day: 60, posts_total: 100 },
				{ day: 130, posts_total: 100 },
				{ day: 137, posts_total: 170 },
			],
			151 * 86_400,
		);
		expect(weeks.at(-1)?.day).toBe(151);
		expect(weeks.map(({ postsPerDay }) => postsPerDay)).toEqual([0, 0, 0, 0, 0, 10, 0, 0]);
	});

	it("are empty without readings", () => {
		expect(weeklyPosts([], null)).toEqual([]);
	});
});

describe("community page", () => {
	const community: CommunityDetails = {
		id: 1,
		slug: null,
		url: "https://harbor.example",
		name: "Pixel Harbor",
		summary: null,
		language: null,
		region: null,
		members: null,
		posts_total: null,
		online: null,
		founded_year: null,
		last_post_day: null,
		last_checked_at: null,
		average: null,
		people: null,
		links: [],
		games: [],
		tags: [],
		mentioned: [],
		credits: [],
		weeks: [],
		signals: calculateSignals(
			{ members: null, posts_total: null, last_post_day: null, last_checked_at: null },
			[],
			null,
		),
		reach: 0,
		status: null,
		reading: "taken",
	};

	it("shows the source and age of every number", async () => {
		const body = await (await request("/communities/1")).text();
		expect(body).toContain(">1,234</strong>");
		expect(body).toContain(">3 days ago</strong>");
		// Last post, members and total posts.
		expect(body.match(/Its own site, read 2 hours ago/g)).toHaveLength(3);
		expect(body).toContain("Not found on its site: members online.");
		expect(body).toContain("How much its post total grew, ");
		expect(body).toContain("Links from the Open list");
	});

	it("shows the founding year only when it is known", () => {
		expect(communityPage({ ...community, founded_year: 1999 }, now)).toContain(
			'<p class="quiet">Founded in 1999</p>',
		);
		expect(communityPage(community, now)).not.toContain("Founded");
	});

	it("leaves out a founding year whose source may not be shown, and credits one that may", async () => {
		const set = db.prepare("UPDATE communities SET founded_year = 1999, founded_source_id = ?");
		await set.bind(2).run();
		expect((await findCommunity(db, 1, today))?.founded_year).toBeNull();
		await db.prepare("UPDATE community_links SET source_id = NULL WHERE source_id = 1").run();
		await set.bind(1).run();
		expect(await findCommunity(db, 1, today)).toMatchObject({
			founded_year: 1999,
			credits: [{ text: "Links from the Open list" }],
		});
	});

	it("names what its site doesn't show in one line", () => {
		const body = communityPage({ ...community, last_checked_at: now, members: 0 }, now);
		expect(body).toContain("Not found on its site: last post, posts in total, members online.");
		expect(body).not.toMatch(/unknown|not yet known/i);
		expect(body).toContain("There aren't enough readings for a weekly chart yet.");
		expect(body).not.toContain("<svg");
	});

	it("says who counted the recent posts", () => {
		const average = { posts: 201, postsPerDay: 6.7, first: 70, last: 100, bySite: true };
		const people = { count: 21, days: 30 };
		const own = communityPage({ ...community, last_checked_at: now, average, people }, now);
		expect(own).toContain("201 in 30 days");
		expect(own).toContain("21 in 30 days");
		expect(own).toContain("Counted by its own site, read less than an hour ago");
		const ours = communityPage({ ...community, average: { ...average, bySite: false } }, now);
		expect(ours).toContain("How much its post total grew, Mar 12 \u2013 Apr 11, 1970");
	});

	it.each([
		["soon", "First reading soon."],
		["none", "No readings yet."],
	] as const)(
		"has one line in place of the numbers before the first reading: %s",
		(reading, line) => {
			const body = communityPage({ ...community, reading }, now);
			expect(body.split(line)).toHaveLength(2);
			for (const text of [">Unknown<", "ot yet known", "Recent posts", 'id="signals"']) {
				expect(body).not.toContain(text);
			}
			const linked = communityPage({ ...community, reading, reach: 2 }, now);
			expect(linked).toContain("Listed communities that link to it");
			expect(linked).not.toContain("ot yet known");
		},
	);

	it("only promises a reading that is coming", async () => {
		await db
			.prepare(`INSERT INTO communities (id, url, url_key, name, evidence, status)
			VALUES (9, 'https://new.example', 'new.example', 'New', 'measured', 'listed')`)
			.run();
		const reading = async (): Promise<string | undefined> =>
			(await findCommunity(db, 9, today))?.reading;
		expect(await reading()).toBe("none");
		await db.prepare("INSERT INTO checks (community_id) VALUES (9)").run();
		expect(await reading()).toBe("none");
		await db.prepare("INSERT INTO settings VALUES ('crawler_enabled', 1)").run();
		expect(await reading()).toBe("soon");
		await db
			.prepare("UPDATE checks SET failures = 1, problem = 'bot-check', retry_day = 99999")
			.run();
		expect(await reading()).toBe("none");
		await db.prepare("UPDATE communities SET last_checked_at = 5 WHERE id = 9").run();
		expect(await reading()).toBe("taken");
	});

	it("marks weeks that the readings can't show", () => {
		const weeks = [null, 0, 2000].map((postsPerDay, index) => ({ day: index * 7, postsPerDay }));
		const body = communityPage({ ...community, weeks }, now);
		expect(body).toContain('<span class="sr-only">Unknown</span>');
		expect(body).toContain("<span>0</span>");
		expect(body).toContain("<span>2K</span>");
		expect(body.match(/<svg class="week-bar"/g)).toHaveLength(1);
	});

	it("shows zero as a number", () => {
		const body = communityPage({ ...community, members: 0 }, now);
		expect(body).toContain(">0</strong>");
	});

	it("links games and tags to the list", async () => {
		const body = await (await request("/communities/1")).text();
		expect(body).toContain('href="/communities?game=Mudlark"');
		expect(body).toContain('href="/communities?tag=co-op"');
	});

	it("escapes text and only links to web addresses", () => {
		const attack = '"><script>alert(1)</script>';
		const url = "javascript:alert(1)";
		const body = communityPage(
			{
				...community,
				url,
				name: attack,
				summary: attack,
				language: attack,
				region: attack,
				games: [attack],
				tags: [{ tag: attack, label: attack }],
				links: [{ url, kind: "chat", platform: "discord" }],
				credits: [{ text: attack, license: attack, license_url: url }],
			},
			now,
		);
		expect(body).not.toContain("<script>");
		expect(body).not.toContain("javascript:");
	});
});
