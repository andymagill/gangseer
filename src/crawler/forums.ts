import type { Page } from "./fetch.ts";
import { decodeSpaces, readCount } from "./numbers.ts";

// How each forum package shows its totals is described in docs/forum-totals.md. Every page also
// shows names. Only numbers and dates may leave the functions in this file.

export type Software =
	| "Discourse"
	| "phpBB"
	| "SMF"
	| "XenForo"
	| "Invision Community"
	// What Invision Community was called up to version 3. Its pages are built differently.
	| "IP.Board"
	// One community on a server that many share.
	| "Lemmy"
	// A whole server.
	| "Mastodon";

/** What a site itself counts for the last days. At least one of the counts is there. */
export interface Lately {
	days: number;
	posts?: number;
	/** Who took part, as the software sees it. */
	people?: number;
}

/** A count that isn't shown or can't be read is missing. It is never zero. */
export interface Counts {
	posts?: number;
	members?: number;
	online?: number;
	/** Unix seconds. */
	lastPostAt?: number;
	lately?: Lately;
}

export interface FrontPage extends Counts {
	software?: Software;
	/** Whether only the address says so, and the page at `totalsUrl` still has to show it. */
	isGuess?: boolean;
	/** The page with the totals, for packages that don't show them on the front page. */
	totalsUrl?: URL;
	/** The list of forums, when the front page of a XenForo site is something else. */
	indexUrl?: URL;
	/** The list of recent topics, to read when the front page doesn't say enough. */
	recentUrl?: URL;
}

export interface RecentTopics {
	lastPostAt?: number;
	/** Undefined when the list is too short to tell. */
	newTopics?: number;
}

