import { shownAnywhere } from "./communities/second-hand.ts";
import type { StartTag } from "./starts.ts";
import { groupIcon, startCount } from "./starts.ts";

/**
 * The tags with the most listings, for the home page, with the picture of their group. Every listing
 * that a list can show counts, measured or second-hand. Ties go by name, so the order stays put.
 */
export async function findStartTags(db: D1Database, today: number): Promise<Array<StartTag>> {
	const { results } = await db
		.prepare(
			`SELECT tags.tag, label, group_name FROM community_tags
			JOIN tags ON tags.tag = community_tags.tag
			JOIN communities ON communities.id = community_id
			WHERE ${shownAnywhere}
			GROUP BY tags.tag ORDER BY count(*) DESC, label COLLATE NOCASE, tags.tag LIMIT ?`,
		)
		.bind(today, startCount)
		.all<{ tag: string; label: string; group_name: string }>();
	return results.map(({ tag, label, group_name }) => ({ tag, label, icon: groupIcon(group_name) }));
}
