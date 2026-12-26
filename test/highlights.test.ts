import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { countVisit, isAutomatic, pickHighlights } from "../src/communities/highlights.ts";
import { deleteTag, findTags, mergeTag } from "../src/review/tags.ts";
import type { HighlightSettings } from "../src/settings.ts";
import { readHighlightSettings } from "../src/settings.ts";
import { saveSettings } from "./made-up.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

/** Obviously made up. The real values are private. */
const settings: HighlightSettings = {
	highlight_days: 9,
	highlight_places: 3,
	highlight_quiet_places: 1,
	highlight_min_listings: 2,
	highlight_listings_weight: 4,
	highlight_visits_weight: 6,
};

function run(...statements: Array<string>): Promise<Array<D1Result>> {
	return db.batch(statements.map((sql) => db.prepare(sql)));
}

async function visits(): Promise<Array<unknown>> {
	return await db.prepare("SELECT day, tag, visits FROM tag_visits ORDER BY day, tag").raw();
}

/** Cached pages would hide changes, so each request has a host of its own. */
let requests = 0;
async function open(path: string, init: RequestInit = {}): Promise<string> {
	requests += 1;
	const response = await exports.default.fetch(
		new Request(`https://highlights-${requests}.example${path}`, {
			headers: { "User-Agent": "Made-up Browser/1.0" },
			redirect: "manual",
			...init,
		}),
	);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await run(
		...["tag_visits", "old_tags", "community_tags", "tags", "communities", "settings"].map(
			(table) => `DELETE FROM ${table}`,
		),
		`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(1, 'https://a.example', 'a.example', 'Pixel Harbor', 'measured', 'listed'),
			(2, 'https://b.example', 'b.example', 'Dice Lantern', 'measured', 'listed'),
			(3, 'https://c.example', 'c.example', 'Tin Parade', 'measured', 'listed')`,
		`INSERT INTO tags (tag, label, group_name) VALUES ('retro', 'Retro', 'Into'),
			('pc', 'PC', 'Played on'), ('mmo', 'Online worlds', 'Genre'), ('racing', 'Racing', 'Genre')`,
		`INSERT INTO community_tags (community_id, tag) VALUES
			(1, 'pc'), (2, 'pc'), (3, 'pc'), (1, 'retro'), (2, 'retro'), (1, 'racing'), (2, 'racing'),
			(3, 'mmo')`,
		"INSERT INTO old_tags VALUES ('oldies', 'retro')",
	);
	await saveSettings(settings);
});

afterEach(() => {
	vi.restoreAllMocks();
});

const tag = (word: string, count: number) => ({
	tag: word,
	label: word.toUpperCase(),
	group: "Any",
	count,
});

const pick = (
	tags: Array<ReturnType<typeof tag>>,
	opened: Record<string, number>,
	day = today,
): Array<string> =>
	pickHighlights(tags, new Map(Object.entries(opened)), settings, day).map((one) => one.tag);

describe("picking tags to point out", () => {
	it("goes by the number of communities and by visits", () => {
		const tags = [tag("a", 10), tag("b", 9), tag("c", 8), tag("d", 3)];
		expect(pick(tags, {}).slice(0, 2)).toEqual(["a", "b"]);
		expect(pick(tags, { d: 50, c: 10 }).slice(0, 2)).toEqual(["d", "c"]);
	});

	it("leaves out tags with too few communities, however often they are opened", () => {
		expect(pick([tag("a", 5), tag("b", 1)], { b: 1000 })).toEqual(["a"]);
		expect(pick([], {})).toEqual([]);
	});

	it("keeps places for tags with few visits, and changes them from day to day", () => {
		const tags = Array.from({ length: 12 }, (_, index) => tag(`t${index}`, 20 - index));
		const opened = Object.fromEntries(tags.map((one, index) => [one.tag, 100 - index]));
		const days = Array.from({ length: 40 }, (_, index) => pick(tags, opened, today + index));
		for (const picked of days) {
			expect(new Set(picked).size).toBe(3);
			expect(picked.slice(0, 2)).toEqual(["t0", "t1"]);
		}
		// The quieter half of the other ten.
		expect(new Set(days.map((picked) => picked[2]))).toEqual(
			new Set(["t7", "t8", "t9", "t10", "t11"]),
		);
		expect(pick(tags, opened)).toEqual(pick(tags, opened));
	});
});

