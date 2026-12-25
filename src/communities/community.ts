import type { Credit } from "./credits.ts";
import { findCredits } from "./credits.ts";
import type { Average, Community } from "./query.ts";
import { averageDays, averagePosts, shown } from "./query.ts";
import type { SecondHandGroup } from "./second-hand.ts";
import { findMentionedBy } from "./second-hand.ts";
import type { Topics } from "./topics.ts";
import { findTopics } from "./topics.ts";

/** How many weeks the chart covers. */
const chartWeeks = 8;

/** Between totals further apart than this, new posts can't be placed in one week or another. */
const longestGap = 14;

export interface Link {
	url: string;
	kind: "site" | "forum" | "wiki" | "chat" | "other";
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

export interface CommunityDetails extends Omit<Community, "postsPerDay">, Topics {
	posts_total: number | null;
	online: number | null;
	last_checked_at: number | null;
	links: Array<Link>;
	/** Second-hand groups that it mentioned. */
	mentioned: Array<SecondHandGroup>;
	credits: Array<Credit>;
	average: Average | null;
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
	const posts = previous === undefined ? null : next.posts_total - previous.posts_total;
	// Checks that find the same total add no reading, so a gap between equal totals is a quiet time.
	if (previous === undefined || (posts !== 0 && next.day - previous.day > longestGap)) {
		return null;
	}
	const share = (day - previous.day) / (next.day - previous.day);
	return previous.posts_total + share * (next.posts_total - previous.posts_total);
}

/** Average posts a day for each of the last eight weeks, counted back from the latest check. */
export function weeklyPosts(found: Array<Reading>, checkedAt: number | null): Array<Week> {
	const last = found.at(-1);
	if (last === undefined) {
		return [];
	}
	// The latest check found the same total as the last reading.
	const latest = { ...last, day: Math.max(last.day, Math.floor((checkedAt ?? 0) / 86_400)) };
	const readings = latest.day > last.day ? [...found, latest] : found;
	return Array.from({ length: chartWeeks }, (_, index) => {
		const day = latest.day - 7 * (chartWeeks - 1 - index);
		const start = totalOn(day - 7, readings);
		const end = totalOn(day, readings);
		// A falling total means posts were deleted.
		const known = start !== null && end !== null && end >= start;
		return { day, postsPerDay: known ? (end - start) / 7 : null };
	});
}

/** Finds a measured community that the site may show. */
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
			Omit<CommunityDetails, keyof Topics | "links" | "mentioned" | "credits" | "average" | "weeks">
		>();
	if (community === null) {
		return null;
	}

	const [links, topics, mentioned, history] = await Promise.all([
		db
			.prepare(
				`SELECT url, kind FROM community_links
				LEFT JOIN sources ON sources.id = source_id
				WHERE community_id = ? AND (source_id IS NULL OR can_display = 1)
				ORDER BY kind, url`,
			)
			.bind(id)
			.all<Link>(),
		findTopics(db, id),
		findMentionedBy(db, id, today),
		db
			.prepare(
				`SELECT day, posts_total FROM history
				WHERE community_id = ?1 AND posts_total IS NOT NULL AND day >= coalesce((
					SELECT max(day) FROM history
					WHERE community_id = ?1 AND day <= ?2 AND posts_total IS NOT NULL
				), ?2)
				ORDER BY day`,
			)
			.bind(id, today - 7 * chartWeeks - longestGap)
			.all<Reading>(),
	]);

	const credits = await findCredits(db, {
		listings: [id, ...mentioned.map((group) => group.id)],
		linksOf: id,
	});
	const readings = history.results;
	// When the latest check found no total, the last one can't be taken to hold until then.
	const checkedAt = community.posts_total === null ? null : community.last_checked_at;
	const start = readings.findLastIndex(({ day }) => day <= today - averageDays);
	return {
		...community,
		links: links.results,
		...topics,
		mentioned,
		credits,
		average: averagePosts(readings.slice(Math.max(start, 0)), checkedAt),
		weeks: weeklyPosts(readings, checkedAt),
	};
}
