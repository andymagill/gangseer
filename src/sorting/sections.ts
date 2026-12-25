import type { Page } from "../crawler/fetch.ts";
import { decodeEntities, plain } from "./text.ts";

/** What a forum index or front page says about its subject. For comparing only, never to be stored. */
export interface Outline {
	/** What the page calls itself. */
	titles: Array<string>;
	description: string;
	/** The names of its forums. A page without any gives its menu and headings instead. */
	sections: Array<string>;
	/** Whether those really are the names of forums. */
	hasForums: boolean;
}

/** Longer texts are sentences, or the rest of a page with a broken link in it. */
const longestName = 100;
const longestText = 300;
/** More than any real forum index has. It keeps a page made to be slow from being slow. */
const mostSections = 400;

/** How common forum packages write the address of one forum. */
const forumAddress = new RegExp(
	[
		String.raw`/viewforum\.php\?(?:f|id)=\d+`, // phpBB, FluxBB
		String.raw`/forumdisplay\.php\?f(?:id)?=\d+`, // vBulletin, MyBB
		String.raw`[?/;&]board[=,]\d+`, // SMF
		String.raw`/forums/[^/?]+\.\d+/?$`, // XenForo
		String.raw`/forum/\d+-[^/?]+/?$`, // Invision Community
		String.raw`/forum-\d+[^/?]*\.html$`, // MyBB with short addresses
		String.raw`/forums/forum/[^/?]+/?$`, // bbPress
		String.raw`/c/[^?]+$`, // Discourse
		String.raw`/categories/[^/?]+/?$`, // Vanilla
		String.raw`/board\.php\?bo_table=\w+$`, // Gnuboard
	].join("|"),
	"i",
);

/** Links to a forum that do something else, such as marking it as read. */
const otherAction = /[?&;](mark|action|do|topic|t|p|sort|wr_id)=/i;

/** Whether a link leads to one forum of the site that the page is on. */
export function isForum(href: string, page: URL): boolean {
	if (href.length > longestText) {
		return false;
	}
	const url = URL.parse(href.replaceAll("&amp;", "&"), page);
	const address = url === null ? "" : url.pathname + url.search;
	return url?.host === page.host && forumAddress.test(address) && !otherAction.test(address);
}

/** Collects the start of the text inside each element that is wanted. */
class Texts {
	readonly texts: Array<string> = [];
	readonly #wanted: (element: Element) => boolean;
	#open = false;

	constructor(wanted: (element: Element) => boolean = () => true) {
		this.#wanted = wanted;
	}

	element(element: Element): void {
		this.#open = this.texts.length < mostSections * 2 && this.#wanted(element);
		if (this.#open) {
			this.texts.push("");
		}
	}

	text(chunk: Text): void {
		const last = this.texts.at(-1) ?? "";
		if (this.#open && last.length <= longestText * 2) {
			this.texts[this.texts.length - 1] = last + chunk.text;
		}
	}
}

/** Names as `plain` writes them, each once. */
function names(texts: Array<string>): Array<string> {
	const found = texts.flatMap((text) => {
		const name = decodeEntities(text).replaceAll(/\s+/g, " ").trim();
		return name.length <= longestName && /\p{L}/u.test(name) ? [plain(name)] : [];
	});
	return [...new Set(found)].slice(0, mostSections);
}

function short(text: string): string {
	return plain(decodeEntities(text.slice(0, longestText)));
}

export async function readOutline(page: Pick<Page, "url" | "text">): Promise<Outline> {
	const title = new Texts();
	const forums = new Texts((link) => isForum(link.getAttribute("href") ?? "", page.url));
	const menu = new Texts();
	const headings = new Texts();
	let siteName = "";
	let description = "";
	// Discourse lists its categories inside <noscript>, which the parser would skip.
	await new HTMLRewriter()
		.on("title", title)
		.on('meta[property="og:site_name"]', {
			element(element) {
				siteName ||= element.getAttribute("content") ?? "";
			},
		})
		.on('meta[name="description"]', {
			element(element) {
				description ||= element.getAttribute("content") ?? "";
			},
		})
		.on("a[href]", forums)
		.on("nav a", menu)
		.on("h2, h3", headings)
		.transform(new Response(page.text.replaceAll(/<\/?noscript>/gi, "")))
		.arrayBuffer();
	const sections = names(forums.texts);
	return {
		// A drawing can have a title too, but the page's own comes first.
		titles: [short(title.texts[0] ?? ""), short(siteName)],
		description: short(description),
		hasForums: sections.length > 0,
		sections: sections.length > 0 ? sections : names([...menu.texts, ...headings.texts]),
	};
}
