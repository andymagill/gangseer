import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it } from "vite-plus/test";
import { addressKey } from "../src/address.ts";
import { findFilterOptions } from "../src/communities/filter-options.ts";
import { listAddress, readFilters } from "../src/communities/filters.ts";
import { platforms } from "../src/communities/platforms.ts";
import { findCommunities } from "../src/communities/query.ts";
import { findSecondHandGroups } from "../src/communities/second-hand.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

/** Made-up groups. Each address is on the platform beside it. */
const measured: Array<[string, string]> = [
	["https://steamcommunity.com/groups/made-up-harbor", "steam"],
	["https://steamcommunity.com/app/1/discussions", "steam"],
	["https://lemmy.example/c/lanterns", "lemmy"],
	["https://other-lemmy.example/c/Tin_Parade", "lemmy"],
	["https://forum.example", "own"],
	["https://forum.example/board/c/retro", "own"],
	["https://forum.example/c/retro/12", "own"],
	["https://forum.example/c/retro?page=1", "own"],
	["https://reddit.com.example/r/made-up", "own"],
	["https://forum.example/steamcommunity.com", "own"],
	["http://forum.example:8080/smf", "own"],
];
const secondHand: Array<[string, string]> = [
	["https://www.reddit.com/r/made_up_lanterns", "reddit"],
	["https://old.reddit.com/r/made_up_tin", "reddit"],
	["https://discord.gg/madeup", "discord"],
	["https://discord.com/invite/madeup2", "discord"],
	["https://t.me/made_up", "telegram"],
	["https://chat.whatsapp.com/madeup", "whatsapp"],
	["https://line.me/ti/g2/madeup", "line"],
	["https://open.kakao.com/o/madeup", "kakaotalk"],
	["https://www.facebook.com/groups/madeup", "facebook"],
];

const read = (query: string): ReturnType<typeof readFilters> =>
	readFilters(new URLSearchParams(query));

async function open(path: string): Promise<string> {
	const response = await exports.default.fetch(
		new Request(`https://platforms.gangseer.example${path}`, { redirect: "manual" }),
	);
	expect(response.status).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

async function countOf(query: string): Promise<number> {
	return (await findCommunities(db, read(query), today)).total;
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const add = db.prepare(
		`INSERT INTO communities (id, url, url_key, name, evidence, status, language)
			VALUES (?, ?, ?, ?, ?, 'listed', 'en')`,
	);
	const groups = [
		...measured.map(([url]) => ({ url, evidence: "measured" })),
		...secondHand.map(([url]) => ({ url, evidence: "second-hand" })),
	];
	await db.batch([
		db.prepare("INSERT INTO settings VALUES ('second_hand_shown_for_days', 100)"),
		...groups.map(({ url, evidence }, index) =>
			add.bind(index + 1, url, addressKey(url) ?? null, `Group ${index + 1}`, evidence),
		),
		add.bind(99, null, null, "Moonlit Raiders", "second-hand"),
		db
			.prepare(
				`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
				SELECT id, 1, 'link', ? FROM communities WHERE evidence = 'second-hand'`,
			)
			.bind(today),
	]);
});

