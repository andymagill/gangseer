import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { listAddress, readFilters } from "../src/communities/filters.ts";
import type { CommunityList } from "../src/communities/query.ts";
import { findCommunities } from "../src/communities/query.ts";
import { searchable } from "../src/communities/search.ts";
import { findSecondHandGroups } from "../src/communities/second-hand.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

function address(query: Record<string, string>): string {
	return listAddress(readFilters(new URLSearchParams(query)));
}

function find(query: Record<string, string>): Promise<CommunityList> {
	return findCommunities(db, readFilters(new URLSearchParams(query)), today);
}

async function search(q: string, others: Record<string, string> = {}): Promise<Array<number>> {
	return (await find({ q, ...others })).communities.map(({ id }) => id);
}

async function searchSecondHand(q: string): Promise<Array<number>> {
	const filters = readFilters(new URLSearchParams({ q }));
	return (await findSecondHandGroups(db, filters, today, 25)).groups.map(({ id }) => id);
}

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function add(id: number, name: string, summary: string | null = null): Promise<D1Result> {
	return run(
		`INSERT INTO communities (id, url, url_key, name, summary, evidence, status, type, language)
		VALUES (?1, 'https://' || ?1 || '.example', ?1 || '.example', ?2, ?3, 'measured', 'listed', 'retro', 'en')`,
		id,
		name,
		summary,
	);
}

