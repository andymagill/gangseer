import { platforms as described } from "../discovery/platforms.ts";

/** Where a listing can be, by the word in the address of a list. */
export const platforms = [
	...described
		.map(({ name, domains }) => ({ platform: name.toLowerCase(), label: name, domains }))
		.toSorted((a, b) => a.label.localeCompare(b.label, "en")),
	// These have no domains. The rule for each is below.
	{ platform: "lemmy", label: "Lemmy", domains: [] },
	{ platform: "own", label: "Its own site", domains: [] },
];

const host = "substr(url_key, 1, instr(url_key || '/', '/') - 1)";

/**
 * The platform of a listing as SQL, worked out from its address, so that it needs no column. It is
 * null for a group without an address. Lemmy is on many servers, where every community is at
 * /c/name.
 */
export const platformOf = `CASE
	WHEN url_key IS NULL THEN NULL
	${platforms
		.flatMap(({ platform, domains }) =>
			domains.map((domain) => `WHEN '.' || ${host} LIKE '%.${domain}' THEN '${platform}'`),
		)
		.join("\n\t")}
	WHEN url_key GLOB '*/c/?*' AND url_key NOT GLOB '*/*/*/*' AND instr(url_key, '?') = 0 THEN 'lemmy'
	ELSE 'own'
END`;
