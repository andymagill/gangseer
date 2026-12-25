import { canBeSecondHand, copyMentions, isLeftOut } from "../discovery/mentions.ts";
import { keepForPerson } from "../discovery/looks.ts";
import type { Details } from "./details.ts";
import { recordSources } from "./sources.ts";

export type FindDecision = "approved" | "parked" | "rejected" | "adult";
export type RemovalDecision = "approved" | "rejected";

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
	/** Someone asked us to leave this community out. */
	isRemoved: number;
	/** The listing that already has this address, unless it came from this same find. */
	listing: number | null;
}

// The listing of a find that was approved before can have another address by now.
const isRemoved = `(
	EXISTS (
		SELECT 1 FROM removals WHERE status <> 'rejected' AND url_key IN (
			find.url_key, (SELECT url_key FROM communities WHERE id = find.community_id)
		)
	)
	OR EXISTS (SELECT 1 FROM communities WHERE id = find.community_id AND status = 'removed')
)`;

const otherListing = `(
	SELECT id FROM communities WHERE url_key = find.url_key AND id IS NOT find.community_id
)`;

const mentionedBy = `(
	SELECT find.found_from FROM sources WHERE sources.id = find.source_id AND can_display = 1
		AND NOT ${isLeftOut("find.found_from")}
)`;

export async function findObstacles(db: D1Database, id: number): Promise<Obstacles | null> {
	return await db
		.prepare(
			`SELECT decision, url, ${mentionedBy} AS foundFrom, ${isRemoved} AS isRemoved,
				${canBeSecondHand} AS canBeSecondHand,
				${otherListing} AS listing
			FROM candidates AS find WHERE id = ?`,
		)
		.bind(id)
		.first<Obstacles>();
}

/** What sorting suggested, kept with the decision. Empty when the find was never sorted. */
const suggested = `(
	SELECT scope FROM candidates WHERE id = ?1 AND scope_reason IS NOT NULL
)`;

/**
 * Approves a find, or parks it as single-game. Its listing is new, or the one it had before an
 * earlier decision was undone, which keeps its number and history.
 *
 * A find without an address is always second-hand. `secondHand` is for one that has an address.
 *
 * This never adds a row to `checks`: that is a separate decision, to let the crawler visit.
 */
export function list(
	db: D1Database,
	id: number,
	decision: "approved" | "parked",
	details: Details,
	secondHand = false,
): Promise<boolean> {
	const approved = decision === "approved";
	return decide(db, [
		// A group known only by name needs a mention, which is all the evidence there is for it.
		db
			.prepare(
				`INSERT INTO decisions (candidate_id, decision, suggested) VALUES ((
					SELECT id FROM candidates AS find
					WHERE id = ?1 AND decision = 'pending' AND NOT ${isRemoved} AND ${otherListing} IS NULL
						AND (?2 = 'parked' OR url IS NOT NULL OR ${mentionedBy} IS NOT NULL)
						AND (?3 = 0 OR ${canBeSecondHand})
				), ?2, ${suggested})`,
			)
			.bind(id, decision, Number(secondHand)),
		db
			.prepare(
				`INSERT INTO communities (url, url_key, name, evidence)
				SELECT url, url_key, ?2, iif(url IS NULL OR ?3, 'second-hand', 'measured')
				FROM candidates WHERE id = ?1 AND community_id IS NULL`,
			)
			.bind(id, details.name, Number(secondHand)),
		db
			.prepare(
				`UPDATE candidates SET decision = ?2, decided_at = unixepoch(),
					community_id = coalesce(community_id, last_insert_rowid())
				WHERE id = ?1`,
			)
			.bind(id, decision),
		// Before the details change, because this compares them with what was typed.
		...recordSources(db, id, details),
		db
			.prepare(
				`UPDATE communities
				SET name = ?2, summary = ?3, type = ?4, language = ?5, region = ?6, scope = ?7, status = ?8,
					evidence = CASE
						WHEN ?9 THEN 'second-hand'
						WHEN (SELECT url FROM candidates WHERE id = ?1) IS NOT NULL THEN 'measured'
						ELSE evidence
					END
				WHERE id = (SELECT community_id FROM candidates WHERE id = ?1)`,
			)
			.bind(
				id,
				details.name,
				details.summary,
				details.type,
				details.language,
				details.region,
				approved ? "multi" : "single",
				approved ? "listed" : "parked",
				Number(secondHand),
			),
		db
			.prepare(
				`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day, source_id)
				SELECT community_id, found_from, 'name', found_at / 86400, source_id FROM candidates
				WHERE id = ? AND url IS NULL AND found_from IS NOT NULL AND NOT ${isLeftOut("found_from")}
				ON CONFLICT DO NOTHING`,
			)
			.bind(id),
		copyMentions(db, id),
	]);
}

