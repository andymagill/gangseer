import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, inject, it, vi } from "vite-plus/test";
import { nameAfterGroups } from "../src/communities/group-names.ts";
import { giveSlugs } from "../src/communities/slugs.ts";

const db = env.DB;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function names(table: string): Promise<Array<unknown>> {
	const { results } = await db
		.prepare(`SELECT name FROM ${table} ORDER BY id`)
		.all<{ name: unknown }>();
	return results.map(({ name }) => name);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	vi.restoreAllMocks();
	await db.batch(
		["candidates", "detail_sources", "communities", "sources"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
	await run(`INSERT INTO sources (id, name, can_display) VALUES
		(1, 'Made-up directory', 1), (2, 'Reviewer', 1), (3, 'Private', 0)`);
	await run(`INSERT INTO communities (id, url, url_key, name, evidence, status, slug) VALUES
		(1, 'https://tin.example/', 'tin.example', 'Tin Lantern Forums', 'measured', 'listed', 'tin-lantern-forums'),
		(2, 'https://copper.example/', 'copper.example', 'Copper Kettle - Board', 'measured', 'hidden', NULL),
		(3, 'https://pewter.example/', 'pewter.example', 'Pewter Studios Forum', 'measured', 'listed', NULL),
		(4, 'https://brass.example/', 'brass.example', 'The Forums', 'measured', 'listed', NULL),
		(5, 'https://fog.example/', 'fog.example', 'Foggy Compass Forum', 'measured', 'listed', NULL),
		(6, 'https://iron.example/', 'iron.example', 'Iron Bell', 'measured', 'listed', NULL),
		(7, 'https://shade.example/', 'shade.example', 'Lamp Shade BBS', 'measured', 'listed', NULL),
		(8, 'https://discord.gg/kettle', 'discord.gg/kettle', 'Tin Kettle: Discord', 'measured', 'listed', NULL),
		(9, 'https://lantern.example/', 'lantern.example', 'Lantern Forums', 'measured', 'listed', NULL)`);
	// The reviewer typed one name, and another came from a source that may not be displayed.
	await run(`INSERT INTO detail_sources (community_id, detail, source_id) VALUES
		(3, 'name', 2), (5, 'name', 3)`);
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id, decision, decided_at) VALUES
		(1, 'https://lamp.example/', 'lamp.example', 'Lamp Post Forums', 1, 'pending', NULL),
		(2, 'https://spoon.example/', 'spoon.example', 'Spoon Forums', 1, 'rejected', 5),
		(3, 'https://bell.example/', 'bell.example', NULL, 1, 'pending', NULL),
		(4, 'https://discord.gg/post', 'discord.gg/post', 'Lamp Post (DISCORD Server)', 1, 'pending', NULL),
		(5, 'https://discord.gg/town', 'discord.gg/town', 'Springfield: Discord', 1, 'pending', NULL)`);
});

it("names listings and waiting finds after their group, unless the reviewer typed the name", async () => {
	await nameAfterGroups(db);
	expect(await names("communities")).toEqual([
		"Tin Lantern",
		"Copper Kettle",
		"Pewter Studios Forum",
		"The Forums",
		"Foggy Compass",
		"Iron Bell",
		"Lamp Shade",
		"Tin Kettle",
		"Lantern Forums",
	]);
	expect(await names("candidates")).toEqual([
		"Lamp Post",
		"Spoon Forums",
		null,
		"Lamp Post",
		"Springfield: Discord",
	]);
	// The address of a page stays, and a new one has the shorter name.
	await giveSlugs(db);
	const { results } = await db
		.prepare("SELECT slug FROM communities WHERE id IN (1, 7) ORDER BY id")
		.all<{ slug: string }>();
	expect(results.map(({ slug }) => slug)).toEqual(["tin-lantern-forums", "lamp-shade"]);
});

it("changes nothing the second time, and says so when it fails", async () => {
	await nameAfterGroups(db);
	const spy = vi.spyOn(db, "batch");
	await nameAfterGroups(db);
	expect(spy).not.toHaveBeenCalled();
	const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
	vi.spyOn(db, "prepare").mockImplementation(() => {
		throw new Error("down");
	});
	await nameAfterGroups(db);
	expect(error).toHaveBeenCalledOnce();
});

it("gives listings that were shortened to one word their ending back", async () => {
	const migration = inject("migrations").find(({ name }) => name === "0041_one_word_names.sql");
	await run(`UPDATE communities SET name = CASE id
		WHEN 1 THEN 'Tin Lantern' WHEN 3 THEN 'Pewter' WHEN 6 THEN 'Iron' WHEN 9 THEN 'Lantern' END
		WHERE id IN (1, 3, 6, 9)`);
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id, decision, decided_at) VALUES
		(11, 'https://tin.example/', 'tin.example', 'Tin Lantern Forums', 1, 'approved', 5),
		(13, 'https://pewter.example/', 'pewter.example', 'Pewter Forum', 1, 'approved', 5),
		(16, 'https://iron.example/', 'iron.example', 'Iron Bell', 1, 'approved', 5),
		(19, 'https://lantern.example/', 'lantern.example', 'Lantern forums', 1, 'approved', 5)`);
	expect(migration?.queries).toHaveLength(1);
	await run(migration?.queries[0] ?? "");
	await nameAfterGroups(db);
	const { results } = await db
		.prepare("SELECT name FROM communities WHERE id IN (1, 3, 6, 9) ORDER BY id")
		.all<{ name: string }>();
	// The reviewer typed the second one, and the third was never named after a forum.
	expect(results.map(({ name }) => name)).toEqual([
		"Tin Lantern",
		"Pewter",
		"Iron",
		"Lantern forums",
	]);
});
