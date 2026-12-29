import { shown } from "../communities/query.ts";
import type { Unopened } from "./unopened.ts";

/**
 * The row in `sources` for what the pages of approved communities link to. The reviewer adds it, with
 * its rules.
 */
export const sourceName = "Links from communities";

/** Mentions shown for one find. */
const mentionsShown = 5;

/** An approved community that links to a find. */
export interface LeadMention {
	id: number;
	slug: string | null;
	name: string;
	language: string | null;
	day: number;
}

export interface LeadMentions {
	/** The latest ones. */
	shown: Array<LeadMention>;
	total: number;
}

const askedToBeLeftOut = `EXISTS (
	SELECT 1 FROM removals WHERE removals.url_key = communities.url_key AND removals.status <> 'rejected'
)`;

/**
 * SQL for whether a community is approved: listed, measured and with no open or accepted removal
 * request. Only links of these are followed, and only their mentions count.
 *
 * `id` can't be a column of a table that is called `communities`, because this has one of its own.
 */
export function isApproved(id: string): string {
	return `EXISTS (
		SELECT 1 FROM communities WHERE communities.id = ${id} AND ${shown} AND NOT ${askedToBeLeftOut}
	)`;
}

/** SQL for whether a community is removed or asked for it. Its mentions are never shown or saved. */
export function isLeftOut(id: string): string {
	return `EXISTS (
		SELECT 1 FROM communities
		WHERE communities.id = ${id} AND (communities.status = 'removed' OR ${askedToBeLeftOut})
	)`;
}

const approvedMentions = `FROM lead_mentions WHERE candidate_id = find.id AND ${isApproved("mentioned_by")}`;

/** How many approved communities mention `find`, or 0 for a single one, which is nothing special. */
export const mentionedBySeveral = `(SELECT iif(count(*) > 1, count(*), 0) ${approvedMentions})`;

/**
 * Whether `find` can be listed as second-hand although it has an address: we can't open it, and an
 * approved community links to it. A listing with numbers was opened before, so it can't be one.
 */
export const canBeSecondHand = `(
	find.url IS NOT NULL AND find.unopened IS NOT NULL AND EXISTS (SELECT 1 ${approvedMentions})
	AND NOT EXISTS (
		SELECT 1 FROM communities WHERE communities.id = find.community_id
			AND coalesce(last_checked_at, members, posts_total, online, last_post_day) IS NOT NULL
	)
)`;

/** Turns what is known about some finds into the mentions of their listings. */
export function copyMentions(db: D1Database, ids: Array<number>): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
			SELECT find.community_id, mentioned_by, 'link', last_seen_day
			FROM candidates AS find JOIN lead_mentions ON candidate_id = find.id
			WHERE find.id IN (SELECT value FROM json_each(?)) AND mentioned_by <> find.community_id AND ${isApproved("mentioned_by")}
			ON CONFLICT DO UPDATE SET how = 'link', last_seen_day = excluded.last_seen_day, source_id = NULL
			WHERE excluded.last_seen_day > mentions.last_seen_day`,
		)
		.bind(JSON.stringify(ids));
}

/** Counts who linked to the finds that turned out to be places of a listing as linking to it. */
export function countMentionsOfPlaces(db: D1Database, id: number): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
			SELECT ?1, mentioned_by, 'link', max(last_seen_day)
			FROM community_links JOIN candidates AS find USING (url_key)
			JOIN lead_mentions ON candidate_id = find.id
			WHERE community_links.community_id = ?1 AND find.decision = 'pending'
				AND mentioned_by <> ?1 AND ${isApproved("mentioned_by")}
			GROUP BY mentioned_by
			ON CONFLICT DO UPDATE SET how = 'link', last_seen_day = excluded.last_seen_day, source_id = NULL
			WHERE excluded.last_seen_day > mentions.last_seen_day`,
		)
		.bind(id);
}

