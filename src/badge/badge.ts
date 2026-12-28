import type { Handle } from "../communities/filters.ts";
import { communityAddress, readHandle } from "../communities/filters.ts";
import { findReadings } from "../communities/history.ts";
import { shown } from "../communities/query.ts";
import type { Counted } from "../communities/signals.ts";
import { calculateSignals, findStatus } from "../communities/signals.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { readStatusSettings } from "../settings.ts";
import { sign } from "../visitors/passes.ts";
import type { BadgeWord } from "./image.ts";
import { badgeSize, badgeWord } from "./image.ts";

/**
 * How long our cache and then a browser keep a badge, in seconds. The two add up, so a badge can
 * be a day behind. The privacy notice, the community page and docs/spec.md say so.
 */
const keptFor = 43_200;

export const badgeCache = `public, max-age=${keptFor}`;

/**
 * For a picture on other people's pages. Every badge has exactly these, so that they don't tell a
 * real address from a made-up one.
 */
export const badgeHeaders = {
	"Content-Type": "image/svg+xml; charset=utf-8",
	"Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
	"Cross-Origin-Resource-Policy": "cross-origin",
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Cache-Control": badgeCache,
};

export interface BadgeAddress {
	listing: Handle;
	code: string;
}

/** Reads the listing and the code from an address, or nothing when it isn't one of a badge. */
export function readBadgeAddress({ pathname }: URL): BadgeAddress | undefined {
	const [, text = "", code] = /^\/badge\/([^/]+)-([0-9a-f]{32})\.svg$/.exec(pathname) ?? [];
	const listing = readHandle(text);
	return listing === undefined || code === undefined ? undefined : { listing, code };
}

/**
 * The part of a badge's address that can't be guessed. Names can be tried and numbers count up, so
 * without it anyone could go through all badges and learn what is listed and how active it is.
 */
async function codeFor(listing: Handle, secretKey: string): Promise<string> {
	return (await sign(`badge:${listing}`, secretKey)).slice(0, 32);
}

export async function isBadgeAddress(
	{ listing, code }: BadgeAddress,
	secretKey: string,
): Promise<boolean> {
	const encoder = new TextEncoder();
	// Always the same length, and compared in the same time however much of it is right.
	return crypto.subtle.timingSafeEqual(
		encoder.encode(code),
		encoder.encode(await codeFor(listing, secretKey)),
	);
}

/** The word for a measured community that the site may show, and nothing for any other ID. */
export async function findBadgeWord(
	db: D1Database,
	id: number,
	today: number,
): Promise<BadgeWord | null> {
	const community = await db
		.prepare(
			`SELECT members, posts_total, last_post_day, last_checked_at
			FROM communities WHERE id = ? AND ${shown}`,
		)
		.bind(id)
		.first<Counted>();
	if (community === null) {
		return null;
	}
	const [readings, settings] = await Promise.all([
		findReadings(db, [id], today),
		readStatusSettings(db),
	]);
	// The average is only there for the intensity, which no status depends on.
	const signals = calculateSignals(community, readings.get(id) ?? [], null);
	return badgeWord(findStatus(signals, community.last_checked_at, today, settings));
}

export interface Badge {
	/** The address of the picture on our own site. */
	path: string;
	/** What to paste into another page. */
	snippet: string;
}

export async function badgeFor(listing: Handle, origin: string, secretKey: string): Promise<Badge> {
	const code = await codeFor(listing, secretKey);
	const path = `/badge/${encodeURIComponent(listing)}-${code}.svg`;
	const { width, height } = badgeSize;
	// The text for screen readers leaves the word out, because that can change after copying.
	return {
		path,
		snippet: `<a href="${origin}${communityAddress(listing)}"><img src="${origin}${path}" width="${width}" height="${height}" alt="See this community on Gangseer" loading="lazy" referrerpolicy="no-referrer"></a>`,
	};
}

/** On the page of a community, closed until someone wants it. It works without a script. */
export function badgePanel({ path, snippet }: Badge): Html {
	return html`<details class="panel badge">
		<summary>Show the badge of this community</summary>
		<div>
			<p>
				Anyone can put it on a web page, such as the community's own site. It links here and shows
				no numbers.
			</p>
			<img
				src="${path}"
				alt="The badge"
				width="${badgeSize.width}"
				height="${badgeSize.height}"
				loading="lazy"
			/>
			<p>
				It says "Growing" or, when the status is steady or active, "Active". In every other case it
				says "Listed". The word keeps itself up to date, and can be up to a day behind.
			</p>
			<div class="field">
				<label for="badge-code">Code for your page</label>
				<p class="quiet" id="badge-help">Select all of it, copy it and paste it as HTML.</p>
				<textarea
					id="badge-code"
					rows="6"
					readonly
					spellcheck="false"
					aria-describedby="badge-help"
				>
${snippet}</textarea>
			</div>
			<p class="quiet">
				It has no cookies or scripts, and we don't count who sees it.
				<a href="/privacy#badge">What loading it involves</a>
			</p>
		</div>
	</details>`;
}
