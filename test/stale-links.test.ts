import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, inject, it, vi } from "vite-plus/test";
import { sourceName } from "../src/discovery/mentions.ts";
import { rejectStaleLinks } from "../src/discovery/stale-links.ts";

const db = env.DB;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function decisions(): Promise<Array<unknown>> {
	const { results } = await db
		.prepare("SELECT id, decision FROM candidates ORDER BY id")
		.all<{ id: number; decision: string }>();
	return results.map(({ decision }) => decision);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	vi.restoreAllMocks();
	await db.batch(
		["decisions", "prepared_finds", "candidates", "sources"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
	await run(
		"INSERT INTO sources (id, name, can_display) VALUES (1, ?, 1), (2, 'Made-up search', 1)",
		sourceName,
	);
	await run(`INSERT INTO candidates (id, url, url_key, source_id, decision) VALUES
		(1, 'https://github.com/tinlantern', 'github.com/tinlantern', 1, 'pending'),
		(2, 'https://mastodon.example/@lamp', 'mastodon.example/@lamp', 1, 'pending'),
		(3, 'https://tin.example/', 'tin.example', 1, 'pending'),
		(4, 'https://discord.gg/tinlantern', 'discord.gg/tinlantern', 1, 'pending'),
		(5, 'https://shop.copper.example/', 'shop.copper.example', 1, 'pending'),
		(6, 'https://shop.fog.example/', 'shop.fog.example', 2, 'pending')`);
	// A person prepared the shop, so it waits for them.
	await run(`INSERT INTO prepared_finds (candidate_id, advice, reason)
		VALUES (5, 'approved', 'Made up.')`);
});

it("rejects waiting finds from links that count as no group, as decisions", async () => {
	await rejectStaleLinks(db);
	// A group on a platform, a find that a person prepared and one from a search all stay.
	expect(await decisions()).toEqual([
		"rejected",
		"rejected",
		"pending",
		"pending",
		"pending",
		"pending",
	]);
	const { results } = await db
		.prepare("SELECT candidate_id, decision, reason FROM decisions ORDER BY candidate_id")
		.all();
	expect(results).toEqual([
		{ candidate_id: 1, decision: "rejected", reason: "no-group" },
		{ candidate_id: 2, decision: "rejected", reason: "no-group" },
	]);
});

it("changes nothing the second time, and says so when it fails", async () => {
	await rejectStaleLinks(db);
	const spy = vi.spyOn(db, "batch");
	await rejectStaleLinks(db);
	expect(spy).not.toHaveBeenCalled();
	const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
	vi.spyOn(db, "prepare").mockImplementation(() => {
		throw new Error("down");
	});
	await rejectStaleLinks(db);
	expect(error).toHaveBeenCalledOnce();
});
