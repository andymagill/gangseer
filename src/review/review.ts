import { restore } from "../discovery/looks.ts";
import type { FindDecision } from "./decide.ts";
import { decideRemoval, list, turnDown, undo } from "./decide.ts";
import { checkDetails, readDetails } from "./details.ts";
import { compareFilter, filteredFinds } from "./filter.ts";
import { filteredPage } from "./filter-page.ts";
import { canVisit, hasEvidence, obstacle } from "./obstacle.ts";
import type { Notice } from "./pages.ts";
import {
	decisionsPage,
	findPage,
	findsPage,
	messagePage,
	notices,
	removalsPage,
	signInPage,
} from "./pages.ts";
import { findRecommended } from "./prepared.ts";
import { countWaiting, decisionsMade, oneFind, waitingFinds, waitingRemovals } from "./queue.ts";
import type { ReviewEnv } from "./session.ts";
import { endedCookie, isRightKey, isSignedIn, readKey, sessionCookie } from "./session.ts";
import { countAgreement } from "./suggestion.ts";

/** In bytes. The longest summary fits, in any alphabet. */
const longestForm = 10_000;

export function isReview(url: URL): boolean {
	return url.pathname === "/review" || url.pathname.startsWith("/review/");
}

function answer(status: number, body: string): Response {
	return new Response(body, {
		status,
		headers: { "Content-Type": "text/html; charset=utf-8" },
	});
}

/** Goes to a page after a form, so that reloading it doesn't send the form again. */
function goTo(address: string, headers?: Record<string, string>): Response {
	return new Response(null, { status: 303, headers: { ...headers, Location: address } });
}

function goToNotice(address: string, notice: Notice): Response {
	return goTo(`${address}?done=${notice}#main`);
}

/** What a form sent, or nothing when it is too long. It stops reading there. */
async function readForm(request: Request): Promise<URLSearchParams | undefined> {
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	const body: AsyncIterable<Uint8Array> | null = request.body;
	for await (const chunk of body ?? []) {
		size += chunk.byteLength;
		if (size > longestForm) {
			return undefined;
		}
		text += decoder.decode(chunk, { stream: true });
	}
	return new URLSearchParams(text + decoder.decode());
}

function notFound(): Response {
	return answer(404, messagePage("Page not found", "There is nothing at this address."));
}

function invalid(): Response {
	return answer(
		400,
		messagePage("Nothing was changed", "The form was incomplete. Please try again from the queue."),
	);
}

function tooLate(back?: string): Response {
	return answer(
		409,
		messagePage(
			"Nothing was changed",
			"This was already decided or undone, maybe by a double click or in another tab.",
			back,
		),
	);
}

/** Numbers in addresses and forms. Undefined for anything that can't be one of ours. */
function wholeNumber(text: string | null): number | undefined {
	return /^[1-9]\d{0,14}$/.test(text ?? "") ? Number(text) : undefined;
}

async function decideFind(env: ReviewEnv, id: number, values: URLSearchParams): Promise<Response> {
	const secondHand = values.get("decision") === "second-hand";
	const decision = secondHand
		? "approved"
		: (["approved", "parked", "rejected", "adult"] satisfies Array<FindDecision>).find(
				(known) => known === values.get("decision"),
			);
	if (decision === undefined) {
		return invalid();
	}
	const before = await oneFind(env.DB, id);
	if (before === undefined) {
		return notFound();
	}
	if (decision === "rejected" || decision === "adult") {
		return (await turnDown(env.DB, id, decision)) ? goToNotice("/review", decision) : tooLate();
	}

	const { obstacles } = before;
	const typed = readDetails(values);
	const { details, problems } = checkDetails(typed);
	const mayList =
		obstacle(obstacles) === undefined &&
		(decision === "parked" || hasEvidence(obstacles)) &&
		(!secondHand || obstacles.canBeSecondHand === 1);
	if (
		mayList &&
		details !== undefined &&
		(await list(env.DB, [{ id, details, visit: canVisit(obstacles) }], decision, secondHand))
	) {
		return goToNotice("/review", decision);
	}
	// Reads it again, because something else may have been decided a moment ago.
	const [find, waiting] = await Promise.all([oneFind(env.DB, id), countWaiting(env.DB)]);
	return find === undefined
		? notFound()
		: answer(
				mayList && details === undefined ? 422 : 409,
				findPage(find, waiting, typed, problems),
			);
}

