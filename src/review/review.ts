import { readTypedLegal } from "../legal.ts";
import { restore } from "../discovery/looks.ts";
import type { FindDecision } from "./decide.ts";
import { closeReport, edit, editableListing, list, takeDown, turnDown, undo } from "./decide.ts";
import {
	countRejections,
	crawlDay,
	crawlDays,
	crawlState,
	failingSites,
	searchWeeks,
} from "./crawl.ts";
import { crawlDayPage, crawlPage } from "./crawl-page.ts";
import { checkDetails, readDetails } from "./details.ts";
import { compareFilter, filteredFinds } from "./filter.ts";
import { filteredPage } from "./filter-page.ts";
import { decideHold, findHolds, undoHold } from "./holds.ts";
import { holdsPage } from "./holds-page.ts";
import {
	joinFind,
	joinsMade,
	likelyListings,
	mergeListing,
	mergeObstacle,
	oneListing,
	searchListings,
	undoJoin,
} from "./join.ts";
import type { Search } from "./join-page.ts";
import { joinPage, listingsPage, longestSearch } from "./join-page.ts";
import { canVisit, hasEvidence, obstacle } from "./obstacle.ts";
import type { EditedFrom, Notice, Origin } from "./pages.ts";
import {
	decisionsPage,
	editPage,
	findPage,
	findsPage,
	messagePage,
	notices,
	reportsPage,
	signInPage,
	tagAddress,
} from "./pages.ts";
import { findRecommended } from "./prepared.ts";
import type { Waiting } from "./queue.ts";
import {
	countWaiting,
	decisionsMade,
	findFind,
	oneFind,
	pageSize,
	theseFinds,
	waitingFinds,
	waitingReports,
} from "./queue.ts";
import { readReason } from "./reject-reasons.ts";
import type { ReviewEnv } from "./session.ts";
import { endedCookie, isRightKey, isSignedIn, readKey, sessionCookie } from "./session.ts";
import { countAgreement } from "./suggestion.ts";
import type { Outcome, TagName } from "./tags.ts";
import {
	addTag,
	deleteTag,
	editTag,
	findTagged,
	findTagNames,
	findTags,
	mergeTag,
	renameGroup,
	splitTag,
} from "./tags.ts";
import { tagPage, tagsPage } from "./tags-page.ts";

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
	return goTo(`${address}${address.includes("?") ? "&" : "?"}done=${notice}#main`);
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

/** The tag whose page a find was opened from, unless the tag is gone. */
function readOrigin(url: URL, tags: Array<TagName>): Origin | undefined {
	const tag = tags.find((known) => known.tag === url.searchParams.get("tag"));
	return tag && { ...tag, page: wholeNumber(url.searchParams.get("finds")) ?? 1 };
}

/** The page that the form for an approved listing was opened from. */
function readEditedFrom(url: URL): EditedFrom {
	return url.searchParams.get("from") === "reports" ? "/review/reports" : "/review/decisions";
}

/** Saves what was typed about a listing that was approved. */
async function editListing(
	url: URL,
	env: ReviewEnv,
	id: number,
	values: URLSearchParams,
): Promise<Response> {
	const back = readEditedFrom(url);
	const tags = await findTagNames(env.DB);
	const typed = readDetails(values);
	const { details, problems } = checkDetails(typed, tags);
	const asked = readTypedLegal(values);
	if (details !== undefined && Object.keys(asked?.problems ?? {}).length === 0) {
		return (await edit(env.DB, id, details, asked?.legal))
			? goToNotice(back, back === "/review/reports" ? "edited-report" : "edited")
			: tooLate(back);
	}
	const [find, listing, waiting] = await Promise.all([
		oneFind(env.DB, id),
		editableListing(env.DB, id),
		countWaiting(env.DB),
	]);
	return find === undefined || listing === undefined
		? tooLate(back)
		: answer(
				422,
				editPage(
					find,
					listing,
					tags,
					waiting,
					back,
					typed,
					problems,
					asked?.legal,
					asked?.problems,
				),
			);
}

