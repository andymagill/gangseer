import { isPublicAddress, siteOf } from "../address.ts";
import type { Page } from "../crawler/fetch.ts";
import { sortLinks } from "../discovery/page-links.ts";
import { regionCode } from "../review/details.ts";
import { judge } from "../sorting/scope.ts";
import { readOutline } from "../sorting/sections.ts";
import type { Sorting } from "../sorting/sort.ts";
import { decodeEntities, plain } from "../sorting/text.ts";
import type { Purpose } from "../sorting/words.ts";
import { readLanguage } from "./language.ts";

export interface FoundLink {
	url: string;
	kind: "chat" | "wiki";
}

/** What a front page says clearly. Anything else is left out, and never guessed. */
export interface Found {
	type?: string;
	language?: string;
	region?: string;
	games?: Array<string>;
	links?: Array<FoundLink>;
	founded?: number;
}

/** Enough to tell the language, and it keeps a long page from taking long. */
const longestText = 40_000;
const longestLine = 300;
const longestData = 20_000;
const mostGames = 40;

/** Collects the start of some text. */
class Start {
	text = "";
	readonly #longest: number;

	constructor(longest: number) {
		this.#longest = longest;
	}

	add(text: string): void {
		if (this.text.length < this.#longest) {
			this.text = (this.text + text).slice(0, this.#longest);
		}
	}
}

interface Parts {
	lang: string;
	title: string;
	description: string;
	/** Codes of countries, from meta elements made for that. */
	regions: Array<string>;
	/** What people can read, without scripts. */
	text: string;
	/** Structured data about the site, as JSON. */
	data: Array<string>;
	/** Links outside articles and quotes, which can be about others. */
	links: Array<URL>;
}

async function readParts(page: Page): Promise<Parts> {
	const title = new Start(longestLine);
	const body = new Start(longestText);
	const data: Array<Start> = [];
	const parts = { lang: "", description: "", regions: new Array<string>() };
	const links: Array<URL> = [];
	let hidden = 0;
	let quoted = 0;
	await new HTMLRewriter()
		.on("html", {
			element(element) {
				parts.lang ||= element.getAttribute("lang") ?? "";
			},
		})
		.on("head title", {
			text(chunk) {
				title.add(chunk.text);
			},
		})
		.on("meta[content]", {
			element(element) {
				const name = (element.getAttribute("name") ?? "").toLowerCase();
				const content = element.getAttribute("content") ?? "";
				if (name === "description") {
					parts.description ||= content.slice(0, longestLine);
				} else if (name === "geo.region" || name === "geo.country") {
					parts.regions.push(content.slice(0, longestLine));
				}
			},
		})
		.on("script, style, template, textarea", {
			element(element) {
				hidden += 1;
				element.onEndTag(() => {
					hidden -= 1;
				});
			},
		})
		.on('script[type="application/ld+json"]', {
			element() {
				data.push(new Start(longestData));
			},
			text(chunk) {
				data.at(-1)?.add(chunk.text);
			},
		})
		.on("article, blockquote", {
			element(element) {
				quoted += 1;
				element.onEndTag(() => {
					quoted -= 1;
				});
			},
		})
		.on("a[href]", {
			element(element) {
				const href = (element.getAttribute("href") ?? "").replaceAll("&amp;", "&");
				const url = quoted === 0 && href.length <= longestLine ? URL.parse(href, page.url) : null;
				if (url !== null && isPublicAddress(url)) {
					links.push(url);
				}
			},
		})
		.onDocument({
			text(chunk) {
				if (hidden === 0) {
					// Words in elements next to each other are not one word.
					body.add(chunk.lastInTextNode ? `${chunk.text} ` : chunk.text);
				}
			},
		})
		// Discourse puts its content inside <noscript>, which the parser would skip.
		.transform(new Response(page.text.replaceAll(/<\/?noscript>/gi, "")))
		.arrayBuffer();
	return {
		...parts,
		title: title.text,
		text: decodeEntities(body.text),
		data: data.map(({ text }) => text),
		links,
	};
}

type Json = string | number | boolean | null | Array<Json> | { [key: string]: Json };

/** What structured data can say about a site. */
interface Stated {
	country?: string;
	founded?: string;
}

function at(value: Json | undefined, key: string): Json | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? value[key]
		: undefined;
}

