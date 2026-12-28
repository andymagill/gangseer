/**
 * A listing that was merged into another stays in the database with the status 'hidden', so that its
 * address stays known and the merge can be undone. src/review/join.ts does both.
 */

/** SQL for whether a listing is merged into another one now. */
export function isMerged(id: string): string {
	return `EXISTS (SELECT 1 FROM joins WHERE joins.community_id = ${id} AND undone_at IS NULL)`;
}

/** The listing that a merged one is part of now, which can have been merged itself later on. */
export async function findMergedInto(
	db: D1Database,
	id: number,
): Promise<{ id: number; slug: string | null } | undefined> {
	const row = await db
		.prepare(
			// UNION leaves out what was there before, so this always ends.
			`WITH RECURSIVE step (id) AS (
				SELECT into_id FROM joins WHERE community_id = ?1 AND undone_at IS NULL
				UNION SELECT into_id FROM step JOIN joins ON community_id = step.id AND undone_at IS NULL
			)
			SELECT communities.id, slug FROM step JOIN communities USING (id)
			WHERE NOT ${isMerged("communities.id")}`,
		)
		.bind(id)
		.first<{ id: number; slug: string | null }>();
	return row ?? undefined;
}