async function decideFind(
	url: URL,
	env: ReviewEnv,
	id: number,
	values: URLSearchParams,
): Promise<Response> {
	if (values.get("decision") === "edited") {
		return editListing(url, env, id, values);
	}
	// A button with a reason rejects by itself, so there is no other decision beside it.
	const typedReason = values.get("reason");
	const reason = typedReason === null ? undefined : readReason(typedReason);
	if (typedReason !== null && (reason === undefined || values.has("decision"))) {
		return invalid();
	}
	const secondHand = values.get("decision") === "second-hand";
	const decision = secondHand
		? "approved"
		: (["approved", "parked", "rejected"] satisfies Array<FindDecision>).find(
				(known) => known === (reason === undefined ? values.get("decision") : "rejected"),
			);
	if (decision === undefined) {
		return invalid();
	}
	const [before, tags] = await Promise.all([oneFind(env.DB, id), findTagNames(env.DB)]);
	if (before === undefined) {
		return notFound();
	}
	const origin = readOrigin(url, tags);
	const back = origin === undefined ? "/review" : tagAddress(origin.tag, origin.page);
	if (decision === "rejected") {
		return (await turnDown(env.DB, id, reason)) ? goToNotice(back, decision) : tooLate(back);
	}

	const { obstacles } = before;
	const typed = readDetails(values);
	const { details, problems } = checkDetails(typed, tags);
	const asked = readTypedLegal(values);
	const isFine = details !== undefined && Object.keys(asked?.problems ?? {}).length === 0;
	const mayList =
		obstacle(obstacles) === undefined &&
		(decision === "parked" || hasEvidence(obstacles)) &&
		(!secondHand || obstacles.canBeSecondHand === 1);
	if (
		mayList &&
		isFine &&
		(await list(
			env.DB,
			[{ id, details, visit: canVisit(obstacles), legal: asked?.legal }],
			decision,
			secondHand,
		))
	) {
		return goToNotice(back, decision);
	}
	// Reads it again, because something else may have been decided a moment ago.
	const [find, waiting] = await Promise.all([oneFind(env.DB, id), countWaiting(env.DB)]);
	return find === undefined
		? notFound()
		: answer(
				mayList && !isFine ? 422 : 409,
				findPage(find, tags, waiting, origin, typed, problems, asked?.legal, asked?.problems),
			);
}

/** Which find a page is about, or nothing when it is another page. */
function readFindPath({ pathname }: URL): string | undefined {
	const path = /^\/review\/finds\/(.+)$/.exec(pathname)?.[1];
	try {
		return path && decodeURIComponent(path);
	} catch {
		return undefined;
	}
}

const tagPath = /^\/review\/tags\/([a-z0-9-]+)$/;

/** Does what a form on the page of a tag asks for. */
async function changeTag(env: ReviewEnv, tag: string, values: URLSearchParams): Promise<Response> {
	const address = `/review/tags/${tag}`;
	const tags = await findTagNames(env.DB);
	const exists = (word: string | null): boolean => tags.some((known) => known.tag === word);
	if (!exists(tag)) {
		return tooLate("/review/tags");
	}
	const finish = (outcome: Outcome, notice: Notice): Response =>
		"problem" in outcome
			? answer(422, messagePage("Nothing was changed", outcome.problem, address))
			: goToNotice(`/review/tags/${outcome.tag}`, notice);
	switch (values.get("action")) {
		case "save":
			return finish(
				await editTag(env.DB, tag, values.get("label"), values.get("group")),
				"tag-saved",
			);
		case "merge": {
			const into = values.get("into");
			if (into === null || into === tag || !exists(into)) {
				return finish({ problem: "Choose another tag to merge it into." }, "tag-merged");
			}
			await mergeTag(env.DB, tag, into);
			return finish({ tag: into }, "tag-merged");
		}
		case "split": {
			const listings = values.getAll("listing").flatMap((id) => wholeNumber(id) ?? []);
			const move = values.has("move");
			return finish(await splitTag(env.DB, tag, values.get("label"), listings, move), "tag-split");
		}
		case "delete":
			await deleteTag(env.DB, tag);
			return goToNotice("/review/tags", "tag-deleted");
		default:
			return invalid();
	}
}