describe("the platform filter", () => {
	it.each(platforms.map(({ platform }) => platform))("finds what is on %s", async (platform) => {
		const on = (groups: Array<[string, string]>): Array<string> =>
			groups.flatMap(([url, own]) => (own === platform ? [url] : [])).toSorted();
		const [list, heard] = await Promise.all([
			findCommunities(db, read(`platform=${platform}`), today),
			findSecondHandGroups(db, read(`evidence=second-hand&platform=${platform}`), today, 50),
		]);
		expect(list.communities.map(({ url }) => url).toSorted()).toEqual(on(measured));
		expect(heard.groups.map(({ url }) => url ?? "").toSorted()).toEqual(on(secondHand));
	});

	it("puts every listing with an address in one choice, and leaves out the others", async () => {
		const totals = await Promise.all(
			platforms.map(async ({ platform }) => {
				const filters = read(`platform=${platform}`);
				const { total } = await findCommunities(db, filters, today);
				return total + (await findSecondHandGroups(db, filters, today, 50)).total;
			}),
		);
		expect(totals.reduce((sum, total) => sum + total)).toBe(measured.length + secondHand.length);
		expect((await findSecondHandGroups(db, read(""), today, 50)).total).toBe(secondHand.length + 1);
	});

	it("works together with a search and the other filters", async () => {
		expect(await countOf("platform=steam&q=group+1")).toBe(1);
		expect(await countOf("platform=steam&language=en&sort=name")).toBe(2);
		expect(await countOf("platform=steam&language=de")).toBe(0);
	});

	it("has one address for each spelling, and ignores what it doesn't know", () => {
		expect(listAddress(read("platform=+STEAM&region=de"))).toBe(
			"/communities?region=DE&platform=steam",
		);
		expect(listAddress(read("platform=nowhere"))).toBe("/communities");
	});

	it("offers only platforms that have a listing", async () => {
		const { platforms: used } = await findFilterOptions(db, today);
		expect(used.toSorted()).toEqual(platforms.map(({ platform }) => platform).toSorted());

		await db.prepare("UPDATE communities SET status = 'hidden' WHERE url LIKE '%discord%'").run();
		expect((await findFilterOptions(db, today)).platforms).not.toContain("discord");
		await db.prepare("UPDATE communities SET status = 'listed'").run();
	});
});

describe("international listings", () => {
	it("are found by themselves, apart from those with an unknown region or language", async () => {
		expect((await findFilterOptions(db, today)).regions).not.toContain("001");
		await db.batch([
			db.prepare("UPDATE communities SET region = '001' WHERE id IN (1, 3)"),
			db.prepare("UPDATE communities SET language = 'mul' WHERE id = 3"),
			db.prepare("UPDATE communities SET region = 'DE' WHERE id = 2"),
		]);
		const options = await findFilterOptions(db, today);
		expect(options.regions.toSorted()).toEqual(["001", "DE"]);
		expect(options.languages).toContain("mul");
		expect(await countOf("region=001")).toBe(2);
		expect(await countOf("region=001&language=MUL")).toBe(1);
		// A country finds only what is about that country.
		expect(await countOf("region=DE")).toBe(1);
		expect(listAddress(read("region=+001&language=mul"))).toBe(
			"/communities?language=mul&region=001",
		);
		expect(listAddress(read("region=002"))).toBe("/communities");
	});

	it("come first in the menus, and are named on the page", async () => {
		const body = await open("/communities?region=001");
		expect(body).toMatch(
			/<option value="">Region<\/option> <option value="001" selected ?>All regions \(international\)<\/option> ?<option value="DE"/,
		);
		expect(body).toMatch(
			/<option value="">Language<\/option> <option value="mul" ?>All languages \(multilingual\)</,
		);
		expect(body).toContain("Multilingual, International");
	});
});

describe("the filters on a page", () => {
	it("keep the platform chosen, also in links to other lists", async () => {
		const body = await open("/communities?platform=steam");
		expect(body).toMatch(/<option value="steam" selected ?>Steam<\/option>/);
		expect(body).toContain('href="/communities?evidence=second-hand&amp;platform=steam"');
	});

	it("point to second-hand groups when only those are on a platform", async () => {
		const body = await open("/communities?platform=reddit");
		expect(body).toContain("Second-hand groups that match are below.");
		expect(body).toContain("Group 12");
	});

	it("are in the search, and the tags end with the switch to second-hand groups", async () => {
		const body = await open("/communities");
		const places = [
			'id="side"',
			'class="tag-links"',
			"Seen by us",
			'name="q"',
			'name="platform"',
			">Search<",
		];
		const found = places.map((words) => body.indexOf(words));
		expect(found).not.toContain(-1);
		expect(found).toEqual(found.toSorted((a, b) => a - b));
	});
});
