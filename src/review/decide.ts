import { isMerged } from "../communities/merged.ts";
import { attachedTo, isPlaceOfRemoved } from "../communities/places.ts";
import { giveSlugs } from "../communities/slugs.ts";
import { canBeSecondHand, copyMentions, isLeftOut } from "../discovery/mentions.ts";
import { keepForPerson } from "../discovery/looks.ts";
import type { Unopened } from "../discovery/unopened.ts";
import type { Details } from "./details.ts";
import type { Legal } from "../legal.ts";
import type { GivenReason } from "./reject-reasons.ts";
import { lastReason } from "./reject-reasons.ts";
import { recordSources } from "./sources.ts";

/**
 * What a person can decide about a find. Older decisions can also be "adult", which was a way to
 * turn a find down before adult content stopped being a reason to.
 */
export type FindDecision = "approved" | "parked" | "rejected";

/**
 * Makes a decision and everything that follows from it, or nothing at all.
 *
 * The first statement adds the row to `decisions`, for whatever its SELECT finds still open. When
 * something else was decided first, that finds nothing, the row breaks the constraint and the
 * database undoes the whole batch. So the other statements don't have to check again, and a double
 * click or a second tab can't change anything.
 */
async function decide(db: D1Database, statements: Array<D1PreparedStatement>): Promise<boolean> {
	try {
		await db.batch(statements);
		return true;
	} catch (error) {
		if (error instanceof Error && error.message.includes("decides_something")) {
			return false;
		}
		throw error;
	}
}

/** What stands in the way of approving or parking a find. */
export interface Obstacles {
	decision: string;
	url: string | null;
	/** Empty too when its source may not be displayed, because the mention can't be shown. */
	foundFrom: number | null;
	/** 1 for a find with an address that can still be listed as second-hand. */
	canBeSecondHand: number;
	/** Why the crawler couldn't open it, if it tried. */
	unopened: Unopened | null;
	/** We took this community down after a report. */
	isRemoved: number;
	/** The listing that already has this address, unless it came from this same find. */
	listing: number | null;
	/** The listing whose own page links to this address as one of its places. */
	placeOf: number | null;
}

// The listing of a find that was approved before can have another address by now.
export const isRemoved = `(
	EXISTS (
		SELECT 1 FROM removals WHERE status <> 'rejected' AND url_key IN (
			find.url_key, (SELECT url_key FROM communities WHERE id = find.community_id)
		)
	)
	OR EXISTS (SELECT 1 FROM communities WHERE id = find.community_id AND status = 'removed')
	OR ${isPlaceOfRemoved("find.url_key")}
)`;

export const otherListing = `(
	SELECT id FROM communities WHERE url_key = find.url_key AND id IS NOT find.community_id
)`;

const mentionedBy = `(
	SELECT find.found_from FROM sources WHERE sources.id = find.source_id AND can_display = 1
		AND NOT ${isLeftOut("find.found_from")}
)`;

/** The same for several finds, by their number. A find that doesn't exist is left out. */
export async function findObstacles(
	db: D1Database,
	ids: Array<number>,
): Promise<Map<number, Obstacles>> {
	const { results } = await db
		.prepare(
			`SELECT id, decision, url, ${mentionedBy} AS foundFrom, ${isRemoved} AS isRemoved,
				${canBeSecondHand} AS canBeSecondHand, unopened,
				${otherListing} AS listing, ${attachedTo("find.url_key")} AS placeOf
			FROM candidates AS find WHERE id IN (SELECT value FROM json_each(?))`,
		)
		.bind(JSON.stringify(ids))
		.all<Obstacles & { id: number }>();
	return new Map(results.map(({ id, ...obstacles }) => [id, obstacles]));
}

/** What sorting suggested, kept with the decision. Empty when the find was never sorted. */
const suggested = `(
	SELECT scope FROM candidates WHERE id = ?1 AND scope_reason IS NOT NULL
)`;

/** A find to list, with the details of its listing. */
export interface Item {
	id: number;
	details: Details;
	/** Whether approving it also lets the crawler visit. See `canVisit`. */
	visit: boolean;
	/** What it asks for, if that was in the form. Without it, that stays as it was. */
	legal?: Legal;
}

/** The same as JSON for the statements below, which find the address of a listing by themselves. */
const asItems = (finds: Array<Item>): string =>
	JSON.stringify(finds.map(({ id, details, visit }) => ({ id, address: null, visit, ...details })));

