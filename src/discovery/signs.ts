import { siteOf } from "../address.ts";
import type { Page } from "../crawler/fetch.ts";
import type { Software } from "../crawler/forums.ts";
import { readDate, readFrontPage } from "../crawler/forums.ts";
import { isForum as isForumLink } from "../sorting/sections.ts";
import { decodeEntities, plain } from "../sorting/text.ts";

// Every page also holds names and messages. Only dates, addresses and yes or no leave this file.

/** A page that is worth opening, and what it should show. */
export interface Step {
	url: string;
	as: "front" | "forum" | "posts" | "comments" | "events";
	/**
	 * For a forum: the link says so in as many words. For posts: the list has replies too, so that an
	 * old list means that nothing happens. Lists of new topics miss the replies to older ones.
	 */
	sure: boolean;
}

/** What one page shows about activity. */
export interface Signs {
	/** Whether the page belongs to a forum. */
	isForum: boolean;
	/** Whether the page lists a forum's sections, each with the date of its latest post. */
	isDatedIndex: boolean;
	isFront: boolean;
	/** False for a page that is empty without its scripts, or in frames. */
	isReadable: boolean;
	/** Dates of posts, or of comments on other pages, in Unix seconds. */
	activeAt: Array<number>;
	/** Whether the page has comments. */
	hasComments: boolean;
	/** Whether it is about people meeting at events. */
	hasEvents: boolean;
	/** Dates of events, which can be in the future. */
	eventsAt: Array<number>;
	/** Whether its forum is on another site, which is never opened. */
	isElsewhere: boolean;
	steps: Array<Step>;
}

const longestAddress = 500;
const longestText = 100;

/** What the link to a forum says, as `plain` writes it. */
const forumWords =
	/(?:^| )(?:forums?|foren|foros?|foorumi?|форумы?|φορουμ|diskussionsforum|message ?boards?|bulletin boards?|boards?|bbs|discussions?|dien đan|منتدي|منتديات|المنتدي|المنتديات)(?= |$)|フォーラム|掲示板|포럼|게시판|论坛|論壇|讨论区|討論區/u;
const forumPath =
	/\/(?:forums?|foren|foros?|foorumi?|boards?|bbs|phpbb\d?|smf|vb|mybb|ipb)(?:\/|\.\w+|$)/i;
const forumHost = /^(?:forums?|foren|foros?|boards?|bbs)\./i;
/** Such a page may hold a forum, or only invite people to a chat. */
const maybeWords =
	/(?:^| )(?:community|comunidad|comunidade|communaute|gemeinschaft|сообщество|المجتمع)(?= |$)|コミュニティ|커뮤니티|社区|社區/u;

/** Pages with one topic, in the forum packages that src/sorting/sections.ts knows. */
const topicAddress =
	/\/(?:viewtopic|showthread)\.php|[?&;]topic[=,]\d|\/(?:threads?|topic)\/|\/t\/[^/]+\/\d|\/thread-\d/i;
/** These paths are common on sites that have no forum at all. */
const vaguePath = /\/(?:c|categories)\//i;

const eventWords =
	/(?:^| )(?:lan ?part(?:y|ies|ys)|lan events?|lan fest|netzwerkpart(?:y|ys)|лан ?пати)(?= |$)|lan ?パーティ|랜파티/u;
const eventLinkWords =
	/(?:^| )(?:events?|termine|veranstaltungen|eventos|evenements|calendar|kalender|мероприятия|события|فعاليات)(?= |$)|イベント|이벤트|活动|活動/u;

/** Forum indexes of these show their dates in a form that every reader understands. */
const datedIndexes = new Set<Software | undefined>(["phpBB", "XenForo", "Invision Community"]);

interface Link {
	url: URL;
	words: string;
}

class Links {
	readonly links: Array<{ href: string; text: string }> = [];

	element(element: Element): void {
		const href = element.getAttribute("href") ?? element.getAttribute("src") ?? "";
		this.links.push({ href, text: "" });
	}

	text(chunk: Text): void {
		const last = this.links.at(-1);
		if (last !== undefined && last.text.length < longestText) {
			last.text += chunk.text.slice(0, longestText);
		}
	}
}

/** Collects the start of the text of everything that matches. */
class Collected {
	value = "";
	readonly #most: number;

	constructor(most: number) {
		this.#most = most;
	}

	text(chunk: Text): void {
		if (this.value.length < this.#most) {
			this.value += chunk.text;
		}
	}
}

/** A page and everything below it on the same host counts as one place, and so do subdomains. */
export function isSameCommunity(url: URL, home: URL): boolean {
	const host = siteOf(url);
	return host === siteOf(home) || host.endsWith(`.${siteOf(home)}`);
}