export function turnDown(
	db: D1Database,
	id: number,
	decision: "rejected" | "adult",
): Promise<boolean> {
	return decide(db, [
		db
			.prepare(
				`INSERT INTO decisions (candidate_id, decision, suggested) VALUES (
					(SELECT id FROM candidates WHERE id = ?1 AND decision = 'pending'), ?2, ${suggested}
				)`,
			)
			.bind(id, decision),
		db
			.prepare("UPDATE candidates SET decision = ?2, decided_at = unixepoch() WHERE id = ?1")
			.bind(id, decision),
	]);
}

/**
 * Whether a listing may be on the site as far as its find is concerned. Without this, a decision
 * about a removal could show a listing whose approval was undone in the meantime.
 */
const isApproved = `NOT EXISTS (
	SELECT 1 FROM candidates WHERE community_id = communities.id AND decision <> 'approved'
)`;

/**
 * Decides a removal request. The time it was made is checked too, so that an old tab can't decide
 * a newer request for the same community, with a note that nobody has read.
 */
export function decideRemoval(
	db: D1Database,
	key: string,
	requestedAt: number,
	decision: RemovalDecision,
): Promise<boolean> {
	// listing_was stays empty when the decision doesn't change the listing.
	const changed =
		decision === "approved"
			? "status <> 'removed'"
			: "status = 'hidden' AND (SELECT hid_listing FROM removals WHERE url_key = ?1) = 1";
	return decide(db, [
		db
			.prepare(
				`INSERT INTO decisions (removal_key, decision, listing_was) VALUES (
					(SELECT url_key FROM removals
						WHERE url_key = ?1 AND requested_at = ?2 AND status = 'pending'),
					?3,
					(SELECT status FROM communities WHERE url_key = ?1 AND ${changed})
				)`,
			)
			.bind(key, requestedAt, decision),
		db
			.prepare(
				decision === "approved"
					? `UPDATE communities SET status = 'removed' WHERE url_key = ?1 AND ${changed}`
					: `UPDATE communities SET status = 'listed'
						WHERE url_key = ?1 AND ${changed} AND ${isApproved}`,
			)
			.bind(key),
		// The note may hold personal details, so it goes as soon as the request is decided.
		db
			.prepare(
				`UPDATE removals SET status = ?2, decided_at = unixepoch(), note = NULL,
					hid_listing = iif(?2 = 'rejected', 0, hid_listing)
				WHERE url_key = ?1`,
			)
			.bind(key, decision),
	]);
}

/** True when no later decision was made about the same find or request. Expects `decisions AS made`. */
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

/** Makes a request wait again, with its listing as it was. Its note is gone for good. */
function undoRemoval(
	db: D1Database,
	made: number,
	key: string,
	decision: string,
	listingWas: string | null,
): Promise<boolean> {
	const guard = db
		.prepare(
			`INSERT INTO decisions (removal_key, decision) VALUES ((
				SELECT url_key FROM decisions AS made JOIN removals ON url_key = removal_key
				WHERE made.id = ?1 AND made.decision = removals.status AND ${isLatest}
			), 'undone')`,
		)
		.bind(made);
	const reopen = "UPDATE removals SET status = 'pending', decided_at = NULL";
	if (decision === "approved") {
		return decide(db, [
			guard,
			db
				.prepare(
					`UPDATE communities SET status = iif(?2 = 'listed' AND NOT ${isApproved}, 'hidden', ?2)
					WHERE url_key = ?1 AND status = 'removed' AND ?2 IS NOT NULL`,
				)
				.bind(key, listingWas),
			db.prepare(`${reopen} WHERE url_key = ?`).bind(key),
		]);
	}
	// The request had hidden the listing, so it hides it again.
	const hides = `status = 'listed' AND ?2 = 'hidden'`;
	return decide(db, [
		guard,
		db
			.prepare(
				`${reopen}, hid_listing = EXISTS (
					SELECT 1 FROM communities WHERE url_key = ?1 AND ${hides}
				) WHERE url_key = ?1`,
			)
			.bind(key, listingWas),
		db
			.prepare(`UPDATE communities SET status = 'hidden' WHERE url_key = ?1 AND ${hides}`)
			.bind(key, listingWas),
	]);
}

/** Undoes a decision, going by its row in `decisions`. False when there is nothing left to undo. */
export async function undo(db: D1Database, made: number): Promise<boolean> {
	const row = await db
		.prepare("SELECT candidate_id, removal_key, decision, listing_was FROM decisions WHERE id = ?")
		.bind(made)
		.first<{
			candidate_id: number | null;
			removal_key: string | null;
			decision: string;
			listing_was: string | null;
		}>();
	if (row === null) {
		return false;
	}
	if (row.candidate_id !== null) {
		return undoFind(db, made, row.candidate_id);
	}
	return (
		row.removal_key !== null &&
		undoRemoval(db, made, row.removal_key, row.decision, row.listing_was)
	);
}
