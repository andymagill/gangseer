import { readLegal } from "../legal.ts";
import { addressKey, isPublicAddress, parseAddress } from "../address.ts";
import { attachedTo } from "../communities/places.ts";
import { groupName } from "./page-links.ts";
import { tagByName } from "./find-tags.ts";
import { isFilteredFind } from "./looks.ts";

const longestName = 100;

/**
 * The name to give a find: without a word at the end that only says it is a forum, such as "Tin
 * Lantern" for "Tin Lantern Forums", because a listing is about the whole group. The reviewer can
 * write the word again in the review queue. Null when there is no name.
 */
export function leadName(name: string | undefined): string | null {
	const spaced = name?.replaceAll(/\s+/g, " ").trim() ?? "";
	return (groupName(spaced) ?? spaced).slice(0, longestName) || null;
}

/** A group that discovery came across. It waits in `candidates` until a person has looked at it. */
export interface Lead {
	url: string;
	name?: string;
	/** As the source gives them. See FoundLead. */
	notice?: string;
	terms?: string;
	active?: { people: number; days: number };
	/** The row in `sources` whose rules apply to it. */
	sourceId: number;
	laneId?: number;
	/** The community that links to it, if that is how it was found. */
	foundFrom?: number;
}

/**
 * SQL for how many more leads the queue has room for, so that it never holds more than a person can
 * review. Empty without the setting, which means no limit. What the filter dropped doesn't count, and
 * neither does a place of a listing or a link that nothing backs.
 */
export const room = (): string => `(
	SELECT max(0, CAST(value AS INTEGER) - (
		SELECT count(*) FROM candidates
		WHERE decision = 'pending' AND unbacked = 0 AND NOT ${isFilteredFind("candidates.id")}
			AND ${attachedTo("candidates.url_key")} IS NULL
	)) FROM settings WHERE name = 'discovery_most_waiting'
)`;

export async function hasRoom(db: D1Database): Promise<boolean> {
	return (await db.prepare(`SELECT ${room()} IS NOT 0 AS has_room`).first("has_room")) === 1;
}

/**
 * Notes which other sources turned up finds that were known already, whether they wait or were
 * decided, with the day. That a group turns up in several directories and searches is a sign that it
 * is real. Only leads from a lane count: `lead_mentions` keeps the links of communities. Seeing one
 * again on the same day writes nothing, and nothing from the page is kept.
 */
function saveHits(
	db: D1Database,
	rows: Array<{ key: string; sourceId: number; laneId: number | null }>,
	day: number,
): Array<D1PreparedStatement> {
	const bySource = Map.groupBy(
		rows.filter(({ laneId }) => laneId !== null),
		({ sourceId }) => sourceId,
	);
	return [...bySource].map(([sourceId, hits]) =>
		db
			.prepare(
				`WITH hit AS (SELECT '$."' || CAST(?2 AS INTEGER) || '"' AS path)
				UPDATE candidates SET found_by = json_set(coalesce(found_by, '{}'), hit.path, CAST(?3 AS INTEGER))
				FROM hit
				WHERE url_key IN (SELECT value FROM json_each(?1)) AND source_id <> ?2
					AND coalesce(found_by ->> hit.path, 0) < ?3`,
			)
			.bind(JSON.stringify(hits.map(({ key }) => key)), sourceId, day),
	);
}

/**
 * Saves the leads that are new, as far as there is room, and returns how many there were. One that
 * is already listed, attached to a listing, waiting, turned down, parked or removed is left out, and
 * so is anything that isn't a public web address. One that still waits gets the source's latest
 * number of active people. One that was known already is noted as found by this source too.
 *
 * With `unbacked`, they are saved as links that nothing backs yet, which take no room.
 */
export async function saveLeads(
	db: D1Database,
	leads: Array<Lead>,
	now: number,
	unbacked = false,
): Promise<number> {
	const rows = leads.flatMap(
		({ url: address, name, notice, terms, active, sourceId, laneId, foundFrom }) => {
			const url = parseAddress(address);
			const key = addressKey(address);
			return url === undefined || key === undefined || !isPublicAddress(url)
				? []
				: [
						{
							url: url.href,
							key,
							name: leadName(name),
							...readLegal({ notice, terms }),
							sourceId,
							laneId: laneId ?? null,
							foundFrom: foundFrom ?? null,
							people: active?.people ?? null,
							days: active?.days ?? null,
						},
					];
		},
	);
	if (rows.length === 0) {
		return 0;
	}
	const counted = rows.filter(({ people }) => people !== null);
	const updates = saveHits(db, rows, Math.floor(now / 86_400));
	if (counted.length > 0) {
		updates.push(
			db
				.prepare(
					`UPDATE candidates SET active_people = lead.value ->> 'people', active_days = lead.value ->> 'days'
					FROM json_each(?) AS lead
					WHERE url_key = lead.value ->> 'key' AND decision = 'pending'`,
				)
				.bind(JSON.stringify(counted)),
		);
	}
	if (updates.length > 0) {
		await db.batch(updates);
	}
	const { results } = await db
		.prepare(
			`INSERT INTO candidates (url, url_key, name, notice, terms, source_id, lane_id, found_from,
				active_people, active_days, found_at, unbacked)
			SELECT lead.value ->> 'url', lead.value ->> 'key', lead.value ->> 'name',
				lead.value ->> 'notice', lead.value ->> 'terms',
				lead.value ->> 'sourceId', lead.value ->> 'laneId', lead.value ->> 'foundFrom',
				lead.value ->> 'people', lead.value ->> 'days', ?2, ?3
			FROM json_each(?1) AS lead
			WHERE NOT EXISTS (SELECT 1 FROM communities WHERE url_key = lead.value ->> 'key')
				AND NOT EXISTS (SELECT 1 FROM candidates WHERE url_key = lead.value ->> 'key')
				AND NOT EXISTS (
					SELECT 1 FROM removals WHERE url_key = lead.value ->> 'key' AND status <> 'rejected'
				)
				AND ${attachedTo("lead.value ->> 'key'")} IS NULL
			LIMIT iif(?3, -1, coalesce(${room()}, -1))
			ON CONFLICT DO NOTHING
			RETURNING id`,
		)
		.bind(JSON.stringify(rows), now, Number(unbacked))
		.all<{ id: number }>();
	await tagByName(
		db,
		results.map(({ id }) => id),
	);
	return results.length;
}

/** Adds to what a lane cost and produced this week. A search that found nothing counts too. */
export async function recordEffort(
	db: D1Database,
	laneId: number,
	effort: { requests: number; found: number },
	now: number,
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO lane_weeks (lane_id, week, requests, found) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT DO UPDATE SET requests = requests + excluded.requests,
				found = found + excluded.found`,
		)
		.bind(laneId, Math.floor(now / (7 * 86_400)), effort.requests, effort.found)
		.run();
}