describe("the settings", () => {
	it("switch it off when they are missing, or make no sense", async () => {
		const error = vi.spyOn(console, "error").mockReturnValue();
		expect(await readHighlightSettings(db)).toEqual(settings);
		await saveSettings({ highlight_quiet_places: 4 });
		expect(await readHighlightSettings(db)).toBeUndefined();
		await run("DELETE FROM settings WHERE name = 'highlight_quiet_places'");
		expect(await readHighlightSettings(db)).toBeUndefined();
		expect(error).toHaveBeenCalledTimes(2);
		await run("DELETE FROM settings WHERE name = 'highlight_places'");
		expect(await readHighlightSettings(db)).toBeUndefined();
		expect(error).toHaveBeenCalledTimes(2);
	});
});

describe("counting visits", () => {
	it("adds up by tag and day, also through the old word of a merged tag", async () => {
		await countVisit(db, ["pc", "retro"], today);
		await countVisit(db, ["oldies", "retro", "unknown"], today);
		await countVisit(db, ["pc"], today + 1);
		expect(await visits()).toEqual([
			[today, "pc", 1],
			[today, "retro", 2],
			[today + 1, "pc", 1],
		]);
	});

	it("deletes days that no longer count", async () => {
		await countVisit(db, ["pc"], today - 9);
		await countVisit(db, ["pc"], today - 8);
		await countVisit(db, ["retro"], today);
		expect(await visits()).toEqual([
			[today - 8, "pc", 1],
			[today, "retro", 1],
		]);
	});

	it("doesn't happen without the setting", async () => {
		await run("DELETE FROM settings WHERE name = 'highlight_days'");
		await countVisit(db, ["pc"], today);
		expect(await visits()).toEqual([]);
		expect((await findTags(db)).map((tag) => tag.visits)).toEqual([null, null, null, null]);
	});

	it("happens when someone opens the first page of a tag's list", async () => {
		await open("/communities?tag=pc&tag=retro");
		await vi.waitFor(async () => {
			expect(await visits()).toEqual([
				[today, "pc", 1],
				[today, "retro", 1],
			]);
		});
	});

	it("leaves out other pages and requests, and programs", async () => {
		await open("/communities");
		await open("/communities/1");
		await open("/communities?tag=pc", { method: "HEAD" });
		await open("/communities?tag=pc", { headers: { "User-Agent": "ExampleBot/2.0" } });
		await open("/communities?tag=PC");
		// This one counts, so that the others had their time.
		await open("/communities?tag=racing");
		await vi.waitFor(async () => {
			expect(await visits()).toEqual([[today, "racing", 1]]);
		});
	});

	it.each([
		[{}, true],
		[{ "User-Agent": "Mozilla/5.0 (compatible; Examplebot/2.1)" }, true],
		[{ "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/150.0" }, false],
		[{ "User-Agent": "Mozilla/5.0", "Sec-Purpose": "prefetch;prerender" }, true],
	])("knows a program by %j", (headers, expected) => {
		expect(isAutomatic(new Request("https://a.example", { headers }))).toBe(expected);
	});
});

describe("tags in the review area", () => {
	it("add up their visits when they are merged, and lose them when deleted", async () => {
		await countVisit(db, ["pc", "retro"], today);
		await countVisit(db, ["retro"], today - 1);
		await mergeTag(db, "retro", "pc");
		expect(await visits()).toEqual([
			[today - 1, "pc", 1],
			[today, "pc", 2],
		]);
		const found = await findTags(db);
		expect(found.find(({ tag }) => tag === "pc")?.visits).toBe(3);
		expect(found.find(({ tag }) => tag === "mmo")?.visits).toBe(0);
		await deleteTag(db, "pc");
		expect(await visits()).toEqual([]);
	});
});

describe("the list", () => {
	it("points out tags while nothing is filtered", async () => {
		const whole = await open("/communities");
		expect(whole).toContain("Worth a look");
		expect(whole.split("Worth a look")[1]?.split("</ul>")[0]).toContain(
			'href="/communities?tag=pc">PC</a>',
		);
		// Only one community has it.
		expect(whole.split("Worth a look")[1]?.split("</ul>")[0]).not.toContain("tag=mmo");
		for (const path of ["?tag=pc", "?evidence=second-hand", "?q=tin"]) {
			expect(await open(`/communities${path}`)).not.toContain("Worth a look");
		}
	});

	it("points out nothing while that is off", async () => {
		await saveSettings({ highlight_places: 0 });
		expect(await open("/communities")).not.toContain("Worth a look");
	});
});
