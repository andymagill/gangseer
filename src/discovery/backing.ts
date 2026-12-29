import { isApproved } from "./mentions.ts";
import { sharedFolder } from "./platforms.ts";

/** Another source that turned up a find after it was known, and when it last did. */
export interface Hit {
	source: string;
	day: number;
}

/**
 * Signs that a find is a real, active group, from outside its own site: the separate sites of the
 * approved communities that link to it, and the separate sources whose directories or searches
 * found it. Worked out when needed. It decides nothing by itself.
 */
export interface Backing {
	sites: number;
	/** Counting the source that found it first, if that was a directory or a search. */
	sources: number;
	/** The other sources, latest first. */
	hits: Array<Hit>;
}

export const noBacking: Backing = { sites: 0, sources: 0, hits: [] };

/**
 * The site of a community, so that two on one site count once. On a site that many groups share,
 * such as Reddit or a server of Lemmy, each group is a site of its own.
 */
export function siteOfKey(key: string): string {
	return sharedFolder(key) === undefined ? (/^[^/?]*/.exec(key)?.[0] ?? key) : key;
}

export async function findBacking(
	db: D1Database,
	finds: Array<{ id: number; lane_id: number | null }>,
): Promise<Map<number, Backing>> {
	const ids = JSON.stringify(finds.map(({ id }) => id));
	const [linked, found] = await db.batch<{
		find: number;
		key: string;
		source: string;
		day: number;
	}>([
		db
			.prepare(
				`SELECT candidate_id AS find, coalesce(origin.url_key, origin.id) AS key
					FROM lead_mentions JOIN communities AS origin ON origin.id = mentioned_by
					WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND ${isApproved("mentioned_by")}`,
			)
			.bind(ids),
		db
			.prepare(
				`SELECT find.id AS find, sources.name AS source, hit.value AS day
					FROM candidates AS find JOIN json_each(find.found_by) AS hit
					JOIN sources ON sources.id = CAST(hit.key AS INTEGER) AND sources.id <> find.source_id
					WHERE find.id IN (SELECT value FROM json_each(?1))
					ORDER BY find.id, day DESC, sources.name`,
			)
			.bind(ids),
	]);
	const sites = new Map<number, Set<string>>();
	for (const { find, key } of linked?.results ?? []) {
		sites.set(find, (sites.get(find) ?? new Set()).add(siteOfKey(String(key))));
	}
	const hits = Map.groupBy(found?.results ?? [], ({ find }) => find);
	return new Map(
		finds.map(({ id, lane_id: lane }) => {
			const others = (hits.get(id) ?? []).map(({ source, day }) => ({ source, day }));
			return [
				id,
				{
					sites: sites.get(id)?.size ?? 0,
					sources: others.length + (lane === null ? 0 : 1),
					hits: others,
				},
			];
		}),
	);
}
