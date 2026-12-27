import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { findFilterOptions } from "../src/communities/filter-options.ts";
import { findTagChoices } from "../src/communities/tag-choices.ts";
import { readFilters } from "../src/communities/filters.ts";
import { findCommunities } from "../src/communities/query.ts";
import { findSecondHandGroup, findSecondHandGroups } from "../src/communities/second-hand.ts";
import { list, undo } from "../src/review/decide.ts";
import { oneFind } from "../src/review/queue.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

/** The made-up sources. */
const open = 1;
const quiet = 2;
const closed = 3;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function rows(sql: string): Promise<Array<unknown>> {
	return (await db.prepare(sql).raw()).map((row) => (row.length === 1 ? row[0] : row));
}

function record(id: number, detail: string, source: number): Promise<D1Result> {
	return run(
		`INSERT INTO detail_sources (community_id, detail, source_id) VALUES (?, ?, ?)
		ON CONFLICT DO UPDATE SET source_id = excluded.source_id`,
		id,
		detail,
		source,
	);
}

function setDisplay(source: number, canDisplay: 0 | 1): Promise<D1Result> {
	return run("UPDATE sources SET can_display = ? WHERE id = ?", canDisplay, source);
}

/** Cached pages would hide changes, so each request has an address of its own. */
let requests = 0;
async function page(path: string): Promise<{ status: number; body: string }> {
	requests += 1;
	const response = await exports.default.fetch(
		new Request(`https://test-${requests}.gangseer.example${path}`, { redirect: "manual" }),
	);
	return { status: response.status, body: (await response.text()).replaceAll(/\s+/g, " ") };
}

async function ids(query: string): Promise<Array<number>> {
	const filters = readFilters(new URLSearchParams(query));
	const [measured, heard] = await Promise.all([
		findCommunities(db, filters, today),
		findSecondHandGroups(db, filters, today, 25),
	]);
	return [...measured.communities, ...heard.groups].map(({ id }) => id).toSorted((a, b) => a - b);
}

/** The measured listings that match, in the order of the page. */
async function search(q: string): Promise<Array<number>> {
	const filters = readFilters(new URLSearchParams({ q }));
	return (await findCommunities(db, filters, today)).communities.map(({ id }) => id);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"looks",
		"decisions",
		"candidates",
		"detail_sources",
		"community_tags",
		"community_games",
		"games",
		"community_links",
		"mentions",
		"communities",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run("INSERT INTO settings VALUES ('second_hand_shown_for_days', 1000)");
	await run(`INSERT INTO sources (id, name, license, license_url, credit_text, can_display) VALUES
		(${open}, 'Open list', 'Moon License', 'https://moon.example/license', 'Data from the Open list', 1),
		(${quiet}, 'Quiet list', NULL, NULL, NULL, 1),
		(${closed}, 'Closed list', NULL, NULL, 'Credit of the closed list', 0)`);
	await run(`INSERT INTO communities
		(id, url, url_key, name, summary, type, language, region, evidence, status, members) VALUES
		(1, 'https://harbor.example/', 'harbor.example', 'Pixel Harbor', 'Old zeppelins',
			'retro', 'de', 'AT', 'measured', 'listed', 40),
		(2, 'https://dice.example/', 'dice.example', 'Dice Lantern', 'Board nights',
			'genre', 'en', 'NZ', 'measured', 'listed', 50),
		(3, NULL, NULL, 'Moonlit Raiders', 'Whispers', 'clan', 'fr', 'BE', 'second-hand', 'listed', NULL)`);
	await run(
		"INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES (3, 2, 'name', ?)",
		today,
	);
	await run("INSERT INTO games (id, name) VALUES (1, 'Mudlark'), (2, 'Star Ferry')");
	await run("INSERT INTO community_games (community_id, game_id) VALUES (1, 1), (1, 2)");
	await run("INSERT INTO community_tags (community_id, tag) VALUES (1, 'co-op'), (1, 'modding')");
});

