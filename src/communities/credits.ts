import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { webHost } from "./format.ts";

/** What a source, or a single listing, asks us to show wherever its facts are. */
export interface Credit {
	/** Plain text, in which links are written as [text](https://...). */
	text: string;
	license: string | null;
	license_url: string | null;
}

/** What a page shows about some listings. */
interface Shown {
	/** The listings whose details it shows. */
	listings: Array<number>;
	/** Listings that it only names, such as one that mentioned a group. */
	named?: Array<number>;
	/** The listings whose links it shows, or that it found by the platform of a link. */
	linksOf?: Array<number>;
	/** Listings whose founding year it shows. */
	foundedOf?: Array<number>;
}

/**
 * The credits for a page or list, one for each source however many facts came from it, and the
 * notices that single listings ask for.
 *
 * A list also credits the sources of games and tags, because its filters and search use them.
 */
export async function findCredits(db: D1Database, shown: Shown): Promise<Array<Credit>> {
	if (shown.listings.length === 0 && (shown.named ?? []).length === 0) {
		return [];
	}
	const { results } = await db
		.prepare(
			`SELECT DISTINCT credit_text AS text, license, license_url FROM sources
			WHERE can_display = 1 AND trim(credit_text) <> '' AND id IN (
				SELECT source_id FROM detail_sources
				WHERE community_id IN (SELECT value FROM json_each(?1))
				UNION SELECT source_id FROM detail_sources
				WHERE community_id IN (SELECT value FROM json_each(?2)) AND detail = 'name'
				UNION SELECT source_id FROM mentions
				WHERE community_id IN (SELECT value FROM json_each(?1))
				UNION SELECT source_id FROM community_links
				WHERE community_id IN (SELECT value FROM json_each(?3))
				UNION SELECT founded_source_id FROM communities
				WHERE id IN (SELECT value FROM json_each(?4))
			)
			UNION SELECT notice, NULL, NULL FROM candidates
			WHERE notice IS NOT NULL AND decision = 'approved' AND community_id IN (
				SELECT value FROM json_each(?1) UNION SELECT value FROM json_each(?2)
			)
			ORDER BY text`,
		)
		.bind(
			JSON.stringify(shown.listings),
			JSON.stringify(shown.named ?? []),
			JSON.stringify(shown.linksOf ?? []),
			JSON.stringify(shown.foundedOf ?? []),
		)
		.all<Credit>();
	return results;
}

/** The text with its links. Anything that isn't a complete web address stays as it is written. */
function withLinks(text: string): Array<Html | string> {
	return text.split(/(\[[^[\]]+\]\([^\s()]+\))/).map((part) => {
		const [, words, url] = /^\[(.+)\]\((.+)\)$/.exec(part) ?? [];
		return words !== undefined && url !== undefined && webHost(url) !== null
			? html`<a href="${url}" rel="nofollow noopener">${words}</a>`
			: part;
	});
}

function line({ text, license, license_url: url }: Credit): Html {
	const terms =
		url !== null && webHost(url) !== null
			? html`<a href="${url}" rel="license nofollow noopener">${license ?? "License"}</a>`
			: license;
	return html`<p class="quiet">${withLinks(text)}${terms !== null && html` (${terms})`}</p>`;
}

/** Below the facts. Two lists on one page can credit the same source, which is then named once. */
export function creditLines(credits: Array<Credit>): Html | false {
	const different = new Map(credits.map((credit) => [JSON.stringify(credit), credit]));
	return (
		different.size > 0 &&
		html`<section class="panel credits" aria-labelledby="credits">
			<h2 id="credits">Credits</h2>
			${[...different.values()].map((credit) => line(credit))}
		</section>`
	);
}