function findSoftware(text: string): Software | undefined {
	if (/<meta[^>]+content=["']Discourse /i.test(text)) {
		return "Discourse";
	}
	if (/<html[^>]+\bid=["']XF["']/i.test(text)) {
		return "XenForo";
	}
	if (/\bsmf_scripturl\b/.test(text)) {
		return "SMF";
	}
	if (/\bipb\.vars\[/.test(text)) {
		return "IP.Board";
	}
	if (/\bview(forum|topic)\.php\b/.test(text) && /phpbb/i.test(text)) {
		return "phpBB";
	}
	if (/\bipsApp\b|\bdata-ips-/.test(text)) {
		return "Invision Community";
	}
	if (/\bwindow\.(isoData|lemmyConfig)\b/.test(text)) {
		return "Lemmy";
	}
	return /\bid=["']mastodon["']/.test(text) ? "Mastodon" : undefined;
}

/** Unix seconds, or undefined for a date that can't be read or is in the future. */
export function readDate(text: string | undefined, now: number): number | undefined {
	const time = text === undefined ? Number.NaN : Date.parse(text.trim()) / 1000;
	return time > 0 && time <= now ? Math.floor(time) : undefined;
}

function latest(dates: Array<number | undefined>): number | undefined {
	const known = dates.filter((date) => date !== undefined);
	return known.length === 0 ? undefined : Math.max(...known);
}

/** Collects the text inside each element that matches. */
class TextOf {
	readonly texts: Array<string> = [];

	element(): void {
		this.texts.push("");
	}

	text(chunk: Text): void {
		this.texts.push((this.texts.pop() ?? "") + chunk.text);
	}
}

/** The words that SMF's translations put after each number. Their order differs by language. */
const smfWords = {
	posts:
		/^(posts?|beiträgen?|messages?|mensajes|messaggi|mensagens|berichten|wiadomości|postów|сообщени[йя]|повідомлень|mesaj|ileti|inlägg|viestiä|indlæg|innlegg|příspěvků)$/iu,
	members:
		/^(members?|mitgliedern?|membres?|miembros|usuarios|utenti|membri|membros|utilizadores|leden|użytkowników|członków|пользовател(ей|я)|участник(ов|а)|користувачів|üye|medlemmar|jäsentä|medlemmer|členů|uživatelů)$/iu,
};

const countPattern = String.raw`\p{Nd}[\p{Nd}.,'’٬\s]*`;
const wordFirst = new RegExp(String.raw`(?<word>\p{L}+)\s*:\s*(?<number>${countPattern})`, "gu");
const numberFirst = new RegExp(String.raw`(?<number>${countPattern})\s(?<word>\p{L}+)`, "gu");

function readSmfTotals(paragraphs: Array<string>): Counts {
	for (const paragraph of paragraphs) {
		const text = decodeSpaces(paragraph);
		// Some themes write "Posts: 12,345". The two orders are never mixed, because in
		// "Members: 90 Posts: 12,345" the number before "Posts" belongs to the members.
		for (const pattern of [wordFirst, numberFirst]) {
			const counts: Counts = {};
			for (const { groups: { number = "", word = "" } = {} } of text.matchAll(pattern)) {
				if (smfWords.posts.test(word)) {
					counts.posts ??= readCount(number);
				} else if (smfWords.members.test(word)) {
					counts.members ??= readCount(number);
				}
			}
			if (counts.posts !== undefined && counts.members !== undefined) {
				return counts;
			}
		}
	}
	return {};
}

/** phpBB shows posts, topics, members and then the newest member's name, in that order. */
function readPhpbbTotals(statistics: Array<string>, online: Array<string>): Counts {
	const [posts, topics, members] = statistics.slice(0, 3).map((text) => readCount(text));
	return {
		// If the order was changed, there are fewer posts than topics or a name comes too early.
		...(posts !== undefined && topics !== undefined && members !== undefined && posts >= topics
			? { posts, members }
			: null),
		online: readCount(online[0] ?? ""),
	};
}

/** IP.Board shows posts, members and then the newest member's name, in that order. */
function readIpBoardTotals(statistics: Array<string>): Counts {
	const [posts, members, newest] = statistics.slice(0, 3).map((text) => readCount(text));
	// If the order was changed, the name isn't in its place.
	return posts !== undefined && members !== undefined && newest === undefined
		? { posts, members }
		: {};
}

function sameSite(address: string | null | undefined, page: URL): URL | undefined {
	const url = address === null || address === undefined ? null : URL.parse(address, page);
	return url !== null && url.host === page.host ? url : undefined;
}

/** Where a Lemmy server answers about one community. On its other pages there is none to read. */
function readLemmyPage({ url }: Page): FrontPage {
	const name = /^\/c\/([^/]+)\/?$/.exec(url.pathname)?.[1];
	return name === undefined
		? {}
		: {
				software: "Lemmy",
				totalsUrl: new URL(`/api/v3/community?name=${name}`, url),
				recentUrl: new URL(
					`/api/v3/post/list?community_name=${name}&sort=NewComments&limit=20`,
					url,
				),
			};
}

/** Where a Mastodon server answers about itself. Its other pages are of one person or subject. */
function readMastodonPage({ url }: Page): FrontPage {
	return /^\/(about|explore|home|public(\/local)?)?\/?$/.test(url.pathname)
		? {
				software: "Mastodon",
				totalsUrl: new URL("/api/v1/instance", url),
				recentUrl: new URL("/api/v1/instance/activity", url),
			}
		: {};
}

export async function readFrontPage(page: Page, now: number): Promise<FrontPage> {
	const software = findSoftware(page.text);
	if (software === undefined) {
		// Lemmy has several looks, and not all of them have its marks.
		const guess = readLemmyPage(page);
		return guess.software === undefined ? {} : { ...guess, isGuess: true };
	}
	if (software === "Lemmy") {
		return readLemmyPage(page);
	}
	if (software === "Mastodon") {
		return readMastodonPage(page);
	}
	if (software === "Discourse") {
		// Set when Discourse runs in a folder.
		const folder = /\bdata-base-uri=["'](\/[^"']*)["']/.exec(page.text)?.[1] ?? "";
		return {
			software,
			totalsUrl: sameSite(`${folder}/about.json`, page.url),
			recentUrl: sameSite(`${folder}/latest.json`, page.url),
		};
	}

	const statistics = new TextOf();
	const online = new TextOf();
	const smfParagraphs = new TextOf();
	const messages = new TextOf();
	const users = new TextOf();
	const boardStatistics = new TextOf();
	const list = new URL("forums/", page.url).href;
	let indexUrl: URL | undefined;
	const dates: Array<number | undefined> = [];
	const feeds: Array<string> = [];
	await new HTMLRewriter()
		.on(".statistics strong", statistics)
		.on(".online-list strong", online)
		.on("#info_center p, #upshrinkHeaderIC p", smfParagraphs)
		.on("dl.count--messages dd", messages)
		.on("dl.count--users dd", users)
		.on("#board_statistics dd", boardStatistics)
		.on("abbr.published[title]", {
			element(element) {
				dates.push(readDate(element.getAttribute("title") ?? undefined, now));
			},
		})
		.on("a[href]", {
			element(element) {
				const url = sameSite(element.getAttribute("href"), page.url);
				if (url?.href === list && list !== page.url.href) {
					indexUrl = url;
				}
			},
		})
		.on("time[datetime]", {
			element(element) {
				dates.push(readDate(element.getAttribute("datetime") ?? undefined, now));
			},
		})
		.on('link[rel="alternate"][href]', {
			element(element) {
				if (/rss|atom/i.test(element.getAttribute("type") ?? "")) {
					feeds.push((element.getAttribute("href") ?? "").replaceAll("&amp;", "&"));
				}
			},
		})
		.transform(new Response(page.text))
		.arrayBuffer();

	const lastPostAt = latest(dates);
	switch (software) {
		case "phpBB": {
			const topics = feeds.find((feed) => /\/feed\/topics$|\bmode=topics$/.test(feed));
			return {
				software,
				...readPhpbbTotals(statistics.texts, online.texts),
				lastPostAt,
				recentUrl: sameSite(topics, page.url),
			};
		}
		case "SMF": {
			const feed = sameSite(feeds[0], page.url);
			return {
				software,
				...readSmfTotals(smfParagraphs.texts),
				lastPostAt,
				// The newest topics, because the feed that the page links to has replies too.
				recentUrl: feed && new URL("?action=.xml;type=rss2;sa=news", feed),
			};
		}
		case "XenForo":
			return {
				software,
				posts: readCount(messages.texts[0] ?? ""),
				members: readCount(users.texts[0] ?? ""),
				lastPostAt,
				indexUrl,
				recentUrl: sameSite(feeds[0], page.url),
			};
		case "IP.Board":
			return { software, ...readIpBoardTotals(boardStatistics.texts), lastPostAt };
		default:
			// Invision rounds its totals, such as "12.3k", so they count as missing.
			return { software, lastPostAt };
	}
}

export type Json = string | number | boolean | null | Array<Json> | { [key: string]: Json };

export async function parseJson(text: string): Promise<Json | undefined> {
	try {
		return await new Response(text).json<Json>();
	} catch {
		return undefined;
	}
}

/** Looks up a value inside parsed JSON without assuming its shape. */
export function at(value: Json | undefined, ...path: Array<string>): Json | undefined {
	let found = value;
	for (const key of path) {
		found =
			typeof found === "object" && found !== null && !Array.isArray(found) ? found[key] : undefined;
	}
	return found;
}

function count(value: Json | undefined): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function dateAt(value: Json, key: string, now: number): number | undefined {
	const date = at(value, key);
	return readDate(typeof date === "string" ? date : undefined, now);
}

function lately(days: number, posts: number | undefined, people?: number): Lately | undefined {
	return posts === undefined && people === undefined ? undefined : { days, posts, people };
}

/** Reads the totals from a Discourse site's /about.json. */
export async function readDiscourseTotals(page: Page, now: number): Promise<Counts> {
	const stats = at(await parseJson(page.text), "about", "stats");
	return {
		posts: count(at(stats, "posts_count")),
		members: count(at(stats, "users_count")),
		lastPostAt: (count(at(stats, "posts_last_day")) ?? 0) > 0 ? now : undefined,
		// Older versions don't count who took part. Their "active" users only had to sign in.
		lately: lately(
			30,
			count(at(stats, "posts_30_days")),
			count(at(stats, "participating_users_30_days")),
		),
	};
}

/** Posts and comments, because both are something that a member wrote. */
async function readLemmyTotals(page: Page): Promise<Counts> {
	const counts = at(await parseJson(page.text), "community_view", "counts");
	const posts = count(at(counts, "posts"));
	const comments = count(at(counts, "comments"));
	return {
		posts: posts === undefined || comments === undefined ? undefined : posts + comments,
		members: count(at(counts, "subscribers")),
		lately: lately(30, undefined, count(at(counts, "users_active_month"))),
	};
}

/** Only what was written on this server. It says nothing about when. */
async function readMastodonTotals(page: Page): Promise<Counts> {
	const stats = at(await parseJson(page.text), "stats");
	return { posts: count(at(stats, "status_count")), members: count(at(stats, "user_count")) };
}

const weekSeconds = 7 * 86_400;

/** A whole number that is written as text. */
function written(value: Json | undefined): number | undefined {
	return typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : undefined;
}

/**
 * Reads the posts of the last four full weeks from a Mastodon server, which counts them by the
 * week. The week that is still going on comes first and would make the server look quiet.
 */
export async function readMastodonWeeks(page: Page, now: number): Promise<Lately | undefined> {
	const json = await parseJson(page.text);
	const weeks = (Array.isArray(json) ? json : [])
		.flatMap((item) => {
			const start = written(at(item, "week"));
			const posts = written(at(item, "statuses"));
			return start === undefined || posts === undefined ? [] : [{ start, posts }];
		})
		// Five weeks ago, the oldest of the last four full weeks can just have begun.
		.filter(({ start }) => start + weekSeconds <= now && start > now - 5 * weekSeconds);
	return weeks.length === 4
		? { days: 28, posts: weeks.reduce((sum, { posts }) => sum + posts, 0) }
		: undefined;
}

/** Reads the page at `totalsUrl`. */
export function readTotals(
	software: Software | undefined,
	page: Page,
	now: number,
): Promise<Counts> {
	switch (software) {
		case "Lemmy":
			return readLemmyTotals(page);
		case "Mastodon":
			return readMastodonTotals(page);
		default:
			return readDiscourseTotals(page, now);
	}
}

interface Topic {
	createdAt?: number;
	lastPostAt?: number;
}

/** The posts in an answer of a Lemmy server. */
function readLemmyPosts(posts: Array<Json>, now: number): Array<Topic> {
	return posts.flatMap((item) => {
		const post = at(item, "post") ?? null;
		// These stay at the top however old they are.
		if (at(post, "featured_community") === true || at(post, "featured_local") === true) {
			return [];
		}
		const createdAt = dateAt(post, "published", now);
		// Without a comment, this is the time of the post itself.
		const commentedAt = dateAt(at(item, "counts") ?? null, "newest_comment_time", now);
		return [{ createdAt, lastPostAt: latest([createdAt, commentedAt]) }];
	});
}

async function readTopics(page: Page, now: number): Promise<Array<Topic>> {
	const json = await parseJson(page.text);
	const posts = at(json, "posts");
	if (Array.isArray(posts)) {
		return readLemmyPosts(posts, now);
	}
	const list = at(json, "topic_list", "topics");
	if (Array.isArray(list)) {
		return list.flatMap((topic) =>
			// Pinned topics stay at the top however old they are.
			at(topic, "pinned") === true || at(topic, "pinned_globally") === true
				? []
				: [
						{
							createdAt: dateAt(topic, "created_at", now),
							lastPostAt: dateAt(topic, "last_posted_at", now),
						},
					],
		);
	}
	// An RSS or Atom feed. What comes before the first entry describes the feed itself.
	return page.text
		.split(/<(?:item|entry)[\s>]/i)
		.slice(1)
		.map((entry) => {
			const createdAt = readDate(
				/<(?:pubDate|published)>(?:<!\[CDATA\[)?([^<\]]+)/i.exec(entry)?.[1],
				now,
			);
			const updatedAt = readDate(/<updated>([^<]+)/i.exec(entry)?.[1], now);
			return { createdAt, lastPostAt: latest([createdAt, updatedAt]) };
		});
}

/** When each topic in a list of recent topics was last active, as far as the list says. */
export async function readTopicDates(page: Page, now: number): Promise<Array<number>> {
	const topics = await readTopics(page, now);
	return topics.flatMap(({ createdAt, lastPostAt }) => lastPostAt ?? createdAt ?? []);
}

/**
 * Reads the dates in a list of recent topics.
 *
 * @param since When the previous reading was taken, in Unix seconds. New topics are counted from
 * then, so the first reading has no count.
 */
export async function readRecentTopics(
	page: Page,
	since: number | null,
	now: number,
): Promise<RecentTopics> {
	const topics = await readTopics(page, now);
	const lastPostAt = latest(topics.map((topic) => topic.lastPostAt));
	if (since === null || topics.length === 0) {
		return { lastPostAt };
	}
	// If the list doesn't reach back to the previous reading, some new topics are not on it.
	const reachesBack = topics.some(
		({ createdAt, lastPostAt: last }) => (last ?? createdAt ?? now) <= since,
	);
	return {
		lastPostAt,
		newTopics: reachesBack
			? topics.filter(({ createdAt }) => createdAt !== undefined && createdAt > since).length
			: undefined,
	};
}
