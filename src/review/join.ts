import { addressKey } from "../address.ts";
import { readHandle } from "../communities/filters.ts";
import { webHost } from "../communities/format.ts";
import { isMerged } from "../communities/merged.ts";
import { attachedTo } from "../communities/places.ts";
import { ownSource, ownSourceName } from "../details/listings.ts";
import {
	isApproved as canMention,
	isLeftOut,
	sourceName as linksSourceName,
} from "../discovery/mentions.ts";
import { shortNames } from "../discovery/page-links.ts";
import { platformGroup, sharedFolder } from "../discovery/platforms.ts";
import { plain } from "../sorting/text.ts";
import { isApproved, isRemoved, otherListing } from "./decide.ts";
import { pageSize, spellings } from "./queue.ts";
import { reviewer } from "./sources.ts";

/**
 * Joins what the reviewer recognizes as one community, when the crawler didn't: a waiting find or a
 * second listing becomes part of a listing. Each join can be undone.
 */

export interface JoinListing {
	id: number;
	slug: string | null;
	name: string;
	language: string | null;
	url: string | null;
	status: "listed" | "parked";
}

export interface Join {
	id: number;
	into: { id: number; slug: string | null; name: string; language: string | null };
	kind: "find" | "listing";
	/** What was joined. */
	name: string | null;
	language: string | null;
	url: string | null;
	joined_at: number;
	undone_at: number | null;
	/**
	 * 0 when it was undone, or when the listing that it was joined to was merged itself later on or
	 * taken down.
	 */
	can_undo: number;
}

/** Why a listing can't be merged into another, or nothing when it can. */
export type MergeObstacle = "gone" | "merged" | "reported";

const likelyShown = 6;
/** Of those, how many are there only because of a link, so that they leave room for the others. */
const linkedShown = 4;

const columns = "listing.id, slug, name, language, url, status";

/** SQL for whether a listing can be joined to another, or get something joined to it. */
function canJoin(listing: string): string {
	return `(${listing}.status IN ('listed', 'parked') AND NOT ${isMerged(`${listing}.id`)}
		AND NOT ${isLeftOut(`${listing}.id`)})`;
}

