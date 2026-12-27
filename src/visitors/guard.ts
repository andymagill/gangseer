import { readBoardView } from "../boards/boards.ts";
import type { Front } from "../fronts.ts";
import type { VisitorSettings } from "../settings.ts";
import type { Problem } from "./check-page.ts";
import { checkPage, withoutCheck } from "./check-page.ts";
import type { TurnstileKeys } from "./keys.ts";
import { readKeys } from "./keys.ts";
import type { Pass } from "./passes.ts";
import { passCookie, readPass, scrambledAddress } from "./passes.ts";
import { currentVisitorSettings } from "./settings.ts";
import { verifyToken } from "./turnstile.ts";

const dayMs = 86_400_000;
const maxAnswerBytes = 10_000;

const turnstileHost = "https://challenges.cloudflare.com";

const checkHeaders = {
	"Content-Type": "text/html; charset=utf-8",
	"Content-Security-Policy": `default-src 'none'; style-src 'self'; script-src 'self' ${turnstileHost}; frame-src ${turnstileHost}; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Content-Type-Options": "nosniff",
	"Cache-Control": "no-store",
};

const statuses: Record<Problem, number> = { failed: 403, unavailable: 503, "used-up": 429 };

/**
 * The check with the front of the page that was asked for. That is a page of its own, open to
 * search engines, so it isn't an error. Only one that answers a form is.
 */
function showCheck(
	url: URL,
	front: Front,
	{ siteKey }: TurnstileKeys,
	problem?: Problem,
): Response {
	return new Response(checkPage(siteKey, front, problem), {
		status: problem === undefined ? 200 : statuses[problem],
		headers: {
			...checkHeaders,
			...(problem === undefined
				? { Link: `<${url.origin}${front.address}>; rel="canonical"` }
				: { "X-Robots-Tag": "noindex" }),
		},
	});
}

/** A list shows many communities at once, and so does a leaderboard. */
function costOf(url: URL, settings: VisitorSettings): number {
	const isList = url.pathname === "/communities" || readBoardView(url) !== undefined;
	return isList ? settings.visitor_list_cost : 1;
}

/** Nothing when the visitor may see the page, or the check to show instead. */
export async function guard(
	request: Request,
	url: URL,
	front: Front,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response | undefined> {
	const settings = await currentVisitorSettings(env.DB);
	if (settings === undefined) {
		return undefined;
	}
	const keys = readKeys(env);
	const pass = await readPass(request, keys.secretKey);
	if (pass === undefined) {
		return showCheck(url, front, keys);
	}
	const allowed = await ctx.exports.Allowance.getByName(`pass:${pass.id}`).take(
		costOf(url, settings),
		pass.allowance,
		pass.endsAt,
	);
	return allowed ? undefined : showCheck(url, front, keys);
}

/**
 * Each address has a daily allowance, which is handed out in passes. Once it is used up, passes
 * are smaller, so checks come more often. Nobody is locked out, because a school or a phone
 * network can share one address.
 */
async function newPass(
	address: string,
	settings: VisitorSettings,
	{ secretKey }: TurnstileKeys,
	ctx: ExecutionContext,
): Promise<Pass> {
	const now = Date.now();
	const day = Math.floor(now / dayMs);
	const name = await scrambledAddress(address, day, secretKey);
	const full = await ctx.exports.Allowance.getByName(`address:${name}`).take(
		settings.visitor_pass_allowance,
		settings.visitor_daily_allowance,
		(day + 1) * dayMs,
	);
	return {
		id: crypto.randomUUID(),
		allowance: full ? settings.visitor_pass_allowance : settings.visitor_extra_allowance,
		endsAt: now + settings.visitor_pass_hours * 3_600_000,
	};
}

/** What the check page sent: Turnstile's token, or a request to go without the check. */
async function readAnswer(
	request: Request,
): Promise<{ token: string } | typeof withoutCheck | undefined> {
	const size = Number(request.headers.get("Content-Length") ?? Infinity);
	if (size > maxAnswerBytes) {
		return undefined;
	}
	try {
		const form = await request.formData();
		const token = form.get("cf-turnstile-response");
		if (typeof token === "string" && token !== "") {
			return { token };
		}
		return form.get(withoutCheck.name) === withoutCheck.value ? withoutCheck : undefined;
	} catch {
		return undefined; // It isn't a form.
	}
}

/**
 * For people who can't pass the check, for example without JavaScript. Each address has a small
 * daily allowance for pages without it, counted like the one for passes. A bot can use it as well,
 * so it must stay small.
 */
async function openWithoutCheck(
	address: string,
	url: URL,
	front: Front,
	settings: VisitorSettings,
	keys: TurnstileKeys,
	ctx: ExecutionContext,
): Promise<"open" | Response> {
	const day = Math.floor(Date.now() / dayMs);
	const name = await scrambledAddress(address, day, keys.secretKey);
	const allowed = await ctx.exports.Allowance.getByName(`free:${name}`).take(
		costOf(url, settings),
		settings.visitor_free_allowance,
		(day + 1) * dayMs,
	);
	return allowed ? "open" : showCheck(url, front, keys, "used-up");
}

/**
 * Handles the forms on the check page: a response to send, "open" to show the page this once, or
 * nothing when the request isn't one of those forms.
 */
export async function answerCheck(
	request: Request,
	url: URL,
	front: Front,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response | "open" | undefined> {
	const settings = await currentVisitorSettings(env.DB);
	const sent = settings === undefined ? undefined : await readAnswer(request);
	if (settings === undefined || sent === undefined) {
		return undefined;
	}
	const keys = readKeys(env);
	const address = request.headers.get("CF-Connecting-IP");
	if (!("token" in sent)) {
		return await openWithoutCheck(address ?? "unknown", url, front, settings, keys, ctx);
	}
	const verdict = await verifyToken(sent.token, keys.secretKey, address);
	if (verdict !== "passed") {
		return showCheck(url, front, keys, verdict);
	}
	const pass = await newPass(address ?? "unknown", settings, keys, ctx);
	return new Response(null, {
		status: 303,
		headers: {
			Location: url.pathname + url.search,
			"Set-Cookie": await passCookie(pass, keys.secretKey),
			"Cache-Control": "no-store",
		},
	});
}