/** Gives the listings of these finds their details, and records where each detail came from. */
function saveDetails(
	db: D1Database,
	finds: Array<Item>,
	isEdit = false,
): Array<D1PreparedStatement> {
	const items = asItems(finds);
	return [
		db
			.prepare(
				`UPDATE candidates SET notice = item.value ->> 'notice', terms = item.value ->> 'terms'
				FROM json_each(?) AS item WHERE candidates.id = item.value ->> 'id'`,
			)
			.bind(JSON.stringify(finds.flatMap(({ id, legal }) => (legal ? [{ id, ...legal }] : [])))),
		// Before the details change, because this compares them with what was typed.
		...recordSources(db, items, isEdit),
		db
			.prepare(
				`UPDATE communities
				SET name = item.value ->> 'name', summary = item.value ->> 'summary',
					type = item.value ->> 'type', language = item.value ->> 'language',
					region = item.value ->> 'region'
				FROM json_each(?) AS item JOIN candidates AS find ON find.id = item.value ->> 'id'
				WHERE communities.id = find.community_id`,
			)
			.bind(items),
		db
			.prepare(
				`DELETE FROM community_tags WHERE (community_id, tag) IN (
					SELECT community_id, old.tag
					FROM json_each(?) AS item JOIN candidates AS find ON find.id = item.value ->> 'id'
					JOIN community_tags AS old USING (community_id)
					WHERE old.tag NOT IN (SELECT value FROM json_each(item.value, '$.tags'))
				)`,
			)
			.bind(items),
		db
			.prepare(
				`INSERT INTO community_tags (community_id, tag)
				SELECT find.community_id, typed.value
				FROM json_each(?) AS item JOIN candidates AS find ON find.id = item.value ->> 'id'
				JOIN json_each(item.value, '$.tags') AS typed
				WHERE true ON CONFLICT DO NOTHING`,
			)
			.bind(items),
	];
}

/**
 * Approves finds, or parks them as single-game: all of them, or none if one can't be. The listing
 * of each is new, or the one it had before an earlier decision was undone, which keeps its number
 * and history.
 *
 * A find without an address is always second-hand, and has to be on its own here. `secondHand` is
 * for finds that have an address.
 *
 * Approving a find that the crawler can open also lets it visit, by adding a row to `checks`. The
 * crawler takes the first reading when it next plans a day. Parking and second-hand never do that.
 */
export async function list(
	db: D1Database,
	finds: Array<Item>,
	decision: "approved" | "parked",
	secondHand = false,
): Promise<boolean> {
	const approved = decision === "approved";
	const ids = finds.map(({ id }) => id);
	const items = asItems(finds);
	const isDone = await decide(db, [
		// A group known only by name needs a mention, which is all the evidence there is for it.
		db
			.prepare(
				`INSERT INTO decisions (candidate_id, decision, suggested)
				SELECT find.id, ?2, iif(find.scope_reason IS NULL, NULL, find.scope)
				FROM json_each(?1) AS item LEFT JOIN candidates AS find
					ON find.id = item.value AND decision = 'pending' AND NOT ${isRemoved}
						AND ${otherListing} IS NULL AND ${attachedTo("find.url_key")} IS NULL
						AND NOT ${isMerged("find.community_id")}
						AND (?2 = 'parked' OR url IS NOT NULL OR ${mentionedBy} IS NOT NULL)
						AND (?3 = 0 OR ${canBeSecondHand})`,
			)
			.bind(JSON.stringify(ids), decision, Number(secondHand)),
		db
			.prepare(
				`INSERT INTO communities (url, url_key, name, evidence)
				SELECT url, url_key, item.value ->> 'name', iif(url IS NULL OR ?2, 'second-hand', 'measured')
				FROM json_each(?1) AS item JOIN candidates ON candidates.id = item.value ->> 'id'
				WHERE community_id IS NULL`,
			)
			.bind(items, Number(secondHand)),
		// Without an address, it is the only new listing, so it has the latest number.
		db
			.prepare(
				`UPDATE candidates SET decision = ?2, decided_at = unixepoch(),
					community_id = coalesce(
						community_id,
						(SELECT id FROM communities WHERE communities.url_key = candidates.url_key),
						last_insert_rowid()
					)
				WHERE id IN (SELECT value FROM json_each(?1))`,
			)
			.bind(JSON.stringify(ids), decision),
		...saveDetails(db, finds),
		db
			.prepare(
				`UPDATE communities
				SET scope = ?2, status = ?3, evidence = CASE
					WHEN ?4 THEN 'second-hand'
					WHEN find.url IS NOT NULL THEN 'measured'
					ELSE communities.evidence
				END
				FROM json_each(?1) AS item JOIN candidates AS find ON find.id = item.value
				WHERE communities.id = find.community_id`,
			)
			.bind(
				JSON.stringify(ids),
				approved ? "multi" : "single",
				approved ? "listed" : "parked",
				Number(secondHand),
			),
		db
			.prepare(
				`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day, source_id)
				SELECT community_id, found_from, 'name', found_at / 86400, source_id FROM candidates
				WHERE id IN (SELECT value FROM json_each(?)) AND url IS NULL
					AND found_from IS NOT NULL AND NOT ${isLeftOut("found_from")}
				ON CONFLICT DO NOTHING`,
			)
			.bind(JSON.stringify(ids)),
		copyMentions(db, ids),
		...(approved && !secondHand
			? [
					db
						.prepare(
							`INSERT INTO checks (community_id)
							SELECT find.community_id
							FROM json_each(?) AS item JOIN candidates AS find ON find.id = item.value ->> 'id'
							WHERE item.value ->> 'visit' = 1 AND find.url IS NOT NULL AND find.unopened IS NULL
							ON CONFLICT DO NOTHING`,
						)
						.bind(items),
				]
			: []),
	]);
	if (isDone && approved) {
		await giveSlugs(db);
	}
	return isDone;
}

