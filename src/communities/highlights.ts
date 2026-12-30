import type { HighlightSettings } from "../settings.ts";
import { readHighlightSettings } from "../settings.ts";
import type { Filters } from "./filters.ts";
import { listAddress } from "./filters.ts";
import type { TagChoice } from "./tag-choices.ts";
import type { TagName } from "./topics.ts";

/** Names that programs give themselves. Those that pretend to be a browser stop at the check. */
const programs = /bot|crawl|spider|slurp|preview|scrap|curl|wget|python|headless|monitor/i;

/** Whether a request comes from a program that says so, or from a browser that only loads ahead. */
export function isAutomatic({ headers }: Request): boolean {
	const name = headers.get("User-Agent") ?? "";
	const purpose = headers.get("Sec-Purpose") ?? "";
	return name === "" || programs.test(name) || purpose.includes("prefetch");
}

/**
 * Adds one visit today to each tag of a list, and to what a merged tag became. It stores nothing
 * else. Counts too old to matter are deleted. Without the setting for that, nothing is counted.
 */
export async function countVisit(
	db: D1Database,
	tags: Array<string>,
	today: number,
): Promise<void> {
	const days = "(SELECT value FROM settings WHERE name = 'highlight_days')";
	await db.batch([
		db.prepare(`DELETE FROM tag_visits WHERE day <= ? - ${days}`).bind(today),
		db
			.prepare(
				`INSERT INTO tag_visits (day, tag, visits)
				SELECT DISTINCT ?1, tags.tag, 1
				FROM json_each(?2) LEFT JOIN old_tags ON old_tags.tag = value
				JOIN tags ON tags.tag = coalesce(merged_into, value)
				WHERE ${days} > 0
				ON CONFLICT DO UPDATE SET visits = visits + 1`,
			)
			.bind(today, JSON.stringify(tags)),
	]);
}

/** Mixes the tags in another order each day, but the same one all day long. */
function drawn(tag: string, today: number): number {
	let number = 0x81_1c_9d_c5;
	for (const letter of `${today} ${tag}`) {
		number = Math.imul(number ^ (letter.codePointAt(0) ?? 0), 0x01_00_01_93);
		number ^= number >>> 15;
	}
	return number >>> 0;
}

/**
 * The tags to point out. Most places go to those with many communities and visits. The others go to
 * tags that get few visits, a different choice each day, so that the same ones don't always win.
 */
export function pickHighlights(
	tags: Array<TagChoice>,
	visits: Map<string, number>,
	settings: HighlightSettings,
	today: number,
): Array<TagName> {
	const large = tags.filter(({ count }) => count >= settings.highlight_min_listings);
	const visitsOf = ({ tag }: TagName): number => visits.get(tag) ?? 0;
	const mostListings = Math.max(1, ...large.map(({ count }) => count));
	const mostVisits = Math.max(1, ...large.map((tag) => visitsOf(tag)));
	const score = (tag: TagChoice): number =>
		(settings.highlight_listings_weight * tag.count) / mostListings +
		(settings.highlight_visits_weight * visitsOf(tag)) / mostVisits;
	const ranked = large.toSorted((a, b) => score(b) - score(a) || a.tag.localeCompare(b.tag));
	const places = settings.highlight_places - settings.highlight_quiet_places;
	const top = ranked.slice(0, places);
	const rest = ranked.slice(places).toSorted((a, b) => visitsOf(a) - visitsOf(b));
	const quiet = rest
		.slice(0, Math.max(settings.highlight_quiet_places, Math.ceil(rest.length / 2)))
		.toSorted((a, b) => drawn(a.tag, today) - drawn(b.tag, today))
		.slice(0, settings.highlight_quiet_places);
	return [...top, ...quiet].map(({ tag, label }) => ({ tag, label }));
}

/** Whether nothing narrows the list, in whatever order and on whatever page. */
export function isWholeList(filters: Filters): boolean {
	return listAddress({ ...filters, sort: "latest", page: 1 }) === "/communities";
}

/** The tags to point out on the whole list. A list that is narrowed already has none. */
export async function findHighlights(
	db: D1Database,
	filters: Filters,
	offered: Array<TagChoice>,
	today: number,
): Promise<Array<TagName>> {
	if (!isWholeList(filters)) {
		return [];
	}
	const settings = await readHighlightSettings(db);
	if (settings === undefined) {
		return [];
	}
	const { results } = await db
		.prepare("SELECT tag, sum(visits) AS visits FROM tag_visits WHERE day > ? GROUP BY tag")
		.bind(today - settings.highlight_days)
		.all<{ tag: string; visits: number }>();
	const visits = new Map(results.map((row) => [row.tag, row.visits]));
	return pickHighlights(offered, visits, settings, today);
}
