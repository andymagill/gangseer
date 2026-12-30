import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it } from "vite-plus/test";
import sampleData from "../scripts/sample-data.sql?raw";
import { listAddress, readFilters } from "../src/communities/filters.ts";
import { daysAgo } from "../src/communities/format.ts";
import { communityListPage } from "../src/communities/page.ts";
import type { Community } from "../src/communities/query.ts";
import { findFilterOptions } from "../src/communities/filter-options.ts";
import { findCommunities, pageSize } from "../src/communities/query.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

function filters(query: string): ReturnType<typeof readFilters> {
	return readFilters(new URLSearchParams(query));
}

function find(query: string): ReturnType<typeof findCommunities> {
	return findCommunities(db, filters(query), today);
}

function request(path: string): Promise<Response> {
	return exports.default.fetch(
		new Request(`https://gangseer.example${path}`, { redirect: "manual" }),
	);
}

async function expectCount(query: string, where: string): Promise<void> {
	const expected = await db
		.prepare(`SELECT count(*) AS n FROM communities WHERE evidence = 'measured' AND (${where})`)
		.first("n");
	expect(expected).toBeGreaterThan(0);
	expect((await find(query)).total).toBe(expected);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const statements = sampleData
		.replaceAll(/^--.*$/gm, "")
		.split(/;\n/)
		.filter((sql) => sql.trim() !== "");
	await db.batch(statements.map((sql) => db.prepare(sql)));
});

describe("list address", () => {
	it("keeps every filter, the sorting and the page", () => {
		const address =
			"/communities?game=Mudlark&language=pt&region=BR&platform=own&tag=co-op&tag=pc&sort=name&page=2";
		expect(listAddress(filters(address.split("?")[1] ?? ""))).toBe(address);
	});

	it("leaves out empty, unknown and default choices", () => {
		const query =
			"type=nope&game=+&language=x&region=&size=small&tag=&sort=latest&page=0&utm_source=a";
		expect(listAddress(filters(query))).toBe("/communities");
	});

	it("is the only spelling that isn't redirected", async () => {
		const response = await request("/communities?tag=Co-op&type=&sort=latest");
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/communities?tag=co-op");
		expect((await request("/communities?tag=co-op")).status).toBe(200);
	});
});

describe("filters", () => {
	it.each([
		["", "1"],
		[
			"tag=co-op&tag=retro",
			`id IN (SELECT community_id FROM community_tags WHERE tag = 'co-op')
			AND id IN (SELECT community_id FROM community_tags WHERE tag = 'retro')`,
		],
		["language=en", "language IN ('en', 'en-GB')"],
		["region=BR", "region = 'BR'"],
		["game=lantern+keep", "id IN (SELECT community_id FROM community_games WHERE game_id = 1)"],
		["tag=co-op", "id IN (SELECT community_id FROM community_tags WHERE tag = 'co-op')"],
		[
			"language=en&region=US&game=Mudlark&tag=modding",
			`language LIKE 'en%' AND region = 'US'
			AND id IN (SELECT community_id FROM community_games WHERE game_id = 7)
			AND id IN (SELECT community_id FROM community_tags WHERE tag = 'modding')`,
		],
	])("find the right communities for '%s'", expectCount);

	it("never show hidden or second-hand groups", async () => {
		await db.batch([
			db.prepare("UPDATE communities SET status = 'hidden' WHERE id = 10001"),
			db.prepare(
				"INSERT INTO communities (id, name, evidence, status) VALUES (30000, 'Moonlit Raiders', 'second-hand', 'listed')",
			),
		]);
		try {
			const { total, communities } = await find("");
			expect(total).toBe(9999);
			expect(communities.map(({ id }) => id)).not.toContain(10_001);
		} finally {
			await db.batch([
				db.prepare("UPDATE communities SET status = 'listed' WHERE id = 10001"),
				db.prepare("DELETE FROM communities WHERE id = 30000"),
			]);
		}
	});

	it("offer the languages and regions in use", async () => {
		const options = await findFilterOptions(db, today);
		expect(options.languages).toContain("pt");
		expect(options.languages).not.toContain("pt-BR");
		expect(options.regions).toContain("KR");
	});
});

describe("sorting", () => {
	it("puts the most members first and unknown last", async () => {
		const { communities, total } = await find("sort=members");
		const members = communities.map((community) => community.members ?? -1);
		expect(members).toEqual(members.toSorted((a, b) => b - a));
		expect(members[0]).toBeGreaterThan(10_000);

		const last = await find(`sort=members&page=${Math.ceil(total / pageSize)}`);
		expect(last.communities.at(-1)?.members).toBeNull();
	});

	it("shows each community once across pages", async () => {
		const pages = await Promise.all([1, 2, 3].map((page) => find(`page=${page}`)));
		const ids = pages.flatMap(({ communities }) => communities.map(({ id }) => id));
		expect(new Set(ids).size).toBe(3 * pageSize);
	});

	it("goes back to the first page when there is no such page", async () => {
		const response = await request("/communities?tag=pc&page=9999");
		expect(response.headers.get("Location")).toBe("/communities?tag=pc");
	});
});

