import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";

const db = env.DB;
const site = "https://gangseer.example";
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.

/** A Thursday, which is the first day of a week as the database counts them. */
const day = 20_006;
const at = day * 86_400 + 600;
const dayAddress = `/review/crawler/${new Date(day * 86_400_000).toISOString().slice(0, 10)}`;

let cookie = "";

async function run(sql: string, ...values: Array<unknown>): Promise<void> {
	await db
		.prepare(sql)
		.bind(...values)
		.run();
}

function get(path: string): Promise<Response> {
	return exports.default.fetch(
		new Request(site + path, { headers: { Cookie: cookie }, redirect: "manual" }),
	);
}

/** What a page says, with one space between words. */
async function read(path: string): Promise<string> {
	const response = await get(path);
	expect(response.status, path).toBe(200);
	return textIn(await response.text());
}

function textIn(markup: string): string {
	return markup
		.replaceAll(/<[^>]*>/g, " ")
		.replaceAll("&#39;", "'")
		.replaceAll(/\s+/g, " ")
		.replaceAll(/ (?=[,.:])/g, "");
}

/** The rows of one table on a page, as text. */
async function rowsOf(path: string, table: string): Promise<Array<string>> {
	const body = await (await get(path)).text();
	const [, found = ""] = body.split(new RegExp(`<table[^>]*aria-labelledby="${table}"`));
	const [, rows = ""] = (found.split("</table>")[0] ?? "").split("<tbody");
	return rows
		.split("</tr>")
		.slice(0, -1)
		.map((row) => textIn(`<${row}`).trim());
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const response = await exports.default.fetch(
		new Request(`${site}/review/sign-in`, {
			method: "POST",
			body: new URLSearchParams({ key }),
			headers: { Origin: site },
			redirect: "manual",
		}),
	);
	cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
});