describe("the rules of a source", () => {
	it("are careful until someone says otherwise", async () => {
		await run("INSERT INTO sources (name) VALUES ('New list')");
		expect(
			await rows("SELECT can_display, can_resell FROM sources WHERE name = 'New list'"),
		).toEqual([[0, 0]]);
	});

	it.each(["javascript:alert(1)", "ftp://moon.example", "moon.example", "https://"])(
		"refuse a license at %s",
		async (address) => {
			await expect(run("UPDATE sources SET license_url = ?", address)).rejects.toThrow("CHECK");
		},
	);
});

describe("a detail without a recorded source", () => {
	it("is shown without a credit", async () => {
		const { status, body } = await page("/communities/1");
		expect(status).toBe(200);
		expect(body).toContain("Old zeppelins");
		expect(body).not.toContain("Credits");
		expect((await page("/communities")).body).not.toContain("Credits");
	});
});

describe("credits", () => {
	const credit = "Data from the Open list";
	const license = '<a href="https://moon.example/license" rel="license nofollow noopener">';

	it.each(["address", "name", "summary", "type", "language", "region", "games", "tags"])(
		"are on the page and in the list for a sourced detail: %s",
		async (detail) => {
			await record(1, detail, open);
			for (const path of ["/communities/1", "/communities"]) {
				const { body } = await page(path);
				expect(body).toContain(credit);
				expect(body).toContain(`${license}Moon License</a>`);
			}
			expect((await page("/communities/2")).body).not.toContain(credit);
			expect((await page("/communities?region=JP")).body).not.toContain(credit);
		},
	);

	it("are for the source of a link, on the page that shows the link", async () => {
		await run(
			"INSERT INTO community_links (community_id, url, kind, source_id) VALUES (1, 'https://wiki.harbor.example', 'wiki', ?)",
			open,
		);
		expect((await page("/communities/1")).body).toContain(credit);
		expect((await page("/communities")).body).not.toContain(credit);
	});

	it("are given once for each source, however many facts came from it", async () => {
		await record(1, "name", open);
		await record(1, "summary", open);
		await record(2, "name", open);
		await record(3, "name", open);
		for (const path of ["/communities", "/communities/1", "/communities/2", "/communities/3"]) {
			const { body } = await page(path);
			expect(body.split(credit), path).toHaveLength(2);
		}
	});

	it("are with second-hand groups wherever those are", async () => {
		await record(3, "summary", open);
		for (const path of [
			"/communities/3",
			"/communities/2", // It mentioned the group.
			"/communities",
			"/communities?evidence=second-hand",
		]) {
			expect((await page(path)).body, path).toContain(credit);
		}
	});

	it("are for the source of a mention, and of the name of who mentioned it", async () => {
		await run("UPDATE mentions SET source_id = ?", open);
		expect((await page("/communities/3")).body).toContain(credit);
		await run("UPDATE mentions SET source_id = NULL");
		expect((await page("/communities/3")).body).not.toContain(credit);
		await record(2, "name", open);
		expect((await page("/communities/3")).body).toContain(credit);
		expect((await page("/communities?evidence=second-hand")).body).toContain(credit);
	});

	it("are left out when a source asks for none", async () => {
		await record(1, "name", quiet);
		expect((await page("/communities/1")).body).not.toContain("Credits");
	});

	it("name a license that has no link", async () => {
		await run("UPDATE sources SET license_url = NULL");
		await record(1, "name", open);
		expect((await page("/communities/1")).body).toContain(`${credit} (Moon License)`);
	});

	it("link the words that the source asks to link", async () => {
		await run(
			"UPDATE sources SET credit_text = ?",
			"From [Moon & Co](https://moon.example/?a=1&b=2), by [volunteers](https://moon.example/join).",
		);
		await record(1, "name", open);
		expect((await page("/communities/1")).body).toContain(
			'From <a href="https://moon.example/?a=1&amp;b=2" rel="nofollow noopener">Moon &amp; Co</a>, ' +
				'by <a href="https://moon.example/join" rel="nofollow noopener">volunteers</a>.',
		);
	});

	it.each(["[a](javascript:alert`1`)", "[a](/about)", "[a] (https://moon.example/)", "[](x)"])(
		"show %s as it is written",
		async (text) => {
			await run("UPDATE sources SET credit_text = ?", text);
			await record(1, "name", open);
			expect((await page("/communities/1")).body).toContain(`<p class="quiet">${text}`);
		},
	);

	it("can't add markup in a link", async () => {
		await run(
			"UPDATE sources SET credit_text = ?",
			'[<script>x</script>](https://moon.example/"><script>)',
		);
		await record(1, "name", open);
		const { body } = await page("/communities/1");
		expect(body).toContain("&lt;script&gt;x");
		expect(body).not.toContain("<script>");
	});

	it("can't add markup", async () => {
		await run(
			"UPDATE sources SET credit_text = ?1, license = ?1, license_url = ?2 WHERE id = 1",
			"<script>alert(1)</script>",
			'https://moon.example/"><script>',
		);
		await record(1, "name", open);
		await record(3, "name", open);
		for (const path of ["/communities", "/communities/1", "/communities/3"]) {
			const { body } = await page(path);
			expect(body).toContain("&lt;script&gt;alert(1)");
			expect(body).not.toContain("<script>");
		}
	});
});

