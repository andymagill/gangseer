import type { Reading } from "./readings.ts";
import { chartWeeks, longestGap } from "./readings.ts";

/**
 * The post totals of some communities that are needed for their signals and charts, oldest first.
 *
 * They go back from the latest check, because the crawler looks at quiet communities less often.
 * The total at the start of that time can come from an earlier reading.
 */
export async function findReadings(
	db: D1Database,
	ids: Array<number>,
	today: number,
): Promise<Map<number, Array<Reading>>> {
	if (ids.length === 0) {
		return new Map();
	}
	const { results } = await db
		.prepare(
			// CROSS JOIN keeps the order of the tables, so only these communities' readings are read.
			`WITH wanted AS (
				SELECT communities.id, min(?2, coalesce(last_checked_at / 86400, ?2)) - ?3 AS start
				FROM json_each(?1) CROSS JOIN communities ON communities.id = value
			)
			SELECT wanted.id, day, posts_total FROM wanted CROSS JOIN history ON community_id = id
			WHERE posts_total IS NOT NULL AND day >= coalesce((
				SELECT max(day) FROM history AS earlier
				WHERE earlier.community_id = id AND day <= start AND posts_total IS NOT NULL
			), start)
			ORDER BY id, day`,
		)
		.bind(JSON.stringify(ids), today, 7 * chartWeeks + longestGap)
		.all<Reading & { id: number }>();
	return Map.groupBy(results, ({ id }) => id);
}
