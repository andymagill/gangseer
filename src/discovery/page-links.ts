import { addressKey, isPublicAddress, siteOf } from "../address.ts";
import type { Page } from "../crawler/fetch.ts";
import { decodeEntities, plain } from "../sorting/text.ts";
import { isNoCommunity, platformGroup, sharedFolder } from "./platforms.ts";

/** A link as it is on the page. Its text is only for finding out what it leads to. */
interface PageLink {
	url: URL;
	text: string;
	/** False when the page asks search engines not to count the link. */
	vouched: boolean;
}

/** Another place of the community itself. */
export interface OwnPlace {
	url: string;
	kind: "wiki" | "chat" | "other";
}

/** A group that the page links to. */
export interface LinkedGroup {
	url: string;
	name?: string;
	/** True on a platform that we link to but never open. */
	neverOpened: boolean;
}

export interface SortedLinks {
	own: Array<OwnPlace>;
	groups: Array<LinkedGroup>;
}

/** Whether an address looks like a community on a Lemmy server, which can have any domain. */
function isOnLemmy(url: URL): boolean {
	return /^\/c\/[^/@]+\/?$/.test(url.pathname) && url.search === "";
}

const longestAddress = 500;
const longestText = 200;
/** More than a real front page has. They keep a page made to be slow, or to sell links, in check. */
const mostLinks = 1000;
const mostGroups = 100;

/** Where forum software and its themes name their makers. */
const credits = ".copyright, .p-footer-copyright, .smf_copyright, #elCopyright, #copyright"
	.split(", ")
	.map((place) => `${place} a`)
	.join(", ");

async function readLinks(page: Pick<Page, "url" | "text">): Promise<Array<PageLink>> {
	const links: Array<PageLink> = [];
	let open: PageLink | undefined;
	let isCredit = false;
	const add = (text: string | null): void => {
		if (open !== undefined && text !== null && open.text.length < longestText) {
			open.text += text;
		}
	};
	// Discourse puts the page for crawlers inside <noscript>, which the parser would skip.
	await new HTMLRewriter()
		.on("a", {
			element() {
				open = undefined;
				isCredit = false;
			},
		})
		.on(credits, {
			element() {
				isCredit = true;
			},
		})
		.on("a[href]", {
			element(element) {
				const href = element.getAttribute("href") ?? "";
				const rel = ` ${element.getAttribute("rel")?.toLowerCase() ?? ""} `;
				// What members post or advertisers pay for is not a mention by the community.
				if (
					isCredit ||
					links.length >= mostLinks ||
					href.length > longestAddress ||
					/\s(ugc|sponsored)\s/.test(rel)
				) {
					return;
				}
				const url = URL.parse(decodeEntities(href), page.url);
				if (url !== null && isPublicAddress(url)) {
					open = { url, text: "", vouched: !/\snofollow\s/.test(rel) };
					links.push(open);
					add(element.getAttribute("aria-label") ?? element.getAttribute("title"));
					add(" ");
				}
			},
			text(chunk) {
				add(chunk.text);
			},
		})
		.on("a[href] img[alt]", {
			element(element) {
				add(` ${element.getAttribute("alt")} `);
			},
		})
		.transform(new Response(page.text.replaceAll(/<\/?noscript>/gi, "")))
		.arrayBuffer();
	return links.map((link) => ({
		...link,
		text: decodeEntities(link.text.slice(0, longestText)).replaceAll(/\s+/g, " ").trim(),
	}));
}

/** Words that say what a link is for, and not whose place it leads to. As `plain` writes them. */
const everydayWords = new Set(
	plain(
		`discord telegram whatsapp line kakaotalk reddit subreddit steam facebook group groups server
		servers chat channel channels community official invite invitation join us our the to on in a at of
		lemmy come talk with now here link links click visit website site web homepage home page forum forums
		wiki live online members
		unser unsere der zum auf beitreten gruppe seite webseite
		notre nos le la rejoindre rejoignez nous serveur sur groupe officiel site
		nuestro unete a al el en servidor grupo oficial comunidad pagina
		nosso entre no do comunidade
		nostro unisciti gruppo ufficiale server canale
		nasz dolacz do na serwer
		наш сервер в на чат группа канал присоединяйтесь дискорд телеграм
		公式 サーバー 参加 グループ 官方 群 加入 서버 공식 참여`,
	).split(" "),
);

