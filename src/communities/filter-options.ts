import { shownAnywhere } from "./second-hand.ts";

export interface FilterOptions {
	languages: Array<string>;
	regions: Array<string>;
	/** The most common ones only. Visitors can type any other. */
	games: Array<string>;
	tags: Array<string>;
}

/** 'pt-BR' counts as 'pt'. */
function codes(column: "language" | "region"): string {
	return `SELECT DISTINCT substr(${column}, 1, instr(${column} || '-', '-') - 1) AS value
		FROM communities WHERE ${shownAnywhere} AND ${column} IS NOT NULL`;
}

/** The choices that find at least one listing, measured or second-hand. */
export async function findFilterOptions(db: D1Database, today: number): Promise<FilterOptions> {
	const results = await db.batch<{ value: string }>([
		db.prepare(codes("language")).bind(today),
		db.prepare(codes("region")).bind(today),
		db
			.prepare(
				`SELECT games.name AS value FROM community_games
			JOIN communities ON communities.id = community_id AND ${shownAnywhere}
			JOIN games ON games.id = game_id
			GROUP BY games.name ORDER BY count(*) DESC, value LIMIT 100`,
			)
			.bind(today),
		db
			.prepare(
				`SELECT tag AS value FROM community_tags
			JOIN communities ON communities.id = community_id AND ${shownAnywhere}
			GROUP BY tag ORDER BY count(*) DESC, value LIMIT 100`,
			)
			.bind(today),
	]);
	const [languages = [], regions = [], games = [], tags = []] = results.map((result) =>
		result.results.map(({ value }) => value),
	);
	return { languages, regions, games, tags };
}