describe("recent posts", () => {
	it("compares readings from the last 30 days", async () => {
		const { communities } = await find("");
		const history = await db
			.prepare(
				"SELECT max(posts_total) - min(posts_total) AS posts FROM history WHERE community_id = 10009",
			)
			.first<number>("posts");
		const community = communities.find(({ id }) => id === 10_009);
		expect(community?.average?.postsPerDay).toBeCloseTo((history ?? 0) / 30);
		expect(community?.average?.postsPerDay).toBeGreaterThan(0);
	});

	it("counts the days on which nothing changed, which have no reading", async () => {
		const add = "INSERT INTO history (community_id, day, posts_total) VALUES (?, ?, ?)";
		const postsPerDay = async (
			checkedDay: number,
			readings: Array<[number, number]>,
		): Promise<number | undefined> => {
			await db.batch([
				db.prepare("DELETE FROM history WHERE community_id = 10009"),
				db
					.prepare("UPDATE communities SET last_checked_at = ? * 86400 WHERE id = 10009")
					.bind(checkedDay),
				...readings.map(([day, posts]) => db.prepare(add).bind(10_009, day, posts)),
			]);
			const { communities } = await find("");
			return communities.find(({ id }) => id === 10_009)?.average?.postsPerDay;
		};
		expect(await postsPerDay(today, [[today, 100]])).toBeUndefined();
		expect(await postsPerDay(today, [[today - 9, 100]])).toBe(0);
		expect(
			await postsPerDay(today, [
				[today - 10, 100],
				[today - 9, 150],
			]),
		).toBe(5);
		// The total was still 100 when the last 30 days began.
		expect(
			await postsPerDay(today, [
				[today - 90, 40],
				[today - 50, 100],
				[today - 5, 150],
			]),
		).toBe(1);
	});

	it("is unknown without totals", async () => {
		const { communities } = await find("");
		expect(communities.find(({ id }) => id === 10_008)?.average).toBeNull();
	});

	it("are the site's own count when it has one", async () => {
		const set = `UPDATE communities SET lately_days = 30, lately_posts = 60, lately_people = 9,
			last_checked_at = unixepoch() - ? * 86400 WHERE id = 10009`;
		await db.prepare(set).bind(0).run();
		const fresh = await find("");
		expect(fresh.communities.find(({ id }) => id === 10_009)).toMatchObject({
			average: { posts: 60, postsPerDay: 2, first: today - 30, last: today, bySite: true },
			people: { count: 9, days: 30 },
		});
		// The month that it counted is over by now.
		await db.prepare(set).bind(31).run();
		const old = (await find("")).communities.find(({ id }) => id === 10_009);
		expect(old?.people).toBeNull();
		expect(old?.average?.bySite).not.toBe(true);
	});
});

