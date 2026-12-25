import type { VisitorSettings } from "../settings.ts";
import { checkPage } from "./check-page.ts";
import type { TurnstileKeys } from "./keys.ts";
import { readKeys } from "./keys.ts";
import type { Pass } from "./passes.ts";
import { passCookie, readPass, scrambledAddress } from "./passes.ts";
import { currentVisitorSettings } from "./settings.ts";
import type { Verdict } from "./turnstile.ts";
import { verifyToken } from "./turnstile.ts";

const dayMs = 86_400_000;
const maxAnswerBytes = 10_000;

const turnstileHost = "https://challenges.cloudflare.com";

const checkHeaders = {
	"Content-Type": "text/html; charset=utf-8",
	"Content-Security-Policy": `default-src 'none'; style-src 'self'; script-src 'self' ${turnstileHost}; frame-src ${turnstileHost}; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Cache-Control": "no-store",
};

function showCheck({ siteKey }: TurnstileKeys, problem?: Exclude<Verdict, "passed">): Response {
	return new Response(checkPage(siteKey, problem), {
		status: problem === "unavailable" ? 503 : 403,
		headers: checkHeaders,
	});
}

/** Nothing when the visitor may see the page, or the check to show instead. */
export async function guard(
	request: Request,
	url: URL,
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
		return showCheck(keys);
	}
	// A list shows many communities at once.
	const cost = url.pathname === "/communities" ? settings.visitor_list_cost : 1;
	const allowed = await ctx.exports.Allowance.getByName(`pass:${pass.id}`).take(
		cost,
		pass.allowance,
		pass.endsAt,
	);
	return allowed ? undefined : showCheck(keys);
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

async function readToken(request: Request): Promise<string | undefined> {
	const size = Number(request.headers.get("Content-Length") ?? Infinity);
	if (size > maxAnswerBytes) {
		return undefined;
	}
	try {
		const token = (await request.formData()).get("cf-turnstile-response");
		return typeof token === "string" && token !== "" ? token : undefined;
	} catch {
		return undefined; // It isn't a form.
	}
}

/** Handles the form on the check page. Nothing when the request isn't that form. */
export async function answerCheck(
	request: Request,
	url: URL,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response | undefined> {
	const settings = await currentVisitorSettings(env.DB);
	const token = settings === undefined ? undefined : await readToken(request);
	if (settings === undefined || token === undefined) {
		return undefined;
	}
	const keys = readKeys(env);
	const address = request.headers.get("CF-Connecting-IP");
	const verdict = await verifyToken(token, keys.secretKey, address);
	if (verdict !== "passed") {
		return showCheck(keys, verdict);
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
