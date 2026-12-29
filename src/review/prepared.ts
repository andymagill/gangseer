import { webHost } from "../communities/format.ts";
import { attachedTo } from "../communities/places.ts";
import { isFilteredFind } from "../discovery/looks.ts";
import { mentionedBySeveral } from "../discovery/mentions.ts";
import type { FindDecision, Item } from "./decide.ts";
import { findObstacles } from "./decide.ts";
import type { TypedDetails } from "./details.ts";
import { checkDetails, longestName } from "./details.ts";
import type { Basis } from "../sorting/play.ts";
import { findTagNames } from "./tags.ts";
import { canVisit, obstacle } from "./obstacle.ts";

/** What to decide about a find, worked out before a person sees it. */
export interface Advice {
	decision: FindDecision;
	reason: string;
}

/** The tags that a find got by itself. A person chose those of a find that had a listing before. */
export interface OwnTags {
	given: Array<{ tag: string; basis: Basis }>;
	/** Whether its front page or forum was read for them, and not only its name. */
	wasRead: boolean;
}

interface Prepared {
	details: TypedDetails;
	ownTags: OwnTags | null;
	advice: Advice | null;
}

type Row = Record<keyof TypedDetails | `listed_${keyof TypedDetails}`, string | null> & {
	id: number;
	url: string | null;
	/** What the find calls itself, unless its source may not be displayed. */
	own_name: string | null;
	/** 1 when it had a listing before. */
	had_listing: number;
	/** A JSON list of the tags that it got by itself, each with what it goes by. */
	own_tags: string;
	read_for_tags: number;
	advice: FindDecision | null;
	reason: string | null;
};

/** Words with a space in between, each once. */
const together = (...lists: Array<string | null>): string =>
	[...new Set(lists.flatMap((list) => list?.split(" ") ?? []))].filter(Boolean).join(" ");

/**
 * What the listing of each find would say: the details of its earlier listing, or those that were
 * worked out, with the tags that it got by itself. A find always gets a name, so that approving never needs typing. What we don't know
 * stays empty.
 */
export async function findPrepared(
	db: D1Database,
	ids: Array<number>,
): Promise<Map<number, Prepared>> {
	const { results } = await db
		.prepare(
			`SELECT find.id, find.url, iif(can_display = 1, find.name, NULL) AS own_name,
				listing.id IS NOT NULL AS had_listing,
				iif(EXISTS (
					SELECT 1 FROM detail_sources
					WHERE community_id = listing.id AND detail = 'name' AND withheld = 1
				), NULL, listing.name) AS listed_name,
				listing.summary AS listed_summary, listing.type AS listed_type,
				listing.language AS listed_language, listing.region AS listed_region,
				(SELECT group_concat(tag, ' ') FROM community_tags WHERE community_id = listing.id)
					AS listed_tags,
				(SELECT group_concat(value, ' ') FROM json_each(prepared.tags)) AS tags,
				(SELECT json_group_array(json_object('tag', tag, 'basis', json(basis)))
					FROM (SELECT * FROM find_tags WHERE candidate_id = find.id ORDER BY tag)) AS own_tags,
				read_for_tags, advice, reason, prepared.name, prepared.summary, prepared.type, prepared.language,
				prepared.region
			FROM candidates AS find JOIN sources ON sources.id = find.source_id
			LEFT JOIN communities AS listing ON listing.id = find.community_id
			LEFT JOIN prepared_finds AS prepared ON prepared.candidate_id = find.id
			WHERE find.id IN (SELECT value FROM json_each(?))`,
		)
		.bind(JSON.stringify(ids))
		.all<Row>();
	return new Map(
		results.map((row) => {
			const isListed = row.had_listing === 1;
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only find-tags.ts writes it.
			const given = JSON.parse(row.own_tags) as OwnTags["given"];
			const name = row.listed_name ?? row.name ?? row.own_name ?? webHost(row.url ?? "") ?? "";
			return [
				row.id,
				{
					details: {
						name: name.slice(0, longestName).trim(),
						summary: (isListed ? row.listed_summary : row.summary) ?? "",
						type: (isListed ? row.listed_type : row.type) ?? "",
						language: (isListed ? row.listed_language : row.language) ?? "",
						region: (isListed ? row.listed_region : row.region) ?? "",
						tags: isListed
							? (row.listed_tags ?? "")
							: together(row.tags, ...given.map(({ tag }) => tag)),
					},
					ownTags: isListed ? null : { given, wasRead: row.read_for_tags === 1 },
					advice:
						row.advice === null || row.reason === null
							? null
							: { decision: row.advice, reason: row.reason },
				},
			];
		}),
	);
}

/** How many finds can be approved together. Any others wait in the list below them. */
const recommendedShown = 50;

export interface Recommended {
	items: Array<Item>;
	/** When the latest of them was prepared or got a tag, in Unix seconds. */
	until: number;
}

/** When a find was prepared, or got a tag by itself if that was later. */
const preparedAt = `max(prepared_at, coalesce(
	(SELECT max(added_at) FROM find_tags WHERE find_tags.candidate_id = find.id), 0
))`;

/** What someone ticked, on a page with nothing that was prepared after `until`. */
interface Ticked {
	finds: Array<number>;
	until: number;
}

/**
 * The finds that can be approved together. One with special terms isn't among them, so that a person
 * reads those first. These are here because approving them is recommended and nothing stands
 * in the way, in the order of the queue. With `ticked`, only those, and only as they were on the
 * page: one that was prepared again since then is left out.
 */
export async function findRecommended(db: D1Database, ticked?: Ticked): Promise<Recommended> {
	const { results } = await db
		.prepare(
			`SELECT find.id, ${preparedAt} AS prepared_at
			FROM prepared_finds JOIN candidates AS find ON find.id = candidate_id
			WHERE advice = 'approved' AND decision = 'pending' AND url IS NOT NULL
				AND find.terms IS NULL
				AND NOT ${isFilteredFind("find.id")}
				AND ${attachedTo("find.url_key")} IS NULL
				AND (?1 IS NULL OR find.id IN (SELECT value FROM json_each(?1)) AND ${preparedAt} <= ?2)
			ORDER BY ${mentionedBySeveral} DESC, find.found_at, find.id`,
		)
		.bind(ticked ? JSON.stringify(ticked.finds) : null, ticked?.until ?? null)
		.all<{ id: number; prepared_at: number }>();
	const ids = results.map(({ id }) => id);
	const [prepared, obstacles, tags] = await Promise.all([
		findPrepared(db, ids),
		findObstacles(db, ids),
		findTagNames(db),
	]);
	const items = ids
		.flatMap((id) => {
			const inTheWay = obstacles.get(id);
			const known = prepared.get(id);
			const details = known === undefined ? undefined : checkDetails(known.details, tags).details;
			return inTheWay === undefined || obstacle(inTheWay) !== undefined || details === undefined
				? []
				: { id, details, visit: canVisit(inTheWay) };
		})
		.slice(0, recommendedShown);
	const shown = new Set(items.map(({ id }) => id));
	const times = results.filter(({ id }) => shown.has(id)).map((row) => row.prepared_at);
	return { items, until: Math.max(0, ...times) };
}
