import type { FilterSettings } from "../settings.ts";
import { readFilterSettings } from "../settings.ts";
import { recordEffort } from "./leads.ts";
import type { Found, Verdict } from "./verdict.ts";

/** Finds that the filter keeps out of the queue. Expects `looks`. */
export const isFiltered = "looks.filtered_at IS NOT NULL AND looks.restored_at IS NULL";

/** The same for a find, by its number. */
export function isFilteredFind(id: string): string {
	return `EXISTS (SELECT 1 FROM looks WHERE looks.candidate_id = ${id} AND ${isFiltered})`;
}

/** The part of a cleaned-up address before the path. */
const hostOf = (key: string): string =>
	`substr(${key}, 1, instr(replace(${key}, '?', '/') || '/', '/') - 1)`;

/** Everything at the host ?1. The three ranges cover it all, and let the search use an index. */
const isAtHost = `(url_key = ?1
	OR url_key >= ?1 || '/' AND url_key < ?1 || '0'
	OR url_key >= ?1 || '?' AND url_key < ?1 || '@')`;

/** Whether anyone at a host asked us to stay away. A second look could end up on their page. */
export async function askedToLeave(db: D1Database, host: string): Promise<boolean> {
	const found = await db
		.prepare(`SELECT 1 FROM removals WHERE status <> 'rejected' AND ${isAtHost}`)
		.bind(host)
		.first();
	return found !== null;
}

/** Whether a site refused the look at another of its leads, which counts for all of them. */
export async function hasRefused(db: D1Database, host: string, leadId: number): Promise<boolean> {
	const found = await db
		.prepare(
			// It starts from the site's own leads. This runs for every page the crawler opens, so it
			// may not go through every site that ever refused.
			`SELECT 1 FROM candidates CROSS JOIN looks ON looks.candidate_id = candidates.id
			WHERE reason = 'refused' AND candidates.id <> ?2 AND ${isAtHost} LIMIT 1`,
		)
		.bind(host, leadId)
		.first();
	return found !== null;
}

/**
 * The leads to look at, oldest first. What people suggested goes straight to a person, and so does
 * a lead that a person has seen. A site that refused once is not asked again for its other leads.
 */
export async function findUnseen(
	db: D1Database,
	suggestions: string,
	limit: number,
): Promise<Array<{ id: number; url: string }>> {
	const { results } = await db
		.prepare(
			`SELECT id, url FROM (
				SELECT *, ${hostOf("url_key")} AS host FROM candidates
				WHERE decision = 'pending' AND url IS NOT NULL AND community_id IS NULL
					AND unopened IS NULL AND unbacked = 0
			) AS lead
			WHERE source_id NOT IN (SELECT id FROM sources WHERE name = ?1)
				AND NOT EXISTS (SELECT 1 FROM looks WHERE candidate_id = lead.id)
				AND host NOT IN (SELECT ${hostOf("url_key")} FROM removals WHERE status <> 'rejected')
				AND host NOT IN (
					SELECT ${hostOf("url_key")} FROM looks JOIN candidates ON candidates.id = candidate_id
					WHERE reason = 'refused' AND url_key IS NOT NULL
				)
			ORDER BY found_at, id LIMIT ?2`,
		)
		.bind(suggestions, limit)
		.all<{ id: number; url: string }>();
	return results;
}

/**
 * Notes a verdict without a visit for leads whose source already counted enough active people, by
 * the same private thresholds. Many of their pages can't be read or turn the crawler away.
 */
