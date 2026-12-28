import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { listAddress, maxTags, readFilters } from "../src/communities/filters.ts";
import { findCommunities } from "../src/communities/query.ts";
import { findTagChoices } from "../src/communities/tag-choices.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

function run(...statements: Array<string>): Promise<Array<D1Result>> {
	return db.batch(statements.map((sql) => db.prepare(sql)));
}

const read = (query: string): ReturnType<typeof readFilters> =>
	readFilters(new URLSearchParams(query));

async function ids(query: string): Promise<Array<number>> {
	const { communities } = await findCommunities(db, read(query), today);
	return communities.map(({ id }) => id).toSorted((a, b) => a - b);
}

/** Each offered tag with the number of listings it leaves. */
async function offered(query: string): Promise<Array<string>> {
	const choices = await findTagChoices(db, read(query), today);
	return choices.offered.map(({ tag, count }) => `${tag} ${count}`);
}

/** Cached pages would hide changes, so each request has an address of its own. */
let requests = 0;
async function open(path: string): Promise<string> {
	requests += 1;
	const response = await exports.default.fetch(
		new Request(`https://tags-${requests}.gangseer.example${path}`, { redirect: "manual" }),
	);
	expect(response.status).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await run(
		...[
			"start_tags",
			"old_tags",
			"community_tags",
			"tags",
			"mentions",
			"communities",
			"settings",
		].map((table) => `DELETE FROM ${table}`),
		"INSERT INTO settings VALUES ('second_hand_shown_for_days', 100)",
		`INSERT INTO communities (id, url, url_key, name, evidence, status, language) VALUES
			(1, 'https://a.example', 'a.example', 'Pixel Harbor', 'measured', 'listed', 'en'),
			(2, 'https://b.example', 'b.example', 'Dice Lantern', 'measured', 'listed', 'de'),
			(3, 'https://c.example', 'c.example', 'Tin Parade', 'measured', 'listed', 'en'),
			(4, 'https://d.example', 'd.example', 'Hidden Mole', 'measured', 'hidden', 'en'),
			(5, NULL, NULL, 'Moonlit Raiders', 'second-hand', 'listed', 'en')`,
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
			VALUES (5, 1, 'name', ${today})`,
		`INSERT INTO tags (tag, label, group_name) VALUES
			('retro', 'Retro', 'Into'), ('pc', 'PC', 'Played on'), ('xbox', 'Xbox', 'Played on'),
			('mmo', 'Online worlds', 'Genre'), ('racing', 'Racing', 'Genre'), ('fighting', 'Fighting', 'Genre')`,
		`INSERT INTO community_tags (community_id, tag) VALUES (1, 'retro'), (1, 'pc'), (1, 'racing'),
			(2, 'retro'), (2, 'pc'), (3, 'pc'), (3, 'mmo'), (4, 'xbox'), (5, 'retro'), (5, 'fighting')`,
	);
});

describe("tags in the address", () => {
	it("have one order, without repeats or words that can't be tags", () => {
		expect(listAddress(read("tag=retro&tag=PC&tag=retro&tag=&tag=%3Cb%3E&tag=a+b"))).toBe(
			"/communities?tag=pc&tag=retro",
		);
	});

	it("are limited, because every combination is a list of its own", () => {
		const many = Array.from({ length: maxTags + 3 }, (_, index) => `tag=t${index}`).join("&");
		expect(read(many).tags).toHaveLength(maxTags);
	});

	it.each([
		["retro", "/communities?tag=retro"],
		["web-games", "/communities?tag=browser"],
		["lan", "/communities?tag=in-person"],
		["genre", "/communities"],
		["regional", "/communities"],
		["audience", "/communities"],
		["clan", "/communities"],
	])("replace the old kind %s", (type, address) => {
		expect(listAddress(read(`type=${type}`))).toBe(address);
	});

	it("join the other filters of an old link", async () => {
		const response = await exports.default.fetch(
			new Request("https://gangseer.example/communities?type=retro&language=de&tag=pc", {
				redirect: "manual",
			}),
		);
		expect(response.headers.get("Location")).toBe("/communities?language=de&tag=pc&tag=retro");
	});
});

describe("a list with tags", () => {
	it("has only the communities with all of them", async () => {
		expect(await ids("tag=pc")).toEqual([1, 2, 3]);
		expect(await ids("tag=pc&tag=retro")).toEqual([1, 2]);
		expect(await ids("tag=pc&tag=racing&tag=retro")).toEqual([1]);
		expect(await ids("tag=mmo&tag=retro")).toEqual([]);
	});

	it("follows tags that were merged", async () => {
		await run("INSERT INTO old_tags VALUES ('old-games', 'retro')");
		expect(await ids("tag=old-games&tag=pc")).toEqual([1, 2]);
		const { chosen, offered: others } = await findTagChoices(db, read("tag=old-games"), today);
		expect(chosen).toEqual([{ tag: "old-games", label: "Retro" }]);
		expect(others.map(({ tag }) => tag)).toEqual(["racing", "pc"]);
	});
});

describe("offered tags", () => {
	it("count what each would leave, and leave out the rest", async () => {
		// Groups with the most tags come first, then the most common tags. Nothing shown has Xbox.
		expect(await offered("")).toEqual(["mmo 1", "racing 1", "pc 3", "retro 2"]);
		expect(await offered("tag=retro")).toEqual(["racing 1", "pc 2"]);
		expect(await offered("tag=pc&tag=racing&tag=retro")).toEqual([]);
	});

	it("follow the other filters, a search and the second-hand switch", async () => {
		expect(await offered("language=de")).toEqual(["pc 1", "retro 1"]);
		expect(await offered("q=parade")).toEqual(["mmo 1", "pc 1"]);
		expect(await offered("q=%21")).toEqual([]);
		expect(await offered("evidence=second-hand")).toEqual(["fighting 1", "retro 1"]);
		expect(await offered("evidence=second-hand&q=moonlit&tag=retro")).toEqual(["fighting 1"]);
	});

	it("always find as many as they say", async () => {
		for (const query of ["", "tag=pc", "language=en", "q=pixel"]) {
			const { offered: tags } = await findTagChoices(db, read(query), today);
			expect(tags.length).toBeGreaterThan(0);
			for (const { tag, count } of tags) {
				expect(await ids(`${query}&tag=${tag}`), `${query} ${tag}`).toHaveLength(count);
			}
		}
	});
});

describe("search", () => {
	it("finds tags by the name that people read, and by the word in addresses", async () => {
		expect(await ids("q=online+worlds")).toEqual([3]);
		expect(await ids("q=mmo")).toEqual([3]);
	});

	it("follows a new name, and names in other scripts", async () => {
		await run("UPDATE tags SET label = '格闘ゲーム' WHERE tag = 'racing'");
		expect(await ids("q=%E6%A0%BC%E9%97%98")).toEqual([1]);
		expect(await ids("q=racing+pixel")).toEqual([1]);
		await run("UPDATE tags SET label = 'Giant realms' WHERE tag = 'mmo'");
		expect(await ids("q=giant")).toEqual([3]);
		expect(await ids("q=worlds")).toEqual([]);
	});

	it("finds a tag that got its name after listings had it", async () => {
		await run("INSERT INTO community_tags VALUES (2, 'dice')");
		expect(await ids("q=boards")).toEqual([]);
		await run("INSERT INTO tags VALUES ('dice', 'Boards and cards', 'Genre')");
		expect(await ids("q=boards")).toEqual([2]);
	});
});

describe("the page", () => {
	it("links to each narrower list, and takes off each chosen tag by itself", async () => {
		const body = await open("/communities?language=en&tag=pc&tag=retro");
		expect(body).toMatch(
			/href="\/communities\?language=en&amp;tag=pc&amp;tag=racing&amp;tag=retro"\s*>Racing/,
		);
		expect(body).toMatch(/href="\/communities\?language=en&amp;tag=retro" aria-label="Remove PC"/);
		expect(body).toMatch(/href="\/communities\?language=en&amp;tag=pc" aria-label="Remove Retro"/);
		expect(body).toContain("<title>PC, Retro - Communities - Gangseer</title>");
	});

	it("keeps the tags and the game in a new search", async () => {
		const body = await open("/communities?game=Mudlark&tag=pc");
		expect(body).toContain('<input type="hidden" name="tag" value="pc" />');
		expect(body).toContain('<input type="hidden" name="game" value="Mudlark" />');
		expect(body).toContain('aria-label="Remove Game: Mudlark"');
		expect(body).not.toContain("<datalist");
	});

	it("switches to second-hand groups with the same tags", async () => {
		const body = await open("/communities?tag=retro");
		expect(body).toContain('href="/communities?evidence=second-hand&amp;tag=retro"');
	});

	it("shows the tags of each listing, measured or not", async () => {
		const body = await open("/communities");
		const chips = [...body.matchAll(/<ul class="chips"[^>]*>(.*?)<\/ul>/gs)].map(([, list = ""]) =>
			[...list.matchAll(/href="([^"]*)"\s*><bdi>([^<]*)</g)].map(([, href, label]) => [
				label,
				href,
			]),
		);
		// Each starts a list of its own, whatever this one is limited to.
		expect(chips).toContainEqual([
			["PC", "/communities?tag=pc"],
			["Racing", "/communities?tag=racing"],
			["Retro", "/communities?tag=retro"],
		]);
		expect(chips).toContainEqual([
			["Fighting", "/communities?tag=fighting"],
			["Retro", "/communities?tag=retro"],
		]);
		expect(await open("/communities?q=zebra&language=en&tag=retro")).not.toMatch(
			/<ul class="chips"[^>]*>(?:(?!<\/ul>).)*(?:language|q)=/s,
		);
		expect(body).not.toContain("Kind unknown");
	});

	it("lets storefronts find their tag", async () => {
		expect(await open("/communities")).toMatch(/href="\/communities\?tag=retro" data-kind="retro"/);
		// Fighting has a storefront too, and mmo has none.
		const home = await open("/");
		expect(home).toMatch(/href="\/communities\?tag=fighting" data-kind="clan"/);
		expect(home).toMatch(/href="\/communities\?tag=mmo"\s*>/);
	});

	it("escapes the names of tags and groups", async () => {
		await run("UPDATE tags SET label = '<script>x', group_name = '<script>y' WHERE tag = 'pc'");
		for (const path of [
			"/",
			"/communities",
			"/communities?tag=pc",
			"/communities?q=zebra&tag=pc",
		]) {
			expect(await open(path)).not.toMatch(/<script>/);
		}
	});
});

/** What a group shows right away and what is behind its button. */
async function group(path: string, name: string): Promise<{ shown: string; hidden: string }> {
	const body = await open(path);
	const own = body.split(`<h3>${name}</h3>`)[1]?.split(/<h3>|<\/nav>/)[0] ?? "";
	const [shown = "", hidden = ""] = own.split("<details");
	return { shown, hidden };
}

describe("tags that few listings have", () => {
	const setting = "INSERT INTO settings VALUES ('tag_min_listings', 2)";

	it("are behind a button when their group has several", async () => {
		await run(setting, "INSERT INTO community_tags VALUES (3, 'fighting'), (1, 'mmo')");
		// Online worlds and Fighting have two listings now, and Racing alone stays visible.
		const alone = await group("/communities", "Genre");
		expect(alone.shown).toContain("Racing");
		expect(alone.hidden).toBe("");

		await run("DELETE FROM community_tags WHERE community_id = 1 AND tag = 'mmo'");
		const several = await group("/communities", "Genre");
		expect(several.shown).toContain("Fighting");
		expect(several.shown).not.toContain("Racing");
		expect(several.hidden).toContain('2 more<span class="sr-only"> tags: Genre</span>');
		expect(several.hidden).toContain('href="/communities?tag=racing"');
		expect(several.hidden).toContain("Online worlds");
	});

	it("go by the whole site, so that filtering hides no others", async () => {
		await run(setting);
		// Both leave one community in German, but have more on the whole site.
		expect(await group("/communities?language=de", "Played on")).toMatchObject({ hidden: "" });
		expect((await group("/communities?language=de", "Into")).shown).toContain("Retro");
	});

	it("are shown when picked", async () => {
		await run(setting);
		const { shown } = await group("/communities?tag=racing", "Chosen");
		expect(shown).toContain('aria-label="Remove Racing"');
	});

	it("are all shown without the setting", async () => {
		const { shown, hidden } = await group("/communities", "Genre");
		expect(shown).toContain("Racing");
		expect(shown).toContain("Online worlds");
		expect(hidden).toBe("");
	});
});
