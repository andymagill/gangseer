import type { Community } from "./query.ts";
import { averageDays, averagePosts, shown } from "./query.ts";

/** How many weeks the chart covers. */
const chartWeeks = 8;

/** Between readings further apart than this, the posts can't be placed in one week or another. */
const longestGap = 14;

export interface Link {
	url: string;
	kind: "site" | "forum" | "wiki" | "chat" | "other";
	/** The credit its source asks for. */
	credit: string | null;
}

export interface Reading {
	day: number;
	posts_total: number;
}

export interface Week {
	/** The last day of the week. */
	day: number;
	/** Null when the readings can't show it. */
	postsPerDay: number | null;
}

export interface CommunityDetails extends Community {
	posts_total: number | null;
	online: number | null;
	last_checked_at: number | null;
	links: Array<Link>;
	games: Array<string>;
	tags: Array<string>;
	/** The first and last readings behind `postsPerDay`. */
	averagedDays: { first: number; last: number } | null;
	weeks: Array<Week>;
}

/** The post total on a day, assuming an even pace between the readings around it. */
function totalOn(day: number, readings: Array<Reading>): number | null {
	const after = readings.findIndex((reading) => reading.day >= day);
	const next = readings[after];
	if (next === undefined) {
		return null;
	}
	if (next.day === day) {
		return next.posts_total;
	}
	const previous = readings[after - 1];
	if (previous === undefined || next.day - previous.day > longestGap) {
		return null;
	}
	const share = (day - previous.day) / (next.day - previous.day);
	return previous.posts_total + share * (next.posts_total - previous.posts_total);
}

/** Average posts a day for each of the last eight weeks, counted back from the latest reading. */
export function weeklyPosts(readings: Array<Reading>): Array<Week> {
	const latest = readings.at(-1);
	if (latest === undefined) {
		return [];
	}
	return Array.from({ length: chartWeeks }, (_, index) => {
		const day = latest.day - 7 * (chartWeeks - 1 - index);
		const start = totalOn(day - 7, readings);
		const end = totalOn(day, readings);
		// A falling total means posts were deleted.
		const known = start !== null && end !== null && end >= start;
		return { day, postsPerDay: known ? (end - start) / 7 : null };
	});
}

/** Finds a community that the site may show. Second-hand groups have no page yet. */
export async function findCommunity(
	db: D1Database,
	id: number,
	today: number,
): Promise<CommunityDetails | null> {
	const community = await db
		.prepare(
			`SELECT id, url, name, summary, type, language, region, members, posts_total, online,
				last_post_day, last_checked_at
			FROM communities WHERE id = ? AND ${shown}`,
		)
		.bind(id)
		.first<
			Omit<CommunityDetails, "links" | "games" | "tags" | "postsPerDay" | "averagedDays" | "weeks">
		>();
	if (community === null) {
		return null;
	}

	const [links, games, tags, history] = await Promise.all([
		db
			.prepare(
				`SELECT url, kind, credit_text AS credit FROM community_links
				LEFT JOIN sources ON sources.id = source_id
				WHERE community_id = ? AND (source_id IS NULL OR can_display = 1)
				ORDER BY kind, url`,
			)
			.bind(id)
			.all<Link>(),
		db
			.prepare(
				`SELECT name FROM community_games JOIN games ON games.id = game_id
				WHERE community_id = ? ORDER BY name COLLATE NOCASE`,
			)
			.bind(id)
			.all<{ name: string }>(),
		db
			.prepare("SELECT tag FROM community_tags WHERE community_id = ? ORDER BY tag")
			.bind(id)
			.all<{ tag: string }>(),
		db
			.prepare(
				`SELECT day, posts_total FROM history
				WHERE community_id = ? AND day >= ? AND posts_total IS NOT NULL ORDER BY day`,
			)
			.bind(id, today - 7 * chartWeeks - 2 * longestGap)
			.all<Reading>(),
	]);

	const recent = history.results.filter(({ day }) => day >= today - averageDays);
	const postsPerDay = averagePosts(recent);
	const first = recent[0];
	const last = recent.at(-1);
	return {
		...community,
		links: links.results,
		games: games.results.map(({ name }) => name),
		tags: tags.results.map(({ tag }) => tag),
		postsPerDay,
		averagedDays:
			postsPerDay === null || first === undefined || last === undefined
				? null
				: { first: first.day, last: last.day },
		weeks: weeklyPosts(history.results),
	};
}