function readEventDate(text: string | null): number | undefined {
	const time = Date.parse((text ?? "").trim().slice(0, 40)) / 1000;
	return time > 0 ? Math.floor(time) : undefined;
}

/** Dates of the events in a page's structured data, going by schema.org. */
function eventsInData(text: string): { found: boolean; dates: Array<number> } {
	const dates: Array<number> = [];
	let found = false;
	let left = 2000;
	const waiting: Array<unknown> = [];
	try {
		waiting.push(JSON.parse(text));
	} catch {
		return { found, dates };
	}
	while (waiting.length > 0 && left > 0) {
		left -= 1;
		const value = waiting.pop();
		if (typeof value !== "object" || value === null) {
			continue;
		}
		const entries = new Map<string, unknown>(Object.entries(value));
		const types = [entries.get("@type")].flat();
		if (types.some((type) => typeof type === "string" && /Event$/.test(type))) {
			found = true;
			for (const key of ["startDate", "endDate"]) {
				const date = entries.get(key);
				dates.push(...[readEventDate(typeof date === "string" ? date : null) ?? []].flat());
			}
		}
		waiting.push(...[...entries.values()].slice(0, left));
	}
	return { found, dates };
}

/** The index that a link to one forum belongs to. */
function indexAbove(forum: URL): URL {
	const isFile = /\.\w+$/.test(forum.pathname);
	const path = isFile || forum.pathname.endsWith("/") ? forum.pathname : `${forum.pathname}/`;
	return new URL(isFile ? "./" : "../", new URL(path, forum));
}