/** What the address of a search asks for, and what that finds. */
async function readSearch(url: URL, env: ReviewEnv, without?: number): Promise<Search> {
	const words = (url.searchParams.get("q") ?? "")
		.replaceAll(/\s+/g, " ")
		.trim()
		.slice(0, longestSearch);
	return { words, found: words === "" ? [] : await searchListings(env.DB, words, without) };
}

/** Shows which listings a find, or another listing, can become part of. */
async function showJoin(url: URL, env: ReviewEnv, waiting: Waiting): Promise<Response> {
	const id = wholeNumber(url.searchParams.get("find"));
	if (id !== undefined) {
		const [find, likely, search] = await Promise.all([
			oneFind(env.DB, id),
			likelyListings(env.DB, { find: id }),
			readSearch(url, env),
		]);
		return find === undefined
			? notFound()
			: answer(200, joinPage({ find }, likely, search, waiting));
	}
	const from = wholeNumber(url.searchParams.get("listing"));
	if (from === undefined) {
		return notFound();
	}
	const [listing, problem, likely, search] = await Promise.all([
		oneListing(env.DB, from),
		mergeObstacle(env.DB, from),
		likelyListings(env.DB, { listing: from }),
		readSearch(url, env, from),
	]);
	return answer(
		problem === "gone" ? 404 : 200,
		joinPage({ id: from, listing, problem }, likely, search, waiting),
	);
}

/** Makes a find, or a listing, part of the listing that was chosen. */
async function join(env: ReviewEnv, values: URLSearchParams): Promise<Response> {
	const find = wholeNumber(values.get("find"));
	const listing = wholeNumber(values.get("listing"));
	const into = wholeNumber(values.get("into"));
	if (into === undefined || (find === undefined) === (listing === undefined) || into === listing) {
		return invalid();
	}
	// The way back after a refusal is the page that says what is in the way.
	if (find !== undefined) {
		return (await joinFind(env.DB, find, into))
			? goToNotice("/review", "joined")
			: tooLate(`/review/join?find=${find}`);
	}
	return listing !== undefined && (await mergeListing(env.DB, listing, into))
		? goToNotice("/review/listings", "merged")
		: tooLate(`/review/join?listing=${listing}`);
}