/** Lower case as the database writes it, which leaves every letter outside A to Z alone. */
function lower(text: string): string {
	return text.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** The spellings of a word to look for in names that went through the above. */
function spelled(text: string): Array<string> {
	return [...new Set(spellings(text).map((spelling) => lower(spelling)))];
}

/** What a typed address can look like in `url_key`. It may be only a part of one. */
function addressesIn(typed: string): Array<string> {
	const part = typed
		.replace(/^https?:\/\//i, "")
		.replace(/^www\./i, "")
		.replace(/\/$/, "");
	const url = URL.parse(typed);
	const group = url === null ? undefined : platformGroup(url)?.url;
	const all = [part, addressKey(typed), group && addressKey(group)];
	return [
		...new Set(all.flatMap((text) => (text === undefined || text === "" ? [] : lower(text)))),
	];
}

/** Listed and parked listings by a part of their name or address, best first, at most 24. */
export async function searchListings(
	db: D1Database,
	words: string,
	without?: number,
): Promise<Array<JoinListing>> {
	const typed = words.normalize("NFC").replaceAll(/\s+/g, " ").trim();
	if (typed === "") {
		return [];
	}
	// The address of a page of this site, such as /communities/tin-lantern.
	const page = readHandle(/(?:^|\/)communities\/([^/?#]+)\/?(?:[?#].*)?$/.exec(typed)?.[1] ?? "");
	const { results } = await db
		.prepare(
			// Not LIKE, because D1 takes only short patterns, and a name or address can have its signs.
			`SELECT ${columns} FROM communities AS listing
			WHERE ${canJoin("listing")} AND listing.id IS NOT ?1 AND (
				listing.id = ?2 OR slug = ?3
				OR EXISTS (SELECT 1 FROM json_each(?4) WHERE instr(lower(url_key), value) > 0)
				OR NOT EXISTS (
					SELECT 1 FROM json_each(?5) AS word WHERE NOT EXISTS (
						SELECT 1 FROM json_each(word.value) AS spelling
						WHERE instr(lower(listing.name), spelling.value) > 0
					)
				)
			)
			ORDER BY CASE
				WHEN listing.id = ?2 OR slug = ?3 OR lower(url_key) IN (SELECT value FROM json_each(?4))
					OR lower(name) IN (SELECT value FROM json_each(?6)) THEN 1
				WHEN EXISTS (SELECT 1 FROM json_each(?4) WHERE instr(lower(url_key), value) = 1)
					OR EXISTS (SELECT 1 FROM json_each(?6) WHERE instr(lower(listing.name), value) = 1) THEN 2
				ELSE 3
			END, name COLLATE NOCASE, listing.id LIMIT ?7`,
		)
		.bind(
			without ?? null,
			typeof page === "number" ? page : null,
			typeof page === "string" ? page : null,
			JSON.stringify(addressesIn(typed)),
			JSON.stringify(typed.split(" ").map(spelled)),
			JSON.stringify(spelled(typed)),
			pageSize,
		)
		.all<JoinListing>();
	return results;
}

/**
 * A name without what only says that it is a forum or a chat, so that "Tin Lanterns Discord" and
 * "Tin Lantern Forum" are the same.
 */
function coreName(name: string): string {
	return (shortNames(name)[0] || plain(name)).replaceAll(/(?<=\p{L}{3})s(?= |$)/gu, "");
}

/** The host of a cleaned-up address, unless other groups are on the same one. */
function ownSite(key: string | null): string | undefined {
	return key === null || sharedFolder(key) !== undefined ? undefined : /^[^/?]*/.exec(key)?.[0];
}

/**
 * The listings that a find or listing most likely belongs to: who links to it, same site, same name.
 * Those with several of these signs come first. Reads all listings, because no index knows which
 * names are alike.
 */
export async function likelyListings(
	db: D1Database,
	what: { find: number } | { listing: number },
): Promise<Array<JoinListing>> {
	const isFind = "find" in what;
	const id = isFind ? what.find : what.listing;
	const [abouts, links, listings] = await db.batch([
		db
			.prepare(
				isFind
					? `SELECT url_key, candidates.name, prepared_finds.name AS other_name
						FROM candidates LEFT JOIN prepared_finds ON candidate_id = id WHERE id = ?`
					: "SELECT url_key, name, NULL AS other_name FROM communities WHERE id = ?",
			)
			.bind(id),
		db
			.prepare(
				isFind
					? `SELECT mentioned_by AS id FROM lead_mentions
						WHERE candidate_id = ? AND ${canMention("mentioned_by")}
						ORDER BY last_seen_day DESC, mentioned_by`
					: `SELECT iif(community_id = ?1, mentioned_by, community_id) AS id FROM mentions
						WHERE community_id = ?1 OR mentioned_by = ?1 ORDER BY last_seen_day DESC, id`,
			)
			.bind(id),
		db
			.prepare(
				`SELECT ${columns}, url_key FROM communities AS listing
				WHERE ${canJoin("listing")} AND listing.id IS NOT ? ORDER BY listing.id`,
			)
			.bind(isFind ? null : id),
	]);
	// oxlint-disable typescript/no-unsafe-type-assertion -- The queries above make these.
	const [about] = (abouts?.results ?? []) as Array<{
		url_key: string | null;
		name: string | null;
		other_name: string | null;
	}>;
	const linked = ((links?.results ?? []) as Array<{ id: number }>).map((row) => row.id);
	const all = (listings?.results ?? []) as Array<JoinListing & { url_key: string | null }>;
	// oxlint-enable typescript/no-unsafe-type-assertion
	if (about === undefined) {
		return [];
	}
	const site = ownSite(about.url_key);
	const names = new Set(
		[about.name, about.other_name].flatMap((name) => (name === null ? [] : coreName(name))),
	);
	const known = new Map(all.map((listing) => [listing.id, listing]));
	const linking = [...new Set(linked)].filter((other) => known.has(other));
	const sameSite = all.flatMap((listing) =>
		site !== undefined && ownSite(listing.url_key) === site ? listing.id : [],
	);
	const sameName = all.flatMap(({ id: other, name }) => (names.has(coreName(name)) ? other : []));
	const signs = (other: number): number =>
		[linking, sameSite, sameName].filter((ids) => ids.includes(other)).length;
	return [...new Set([...linking.slice(0, linkedShown), ...sameSite, ...sameName, ...linking])]
		.toSorted((a, b) => signs(b) - signs(a))
		.slice(0, likelyShown)
		.flatMap((other) => {
			const listing = known.get(other);
			if (listing === undefined) {
				return [];
			}
			const { url_key: _, ...shown } = listing;
			return shown;
		});
}

export async function oneListing(db: D1Database, id: number): Promise<JoinListing | undefined> {
	const listing = await db
		.prepare(
			`SELECT ${columns} FROM communities AS listing WHERE listing.id = ? AND ${canJoin("listing")}`,
		)
		.bind(id)
		.first<JoinListing>();
	return listing ?? undefined;
}

export async function mergeObstacle(
	db: D1Database,
	id: number,
): Promise<MergeObstacle | undefined> {
	const listing = await db
		.prepare(
			`SELECT CASE
				WHEN ${isMerged("listing.id")} THEN 'merged'
				WHEN NOT ${canJoin("listing")} THEN 'gone'
				WHEN EXISTS (SELECT 1 FROM reports WHERE community_id = listing.id) THEN 'reported'
			END AS obstacle
			FROM communities AS listing WHERE listing.id = ?`,
		)
		.bind(id)
		.first<{ obstacle: MergeObstacle | null }>();
	return listing === null ? "gone" : (listing.obstacle ?? undefined);
}

/**
 * Makes a join and everything that follows from it, or nothing at all. It works like `decide` in
 * src/review/decide.ts: when there is nothing to join any more, its row in `joins` breaks the
 * constraint, and the database undoes the whole batch.
 */
async function join(db: D1Database, statements: Array<D1PreparedStatement>): Promise<boolean> {
	try {
		await db.batch(statements);
		return true;
	} catch (error) {
		if (error instanceof Error && error.message.includes("joins_something")) {
			return false;
		}
		throw error;
	}
}

/**
 * What an address is to the listing that gets it. It is never a forum, because the crawler reads
 * the activity of a listing from the address of its forum.
 */
function kindOf(address: string): "chat" | "other" | "wiki" | "site" {
	const url = URL.parse(address);
	return (
		(url === null ? undefined : platformGroup(url)?.kind) ??
		(/^wiki\.|^[^/]+\/wiki(\/|$)/i.test(addressKey(address) ?? "") ? "wiki" : "site")
	);
}

/**
 * SQL for the source of a link that a listing gets from a join. What the crawler found on the pages
 * of a community has none, or else the crawler would let go of it as soon as the pages of this
 * listing don't mention it. Links from anywhere else keep theirs, for the credit.
 */
function keptSource(source: string): string {
	return `(SELECT id FROM sources WHERE id = ${source}
		AND name NOT IN ('${linksSourceName}', '${ownSourceName}'))`;
}

/** Gives a listing the rows in `added` of the open join of a find or listing. */
function addRows(
	db: D1Database,
	joined: "candidate_id" | "community_id",
	id: number,
): Array<D1PreparedStatement> {
	const rows = (list: string): string =>
		`FROM joins JOIN json_each(joins.added, '$.${list}') AS item
		WHERE joins.${joined} = ? AND joins.undone_at IS NULL ON CONFLICT DO NOTHING`;
	return [
		`INSERT INTO community_links (community_id, url, url_key, kind, source_id)
			SELECT into_id, item.value ->> 'url', item.value ->> 'key', item.value ->> 'kind',
				item.value ->> 'source' ${rows("links")}`,
		`INSERT INTO community_tags (community_id, tag) SELECT into_id, item.value ${rows("tags")}`,
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day, source_id)
			SELECT into_id, item.value ->> 'by', item.value ->> 'how', item.value ->> 'day',
				item.value ->> 'source' ${rows("mentions")}`,
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day, source_id)
			SELECT item.value ->> 'of', into_id, item.value ->> 'how', item.value ->> 'day',
				item.value ->> 'source' ${rows("mentioned")}`,
		`INSERT INTO lead_mentions (candidate_id, mentioned_by, last_seen_day, from_friends)
			SELECT item.value ->> 'find', into_id, item.value ->> 'day', item.value ->> 'friends' ${rows("leads")}`,
	].map((sql) => db.prepare(sql).bind(id));
}

/**
 * SQL for whether a join can be undone. Expects `joins AS made`. What it was joined to must still be
 * a listing of its own, because another one has the same rows otherwise. While that is taken down,
 * undoing would bring a part of the community back, so the take-down has to be undone first.
 */
const canUndo = `(made.undone_at IS NULL AND NOT ${isMerged("made.into_id")} AND NOT EXISTS (
	SELECT 1 FROM communities WHERE communities.id = made.into_id AND status = 'removed'
))`;

/** Undoes the joins that match a condition with one number, as far as they can be. */
function undoJoins(db: D1Database, where: string, id: number): Array<D1PreparedStatement> {
	const rows = (list: string, item: string): string =>
		`(SELECT ${item} FROM joins AS made JOIN json_each(made.added, '$.${list}') AS item
			WHERE ${where} AND ${canUndo})`;
	return [
		`DELETE FROM community_links
			WHERE (community_id, url) IN ${rows("links", "into_id, item.value ->> 'url'")}`,
		`DELETE FROM community_tags WHERE (community_id, tag) IN ${rows("tags", "into_id, item.value")}`,
		`DELETE FROM mentions
			WHERE (community_id, mentioned_by) IN ${rows("mentions", "into_id, item.value ->> 'by'")}`,
		`DELETE FROM mentions
			WHERE (community_id, mentioned_by) IN ${rows("mentioned", "item.value ->> 'of', into_id")}`,
		`DELETE FROM lead_mentions
			WHERE (candidate_id, mentioned_by) IN ${rows("leads", "item.value ->> 'find', into_id")}`,
		// Not back on the site if its approval was undone in the meantime, nor if it was taken down.
		`UPDATE communities SET status = CASE
				WHEN ${isApproved} THEN status_was
				WHEN status_was = 'parked' AND NOT EXISTS (
					SELECT 1 FROM candidates WHERE community_id = communities.id
						AND decision NOT IN ('approved', 'parked')
				) THEN status_was
				ELSE 'hidden'
			END
			FROM joins AS made
			WHERE ${where} AND ${canUndo} AND communities.id = made.community_id
				AND communities.status = 'hidden'`,
		// Last, because the others go by it.
		`UPDATE joins AS made SET undone_at = unixepoch() WHERE ${where} AND ${canUndo}`,
	].map((sql) => db.prepare(sql).bind(id));
}

/** False when nothing was joined, because one of the two changed in the meantime. */
export async function joinFind(db: D1Database, find: number, into: number): Promise<boolean> {
	const url = await db
		.prepare("SELECT url FROM candidates WHERE id = ?")
		.bind(find)
		.first<string>("url");
	if (url === null || webHost(url) === null) {
		return false;
	}
	return join(db, [
		// It waits again when the approval of the listing that it was joined to was undone.
		...undoJoins(
			db,
			`made.candidate_id = ?1
				AND (SELECT status FROM communities WHERE communities.id = made.into_id) = 'hidden'`,
			find,
		),
		db
			.prepare(
				`INSERT INTO joins (into_id, candidate_id, added)
				SELECT ?2, find.id, json_object(
					'links', json_array(json_object(
						'url', find.url, 'key', find.url_key, 'kind', ?3,
						-- As when it is approved, the address is the reviewer's if its source can't be displayed.
						'source', iif(can_display = 1, ${keptSource("find.source_id")}, NULL)
					)),
					'mentions', json((
						SELECT json_group_array(json_object('by', mentioned_by, 'how', 'link', 'day', last_seen_day))
						FROM lead_mentions WHERE candidate_id = find.id AND mentioned_by <> ?2
							AND ${canMention("mentioned_by")}
							AND mentioned_by NOT IN (SELECT mentioned_by FROM mentions WHERE community_id = ?2)
					))
				)
				FROM (SELECT 1) LEFT JOIN candidates AS find ON find.id = ?1
					AND find.decision = 'pending' AND find.url_key IS NOT NULL
					AND NOT ${isRemoved} AND ${otherListing} IS NULL AND ${attachedTo("find.url_key")} IS NULL
					AND NOT EXISTS (
						SELECT 1 FROM joins WHERE joins.candidate_id = find.id AND undone_at IS NULL
					)
					AND EXISTS (
						SELECT 1 FROM communities AS listing WHERE listing.id = ?2 AND ${canJoin("listing")}
							AND listing.url_key IS NOT find.url_key
					)
				LEFT JOIN sources ON sources.id = find.source_id`,
			)
			.bind(find, into, kindOf(url)),
		...addRows(db, "candidate_id", find),
	]);
}

/**
 * Whether a listing can get the tags of another: nothing may be added to tags that are withheld, and
 * a list of tags has one source to credit. The reviewer and our own reading need no credit.
 */
const canShareTags = `NOT EXISTS (
	SELECT 1 FROM detail_sources AS theirs WHERE community_id IN (?1, ?2) AND detail = 'tags' AND (
		withheld = 1 OR community_id = ?1 AND source_id IS NOT ${ownSource} AND source_id IS NOT ${reviewer}
			AND source_id IS NOT (
				SELECT source_id FROM detail_sources WHERE community_id = ?2 AND detail = 'tags'
			)
	)
)`;

/** The address of a listing and its links, without those that the other one has. As JSON. */
const gainedLinks = `(
	SELECT json_group_array(json_object(
		'url', url, 'key', url_key, 'kind', iif(kind = 'forum', 'other', kind),
		'source', ${keptSource("gained.source_id")}
	)) FROM (
		SELECT *, min(place) FROM (
			SELECT url, url_key, 1 AS place,
				coalesce((
					SELECT kind FROM community_links AS same
					WHERE same.community_id = communities.id AND same.url_key = communities.url_key
				), ?3) AS kind,
				(
					SELECT source_id FROM detail_sources
					WHERE community_id = communities.id AND detail = 'address'
				) AS source_id
			FROM communities WHERE id = ?1 AND url IS NOT NULL
			UNION ALL SELECT url, url_key, 2, kind, source_id FROM community_links WHERE community_id = ?1
		) GROUP BY url_key
	) AS gained
	WHERE url_key IS NOT (SELECT url_key FROM communities WHERE id = ?2) AND NOT EXISTS (
		SELECT 1 FROM community_links AS own
		WHERE own.community_id = ?2 AND (own.url_key = gained.url_key OR own.url = gained.url)
	)
)`;

/** False when nothing was merged, because one of the two changed in the meantime. */
export async function mergeListing(db: D1Database, from: number, into: number): Promise<boolean> {
	const listing = await oneListing(db, from);
	if (listing === undefined) {
		return false;
	}
	return join(db, [
		// What the other listing gets is worked out here, before anything changes.
		db
			.prepare(
				`INSERT INTO joins (into_id, community_id, status_was, added)
				SELECT ?2, listing.id, listing.status, json_object(
					'links', json(${gainedLinks}),
					'tags', json((
						SELECT json_group_array(tag) FROM community_tags
						WHERE community_id = ?1 AND ${canShareTags}
							AND tag NOT IN (SELECT tag FROM community_tags WHERE community_id = ?2)
					)),
					'mentions', json((
						SELECT json_group_array(json_object(
							'by', mentioned_by, 'how', how, 'day', last_seen_day, 'source', source_id
						)) FROM mentions WHERE community_id = ?1 AND mentioned_by <> ?2
							AND NOT ${isLeftOut("mentioned_by")}
							AND mentioned_by NOT IN (SELECT mentioned_by FROM mentions WHERE community_id = ?2)
					)),
					'mentioned', json((
						SELECT json_group_array(json_object(
							'of', community_id, 'how', how, 'day', last_seen_day, 'source', source_id
						)) FROM mentions WHERE mentioned_by = ?1 AND community_id <> ?2
							AND community_id NOT IN (SELECT community_id FROM mentions WHERE mentioned_by = ?2)
					)),
					'leads', json((
						SELECT json_group_array(json_object(
							'find', candidate_id, 'day', last_seen_day, 'friends', from_friends
						))
						FROM lead_mentions WHERE mentioned_by = ?1
							AND candidate_id NOT IN (SELECT candidate_id FROM lead_mentions WHERE mentioned_by = ?2)
							AND candidate_id NOT IN (SELECT id FROM candidates WHERE community_id = ?2)
					))
				)
				FROM (SELECT 1) LEFT JOIN communities AS listing ON listing.id = ?1 AND ?1 <> ?2
					AND ${canJoin("listing")}
					AND NOT EXISTS (SELECT 1 FROM reports WHERE community_id = listing.id)
					AND EXISTS (
						SELECT 1 FROM communities AS other WHERE other.id = ?2 AND ${canJoin("other")}
					)`,
			)
			.bind(from, into, listing.url === null ? "site" : kindOf(listing.url)),
		...addRows(db, "community_id", from),
		db.prepare("UPDATE communities SET status = 'hidden' WHERE id = ?").bind(from),
	]);
}

/** False when there is nothing to undo. */
export async function undoJoin(db: D1Database, made: number): Promise<boolean> {
	const results = await db.batch(undoJoins(db, "made.id = ?1", made));
	return (results.at(-1)?.meta.changes ?? 0) > 0;
}

/** Latest first. One more than fit on a page, to show whether there is a next. */
export async function joinsMade(db: D1Database, page: number): Promise<Array<Join>> {
	const { results } = await db
		.prepare(
			`SELECT made.id, iif(made.community_id IS NULL, 'find', 'listing') AS kind, joined_at, undone_at,
				coalesce(joined.name, find.name) AS name, joined.language,
				iif(made.community_id IS NULL, find.url, joined.url) AS url, ${canUndo} AS can_undo,
				target.id AS into_id, target.slug AS into_slug, target.name AS into_name,
				target.language AS into_language
			FROM joins AS made JOIN communities AS target ON target.id = made.into_id
			LEFT JOIN communities AS joined ON joined.id = made.community_id
			LEFT JOIN candidates AS find ON find.id = made.candidate_id
			ORDER BY made.id DESC LIMIT ? OFFSET ?`,
		)
		.bind(pageSize + 1, (page - 1) * pageSize)
		.all<
			Omit<Join, "into"> & {
				into_id: number;
				into_slug: string | null;
				into_name: string;
				into_language: string | null;
			}
		>();
	return results.map(
		({ into_id: id, into_slug: slug, into_name: name, into_language: language, ...made }) => ({
			...made,
			into: { id, slug, name, language },
		}),
	);
}
