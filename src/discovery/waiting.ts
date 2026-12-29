import { attachedTo } from "../communities/places.ts";
import { isFiltered, isFilteredFind } from "./looks.ts";

/**
 * SQL for whether `find` is in the review queue. The filter keeps some out. A place of a listing
 * isn't in it either, because its community already said whose it is, nor is a link that nothing
 * backs yet.
 */
export const isWaiting = `(
	find.decision = 'pending' AND find.unbacked = 0 AND NOT ${isFilteredFind("find.id")}
	AND ${attachedTo("find.url_key")} IS NULL
)`;

/** The waiting finds that the filter keeps out of the queue. Few, so this starts with those. */
const filtered = `SELECT find.id, find.unbacked FROM looks CROSS JOIN candidates AS find
	WHERE ${isFiltered} AND find.id = looks.candidate_id AND find.decision = 'pending'`;

export const filteredCount = `(SELECT count(*) FROM (${filtered}))`;

/**
 * How many finds are in the queue. It counts all of them in the index and takes off the exceptions,
 * because asking the same of each find would read several rows for every one that waits.
 */
export const waitingCount = `(
	(SELECT count(*) FROM candidates WHERE decision = 'pending' AND unbacked = 0) - (
		SELECT count(*) FROM (
			SELECT id FROM (${filtered}) WHERE unbacked = 0
			UNION SELECT find.id FROM community_links AS place
			CROSS JOIN candidates AS find CROSS JOIN communities AS holder
			WHERE holder.id = place.community_id AND holder.status <> 'hidden'
				AND find.url_key = place.url_key AND find.decision = 'pending' AND find.unbacked = 0
		)
	)
)`;