/** Takes in a form from someone who is signed in. */
async function change(url: URL, env: ReviewEnv, values: URLSearchParams): Promise<Response> {
	const handle = readFindPath(url);
	if (handle !== undefined) {
		const find = await findFind(env.DB, handle);
		return find === undefined ? notFound() : decideFind(url, env, find, values);
	}
	const tag = tagPath.exec(url.pathname)?.[1];
	if (tag !== undefined) {
		return changeTag(env, tag, values);
	}
	switch (url.pathname) {
		case "/review/tags": {
			if (values.get("action") === "rename-group") {
				return (await renameGroup(env.DB, values.get("group") ?? "", values.get("name")))
					? goToNotice(url.pathname, "group-renamed")
					: invalid();
			}
			if (values.get("action") !== "add") {
				return invalid();
			}
			const outcome = await addTag(env.DB, values.get("label"), values.get("group"));
			return "problem" in outcome
				? answer(422, messagePage("Nothing was changed", outcome.problem, url.pathname))
				: goToNotice(url.pathname, "tag-added");
		}
		case "/review/recommended": {
			const until = wholeNumber(values.get("until"));
			const finds = [...new Set(values.getAll("find").flatMap((id) => wholeNumber(id) ?? []))];
			if (until === undefined) {
				return invalid();
			}
			if (finds.length === 0) {
				return answer(422, messagePage("Nothing was changed", "Tick at least one find."));
			}
			const { items } = await findRecommended(env.DB, { finds, until });
			if (items.length === 0 || !(await list(env.DB, items, "approved"))) {
				return tooLate();
			}
			return goToNotice(
				"/review",
				items.length < finds.length ? "recommended-in-part" : "recommended",
			);
		}
		case "/review/reports": {
			const report = wholeNumber(values.get("report"));
			const decision = values.get("decision");
			if (report === undefined || (decision !== "take-down" && decision !== "close")) {
				return invalid();
			}
			const isDown = decision === "take-down";
			return (await (isDown ? takeDown : closeReport)(env.DB, report))
				? goToNotice(url.pathname, isDown ? "taken-down" : "closed")
				: tooLate(url.pathname);
		}
		case "/review/join":
			return join(env, values);
		case "/review/undo": {
			const joined = wholeNumber(values.get("join"));
			if (joined !== undefined) {
				return (await undoJoin(env.DB, joined))
					? goToNotice("/review/decisions", "undone")
					: tooLate("/review/decisions");
			}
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
		case "/review/boards": {
			const hold = wholeNumber(values.get("hold"));
			const decision = values.get("decision");
			if (hold === undefined) {
				return invalid();
			}
			if (decision === "undo") {
				return (await undoHold(env.DB, hold))
					? goToNotice(url.pathname, "change-undone")
					: tooLate(url.pathname);
			}
			if (decision !== "real" && decision !== "not-real") {
				return invalid();
			}
			return (await decideHold(env.DB, hold, decision))
				? goToNotice(url.pathname, decision === "real" ? "change-real" : "change-kept-off")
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
	// Together, because the page of the queue has the most to wait for.
	const [waiting, together] = await Promise.all([
		countWaiting(env.DB),
		url.pathname === "/review" ? findRecommended(env.DB) : undefined,
	]);
	const page = wholeNumber(url.searchParams.get("page")) ?? 1;
	const done = url.searchParams.get("done");
	const notice = Object.entries(notices).find(([word]) => word === done)?.[1];

	const handle = readFindPath(url);
	if (handle !== undefined) {
		const number = await findFind(env.DB, handle);
		const [find, tags, listing] = await Promise.all([
			number === undefined ? undefined : oneFind(env.DB, number),
			findTagNames(env.DB),
			number === undefined ? undefined : editableListing(env.DB, number),
		]);
		if (find === undefined) {
			return notFound();
		}
		return answer(
			200,
			listing === undefined
				? findPage(find, tags, waiting, readOrigin(url, tags))
				: editPage(find, listing, tags, waiting, readEditedFrom(url)),
		);
	}
	const word = tagPath.exec(url.pathname)?.[1];
	if (word !== undefined) {
		const findsPage = wholeNumber(url.searchParams.get("finds")) ?? 1;
		const [tags, tagged, finds] = await Promise.all([
			findTags(env.DB),
			findTagged(env.DB, word, page),
			waitingFinds(env.DB, findsPage, { tag: word }),
		]);
		const tag = tags.find((known) => known.tag === word);
		if (tag === undefined) {
			return notFound();
		}
		// The last one on a page may just have been decided, or lost the tag.
		const elsewhere = new URL(url);
		if (finds.length === 0 && findsPage > 1) {
			elsewhere.searchParams.delete("finds");
		}
		if (tagged.length === 0 && page > 1) {
			elsewhere.searchParams.delete("page");
		}
		if (elsewhere.search !== url.search) {
			return goTo(`${elsewhere.pathname}${elsewhere.search}#main`);
		}
		return answer(
			200,
			tagPage(tag, tags, { tagged, page }, { finds, page: findsPage }, waiting, notice),
		);
	}
	const dayText = /^\/review\/crawler\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname)?.[1];
	if (dayText !== undefined) {
		const day = Date.parse(dayText) / 86_400_000;
		const found = Number.isInteger(day) ? await crawlDay(env.DB, day, page) : undefined;
		return found === undefined || (found.finds.length === 0 && page > 1)
			? notFound()
			: answer(200, crawlDayPage(day, found, waiting, page));
	}
	/** The last find on a page may just have been decided, so an empty page leads to the first. */
	const listPage = <Item>(items: Array<Item>, body: () => string): Response =>
		items.length === 0 && page > 1 ? goTo(url.pathname) : answer(200, body());
	switch (url.pathname) {
		case "/review": {
			const { items, until } = together ?? { items: [], until: 0 };
			const ids = items.map(({ id }) => id);
			const [recommended, finds, tags] = await Promise.all([
				theseFinds(env.DB, ids),
				waitingFinds(env.DB, page, { without: ids }),
				findTagNames(env.DB),
			]);
			return listPage(finds, () =>
				findsPage({ finds: recommended, until }, finds, tags, waiting, page, notice),
			);
		}
		case "/review/reports": {
			const reports = await waitingReports(env.DB, page);
			return listPage(reports, () => reportsPage(reports, waiting, page, notice));
		}
		case "/review/filtered": {
			const [finds, comparison] = await Promise.all([
				filteredFinds(env.DB, page),
				compareFilter(env.DB),
			]);
			return listPage(finds, () => filteredPage(finds, comparison, waiting, page, notice));
		}
		case "/review/join":
			return showJoin(url, env, waiting);
		case "/review/listings":
			return answer(200, listingsPage(await readSearch(url, env), waiting, notice));
		case "/review/tags":
			return answer(200, tagsPage(await findTags(env.DB), waiting, notice));
		case "/review/crawler": {
			const searchesPage = wholeNumber(url.searchParams.get("searches")) ?? 1;
			const failingPage = wholeNumber(url.searchParams.get("failing")) ?? 1;
			const rejectedPage = wholeNumber(url.searchParams.get("rejected")) ?? 1;
			const [state, days, searches, failing, bySource, bySearch] = await Promise.all([
				crawlState(env.DB),
				crawlDays(env.DB, page),
				searchWeeks(env.DB, searchesPage),
				failingSites(env.DB, failingPage),
				countRejections(env.DB, "source"),
				countRejections(env.DB, "search", rejectedPage),
			]);
			if (
				(searches.length === 0 && searchesPage > 1) ||
				(failing.length === 0 && failingPage > 1) ||
				(bySearch.length === 0 && rejectedPage > 1)
			) {
				return goTo(url.pathname);
			}
			return listPage(days, () =>
				crawlPage(
					state,
					{ days, page },
					{ searches, page: searchesPage },
					{ failing, page: failingPage },
					{ bySource, bySearch, page: rejectedPage },
					waiting,
				),
			);
		}
		case "/review/boards": {
			if (waiting.held === null) {
				return notFound();
			}
			const [held, decided] = await Promise.all([
				findHolds(env.DB, false, pageSize, page),
				findHolds(env.DB, true, pageSize),
			]);
			return listPage(held, () => holdsPage(held, decided, waiting, page, notice));
		}
		case "/review/decisions": {
			const joinsPage = wholeNumber(url.searchParams.get("joins")) ?? 1;
			const [made, joins, agreement] = await Promise.all([
				decisionsMade(env.DB, page),
				joinsMade(env.DB, joinsPage),
				countAgreement(env.DB),
			]);
			if (joins.length === 0 && joinsPage > 1) {
				return goTo(url.pathname);
			}
			return listPage(made, () =>
				decisionsPage({ made, page }, { joins, page: joinsPage }, agreement, waiting, notice),
			);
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
	// Everything after this line is only for the reviewer. Nothing before it reads the database, and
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