function isEveryday(text: string): boolean {
	return plain(text)
		.split(" ")
		.every((word) => word === "" || /^\d+$/.test(word) || everydayWords.has(word));
}

const isDistinct = (word: string): boolean => !everydayWords.has(word);

/**
 * The short names that a community goes by on its own pages: without what only says that it is a
 * forum, such as "Tin Lantern" for "Tin Lantern Forums", and its initials, such as "TLF".
 */
export function shortNames(community: string): Array<string> {
	const words = plain(community).split(" ");
	const first = words.findIndex(isDistinct);
	const core = first === -1 ? [] : words.slice(first, words.findLastIndex(isDistinct) + 1);
	// Words that are written together have a capital letter each, such as "TinLanternForum".
	const initials = community.match(/\p{Lu}(?=\p{Ll})|(?<=\p{Ll})\p{Lu}|(?<!\p{L})\p{Lu}/gu) ?? [];
	return [core.join(" "), ...(initials.length < 3 ? [] : [plain(initials.join(""))])];
}

/** Whether a link has one of these names and no other, such as "The Tin Lantern Discord". */
function namesOnly(text: string, names: Array<string>): boolean {
	return names.some((name) => {
		const parts = ` ${plain(text).replaceAll(" ", "  ")} `.split(` ${name.replaceAll(" ", "  ")} `);
		return name !== "" && parts.length > 1 && parts.every((part) => isEveryday(part));
	});
}

/** True when nobody else has a place on the site, going by an address such as "/forum/". */
export function hasWholeSite(url: URL): boolean {
	return url.pathname
		.split("/")
		.every((part) =>
			/^(|(index|default)\.\w+|forums?\d?|community|boards?|bbs|phpbb\d?|smf\d?)$/i.test(part),
		);
}

/** The domain that a community has to itself, such as "tin.example" for "forum.tin.example". */
function ownDomain(url: URL): string {
	const host = siteOf(url);
	const rest = /^(?:forums?|community|boards?|bbs|talk|discuss)\.(.+)$/.exec(host)?.[1];
	return rest === undefined ||
		!rest.includes(".") ||
		// Such as "co.uk", which belongs to nobody.
		/^(com?|org|net|ne|or|gen|web)\.[a-z]{2}$/.test(rest) ||
		!hasWholeSite(url)
		? host
		: rest;
}

/** Whether a link on the community's own domain leads to its wiki. */
function isOwnWiki(url: URL, community: URL, domain: string): boolean {
	if (siteOf(url) === `wiki.${domain}`) {
		return true;
	}
	// On a shared host, a wiki outside the community's own folder can be anyone's.
	const folder = hasWholeSite(community) ? "/" : community.pathname.replace(/[^/]*$/, "");
	return (
		[domain, siteOf(community)].includes(siteOf(url)) &&
		url.pathname.startsWith(folder) &&
		/^\/?wiki(\/|$)/i.test(url.pathname.slice(folder.length))
	);
}

/** The groups on one platform that the page links to, by address. */
type PlatformGroups = Map<
	string,
	{ kind: OwnPlace["kind"]; texts: Array<string>; vouched: boolean }
>;

/**
 * Tells the community's own groups on one platform from those of others. On a site that many
 * communities share, a link that doesn't say whose it is may well be the site's own, so there only
 * one with the name of the community counts.
 */
