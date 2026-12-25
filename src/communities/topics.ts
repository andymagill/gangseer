export interface Topics {
	games: Array<string>;
	tags: Array<string>;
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
			.prepare("SELECT tag FROM community_tags WHERE community_id = ? ORDER BY tag")
			.bind(id)
			.all<{ tag: string }>(),
	]);
	return {
		games: games.results.map(({ name }) => name),
		tags: tags.results.map(({ tag }) => tag),
	};
}
