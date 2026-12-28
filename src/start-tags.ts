import { shownAnywhere } from "./communities/second-hand.ts";
import type { StartTag } from "./starts.ts";
import { isIconName, startCount } from "./starts.ts";

/**
 * Works out the tags with the most listings and stores them for the home page. Every listing that a
 * list can show counts, measured or second-hand. Ties go by name, so the order stays put.
 */
export async function pickStartTags(db: D1Database, today: number): Promise<void> {
	const { results } = await db
		.prepare(
			`SELECT tags.tag FROM community_tags
			JOIN tags ON tags.tag = community_tags.tag
			JOIN communities ON communities.id = community_id
			WHERE ${shownAnywhere}
			GROUP BY tags.tag ORDER BY count(*) DESC, label COLLATE NOCASE, tags.tag LIMIT ?`,
		)
		.bind(today, startCount)
		.all<{ tag: string }>();
	await db
		.prepare(
			`INSERT INTO start_tags (id, day, tags) VALUES (1, ?, ?)
			ON CONFLICT DO UPDATE SET day = excluded.day, tags = excluded.tags`,
		)
		.bind(today, JSON.stringify(results.map(({ tag }) => tag)))
		.run();
}

/** Works them out again once a day. */
export async function refreshStartTags(db: D1Database, today: number): Promise<void> {
	const day = await db.prepare("SELECT day FROM start_tags").first<number>("day");
	if (day === null || day < today) {
		await pickStartTags(db, today);
	}
}

/**
 * The stored tags, with the names and group pictures that they have now. A tag that was merged since
 * shows as the one it became, and one that was deleted is left out. Nothing is counted here, apart
 * from the first time, when nothing is stored yet.
 */
export async function findStartTags(db: D1Database, today: number): Promise<Array<StartTag>> {
	const read = (): Promise<D1Result<StartTag & { place: number }>> =>
		db
			.prepare(
				`SELECT tags.tag, label, icon, min(item.key) AS place
				FROM start_tags JOIN json_each(start_tags.tags) AS item
				LEFT JOIN old_tags ON old_tags.tag = item.value
				JOIN tags ON tags.tag = coalesce(merged_into, item.value)
				LEFT JOIN group_icons ON group_icons.group_name = tags.group_name
				GROUP BY tags.tag ORDER BY place`,
			)
			.all();
	let { results } = await read();
	if (results.length === 0 && (await db.prepare("SELECT 1 FROM start_tags").first()) === null) {
		await pickStartTags(db, today);
		({ results } = await read());
	}
	return results.map(({ tag, label, icon }) => ({
		tag,
		label,
		icon: isIconName(icon) ? icon : null,
	}));
}