/** Each detail with its text on pages, and a filter or search that would give it away. */
const facts = [
	["summary", "Old zeppelins", "q=zeppelins"],
	["language", "German, Austria", "language=de"],
	["region", ", Austria", "region=AT"],
	["games", "Mudlark", "game=Mudlark"],
	["games", "Mudlark", "q=mudlark"],
	["tags", "modding", "tag=modding"],
	["tags", "modding", "q=modding"],
] as const;

/** The type is on no page, but the rules hold for it too. */
const details = ["type", ...facts.map(([detail]) => detail)];

describe("a source that is not for display", () => {
	it.each(facts)("keeps its %s (%s) off pages and out of %s", async (detail, text, query) => {
		const before = (await page("/communities/1")).body;
		expect(before).toContain(text);
		expect(await ids(query)).toEqual([1]);

		await record(1, detail, closed);
		const { status, body } = await page("/communities/1");
		expect(status).toBe(200);
		expect(body).not.toContain(text);
		expect(body).not.toContain("closed list");
		expect(await ids(query)).toEqual([]);
		// The listing itself stays, and so does everything else about it.
		expect(await ids("q=pixel+harbor")).toEqual([1]);

		await setDisplay(closed, 1);
		expect((await page("/communities/1")).body).toContain(text);
		expect(await ids(query)).toEqual([1]);
	});

	it("takes its facts with it when the rule changes later", async () => {
		for (const detail of details) {
			await record(1, detail, quiet);
		}
		const all = `SELECT type, language, region, summary, (SELECT count(*) FROM community_games),
			(SELECT count(*) FROM community_tags) FROM communities WHERE id = 1`;
		const before = await rows(all);
		await setDisplay(quiet, 0);
		expect(await rows(all)).toEqual([[null, null, null, null, 0, 0]]);
		await setDisplay(quiet, 1);
		expect(await rows(all)).toEqual(before);
		expect(await rows("SELECT kept FROM detail_sources WHERE kept IS NOT NULL")).toEqual([]);
	});

	it("adds nothing to the choices for the filters", async () => {
		await run("INSERT OR IGNORE INTO tags VALUES ('modding', 'Modding', 'Into')");
		const offered = async (): Promise<Array<string>> => {
			const choices = await findTagChoices(db, readFilters(new URLSearchParams()), today);
			return choices.offered.map(({ tag }) => tag);
		};
		expect(await offered()).toEqual(["modding"]);
		for (const detail of ["language", "region", "tags"]) {
			await record(1, detail, closed);
		}
		const { languages, regions } = await findFilterOptions(db, today);
		expect(languages.toSorted()).toEqual(["en", "fr"]);
		expect(regions.toSorted()).toEqual(["BE", "NZ"]);
		expect(await offered()).toEqual([]);
	});

	it("doesn't move a listing up in a search", async () => {
		await run("UPDATE communities SET name = 'Dice Lantern Harbor' WHERE id = 2");
		await run("UPDATE communities SET summary = NULL");
		const fair = await search("harbor");
		const last = fair[1];
		await run("UPDATE communities SET summary = 'Harbor, harbor, harbor' WHERE id = ?", last);
		expect(await search("harbor")).toEqual([last, fair[0]]);
		await record(last ?? 0, "summary", closed);
		expect(await search("harbor")).toEqual(fair);
	});

	it.each(["address", "name"])("leaves out the whole listing for its %s", async (detail) => {
		await record(1, detail, closed);
		await record(3, detail, closed);
		for (const id of [1, 3]) {
			expect((await page(`/communities/${id}`)).status).toBe(404);
		}
		expect(await ids("")).toEqual([2]);
		expect(await ids("q=harbor")).toEqual([]);
		expect((await page("/communities/2")).body).not.toContain("Moonlit");
		expect(await findFilterOptions(db, today)).toMatchObject({ languages: ["en"] });

		await record(1, detail, open);
		expect(await ids("q=harbor")).toEqual([1]);
	});

	it("can't be evidence for a second-hand group", async () => {
		await run("UPDATE mentions SET source_id = ?", closed);
		expect(await findSecondHandGroup(db, 3, today)).toBeNull();
		expect(await ids("evidence=second-hand")).not.toContain(3);

		await run(
			`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES (3, 1, 'name', ?)`,
			today - 5,
		);
		const group = await findSecondHandGroup(db, 3, today);
		expect(group?.mentions.map(({ id }) => id)).toEqual([1]);
		expect((await page("/communities")).body).not.toContain("and others");
	});

	it("can't get a new value without a new source", async () => {
		for (const detail of details) {
			await record(1, detail, closed);
		}
		for (const change of [
			"UPDATE communities SET summary = 'Slipped in' WHERE id = 1",
			"UPDATE communities SET type = 'lan' WHERE id = 1",
			"UPDATE communities SET language = 'nl' WHERE id = 1",
			"UPDATE communities SET region = 'NL' WHERE id = 1",
			"INSERT INTO community_games (community_id, game_id) VALUES (1, 1)",
			"INSERT INTO community_tags (community_id, tag) VALUES (1, 'slipped-in')",
		]) {
			await expect(run(change), change).rejects.toThrow("Record the new source");
		}
		await record(1, "summary", quiet);
		await run("UPDATE communities SET summary = 'Ours' WHERE id = 1");
		expect(await rows("SELECT summary FROM communities WHERE id = 1")).toEqual(["Ours"]);
	});

	it("doesn't get in the way of a reading", async () => {
		await record(1, "summary", closed);
		const { meta } = await run(
			"UPDATE communities SET members = 41, last_checked_at = 1 WHERE id = 1",
		);
		expect(meta.rows_written).toBe(1);
	});
});

