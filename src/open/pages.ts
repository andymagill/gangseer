import { crawlerPage } from "../crawler/page.ts";
import { homePage } from "../home.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import { aboutPage } from "./about.ts";
import { genresPage } from "./genres.ts";
import { languagesPage } from "./languages.ts";
import { methodPage } from "./method.ts";
import { privacyPage } from "./privacy.ts";
import { termsPage } from "./terms.ts";
import { typePage, typesPage } from "./types.ts";

/**
 * The pages that crawlers may open. They must never show community names, counts or rankings.
 * Nothing here is given the database or the visitor's details, so everyone gets the same page.
 */
const pages = new Map<string, () => string>([
	["/", homePage],
	["/about", aboutPage],
	["/method", methodPage],
	["/types", typesPage],
	...kinds.map(({ type }) => [`/types/${type}`, () => typePage(type)] as const),
	["/genres", genresPage],
	["/languages", languagesPage],
	["/crawler", crawlerPage],
	["/terms", termsPage],
	["/privacy", privacyPage],
]);

/** Every open page. The two forms are open as well, but src/index.ts answers those. */
export const openAddresses = [...pages.keys(), "/submit", "/report"];

/**
 * Closed to every crawler alike, along with everything below them. Pages at /communities and badges
 * also ask search engines not to list them, with a noindex header. A crawler that follows this file
 * never sees that header, so a search engine can still show the bare address of a page that others
 * link to, without its contents. The header is for crawlers that open the page anyway.
 */
const closed = ["/communities", "/badge", "/review"];

function robots(origin: string): string {
	return `# The same rule for every crawler. ${origin}/about says what is open.
User-agent: *
${closed.map((path) => `Disallow: ${path}\n`).join("")}
Sitemap: ${origin}/sitemap.xml
`;
}

function siteMap(origin: string): string {
	return html`<?xml version="1.0" encoding="UTF-8"?>
		<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
			${openAddresses.map((path) => html`<url><loc>${origin + path}</loc></url> `)}</urlset
		> `.toString();
}

/** Names the one address of a page for search engines, whatever was added after a "?". */
export function canonical(url: URL): Record<string, string> {
	return { Link: `<${url.origin}${url.pathname}>; rel="canonical"` };
}

/** What to answer at an open address, or undefined when the address is something else. */
export function openPage(url: URL): { body: string; headers: Record<string, string> } | undefined {
	switch (url.pathname) {
		case "/robots.txt":
			return { body: robots(url.origin), headers: { "Content-Type": "text/plain; charset=utf-8" } };
		case "/sitemap.xml":
			return {
				body: siteMap(url.origin),
				headers: { "Content-Type": "application/xml; charset=utf-8" },
			};
		default: {
			const body = pages.get(url.pathname)?.();
			return body === undefined ? undefined : { body, headers: canonical(url) };
		}
	}
}
