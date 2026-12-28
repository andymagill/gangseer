import { siteOf } from "../address.ts";
import { isLoginAddress } from "../crawler/fetch.ts";

/** A group on a platform that Gangseer only links to and never opens. */
export interface PlatformGroup {
	platform: string;
	/** What it is to the community it belongs to, as in `community_links`. */
	kind: "chat" | "other";
	/** One address for each group, however the link to it was written. */
	url: string;
}

interface Platform {
	name: string;
	/** Its domains. Everything on them and below them is on the platform. */
	domains: Array<string>;
	kind: PlatformGroup["kind"];
	/** Matches the host and path of a link to a group. */
	pattern: RegExp;
	/** What the address of a group starts with. The part that `pattern` captures follows it. */
	start: string;
}

/** Those that groups are on. Anything else in this file goes by the patterns of their groups. */
export const platforms: Array<Platform> = [
	{
		name: "Discord",
		domains: ["discord.com", "discord.gg", "discordapp.com"],
		kind: "chat",
		pattern:
			/^(?:discord\.gg(?:\/invite)?|(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/invite)\/([\w-]+)$/i,
		start: "https://discord.gg/",
	},
	{
		name: "Telegram",
		domains: ["t.me", "telegram.me"],
		kind: "chat",
		pattern: /^(?:t|telegram)\.me\/(?:s\/)?((?:joinchat\/)?\+?(?!share$|joinchat$)[\w-]+)$/i,
		start: "https://t.me/",
	},
	{
		name: "WhatsApp",
		domains: ["whatsapp.com"],
		kind: "chat",
		pattern: /^chat\.whatsapp\.com\/(?:invite\/)?(\w+)$/i,
		start: "https://chat.whatsapp.com/",
	},
	{
		name: "LINE",
		domains: ["line.me"],
		kind: "chat",
		pattern: /^line\.me\/(?:r\/)?(ti\/g2?\/[\w-]+)$/i,
		start: "https://line.me/",
	},
	{
		name: "KakaoTalk",
		domains: ["kakao.com"],
		kind: "chat",
		pattern: /^open\.kakao\.com\/(o\/\w+)$/i,
		start: "https://open.kakao.com/",
	},
	{
		name: "Reddit",
		domains: ["reddit.com"],
		kind: "other",
		pattern: /^(?:[\w-]+\.)?reddit\.com\/(r\/\w+)$/i,
		start: "https://www.reddit.com/",
	},
	{
		name: "Steam",
		domains: ["steamcommunity.com"],
		kind: "other",
		pattern: /^steamcommunity\.com\/(groups\/[\w-]+)$/i,
		start: "https://steamcommunity.com/",
	},
	{
		name: "Facebook",
		domains: ["facebook.com"],
		kind: "other",
		pattern: /^(?:[\w-]+\.)?facebook\.com\/(groups\/[\w.-]+)$/i,
		start: "https://www.facebook.com/",
	},
];

/** The group that a link leads to, if it is on one of the platforms that we never open. */
export function platformGroup(url: URL): PlatformGroup | undefined {
	const address = (siteOf(url) + url.pathname).replace(/\/$/, "");
	for (const { name, kind, pattern, start } of platforms) {
		const group = pattern.exec(address)?.[1];
		if (group !== undefined) {
			return { platform: name, kind, url: start + group };
		}
	}
	return undefined;
}

/**
 * What the addresses of all groups on a shared site start with, when `key` is one of them: the part
 * before the name of the group. There, being on the same site says nothing about two groups. The
 * platforms are such sites, and so are servers of Lemmy (/c/name) and Mbin (/m/name).
 */
export function sharedFolder(key: string): string | undefined {
	const url = URL.parse(`https://${key}`);
	const isGroup =
		(url !== null && platformGroup(url) !== undefined) || /^[^/?]+\/[cm]\/[^/?]+$/.test(key);
	return isGroup ? key.slice(0, key.lastIndexOf("/") + 1) : undefined;
}

/**
 * Sites that many front pages link to and that are no gaming community, such as social networks,
 * shops, and the makers of forum software. Everything below these names counts too.
 */
const otherSites = new Set(
	`
	facebook.com fb.com fb.me messenger.com instagram.com threads.net x.com twitter.com t.co bsky.app
	linkedin.com pinterest.com tumblr.com reddit.com redd.it tiktok.com vk.com ok.ru weibo.com
	whatsapp.com wa.me telegram.me telegram.org t.me discord.com discord.gg discordapp.com line.me
	kakao.com matrix.to viber.com snapchat.com linktr.ee addtoany.com addthis.com sharethis.com
	youtube.com youtu.be twitch.tv vimeo.com dailymotion.com spotify.com soundcloud.com flickr.com imgur.com
	steampowered.com steamcommunity.com gog.com epicgames.com itch.io humblebundle.com
	playstation.com xbox.com nintendo.com
	paypal.com paypal.me patreon.com ko-fi.com buymeacoffee.com opencollective.com gofundme.com
	teespring.com redbubble.com spreadshirt.com
	google.com goo.gl bing.com yahoo.com duckduckgo.com apple.com microsoft.com mozilla.org
	wikipedia.org wikimedia.org archive.org creativecommons.org w3.org
	phpbb.com phpbb-fr.com phpbb.de simplemachines.org xenforo.com invisioncommunity.com invisionpower.com
	discourse.org vbulletin.com mybb.com fluxbb.org punbb.org vanillaforums.com nodebb.org flarum.org
	proboards.com wordpress.org wordpress.com joomla.org drupal.org mediawiki.org
	github.com gitlab.com sourceforge.net cloudflare.com ovh.com ionos.com hetzner.com godaddy.com
	namecheap.com digitalocean.com bluehost.com dreamhost.com siteground.com
	teamspeak.com mumble.info ventrilo.com
	statcounter.com histats.com hitwebcounter.com flagcounter.com amung.us supercounters.com
	freecounterstat.com
	fanatical.com greenmangaming.com kinguin.net g2a.com
	bit.ly tinyurl.com ow.ly is.gd cutt.ly rebrand.ly adf.ly amzn.to amzn.eu lnk.to
	awin1.com sjv.io pxf.io anrdoezrs.net dpbolvw.net jdoqocy.com kqzyfj.com tkqlhce.com
	shareasale.com linksynergy.com prf.hn
	`
		.trim()
		.split(/\s+/),
);

/** Shops and social networks that have a domain in many countries. */
const inManyCountries =
	/(^|\.)(amazon|ebay|aliexpress|etsy|pinterest|google|yahoo)\.([a-z]{2,3}\.)?[a-z]{2,3}$/;

/** Names for a part of a site that serves the rest of it, such as "status.fog.example". */
const servicePart =
	/^(shop|store|merch|status|[\w-]*login|sign-?in|sso|auth|accounts?|register|support|help|docs?|api|cdn|static|downloads?|mail|webmail|jobs|careers|press|ads?)\./;

/** Pages about an account, the rules or the company, and nothing else. */
const servicePage =
	/\/(register|registration|registrieren|sign-?up|privacy(-?policy)?|terms(-of-(use|service))?|tos|legal|imprint|impressum|datenschutz|cookies?(-policy)?|contact(-us)?|kontakt|careers|jobs|press|donate|checkout|cart|pricing)(\.\w+)?\/?$/i;

/** The page of one person, such as "/@name", which most social networks and servers use. */
const person = /^\/(@[^/]+|(u|users?|profiles?|members?)\/[^/]+)/i;

/** A short address that only leads on to another one. */
const shortPart = /^(url|go|out|click|track|trk)\./;

/** Whether an address says that somebody is paid for a visit, or counts it before leading on. */
function isPaidOrCounted(url: URL): boolean {
	return (
		(shortPart.test(siteOf(url)) && /^\/\w{3,12}$/.test(url.pathname)) ||
		[...url.searchParams].some(
			([name, value]) =>
				/(^|[_-]|awin)aff(iliate)?_?(id)?$/i.test(name) || /^https?:\/\//i.test(value),
		)
	);
}

/** A file, or one topic, which says nothing about where the group is. */
const singlePage =
	/\.(zip|rar|7z|exe|pdf|png|jpe?g|gif|webp|svg|mp[34]|torrent)$|\/(viewtopic|showthread)\.php$|\/(threads|topic|t)\/./i;

/** Whether a link clearly leads to something other than a community. */
export function isNoCommunity(url: URL): boolean {
	const site = siteOf(url);
	const names = site.split(".");
	return (
		inManyCountries.test(site) ||
		servicePart.test(site) ||
		servicePage.test(url.pathname) ||
		isLoginAddress(url) ||
		person.test(url.pathname) ||
		isPaidOrCounted(url) ||
		singlePage.test(url.pathname) ||
		names.some((_, index) => otherSites.has(names.slice(index).join(".")))
	);
}
