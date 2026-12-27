import type { Link } from "./community.ts";
import { findLinks } from "./community.ts";
import type { Credit } from "./credits.ts";
import { findCredits } from "./credits.ts";
import type { Filters } from "./filters.ts";
import { conditions, listed, pageSize, shown } from "./query.ts";
import { matches, matchOrder, matchValues, readSearch } from "./search.ts";
import type { TagName, Topics } from "./topics.ts";
import { findTagsOf, findTopics } from "./topics.ts";

/** How many posters fit under a list of measured communities. */
export const wallSize = 6;

export interface Mention {
	id: number;
	slug: string | null;
	name: string;
	language: string | null;
	how: "link" | "name";
	day: number;
}

/** A group that we only know about because listed communities mention it. */
export interface SecondHandGroup {
	id: number;
	slug: string | null;
	url: string | null;
	name: string;
	summary: string | null;
	tags: Array<TagName>;
	language: string | null;
	region: string | null;
	/** The latest mention. */
	heard: Omit<Mention, "how">;
	/** Whether other listed communities mention it too. */
	heardFromOthers: boolean;
}

export interface SecondHandList {
	/** How many groups match, on all pages. */
	total: number;
	groups: Array<SecondHandGroup>;
	credits: Array<Credit>;
}

export interface SecondHandDetails
	extends Omit<SecondHandGroup, "heard" | "heardFromOthers">, Topics {
	links: Array<Link>;
	mentions: Array<Mention>;
	credits: Array<Credit>;
}

const secondHand = `${listed} AND evidence = 'second-hand'`;

/** Leaves out mentions from a source that may not be displayed. */
const canShowMention = `(mentions.source_id IS NULL
	OR mentions.source_id IN (SELECT id FROM sources WHERE can_display = 1))`;

/**
 * The groups with a recent enough mention, and the latest one. Only listed communities count.
 * The parameter is today. Without the private setting, no group is recent enough.
 */
function recentlyHeard(where = "true"): string {
	// SQLite takes heard_from from the row that has the latest day.
	return `SELECT community_id AS group_id, mentioned_by AS heard_from,
			max(last_seen_day) AS heard_day, count(*) AS mentions
		FROM mentions JOIN communities ON communities.id = mentioned_by
		WHERE ${shown} AND ${canShowMention} AND ${where}
		GROUP BY community_id
		HAVING heard_day >= ? - (SELECT value FROM settings WHERE name = 'second_hand_shown_for_days')`;
}

/** The second-hand groups that a list can show. The parameter is today. */
export const shownSecondHand = `${secondHand} AND communities.id IN (
	SELECT group_id FROM (${recentlyHeard()}))`;

/** Everything that a list can show, measured or not. The parameter is today. */
export const shownAnywhere = `(${shown} OR ${shownSecondHand})`;

interface Row extends Omit<SecondHandGroup, "heard" | "heardFromOthers" | "tags"> {
	heard_day: number;
	heard_from: number;
	heard_slug: string | null;
	heard_name: string;
	heard_language: string | null;
	mentions: number;
	total: number;
}

async function find(
	db: D1Database,
	heard: { sql: string; values: Array<number> },
	filters: { where: string; values: Array<string | number> },
	limit: number,
	offset: number,
	query?: string,
): Promise<Omit<SecondHandList, "credits">> {
	const search = query === undefined ? undefined : readSearch(query);
	if (search === null) {
		return { total: 0, groups: [] };
	}
	const order = `${search === undefined ? "" : `${matchOrder},`} heard_day DESC`;
	const { results } = await db
		.prepare(
			`WITH ${search === undefined ? "" : `${matches},`}
			heard AS (${heard.sql}),
			found AS (
				SELECT id, slug, url, name, summary, language, region, heard_day, heard_from, mentions,
					${search === undefined ? "" : "exact, named, relevance,"} count(*) OVER () AS total
				FROM heard CROSS JOIN communities ON id = group_id
				${search === undefined ? "" : "JOIN matches ON match_id = id"}
				WHERE ${filters.where}
				ORDER BY ${order}, id DESC LIMIT ? OFFSET ?
			)
			SELECT found.*, source.slug AS heard_slug, source.name AS heard_name, source.language AS heard_language
			FROM found JOIN communities AS source ON source.id = heard_from
			ORDER BY ${order}, found.id DESC`,
		)
		.bind(
			...(search === undefined ? [] : matchValues(search)),
			...heard.values,
			...filters.values,
			limit,
			offset,
		)
		.all<Row>();
	const tags = await findTagsOf(
		db,
		results.map(({ id }) => id),
	);
	return {
		total: results[0]?.total ?? 0,
		groups: results.map((row) => ({
			id: row.id,
			slug: row.slug,
			url: row.url,
			name: row.name,
			summary: row.summary,
			tags: tags.get(row.id) ?? [],
			language: row.language,
			region: row.region,
			heard: {
				id: row.heard_from,
				slug: row.heard_slug,
				name: row.heard_name,
				language: row.heard_language,
				day: row.heard_day,
			},
			heardFromOthers: row.mentions > 1,
		})),
	};
}

/** The groups that match the filters, latest mention first, or best match first in a search. */
export async function findSecondHandGroups(
	db: D1Database,
	filters: Filters,
	today: number,
	limit: number,
	offset = 0,
): Promise<SecondHandList> {
	const { total, groups } = await find(
		db,
		{ sql: recentlyHeard(), values: [today] },
		conditions(filters, secondHand),
		limit,
		offset,
		filters.q,
	);
	const ids = groups.map(({ id }) => id);
	const credits = await findCredits(db, {
		listings: ids,
		linksOf: filters.platform === undefined ? [] : ids,
		named: groups.map(({ heard }) => heard.id),
	});
	return { total, groups, credits };
}

/** The groups that one community mentioned recently. */
export async function findMentionedBy(
	db: D1Database,
	id: number,
	today: number,
): Promise<Array<SecondHandGroup>> {
	const { groups } = await find(
		db,
		{ sql: recentlyHeard("mentioned_by = ?"), values: [id, today] },
		{ where: secondHand, values: [] },
		pageSize,
		0,
	);
	return groups;
}

export async function findSecondHandGroup(
	db: D1Database,
	id: number,
	today: number,
): Promise<SecondHandDetails | null> {
	const group = await db
		.prepare(
			`SELECT id, slug, url, name, summary, language, region FROM communities
			WHERE id = ? AND ${secondHand}
				AND id IN (SELECT group_id FROM (${recentlyHeard("community_id = ?")}))`,
		)
		.bind(id, id, today)
		.first<Omit<SecondHandDetails, "links" | "mentions" | "credits" | keyof Topics>>();
	if (group === null) {
		return null;
	}
	const [links, mentions, topics] = await Promise.all([
		findLinks(db, id),
		db
			.prepare(
				`SELECT id, slug, name, language, how, last_seen_day AS day
				FROM mentions JOIN communities ON communities.id = mentioned_by
				WHERE community_id = ? AND ${shown} AND ${canShowMention}
				ORDER BY last_seen_day DESC, name COLLATE NOCASE`,
			)
			.bind(id)
			.all<Mention>(),
		findTopics(db, id),
	]);
	const credits = await findCredits(db, {
		listings: [id],
		linksOf: [id],
		named: mentions.results.map((mention) => mention.id),
	});
	return { ...group, links, mentions: mentions.results, credits, ...topics };
}
