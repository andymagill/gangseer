import { addressKey, isPublicAddress, siteOf } from "../address.ts";
import type { Page } from "../crawler/fetch.ts";
import { decodeEntities, hasJoinedWords, plain } from "../sorting/text.ts";
import { isNoCommunity, platformGroup, sharedFolder } from "./platforms.ts";

/** A link as it is on the page. Its text is only for finding out what it leads to. */
interface PageLink {
	url: URL;
	text: string;
	/** False for a sponsor, or when the page asks search engines not to count the link. */
	vouched: boolean;
	/** Whether it stands in a part of the page for partners or friends. */
	isFriend: boolean;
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
	/** True when the page calls it a partner or friend. */
	isFriend: boolean;
}

export interface SortedLinks {
	own: Array<OwnPlace>;
	groups: Array<LinkedGroup>;
	/** Addresses on other sites that are no group, such as a shop or a sponsor. */
	leftOut: Array<string>;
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

/** Everything inside a part of the page that is for sponsors. A theme can say it on `body` too. */
const sponsored = ["class", "id"]
	.map((name) => `body [${name}*="sponsor" i] a, a[${name}*="sponsor" i]`)
	.join(", ");

const sponsorWords =
	"sponsor sponzor patrocin commanditaire werbung advert publicit publicidad pubblicit reklam спонсор реклам".split(
		" ",
	);
const joinedSponsorWords = /スポンサー|広告|스폰서|후원|광고|赞助|贊助|广告|廣告/;
/** Groups that link to each other call themselves this. */
const friendWords = "partner affiliat friend freund ami amis amigos".split(" ");
/** The same as whole words, because "Amiga" is no friend. */
const friendWord = /^(partner.*|affiliat.*|friends?|freund(e|en|in|innen)?|amis?|amigos?)$/;
/** The same for the name of a part of the page, where "friendly" is about something else. */
const befriended = ["class", "id"]
	.map((name) => `body [${name}*="partner" i] a, body [${name}*="friends" i] a`)
	.join(", ");
/** The heading of a post can mention a sponsor too, but has more to say. */
const mostHeadingWords = 5;

/** Whether a heading says that what follows was paid for, or that it is about partners or friends. */
function readHeading(heading: string): { isForSponsors: boolean; isForFriends: boolean } {
	const words = plain(decodeEntities(heading)).split(" ");
	const has = (starts: Array<string>): boolean =>
		words.some((word) => starts.some((start) => word.startsWith(start)));
	const isShort = words.length <= mostHeadingWords;
	const namesSponsors = has(sponsorWords) || joinedSponsorWords.test(heading);
	return {
		isForSponsors: isShort && namesSponsors && !has(friendWords),
		// Below "Sponsors and partners", nothing says which of the two a link is.
		isForFriends: isShort && !namesSponsors && words.some((word) => friendWord.test(word)),
	};
}

/**
 * The text of a link, from its label, its words and its images, which often say the same. A bare
 * address says less than anything else.
 */
function joinParts(parts: Array<string>, url: URL): string {
	const cleaned = parts.flatMap((part) => {
		const text = decodeEntities(part).replaceAll(/\s+/g, " ").trim();
		return plain(text) === "" ? [] : text;
	});
	const words = cleaned.map((part) => ` ${plain(part)} `);
	const distinct = cleaned.filter((_, index) =>
		words.every(
			(other, place) =>
				place === index ||
				!other.includes(words[index] ?? "") ||
				(other === words[index] && place > index),
		),
	);
	const named = distinct.filter(
		(part) =>
			URL.parse(part.replace(/^(https?:\/\/)?/i, "https://"))?.host !== url.host &&
			part.toLowerCase() !== siteOf(url),
	);
	return (named.length > 0 ? named : distinct).join(" ").slice(0, longestText);
}

async function readLinks(page: Pick<Page, "url" | "text">): Promise<Array<PageLink>> {
	const links: Array<Omit<PageLink, "text"> & { label: string; words: string; images: string }> =
		[];
	let open: (typeof links)[number] | undefined;
	let isCredit = false;
	let isPaid = false;
	let heading = "";
	let isBelowSponsors = false;
	let isBelowFriends = false;
	let isFriend = false;
	const add = (part: "label" | "words" | "images", text: string | null): void => {
		if (open !== undefined && text !== null && open[part].length < longestText) {
			open[part] += text.slice(0, longestText);
		}
	};
	// Discourse puts the page for crawlers inside <noscript>, which the parser would skip.
	await new HTMLRewriter()
		// A new part of the page has nothing to do with the heading before it.
		.on("footer, nav, main, aside, section", {
			element() {
				isBelowSponsors = false;
				isBelowFriends = false;
			},
		})
		.on("h1, h2, h3, h4, h5, h6", {
			element(element) {
				heading = "";
				isBelowSponsors = false;
				isBelowFriends = false;
				element.onEndTag(() => {
					({ isForSponsors: isBelowSponsors, isForFriends: isBelowFriends } = readHeading(heading));
				});
			},
			text(chunk) {
				if (heading.length < longestText) {
					heading += chunk.text;
				}
			},
		})
		.on("a", {
			element() {
				open = undefined;
				isCredit = false;
				isPaid = isBelowSponsors;
				isFriend = isBelowFriends;
			},
		})
		.on(befriended, {
			element() {
				isFriend = true;
			},
		})
		.on(sponsored, {
			element() {
				isPaid = true;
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
					const vouched = !isPaid && !/\snofollow\s/.test(rel);
					open = { url, label: "", words: "", images: "", vouched, isFriend: vouched && isFriend };
					links.push(open);
					add("label", element.getAttribute("aria-label") ?? element.getAttribute("title"));
				}
			},
			text(chunk) {
				add("words", chunk.text);
			},
		})
		.on("a[href] img[alt]", {
			element(element) {
				add("images", ` ${element.getAttribute("alt")} `);
			},
		})
		.transform(new Response(page.text.replaceAll(/<\/?noscript>/gi, "")))
		.arrayBuffer();
	return links.map(({ url, vouched, isFriend, label, words, images }) => ({
		url,
		vouched,
		isFriend,
		text: joinParts([label, words, images], url),
	}));
}

