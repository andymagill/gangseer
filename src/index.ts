import { WorkerEntrypoint } from "cloudflare:workers";
import { boardAddress, readBoardView } from "./boards/boards.ts";
import type { BoardView } from "./boards/boards.ts";
import { boardPage } from "./boards/page.ts";
import { findBoard } from "./boards/query.ts";
import type { BadgeAddress } from "./badge/badge.ts";
import {
	badgeCache,
	badgeFor,
	badgeHeaders,
	findBadgeWord,
	isBadgeAddress,
	readBadgeAddress,
} from "./badge/badge.ts";
import type { BadgeWord } from "./badge/image.ts";
import { badgeImage } from "./badge/image.ts";
import { findCommunity } from "./communities/community.ts";
import { communityPage } from "./communities/community-page.ts";
import type { Handle } from "./communities/filters.ts";
import {
	canonicalAddress,
	communityAddress,
	communityHandle,
	listAddress,
	readFilters,
	readHandle,
} from "./communities/filters.ts";
import { communityListPage, secondHandListPage } from "./communities/page.ts";
import type { FilterOptions as Options } from "./communities/filter-options.ts";
import { findFilterOptions } from "./communities/filter-options.ts";
import { findCommunities, pageSize } from "./communities/query.ts";
import { countVisit, isAutomatic } from "./communities/highlights.ts";
import { findSecondHandGroup, findSecondHandGroups, wallSize } from "./communities/second-hand.ts";
import { nameAfterGroups } from "./communities/group-names.ts";
import { giveSlugs } from "./communities/slugs.ts";
import { findTagChoices } from "./communities/tag-choices.ts";
import { secondHandPage } from "./communities/second-hand-page.ts";
import { rejectStaleLinks } from "./discovery/stale-links.ts";
import { updateBackingHourly } from "./discovery/unbacked.ts";
import type { Front, Named } from "./fronts.ts";
import { findCurrent, findFront, findFrontAddresses, findNamed } from "./fronts.ts";
import { readReport, report, reportPage } from "./forms/report.ts";
import { submit, submitPage } from "./forms/submit.ts";
import { notFoundPage } from "./open/not-found.ts";
import { canonical, openPage, siteMap } from "./open/pages.ts";
import { isReview, review } from "./review/review.ts";
import { readBoardSettings } from "./settings.ts";
import { findStartTags } from "./start-tags.ts";
import type { StartTag } from "./starts.ts";
import { answerCheck, guard } from "./visitors/guard.ts";
import { readBadgeKey } from "./visitors/keys.ts";
import { currentVisitorSettings } from "./visitors/settings.ts";

export { Crawler } from "./crawler/crawler.ts";
export { Allowance } from "./visitors/allowance.ts";

const securityHeaders = {
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Content-Type-Options": "nosniff",
};

// Cloudflare keeps a page for ten minutes. Browsers always ask again, because a page they had
// saved could refer to files that a newer version of the site has replaced.
const pageCache = "public, max-age=0, s-maxage=600";

const forms = new Set(["/submit", "/report"]);

/** When old names and links are tidied up, once a day (UTC). */
const tidyingHour = 4;

/** Where the form for reports was before. Search engines may still know it. */
const oldReportForm = "/remove";

/** In bytes. Letters outside English take up to nine in a sent form. */
const longestForm = 10_000;

function page(body: string, headers?: Record<string, string>): Response {
	return new Response(body, {
		headers: {
			...securityHeaders,
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": pageCache,
			...headers,
		},
	});
}

function notFound(): Response {
	const { headers, body } = page(notFoundPage(), { "Cache-Control": "no-store" });
	return new Response(body, { status: 404, headers });
}

function redirect(address: string): Response {
	return new Response(null, { status: 302, headers: { ...securityHeaders, Location: address } });
}

/**
 * For the page of a listing that was merged into another. It says that the move is for good, so that
 * search engines go by the new page. A browser would then remember it for as long as it likes, so it
 * is told to ask each time. Otherwise, whoever opened the old page would never see it again after the
 * merge is undone.
 */
function redirectMerged(address: string): Response {
	return new Response(null, {
		status: 301,
		headers: { ...securityHeaders, Location: address, "Cache-Control": "no-cache" },
	});
}

