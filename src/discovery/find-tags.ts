import type { PlaySigns } from "../sorting/play.ts";
import { playInName } from "../sorting/play.ts";

interface Signs {
	/** The row in `candidates`. */
	id: number;
	signs: PlaySigns;
}

/**
 * Gives waiting finds the tags that something speaks for. A tag that was merged into another gives
 * that one, and one that was deleted gives none. A find that had a listing is left alone, because
 * a person chose the tags of that.
 */
function giveTags(db: D1Database, finds: Array<Signs>): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO find_tags (candidate_id, tag, basis)
			SELECT find.id, tags.tag, min(sign.value)
			FROM json_each(?) AS item
			JOIN candidates AS find ON find.id = item.value ->> 'id'
			JOIN json_each(item.value, '$.signs') AS sign
			LEFT JOIN old_tags ON old_tags.tag = sign.key
			JOIN tags ON tags.tag = coalesce(old_tags.merged_into, sign.key)
			WHERE find.decision = 'pending' AND find.community_id IS NULL
			GROUP BY find.id, tags.tag
			ON CONFLICT DO UPDATE SET basis = json_patch(basis, excluded.basis),
				added_at = excluded.added_at
				WHERE json_patch(basis, excluded.basis) <> basis`,
		)
		.bind(JSON.stringify(finds));
}

/** Goes by the names of new finds. A name from a source that isn't for display is not used. */
export async function tagByName(db: D1Database, ids: Array<number>): Promise<void> {
	if (ids.length === 0) {
		return;
	}
	const { results } = await db
		.prepare(
			`SELECT candidates.id, candidates.name FROM candidates JOIN sources ON sources.id = source_id
			WHERE candidates.id IN (SELECT value FROM json_each(?)) AND candidates.name IS NOT NULL
				AND can_display = 1`,
		)
		.bind(JSON.stringify(ids))
		.all<{ id: number; name: string }>();
	const finds = results
		.map(({ id, name }) => ({ id, signs: playInName(name) }))
		.filter(({ signs }) => Object.keys(signs).length > 0);
	if (finds.length > 0) {
		await giveTags(db, finds).run();
	}
}

/** Saves what a front page or forum index says about a waiting find, also when that is nothing. */
export async function saveSigns(db: D1Database, id: number, signs: PlaySigns): Promise<void> {
	await db.batch([
		giveTags(db, [{ id, signs }]),
		db
			.prepare("UPDATE candidates SET read_for_tags = 1 WHERE id = ? AND decision = 'pending'")
			.bind(id),
	]);
}
