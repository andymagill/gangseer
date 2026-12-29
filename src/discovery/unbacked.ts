import { readDailyLimit } from "../settings.ts";
import { siteOfKey } from "./backing.ts";
import { room } from "./leads.ts";
import { isFilteredFind } from "./looks.ts";
import { isApproved, sourceName } from "./mentions.ts";

/** SQL for whether no person has worked on a waiting find, by the name of its table. */
export const isUntouched = (find: string): string => `(
	NOT EXISTS (SELECT 1 FROM looks WHERE candidate_id = ${find}.id AND restored_at IS NOT NULL)
	AND NOT EXISTS (SELECT 1 FROM prepared_finds WHERE candidate_id = ${find}.id)
	AND NOT EXISTS (SELECT 1 FROM decisions WHERE candidate_id = ${find}.id)
	AND NOT EXISTS (SELECT 1 FROM joins WHERE candidate_id = ${find}.id)
)`;

/** On how many sites communities have to link to a group. 0 is off, and then one link is enough. */
export const readSitesNeeded = (db: D1Database): Promise<number> =>
	readDailyLimit(db, "links_backing_sites");

/**
 * Sorts the links of approved communities into finds and those that nothing backs yet. A link is
 * backed when communities on enough separate sites have it, when it stands among the partners or
 * friends of one, or when a directory or search turned it up too. So a link can become a find long
 * after it was first seen, as far as the queue has room, and it counts as found on that day.
 *
 * What a person worked on is always a find, and what the filter left out has left the queue anyway.
 * A link from before we noted where it stands stays as it is until its page is looked at again.
 *
 * With `keys`, only the links with those addresses, for when nothing else changed.
 */
export async function updateBacking(
	db: D1Database,
	now: number,
	keys?: Array<string>,
): Promise<void> {
	const needed = await readSitesNeeded(db);
	const { results } = await db
		.prepare(
			`SELECT find.id, unbacked, (
					NOT ${isUntouched("find")} OR find.found_by IS NOT NULL OR ${isFilteredFind("find.id")}
					OR EXISTS (
						SELECT 1 FROM lead_mentions WHERE candidate_id = find.id
							AND coalesce(from_friends, 1) = 1 AND ${isApproved("mentioned_by")}
					)
				) AS is_backed, (
					SELECT json_group_array(coalesce(origin.url_key, origin.id))
					FROM lead_mentions JOIN communities AS origin ON origin.id = mentioned_by
					WHERE candidate_id = find.id AND ${isApproved("mentioned_by")}
				) AS linked_by
			FROM candidates AS find
			WHERE ${keys === undefined ? "" : "+"}find.source_id = (SELECT id FROM sources WHERE name = ?)
				AND find.decision = 'pending' AND find.community_id IS NULL
				${needed === 0 ? "AND find.unbacked = 1" : ""}
				${keys === undefined ? "" : "AND find.url_key IN (SELECT value FROM json_each(?))"}`,
		)
		.bind(sourceName, ...(keys === undefined ? [] : [JSON.stringify(keys)]))
		.all<{ id: number; unbacked: number; is_backed: number; linked_by: string }>();
	const changed = results.flatMap(({ id, unbacked, is_backed: isBacked, linked_by: linkedBy }) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The query above made it.
		const keys = JSON.parse(linkedBy) as Array<string | number>;
		const sites = new Set(keys.map((key) => siteOfKey(String(key)))).size;
		const should = isBacked === 1 || sites >= needed ? 0 : 1;
		return should === unbacked ? [] : { id, should };
	});
	if (changed.length === 0) {
		return;
	}
	const ids = (wanted: 0 | 1): Array<number> =>
		changed.flatMap(({ id, should }) => (should === wanted ? id : []));
	const [backed, others] = [ids(0), ids(1)];
	// First, because it makes room for the others.
	if (others.length > 0) {
		await db
			.prepare(
				`UPDATE candidates SET unbacked = 1
				WHERE id IN (SELECT value FROM json_each(?)) AND decision = 'pending'
					AND ${isUntouched("candidates")}`,
			)
			.bind(JSON.stringify(others))
			.run();
	}
	if (backed.length > 0) {
		await db
			.prepare(
				`UPDATE candidates SET unbacked = 0, found_at = ?2 WHERE id IN (
					SELECT id FROM candidates
					WHERE id IN (SELECT value FROM json_each(?1)) AND decision = 'pending'
					ORDER BY found_at, id LIMIT coalesce(${room()}, -1)
				)`,
			)
			.bind(JSON.stringify(backed), now)
			.run();
	}
}

/** The same once an hour, for what changed elsewhere, such as the setting or an approval. */
export async function updateBackingHourly(db: D1Database): Promise<void> {
	try {
		await updateBacking(db, Math.floor(Date.now() / 1000));
	} catch (error) {
		console.error("Could not work out which links are backed", error);
	}
}