export async function findLeadMentions(
	db: D1Database,
	finds: Array<number>,
): Promise<Map<number, LeadMentions>> {
	const { results } = await db
		.prepare(
			`SELECT * FROM (
				SELECT candidate_id AS find, origin.id, origin.slug, origin.name, origin.language, last_seen_day AS day,
					count(*) OVER (PARTITION BY candidate_id) AS total,
					row_number() OVER (
						PARTITION BY candidate_id ORDER BY last_seen_day DESC, origin.id
					) AS place
				FROM lead_mentions JOIN communities AS origin ON origin.id = mentioned_by
				WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND ${isApproved("mentioned_by")}
			) WHERE place <= ?2 ORDER BY find, place`,
		)
		.bind(JSON.stringify(finds), mentionsShown)
		.all<LeadMention & { find: number; total: number }>();
	const found = new Map<number, LeadMentions>();
	for (const { find, total, ...mention } of results) {
		const mentions = found.get(find) ?? { shown: [], total };
		found.set(find, mentions);
		mentions.shown.push(mention);
	}
	return found;
}

/** Whether the page called a find a partner or friend. Expects the addresses of those as ?4. */
const isFriendly = (find: string): string =>
	`(${find}.url_key IN (SELECT value FROM json_each(?4)))`;

/**
 * Saves which groups a community links to: beside the waiting finds, and as mentions of those that
 * have a listing or are a place of one, which keeps a second-hand one on the site. Seeing a link
 * again on the same day writes nothing. Groups on a platform that we never open are marked as such.
 * Where a link stands on the page is noted for decided finds too, so that rules can be compared.
 */
export async function saveMentions(
	db: D1Database,
	mentionedBy: number,
	groups: Array<{ key: string; neverOpened: boolean; isFriend?: boolean }>,
	day: number,
): Promise<void> {
	if (groups.length === 0) {
		return;
	}
	const keys = JSON.stringify(groups.map(({ key }) => key));
	const closed = JSON.stringify(groups.flatMap((group) => (group.neverOpened ? group.key : [])));
	const friends = JSON.stringify(groups.flatMap(({ key, isFriend }) => (isFriend ? key : [])));
	await db.batch([
		db
			.prepare(
				`INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day, from_friends)
				SELECT id, ?2, ?3, ${isFriendly("candidates")} FROM candidates
				WHERE url_key IN (SELECT value FROM json_each(?1)) AND decision = 'pending'
				ON CONFLICT DO UPDATE
				SET last_seen_day = excluded.last_seen_day, from_friends = excluded.from_friends
				WHERE excluded.last_seen_day > lead_mentions.last_seen_day
					OR excluded.last_seen_day = lead_mentions.last_seen_day
						AND excluded.from_friends IS NOT lead_mentions.from_friends`,
			)
			.bind(keys, mentionedBy, day, friends),
		db
			.prepare(
				`UPDATE lead_mentions SET from_friends = ${isFriendly("find")}
				FROM candidates AS find
				WHERE find.id = candidate_id AND mentioned_by = ?2 AND find.decision <> 'pending'
					AND find.url_key IN (SELECT value FROM json_each(?1))
					AND last_seen_day <= ?3 AND from_friends IS NOT ${isFriendly("find")}`,
			)
			.bind(keys, mentionedBy, day, friends),
		db
			.prepare(
				`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
				SELECT id, ?2, 'link', ?3 FROM communities
				WHERE id IN (
					SELECT id FROM communities WHERE url_key IN (SELECT value FROM json_each(?1))
					UNION SELECT community_id FROM community_links
						WHERE url_key IN (SELECT value FROM json_each(?1))
				) AND id <> ?2 AND status IN ('listed', 'parked')
				ON CONFLICT DO UPDATE SET how = 'link', last_seen_day = excluded.last_seen_day, source_id = NULL
				WHERE excluded.last_seen_day > mentions.last_seen_day`,
			)
			.bind(keys, mentionedBy, day),
		db
			.prepare(
				`UPDATE candidates SET unopened = ?2
				WHERE url_key IN (SELECT value FROM json_each(?1)) AND decision = 'pending'
					AND unopened IS NOT ?2`,
			)
			.bind(closed, "platform" satisfies Unopened),
	]);
}
