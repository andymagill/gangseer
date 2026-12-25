import type { D1Migration } from "cloudflare:test";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";

declare module "vitest" {
	interface ProvidedContext {
		migrations: Array<D1Migration>;
	}
}

const db = env.DB;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function addCommunity(id: number, urlKey: string): Promise<D1Result> {
	return run(
		`INSERT INTO communities (id, url, url_key, name, evidence)
		VALUES (?1, 'https://' || ?2, ?2, 'Community ' || ?1, 'measured')`,
		id,
		urlKey,
	);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

// Tests share one database. Children come before the tables they refer to.
beforeEach(async () => {
	const tables = [
		"removals",
		"claims",
		"owners",
		"candidates",
		"history",
		"community_games",
		"games",
		"mentions",
		"community_links",
		"communities",
		"sources",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
});

describe("migrations", () => {
	it("create every table", async () => {
		const { results } = await db
			.prepare(
				`SELECT name FROM sqlite_schema
				WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
				ORDER BY name`,
			)
			.all<{ name: string }>();
		expect(results.map(({ name }) => name)).toEqual([
			"candidates",
			"claims",
			"communities",
			"community_games",
			"community_links",
			"d1_migrations",
			"games",
			"history",
			"mentions",
			"owners",
			"removals",
			"sources",
		]);
	});

	it("do nothing when applied again", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await applyD1Migrations(db, inject("migrations"));
		expect(await db.prepare("SELECT count(*) FROM communities").first("count(*)")).toBe(1);
	});
});

describe("communities", () => {
	it("refuse a second community with the same cleaned-up address", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await expect(addCommunity(2, "pixel-harbor.example")).rejects.toThrow("UNIQUE");
		await addCommunity(3, "pixel-harbor.example/clan");
	});

	it("stay hidden until they are listed", async () => {
		await addCommunity(1, "pixel-harbor.example");
		expect(await db.prepare("SELECT status FROM communities").first("status")).toBe("hidden");
	});

	it("limit summaries to 300 characters", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await run("UPDATE communities SET summary = ?", "é".repeat(300));
		await expect(run("UPDATE communities SET summary = ?", "é".repeat(301))).rejects.toThrow(
			"CHECK",
		);
	});

	it("allow several second-hand groups without an address, but no numbers for them", async () => {
		const add = "INSERT INTO communities (name, evidence) VALUES (?, 'second-hand')";
		await run(add, "Moonlit Raiders");
		await run(add, "Tin Can Tacticians");
		for (const column of ["members", "posts_total", "online", "last_post_day"]) {
			await expect(run(`UPDATE communities SET ${column} = 5`)).rejects.toThrow("CHECK");
		}
	});

	it("need an address when they are measured", async () => {
		await expect(
			run("INSERT INTO communities (name, evidence) VALUES ('Nowhere', 'measured')"),
		).rejects.toThrow("CHECK");
	});
});

describe("readings", () => {
	it("write one history row and one community row", async () => {
		await addCommunity(1, "pixel-harbor.example");
		const [reading, current] = await db.batch([
			db.prepare("INSERT INTO history (community_id, day, posts_total) VALUES (1, 20000, 500)"),
			db.prepare(
				`UPDATE communities SET members = 40, posts_total = 500, online = 3,
				last_post_day = 20000, last_checked_at = 1728000000 WHERE id = 1`,
			),
		]);
		// An index on any of these columns would raise the count.
		expect(reading?.meta.rows_written).toBe(1);
		expect(current?.meta.rows_written).toBe(1);
	});

	it("are limited to one a day for each community", async () => {
		await addCommunity(1, "pixel-harbor.example");
		const add = "INSERT INTO history (community_id, day, posts_total) VALUES (1, ?, 500)";
		await run(add, 20_000);
		await run(add, 20_001);
		await expect(run(add, 20_001)).rejects.toThrow("UNIQUE");
	});

	it("need an existing community", async () => {
		await expect(
			run("INSERT INTO history (community_id, day, posts_total) VALUES (9, 20000, 500)"),
		).rejects.toThrow("FOREIGN KEY");
	});
});

describe("mentions", () => {
	it("can't come from the community itself", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await addCommunity(2, "dice-lantern.example");
		const add =
			"INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day) VALUES (1, ?, 'link', 20000)";
		await run(add, 2);
		await expect(run(add, 1)).rejects.toThrow("CHECK");
	});
});

describe("candidates", () => {
	const add = "INSERT INTO candidates (url, url_key, source_id) VALUES ('https://' || ?1, ?1, 1)";

	beforeEach(async () => {
		await run("INSERT INTO sources (id, name) VALUES (1, 'Made-up directory')");
	});

	it("are not queued again after a decision", async () => {
		await run(add, "dice-lantern.example");
		await run("UPDATE candidates SET decision = 'rejected', decided_at = unixepoch()");
		await expect(run(add, "dice-lantern.example")).rejects.toThrow("UNIQUE");
	});

	it("record a date with each decision", async () => {
		await run(add, "dice-lantern.example");
		await expect(run("UPDATE candidates SET decision = 'approved'")).rejects.toThrow("CHECK");
	});

	it("need an address or a name", async () => {
		await run("INSERT INTO candidates (name, source_id) VALUES ('Moonlit Raiders', 1)");
		await expect(run("INSERT INTO candidates (source_id) VALUES (1)")).rejects.toThrow("CHECK");
	});
});

describe("ownership", () => {
	it("allows one approved owner for each community", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await run(
			"INSERT INTO owners (id, email) VALUES (1, 'ada@example.com'), (2, 'bo@example.com')",
		);
		await run(
			"INSERT INTO claims (owner_id, community_id, code) VALUES (1, 1, 'made-up-1'), (2, 1, 'made-up-2')",
		);
		await run("UPDATE claims SET status = 'approved' WHERE owner_id = 1");
		await expect(run("UPDATE claims SET status = 'approved' WHERE owner_id = 2")).rejects.toThrow(
			"UNIQUE",
		);
	});

	it("remembers a removal after the listing is deleted", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await run("INSERT INTO removals (url_key) VALUES ('pixel-harbor.example')");
		await run("DELETE FROM communities");
		expect(await db.prepare("SELECT url_key FROM removals").first("url_key")).toBe(
			"pixel-harbor.example",
		);
	});
});
