import { groupName, placeWordsInNames } from "../discovery/page-links.ts";
import { reviewer } from "../review/sources.ts";

/** SQL for whether the reviewer typed the name of `listing`, which is never changed. */
const isTyped = `EXISTS (
	SELECT 1 FROM detail_sources AS known
	WHERE known.community_id = listing.id AND known.detail = 'name' AND known.source_id = ${reviewer}
)`;

/**
 * SQL for whether a name may end in a word that only says which place it is. The words are written
 * out, because D1 counts a row of json_each() as read for every name that it is compared with.
 */
const mayEndInPlace = (name: string): string =>
	`(${placeWordsInNames.map((word) => `${name} LIKE '%${word}%'`).join(" OR ")})`;

/**
 * Names listings and waiting finds after their group, such as "Tin Lantern" for "Tin Lantern
 * Forums" or "Tin Lantern Discord", as new finds are named. A listing whose approval was undone counts too, and so does a
 * waiting find, because approving it again takes the name of the find. It runs once a day, so
 * one that fails is only late. The address of a page stays the same.
 */
export async function nameAfterGroups(db: D1Database): Promise<void> {
	try {
		const { results } = await db
			.prepare(
				`SELECT 'listing' AS kind, id, name FROM communities AS listing
				WHERE ${mayEndInPlace("name")} AND NOT ${isTyped}
				UNION ALL
				SELECT 'find', id, name FROM candidates
				WHERE decision = 'pending' AND name IS NOT NULL AND ${mayEndInPlace("name")}`,
			)
			.all<{ kind: "listing" | "find"; id: number; name: string }>();
		const renamed = results.flatMap((row) => {
			const shorter = groupName(row.name);
			return shorter === undefined ? [] : { ...row, shorter };
		});
		if (renamed.length === 0) {
			return;
		}
		// Each one only while its name is still the same, and nobody typed it in the meantime.
		await db.batch(
			renamed.map(({ kind, id, name, shorter }) =>
				db
					.prepare(
						kind === "listing"
							? `UPDATE communities AS listing SET name = ?3
								WHERE id = ?1 AND name = ?2 AND NOT ${isTyped}`
							: "UPDATE candidates SET name = ?3 WHERE id = ?1 AND name = ?2 AND decision = 'pending'",
					)
					.bind(id, name, shorter),
			),
		);
	} catch (error) {
		console.error("Could not name every listing after its group", error);
	}
}