beforeEach(async () => {
	const tables = [
		"decisions",
		"looks",
		"joins",
		"candidates",
		"lane_weeks",
		"lanes",
		"discovery_sources",
		"checks",
		"crawl_days",
		"community_links",
		"communities",
		"sources",
		"settings",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run(`INSERT INTO sources (id, name, license, license_url, credit_text, can_display, terms) VALUES
		(1, 'Suggestion form', NULL, NULL, NULL, 1, NULL),
		(2, 'Lamp list', 'Lamp License', 'https://lamps.example/', '', 1, 'Made up'),
		(3, 'Links from communities', NULL, NULL, NULL, 1, NULL)`);
	await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
		(1, 'https://harbor.example/', 'harbor.example', 'Harbor', 'measured', 'listed'),
		(2, 'https://attic.example/', 'attic.example', 'Attic', 'measured', 'hidden')`);
	await run(
		`INSERT INTO discovery_sources (source_id, enabled, terms_read_day, can_keep, reader, address,
		requests_per_day, pages_per_lane, repeat_days, request_day, requests)
		VALUES (2, 1, 5, 1, 'links', 'https://lamps.example/', 90, 9, 9, ?, 12)`,
		day,
	);
	await run(`INSERT INTO lanes (id, source_id, phrase, language, tried_day) VALUES
		(1, 2, 'purple teapots', 'pt-BR', 5), (2, 2, 'brass kettles', '', NULL)`);
});

function find(id: number, more: Record<string, string | number> = {}): Promise<void> {
	const values = {
		id,
		url: `https://find${id}.example/`,
		url_key: `find${id}.example`,
		name: `Find ${id}`,
		source_id: 2,
		lane_id: 1,
		found_at: at,
		...more,
	};
	const names = Object.keys(values);
	return run(
		`INSERT INTO candidates (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
		...Object.values(values),
	);
}

describe("the crawler page", () => {
	it("says so when there is nothing to show", async () => {
		await run("DELETE FROM lanes");
		await run("DELETE FROM discovery_sources");
		const page = await read("/review/crawler");
		for (const text of [
			"The crawler is off",
			"The crawler hasn't done anything yet.",
			"No search has been made yet.",
			"No source is set up yet.",
			"The latest check of every community went well.",
			"No find has been rejected yet.",
		]) {
			expect(page).toContain(text);
		}
		await run("INSERT INTO settings VALUES ('crawler_enabled', 1)");
		expect(await read("/review/crawler")).toContain("The crawler is on");
	});

	it("shows each day, latest first, also one on which only a search ran elsewhere", async () => {
		await run("INSERT INTO crawl_days VALUES (?, 1200, 1100, 30, 1, 4000, 7000000, 9, 9)", day - 1);
		await find(1);
		await find(2, { found_at: at + 5 });
		// A suggestion by a visitor is no result of the crawler.
		await run(
			`INSERT INTO candidates (id, url, url_key, source_id, found_at)
			VALUES (3, 'https://asked.example/', 'asked.example', 1, ?)`,
			at,
		);
		await run(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason) VALUES
			(1, ?1, 'drop', 'quiet'), (2, ?1, 'keep', 'counted')`,
			at,
		);
		const [latest, before, ...others] = await rowsOf("/review/crawler", "days");
		expect(others).toEqual([]);
		expect(latest).toMatch(/New finds: 2 First looks: 1$/);
		expect(before).toMatch(
			/Checks: 1,100 of 1,200, 30 failed, 1 visit broke off New finds: 0 First looks: 0 Requests: 4,000 \(7 MB\)$/,
		);
		expect(await (await get("/review/crawler")).text()).toContain(`href="${dayAddress}"`);
	});

	it("has pages of days", async () => {
		for (let back = 0; back < 15; back += 1) {
			await run("INSERT INTO crawl_days VALUES (?, 1, 1, 0, 0, 1, 1, 1, 1)", day - back);
		}
		expect(await rowsOf("/review/crawler", "days")).toHaveLength(14);
		expect(await (await get("/review/crawler")).text()).toContain("/review/crawler?page=2#days");
		expect(await rowsOf("/review/crawler?page=2", "days")).toHaveLength(1);
		for (const past of ["page=3", "searches=2", "failing=2"]) {
			const response = await get(`/review/crawler?${past}`);
			expect(response.headers.get("Location"), past).toBe("/review/crawler");
		}
	});

	it("shows what each search led to, by the decisions as they are now", async () => {
		await run(
			"INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES (1, ?1, 40, 4), (2, ?1 - 1, 7, 0)",
			day / 7,
		);
		await find(1, { decision: "approved", decided_at: 1, community_id: 1 });
		// Its approval was undone, or it was taken down.
		await find(2, { decision: "approved", decided_at: 1, community_id: 2 });
		await find(3);
		await find(4);
		await run(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, filtered_at)
			VALUES (4, 1, 'drop', 'quiet', 1)`,
		);
		await find(5, { found_at: at - 7 * 86_400 });
		const [latest, before] = await rowsOf("/review/crawler", "searches");
		expect(latest).toMatch(/^purple teapots Lamp list, Brazilian Portuguese Week: /);
		expect(latest).toMatch(/New finds: 4, 1 approved, 1 waiting Requests: 40$/);
		expect(before).toMatch(/^brass kettles Lamp list Week: .* New finds: 0 Requests: 7$/);
	});

	it("counts why finds were rejected, for each source and each search", async () => {
		const reject = async (id: number, reason: string | null, more = {}): Promise<void> => {
			await find(id, { decision: "rejected", decided_at: 1, ...more });
			await run(
				"INSERT INTO decisions (candidate_id, decision, reason) VALUES (?, 'rejected', ?)",
				id,
				reason,
			);
		};
		await reject(1, "shop");
		await reject(2, "quiet");
		await reject(3, "quiet");
		await reject(4, null);
		await reject(5, "mirror", { lane_id: 2 });
		// Only the reason that stands counts.
		await run(`INSERT INTO decisions (candidate_id, decision, reason) VALUES
			(3, 'undone', NULL), (3, 'rejected', 'shop')`);
		// An undone rejection doesn't count, and neither does a find that waits.
		await reject(6, "other");
		await run("UPDATE candidates SET decision = 'pending', decided_at = NULL WHERE id = 6");
		await find(7, { decision: "approved", decided_at: 1, community_id: 1 });
		await run(
			`INSERT INTO candidates (id, url, url_key, source_id, found_at, decision, decided_at)
			VALUES (8, 'https://soda.example/', 'soda.example', 3, ?, 'rejected', 1)`,
			at,
		);
		await run(
			"INSERT INTO decisions (candidate_id, decision, reason) VALUES (8, 'rejected', 'no-group')",
		);
		expect(await rowsOf("/review/crawler", "rejected-sources")).toEqual([
			"Lamp list Rejected: 5 of 6 decided Reasons: Shop or company: 2; Mirror: 1; Too quiet: 1; No reason given: 1",
			"Links from communities Rejected: 1 of 1 decided Reasons: Address of no group, by itself: 1",
		]);
		expect(await rowsOf("/review/crawler", "rejected-searches")).toEqual([
			"purple teapots Lamp list, Brazilian Portuguese Rejected: 4 of 5 decided Reasons: Shop or company: 2; Too quiet: 1; No reason given: 1",
			"brass kettles Lamp list Rejected: 1 of 1 decided Reasons: Mirror: 1",
		]);
	});

	it("has pages of searches with rejected finds", async () => {
		for (let id = 1; id <= 25; id += 1) {
			await run(
				"INSERT INTO lanes (id, source_id, phrase, language) VALUES (?1, 2, ?1, 'en')",
				id + 9,
			);
			await find(id, { lane_id: id + 9, decision: "rejected", decided_at: 1 });
		}
		expect(await rowsOf("/review/crawler", "rejected-searches")).toHaveLength(24);
		expect(await (await get("/review/crawler")).text()).toContain(
			"/review/crawler?rejected=2#rejected-searches",
		);
		expect(await rowsOf("/review/crawler?rejected=2", "rejected-searches")).toHaveLength(1);
		const beyond = await get("/review/crawler?rejected=3");
		expect(beyond.headers.get("Location")).toBe("/review/crawler");
	});

	it.each([
		["enabled = 1", "State: On Last read: "],
		["enabled = 0", "State: Off"],
		["can_keep = 0", "State: On, but never read"],
		[
			"failures = 1, problem = 'busy', retry_day = 99999",
			"Failed, because it said that it was too busy. Left alone until",
		],
		["failures = 1, problem = 'setup', retry_day = 5", "are set up wrong. It can be read again"],
	])("shows the state of a source with %s", async (change, text) => {
		await run(`UPDATE discovery_sources SET ${change}`);
		const [source] = await rowsOf("/review/crawler", "sources");
		expect(source).toContain(text);
		expect(source).toMatch(/with 12 of 90 requests Searches: 2, 1 never tried$/);
	});

	it("shows which communities can't be read, and why", async () => {
		await run(`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(3, 'https://down.example/', 'down.example', 'Taken Down', 'measured', 'removed'),
			(4, 'https://fine.example/', 'fine.example', 'Fine', 'measured', 'listed')`);
		await run(`INSERT INTO checks (community_id, failures, problem, retry_day, moved_to) VALUES
			(1, 3, 'moved', 20000, 'https://pier.example/'), (2, 5, 'timeout', 20000, NULL),
			(3, 9, 'timeout', 20000, NULL), (4, 0, NULL, NULL, NULL)`);
		const rows = await rowsOf("/review/crawler", "failing");
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatch(/^Attic .*It took too long to answer Failed in a row: 5/);
		expect(rows[1]).toMatch(/^Harbor .*leads to another site: https:\/\/pier.example\//);
	});

	it("escapes hostile names", async () => {
		await run("UPDATE sources SET name = '<script>x</script>' WHERE id = 2");
		await run("UPDATE lanes SET phrase = '<b>bold' WHERE id = 1");
		await run("INSERT INTO lane_weeks (lane_id, week, found) VALUES (1, ?, 1)", day / 7);
		await find(1, { name: "<img src=x>" });
		for (const path of ["/review/crawler", dayAddress]) {
			const page = await (await get(path)).text();
			expect(page).toContain("&lt;script&gt;x");
			expect(page).not.toMatch(/<script>x|<b>bold|<img src=x/);
		}
	});
});

describe("the page of a day", () => {
	it("shows its finds, how each turned up, and what became of it", async () => {
		await find(1, { decision: "approved", decided_at: 1, community_id: 1 });
		await find(2);
		await find(3, { url_key: "wiki.harbor.example" });
		await run(`INSERT INTO community_links (community_id, url, url_key, kind)
			VALUES (1, 'https://wiki.harbor.example/', 'wiki.harbor.example', 'wiki')`);
		await run(
			`INSERT INTO candidates (id, url, url_key, name, source_id, found_from, found_at)
			VALUES (4, 'https://linked.example/', 'linked.example', 'Linked', 3, 1, ?)`,
			at,
		);
		await find(5, { found_at: at - 86_400 });
		await find(6, { found_at: at + 86_400 });
		const rows = await rowsOf(dayAddress, "finds");
		expect(rows.map((row) => row.replace(/ https:\S+/, ""))).toEqual([
			"Find 1 Found through: Lamp list: purple teapots, Brazilian Portuguese Now: Approved",
			"Find 2 Found through: Lamp list: purple teapots, Brazilian Portuguese Now: Waiting",
			"Find 3 Found through: Lamp list: purple teapots, Brazilian Portuguese Now: Part of a listing",
			"Linked Found through: Links from communities, on the page of Harbor Now: Waiting",
		]);
	});

	it("doesn't give away the verdict about a find that waits", async () => {
		await find(1);
		const before = await rowsOf(dayAddress, "finds");
		await run(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, is_trial)
			VALUES (1, 5, 'drop', 'quiet', 1)`,
		);
		expect(await rowsOf(dayAddress, "finds")).toEqual(before);
		await run("UPDATE looks SET is_trial = 0, filtered_at = 5");
		expect((await rowsOf(dayAddress, "finds"))[0]).toMatch(/Now: Filtered out$/);
	});

	it("says so when nothing happened, and has pages", async () => {
		expect(await read(dayAddress)).toContain("Nothing new was found on this day.");
		for (let id = 1; id <= 25; id += 1) {
			await find(id);
		}
		expect(await rowsOf(dayAddress, "finds")).toHaveLength(24);
		expect(await rowsOf(`${dayAddress}?page=2`, "finds")).toHaveLength(1);
		expect((await get(`${dayAddress}?page=3`)).status).toBe(404);
	});

	it.each(["2024-13-01", "2024-1-1", "today", "2024-10-10/x"])(
		"doesn't exist for %s",
		async (text) => {
			expect((await get(`/review/crawler/${text}`)).status).toBe(404);
		},
	);
});
