export interface Topics {
	games: Array<string>;
	/** The word in addresses, and what people read. */
	tags: Array<{ tag: string; label: string }>;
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
		db
			.prepare(
				`SELECT tag, coalesce(label, tag) AS label
				FROM community_tags LEFT JOIN tags USING (tag)
				WHERE community_id = ? ORDER BY 2 COLLATE NOCASE`,
			)
			.bind(id)
			.all<{ tag: string; label: string }>(),
	]);
	return {
		games: games.results.map(({ name }) => name),
		tags: tags.results,
	};
}
