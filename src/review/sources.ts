import type { Details } from "./details.ts";

/** The row in `sources` for everything that the owner types or confirms. */
const reviewerName = "Reviewer";

const reviewer = `(SELECT id FROM sources WHERE name = '${reviewerName}')`;

/**
 * Records where the details of a find's listing came from. Its address and name keep the source of
 * the find, and what the owner typed is the owner's.
 *
 * When the source of the find may not be displayed, the owner has been asked to look at the site
 * itself. The address and name are then the owner's too, even when they turn out to be the same.
 * The find keeps its own source either way.
 *
 * A detail that stays the same keeps the source it has. If none was recorded, none is made up.
 */
export function recordSources(
	db: D1Database,
	id: number,
	details: Details,
): Array<D1PreparedStatement> {
	const { name, ...others } = details;
	const listing = `FROM candidates AS find JOIN communities AS listing ON listing.id = find.community_id
		JOIN sources ON sources.id = find.source_id JOIN json_each(?2) AS typed
		LEFT JOIN detail_sources AS known
			ON known.community_id = listing.id AND known.detail = typed.key`;
	const save = "ON CONFLICT DO UPDATE SET source_id = excluded.source_id";
	return [
		db
			.prepare("INSERT INTO sources (name, can_display) VALUES (?, 1) ON CONFLICT DO NOTHING")
			.bind(reviewerName),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key,
					iif(can_display = 1 AND typed.value = find.name, find.source_id, ${reviewer})
				${listing}
				WHERE find.id = ?1
					AND (known.detail IS NULL OR known.withheld = 1 OR typed.value <> listing.name)
				${save}`,
			)
			.bind(id, JSON.stringify({ name })),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key, iif(can_display = 1, find.source_id, ${reviewer})
				${listing}
				WHERE find.id = ?1 AND find.url = listing.url
					AND (known.detail IS NULL OR known.withheld = 1)
				${save}`,
			)
			.bind(id, JSON.stringify({ address: null })),
		// A withheld detail is empty in the form, so leaving it empty changes nothing.
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key, ${reviewer}
				${listing}
				WHERE find.id = ?1 AND typed.value IS NOT CASE typed.key
					WHEN 'summary' THEN listing.summary
					WHEN 'type' THEN listing.type
					WHEN 'language' THEN listing.language
					WHEN 'region' THEN listing.region
				END
				${save}`,
			)
			.bind(id, JSON.stringify(others)),
	];
}
