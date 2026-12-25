import { addressKey, isPublicAddress, parseAddress } from "../address.ts";

const longestName = 100;

/** A group that discovery came across. It waits in `candidates` until a person has looked at it. */
export interface Lead {
	url: string;
	name?: string;
	/** The row in `sources` whose rules apply to it. */
	sourceId: number;
	laneId?: number;
	/** The community that links to it, if that is how it was found. */
	foundFrom?: number;
}

/**
 * Saves the leads that are new and returns how many there were. One that is already listed, waiting,
 * turned down, parked or removed is left out, and so is anything that isn't a public web address.
 */
export async function saveLeads(db: D1Database, leads: Array<Lead>, now: number): Promise<number> {
	const rows = leads.flatMap(({ url: address, name, sourceId, laneId, foundFrom }) => {
		const url = parseAddress(address);
		const key = addressKey(address);
		return url === undefined || key === undefined || !isPublicAddress(url)
			? []
			: [
					{
						url: url.href,
						key,
						name: name?.replaceAll(/\s+/g, " ").trim().slice(0, longestName) || null,
						sourceId,
						laneId: laneId ?? null,
						foundFrom: foundFrom ?? null,
					},
				];
	});
	if (rows.length === 0) {
		return 0;
	}
	const { results } = await db
		.prepare(
			`INSERT INTO candidates (url, url_key, name, source_id, lane_id, found_from, found_at)
			SELECT value ->> 'url', value ->> 'key', value ->> 'name', value ->> 'sourceId',
				value ->> 'laneId', value ->> 'foundFrom', ?2
			FROM json_each(?1)
			WHERE NOT EXISTS (SELECT 1 FROM communities WHERE url_key = value ->> 'key')
				AND NOT EXISTS (
					SELECT 1 FROM removals WHERE url_key = value ->> 'key' AND status <> 'rejected'
				)
			ON CONFLICT DO NOTHING
			RETURNING id`,
		)
		.bind(JSON.stringify(rows), now)
		.all();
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