function textAt(value: Json | undefined, key: string): string | undefined {
	const text = at(value, key);
	return typeof text === "string" ? text : undefined;
}

async function parseData(text: string): Promise<Json> {
	try {
		return await new Response(text).json<Json>();
	} catch {
		return null;
	}
}

/** What the structured data says about this site itself, and not about a game or its maker. */
async function readStated(data: Array<string>, page: URL): Promise<Array<Stated>> {
	const items = (await Promise.all(data.map((text) => parseData(text))))
		.flat()
		.flatMap((item) => at(item, "@graph") ?? item);
	return items
		.filter((item) => {
			const own = URL.parse(textAt(item, "url") ?? "");
			return own !== null && siteOf(own) === siteOf(page);
		})
		.map((item) => ({
			country: textAt(at(item, "address"), "addressCountry"),
			founded: textAt(item, "foundingDate"),
		}));
}

/** The value, if they all agree on one. */
function onlyOne<T>(values: Array<T>): T | undefined {
	return new Set(values).size === 1 ? values[0] : undefined;
}

function readRegion(metas: Array<string>, stated: Array<Stated>): string | undefined {
	const codes = [...metas, ...stated.flatMap(({ country }) => country ?? [])].map((text) => {
		// Such as "DE-BY" for Bavaria.
		const code = /^([a-z]{2})(-[a-z\d]{1,3})?$/i.exec(text.trim())?.[1];
		// Turns codes that people often write, such as "UK", into the official one.
		return code === undefined
			? undefined
			: regionCode(new Intl.Locale("und", { region: code }).region ?? "");
	});
	return onlyOne(codes);
}

const groups = "board|clan|club|community|forum|group|guild|site";
const year = String.raw`(\d{4})`;

/** Whole phrases only, because "the studio, founded in 1994" is about someone else. */
const foundedPhrases = [
	`(?:(?:our|this) (?:${groups}) (?:was )?)?(?:founded|established)(?: in| since)? ${year}`,
	`(?:.{0,100} )?(?:${groups}|online) since ${year}`,
	`(?:since|seit|depuis|desde) ${year}`,
	`(?:gegründet|online)(?: im jahr| in| seit)? ${year}`,
	`(?:fondée?|créée?) en ${year}`,
	`(?:fundad[oa]|cread[oa]|criad[oa]) (?:em|en) ${year}`,
].map((phrase) => new RegExp(`^${phrase}$`, "u"));

/** The year it began, going by its own title, description or structured data. */
function readFounded(lines: Array<string>, stated: Array<Stated>, now: number): number | undefined {
	const years = stated.flatMap(({ founded }) => /^\d{4}(?=-|$)/.exec(founded ?? "")?.[0] ?? []);
	const phrases = lines.flatMap((line) =>
		decodeEntities(line)
			.toLowerCase()
			.replaceAll(/\s+/g, " ")
			.replaceAll(/\best\. ?(?=\d)/g, "established ")
			.split(/[.!?:;|•·–—()[\]]| - /),
	);
	const found = phrases.flatMap((phrase) =>
		foundedPhrases.flatMap((pattern) => pattern.exec(phrase.trim())?.[1] ?? []),
	);
	const only = Number(onlyOne([...years, ...found]));
	return only >= 1970 && only <= new Date(now * 1000).getUTCFullYear() ? only : undefined;
}

