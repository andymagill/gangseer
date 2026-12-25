import type { Filters, Sort } from "./filters.ts";
import { sizes } from "./filters.ts";

export const pageSize = 25;

/** Posts a day are averaged over readings from this many days. */
const averageDays = 30;

export interface Community {
	id: number;
	url: string;
	name: string;
	summary: string | null;
	type: string | null;
	language: string | null;
	region: string | null;
	members: number | null;
	last_post_day: number | null;
	/** Null until there are two readings to compare. */
	postsPerDay: number | null;
}

export interface CommunityList {
	/** How many communities match, on all pages. */
	total: number;
	communities: Array<Community>;
}

/** Second-hand groups are never mixed in with measured ones. */
const shown = "status = 'listed' AND evidence = 'measured'";

// Ties are broken by ID, so that no community appears on two pages or is skipped.
const orders: Record<Sort, string> = {
	latest: "last_post_day DESC NULLS LAST, id DESC",
	members: "members DESC NULLS LAST, id DESC",
	newest: "created_at DESC, id DESC",
	name: "name COLLATE NOCASE, id",
};

function conditions(filters: Filters): { where: string; values: Array<string | number> } {
	const where = [shown];
	const values: Array<string | number> = [];
	const add = (sql: string, ...bound: Array<string | number>): void => {
		where.push(sql);
		values.push(...bound);
	};

	if (filters.type !== undefined) {
		add("type = ?", filters.type);
	}
	// 'pt' also finds 'pt-BR'. The character after '-' is '.', so this range can use an index.
	for (const column of ["language", "region"] as const) {
		const code = filters[column];
		if (code !== undefined) {
			add(`${column} >= ? AND ${column} < ?`, code, `${code}.`);
		}
	}
	if (filters.game !== undefined) {
		add(
			`id IN (SELECT community_id FROM community_games
				WHERE game_id IN (SELECT id FROM games WHERE name = ? COLLATE NOCASE))`,
			filters.game,
		);
	}
	if (filters.tag !== undefined) {
		add("id IN (SELECT community_id FROM community_tags WHERE tag = ?)", filters.tag);
	}
	const size = sizes.find((item) => item.size === filters.size);
	if (size?.size === "unknown") {
		add("members IS NULL");
	} else if (size !== undefined) {
		add("members >= ? AND members < ?", size.min, size.below);
	}
	return { where: where.join(" AND "), values };
}

interface Reading {
	community_id: number;
	day: number;
	posts_total: number;
}

/**
 * Average posts a day for each community that was checked at least twice.
 *
 * A check that finds the same total adds no reading. So a total holds until the next reading or
 * the latest check, and the average starts from the total at the start of the period.
 */
async function postsPerDay(
	db: D1Database,
	communities: Array<{ id: number; last_checked_at: number | null }>,
	today: number,
): Promise<Map<number, number>> {
	const averages = new Map<number, number>();
	if (communities.length === 0) {
		return averages;
	}
	const { results } = await db
		.prepare(
			`SELECT community_id, day, posts_total FROM history
			WHERE community_id IN (SELECT value FROM json_each(?1)) AND posts_total IS NOT NULL
				AND day >= coalesce((
					SELECT max(day) FROM history AS earlier
					WHERE earlier.community_id = history.community_id AND day <= ?2 AND posts_total IS NOT NULL
				), ?2)
			ORDER BY community_id, day`,
		)
		.bind(JSON.stringify(communities.map(({ id }) => id)), today - averageDays)
		.all<Reading>();

	const first = new Map<number, Reading>();
	const last = new Map<number, Reading>();
	for (const reading of results) {
		if (!first.has(reading.community_id)) {
			first.set(reading.community_id, reading);
		}
		last.set(reading.community_id, reading);
	}
	for (const { id, last_checked_at: checkedAt } of communities) {
		const start = first.get(id);
		const end = last.get(id);
		if (start !== undefined && end !== undefined) {
			const days = Math.max(end.day, Math.floor((checkedAt ?? 0) / 86_400)) - start.day;
			const posts = end.posts_total - start.posts_total;
			// A falling total means posts were deleted, which says nothing about how busy it is.
			if (days > 0 && posts >= 0) {
				averages.set(id, posts / days);
			}
		}
	}
	return averages;
}

export async function findCommunities(
	db: D1Database,
	filters: Filters,
	today: number,
): Promise<CommunityList> {
	const { where, values } = conditions(filters);
	// Counting in the same query means the table is read once.
	const { results } = await db
		.prepare(
			`SELECT id, url, name, summary, type, language, region, members, last_post_day,
				last_checked_at, count(*) OVER () AS total
			FROM communities WHERE ${where}
			ORDER BY ${orders[filters.sort]} LIMIT ? OFFSET ?`,
		)
		.bind(...values, pageSize, (filters.page - 1) * pageSize)
		.all<Omit<Community, "postsPerDay"> & { last_checked_at: number | null; total: number }>();

	const averages = await postsPerDay(db, results, today);
	return {
		total: results[0]?.total ?? 0,
		communities: results.map(({ total: _, last_checked_at: __, ...community }) => ({
			...community,
			postsPerDay: averages.get(community.id) ?? null,
		})),
	};
}

export interface FilterOptions {
	languages: Array<string>;
	regions: Array<string>;
	/** The most common ones only. Visitors can type any other. */
	games: Array<string>;
	tags: Array<string>;
}

export async function findFilterOptions(db: D1Database): Promise<FilterOptions> {
	const code = (column: string): string =>
		`SELECT DISTINCT substr(${column}, 1, instr(${column} || '-', '-') - 1) AS value
		FROM communities WHERE ${shown} AND ${column} IS NOT NULL`;
	const results = await db.batch<{ value: string }>([
		db.prepare(code("language")),
		db.prepare(code("region")),
		db.prepare(
			`SELECT games.name AS value FROM community_games
			JOIN communities ON communities.id = community_id AND ${shown}
			JOIN games ON games.id = game_id
			GROUP BY games.name ORDER BY count(*) DESC, value LIMIT 100`,
		),
		db.prepare(
			`SELECT tag AS value FROM community_tags
			JOIN communities ON communities.id = community_id AND ${shown}
			GROUP BY tag ORDER BY count(*) DESC, value LIMIT 100`,
		),
	]);
	const [languages = [], regions = [], games = [], tags = []] = results.map((result) =>
		result.results.map(({ value }) => value),
	);
	return { languages, regions, games, tags };
}
