import { readStatusSettings } from "../settings.ts";
import type { Credit } from "./credits.ts";
import { findCredits } from "./credits.ts";
import type { Filters, Sort } from "./filters.ts";
import { attachedPlatforms, platformOf } from "./platforms.ts";
import { findReadings } from "./history.ts";
import type { Average, Lately, People } from "./readings.ts";
import { recentPeople, recentPosts } from "./readings.ts";
import { matches, matchOrder, matchValues, readSearch } from "./search.ts";
import type { Status } from "./signals.ts";
import type { TagName } from "./topics.ts";
import { findTagsOf } from "./topics.ts";
import { calculateSignals, findStatus } from "./signals.ts";

/** Cards are in one to four columns, and this fills the last row in each case. */
export const pageSize = 24;

/**
 * Whether a community has numbers. Before its first reading, "soon" means that the crawler is on and
 * about to visit. "none" is for the rest, such as a site that turned the crawler away.
 */
export type Reading = "taken" | "soon" | "none";

/** The above as SQL. */
export const readingState = `CASE
	WHEN coalesce(last_checked_at, members, posts_total, online, last_post_day) IS NOT NULL THEN 'taken'
	WHEN EXISTS (SELECT 1 FROM checks WHERE community_id = communities.id AND problem IS NULL)
		AND (SELECT value FROM settings WHERE name = 'crawler_enabled') = 1 THEN 'soon'
	ELSE 'none'
END`;

export interface Community {
	id: number;
	/** Its name in its address. Null until it has one. */
	slug: string | null;
	url: string;
	name: string;
	summary: string | null;
	tags: Array<TagName>;
	language: string | null;
	region: string | null;
	members: number | null;
	last_post_day: number | null;
	/** Null while neither the site nor our readings show them. */
	average: Average | null;
	/** Null on most sites. */
	people: People | null;
	/** Null when it is not yet known. Then none is shown. */
	status: Status | null;
	reading: Reading;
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

	// 'pt' also finds 'pt-BR'. The character after '-' is '.', so this range can use an index.
	for (const column of ["language", "region"] as const) {
		const code = filters[column];
		if (code !== undefined) {
			add(`${column} >= ? AND ${column} < ?`, code, `${code}.`);
		}
	}
	if (filters.platform !== undefined) {
		// Any of its places counts, not only the address that the listing leads to.
		add(
			`(${platformOf("communities.url_key")} = ? OR communities.id IN (
				SELECT community_id FROM (${attachedPlatforms}) WHERE platform = ?))`,
			filters.platform,
			filters.platform,
		);
	}
	if (filters.game !== undefined) {
		add(
			`id IN (SELECT community_id FROM community_games
				WHERE game_id IN (SELECT id FROM games WHERE name = ? COLLATE NOCASE))`,
			filters.game,
		);
	}
	for (const tag of filters.tags) {
		// Links to a tag that was merged into another find the listings of that one.
		add(
			`id IN (SELECT community_id FROM community_tags WHERE tag = coalesce(
				(SELECT merged_into FROM old_tags WHERE tag = ?), ?))`,
			tag,
			tag,
		);
	}
	return { where: where.join(" AND "), values };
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
	const found = db
		.prepare(
			`${search === undefined ? "" : `WITH ${matches}`}
			SELECT id, slug, url, name, summary, language, region, members, last_post_day,
				posts_total, last_checked_at, lately_days, lately_posts, lately_people,
				${readingState} AS reading, count(*) OVER () AS total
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
		.all<
			Omit<Community, "average" | "people" | "status" | "tags"> &
				Lately & {
					posts_total: number | null;
					last_checked_at: number | null;
					total: number;
				}
		>();
	const [{ results }, settings] = await Promise.all([found, readStatusSettings(db)]);

	const ids = results.map(({ id }) => id);
	const [readings, tags, credits] = await Promise.all([
		findReadings(db, ids, today),
		findTagsOf(db, ids),
		findCredits(db, {
			listings: ids,
			linksOf: filters.platform === undefined ? [] : ids,
		}),
	]);
	return {
		total: results[0]?.total ?? 0,
		communities: results.map((row) => {
			const {
				total: _,
				posts_total: __,
				lately_posts: ___,
				lately_days: ____,
				lately_people: _____,
				last_checked_at: checkedAt,
				...community
			} = row;
			const own = readings.get(row.id) ?? [];
			const average = recentPosts(row, own, today);
			return {
				...community,
				tags: tags.get(row.id) ?? [],
				average,
				people: recentPeople(row, today),
				status: findStatus(calculateSignals(row, own, average), checkedAt, today, settings),
			};
		}),
		credits,
	};
}
