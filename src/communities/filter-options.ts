import { shownAnywhere } from "./second-hand.ts";

export interface FilterOptions {
	languages: Array<string>;
	regions: Array<string>;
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
	]);
	const [languages = [], regions = []] = results.map((result) =>
		result.results.map(({ value }) => value),
	);
	return { languages, regions };
}
