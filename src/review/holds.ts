import { shown } from "../communities/query.ts";

/** An unusual change that keeps a community off some leaderboards, or did. */
export interface HeldChange {
	id: number;
	change: "posts" | "founded";
	day: number;
	was: number;
	became: number;
	decision: "real" | "not-real" | null;
	decided_at: number | null;
	/** 1 while the numbers on the boards still include it, so that undoing has an effect. */
	matters: number;
	community_id: number;
	slug: string | null;
	name: string;
	language: string | null;
	url: string | null;
}

export type HoldDecision = "real" | "not-real";

/** The changes that the numbers on the boards include now. */
const matters = `SELECT 1 FROM board_numbers WHERE board_numbers.community_id = board_holds.community_id
	AND board_holds.id IN (posts_hold, founded_hold)`;

/**
 * How many changes wait for a decision, as SQL. Without the setting for the boards it is NULL, and
 * the review area doesn't mention them.
 */
export const heldCount = `iif(
	(SELECT value FROM settings WHERE name = 'board_places') > 0,
	(SELECT count(*) FROM board_holds JOIN communities ON communities.id = community_id
		WHERE decision IS NULL AND ${shown}),
	NULL
)`;

/** One page of the changes that wait, oldest first, or of the decisions, latest first. */
export async function findHolds(
	db: D1Database,
	decided: boolean,
	limit: number,
	page = 1,
): Promise<Array<HeldChange>> {
	const { results } = await db
		.prepare(
			`SELECT board_holds.id, change, day, was, became, decision, decided_at,
				EXISTS (${matters}) AS matters, community_id, slug, name, language, url
			FROM board_holds JOIN communities ON communities.id = community_id
			WHERE ${decided ? "decision IS NOT NULL" : `decision IS NULL AND ${shown}`}
			ORDER BY ${decided ? "decided_at DESC, board_holds.id DESC" : "board_holds.id"}
			LIMIT ? OFFSET ?`,
		)
		.bind(limit, (page - 1) * limit)
		.all<HeldChange>();
	return results;
}

/** Decides about a change that waits. False when that was already done, or is no longer needed. */
export async function decideHold(
	db: D1Database,
	id: number,
	decision: HoldDecision,
): Promise<boolean> {
	const { meta } = await db
		.prepare(
			`UPDATE board_holds SET decision = ?2, decided_at = unixepoch()
			WHERE id = ?1 AND decision IS NULL`,
		)
		.bind(id, decision)
		.run();
	return meta.changes > 0;
}

/** Puts a change back to waiting, which keeps the community off those boards again. */
export async function undoHold(db: D1Database, id: number): Promise<boolean> {
	const { meta } = await db
		.prepare(
			`UPDATE board_holds SET decision = NULL, decided_at = NULL
			WHERE id = ? AND decision IS NOT NULL AND EXISTS (${matters})`,
		)
		.bind(id)
		.run();
	return meta.changes > 0;
}
