import { WorkerEntrypoint } from "cloudflare:workers";
import { listAddress, readFilters } from "./communities/filters.ts";
import { communityListPage } from "./communities/page.ts";
import type { FilterOptions as Options } from "./communities/query.ts";
import { findCommunities, findFilterOptions } from "./communities/query.ts";
import { crawlerPage } from "./crawler/page.ts";
import { homePage } from "./home.ts";

export { Crawler } from "./crawler/crawler.ts";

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

function redirect(address: string): Response {
	return new Response(null, { status: 302, headers: { ...securityHeaders, Location: address } });
}

async function communityList(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
	const filters = readFilters(url.searchParams);
	const address = listAddress(filters);
	if (address !== url.pathname + url.search) {
		return redirect(address);
	}
	const today = Math.floor(Date.now() / 86_400_000);
	const [list, options] = await Promise.all([
		findCommunities(env.DB, filters, today),
		ctx.exports.FilterOptions.fetch(new URL("/", url)).then((response) => response.json<Options>()),
	]);
	if (list.total === 0 && filters.page > 1) {
		return redirect(listAddress({ ...filters, page: 1 }));
	}
	return page(communityListPage(filters, list, options, today), { "X-Robots-Tag": "noindex" });
}

/**
 * The choices for the list's filters. Finding them reads every listing, so they have an
 * entrypoint of their own, which Cloudflare caches for longer than the pages.
 * Only this Worker can call it.
 */
export class FilterOptions extends WorkerEntrypoint<Env> {
	override async fetch(): Promise<Response> {
		return Response.json(await findFilterOptions(this.env.DB), {
			headers: { "Cache-Control": "public, max-age=3600" },
		});
	}
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);

		if (!["/", "/communities", "/crawler"].includes(url.pathname)) {
			return new Response("Page not found", { status: 404, headers: securityHeaders });
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method not allowed", {
				status: 405,
				headers: { ...securityHeaders, Allow: "GET, HEAD" },
			});
		}
		const response =
			url.pathname === "/communities"
				? await communityList(url, env, ctx)
				: page(url.pathname === "/" ? homePage() : crawlerPage());
		return request.method === "HEAD" ? new Response(null, response) : response;
	},

	async scheduled(_controller, _env, ctx): Promise<void> {
		await ctx.exports.Crawler.getByName("crawler").wake();
	},
} satisfies ExportedHandler<Env>;