async function communityList(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
	const filters = readFilters(url.searchParams);
	const lastPage = (await currentVisitorSettings(env.DB))?.visitor_pages_per_list ?? Infinity;
	if (filters.page > lastPage) {
		return redirect(listAddress({ ...filters, page: 1 }));
	}
	const today = Math.floor(Date.now() / 86_400_000);
	const onlySecondHand = filters.evidence !== undefined;
	const choices = ctx.exports.FilterOptions.fetch(new URL("/choices", url)).then((response) =>
		response.json<Options>(),
	);
	const [list, heard, tags, options, boardSettings] = await Promise.all([
		onlySecondHand ? undefined : findCommunities(env.DB, filters, today),
		onlySecondHand
			? findSecondHandGroups(env.DB, filters, today, pageSize, (filters.page - 1) * pageSize)
			: findSecondHandGroups(env.DB, filters, today, wallSize),
		findTagChoices(
			env.DB,
			filters,
			today,
			choices.then(({ offered }) => offered),
		),
		choices,
		onlySecondHand ? undefined : readBoardSettings(env.DB),
	]);
	if ((list ?? heard).total === 0 && filters.page > 1) {
		return redirect(listAddress({ ...filters, page: 1 }));
	}
	const body =
		list === undefined
			? secondHandListPage(filters, heard, tags, options, today, lastPage)
			: communityListPage(
					filters,
					list,
					heard,
					tags,
					options,
					today,
					lastPage,
					boardSettings !== undefined,
				);
	return page(body, { "X-Robots-Tag": "noindex" });
}

/** A leaderboard. While the boards are off, there is no such page. */
async function leaderboard(view: BoardView, env: Env): Promise<Response> {
	const settings = await readBoardSettings(env.DB);
	if (settings === undefined) {
		return notFound();
	}
	const today = Math.floor(Date.now() / 86_400_000);
	const board = await findBoard(env.DB, view, settings, today);
	return page(boardPage(view, board, today), { "X-Robots-Tag": "noindex" });
}

async function community(handle: Handle, origin: string, env: Env): Promise<Response> {
	const current = await findCurrent(env.DB, handle);
	if (current === undefined) {
		return notFound();
	}
	const { id, isMerged } = current;
	const now = Math.floor(Date.now() / 1000);
	const today = Math.floor(now / 86_400);
	const measured = await findCommunity(env.DB, id, today);
	const secondHand = measured === null ? await findSecondHandGroup(env.DB, id, today) : null;
	const shown = measured ?? secondHand;
	if (shown === null) {
		return notFound();
	}
	if (isMerged) {
		// Only right after merging, while the front of the old page is still in the cache.
		return redirectMerged(communityAddress(shown.slug ?? id));
	}
	if (measured !== null) {
		const key = readBadgeKey(env);
		const badge = key === undefined ? undefined : await badgeFor(measured.slug ?? id, origin, key);
		return page(communityPage(measured, now, badge), { "X-Robots-Tag": "noindex" });
	}
	return secondHand === null
		? notFound()
		: page(secondHandPage(secondHand, today), { "X-Robots-Tag": "noindex" });
}

/**
 * Every page that search engines may know. While the visitor check is off, the pages of communities
 * show their data to everyone, so they aren't listed then.
 */
async function siteMapOf(url: URL, env: Env): Promise<ReturnType<typeof openPage>> {
	const isChecked = (await currentVisitorSettings(env.DB)) !== undefined;
	const today = Math.floor(Date.now() / 86_400_000);
	const addresses = isChecked ? await findFrontAddresses(env.DB, today) : [];
	return {
		body: siteMap(url.origin, addresses),
		headers: { "Content-Type": "application/xml; charset=utf-8" },
	};
}

/** Shows a form, or takes in what was sent. */
async function form(request: Request, url: URL, env: Env): Promise<Response> {
	const isReport = url.pathname === "/report";
	if (request.method !== "POST") {
		return isReport
			? page(
					reportPage(readReport(url.searchParams)),
					url.search === "" ? canonical(url) : { "X-Robots-Tag": "noindex" },
				)
			: page(submitPage(), canonical(url));
	}
	// Browsers always say which site a form was sent from.
	if (request.headers.get("Origin") !== url.origin) {
		return new Response("Please send this from the form on our own site", {
			status: 403,
			headers: securityHeaders,
		});
	}
	const body = await request.arrayBuffer();
	if (body.byteLength > longestForm) {
		return new Response("That is too much text", { status: 413, headers: securityHeaders });
	}
	const values = new URLSearchParams(new TextDecoder().decode(body));
	const answer = await (isReport ? report(env.DB, values, url.origin) : submit(env.DB, values));
	const response = page(answer.body, { "Cache-Control": "no-store" });
	return new Response(response.body, { status: answer.status, headers: response.headers });
}

