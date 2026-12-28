import type { D1Migration } from "cloudflare:test";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { addressKey } from "../src/address.ts";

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

function detailStatus(detail: string): Promise<Record<string, number | null> | null> {
	return db
		.prepare(
			"SELECT confirmed_day, tried_day, failures, corrected FROM detail_status WHERE detail = ?",
		)
		.bind(detail)
		.first();
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

// Tests share one database. Children come before the tables they refer to.
beforeEach(async () => {
	const tables = [
		"prepared_finds",
		"removals",
		"candidates",
		"lane_weeks",
		"lanes",
		"detail_sources",
		"detail_status",
		"discovery_sources",
		"history",
		"checks",
		"community_tags",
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
			"board_holds",
			"board_numbers",
			"candidates",
			"checks",
			"communities",
			"community_games",
			"community_links",
			"community_search",
			"community_search_config",
			"community_search_data",
			"community_search_docsize",
			"community_search_idx",
			"community_tags",
			"crawl_days",
			"d1_migrations",
			"decisions",
			"detail_sources",
			"detail_status",
			"discovery_sources",
			"find_tags",
			"games",
			"group_icons",
			"history",
			"joins",
			"lane_weeks",
			"lanes",
			"lead_mentions",
			"link_looks",
			"looks",
			"mentions",
			"old_tags",
			"prepared_finds",
			"removals",
			"reports",
			"settings",
			"sources",
			"start_tags",
			"tag_visits",
			"tags",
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

describe("lanes", () => {
	const add = "INSERT INTO lanes (id, source_id, phrase, language) VALUES (?, 1, ?, ?)";
	// Adds to the week's row, or starts it.
	const save = `INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES (?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET requests = requests + excluded.requests, found = found + excluded.found`;

	beforeEach(async () => {
		await run("INSERT INTO sources (id, name) VALUES (1, 'Made-up directory')");
		await run(add, 1, "made-up phrase", "en");
	});

	it("exist once for each source, phrase and language", async () => {
		await run(add, 2, "made-up phrase", "fr");
		await run(add, 3, "another made-up phrase", "en");
		await expect(run(add, 4, "made-up phrase", "en")).rejects.toThrow("UNIQUE");
		await expect(run(add, 4, " made-up phrase", "en")).rejects.toThrow("CHECK");
	});

	it("can do without a phrase and a language, but only once for each source", async () => {
		const addPlain = "INSERT INTO lanes (source_id) VALUES (1)";
		await run(addPlain);
		await expect(run(addPlain)).rejects.toThrow("UNIQUE");
	});

	it("add up their results in one row a week", async () => {
		await run(save, 1, 2857, 4, 3);
		const again = await run(save, 1, 2857, 2, 0);
		expect(again.meta.rows_written).toBe(1);
		await run(save, 1, 2858, 5, 1);
		const { results } = await db.prepare("SELECT * FROM lane_weeks ORDER BY week").all();
		expect(results).toEqual([
			{ lane_id: 1, week: 2857, requests: 6, found: 3, approved: 0, second_hand: 0 },
			{ lane_id: 1, week: 2858, requests: 5, found: 1, approved: 0, second_hand: 0 },
		]);
	});

	it("refuse part of a week, and an unknown lane", async () => {
		await expect(run(save, 1, 20_000 / 7, 1, 0)).rejects.toThrow("INTEGER");
		await expect(run(save, 9, 2857, 1, 0)).rejects.toThrow("FOREIGN KEY");
	});

	it("can't have more approvals than finds, or fewer than none", async () => {
		await run(save, 1, 2857, 4, 2);
		await run("UPDATE lane_weeks SET approved = 1, second_hand = 1");
		await expect(run("UPDATE lane_weeks SET approved = 2")).rejects.toThrow("CHECK");
		await expect(run("UPDATE lane_weeks SET second_hand = -1")).rejects.toThrow("CHECK");
	});

	it("get credit for an approved candidate in the week it was found", async () => {
		await run(save, 1, 2857, 4, 1);
		await run(save, 1, 2860, 4, 0);
		await run(
			`INSERT INTO candidates (id, url, url_key, source_id, lane_id, found_at)
			VALUES (1, 'https://dice-lantern.example', 'dice-lantern.example', 1, 1, ?)`,
			20_000 * 86_400,
		);
		await run(
			`UPDATE lane_weeks SET approved = approved + 1 WHERE (lane_id, week) =
				(SELECT lane_id, found_at / 604800 FROM candidates WHERE id = 1)`,
		);
		const { results } = await db
			.prepare("SELECT week, approved FROM lane_weeks ORDER BY week")
			.all();
		expect(results).toEqual([
			{ week: 2857, approved: 1 },
			{ week: 2860, approved: 0 },
		]);
	});

	it("are optional for a candidate, but must exist", async () => {
		const addCandidate = "INSERT INTO candidates (name, source_id, lane_id) VALUES ('Moon', 1, ?)";
		await run(addCandidate, null);
		await expect(run(addCandidate, 9)).rejects.toThrow("FOREIGN KEY");
	});
});

describe("detail status", () => {
	// Neither of these touches a detail that a person corrected.
	const found = `INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day)
		VALUES (1, ?1, ?2, ?2)
		ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day,
			tried_day = excluded.tried_day, failures = 0 WHERE corrected = 0`;
	const notFound = `INSERT INTO detail_status (community_id, detail, tried_day, failures)
		VALUES (1, ?1, ?2, 1)
		ON CONFLICT DO UPDATE SET tried_day = excluded.tried_day, failures = failures + 1
			WHERE corrected = 0`;
	const correct = `INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
		VALUES (1, ?1, ?2, ?2, 1)
		ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day,
			tried_day = excluded.tried_day, failures = 0, corrected = 1`;

	beforeEach(async () => {
		await addCommunity(1, "pixel-harbor.example");
	});

	it("counts failed tries until the detail is found", async () => {
		await run(notFound, "region", 20_000);
		await run(notFound, "region", 20_010);
		expect(await detailStatus("region")).toEqual({
			confirmed_day: null,
			tried_day: 20_010,
			failures: 2,
			corrected: 0,
		});
		const { meta } = await run(found, "region", 20_020);
		expect(meta.rows_written).toBe(1);
		expect(await detailStatus("region")).toEqual({
			confirmed_day: 20_020,
			tried_day: 20_020,
			failures: 0,
			corrected: 0,
		});
	});

	it("remembers when a detail was last right, so that it can go out of date", async () => {
		await run(found, "summary", 20_000);
		await run(notFound, "summary", 20_100);
		expect(await detailStatus("summary")).toMatchObject({
			confirmed_day: 20_000,
			tried_day: 20_100,
			failures: 1,
		});
	});

	it("keeps what a person corrected", async () => {
		await run(notFound, "founded", 20_000);
		await run(correct, "founded", 20_001);
		for (const sql of [found, notFound]) {
			const { meta } = await run(sql, "founded", 20_100);
			expect(meta.rows_written).toBe(0);
		}
		expect(await detailStatus("founded")).toEqual({
			confirmed_day: 20_001,
			tried_day: 20_001,
			failures: 0,
			corrected: 1,
		});
	});

	it("refuses unknown details and states that make no sense", async () => {
		await expect(run(found, "shoe size", 20_000)).rejects.toThrow("CHECK");
		await run(found, "type", 20_000);
		for (const change of [
			"confirmed_day = NULL",
			"confirmed_day = 20001",
			"tried_day = 20001",
			"failures = -1",
			"corrected = 1, failures = 1",
			"corrected = 2",
		]) {
			await expect(run(`UPDATE detail_status SET ${change}`)).rejects.toThrow("CHECK");
		}
	});

	it("needs an existing community", async () => {
		await run("DELETE FROM communities");
		await expect(run(found, "type", 20_000)).rejects.toThrow("FOREIGN KEY");
	});
});

describe("removals", () => {
	it("are remembered after the listing is deleted", async () => {
		await addCommunity(1, "pixel-harbor.example");
		await run("INSERT INTO removals (url_key) VALUES ('pixel-harbor.example')");
		await run("DELETE FROM communities");
		expect(await db.prepare("SELECT url_key FROM removals").first("url_key")).toBe(
			"pixel-harbor.example",
		);
	});
});

const key = () => db.prepare("SELECT url_key FROM community_links").first("url_key");

describe("the key of a link", () => {
	it.each([
		"https://discord.gg/Made-Up",
		"HTTPS://WWW.Reddit.com/r/Made_Up/",
		"https://tin.example",
		"http://tin.example:8080/wiki/#top",
		"https://tin.example/?page=wiki",
		"https://lemmy.example/c/tin",
		"https://www.example",
	])("is worked out by the database like by the code: %s", async (url) => {
		await run("DELETE FROM community_links");
		await run("DELETE FROM communities");
		await addCommunity(1, "holder.example");
		await run("INSERT INTO community_links (community_id, url, kind) VALUES (1, ?, 'other')", url);
		expect(await key()).toBe(addressKey(url));
		await run("UPDATE community_links SET url = 'https://other.example/a'");
		expect(await key()).toBe("other.example/a");
	});

	it("is kept when the code gives one", async () => {
		await addCommunity(2, "giver.example");
		await run("DELETE FROM community_links");
		await run(
			"INSERT INTO community_links (community_id, url, url_key, kind) VALUES (2, 'https://a.example/x', 'given', 'other')",
		);
		expect(await db.prepare("SELECT url_key FROM community_links").first("url_key")).toBe("given");
	});
});