function sortPlatform(
	groups: PlatformGroups,
	names: Array<string>,
	isOnSharedSite: boolean,
): SortedLinks {
	const all = [...groups].map(([url, group]) => ({
		...group,
		url,
		isNamed: group.texts.some((text) => namesOnly(text, names)),
		isNameless: group.texts.every((text) => isEveryday(text)),
	}));
	const named = all.filter(({ isNamed }) => isNamed);
	const nameless = all.filter(({ isNamed, isNameless }) => isNameless && !isNamed);
	// Two links that both just say "Discord" can't both be its own, and don't say whose they are.
	const own = isOnSharedSite || named.length > 0 || nameless.length > 1 ? named : nameless;
	return {
		own: own.map(({ url, kind }) => ({ url, kind })),
		groups: all.flatMap(({ url, texts, vouched, isNamed, isNameless }) =>
			isNamed || isNameless || !vouched
				? []
				: { url, name: texts.find((text) => !isEveryday(text)), neverOpened: true },
		),
	};
}

/**
 * Sorts the links on a community's front page into its own places and other groups. Everything else
 * is left out: the rest of its own site, and what is clearly no community. When it can't tell whose
 * place a link leads to, it doesn't count it as the community's own. A page without any link is
 * blank, such as one that needs scripts, and says nothing about the community.
 */
export async function sortLinks(
	page: Pick<Page, "url" | "text">,
	community: { url: URL; name: string },
): Promise<SortedLinks & { isBlank: boolean }> {
	const domain = ownDomain(community.url);
	const wikis: Array<string> = [];
	const onLemmy = new Map<string, OwnPlace>();
	const platforms = new Map<string, PlatformGroups>();
	const sites = new Map<string, LinkedGroup>();
	const links = await readLinks(page);
	for (const { url, text, vouched } of links) {
		const site = siteOf(url);
		const group = platformGroup(url);
		if (group !== undefined) {
			const others = platforms.get(group.platform) ?? new Map<never, never>();
			platforms.set(group.platform, others);
			const known = others.get(group.url) ?? { kind: group.kind, texts: [], vouched: false };
			others.set(group.url, known);
			known.texts.push(text);
			known.vouched ||= vouched;
		} else if (site === domain || site.endsWith(`.${domain}`) || domain.endsWith(`.${site}`)) {
			if (isOwnWiki(url, community.url, domain)) {
				url.hash = "";
				wikis.push(url.href);
			}
		} else if (isOnLemmy(url) && namesOnly(text, [plain(community.name)])) {
			// Any domain can have such an address, so it has to say whose it is.
			url.hash = "";
			onLemmy.set(addressKey(url.href) ?? url.href, { url: url.href, kind: "other" });
		} else if (
			vouched &&
			!isNoCommunity(url) &&
			// A share button or a page checker, which gets the address of this page.
			!decodeURIComponentSafely(url.search).includes(domain)
		) {
			// Links to several pages of one site are most likely about one group.
			url.hash = "";
			const name = isEveryday(text) || /^(https?:|www\.)/i.test(text) ? undefined : text;
			const known = sites.get(site);
			if (known === undefined || url.href.length < known.url.length) {
				sites.set(site, { url: url.href, name: name ?? sameName(known, url), neverOpened: false });
			} else {
				known.name ??= addressKey(known.url) === addressKey(url.href) ? name : undefined;
			}
		}
	}
	const isOnSharedSite = sharedFolder(addressKey(community.url.href) ?? "") !== undefined;
	// Members post there too, so a short name could be about something else.
	const names = [plain(community.name), ...(isOnSharedSite ? [] : shortNames(community.name))];
	const sorted = [...platforms.values()].map((groups) =>
		sortPlatform(groups, names, isOnSharedSite),
	);
	const [wiki] = wikis.toSorted((a, b) => a.length - b.length);
	return {
		own: [
			...(wiki === undefined ? [] : [{ url: wiki, kind: "wiki" as const }]),
			...onLemmy.values(),
			...sorted.flatMap(({ own }) => own),
		],
		isBlank: links.length === 0,
		// There, what members posted can't be told from what the community itself links to.
		groups: isOnSharedSite
			? []
			: [...sites.values(), ...sorted.flatMap(({ groups }) => groups)].slice(0, mostGroups),
	};
}

/** The name from an earlier link, if that led to the same page. */
function sameName(known: LinkedGroup | undefined, url: URL): string | undefined {
	return known !== undefined && addressKey(known.url) === addressKey(url.href)
		? known.name
		: undefined;
}

function decodeURIComponentSafely(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}
