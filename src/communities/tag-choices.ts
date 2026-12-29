import type { Filters } from "./filters.ts";
import { maxTags } from "./filters.ts";
import { conditions, shown } from "./query.ts";
import { findHighlights, isWholeList } from "./highlights.ts";
import { matches, matchValues, readSearch } from "./search.ts";
import { shownSecondHand } from "./second-hand.ts";
import type { TagName } from "./topics.ts";

export interface TagChoice extends TagName {
	group: string;
	/** How many of the listings would be left. */
	count: number;
}

export interface TagChoices {
	/** The tags in the address. One that was merged has the name of the tag it became. */
	chosen: Array<TagName>;
	/** The tags that listings on any page of this list have, by group. */
	offered: Array<TagChoice>;
	/** Those to point out, on the whole list only. */
	highlights: Array<TagName>;
}

/** What tags became. Its parameter is a JSON list of the words in the address. */
const current = `SELECT key, value AS word, coalesce(merged_into, value) AS tag
	FROM json_each(?) LEFT JOIN old_tags ON old_tags.tag = value`;

export async function findOffered(
	db: D1Database,
	filters: Filters,
	today: number,
): Promise<Array<TagChoice>> {
	const search = filters.q === undefined ? undefined : readSearch(filters.q);
	if (search === null || filters.tags.length >= maxTags) {
		return [];
	}
	const heard = filters.evidence !== undefined;
	const { where, values } = conditions(filters, heard ? shownSecondHand : shown);
	// The groups keep their order while someone filters: those with the most tags come first.
	const { results } = await db
		.prepare(
			`WITH ${search === undefined ? "" : `${matches},`}
			found AS MATERIALIZED (
				SELECT id FROM communities ${search === undefined ? "" : "JOIN matches ON match_id = id"}
				WHERE ${where}
			)
			SELECT tags.tag, label, group_name AS "group", count(*) AS count
			FROM found JOIN community_tags ON community_id = found.id
			JOIN tags ON tags.tag = community_tags.tag
			WHERE tags.tag NOT IN (SELECT tag FROM (${current}))
			GROUP BY tags.tag
			ORDER BY (SELECT count(*) FROM tags AS peers WHERE peers.group_name = tags.group_name) DESC,
				group_name, count DESC, label`,
		)
		.bind(
			...(search === undefined ? [] : matchValues(search)),
			...(heard ? [today] : []),
			...values,
			JSON.stringify(filters.tags),
		)
		.all<TagChoice>();
	return results;
}

/**
 * The tags that a list is narrowed by, and those that can narrow it further. On the whole list, those
 * are the same for every order and page, so they can come from the cache as `whole`.
 */
export async function findTagChoices(
	db: D1Database,
	filters: Filters,
	today: number,
	whole?: Promise<Array<TagChoice> | undefined>,
): Promise<TagChoices> {
	const cached = isWholeList(filters) ? await whole : undefined;
	const [chosen, offered] = await Promise.all([
		db
			.prepare(
				`SELECT word AS tag, coalesce(label, word) AS label
				FROM (${current}) AS now LEFT JOIN tags ON tags.tag = now.tag ORDER BY key`,
			)
			.bind(JSON.stringify(filters.tags))
			.all<TagName>(),
		cached ?? findOffered(db, filters, today),
	]);
	const highlights = await findHighlights(db, filters, offered, today);
	return { chosen: chosen.results, offered, highlights };
}