/**
 * The choices for the list's filters. Finding them reads every listing, so they have an
 * entrypoint of their own, which Cloudflare caches for longer than the pages.
 * Only this Worker can call it.
 */
export class FilterOptions extends WorkerEntrypoint<Env> {
	override async fetch(): Promise<Response> {
		return Response.json(
			await findFilterOptions(this.env.DB, Math.floor(Date.now() / 86_400_000)),
			{
				headers: { "Cache-Control": "public, max-age=3600" },
			},
		);
	}
}

/**
 * The words on badges, for the listing in the address. Cloudflare caches them here, so that a badge on
 * a busy page rarely needs the database. Only this Worker can call it.
 */
export class BadgeWords extends WorkerEntrypoint<Env> {
	override async fetch(request: Request): Promise<Response> {
		const handle = readHandle(new URL(request.url).pathname.slice(1));
		// The badge of a merged listing is on other sites already, so it goes on with the word of the
		// listing that it is part of now.
		const current = handle === undefined ? undefined : await findCurrent(this.env.DB, handle);
		const word =
			current === undefined
				? null
				: await findBadgeWord(this.env.DB, current.id, Math.floor(Date.now() / 86_400_000));
		return Response.json(word, { headers: { "Cache-Control": badgeCache } });
	}
}

/**
 * The one answer outside /communities that comes from community data, because a picture on another
 * site can't pass the visitor check. An address with a wrong code gets the same picture as one of
 * a listing that isn't shown, and never reaches the database.
 */
async function badge(
	address: BadgeAddress,
	url: URL,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response> {
	const key = readBadgeKey(env);
	const word =
		key !== undefined && (await isBadgeAddress(address, key))
			? // Only the listing, so that nothing added to the address gets around the cache.
				await ctx.exports.BadgeWords.fetch(
					new URL(`/${encodeURIComponent(address.listing)}`, url),
				).then((response) => response.json<BadgeWord | null>())
			: null;
	return new Response(badgeImage(word), { headers: badgeHeaders });
}

/**
 * The names of listings, for the front of their pages. Cloudflare caches them here, so that a
 * crawler that opens many pages rarely needs the database. Only this Worker can call it.
 */
export class CommunityNames extends WorkerEntrypoint<Env> {
	override async fetch(request: Request): Promise<Response> {
		const handle = readHandle(new URL(request.url).pathname.slice(1));
		const today = Math.floor(Date.now() / 86_400_000);
		const named = handle === undefined ? null : await findNamed(this.env.DB, handle, today);
		return Response.json(named, { headers: { "Cache-Control": pageCache } });
	}
}

/**
 * The tags that the home page shows. Cloudflare caches them here, so that a crawler that opens the
 * home page again and again rarely needs the database. Only this Worker can call it.
 */
export class StartTags extends WorkerEntrypoint<Env> {
	override async fetch(): Promise<Response> {
		const tags = await findStartTags(this.env.DB, Math.floor(Date.now() / 86_400_000));
		return Response.json(tags, { headers: { "Cache-Control": pageCache } });
	}
}

/** The home page still opens when the database doesn't answer, with only its fixed shortcuts. */
async function readStarts(url: URL, ctx: ExecutionContext): Promise<Array<StartTag>> {
	try {
		const response = await ctx.exports.StartTags.fetch(new URL("/", url));
		if (!response.ok) {
			throw new Error(`The tags for the home page answered ${response.status}`);
		}
		return await response.json<Array<StartTag>>();
	} catch (error) {
		console.error("The home page shows no tags.", error);
		return [];
	}
}

/** The front of a page with community data, or nothing when there is no such page. */
function frontOf(url: URL, env: Env, ctx: ExecutionContext): Promise<Front | undefined> {
	return findFront(url, env.DB, async (handle) => {
		const address = new URL(`/${encodeURIComponent(handle)}`, url);
		return (await ctx.exports.CommunityNames.fetch(address)).json<Named | null>();
	});
}

/**
 * The pages with community data. Cloudflare caches them here, behind the visitor check, because a
 * cache in front of the check would answer without it. Only this Worker can call it.
 */
export class CommunityPages extends WorkerEntrypoint<Env> {
	override async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const board = readBoardView(url);
		if (board !== undefined) {
			return leaderboard(board, this.env);
		}
		const handle = communityHandle(url);
		return handle === undefined
			? communityList(url, this.env, this.ctx)
			: community(handle, url.origin, this.env);
	}
}

