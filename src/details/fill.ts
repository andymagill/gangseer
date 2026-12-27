import { addressKey, siteOf } from "../address.ts";
import type { ErrandKind } from "../crawler/errands.ts";
import type { Page, Problem } from "../crawler/fetch.ts";
import type { DetailSettings } from "../settings.ts";
import { readDetailSettings } from "../settings.ts";
import { loadSorting } from "../sorting/sort.ts";
import type { FoundListing } from "./listings.ts";
import { findListings, ownSource, ownSourceName } from "./listings.ts";
import type { Found } from "./page.ts";
import { readDetails } from "./page.ts";
import { saveVisit, writeSummaries } from "./save.ts";
import type { Detail } from "./score.ts";
import { score } from "./score.ts";

/** What a front page can tell. Summaries are made of the others, without a visit. */
const pageDetails = new Set<Detail>(["type", "language", "region", "games", "links", "founded"]);

/** The site doesn't want this visit, so it is left alone for as long as possible. */
const refusals = new Set<Problem>(["robots", "login", "bot-check", "refused"]);

/** Leaves out links to groups that asked to be left out, or that have another listing. */
async function withoutOthers(db: D1Database, id: number, found: Found): Promise<Found> {
	const { links, ...others } = found;
	if (links === undefined) {
		return found;
	}
	const { results } = await db
		.prepare(
			`SELECT value AS url_key FROM json_each(?1) AS link
			WHERE EXISTS (SELECT 1 FROM removals WHERE url_key = link.value AND status <> 'rejected')
				OR EXISTS (SELECT 1 FROM communities WHERE url_key = link.value AND id <> ?2)
				OR EXISTS (
					SELECT 1 FROM community_links AS place JOIN communities AS holder ON holder.id = community_id
					WHERE place.url_key = link.value AND holder.id <> ?2 AND holder.status <> 'hidden'
				)`,
		)
		.bind(JSON.stringify(links.map(({ url }) => addressKey(url))), id)
		.all<{ url_key: string }>();
	const theirs = new Set(results.map(({ url_key: key }) => key));
	const left = links.filter(({ url }) => !theirs.has(addressKey(url) ?? ""));
	return left.length === 0 ? others : { ...others, links: left };
}

/** What the page says about the details that are wanted. */
async function read(
	db: D1Database,
	page: Page,
	listing: FoundListing,
	wanted: Array<Detail>,
	settings: DetailSettings,
	now: number,
): Promise<Found> {
	const needsSorting = wanted.includes("type") || wanted.includes("games");
	const sorting = needsSorting ? await loadSorting(db) : undefined;
	let found: Found;
	try {
		found = await readDetails(page, listing.name, settings.details_language_words, sorting, now);
	} catch {
		// Some broken markup is more than the parser takes.
		return {};
	}
	return await withoutOthers(
		db,
		listing.id,
		Object.fromEntries(
			Object.entries(found).filter(([detail]) => wanted.some((name) => name === detail)),
		),
	);
}

/**
 * Fills in missing and outdated details, for the least complete listings first. It opens only the
 * front page, and only of communities that a person has approved for the crawler.
 */
export const fillDetails: ErrandKind = {
	perDay: "details_per_day",

	async plan(db, today, limit) {
		const settings = await readDetailSettings(db);
		if (settings === undefined) {
			return [];
		}
		if ((await db.prepare(`SELECT ${ownSource} AS id`).first("id")) === null) {
			console.error(`The source ${ownSourceName} is missing or may not be displayed`);
			return [];
		}
		const work = (await findListings(db))
			.map((listing) => ({ listing, ...score(listing, settings, today) }))
			.filter(({ wanted }) => wanted.length > 0)
			.toSorted(
				(a, b) =>
					a.completeness - b.completeness ||
					b.wanted.length - a.wanted.length ||
					a.listing.id - b.listing.id,
			);
		const visits = work
			.filter(
				({ listing, wanted }) =>
					listing.canVisit && wanted.some((detail) => pageDetails.has(detail)),
			)
			.slice(0, limit);
		const visited = new Set(visits.map(({ listing }) => listing.id));
		// The others need no visit for a summary. Those above get one after theirs.
		const summaries = work
			.filter(
				({ listing, wanted }) =>
					!visited.has(listing.id) && wanted.includes("summary") && listing.hasSubject,
			)
			.slice(0, limit);
		await writeSummaries(
			db,
			summaries.map(({ listing }) => listing.id),
			true,
			today,
		);
		return visits.flatMap(({ listing: { id, url } }) =>
			url === null ? [] : [{ key: String(id), url }],
		);
	},

	async read(db, errand, opened, now) {
		const id = Number(errand.key);
		const today = Math.floor(now / 86_400);
		const settings = await readDetailSettings(db);
		// Nothing is found when it was hidden or removed in the meantime.
		const [listing] = settings === undefined ? [] : await findListings(db, id);
		if (settings === undefined || listing === undefined) {
			return undefined;
		}
		const { wanted: all } = score(listing, settings, today);
		const wanted = all.filter((detail) => pageDetails.has(detail));
		if ("problem" in opened) {
			await (refusals.has(opened.problem)
				? saveVisit(db, id, {}, [...pageDetails], settings.details_tries, today)
				: saveVisit(db, id, {}, wanted, 1, today));
		} else {
			const own = URL.parse(listing.url ?? "");
			// Another site can be anyone's. A check notes the new address for a person.
			const isOwn = own !== null && siteOf(own) === siteOf(opened.page.url);
			const found = isOwn ? await read(db, opened.page, listing, wanted, settings, now) : {};
			const missing = wanted.filter((detail) => !(detail in found));
			await saveVisit(db, id, found, missing, 1, today);
		}
		const isDue = all.includes("summary");
		// One that was up to date can be wrong now, or gone, because of what this visit changed.
		if (isDue || listing.details.some(({ detail, known }) => detail === "summary" && known)) {
			await writeSummaries(db, [id], isDue, today);
		}
		return undefined;
	},
};
