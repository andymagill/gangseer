import { readStatusSettings } from "../settings.ts";
import type { Credit } from "./credits.ts";
import { findCredits } from "./credits.ts";
import { findReadings } from "./history.ts";
import type { Community } from "./query.ts";
import { readingState, shown } from "./query.ts";
import type { Average, Week } from "./readings.ts";
import { recentAverage, totalHeldUntil, weeklyPosts } from "./readings.ts";
import type { SecondHandGroup } from "./second-hand.ts";
import { findMentionedBy } from "./second-hand.ts";
import type { Signals } from "./signals.ts";
import { calculateSignals, findStatus } from "./signals.ts";
import type { Topics } from "./topics.ts";
import { findTopics } from "./topics.ts";

export interface Link {
	url: string;
	kind: "site" | "forum" | "wiki" | "chat" | "other";
}

export interface CommunityDetails extends Omit<Community, "postsPerDay">, Topics {
	posts_total: number | null;
	online: number | null;
	/** The year it says it began. */
	founded_year: number | null;
	last_checked_at: number | null;
	links: Array<Link>;
	/** Second-hand groups that it mentioned. */
	mentioned: Array<SecondHandGroup>;
	credits: Array<Credit>;
	average: Average | null;
	weeks: Array<Week>;
	signals: Signals;
	/** How many listed communities link to it. */
	reach: number;
}

/** Reach: how many listed communities link to each of these. A mention by name alone is no link. */
export async function countLinksTo(
	db: D1Database,
	ids: Array<number>,
): Promise<Map<number, number>> {
	const { results } = await db
		.prepare(
			`SELECT community_id AS id, count(*) AS n
			FROM mentions JOIN communities ON communities.id = mentioned_by
			WHERE community_id IN (SELECT value FROM json_each(?)) AND how = 'link' AND ${shown}
			GROUP BY community_id`,
		)
		.bind(JSON.stringify(ids))
		.all<{ id: number; n: number }>();
	return new Map(results.map(({ id, n }) => [id, n]));
}

/** The year a community says it began, unless that came from a source that may not be displayed. */
export const foundedYear = `iif(
	communities.founded_source_id IS NULL
		OR communities.founded_source_id IN (SELECT id FROM sources WHERE can_display = 1),
	communities.founded_year, NULL
)`;

/** Finds a measured community that the site may show. */
export async function findCommunity(
	db: D1Database,
	id: number,
	today: number,
): Promise<CommunityDetails | null> {
	const community = await db
		.prepare(
			`SELECT id, slug, url, name, summary, language, region, members, posts_total, online,
				last_post_day, last_checked_at, ${readingState} AS reading,
				${foundedYear} AS founded_year
			FROM communities WHERE id = ? AND ${shown}`,
		)
		.bind(id)
		.first<
			Omit<
				CommunityDetails,
				| keyof Topics
				| "links"
				| "mentioned"
				| "credits"
				| "average"
				| "weeks"
				| "signals"
				| "reach"
				| "status"
			>
		>();
	if (community === null) {
		return null;
	}

	const [links, topics, mentioned, history, reaches, settings] = await Promise.all([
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
		findReadings(db, [id], today),
		countLinksTo(db, [id]),
		readStatusSettings(db),
	]);

	const credits = await findCredits(db, {
		listings: [id, ...mentioned.map((group) => group.id)],
		linksOf: id,
	});
	const readings = history.get(id) ?? [];
	const heldUntil = totalHeldUntil(community);
	const average = recentAverage(readings, heldUntil, today);
	const signals = calculateSignals(community, readings, average);
	return {
		...community,
		links: links.results,
		...topics,
		mentioned,
		credits,
		average,
		weeks: weeklyPosts(readings, heldUntil),
		signals,
		reach: reaches.get(id) ?? 0,
		status: findStatus(signals, community.last_checked_at, today, settings),
	};
}