/** The path without what makes no difference, such as "index.php". */
function pathOf(url: URL): string {
	return url.pathname.replace(/\/(index|default|forum)\.(php|html?)$/i, "/").replace(/\/*$/, "/");
}

/** Only a session number may follow the address of an index. */
function hasNoQuery(url: URL): boolean {
	return [...url.searchParams.keys()].every((name) => /^(sid|s|phpsessid)$/i.test(name));
}

function list(url: URL | undefined, sure: boolean): Array<Step> {
	return url === undefined ? [] : [{ url: url.href, as: "posts", sure }];
}

/** The dates that could be read, each once. */
function known(dates: Array<number | undefined>): Array<number> {
	return [...new Set(dates.filter((date) => date !== undefined))];
}

/** The lists of posts that a forum offers. */
function postLists(
	page: Page,
	software: Software | undefined,
	recentUrl: URL | undefined,
	feeds: Array<URL>,
): Array<Step> {
	switch (software) {
		case "Discourse":
		case "Lemmy":
			return list(recentUrl, true);
		case "SMF": {
			// The crawler counts new topics. Here, replies count as well.
			const url = recentUrl && new URL("?action=.xml;type=rss2;sa=recent;limit=30", recentUrl);
			return list(url, true);
		}
		case "phpBB": {
			const all = feeds.find((url) => /\/feed(\.php)?$/.test(url.pathname) && hasNoQuery(url));
			return all === undefined ? list(recentUrl, false) : list(all, true);
		}
		default:
			return list(
				feeds.find((url) => url.pathname !== page.url.pathname),
				false,
			);
	}
}

/** Reads one page of a lead. It stores nothing and opens nothing. */
export async function readSigns(page: Page, name: string | null, now: number): Promise<Signs> {
	const front = await readFrontPage(page, now);
	// A server of Mastodon isn't a forum, and says nothing here about how active it is.
	const isKnown = front.software !== "Mastodon" && front.isGuess !== true;
	const { software, recentUrl } = isKnown ? front : {};
	const anchors = new Links();
	const frames = new Links();
	const title = new Collected(300);
	const data: Array<Collected> = [];
	const times: Array<number | undefined> = [];
	const commentTimes: Array<number | undefined> = [];
	const eventTimes: Array<number | undefined> = [];
	const feedLinks: Array<string> = [];
	let hasComments = false;
	let hasEventMarkup = false;
	let hasFrames = false;
	const time = (into: Array<number | undefined>) => ({
		element(element: Element): void {
			into.push(readDate(element.getAttribute("datetime") ?? undefined, now));
		},
	});
	const comments = ["#comments", ".comments", ".comment-list", ".commentlist"];
	const rewriter = new HTMLRewriter()
		.on("a[href]", anchors)
		.on("iframe[src]", frames)
		.on("title", title)
		.on("frameset", {
			element() {
				hasFrames = true;
			},
		})
		.on('script[type="application/ld+json"]', {
			element() {
				data.push(new Collected(100_000));
			},
			text(chunk) {
				data.at(-1)?.text(chunk);
			},
		})
		.on('[itemprop="startDate"], [itemprop="endDate"], .dtstart, .dtend', {
			element(element) {
				hasEventMarkup = true;
				eventTimes.push(
					readEventDate(
						element.getAttribute("content") ??
							element.getAttribute("datetime") ??
							element.getAttribute("title"),
					),
				);
			},
		})
		.on("time[datetime]", time(times))
		.on([...comments, "#disqus_thread"].join(", "), {
			element() {
				hasComments = true;
			},
		})
		.on(comments.map((place) => `${place} time[datetime]`).join(", "), time(commentTimes))
		.on('link[rel="alternate"][href]', {
			element(element) {
				if (/rss|atom/i.test(element.getAttribute("type") ?? "")) {
					feedLinks.push(element.getAttribute("href") ?? "");
				}
			},
		});
	// The parser skips what is inside <noscript>, where some sites keep their links.
	await rewriter.transform(new Response(page.text.replaceAll(/<\/?noscript>/gi, ""))).arrayBuffer();

	const parse = (href: string): URL | undefined => {
		const url =
			href.length > longestAddress ? null : URL.parse(href.replaceAll("&amp;", "&"), page.url);
		if (url === null || !/^https?:$/.test(url.protocol)) {
			return undefined;
		}
		url.hash = "";
		return url;
	};
	const links = [...anchors.links, ...frames.links].flatMap(({ href, text }): Array<Link> => {
		const url = parse(href);
		return url === undefined
			? []
			: [{ url, words: plain(decodeEntities(text.slice(0, longestText))) }];
	});
	const own = links.filter(({ url }) => isSameCommunity(url, page.url));
	const feeds = feedLinks
		.flatMap((href) => parse(href) ?? [])
		.filter((url) => isSameCommunity(url, page.url));
	const events = data.map(({ value }) => eventsInData(value));

	const sections = own.flatMap(({ url }) =>
		isForumLink(url.href, page.url) && !vaguePath.test(url.pathname) ? [url] : [],
	);
	const [section] = sections;
	const address = page.url.pathname + page.url.search;
	const isForum = software !== undefined || section !== undefined || topicAddress.test(address);
	const index = section === undefined ? undefined : indexAbove(section);
	const isFront = page.url.pathname === "/" && hasNoQuery(page.url);
	const isIndex =
		section !== undefined &&
		hasNoQuery(page.url) &&
		// XenForo and Invision show the index on the front page too.
		(pathOf(page.url) === index?.pathname || (isFront && !/\.\w+$/.test(section.pathname)));

	const steps: Array<Step> = [];
	let isElsewhere = false;
	if (isForum) {
		steps.push(...postLists(page, software, recentUrl, feeds));
		if (index !== undefined && !isIndex) {
			steps.push({ url: index.href, as: "forum", sure: true });
		}
	}
	const add = (as: Step["as"], sure: boolean, fits: (link: Link) => boolean): void => {
		const found = own.find((link) => link.url.href !== page.url.href && fits(link));
		if (found !== undefined && !steps.some((step) => step.as === as)) {
			steps.push({ url: found.url.href, as, sure });
		}
	};
	const isNamedForum = ({ url, words }: Link): boolean =>
		(forumWords.test(words) || forumPath.test(url.pathname) || forumHost.test(url.hostname)) &&
		!topicAddress.test(url.pathname + url.search);
	if (!isIndex) {
		add("forum", true, isNamedForum);
	}
	if (!isForum) {
		add("forum", false, ({ words }) => maybeWords.test(words));
		// A link such as "Powered by forum software" counts too, which only means that a person looks.
		isElsewhere =
			!steps.some(({ as, sure }) => as === "forum" && sure) &&
			links.some((link) => !own.includes(link) && isNamedForum(link));
	}
	add("events", true, ({ words }) => eventLinkWords.test(words));
	const commentFeed = feeds.find(({ pathname, search }) =>
		/\/comments\/feed\/?$|[?&]feed=comments-rss2$/.test(pathname + search),
	);
	if (commentFeed !== undefined) {
		steps.push({ url: commentFeed.href, as: "comments", sure: true });
	}
	if (!isFront) {
		steps.push({ url: new URL("/", page.url).href, as: "front", sure: true });
	}
	return {
		isForum,
		isDatedIndex: isIndex && datedIndexes.has(software),
		isFront,
		isReadable: !hasFrames && own.length > 0,
		activeAt: known(isForum ? times : commentTimes),
		hasComments,
		hasEvents:
			hasEventMarkup ||
			events.some(({ found }) => found) ||
			[title.value, name ?? ""].some((text) =>
				eventWords.test(plain(decodeEntities(text.slice(0, 300)))),
			),
		eventsAt: known([...eventTimes, ...events.flatMap(({ dates }) => dates)]),
		isElsewhere,
		steps,
	};
}