async function guardedPage(
	request: Request,
	url: URL,
	env: Env,
	ctx: ExecutionContext,
	withoutCheck = false,
): Promise<Response> {
	const board = readBoardView(url);
	const address =
		board === undefined ? canonicalAddress(url, communityHandle(url)) : boardAddress(board);
	if (address !== url.pathname + url.search) {
		return redirect(address);
	}
	const front = await frontOf(url, env, ctx);
	if (front === undefined) {
		return notFound();
	}
	if (communityHandle(url) !== undefined && front.address !== url.pathname) {
		if (front.isMerged === true) {
			return redirectMerged(front.address);
		}
		return redirect(front.address); // A link from before it had a name.
	}
	const refusal = withoutCheck ? undefined : await guard(request, url, front, env, ctx);
	if (refusal !== undefined) {
		return refusal;
	}
	// A new request, so that nothing about the visitor can end up in a cached page.
	const cached = await ctx.exports.CommunityPages.fetch(new Request(url, { redirect: "manual" }));
	const response = new Response(cached.body, cached);
	const { tags, page: number } = readFilters(url.searchParams);
	if (
		url.pathname === "/communities" &&
		tags.length > 0 &&
		number === 1 &&
		request.method === "GET" &&
		response.status === 200 &&
		!isAutomatic(request)
	) {
		// Here and not where the page is made, because most visitors get a cached one.
		ctx.waitUntil(countVisit(env.DB, tags, Math.floor(Date.now() / 86_400_000)));
	}
	// Other caches on the way, such as an office proxy, must not hand the page to someone else.
	// A page opened without the check answers a form, and the browser mustn't keep it either.
	response.headers.set("Cache-Control", withoutCheck ? "no-store" : "private, no-cache");
	return response;
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		if (isReview(url)) {
			return review(request, url, env, securityHeaders);
		}

		if (url.pathname === oldReportForm) {
			return redirect(`/report${url.search}`);
		}

		// All pages with community data are at or below /communities, which is what the check guards.
		// What they are about is open to everyone, and so is the site map, which lists them.
		// Only the word on a badge is outside it.
		const guarded =
			url.pathname === "/communities" ||
			communityHandle(url) !== undefined ||
			readBoardView(url) !== undefined;
		const open =
			url.pathname === "/sitemap.xml"
				? await siteMapOf(url, env)
				: await openPage(url, () => readStarts(url, ctx));
		const isForm = forms.has(url.pathname);
		const badgeAddress = readBadgeAddress(url);
		if (open === undefined && !isForm && !guarded && badgeAddress === undefined) {
			return request.method === "HEAD" ? new Response(null, notFound()) : notFound();
		}
		if (guarded && request.method === "POST") {
			const front = await frontOf(url, env, ctx);
			if (front === undefined) {
				return notFound();
			}
			const answer = await answerCheck(request, url, front, env, ctx);
			if (answer === "open") {
				return await guardedPage(request, url, env, ctx, true);
			}
			if (answer !== undefined) {
				return answer;
			}
		}
		if (!["GET", "HEAD", ...(isForm ? ["POST"] : [])].includes(request.method)) {
			return new Response("Method not allowed", {
				status: 405,
				headers: { ...securityHeaders, Allow: isForm ? "GET, HEAD, POST" : "GET, HEAD" },
			});
		}
		let response: Response;
		if (isForm) {
			response = await form(request, url, env);
		} else if (badgeAddress !== undefined) {
			response = await badge(badgeAddress, url, env, ctx);
		} else if (open === undefined) {
			response = await guardedPage(request, url, env, ctx);
		} else {
			response = page(open.body, open.headers);
		}
		return request.method === "HEAD" ? new Response(null, response) : response;
	},

	async scheduled({ scheduledTime }, env, ctx): Promise<void> {
		// The second call in an hour is only for the crawler, so that it can start sooner.
		const at = new Date(scheduledTime);
		if (at.getUTCMinutes() < 30) {
			// These two read every waiting find or link, for what became outdated when a rule changed. They
			// go first, so that a new listing gets its slug from the shorter name.
			if (at.getUTCHours() === tidyingHour) {
				await nameAfterGroups(env.DB);
				await rejectStaleLinks(env.DB);
			}
			await giveSlugs(env.DB);
			await updateBackingHourly(env.DB);
		}
		await ctx.exports.Crawler.getByName("crawler").wake();
	},
} satisfies ExportedHandler<Env>;