/** Words that say what a link is for, and not whose place it leads to. As `plain` writes them. */
const everydayWords = new Set(
	plain(
		`discord telegram whatsapp line kakaotalk reddit subreddit sub steam facebook group groups server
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

const ourWords = new Set(
	"our unser unsere unserem unseren notre nuestro nosso nostro nasz наш".split(" "),
);
const placeWords = new Set(
	`discord telegram whatsapp line kakaotalk reddit subreddit sub steam facebook group server chat channel
	gruppe groupe grupo gruppo serveur servidor serwer canale сервер чат группа канал`.split(/\s+/),
);
/** Words of an invitation that say nothing about who it is from. */
const invitingWords = new Set(
	`and or for more your you we all every everyone hang out stay up date get meet find follow connect
	discuss share play games gaming gamers players fans new news latest updates events help questions
	today free fun`.split(/\s+/),
);
/** Words for somebody else's group, such as "our friends' Discord". */
const othersWords = /^(their|partner|affiliat|friend|freund|ami(s|gos?)?$|sponsor)/;

/**
 * Whether a link calls a place its own and names nobody, such as "Join our Discord and hang out with
 * us". A word that isn't known could be a name, unless it is written small where others aren't.
 */
function isOwnInvitation(text: string): boolean {
	const words = plain(text).split(" ");
	const saysOur = words.some((word, index) => {
		const next = words.slice(index + 1, index + 4);
		const place = next.findIndex((other) => placeWords.has(other));
		return (
			ourWords.has(word) && place !== -1 && next.slice(0, place).every((other) => isEveryday(other))
		);
	});
	const isMixed = /\p{Lu}/u.test(text) && /\p{Ll}/u.test(text);
	const small = new Set(
		plain((text.match(/(?<![\p{L}\p{N}])\p{Ll}+(?![\p{L}\p{N}])/gu) ?? []).join(" ")).split(" "),
	);
	return (
		saysOur &&
		words.every(
			(word) =>
				!othersWords.test(word) &&
				(isEveryday(word) || invitingWords.has(word) || (isMixed && small.has(word))),
		)
	);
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

/** Words at the end of a name that only say that the place is a forum. */
const forumWords = "forum forums board boards bbs foren foro foros foorumi форум форумы".split(" ");
/** The same in scripts without spaces, which can follow the name right away. */
const joinedForumWords = "フォーラム 掲示板 포럼 게시판 论坛 論壇 讨论区 討論區".split(" ");
/** The same for a group on a platform. LINE is missing, because "line" ends other names too. */
const platformWords =
	"discord telegram whatsapp kakaotalk reddit subreddit facebook дискорд телеграм".split(" ");
/** What can follow the name of a platform, such as in "Facebook Group". */
const platformPlaces =
	"group server chat channel community sub page gruppe groupe grupo gruppo serveur servidor canale"
		.split(" ")
		.join("|");

const placeAtEnd = [
	`(?:(?:discussion|message|bulletin)\\s+)?(?:${forumWords.join("|")})`,
	`(?:official\\s+|on\\s+)?(?:${platformWords.join("|")})(?:[\\s\\p{Pd}]+(?:${platformPlaces}))?`,
	// Not "Steam" alone, which ends other names too.
	`(?:official\\s+)?steam[\\s\\p{Pd}]+(?:${platformPlaces})`,
].join("|");
const placeEnding = new RegExp(
	`[\\s\\p{Pd}|:·•]+(?:${placeAtEnd})$` +
		`|\\s*\\((?:${placeAtEnd})\\)$` +
		`|(?<=\\S)\\s*(?:${joinedForumWords.join("|")})$`,
	"iu",
);

/**
 * Words for SQL to look for with LIKE, one of which is in every name that has a shorter one. Other
 * names have them too. LIKE ignores case in A to Z only.
 */
export const placeWordsInNames = [...forumWords, ...joinedForumWords, ...platformWords, "steam"]
	.filter((word, _, all) => !all.some((other) => other !== word && word.includes(other)))
	.flatMap((word) =>
		word === word.toUpperCase() || /^[a-z]+$/.test(word)
			? word
			: [word, word.toUpperCase(), word.replace(/^./u, (letter) => letter.toUpperCase())],
	);

/** With fewer words, a name can be only a town, such as "Springfield" for "Springfield: Discord". */
const fewestWords = 2;

function hasEnoughWords(name: string): boolean {
	return (
		// Such as Japanese, where a name of many words has no spaces.
		hasJoinedWords(name) ||
		name.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length >= fewestWords
	);
}

/**
 * The name of a group, for a listing that is named after one of its places, such as "Tin Lantern"
 * for "Tin Lantern Forums" or "Tin Lantern: Discord". Undefined when the name says no such thing, or
 * when too little would be left.
 */
export function groupName(name: string): string | undefined {
	let shortest: string | undefined;
	let shorter = name.trim();
	// Such as "Tin Lantern Forum Discord", which has two.
	while (placeEnding.test(shorter)) {
		shorter = shorter.replace(placeEnding, "").trim();
		if (isEveryday(shorter) || !hasEnoughWords(shorter)) {
			break;
		}
		shortest = shorter;
	}
	return shortest;
}

/** Whether a link has one of these names and no other, such as "The Tin Lantern Discord". */
function namesOnly(text: string, names: Array<string>): boolean {
	return names.some((name) => {
		const parts = ` ${plain(text).replaceAll(" ", "  ")} `.split(` ${name.replaceAll(" ", "  ")} `);
		return name !== "" && parts.length > 1 && parts.every((part) => isEveryday(part));
	});
}

/** Shorter names turn up by chance in addresses that have nothing to do with them. */
const shortestInAddress = 5;

/**
 * Whether the address of a group on a platform has one of these names and no other, such as
 * "/r/TinLanternSub" for "Tin Lantern".
 */
function addressNamesOnly(address: string, names: Array<string>): boolean {
	const last = plain(address.slice(address.lastIndexOf("/") + 1)).replaceAll(" ", "");
	return names.some((name) => {
		const joined = name.replaceAll(" ", "");
		return (
			joined.length >= shortestInAddress &&
			last.includes(joined) &&
			// A number could be another game of a series.
			last.split(joined).every((rest) => rest === "" || everydayWords.has(rest))
		);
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
	{ kind: OwnPlace["kind"]; texts: Array<string>; vouched: boolean; isFriend: boolean }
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
): Omit<SortedLinks, "leftOut"> {
	const all = [...groups].map(([url, group]) => ({
		...group,
		url,
		isNamed:
			group.texts.some((text) => namesOnly(text, names)) ||
			// On a shared site, a member can post a link to another group with the same name.
			(!isOnSharedSite && addressNamesOnly(url, names)),
		isNameless: group.texts.every((text) => isEveryday(text) || isOwnInvitation(text)),
	}));
	const named = all.filter(({ isNamed }) => isNamed);
	const nameless = all.filter(({ isNamed, isNameless }) => isNameless && !isNamed);
	// Two links that both just say "Discord" can't both be its own, and don't say whose they are.
	const own = isOnSharedSite || named.length > 0 || nameless.length > 1 ? named : nameless;
	return {
		own: own.map(({ url, kind }) => ({ url, kind })),
		groups: all.flatMap(({ url, texts, vouched, isFriend, isNamed, isNameless }) =>
			isNamed || isNameless || !vouched
				? []
				: { url, name: texts.find((text) => !isEveryday(text)), neverOpened: true, isFriend },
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
	const leftOut: Array<string> = [];
	const links = await readLinks(page);
	for (const { url, text, vouched, isFriend } of links) {
		const site = siteOf(url);
		const group = platformGroup(url);
		if (group !== undefined) {
			const others = platforms.get(group.platform) ?? new Map<never, never>();
			platforms.set(group.platform, others);
			const known = others.get(group.url) ?? {
				kind: group.kind,
				texts: [],
				vouched: false,
				isFriend: false,
			};
			others.set(group.url, known);
			known.texts.push(text);
			known.vouched ||= vouched;
			known.isFriend ||= isFriend;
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
				sites.set(site, {
					url: url.href,
					name: name ?? sameName(known, url),
					neverOpened: false,
					isFriend: isFriend || known?.isFriend === true,
				});
			} else {
				known.isFriend ||= isFriend;
				known.name ??= addressKey(known.url) === addressKey(url.href) ? name : undefined;
			}
		} else {
			leftOut.push(url.href);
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
		leftOut,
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
