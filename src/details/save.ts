import { addressKey } from "../address.ts";
import { countMentionsOfPlaces } from "../discovery/mentions.ts";
import { fillable, ownSource } from "./listings.ts";
import type { Found } from "./page.ts";
import type { Detail } from "./score.ts";
import type { Facts } from "./summary.ts";
import { composeSummary } from "./summary.ts";

const mayFill = `(SELECT detail FROM (${fillable("communities.id = ?1")}))`;

/** Names of games are not unique, so the oldest row counts. */
const gameIds = `(SELECT min(id) FROM games
	WHERE name IN (SELECT value FROM json_each(?2)) GROUP BY name)`;

/**
 * Saves what a visit found, and which details it didn't find. What a person set in the meantime
 * stays, because every statement asks again what it may write. A detail that is still the same only
 * gets a new day in `detail_status`.
 *
 * @param failures What a detail that wasn't found counts as, at least.
 */
export async function saveVisit(
	db: D1Database,
	id: number,
	found: Found,
	missing: Array<Detail>,
	failures: number,
	today: number,
): Promise<void> {
	const { type, language, region, games, links, founded } = found;
	const names = JSON.stringify(Object.keys(found));
	const statements: Array<D1PreparedStatement> = [];
	if (missing.length > 0) {
		statements.push(
			db
				.prepare(
					`INSERT INTO detail_status (community_id, detail, tried_day, failures)
					SELECT ?1, value, ?3, ?4 FROM json_each(?2) WHERE value IN ${mayFill}
					ON CONFLICT DO UPDATE SET tried_day = excluded.tried_day,
						failures = max(failures + 1, excluded.failures)
					WHERE corrected = 0`,
				)
				.bind(id, JSON.stringify(missing), today, failures),
		);
	}
	if (Object.keys(found).length > 0) {
		// These come first, because a value without them counts as set by a person.
		statements.push(
			db
				.prepare(
					`INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day)
					SELECT ?1, value, ?3, ?3 FROM json_each(?2) WHERE value IN ${mayFill}
					ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day,
						tried_day = excluded.tried_day, failures = 0
					WHERE corrected = 0`,
				)
				.bind(id, names, today),
			db
				.prepare(
					`INSERT INTO detail_sources (community_id, detail, source_id)
					SELECT ?1, value, ${ownSource} FROM json_each(?2)
					WHERE value IN ('type', 'language', 'region', 'games') AND value IN ${mayFill}
					ON CONFLICT DO NOTHING`,
				)
				.bind(id, names),
		);
	}
	for (const [column, value] of Object.entries({ type, language, region })) {
		if (value !== undefined) {
			statements.push(
				db
					.prepare(
						`UPDATE communities SET ${column} = ?2
						WHERE id = ?1 AND ${column} IS NOT ?2 AND '${column}' IN ${mayFill}`,
					)
					.bind(id, value),
			);
		}
	}
	if (founded !== undefined) {
		statements.push(
			db
				.prepare(
					`UPDATE communities SET founded_year = ?2, founded_source_id = ${ownSource}
					WHERE id = ?1 AND founded_year IS NOT ?2 AND 'founded' IN ${mayFill}`,
				)
				.bind(id, founded),
		);
	}
	if (games !== undefined) {
		statements.push(
			db
				.prepare(
					`DELETE FROM community_games
					WHERE community_id = ?1 AND game_id NOT IN ${gameIds} AND 'games' IN ${mayFill}`,
				)
				.bind(id, JSON.stringify(games)),
			db
				.prepare(
					`INSERT INTO community_games (community_id, game_id)
					SELECT ?1, id FROM games WHERE id IN ${gameIds} AND 'games' IN ${mayFill}
					ON CONFLICT DO NOTHING`,
				)
				.bind(id, JSON.stringify(games)),
		);
	}
	if (links !== undefined) {
		statements.push(
			db
				.prepare(
					`DELETE FROM community_links WHERE community_id = ?1 AND 'links' IN ${mayFill}
						AND url NOT IN (SELECT value ->> 'url' FROM json_each(?2))`,
				)
				.bind(id, JSON.stringify(links)),
			db
				.prepare(
					`INSERT INTO community_links (community_id, url, url_key, kind, source_id)
					SELECT ?1, value ->> 'url', value ->> 'key', value ->> 'kind', ${ownSource} FROM json_each(?2)
					WHERE 'links' IN ${mayFill}
					ON CONFLICT DO NOTHING`,
				)
				.bind(id, JSON.stringify(links.map((link) => ({ ...link, key: addressKey(link.url) })))),
			countMentionsOfPlaces(db, id),
		);
	}
	if (statements.length > 0) {
		await db.batch(statements);
	}
}

/**
 * The facts for a summary, as JSON. A second-hand group's page shows no year or software, so its
 * summary doesn't either. A year from another source is left out, because nothing would take it out
 * of the summary if that source may no longer be displayed.
 */
const facts = `json_object(
	'type', communities.type, 'language', language, 'region', region,
	'software', iif(evidence = 'measured', software, NULL),
	'founded', iif(evidence = 'measured' AND founded_source_id IS ${ownSource}, founded_year, NULL),
	'games', json((SELECT json_group_array(name) FROM (
		SELECT DISTINCT games.name FROM community_games JOIN games ON games.id = game_id
		WHERE community_id = communities.id ORDER BY games.name
	))),
	'tags', json((SELECT json_group_array(tag) FROM (
		SELECT tag FROM community_tags WHERE community_id = communities.id ORDER BY tag
	)))
)`;

const chosen = "communities.id IN (SELECT value ->> 'id' FROM json_each(?1))";

/** The summaries that may be written, unless a fact in them has changed since they were composed. */
const composed = `(SELECT communities.id, value ->> 'text' AS text
	FROM json_each(?1) JOIN communities ON communities.id = value ->> 'id'
	WHERE ${facts} = value ->> 'facts'
		AND communities.id IN (SELECT id FROM (${fillable(chosen)}) WHERE detail = 'summary'))`;

/**
 * Writes the summaries of these listings, from what is in the database.
 *
 * @param confirm Whether one that would stay the same gets a new day in `detail_status`.
 */
export async function writeSummaries(
	db: D1Database,
	ids: Array<number>,
	confirm: boolean,
	today: number,
): Promise<void> {
	if (ids.length === 0) {
		return;
	}
	const { results } = await db
		.prepare(
			`SELECT id, summary, ${facts} AS facts FROM communities
			WHERE id IN (SELECT value FROM json_each(?))`,
		)
		.bind(JSON.stringify(ids))
		.all<{ id: number; summary: string | null; facts: string }>();
	const summaries = results.flatMap((row) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The query above makes it.
		const text = composeSummary(JSON.parse(row.facts) as Facts);
		return text === undefined || (text === row.summary && !confirm)
			? []
			: [{ id: row.id, facts: row.facts, text }];
	});
	if (summaries.length === 0) {
		return;
	}
	const values = JSON.stringify(summaries);
	await db.batch([
		db
			.prepare(
				`INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day)
				SELECT id, 'summary', ?2, ?2 FROM ${composed} WHERE true
				ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day,
					tried_day = excluded.tried_day, failures = 0
				WHERE corrected = 0`,
			)
			.bind(values, today),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT id, 'summary', ${ownSource} FROM ${composed} WHERE true
				ON CONFLICT DO NOTHING`,
			)
			.bind(values),
		db
			.prepare(
				`UPDATE communities SET summary = text FROM ${composed} AS new
				WHERE communities.id = new.id AND summary IS NOT text`,
			)
			.bind(values),
	]);
}