/** Cached pages would hide changes, so each request has an address of its own. */
let requests = 0;
async function open(path: string): Promise<string> {
	requests += 1;
	const response = await exports.default.fetch(
		new Request(`https://test-${requests}.gangseer.example${path}`, { redirect: "manual" }),
	);
	expect(response.status).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await db.batch(
		["community_tags", "community_games", "games", "mentions", "communities"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
});

describe("search order", () => {
	beforeEach(async () => {
		await add(1, "Lantern Keep Lantern", "Lantern Lantern Lantern");
		await add(2, "Fans of the Lantern");
		await add(3, "Làntern!");
		await add(4, "Dice Night", "We carry a lantern. Lantern, lantern, lantern.");
		await add(5, "Lanterns");
	});

	it("puts an exact name first, then names, then the rest", async () => {
		const found = await search("LANTERN");
		expect(found[0]).toBe(3);
		expect(new Set(found.slice(1, 4))).toEqual(new Set([1, 2, 5]));
		expect(found[4]).toBe(4);
	});

	it("lets the visitor pick another", async () => {
		expect(await search("lantern", { sort: "name" })).toEqual([4, 2, 1, 5, 3]);
	});

	it("only counts a whole name as exact", async () => {
		expect((await search("lantern keep"))[0]).toBe(1);
		await add(6, "Keep");
		await add(7, "Keep Keep Keep");
		expect((await search("keep"))[0]).toBe(6);
	});
});

describe("search words", () => {
	it.each([
		["Café Ñandú", ["cafe", "CAFÉ", "cafe\u0301", "nandu", "ñan"]],
		["Cafe\u0301 Decomposed", ["café", "cafe"]],
		["Łódź Straße Ærø İzmir Đại", ["lodz", "łódź", "strasse", "STRASSE", "aero", "izmir", "dai"]],
		["Λέσχη Παιχνιδιών", ["λεσχη", "ΛΕΣΧΗ", "παιχνιδιων"]],
		["Клуб «Дискета» Ёлка", ["клуб", "ДИСК", "дискета", "елка", "ёлка", "Клуб «Дискета» Ёлка"]],
		["星屑ゲーム茶房", ["星", "茶房", "屑", "ゲーム", "ゲーム茶", "星屑ゲーム茶房", "星屑 茶房"]],
		["復古遊戲俱樂部", ["復", "遊戲", "俱樂部"]],
		["골목 오락실", ["골", "오락", "락실", "오락실", "골목 오락실"]],
		["مُجلس اللاعبين الأوائل", ["مجلس", "اللاعبين", "الاوائل", "اللاعب"]],
		["กลุ่มผู้เล่นเกม", ["เกม", "ผู้เล่น", "กลุ่ม", "ก"]],
		["RPG茶房Tokyo", ["rpg", "茶", "tokyo", "RPG茶房"]],
		["𠮷野家ゲーム", ["𠮷", "𠮷野"]],
		["Turn-Based Strategy", ["strat", "turn-based", "turn based", "based turn"]],
	])("find %s", async (name, queries) => {
		await add(1, name);
		await add(2, "Something Else");
		for (const query of queries) {
			expect(await search(query), query).toEqual([1]);
		}
	});

	it("keep the order of letters in scripts without spaces", async () => {
		await add(1, "茶房");
		await add(2, "กิน");
		expect(await search("房茶")).toEqual([]);
		expect(await search("กัน")).toEqual([]);
	});

	it("are found in the summary, games and tags, together or apart", async () => {
		await add(1, "Pixel Harbor", "A quiet place.");
		await add(2, "Dice Night");
		await run("INSERT INTO games (id, name) VALUES (1, 'Mudlark'), (2, '紙の王国')");
		await run("INSERT INTO community_games VALUES (1, 1), (1, 2)");
		await run("INSERT INTO community_tags VALUES (1, 'co-op')");
		for (const query of ["quiet", "mudlark", "王国", "co-op", "harbor quiet mudlark co-op"]) {
			expect(await search(query), query).toEqual([1]);
		}
		expect(await search("harbor dice")).toEqual([]);
	});

	it("are prepared by the site exactly as by the database", async () => {
		const ranges = [
			[0x20, 0xd8_00],
			[0xe0_01, 0x1_00_00],
			[0x1_f3_00, 0x1_f4_00],
			[0x1_ff_00, 0x2_01_00],
			[0x3_ff_00, 0x4_01_00],
		] as const;
		const texts: Array<string> = [];
		for (const [first, end] of ranges) {
			for (let start = first; start < end; start += 1000) {
				texts.push(
					String.fromCodePoint(
						...Array.from({ length: Math.min(1000, end - start) }, (_, index) => start + index),
					),
				);
			}
		}
		await db.batch(
			texts.map((text, index) =>
				db
					.prepare("INSERT INTO communities (id, name, evidence) VALUES (?, ?, 'second-hand')")
					.bind(index + 1, text),
			),
		);
		const { results } = await db
			.prepare("SELECT name FROM community_search_text ORDER BY community_id")
			.all<{ name: string }>();
		expect(results.length).toBe(texts.length);
		const different = results.filter(
			({ name }, index) => name !== `${searchable(texts[index] ?? "")} \ue000`,
		);
		expect(different).toEqual([]);
	});
});

describe("hostile searches", () => {
	const hostile = [
		'"',
		'""',
		'"lantern',
		"'",
		"*",
		"lantern*",
		"*lantern",
		"^lantern",
		"-lantern",
		"+",
		"lantern + keep",
		"AND",
		"OR",
		"NOT",
		"lantern AND",
		"lantern OR dice",
		"NOT lantern",
		"NEAR(lantern keep, 2)",
		"NEAR(",
		"name:lantern",
		"nope:lantern",
		"{name summary}: lantern",
		"(lantern",
		")",
		"(((",
		":",
		"-",
		"%",
		"_",
		"\\",
		";DROP TABLE communities;--",
		"lan\0tern",
		"\0",
		"\ud800",
		"\ue000",
		"😀",
		"\u0301",
		"\u200b",
		"?1",
		"𝕃",
		"\u{1e900}",
		"a ".repeat(200),
		"茶".repeat(200),
		Array.from({ length: 36 }, (_, index) => index.toString(36)).join(" "),
	];

	it.each(hostile)("are only words: %j", async (query) => {
		await add(1, "Lantern Keep");
		await expect(search(query)).resolves.toBeInstanceOf(Array);
		await expect(searchSecondHand(query)).resolves.toBeInstanceOf(Array);
	});

	it("don't work as instructions", async () => {
		await add(1, "Lantern Keep");
		await add(2, "Dice Night");
		expect(await search("lantern OR dice")).toEqual([]);
		expect(await search("NOT dice")).toEqual([]);
		expect(await search("name:lantern")).toEqual([]);
		expect(await search('"lantern" (keep)')).toEqual([1]);
	});

	it("find nothing without a letter or number", async () => {
		await add(1, "Lantern Keep");
		expect(await search("***")).toEqual([]);
		expect(await open(address({ q: "***" }))).toContain("Type at least one letter or number");
	});
});

describe("search and filters", () => {
	it("work together", async () => {
		await add(1, "Lantern One");
		await add(2, "Lantern Two");
		await add(3, "Dice Three");
		await run("UPDATE communities SET type = 'lan', language = 'pt-BR', members = 5 WHERE id > 1");
		await run("INSERT INTO community_tags VALUES (2, 'co-op'), (3, 'co-op')");
		for (const [name, value] of [
			["type", "lan"],
			["language", "pt"],
			["size", "small"],
			["tag", "co-op"],
		] as const) {
			expect(await search("lantern", { [name]: value })).toEqual([2]);
		}
	});

	it("have one address, with the page", () => {
		expect(address({ page: "2", type: "retro", q: "  star \n ferry " })).toBe(
			"/communities?q=star+ferry&type=retro&page=2",
		);
		expect(address({ q: "star", sort: "match" })).toBe("/communities?q=star");
		expect(address({ q: "star", sort: "latest" })).toBe("/communities?q=star&sort=latest");
		expect(address({ q: "star", sort: "latest", evidence: "second-hand" })).toBe(
			"/communities?evidence=second-hand&q=star",
		);
		expect(address({ q: " ", sort: "match" })).toBe("/communities");
	});

	it("limit the length without cutting a letter in half", () => {
		const { q } = readFilters(new URLSearchParams({ q: "𠮷".repeat(500) }));
		expect(q).toBe("𠮷".repeat(100));
	});

	it.each(["\ud800x", "e\u0301", "a\0b", "\ue000", `${"a".repeat(99)} b`])(
		"settle on an address at once: %j",
		(q) => {
			const once = address({ q });
			expect(listAddress(readFilters(new URL(once, "https://gangseer.example").searchParams))).toBe(
				once,
			);
		},
	);

	it("show each result once across pages", async () => {
		for (let id = 1; id <= 30; id += 1) {
			await add(id, "Same Name");
		}
		const first = await find({ q: "same" });
		const second = await find({ q: "same", page: "2" });
		expect(first.total).toBe(30);
		expect(new Set([...first.communities, ...second.communities].map(({ id }) => id)).size).toBe(
			30,
		);
		expect(await open("/communities?q=same")).toContain('href="/communities?q=same&amp;page=2"');
	});
});

/** The words in the index, as stored. */
function contents(): Promise<D1Result> {
	return db.prepare("SELECT id, hex(block) AS block FROM community_search_data ORDER BY id").all();
}

describe("search index", () => {
	beforeEach(async () => {
		await add(1, "Pixel Harbor", "Old consoles.");
		await run("INSERT INTO games (id, name) VALUES (1, 'Mudlark'), (2, 'Star Ferry')");
		await run("INSERT INTO community_games VALUES (1, 1)");
		await run("INSERT INTO community_tags VALUES (1, 'co-op')");
	});

	it.each([
		["name", "UPDATE communities SET name = 'Tin Lantern'", "harbor", "lantern"],
		["summary", "UPDATE communities SET summary = 'New boards.'", "consoles", "boards"],
		["missing summary", "UPDATE communities SET summary = NULL", "consoles", "harbor"],
		["renamed game", "UPDATE games SET name = 'Goblin Bakery' WHERE id = 1", "mudlark", "goblin"],
		["replaced game", "REPLACE INTO games (id, name) VALUES (1, 'Goblin')", "mudlark", "goblin"],
		["other game", "UPDATE community_games SET game_id = 2", "mudlark", "ferry"],
		["removed game", "DELETE FROM community_games", "mudlark", "harbor"],
		["other tag", "UPDATE community_tags SET tag = 'modding'", "co-op", "modding"],
		["removed tag", "DELETE FROM community_tags", "co-op", "harbor"],
	])("follows a %s", async (_, change, before, after) => {
		expect(await search(before)).toEqual([1]);
		await run(change);
		expect(await search(before)).toEqual([]);
		expect(await search(after)).toEqual([1]);
	});

	it("forgets a deleted community", async () => {
		await db.batch(
			["community_games", "community_tags", "communities"].map((table) =>
				db.prepare(`DELETE FROM ${table}`),
			),
		);
		expect(await db.prepare("SELECT count(*) AS n FROM community_search").first("n")).toBe(0);
	});

	it("isn't written at a reading", async () => {
		const before = (await contents()).results;
		const { meta } = await run(
			`UPDATE communities SET members = 40, posts_total = 500, online = 3, last_post_day = 20000,
				last_checked_at = 1728000000, software = 'phpbb' WHERE id = 1`,
		);
		expect(meta.rows_written).toBe(1);
		await run("UPDATE communities SET name = name, summary = summary");
		expect((await contents()).results).toEqual(before);
	});
});

describe("search and listings that aren't shown", () => {
	it.each(["hidden", "parked", "removed"])("never finds or counts %s ones", async (status) => {
		await add(1, "Lantern One");
		await add(2, "Lantern Two");
		await run("UPDATE communities SET status = ? WHERE id = 2", status);
		const { total, communities } = await find({ q: "lantern" });
		expect(total).toBe(1);
		expect(communities.map(({ id }) => id)).toEqual([1]);
		expect((await find({ q: "lantern two" })).total).toBe(0);
		expect(await searchSecondHand("two")).toEqual([]);
	});

	it("keeps second-hand groups in their own section", async () => {
		await add(1, "Lantern One");
		await run(
			`INSERT INTO communities (id, name, evidence, status) VALUES
				(11, 'Lantern Rumor', 'second-hand', 'listed'), (12, 'Lantern', 'second-hand', 'listed'),
				(13, 'Lantern Hidden', 'second-hand', 'hidden'), (14, 'Lantern Old', 'second-hand', 'listed')`,
		);
		await run(
			`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES (11, 1, 'name', ?1), (12, 1, 'name', ?1 - 5),
				(13, 1, 'name', ?1), (14, 1, 'name', ?1 - 99)`,
			today,
		);
		await run(
			"INSERT INTO settings VALUES ('second_hand_shown_for_days', 50) ON CONFLICT DO UPDATE SET value = 50",
		);
		expect(await search("lantern")).toEqual([1]);
		expect(await searchSecondHand("lantern")).toEqual([12, 11]);
		const body = await open("/communities?q=rumor");
		expect(body).toContain("0 communities");
		expect(body).toContain("Second-hand groups that match are below.");
		expect(body).toContain("Lantern Rumor");
	});
});

describe("search on the page", () => {
	it("has a labeled box that keeps the words, and says how results are sorted", async () => {
		await add(1, "Lantern One");
		const body = await open("/communities?q=lantern");
		expect(body).toContain('<label for="q">Search names, descriptions, games and tags</label>');
		expect(body).toContain('value="lantern"');
		expect(body).toContain("An exact name comes first, then the best match.");
		expect(await open("/communities?q=lantern&sort=members")).toContain(
			"The most members come first.",
		);
		expect(await open("/communities")).not.toContain("Best match");
	});

	it("says which filters are still on when nothing is found, and how to go on", async () => {
		const body = await open("/communities?q=%3Cb%3Ezebra&type=retro&language=de");
		expect(body).toContain("Nothing here matches “<bdi>&lt;b&gt;zebra</bdi>”.");
		expect(body).toContain("Kind: Retro, Language: German.");
		expect(body).toContain('href="/communities?q=%3Cb%3Ezebra"');
		expect(body).toContain('href="/communities?type=retro&amp;language=de"');
	});
});