/** Takes in a form from someone who is signed in. */
async function change(url: URL, env: ReviewEnv, values: URLSearchParams): Promise<Response> {
	const id = /^\/review\/finds\/(\d+)$/.exec(url.pathname)?.[1];
	if (id !== undefined) {
		const find = wholeNumber(id);
		return find === undefined ? notFound() : decideFind(env, find, values);
	}
	switch (url.pathname) {
		case "/review/recommended": {
			const until = wholeNumber(values.get("until"));
			if (until === undefined) {
				return invalid();
			}
			const { items } = await findRecommended(env.DB, until);
			return items.length > 0 && (await list(env.DB, items, "approved"))
				? goToNotice("/review", "recommended")
				: tooLate();
		}
		case "/review/removals": {
			const key = values.get("key") ?? "";
			const requestedAt = wholeNumber(values.get("requested"));
			const decision = values.get("decision");
			if (
				key === "" ||
				requestedAt === undefined ||
				(decision !== "approved" && decision !== "rejected")
			) {
				return invalid();
			}
			return (await decideRemoval(env.DB, key, requestedAt, decision))
				? goToNotice(url.pathname, decision === "approved" ? "accepted" : "refused")
				: tooLate(url.pathname);
		}
		case "/review/undo": {
			const made = wholeNumber(values.get("decision"));
			if (made === undefined) {
				return invalid();
			}
			return (await undo(env.DB, made))
				? goToNotice("/review/decisions", "undone")
				: tooLate("/review/decisions");
		}
		case "/review/filtered": {
			const find = wholeNumber(values.get("restore"));
			if (find === undefined) {
				return invalid();
			}
			return (await restore(env.DB, find))
				? goToNotice(url.pathname, "restored")
				: tooLate(url.pathname);
		}
		case "/review/sign-out":
			return goTo("/review", { "Set-Cookie": endedCookie });
		default:
			return notFound();
	}
}

/** Shows a page to someone who is signed in. */
async function show(url: URL, env: ReviewEnv): Promise<Response> {
	const waiting = await countWaiting(env.DB);
	const page = wholeNumber(url.searchParams.get("page")) ?? 1;
	const done = url.searchParams.get("done");
	const notice = Object.entries(notices).find(([word]) => word === done)?.[1];

	const id = /^\/review\/finds\/(\d+)$/.exec(url.pathname)?.[1];
	if (id !== undefined) {
		const number = wholeNumber(id);
		const find = number === undefined ? undefined : await oneFind(env.DB, number);
		return find === undefined ? notFound() : answer(200, findPage(find, waiting));
	}
	/** The last find on a page may just have been decided, so an empty page leads to the first. */
	const listPage = <Item>(items: Array<Item>, body: () => string): Response =>
		items.length === 0 && page > 1 ? goTo(url.pathname) : answer(200, body());
	switch (url.pathname) {
		case "/review": {
			const [finds, recommended] = await Promise.all([
				waitingFinds(env.DB, page),
				findRecommended(env.DB),
			]);
			return listPage(finds, () => findsPage(finds, recommended, waiting, page, notice));
		}
		case "/review/removals": {
			const removals = await waitingRemovals(env.DB, page);
			return listPage(removals, () => removalsPage(removals, waiting, page, notice));
		}
		case "/review/filtered": {
			const [finds, comparison] = await Promise.all([
				filteredFinds(env.DB, page),
				compareFilter(env.DB),
			]);
			return listPage(finds, () => filteredPage(finds, comparison, waiting, page, notice));
		}
		case "/review/decisions": {
			const [made, agreement] = await Promise.all([
				decisionsMade(env.DB, page),
				countAgreement(env.DB),
			]);
			return listPage(made, () => decisionsPage(made, agreement, waiting, page, notice));
		}
		default:
			return notFound();
	}
}

async function respond(request: Request, url: URL, env: ReviewEnv): Promise<Response> {
	const key = readKey(env);
	if (key === undefined) {
		return answer(
			503,
			messagePage(
				"The review queue is closed",
				`Its key is ${env.REVIEW_KEY?.trim() ? "too short" : "missing"}. docs/setup.md explains how to add one.`,
			),
		);
	}
	const isPost = request.method === "POST";
	if (!isPost && request.method !== "GET" && request.method !== "HEAD") {
		return new Response("Method not allowed", {
			status: 405,
			headers: { Allow: "GET, HEAD, POST" },
		});
	}
	// Browsers always say which site a form was sent from.
	if (isPost && request.headers.get("Origin") !== url.origin) {
		return new Response("Please send this from the form on our own site", { status: 403 });
	}
	const values = isPost ? await readForm(request) : undefined;
	if (isPost && values === undefined) {
		return new Response("That is too much text", { status: 413 });
	}
	const now = Math.floor(Date.now() / 1000);

	if (values !== undefined && url.pathname === "/review/sign-in") {
		return (await isRightKey(values.get("key") ?? "", key))
			? goTo("/review", { "Set-Cookie": await sessionCookie(key, now) })
			: answer(403, signInPage("That is not the right key."));
	}
	// Everything after this line is only for the owner. Nothing before it reads the database, and
	// the answer is the same whether the address exists or not.
	if (!(await isSignedIn(request, key, now))) {
		return isPost
			? answer(403, signInPage("You are signed out, so nothing was changed."))
			: answer(url.pathname === "/review" ? 200 : 403, signInPage());
	}
	return values === undefined ? show(url, env) : change(url, env, values);
}

/**
 * Answers everything at or below /review. All of it stays out of caches and search engines,
 * because these headers are set here, on every answer.
 */
export async function review(
	request: Request,
	url: URL,
	env: ReviewEnv,
	securityHeaders: Record<string, string>,
): Promise<Response> {
	const response = await respond(request, url, env);
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(securityHeaders)) {
		headers.set(name, value);
	}
	headers.set("Cache-Control", "no-store");
	headers.set("X-Robots-Tag", "noindex");
	return new Response(request.method === "HEAD" ? null : response.body, {
		status: response.status,
		headers,
	});
}