function find(source: number, url: string | null = "https://tin.example/"): Promise<D1Result> {
	return run(
		`INSERT INTO candidates (id, url, url_key, name, source_id, found_from)
		VALUES (1, ?1, iif(?1 IS NULL, NULL, 'tin.example'), 'Tin Lantern', ?2, 2)`,
		url,
		source,
	);
}

async function startingName(): Promise<string | undefined> {
	return (await oneFind(db, 1))?.details.name;
}

async function undoLatest(): Promise<void> {
	const made = await db.prepare("SELECT max(id) AS id FROM decisions").first<number>("id");
	expect(await undo(db, made ?? 0)).toBe(true);
}

describe("the review queue", () => {
	const details = {
		name: "Tin Lantern",
		summary: "Ours",
		type: null,
		language: "en",
		region: null,
		tags: [],
	};

	const recorded = `SELECT detail, sources.name FROM detail_sources
		JOIN sources ON sources.id = source_id
		JOIN communities ON communities.id = community_id
		WHERE url_key = 'tin.example' ORDER BY detail`;

	it("keeps the find's source for what came with it, and the reviewer's for the rest", async () => {
		await find(open);
		expect(await startingName()).toBe("Tin Lantern");
		expect(await list(db, [{ id: 1, visit: false, details }], "approved")).toBe(true);
		expect(await rows(recorded)).toEqual([
			["address", "Open list"],
			["language", "Reviewer"],
			["name", "Open list"],
			["summary", "Reviewer"],
		]);
	});

	it("records a name that the reviewer changed as the reviewer's", async () => {
		await find(open);
		await list(
			db,
			[{ id: 1, visit: false, details: { ...details, name: "The Tin Lantern" } }],
			"approved",
		);
		expect(await rows(recorded)).toContainEqual(["name", "Reviewer"]);
	});

	it("keeps the source of what stays the same when a find is approved again", async () => {
		await find(open);
		await list(db, [{ id: 1, visit: false, details }], "approved");
		await run("UPDATE detail_sources SET source_id = ? WHERE detail = 'language'", quiet);
		await undoLatest();
		await list(
			db,
			[{ id: 1, visit: false, details: { ...details, summary: "Changed" } }],
			"approved",
		);
		expect(await rows(recorded)).toEqual([
			["address", "Open list"],
			["language", "Quiet list"],
			["name", "Open list"],
			["summary", "Reviewer"],
		]);
	});

	const save = async (tags: Array<string>): Promise<void> => {
		const saved = { ...details, tags };
		expect(await list(db, [{ id: 1, visit: false, details: saved }], "approved")).toBe(true);
	};

	it("records the source of tags only when they change", async () => {
		const tagsOf = `SELECT tag FROM community_tags JOIN communities ON id = community_id
			WHERE url_key = 'tin.example' ORDER BY tag`;
		await find(open);
		await save(["pc", "retro"]);
		expect(await rows(recorded)).toContainEqual(["tags", "Reviewer"]);

		await run("UPDATE detail_sources SET source_id = ? WHERE detail = 'tags'", quiet);
		await undoLatest();
		await save(["pc", "retro"]);
		expect(await rows(recorded)).toContainEqual(["tags", "Quiet list"]);

		// Withheld tags look empty to the reviewer. Leaving them so keeps them for later.
		await run("UPDATE detail_sources SET source_id = ? WHERE detail = 'tags'", closed);
		await undoLatest();
		await save([]);
		expect(await rows(recorded)).toContainEqual(["tags", "Closed list"]);
		expect(await rows(tagsOf)).toEqual([]);
		await undoLatest();
		await save(["cozy"]);
		expect(await rows(recorded)).toContainEqual(["tags", "Reviewer"]);
		expect(await rows(tagsOf)).toEqual(["cozy"]);
	});

	it("takes nothing from a source that is not for display", async () => {
		await find(closed);
		expect(await startingName()).toBe("tin.example");
		expect(await list(db, [{ id: 1, visit: false, details }], "approved")).toBe(true);
		expect(await rows(recorded)).toEqual([
			["address", "Reviewer"],
			["language", "Reviewer"],
			["name", "Reviewer"],
			["summary", "Reviewer"],
		]);
		expect(await ids("q=tin")).toHaveLength(1);
		// Where it came from is still known.
		expect(await rows("SELECT source_id FROM candidates")).toEqual([closed]);
	});

	it("doesn't approve a group whose only mention is from such a source", async () => {
		await find(closed, null);
		expect(await list(db, [{ id: 1, visit: false, details }], "approved")).toBe(false);
		expect(await list(db, [{ id: 1, visit: false, details }], "parked")).toBe(true);
	});

	it("records where a mention came from", async () => {
		await find(open, null);
		expect(await list(db, [{ id: 1, visit: false, details }], "approved")).toBe(true);
		expect(await rows("SELECT source_id FROM mentions WHERE community_id > 3")).toEqual([open]);
	});

	it("can replace details that are withheld by now", async () => {
		await find(open);
		await list(db, [{ id: 1, visit: false, details }], "approved");
		await run("UPDATE detail_sources SET source_id = ? WHERE detail = 'summary'", quiet);
		await setDisplay(quiet, 0);
		await setDisplay(open, 0);
		expect(await ids("q=tin")).toEqual([]);
		await undoLatest();
		expect(await startingName()).toBe("tin.example");
		expect(
			await list(
				db,
				[{ id: 1, visit: false, details: { ...details, summary: "New words" } }],
				"approved",
			),
		).toBe(true);
		expect(await rows(recorded)).toEqual([
			["address", "Reviewer"],
			["language", "Reviewer"],
			["name", "Reviewer"],
			["summary", "Reviewer"],
		]);
		expect(await ids("q=new+words")).toHaveLength(1);
	});
});
