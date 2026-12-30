import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, inject, it, vi } from "vite-plus/test";
import { nameAfterGroups } from "../src/communities/group-names.ts";
import { hasRefused } from "../src/discovery/looks.ts";
import { readResults } from "../src/discovery/loop.ts";
import { sourceName as linkSource } from "../src/discovery/mentions.ts";
import { rejectStaleLinks } from "../src/discovery/stale-links.ts";
import { updateBackingHourly } from "../src/discovery/unbacked.ts";
import { review } from "../src/review/review.ts";
import { sessionCookie } from "../src/review/session.ts";

// D1 allows a number of rows to be read each day, and then the whole site stops. So what runs often
// may read each find a few times, but never once for every other thing on the page.

const db = env.DB;
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.
const finds = 900;
const listings = 100;

/** The numbers from 1 to ?1. */
const numbers = `WITH RECURSIVE numbers (n) AS (
	SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < CAST(?1 AS INTEGER)
)`;

/** Adds up the rows that D1 says it read, from here on. */
function countReads(): () => number {
	let total = 0;
	const watch = (statement: D1PreparedStatement): D1PreparedStatement => {
		const bind = statement.bind.bind(statement);
		const all = statement.all.bind(statement);
		const counted = async <Row>(): Promise<D1Result<Row>> => {
			const result = await all<Row>();
			total += result.meta.rows_read;
			return result;
		};
		return Object.assign(statement, {
			bind: (...values: Array<unknown>) => watch(bind(...values)),
			all: counted,
			run: counted,
			// Of its own, it doesn't say how much it read.
			first: async (column?: string) => {
				const row = (await counted<Record<string, string | number | null>>()).results[0] ?? null;
				return column === undefined ? row : (row?.[column] ?? null);
			},
		});
	};
	const prepare = db.prepare.bind(db);
	const batch = db.batch.bind(db);
	vi.spyOn(db, "prepare").mockImplementation((sql) => watch(prepare(sql)));
	vi.spyOn(db, "batch").mockImplementation(async <Row>(statements: Array<D1PreparedStatement>) => {
		const results = await batch<Row>(statements);
		total += results.reduce((sum, { meta }) => sum + meta.rows_read, 0);
		return results;
	});
	return () => total;
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	await db.batch([
		db.prepare("INSERT INTO sources (id, name, can_display) VALUES (900, 'Made-up directory', 1)"),
		db.prepare("INSERT INTO tags (tag, label, group_name) VALUES ('retro', 'Retro', 'Kinds')"),
		db
			.prepare(
				`${numbers} INSERT INTO communities (url, url_key, name, evidence, status, slug)
				SELECT 'https://lantern' || n || '.example/', 'lantern' || n || '.example', 'Lantern ' || n,
					'measured', 'listed', 'lantern-' || n FROM numbers`,
			)
			.bind(listings),
		db
			.prepare(
				`${numbers} INSERT INTO candidates (id, url, url_key, name, source_id)
				SELECT n, 'https://kettle' || n || '.example/', 'kettle' || n || '.example', 'Kettle ' || n,
					900 FROM numbers`,
			)
			.bind(finds),
		// Looks and links of listings, because each find is compared with those as well.
		db.prepare(`INSERT INTO looks (candidate_id, looked_at, verdict, reason)
			SELECT id, 5, 'keep', 'active' FROM candidates WHERE id % 3 = 0`),
		db.prepare(`INSERT INTO community_links (community_id, url, kind)
			SELECT id, url, 'site' FROM communities`),
		db.prepare(`INSERT INTO find_tags (candidate_id, tag, basis)
			SELECT id, 'retro', '{}' FROM candidates`),
	]);
});

afterEach(() => {
	vi.restoreAllMocks();
});

it("shows a page of the queue without comparing each find on it with all others", async () => {
	const [cookie = ""] = (await sessionCookie(key, Math.floor(Date.now() / 1000))).split(";");
	const url = new URL("https://gangseer.example/review");
	const request = new Request(url, { headers: { Cookie: cookie } });
	const reads = countReads();
	const response = await review(request, url, { DB: db, REVIEW_KEY: key }, {});
	expect(await response.text()).toContain("Kettle 1");
	expect(reads()).toBeGreaterThan(finds);
	expect(reads()).toBeLessThan(6 * finds);
});

