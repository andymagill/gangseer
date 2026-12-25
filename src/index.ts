import { WorkerEntrypoint } from "cloudflare:workers";
import { findCommunity } from "./communities/community.ts";
import { communityPage } from "./communities/community-page.ts";
import { canonicalAddress, listAddress, readFilters } from "./communities/filters.ts";
import { communityListPage, secondHandListPage } from "./communities/page.ts";
import type { FilterOptions as Options } from "./communities/filter-options.ts";
import { findFilterOptions } from "./communities/filter-options.ts";
import { findCommunities, pageSize } from "./communities/query.ts";
import { findSecondHandGroup, findSecondHandGroups, wallSize } from "./communities/second-hand.ts";
import { secondHandPage } from "./communities/second-hand-page.ts";
import { crawlerPage } from "./crawler/page.ts";
import { homePage } from "./home.ts";
import { answerCheck, guard } from "./visitors/guard.ts";
import { currentVisitorSettings } from "./visitors/settings.ts";

export { Crawler } from "./crawler/crawler.ts";
export { Allowance } from "./visitors/allowance.ts";

const securityHeaders = {
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Content-Type-Options": "nosniff",
};

// Cloudflare keeps a page for ten minutes. Browsers always ask again, because a page they had
// saved could refer to files that a newer version of the site has replaced.
const pageCache = "public, max-age=0, s-maxage=600";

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
	return new Response("Page not found", { status: 404, headers: securityHeaders });
}

function redirect(address: string): Response {
	return new Response(null, { status: 302, headers: { ...securityHeaders, Location: address } });
}

async function communityList(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
	const filters = readFilters(url.searchParams);
	const lastPage = (await currentVisitorSettings(env.DB))?.visitor_pages_per_list ?? Infinity;
	if (filters.page > lastPage) {
		return redirect(listAddress({ ...filters, page: 1 }));
	}
	const today = Math.floor(Date.now() / 86_400_000);
	const onlySecondHand = filters.evidence !== undefined;
	const [list, heard, options] = await Promise.all([
		onlySecondHand ? undefined : findCommunities(env.DB, filters, today),
		onlySecondHand
			? findSecondHandGroups(env.DB, filters, today, pageSize, (filters.page - 1) * pageSize)
			: findSecondHandGroups(env.DB, filters, today, wallSize),
		ctx.exports.FilterOptions.fetch(new URL("/", url)).then((response) => response.json<Options>()),
	]);
	if ((list ?? heard).total === 0 && filters.page > 1) {
		return redirect(listAddress({ ...filters, page: 1 }));
	}
	const body =
		list === undefined
			? secondHandListPage(filters, heard, options, today, lastPage)
			: communityListPage(filters, list, heard, options, today, lastPage);
	return page(body, { "X-Robots-Tag": "noindex" });
}

async function community(id: number, env: Env): Promise<Response> {
	const now = Math.floor(Date.now() / 1000);
	const today = Math.floor(now / 86_400);
	const measured = await findCommunity(env.DB, id, today);
	if (measured !== null) {
		return page(communityPage(measured, now), { "X-Robots-Tag": "noindex" });
	}
	const secondHand = await findSecondHandGroup(env.DB, id, today);
	return secondHand === null
		? notFound()
		: page(secondHandPage(secondHand, today), { "X-Robots-Tag": "noindex" });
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

function communityId(url: URL): number | undefined {
	const id = /^\/communities\/([1-9]\d{0,14})$/.exec(url.pathname)?.[1];
	return id === undefined ? undefined : Number(id);
}

/**
 * The pages with community data. Cloudflare caches them here, behind the visitor check, because a
 * cache in front of the check would answer without it. Only this Worker can call it.
 */
export class CommunityPages extends WorkerEntrypoint<Env> {
	override async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const id = communityId(url);
		return id === undefined ? communityList(url, this.env, this.ctx) : community(id, this.env);
	}
}

async function guardedPage(
	request: Request,
	url: URL,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response> {
	const address = canonicalAddress(url, communityId(url));
	if (address !== url.pathname + url.search) {
		return redirect(address);
	}
	const refusal = await guard(request, url, env, ctx);
	if (refusal !== undefined) {
		return refusal;
	}
	// A new request, so that nothing about the visitor can end up in a cached page.
	const cached = await ctx.exports.CommunityPages.fetch(new Request(url, { redirect: "manual" }));
	const response = new Response(cached.body, cached);
	// Other caches on the way, such as an office proxy, must not hand the page to someone else.
	response.headers.set("Cache-Control", "private, no-cache");
	return response;
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);

		// All pages with community data are at or below /communities, which is what the check guards.
		const guarded = url.pathname === "/communities" || communityId(url) !== undefined;
		if (!["/", "/crawler"].includes(url.pathname) && !guarded) {
			return notFound();
		}
		if (guarded && request.method === "POST") {
			const answer = await answerCheck(request, url, env, ctx);
			if (answer !== undefined) {
				return answer;
			}
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method not allowed", {
				status: 405,
				headers: { ...securityHeaders, Allow: "GET, HEAD" },
			});
		}
		const response = guarded
			? await guardedPage(request, url, env, ctx)
			: page(url.pathname === "/" ? homePage() : crawlerPage());
		return request.method === "HEAD" ? new Response(null, response) : response;
	},

	async scheduled(_controller, _env, ctx): Promise<void> {
		await ctx.exports.Crawler.getByName("crawler").wake();
	},
} satisfies ExportedHandler<Env>;