/** SQL for whether the listing of an approved find is on the site, where its details can be changed. */
export const isEditable = "find.decision = 'approved' AND listing.status = 'listed'";

/** The listing of an approved find, or nothing when it isn't on the site any more. */
export async function editableListing(
	db: D1Database,
	find: number,
): Promise<{ id: number; slug: string | null } | undefined> {
	const listing = await db
		.prepare(
			`SELECT listing.id, slug FROM candidates AS find
			JOIN communities AS listing ON listing.id = find.community_id
			WHERE find.id = ? AND ${isEditable}`,
		)
		.bind(find)
		.first<{ id: number; slug: string | null }>();
	return listing ?? undefined;
}

/**
 * Changes the details of a listing that was approved. The approval, the address of its page, its
 * numbers and the crawler's visits stay. False when it isn't on the site any more. If that changes
 * right after the check, the details are saved with the hidden listing, where they do no harm.
 */
export async function edit(
	db: D1Database,
	id: number,
	details: Details,
	legal: Legal | undefined,
): Promise<boolean> {
	if ((await editableListing(db, id)) === undefined) {
		return false;
	}
	await db.batch(saveDetails(db, [{ id, details, visit: false, legal }], true));
	return true;
}

/** Rejects a find. Without a reason, it keeps the one that was given for it before, if any. */
export function turnDown(db: D1Database, id: number, reason?: GivenReason): Promise<boolean> {
	return decide(db, [
		db
			.prepare(
				`INSERT INTO decisions (candidate_id, decision, suggested, reason) VALUES (
					(
						SELECT id FROM candidates AS find WHERE id = ?1 AND decision = 'pending'
							AND ${attachedTo("find.url_key")} IS NULL
					), 'rejected', ${suggested}, coalesce(?2, ${lastReason("?1")})
				)`,
			)
			.bind(id, reason ?? null),
		db
			.prepare("UPDATE candidates SET decision = 'rejected', decided_at = unixepoch() WHERE id = ?")
			.bind(id),
	]);
}

/**
 * Whether a listing may be on the site as far as its find is concerned. Without this, undoing could
 * show a listing whose approval was undone in the meantime.
 */
export const isApproved = `NOT EXISTS (
	SELECT 1 FROM candidates WHERE community_id = communities.id AND decision <> 'approved'
)`;

/**
 * Takes the listing of a report off the site for good, along with every report about it. Its
 * address stays in `removals`, so that nothing adds it again. A group known only by name has no
 * address to keep, so this can't be done for one.
 */
