/** The row in `sources` for everything that the reviewer types or confirms. */
const reviewerName = "Reviewer";

export const reviewer = `(SELECT id FROM sources WHERE name = '${reviewerName}')`;

/** Makes sure that there is one. */
export function addReviewer(db: D1Database): D1PreparedStatement {
	return db
		.prepare("INSERT INTO sources (name, can_display) VALUES (?, 1) ON CONFLICT DO NOTHING")
		.bind(reviewerName);
}

/**
 * Records where the details of the listings of some finds came from. `items` is a JSON list of
 * details, each with the find's `id` and an empty `address`.
 * The address and name keep the source of
 * the find, and what the reviewer typed or confirmed is the reviewer's.
 *
 * When the source of the find may not be displayed, its name isn't offered. The address and name
 * are then the reviewer's too, even when they turn out to be the same. The find keeps its own source
 * either way.
 *
 * A detail that stays the same keeps the source it has. If none was recorded, none is made up.
 *
 * With `isEdit`, a name that changes is always the reviewer's, also when the find has the same one.
 * Otherwise a word such as "Forums" that they put back would be taken off again.
 */
export function recordSources(
	db: D1Database,
	items: string,
	isEdit = false,
): Array<D1PreparedStatement> {
	const listing = `FROM json_each(?1) AS item JOIN candidates AS find ON find.id = item.value ->> 'id'
		JOIN communities AS listing ON listing.id = find.community_id
		JOIN sources ON sources.id = find.source_id JOIN json_each(item.value) AS typed
		LEFT JOIN detail_sources AS known
			ON known.community_id = listing.id AND known.detail = typed.key`;
	const save = "ON CONFLICT DO UPDATE SET source_id = excluded.source_id";
	return [
		addReviewer(db),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key,
					iif(
						can_display = 1 AND typed.value = find.name AND NOT (?2 AND typed.value <> listing.name),
						find.source_id, ${reviewer}
					)
				${listing}
				WHERE typed.key = 'name'
					AND (known.detail IS NULL OR known.withheld = 1 OR typed.value <> listing.name)
				${save}`,
			)
			.bind(items, Number(isEdit)),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key, iif(can_display = 1, find.source_id, ${reviewer})
				${listing}
				WHERE typed.key = 'address' AND find.url = listing.url
					AND (known.detail IS NULL OR known.withheld = 1)
				${save}`,
			)
			.bind(items),
		// A withheld detail is empty in the form, so leaving it empty changes nothing.
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key, ${reviewer}
				${listing}
				WHERE typed.key IN ('summary', 'type', 'language', 'region') AND typed.value IS NOT CASE typed.key
					WHEN 'summary' THEN listing.summary
					WHEN 'type' THEN listing.type
					WHEN 'language' THEN listing.language
					WHEN 'region' THEN listing.region
				END
				${save}`,
			)
			.bind(items),
		// Tags are compared as a whole, both in alphabetical order.
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, typed.key, ${reviewer}
				${listing}
				WHERE typed.key = 'tags' AND typed.value <> (
					SELECT json_group_array(tag) FROM (
						SELECT tag FROM community_tags WHERE community_id = listing.id ORDER BY tag
					)
				)
				${save}`,
			)
			.bind(items),
	];
}