/** An invitation to a chat server, without anything that says who shared it. */
function chatAddress({ hostname, pathname }: URL): string | undefined {
	const host = hostname.replace(/^www\./, "");
	const invite =
		host === "discord.gg"
			? /^\/([\w-]+)\/?$/.exec(pathname)?.[1]
			: /^discord(app)?\.com$/.test(host)
				? /^\/invite\/([\w-]+)\/?$/.exec(pathname)?.[1]
				: undefined;
	if (invite !== undefined) {
		return `https://discord.gg/${invite}`;
	}
	return host === "t.me" && /^\/(\+|joinchat\/)[\w-]+$/.test(pathname)
		? `https://t.me${pathname}`
		: undefined;
}

/** The front page of a wiki on the community's own site. */
function wikiAddress(url: URL, page: URL): string | undefined {
	const own = siteOf(page).replace(/^(forums?|boards?|community)\./, "");
	const isWiki =
		(siteOf(url) === `wiki.${own}` && url.pathname === "/") ||
		([own, siteOf(page)].includes(siteOf(url)) && /^\/wiki\/?$/i.test(url.pathname));
	return isWiki && url.search === "" ? url.origin + url.pathname : undefined;
}

/**
 * With two different chats, there is no telling which one is its own. A single one has to be the
 * community's own too, going by the text of the link.
 */
async function readLinks(links: Array<URL>, page: Page, name: string): Promise<Array<FoundLink>> {
	const only = onlyOne(links.flatMap((url) => chatAddress(url) ?? []));
	const { own } = await sortLinks(page, { url: page.url, name });
	const chat = own.some(({ url }) => url === only) ? only : undefined;
	const wiki = onlyOne(links.flatMap((url) => wikiAddress(url, page.url) ?? []));
	return [
		...(chat === undefined ? [] : [{ url: chat, kind: "chat" as const }]),
		...(wiki === undefined ? [] : [{ url: wiki, kind: "wiki" as const }]),
	];
}

/**
 * The types that a purpose settles. A platform can mean old consoles, one device or browser games,
 * and a play style can mean a clan, a LAN group or neither, so those are left to a person.
 */
const typeOf: Partial<Record<Purpose, string>> = {
	genre: "genre",
	"older-games": "retro",
	language: "regional",
	region: "regional",
	audience: "audience",
};

async function readTopics(
	page: Page,
	name: string,
	{ limits, games }: Sorting,
): Promise<Pick<Found, "type" | "games">> {
	if (limits === undefined) {
		return {};
	}
	const outline = await readOutline(page);
	outline.titles.push(plain(name.slice(0, longestLine)));
	const { scope, reason } = judge(outline, games, limits);
	if (reason.code === "few-sections") {
		return {};
	}
	const type = scope === "multi" && reason.code === "purpose" ? typeOf[reason.purpose] : undefined;
	// Without a list of forums, the headings can be news about any game.
	const named = outline.hasForums
		? [...new Set(outline.sections.flatMap((section) => games.find(section)))]
		: [];
	return {
		...(type !== undefined && { type }),
		...(named.length > 0 && { games: named.slice(0, mostGames) }),
	};
}

/**
 * Reads the details that a community's front page states. It sends no request, and its result holds
 * codes, a year, addresses and names from our own `games` table, but no text from the page.
 *
 * @param sorting Left out when neither the type nor the games are needed.
 */
export async function readDetails(
	page: Page,
	name: string,
	minWords: number,
	sorting: Sorting | undefined,
	now: number,
): Promise<Found> {
	const parts = await readParts(page);
	const stated = await readStated(parts.data, page.url);
	const language = readLanguage(parts.lang, parts.text, minWords);
	const region = readRegion(parts.regions, stated);
	const founded = readFounded([parts.title, parts.description], stated, now);
	const links = await readLinks(parts.links, page, name);
	return {
		...(sorting !== undefined && (await readTopics(page, name, sorting))),
		...(language !== undefined && { language }),
		...(region !== undefined && { region }),
		...(founded !== undefined && { founded }),
		...(links.length > 0 && { links }),
	};
}