describe("with many decisions behind it", () => {
	const links = 600;
	const lanes = 60;

	beforeAll(async () => {
		await db.batch([
			db.prepare("INSERT INTO sources (id, name, can_display) VALUES (901, ?, 1)").bind(linkSource),
			db.prepare("INSERT INTO settings (name, value) VALUES ('links_backing_sites', 2)"),
			db
				.prepare(
					`${numbers} INSERT INTO candidates (id, url, url_key, name, source_id, found_from, unbacked)
					SELECT 10000 + n, 'https://tin' || n || '.example/', 'tin' || n || '.example', 'Tin ' || n,
						901, 1 + n % 100, 1 FROM numbers`,
				)
				.bind(links),
			db.prepare(`INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day)
				SELECT id, found_from, 20000 FROM candidates WHERE source_id = 901`),
			db
				.prepare(
					`${numbers} INSERT INTO lanes (id, source_id, phrase) SELECT n, 900, 'phrase ' || n FROM numbers`,
				)
				.bind(lanes),
			db
				.prepare(
					`${numbers} INSERT INTO candidates (id, url, url_key, source_id, lane_id, decision, decided_at)
					SELECT 20000 + n, 'https://copper' || n || '.example/', 'copper' || n || '.example', 900,
						1 + n % ?2, 'rejected', 5 FROM numbers`,
				)
				.bind(finds, lanes),
			db.prepare(`INSERT INTO lane_weeks (lane_id, week, requests, found)
				SELECT id, unixepoch() / 604800, 3, 15 FROM lanes`),
			db.prepare(`INSERT INTO decisions (candidate_id, decision)
				SELECT id, 'rejected' FROM candidates WHERE decision = 'rejected'`),
		]);
	});

	it("looks for links to back without reading every decision for each", async () => {
		const reads = countReads();
		await updateBackingHourly(db);
		expect(reads()).toBeGreaterThanOrEqual(links);
		expect(reads()).toBeLessThan(30 * links);
	});

	it("looks for outdated links without reading every decision for each", async () => {
		const reads = countReads();
		await rejectStaleLinks(db);
		expect(reads()).toBeGreaterThanOrEqual(links);
		expect(reads()).toBeLessThan(10 * links);
	});

	it("adds up what searches led to without reading every find for each", async () => {
		const reads = countReads();
		await readResults(db, Math.floor(Date.now() / 86_400_000), 8);
		expect(reads()).toBeGreaterThanOrEqual(finds);
		expect(reads()).toBeLessThan(20 * finds);
	});
});

it("looks for names of forums by reading each name once", async () => {
	const reads = countReads();
	await nameAfterGroups(db);
	expect(reads()).toBeGreaterThanOrEqual(finds + listings);
	expect(reads()).toBeLessThan(2 * (finds + listings));
});

describe("with many sites that refused", () => {
	const refusals = 300;

	beforeAll(async () => {
		await db.batch([
			db
				.prepare(
					`${numbers} INSERT INTO candidates (id, url, url_key, source_id)
					SELECT 30000 + n, 'https://pewter' || n || '.example/a', 'pewter' || n || '.example/a', 900
					FROM numbers`,
				)
				.bind(refusals),
			db.prepare(`INSERT INTO looks (candidate_id, looked_at, verdict, reason)
				SELECT id, 5, 'unsure', 'refused' FROM candidates WHERE id > 30000`),
		]);
	});

	it.each([
		["the site itself", "pewter7.example", 1, true],
		["only the same lead", "pewter7.example", 30_007, false],
		["a site whose name goes on", "pewter7.example.example", 1, false],
		["a site whose name starts the same", "pewter7", 1, false],
		["a site that never refused", "kettle1.example", 1, false],
	])("asks about %s without reading them all", async (_, host, lead, expected) => {
		const reads = countReads();
		expect(await hasRefused(db, host, lead)).toBe(expected);
		expect(reads()).toBeLessThan(10);
	});
});
