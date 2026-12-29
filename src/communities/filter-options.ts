import { readFilters } from "./filters.ts";
import { attachedPlatforms, platformOf } from "./platforms.ts";
import { shownAnywhere } from "./second-hand.ts";
import type { TagChoice } from "./tag-choices.ts";
import { findOffered } from "./tag-choices.ts";

export interface FilterOptions {
	languages: Array<string>;
	regions: Array<string>;
	/** The words that addresses have for them. */
	platforms: Array<string>;
	/** Tags that too few listings on the whole site have to be shown right away. */
	minorTags: Array<string>;
	/** The tags of the whole list, measured listings only, with how many have each. */
	offered: Array<TagChoice>;
}

/** 'pt-BR' counts as 'pt'. */
function codes(column: "language" | "region"): string {
	return `SELECT DISTINCT substr(${column}, 1, instr(${column} || '-', '-') - 1) AS value
		FROM communities WHERE ${shownAnywhere} AND ${column} IS NOT NULL`;
}

const usedPlatforms = `WITH shown AS MATERIALIZED (
		SELECT id, url_key FROM communities WHERE ${shownAnywhere}
	)
	SELECT ${platformOf("url_key")} AS value FROM shown WHERE url_key IS NOT NULL
	UNION SELECT platform FROM (${attachedPlatforms}) WHERE community_id IN (SELECT id FROM shown)`;

/** Without the private setting, nothing is below it, so there are none. */
const minorTags = `SELECT tag AS value
	FROM communities JOIN community_tags ON community_id = communities.id
	WHERE ${shownAnywhere}
	GROUP BY tag
	HAVING count(*) < (SELECT value FROM settings WHERE name = 'tag_min_listings')`;

/** The choices that find at least one listing, measured or second-hand. */
export async function findFilterOptions(db: D1Database, today: number): Promise<FilterOptions> {
	const [results, offered] = await Promise.all([
		db.batch<{ value: string }>([
			db.prepare(codes("language")).bind(today),
			db.prepare(codes("region")).bind(today),
			db.prepare(usedPlatforms).bind(today),
			db.prepare(minorTags).bind(today),
		]),
		findOffered(db, readFilters(new URLSearchParams()), today),
	]);
	const [languages = [], regions = [], platforms = [], minor = []] = results.map((result) =>
		result.results.map(({ value }) => value),
	);
	return { languages, regions, platforms, minorTags: minor, offered };
}