export function takeDown(db: D1Database, report: number): Promise<boolean> {
	const listing = `FROM reports JOIN communities ON communities.id = community_id
		WHERE reports.id = ?1 AND url_key IS NOT NULL AND status <> 'removed'`;
	return decide(db, [
		// First, because the decision refers to it. It is undone when there is nothing to decide.
		db
			.prepare(
				`INSERT INTO removals (url_key, status, decided_at)
				SELECT url_key, 'approved', unixepoch() ${listing}
				ON CONFLICT DO UPDATE SET status = 'approved', decided_at = excluded.decided_at`,
			)
			.bind(report),
		db
			.prepare(
				`INSERT INTO decisions (removal_key, decision, listing_was)
				VALUES ((SELECT url_key ${listing}), 'approved', (SELECT status ${listing}))`,
			)
			.bind(report),
		db
			.prepare(
				`UPDATE communities SET status = 'removed'
				WHERE id = (SELECT community_id FROM reports WHERE id = ?)`,
			)
			.bind(report),
		// Notes may hold personal details, so they go as soon as a report is handled.
		db
			.prepare(
				`DELETE FROM reports
				WHERE community_id = (SELECT community_id FROM reports WHERE id = ?)`,
			)
			.bind(report),
	]);
}

/** Deletes a report and leaves its listing alone. False when it is gone already. */
export async function closeReport(db: D1Database, report: number): Promise<boolean> {
	const { meta } = await db.prepare("DELETE FROM reports WHERE id = ?").bind(report).run();
	return meta.changes > 0;
}

/** True when no later decision was made about the same find or address. Expects `decisions AS made`. */
export const isLatest = `NOT EXISTS (
	SELECT 1 FROM decisions AS later WHERE later.id > made.id
		AND (later.candidate_id = made.candidate_id OR later.removal_key = made.removal_key)
)`;

/** Puts a find back in the queue, and takes its listing off the site. The row stays. */
function undoFind(db: D1Database, made: number, id: number): Promise<boolean> {
	return decide(db, [
		db
			.prepare(
				`INSERT INTO decisions (candidate_id, decision) VALUES ((
					SELECT candidates.id FROM decisions AS made JOIN candidates ON candidates.id = candidate_id
					WHERE made.id = ?1 AND made.decision = candidates.decision AND ${isLatest}
				), 'undone')`,
			)
			.bind(made),
		db
			.prepare("UPDATE candidates SET decision = 'pending', decided_at = NULL WHERE id = ?")
			.bind(id),
		keepForPerson(db, id),
		db
			.prepare(
				`UPDATE communities SET status = 'hidden'
				WHERE id = (SELECT community_id FROM candidates WHERE id = ?)
					AND status IN ('listed', 'parked')`,
			)
			.bind(id),
		// The crawler also visits hidden listings. One that nobody approves of must be left alone.
		db
			.prepare(
				"DELETE FROM checks WHERE community_id = (SELECT community_id FROM candidates WHERE id = ?)",
			)
			.bind(id),
	]);
}

/** Brings back a listing that was taken down, as it was before. Its reports are gone for good. */
function undoTakeDown(
	db: D1Database,
	made: number,
	key: string,
	listingWas: string | null,
): Promise<boolean> {
	return decide(db, [
		db
			.prepare(
				`INSERT INTO decisions (removal_key, decision) VALUES ((
					SELECT url_key FROM decisions AS made JOIN removals ON url_key = removal_key
					WHERE made.id = ?1 AND made.decision = 'approved' AND status = 'approved' AND ${isLatest}
				), 'undone')`,
			)
			.bind(made),
		db
			.prepare(
				`UPDATE communities SET status = iif(?2 = 'listed' AND NOT ${isApproved}, 'hidden', ?2)
				WHERE url_key = ?1 AND status = 'removed' AND ?2 IS NOT NULL`,
			)
			.bind(key, listingWas),
		db
			.prepare(
				"UPDATE removals SET status = 'rejected', decided_at = unixepoch() WHERE url_key = ?",
			)
			.bind(key),
	]);
}

/** Undoes a decision, going by its row in `decisions`. False when there is nothing left to undo. */
export async function undo(db: D1Database, made: number): Promise<boolean> {
	const row = await db
		.prepare("SELECT candidate_id, removal_key, listing_was FROM decisions WHERE id = ?")
		.bind(made)
		.first<{
			candidate_id: number | null;
			removal_key: string | null;
			listing_was: string | null;
		}>();
	if (row === null) {
		return false;
	}
	if (row.candidate_id !== null) {
		return undoFind(db, made, row.candidate_id);
	}
	return row.removal_key !== null && undoTakeDown(db, made, row.removal_key, row.listing_was);
}
