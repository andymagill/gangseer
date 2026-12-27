/**
 * The places of a community are its own address and those in `community_links`. The crawler attaches
 * one only when a page of the community itself says that it is theirs, so nobody has to check that
 * an address belongs to a listing.
 */

/**
 * SQL for the listing that an address is attached to, or null. `key` is SQL for a cleaned-up
 * address. A listing whose approval was undone doesn't count. One that was taken down does, so that
 * its places stay away with it.
 */
export function attachedTo(key: string): string {
	return `(
		SELECT place.community_id FROM community_links AS place
		JOIN communities AS holder ON holder.id = place.community_id
		WHERE place.url_key = ${key} AND holder.status <> 'hidden'
		ORDER BY place.community_id LIMIT 1
	)`;
}

/** SQL for whether an address belongs to a community that was taken down. */
export function isPlaceOfRemoved(key: string): string {
	return `EXISTS (
		SELECT 1 FROM community_links AS place JOIN communities AS holder ON holder.id = place.community_id
		WHERE place.url_key = ${key} AND holder.status = 'removed'
	)`;
}