export async function saveCounted(db: D1Database, suggestions: string, now: number): Promise<void> {
	const settings = await readFilterSettings(db);
	if (settings === undefined) {
		return;
	}
	const counted = { verdict: "keep", reason: "counted" } satisfies Verdict;
	await db
		.prepare(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, limits, is_trial)
			SELECT id, ?8, ?1, ?2, ?3, ?4 FROM candidates
			WHERE decision = 'pending' AND community_id IS NULL
				AND active_people >= ?5 AND active_days <= ?6
				AND source_id NOT IN (SELECT id FROM sources WHERE name = ?7)
			ON CONFLICT DO NOTHING`,
		)
		.bind(
			counted.verdict,
			counted.reason,
			limitsText(settings),
			settings.isOn ? 0 : 1,
			settings.filter_min_active,
			settings.filter_active_within_days,
			suggestions,
			now,
		)
		.run();
}

export interface Lead {
	id: number;
	url: string;
	name: string | null;
	lane_id: number | null;
}

/** A lead that still has to be judged. Nothing when a person was faster. */
export async function findLead(db: D1Database, id: number): Promise<Lead | null> {
	return await db
		.prepare(
			`SELECT id, url, name, lane_id FROM candidates
			WHERE id = ? AND decision = 'pending' AND url IS NOT NULL
				AND NOT EXISTS (SELECT 1 FROM looks WHERE candidate_id = candidates.id)`,
		)
		.bind(id)
		.first<Lead>();
}

/** The thresholds that a verdict depends on, spelled the same way every time. */
export function limitsText(settings: FilterSettings): string {
	return JSON.stringify([
		settings.filter_active_within_days,
		settings.filter_min_active,
		settings.filter_event_within_days,
	]);
}

/** Picks the share that goes to a person anyway. Every lead has the same chance. */
function isPicked(percent: number): boolean {
	const [number = 0] = crypto.getRandomValues(new Uint32Array(1));
	return number < (percent / 100) * 2 ** 32;
}

/**
 * Saves what the look found. The lead leaves the queue only when the filter is on, the verdict is to
 * drop it and it isn't picked as a check. It is never deleted, and never decided here.
 */
export async function saveVerdict(
	db: D1Database,
	lead: Lead,
	{ verdict, reason }: Verdict,
	found: Pick<Found, "pages" | "latestAt">,
	settings: FilterSettings,
	now: number,
): Promise<void> {
	const drops = settings.isOn && verdict === "drop";
	const isCheck = drops && isPicked(settings.filter_check_percent);
	const { meta } = await db
		.prepare(
			`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages, latest_day, limits,
				is_trial, is_check, filtered_at)
			SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM candidates
			WHERE id = ?1 AND decision = 'pending'
			ON CONFLICT DO NOTHING`,
		)
		.bind(
			lead.id,
			now,
			verdict,
			reason,
			found.pages,
			found.latestAt === undefined ? null : Math.floor(found.latestAt / 86_400),
			limitsText(settings),
			settings.isOn ? 0 : 1,
			isCheck ? 1 : 0,
			drops && !isCheck ? now : null,
		)
		.run();
	if (meta.changes > 0 && lead.lane_id !== null) {
		await recordEffort(db, lead.lane_id, { requests: found.pages, found: 0 }, now);
	}
}

/** Puts a filtered find back in the queue, for good. False when it wasn't filtered any more. */
export async function restore(db: D1Database, id: number): Promise<boolean> {
	const { meta } = await db
		.prepare(
			`UPDATE looks SET restored_at = unixepoch()
			WHERE candidate_id = ? AND ${isFiltered}
				AND EXISTS (SELECT 1 FROM candidates WHERE id = candidate_id AND decision = 'pending')`,
		)
		.bind(id)
		.run();
	return meta.changes > 0;
}

const toPerson = (where: string): string => `INSERT INTO looks (candidate_id, restored_at)
	SELECT id, unixepoch() FROM candidates WHERE ${where}
	ON CONFLICT DO UPDATE SET restored_at = excluded.restored_at WHERE restored_at IS NULL`;

/** Makes sure that a person judges a find whose decision was undone. The filter leaves it alone. */
export function keepForPerson(db: D1Database, id: number): D1PreparedStatement {
	return db.prepare(toPerson("id = ?")).bind(id);
}

/**
 * The same for a waiting find that someone suggests, by its cleaned-up address. A link that nothing
 * backed becomes a find with that.
 */
export async function sendToPerson(db: D1Database, key: string): Promise<void> {
	await db.batch([
		db.prepare(toPerson("url_key = ? AND decision = 'pending'")).bind(key),
		db
			.prepare(
				`UPDATE candidates SET unbacked = 0, found_at = unixepoch()
				WHERE url_key = ? AND decision = 'pending' AND unbacked = 1`,
			)
			.bind(key),
	]);
}
