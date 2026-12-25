import { WorkerEntrypoint } from "cloudflare:workers";
import { findCommunity } from "./communities/community.ts";
import { communityPage } from "./communities/community-page.ts";
import { communityAddress, listAddress, readFilters } from "./communities/filters.ts";
import { communityListPage, secondHandListPage } from "./communities/page.ts";
import type { FilterOptions as Options } from "./communities/filter-options.ts";
import { findFilterOptions } from "./communities/filter-options.ts";
import { findCommunities, pageSize } from "./communities/query.ts";
import { findSecondHandGroup, findSecondHandGroups, wallSize } from "./communities/second-hand.ts";
import { secondHandPage } from "./communities/second-hand-page.ts";
import { readRemoval, remove, removePage } from "./forms/remove.ts";
import { submit, submitPage } from "./forms/submit.ts";
import { notFoundPage } from "./open/not-found.ts";
import { canonical, openPage } from "./open/pages.ts";
import { isReview, review } from "./review/review.ts";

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

const forms = new Set(["/submit", "/remove"]);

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

async function communityList(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
	const filters = readFilters(url.searchParams);
	const address = listAddress(filters);
	if (address !== url.pathname + url.search) {
		return redirect(address);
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
			? secondHandListPage(filters, heard, options, today)
			: communityListPage(filters, list, heard, options, today);
	return page(body, { "X-Robots-Tag": "noindex" });
}

async function community(id: number, url: URL, env: Env): Promise<Response> {
	const address = communityAddress(id);
	if (address !== url.pathname + url.search) {
		return redirect(address);
	}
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

/** Shows a form, or takes in what was sent. */
async function form(request: Request, url: URL, env: Env): Promise<Response> {
	const removal = url.pathname === "/remove";
	if (request.method !== "POST") {
		return removal
			? page(
					removePage(readRemoval(url.searchParams)),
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
	const answer = await (removal ? remove : submit)(env.DB, values);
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

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		if (isReview(url)) {
			return review(request, url, env, securityHeaders);
		}

		const id = /^\/communities\/([1-9]\d{0,14})$/.exec(url.pathname)?.[1];
		const open = openPage(url);
		const isForm = forms.has(url.pathname);
		if (open === undefined && !isForm && url.pathname !== "/communities" && id === undefined) {
			return request.method === "HEAD" ? new Response(null, notFound()) : notFound();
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
		} else if (id !== undefined) {
			response = await community(Number(id), url, env);
		} else if (open === undefined) {
			response = await communityList(url, env, ctx);
		} else {
			response = page(open.body, open.headers);
		}
		return request.method === "HEAD" ? new Response(null, response) : response;
	},

	async scheduled(_controller, _env, ctx): Promise<void> {
		await ctx.exports.Crawler.getByName("crawler").wake();
	},
} satisfies ExportedHandler<Env>;
