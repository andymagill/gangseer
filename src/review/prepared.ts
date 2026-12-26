import { webHost } from "../communities/format.ts";
import { isFilteredFind } from "../discovery/looks.ts";
import type { FindDecision, Item } from "./decide.ts";
import { findObstacles } from "./decide.ts";
import type { TypedDetails } from "./details.ts";
import { checkDetails, longestName } from "./details.ts";
import { findTags } from "./tags.ts";
import { canVisit, obstacle } from "./obstacle.ts";

/** What to decide about a find, worked out before a person sees it. */
export interface Advice {
	decision: FindDecision;
	reason: string;
}

interface Prepared {
	details: TypedDetails;
	advice: Advice | null;
}

type Row = Record<keyof TypedDetails | `listed_${keyof TypedDetails}`, string | null> & {
	id: number;
	url: string | null;
	/** What the find calls itself, unless its source may not be displayed. */
	own_name: string | null;
	/** 1 when it had a listing before. */
	had_listing: number;
	advice: FindDecision | null;
	reason: string | null;
};

/**
 * What the listing of each find would say: the details of its earlier listing, or those that were
 * worked out. A find always gets a name, so that approving never needs typing. What we don't know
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
				advice, reason, prepared.name, prepared.summary, prepared.type, prepared.language,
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
						tags: (isListed ? row.listed_tags : row.tags) ?? "",
					},
					advice:
						row.advice === null || row.reason === null
							? null
							: { decision: row.advice, reason: row.reason },
				},
			];
		}),
	);
}

export interface Recommended {
	items: Array<Item>;
	/** When the latest of them was prepared, in Unix seconds. */
	until: number;
}

/**
 * The finds that can be approved together, because approving them is recommended and nothing stands
 * in the way. With `until`, only those that were prepared by then, so that nothing is approved that
 * wasn't there yet when the page was opened.
 */
export async function findRecommended(db: D1Database, until?: number): Promise<Recommended> {
	const { results } = await db
		.prepare(
			`SELECT id, prepared_at FROM prepared_finds JOIN candidates ON candidates.id = candidate_id
			WHERE advice = 'approved' AND decision = 'pending' AND url IS NOT NULL
				AND NOT ${isFilteredFind("candidates.id")} AND prepared_at <= coalesce(?, prepared_at)
			ORDER BY id`,
		)
		.bind(until ?? null)
		.all<{ id: number; prepared_at: number }>();
	const ids = results.map(({ id }) => id);
	const [prepared, obstacles, tags] = await Promise.all([
		findPrepared(db, ids),
		findObstacles(db, ids),
		findTags(db),
	]);
	const items = ids.flatMap((id) => {
		const inTheWay = obstacles.get(id);
		const known = prepared.get(id);
		const details = known === undefined ? undefined : checkDetails(known.details, tags).details;
		return inTheWay === undefined || obstacle(inTheWay) !== undefined || details === undefined
			? []
			: { id, details, visit: canVisit(inTheWay) };
	});
	return { items, until: Math.max(0, ...results.map((row) => row.prepared_at)) };
}
