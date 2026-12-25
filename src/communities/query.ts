import type { Credit } from "./credits.ts";
import { findCredits } from "./credits.ts";
import type { Filters, Sort } from "./filters.ts";
import { sizes } from "./filters.ts";
import { matches, matchOrder, matchValues, readSearch } from "./search.ts";

export const pageSize = 25;

/** Posts a day are averaged over readings from this many days. */
export const averageDays = 30;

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
	credits: Array<Credit>;
}

/** Leaves out a listing whose address or name came from a source that may not be displayed. */
export const listed = `status = 'listed' AND communities.id NOT IN (
	SELECT community_id FROM detail_sources WHERE withheld = 1 AND detail IN ('address', 'name'))`;

/** Second-hand groups are never mixed in with measured ones. */
export const shown = `${listed} AND evidence = 'measured'`;

// Ties are broken by ID, so that no community appears on two pages or is skipped.
const orders: Record<Sort, string> = {
	match: `${matchOrder}, id DESC`,
	latest: "last_post_day DESC NULLS LAST, id DESC",
	members: "members DESC NULLS LAST, id DESC",
	newest: "created_at DESC, id DESC",
	name: "name COLLATE NOCASE, id",
};

/** The filters as SQL, added to a condition that says which listings can be shown. */
export function conditions(
	filters: Filters,
	canShow: string,
): { where: string; values: Array<string | number> } {
	const where = [canShow];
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

/** Average posts a day, and the days it covers. */
export interface Average {
	postsPerDay: number;
	first: number;
	last: number;
}

/**
 * Average posts a day over some readings, oldest first. Null when they can't show it.
 *
 * A check that finds the same total adds no reading, so the last total holds until the latest check.
 */
export function averagePosts(
	readings: Array<Pick<Reading, "day" | "posts_total">>,
	checkedAt: number | null,
): Average | null {
	const start = readings[0];
	const end = readings.at(-1);
	if (start === undefined || end === undefined) {
		return null;
	}
	const last = Math.max(end.day, Math.floor((checkedAt ?? 0) / 86_400));
	const posts = end.posts_total - start.posts_total;
	// A falling total means posts were deleted, which says nothing about how busy it is.
	return last > start.day && posts >= 0
		? { postsPerDay: posts / (last - start.day), first: start.day, last }
		: null;
}

/**
 * Average posts a day for each community that was checked at least twice. It starts from the total
 * at the start of the period, which can come from an earlier reading.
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

	const readings = Map.groupBy(results, (reading) => reading.community_id);
	for (const { id, last_checked_at: checkedAt } of communities) {
		const average = averagePosts(readings.get(id) ?? [], checkedAt);
		if (average !== null) {
			averages.set(id, average.postsPerDay);
		}
	}
	return averages;
}

export async function findCommunities(
	db: D1Database,
	filters: Filters,
	today: number,
): Promise<CommunityList> {
	const { where, values } = conditions(filters, shown);
	const search = filters.q === undefined ? undefined : readSearch(filters.q);
	if (search === null) {
		return { total: 0, communities: [], credits: [] };
	}
	// Counting in the same query means the table is read once.
	const { results } = await db
		.prepare(
			`${search === undefined ? "" : `WITH ${matches}`}
			SELECT id, url, name, summary, type, language, region, members, last_post_day,
				last_checked_at, count(*) OVER () AS total
			FROM communities ${search === undefined ? "" : "JOIN matches ON match_id = id"}
			WHERE ${where}
			ORDER BY ${orders[filters.sort]} LIMIT ? OFFSET ?`,
		)
		.bind(
			...(search === undefined ? [] : matchValues(search)),
			...values,
			pageSize,
			(filters.page - 1) * pageSize,
		)
		.all<Omit<Community, "postsPerDay"> & { last_checked_at: number | null; total: number }>();

	const [averages, credits] = await Promise.all([
		postsPerDay(db, results, today),
		findCredits(db, { listings: results.map(({ id }) => id) }),
	]);
	return {
		total: results[0]?.total ?? 0,
		communities: results.map(({ total: _, last_checked_at: __, ...community }) => ({
			...community,
			postsPerDay: averages.get(community.id) ?? null,
		})),
		credits,
	};
}
