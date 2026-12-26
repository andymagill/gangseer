export interface TagName {
	/** The word in addresses. */
	tag: string;
	/** What people read. */
	label: string;
}

export interface Topics {
	games: Array<string>;
	tags: Array<TagName>;
}

/** The tags of each listing, by name. */
export async function findTagsOf(
	db: D1Database,
	ids: Array<number>,
): Promise<Map<number, Array<TagName>>> {
	const { results } = await db
		.prepare(
			`SELECT community_id, tag, coalesce(label, tag) AS label
			FROM community_tags LEFT JOIN tags USING (tag)
			WHERE community_id IN (SELECT value FROM json_each(?)) ORDER BY 3 COLLATE NOCASE`,
		)
		.bind(JSON.stringify(ids))
		.all<TagName & { community_id: number }>();
	const found = new Map<number, Array<TagName>>(ids.map((id) => [id, []]));
	for (const { community_id: id, tag, label } of results) {
		found.get(id)?.push({ tag, label });
	}
	return found;
}

/** The games and tags of a listing, measured or second-hand. */
export async function findTopics(db: D1Database, id: number): Promise<Topics> {
	const [games, tags] = await Promise.all([
		db
			.prepare(
				`SELECT name FROM community_games JOIN games ON games.id = game_id
				WHERE community_id = ? ORDER BY name COLLATE NOCASE`,
			)
			.bind(id)
			.all<{ name: string }>(),
		findTagsOf(db, [id]),
	]);
	return {
		games: games.results.map(({ name }) => name),
		tags: tags.get(id) ?? [],
	};
}
