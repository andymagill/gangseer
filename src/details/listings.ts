import { listed } from "../communities/query.ts";
import type { Detail, Listing } from "./score.ts";
import { saysSomething } from "./summary.ts";

/** The row in `sources` for what is read on a community's own pages, and for our summaries. */
export const ownSourceName = "Gangseer";

/** Empty until the reviewer has added the source and allowed it on pages. Then nothing is written. */
export const ownSource = `(SELECT id FROM sources WHERE name = '${ownSourceName}' AND can_display = 1)`;

const details: Array<Detail> = [
	"address",
	"type",
	"language",
	"region",
	"activity",
	"summary",
	"games",
	"links",
	"founded",
];

/**
 * One row for each detail of the listings that match a condition. It is the only place that says
 * what may be written: a detail that is empty and that nobody has decided about, or one that was
 * filled in here before. Every write asks this again, so that what a person changes while a page is
 * being opened stays.
 *
 * Only approved listings are here, and none that was taken down.
 */
function states(where: string): string {
	return `SELECT id, url, name, evidence, detail, known, corrected, confirmed_day, tried_day, failures,
		coalesce(
			${ownSource} IS NOT NULL AND corrected = 0 AND withheld = 0
				AND iif(source IS NULL, known = 0, source = ${ownSource})
				AND (known = 0 OR confirmed_day IS NOT NULL),
			0
		) AS fillable
	FROM (
		SELECT communities.id, url, name, evidence, wanted.value AS detail,
			CASE wanted.value
				WHEN 'address' THEN url IS NOT NULL AND NOT EXISTS (
					SELECT 1 FROM checks WHERE community_id = communities.id AND moved_to IS NOT NULL
				)
				WHEN 'type' THEN communities.type IS NOT NULL
				WHEN 'language' THEN language IS NOT NULL
				WHEN 'region' THEN region IS NOT NULL
				WHEN 'activity' THEN last_post_day IS NOT NULL
				WHEN 'summary' THEN summary IS NOT NULL
				WHEN 'games' THEN EXISTS (
					SELECT 1 FROM community_games WHERE community_id = communities.id
				)
				WHEN 'links' THEN EXISTS (
					SELECT 1 FROM community_links WHERE community_id = communities.id
				)
				ELSE founded_year IS NOT NULL
			END AS known,
			-- 0 stands for a source that isn't ours. The first two are never written here.
			CASE
				WHEN wanted.value IN ('address', 'activity') THEN 0
				WHEN wanted.value = 'founded' THEN founded_source_id
				WHEN wanted.value = 'links' THEN (
					SELECT iif(source_id IS ${ownSource}, source_id, 0) FROM community_links
					WHERE community_id = communities.id ORDER BY source_id IS ${ownSource} LIMIT 1
				)
				ELSE origin.source_id
			END AS source,
			coalesce(withheld, 0) AS withheld,
			iif(wanted.value = 'activity', last_checked_at / 86400, confirmed_day) AS confirmed_day,
			tried_day, coalesce(failures, 0) AS failures, coalesce(corrected, 0) AS corrected
		FROM communities CROSS JOIN json_each('${JSON.stringify(details)}') AS wanted
		LEFT JOIN detail_status AS done
			ON done.community_id = communities.id AND done.detail = wanted.value
		LEFT JOIN detail_sources AS origin
			ON origin.community_id = communities.id AND origin.detail = wanted.value
		WHERE ${listed} AND ${where} AND NOT EXISTS (
			SELECT 1 FROM removals
			WHERE removals.url_key = communities.url_key AND removals.status <> 'rejected'
		)
	)`;
}

/** The details that may be written now, as `id` and `detail`. */
export function fillable(where: string): string {
	return `SELECT id, detail FROM (${states(where)}) WHERE fillable = 1`;
}

export interface FoundListing extends Listing {
	id: number;
	url: string | null;
	name: string;
	/** A person approved it for the crawler, and the latest check wasn't turned away. */
	canVisit: boolean;
	/** Something says what it is about, which a summary needs. */
	hasSubject: boolean;
}

interface Row {
	id: number;
	url: string | null;
	name: string;
	evidence: "measured" | "second-hand";
	can_visit: number;
	tags: string;
	details: string;
}

/** One value for each detail, as the query below lists them. */
type Packed = [Detail, number, number, number, number | null, number | null, number];

/** All approved listings, or one of them. Reads the whole table, so it is for once a day. */
export async function findListings(db: D1Database, id?: number): Promise<Array<FoundListing>> {
	const { results } = await db
		.prepare(
			`SELECT id, url, name, evidence,
				evidence = 'measured' AND EXISTS (
					SELECT 1 FROM checks WHERE community_id = id
						AND (problem IS NULL OR problem IN ('unknown-software', 'no-numbers'))
				) AS can_visit,
				(SELECT json_group_array(tag) FROM community_tags WHERE community_id = id) AS tags,
				json_group_array(json_array(
					detail, known, fillable, corrected, confirmed_day, tried_day, failures
				)) AS details
			FROM (${states(id === undefined ? "true" : "communities.id = ?1")}) GROUP BY id`,
		)
		.bind(...(id === undefined ? [] : [id]))
		.all<Row>();
	return results.map((row) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The query above makes it.
		const details = (JSON.parse(row.details) as Array<Packed>).map(
			([detail, known, canFill, corrected, confirmedDay, triedDay, failures]) => ({
				detail,
				known: known === 1,
				fillable: canFill === 1,
				corrected: corrected === 1,
				confirmedDay,
				triedDay,
				failures,
			}),
		);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The query above makes it.
		const tags = JSON.parse(row.tags) as Array<string>;
		return {
			id: row.id,
			url: row.url,
			name: row.name,
			evidence: row.evidence,
			canVisit: row.can_visit === 1,
			hasSubject:
				tags.some((tag) => saysSomething(tag)) ||
				details.some(({ detail, known }) => known && (detail === "type" || detail === "games")),
			details,
		};
	});
}
