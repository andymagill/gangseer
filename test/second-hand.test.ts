import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { listAddress, readFilters } from "../src/communities/filters.ts";
import { secondHandPage } from "../src/communities/second-hand-page.ts";
import type { SecondHandList } from "../src/communities/second-hand.ts";
import {
	findMentionedBy,
	findSecondHandGroup,
	findSecondHandGroups,
} from "../src/communities/second-hand.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);
const label = "Second-hand: we have not seen this group ourselves";
const wallLabel = "Second-hand: we have not seen these groups ourselves.";

/** Made up. The real number is private. */
const shownForDays = 50;

function find(query = "", limit = 25, offset = 0): Promise<SecondHandList> {
	return findSecondHandGroups(db, readFilters(new URLSearchParams(query)), today, limit, offset);
}

async function ids(query = ""): Promise<Array<number>> {
	return (await find(query)).groups.map(({ id }) => id);
}

/** Cached pages would hide changes, so each request has an address of its own. */
let requests = 0;
async function open(path: string): Promise<{ status: number; body: string }> {
	requests += 1;
	const response = await exports.default.fetch(
		new Request(`https://test-${requests}.gangseer.example${path}`, { redirect: "manual" }),
	);
	return { status: response.status, body: await response.text() };
}

function sql(...statements: Array<string>): Promise<Array<D1Result>> {
	return db.batch(statements.map((statement) => db.prepare(statement)));
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await sql(
		"DELETE FROM community_tags",
		"DELETE FROM mentions",
		"DELETE FROM communities",
		`INSERT INTO settings VALUES ('second_hand_shown_for_days', ${shownForDays})
		ON CONFLICT DO UPDATE SET value = excluded.value`,
		`INSERT INTO communities (id, url, url_key, name, evidence, status, type) VALUES
			(1, 'https://harbor.example', 'harbor.example', 'Pixel Harbor', 'measured', 'listed', 'retro'),
			(2, 'https://dice.example', 'dice.example', 'Dice Lantern', 'measured', 'listed', 'genre'),
			(3, 'https://gone.example', 'gone.example', 'Hidden Harbor', 'measured', 'hidden', 'genre')`,
		`INSERT INTO communities (id, url, url_key, name, evidence, status, type, language) VALUES
			(11, 'https://chat.example/raiders', 'chat.example/raiders', 'Moonlit Raiders',
				'second-hand', 'listed', 'clan', 'pt-BR'),
			(12, NULL, NULL, 'Tin Can Tacticians', 'second-hand', 'listed', 'genre', 'en'),
			(13, NULL, NULL, 'Old Rumor', 'second-hand', 'listed', 'genre', 'en'),
			(14, NULL, NULL, 'Hidden Rumor', 'second-hand', 'hidden', 'genre', 'en'),
			(15, NULL, NULL, 'Rumor From Nowhere', 'second-hand', 'listed', 'genre', 'en')`,
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES
			(11, 1, 'link', ${today - 12}),
			(11, 2, 'name', ${today - 40}),
			(12, 2, 'name', ${today - shownForDays}),
			(13, 1, 'name', ${today - shownForDays - 1}),
			(14, 1, 'name', ${today}),
			(15, 3, 'name', ${today}),
			(15, 11, 'name', ${today})`,
		"INSERT INTO community_tags VALUES (11, 'co-op')",
	);
});

describe("second-hand groups", () => {
	it("are shown while a listed community has mentioned them recently", async () => {
		expect(await ids()).toEqual([11, 12]);
	});

	it("name the latest community that mentioned them", async () => {
		const { groups } = await find();
		expect(
			groups.map(({ heard, heardFromOthers }) => [heard.id, heard.day, heardFromOthers]),
		).toEqual([
			[1, today - 12, true],
			[2, today - shownForDays, false],
		]);
	});

	it("are all hidden without the private setting", async () => {
		await sql("DELETE FROM settings");
		expect(await ids()).toEqual([]);
		expect((await open("/communities/11")).status).toBe(404);
	});

	it("are hidden when the community that mentioned them is", async () => {
		await sql("UPDATE communities SET status = 'removed' WHERE id = 2");
		expect(await ids()).toEqual([11]);
	});

	it.each([
		["language=pt", [11]],
		["tag=co-op", [11]],
		["tag=retro", []],
		["size=unknown", []],
	])("follow the filters: %s", async (query, expected) => {
		expect(await ids(query)).toEqual(expected);
	});

	it("are counted across pages", async () => {
		const { total, groups } = await find("", 1, 1);
		expect(total).toBe(2);
		expect(groups.map(({ id }) => id)).toEqual([12]);
	});

	it("are found through the community that mentioned them", async () => {
		expect((await findMentionedBy(db, 1, today)).map(({ id }) => id)).toEqual([11]);
		// The latest mention is another community's.
		const raiders = (await findMentionedBy(db, 2, today)).find(({ id }) => id === 11);
		expect(raiders?.heard).toMatchObject({ id: 2, day: today - 40 });
	});
});

describe("second-hand address", () => {
	it("leaves out the size and sorting, which need numbers", () => {
		const query = "evidence=second-hand&tag=co-op&size=small&sort=members&page=2";
		expect(listAddress(readFilters(new URLSearchParams(query)))).toBe(
			"/communities?evidence=second-hand&tag=co-op&page=2",
		);
	});

	it("shows only second-hand groups", async () => {
		const { status, body } = await open("/communities?evidence=second-hand");
		expect(status).toBe(200);
		expect(body).toContain(wallLabel);
		expect(body).toContain("<bdi>Moonlit Raiders</bdi>");
		expect(body).toContain("12 days ago");
		expect(body).not.toContain('class="community"');
		expect(body).not.toMatch(/Members|posts a day|Last post/i);
		// As rows or as posters, but with nothing to sort by.
		expect(body).toContain('class="wall switchable"');
		expect(body).toContain('data-shows="cards"');
		expect(body).not.toContain('class="sort"');
	});

	it("goes back to the first page when there is no such page", async () => {
		expect((await open("/communities?evidence=second-hand&page=9")).status).toBe(302);
	});

	it.each(["/", "/communities"])("is what the Pawn storefront finds on %s", async (path) => {
		const { body } = await open(path);
		expect(body).toMatch(
			/<a\s+href="\/communities\?evidence=second-hand"\s+data-kind="second-hand"/,
		);
	});

	it("keeps group names off the home page", async () => {
		expect((await open("/")).body).not.toContain("Moonlit");
	});
});

describe("second-hand posters", () => {
	it("are below the list and apart from it", async () => {
		const { body } = await open("/communities");
		expect(body).toContain("2 communities");
		expect(body.indexOf(wallLabel)).toBeGreaterThan(body.indexOf("Dice Lantern"));
		expect(body.indexOf("Moonlit Raiders")).toBeGreaterThan(body.indexOf(wallLabel));
	});

	it("are on the page of the community that mentioned them", async () => {
		const { body } = await open("/communities/1");
		expect(body).toContain(wallLabel);
		expect(body).toContain("Moonlit Raiders");
		expect(body).not.toContain("Old Rumor");
	});
});

describe("second-hand page", () => {
	it("shows the label, who mentioned the group and when, but no numbers", async () => {
		const { status, body } = await open("/communities/11");
		expect(status).toBe(200);
		expect(body).toContain(label);
		expect(body).toMatch(/Pixel Harbor[^]*Linked to it, last seen\s+12 days ago/);
		expect(body).toMatch(/Dice Lantern[^]*Named it, last seen\s+40 days ago/);
		expect(body).toContain('href="https://chat.example/raiders"');
		expect(body).not.toMatch(/Members|Posts a day|Last post|Stats|class="bar"/i);
	});

	it.each([13, 14, 15])("isn't found for a group that isn't shown: %s", async (id) => {
		expect((await open(`/communities/${id}`)).status).toBe(404);
	});

	it("escapes text and only links to web addresses", async () => {
		const attack = '"><script>alert(1)</script>';
		const group = await findSecondHandGroup(db, 11, today);
		if (group === null) {
			throw new Error("No group");
		}
		const body = secondHandPage(
			{
				...group,
				url: "javascript:alert(1)",
				name: attack,
				summary: attack,
				language: attack,
				region: attack,
				mentions: [{ id: 1, slug: null, name: attack, language: attack, how: "name", day: today }],
			},
			today,
		);
		expect(body).not.toContain("<script>");
		expect(body).not.toContain("javascript:");
	});

	it("becomes a normal page at the same address once the group is seen", async () => {
		await sql(
			`UPDATE communities SET evidence = 'measured', url = 'https://tacticians.example/',
				url_key = 'tacticians.example', members = 40 WHERE id = 12`,
		);
		const { status, body } = await open("/communities/12");
		expect(status).toBe(200);
		expect(body).toContain("Stats");
		expect(body).not.toContain(label);
		expect(await ids()).toEqual([11]);
	});
});
