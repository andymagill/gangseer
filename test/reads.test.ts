import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, inject, it, vi } from "vite-plus/test";
import { nameAfterGroups } from "../src/communities/group-names.ts";
import { review } from "../src/review/review.ts";
import { sessionCookie } from "../src/review/session.ts";

// D1 allows a number of rows to be read each day, and then the whole site stops. So what runs often
// may read each find a few times, but never once for every other thing on the page.

const db = env.DB;
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.
const finds = 900;
const listings = 100;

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
			first: async () => (await counted()).results[0] ?? null,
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
	const numbers = `WITH RECURSIVE numbers (n) AS (
		SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < ?1
	)`;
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
	expect(reads()).toBeLessThan(15 * finds);
});

it("looks for names of forums by reading each name once", async () => {
	const reads = countReads();
	await nameAfterGroups(db);
	expect(reads()).toBeGreaterThanOrEqual(finds + listings);
	expect(reads()).toBeLessThan(2 * (finds + listings));
});
