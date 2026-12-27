import { platforms as described } from "../discovery/platforms.ts";

/** Where a listing can have a place, by the word in the address of a list. */
export const platforms = [
	...described
		.map(({ name, domains }) => ({ platform: name.toLowerCase(), label: name, domains }))
		.toSorted((a, b) => a.label.localeCompare(b.label, "en")),
	// These have no domains. The rule for each is below.
	{ platform: "lemmy", label: "Lemmy", domains: [] },
	{ platform: "own", label: "Its own site", domains: [] },
];

/**
 * The platform of a cleaned-up address as SQL, worked out from the address, so that it needs no
 * column. It is null without one. Lemmy is on many servers, where every community is at /c/name.
 *
 * `key` is SQL too, such as the name of a column.
 */
export function platformOf(key: string): string {
	const host = `substr(${key}, 1, instr(${key} || '/', '/') - 1)`;
	return `CASE
	WHEN ${key} IS NULL THEN NULL
	${platforms
		.flatMap(({ platform, domains }) =>
			domains.map((domain) => `WHEN '.' || ${host} LIKE '%.${domain}' THEN '${platform}'`),
		)
		.join("\n\t")}
	WHEN ${key} GLOB '*/c/?*' AND ${key} NOT GLOB '*/*/*/*' AND instr(${key}, '?') = 0 THEN 'lemmy'
	ELSE 'own'
END`;
}

/**
 * The attached places that the filter counts, as `community_id` and `platform`. A wiki isn't where
 * a community meets, and one on its own domain would put a subreddit under "Its own site".
 */
export const attachedPlatforms = `SELECT community_id, ${platformOf("community_links.url_key")} AS platform
	FROM community_links
	WHERE kind <> 'wiki'
		AND (source_id IS NULL OR source_id IN (SELECT id FROM sources WHERE can_display = 1))`;