describe("list page", () => {
	const community: Community = {
		id: 1,
		slug: null,
		url: "https://pixel-harbor.example",
		name: "Pixel Harbor",
		summary: null,
		tags: [],
		language: "pt-BR",
		region: "BR",
		members: null,
		last_post_day: null,
		average: null,
		people: null,
		status: null,
		reading: "taken",
	};
	const options = { languages: [], regions: [], platforms: [], minorTags: [], offered: [] };

	function page(changes: Partial<Community>, query = ""): string {
		const communities = [{ ...community, ...changes }];
		const heard = { total: 0, groups: [], credits: [] };
		return communityListPage(
			filters(query),
			{ total: 1, communities, credits: [] },
			heard,
			{
				chosen: [],
				offered: [{ tag: "pc", label: "PC", group: "Played on", count: 3 }],
				highlights: [],
			},
			options,
			today,
		);
	}

	function words(changes: Partial<Community>): string {
		return page(changes)
			.replaceAll(/<[^>]+>/g, " ")
			.replaceAll(/\s+/g, " ");
	}

	it("shows a status only when one is known", () => {
		expect(page({})).not.toMatch(/class="status|Status:|Not yet known/);
		expect(page({ status: "steady" })).toContain('<p class="status status-steady">');
	});

	it("leaves out what is unknown", () => {
		const body = page({ language: null, region: null });
		expect(body).not.toMatch(/unknown/i);
		expect(body).not.toContain("Last post");
		expect(body).not.toContain('<svg class="bar"');
		expect(body).toContain("We can't see how busy it is yet.");
	});

	it("says how many posts there were in how many days", () => {
		const average = { posts: 201, postsPerDay: 6.7, first: 70, last: 100, bySite: true };
		expect(words({ average, people: { count: 21, days: 30 } })).toContain("201 posts in 30 days");
		expect(words({ average: { ...average, posts: 1, first: 99 } })).toContain("1 post in 1 day");
		const people = words({ people: { count: 1, days: 30 } });
		expect(people).toContain("1 person took part in 30 days");
		expect(people).not.toContain("We can't see");
	});

	it.each([
		["soon", "First reading soon."],
		["none", "No readings yet."],
	] as const)(
		"has one line in place of the numbers before the first reading: %s",
		(reading, line) => {
			const body = page({ reading });
			expect(body).toContain(line);
			expect(body).not.toMatch(/unknown|not yet known|We can't see/i);
		},
	);

	it("marks the language of a name", () => {
		expect(page({})).toContain('<h3 lang="pt-BR"><a');
		expect(page({ name: "골목 오락실" })).toContain('<h3 class="other-script"');
	});

	it("escapes text from communities and visitors", () => {
		const attack = '"><script>alert(1)</script>';
		const body = page(
			{ name: attack, summary: attack, language: attack, region: attack },
			`game=${encodeURIComponent(attack)}`,
		);
		expect(body).not.toContain("<script>");
	});

	it("links to the page for each community", () => {
		expect(page({})).toContain('<a href="/communities/1">');
	});

	it("keeps the filters when adding a tag", () => {
		expect(page({}, "language=de&sort=name&page=3")).toContain(
			'href="/communities?language=de&amp;tag=pc&amp;sort=name"',
		);
	});

	it("sorts with links that keep the filters", () => {
		const body = page({}, "language=de&page=3");
		const menu = /<details class="sort"[^]*?<\/details>/.exec(body)?.[0] ?? "";
		expect(menu).toContain("Sort: Latest post");
		expect(menu).toContain('href="/communities?language=de&amp;sort=members"');
		expect(menu).toMatch(/href="\/communities\?language=de"\s+aria-current="true"/);
		// Only a search has a best match.
		expect(menu).not.toContain("Best match");
		expect(page({}, "q=lantern")).toContain("Sort: Best match");
	});

	it("sends the menus together with the search", () => {
		const body = page({}, "language=de&tag=pc&sort=name");
		expect(body).toContain('id="search" action="/communities"');
		const form = /<form class="panel search"[^]*?<\/form>/.exec(body)?.[0] ?? "";
		expect(form.match(/<select name="[a-z]+"/g)).toHaveLength(3);
		expect(form.match(/type="submit"/g)).toHaveLength(1);
		expect(form).toMatch(/<option value="de"\s+selected/);
		expect(body).toContain('<input type="hidden" name="tag" value="pc" />');
		expect(body).toContain('<input type="hidden" name="sort" value="name" />');
		// The usual order isn't sent, so that a new search starts with the best match.
		expect(page({})).not.toContain('name="sort"');
	});

	it("says how many tags are in use, also while the panel is closed", () => {
		expect(page({}, "language=de&tag=pc&tag=retro")).toMatch(/Tags\s*<span>\(2</);
		expect(page({})).not.toContain("in use");
	});

	it("describes days in words", () => {
		expect([0, 1, 12, 60, 61, 800].map((days) => daysAgo(days))).toEqual([
			"today",
			"yesterday",
			"12 days ago",
			"60 days ago",
			"2 months ago",
			"2 years ago",
		]);
	});
});

describe("list response", () => {
	it("is cached by Cloudflare and kept out of search engines", async () => {
		const cached = await exports.CommunityPages.fetch("https://gangseer.example/communities");
		expect(cached.headers.get("Cache-Control")).toContain("s-maxage=");
		const response = await request("/communities");
		expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
	});

	it.each([
		"/communities",
		"/communities?sort=name&page=300",
		"/communities?sort=members",
		"/communities?language=en&platform=own&tag=co-op&tag=retro",
		"/communities?game=Mudlark",
		"/communities?q=made-up+community",
		"/communities?q=a+b+c+d+e",
		"/communities?q=lantern&tag=retro&sort=members",
		"/communities?evidence=second-hand&q=crew",
		"/communities?evidence=second-hand",
	])("takes under 500 ms with 10,000 communities: %s", async (path) => {
		const start = Date.now();
		const response = await request(path);
		await response.text();
		expect(response.status).toBe(200);
		expect(Date.now() - start).toBeLessThan(500);
	});
});
