import { forumEndings, groupName } from "../discovery/page-links.ts";
import type { JoinListing } from "./join.ts";
import { addReviewer, reviewer } from "./sources.ts";

/**
 * A listing that is named after its forum, though it has other places too, such as a Discord. The
 * owner decides whether it gets the shorter name, because the forum of a studio or a magazine needs
 * the word. Either way the name is the owner's then, and isn't asked about again.
 */
export interface NameToCheck extends JoinListing {
	shorter: string;
}

/** How many are shown at once. Few listings have such a name. */
const mostNames = 50;

/**
 * SQL for whether the owner may still be asked about the name of `listing`: nobody chose it, and
 * its source may be displayed. A withheld name keeps the listing off the site, and choosing a new
 * one would bring it back.
 */
const mayAsk = `listing.status = 'listed' AND NOT EXISTS (
	SELECT 1 FROM detail_sources AS known WHERE known.community_id = listing.id AND known.detail = 'name'
		AND (known.source_id = ${reviewer} OR known.withheld = 1)
)`;

export async function namesToCheck(db: D1Database): Promise<Array<NameToCheck>> {
	const { results } = await db
		.prepare(
			`SELECT listing.id, slug, name, language, url, status FROM communities AS listing
			WHERE ${mayAsk}
				AND EXISTS (
					SELECT 1 FROM community_links WHERE community_id = listing.id AND kind <> 'wiki'
				)
				AND EXISTS (SELECT 1 FROM json_each(?1) WHERE listing.name LIKE '%' || value)
			ORDER BY listing.id`,
		)
		.bind(JSON.stringify(forumEndings))
		.all<JoinListing>();
	return results
		.flatMap((listing) => {
			const shorter = groupName(listing.name);
			return shorter === undefined ? [] : { ...listing, shorter };
		})
		.slice(0, mostNames);
}

/**
 * Gives a listing the shorter name, or keeps the one it has when `to` is undefined, and makes the
 * name the owner's. False when the name changed in the meantime, or was chosen already.
 */
export async function settleName(
	db: D1Database,
	id: number,
	from: string,
	to?: string,
): Promise<boolean> {
	if (to !== undefined && groupName(from) !== to) {
		return false;
	}
	const results = await db.batch([
		addReviewer(db),
		db
			.prepare(
				`UPDATE communities AS listing SET name = ?3
				WHERE listing.id = ?1 AND listing.name = ?2 AND ?3 IS NOT NULL AND ${mayAsk}`,
			)
			.bind(id, from, to ?? null),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT listing.id, 'name', ${reviewer} FROM communities AS listing
				WHERE listing.id = ?1 AND listing.name = ?2 AND ${mayAsk}
				ON CONFLICT DO UPDATE SET source_id = excluded.source_id`,
			)
			.bind(id, to ?? from),
	]);
	return (results[2]?.meta.changes ?? 0) > 0;
}
