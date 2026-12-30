import type { Basis } from "../sorting/play.ts";
import { playStyles } from "../sorting/play.ts";
import type { Legal, LegalProblems } from "../legal.ts";
import { longestNotice, longestTerms } from "../legal.ts";
import { communityAddress } from "../communities/filters.ts";
import {
	dayRange,
	languageNames,
	nameOf,
	needsMoreFonts,
	plural,
	regionNames,
	webHost,
} from "../communities/format.ts";
import { problems } from "../forms/report.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import { layout } from "../layout.ts";
import type { FindDecision } from "./decide.ts";
import type { Problems, TypedDetails } from "./details.ts";
import { longestName, longestSummary } from "./details.ts";
import type { Join } from "./join.ts";
import { backingPanel, mentionPanel } from "./mentioned.ts";
import { madeByFilter } from "./filter.ts";
import { canVisit, findStatuses, hasEvidence, obstacle } from "./obstacle.ts";
import type { Duplicate, Find, Made, Waiting, WaitingReport } from "./queue.ts";
import { pageSize } from "./queue.ts";
import { givenReasons, reasonText } from "./reject-reasons.ts";
import type { Agreement } from "./suggestion.ts";
import { agreementPanel, scopeNames, suggestion } from "./suggestion.ts";
import type { TagName } from "./tags.ts";
import { byGroup, labelOf } from "./tags.ts";

/** What the page says after a decision. The address only holds the word, never the text. */
export const notices = {
	approved: "Approved. The listing is on the site.",
	recommended: "Approved. The listings are on the site.",
	"recommended-in-part":
		"Approved, except for some that changed or were decided after you opened the page.",
	edited: "Saved. The listing says this now.",
	"edited-report": "Saved. The listing says this now. If that settles the report, close it.",
	parked: "Parked. It is saved as a single-game community and not shown.",
	rejected: "Rejected.",
	undone: "Undone. A find waits for a decision again, and a listing is as it was.",
	"taken-down": "Taken down. The listing is off the site and won't be added again.",
	restored: "Back in the queue. The filter won't take it out again.",
	closed: "Report closed. The listing stays as it is.",
	joined: "Joined. Its address is now part of that listing.",
	merged: "Merged. The page of the first listing now leads to the other.",
	"tag-added": "Tag added.",
	"tag-saved": "Tag saved.",
	"tag-merged": "Merged. This tag now covers both.",
	"tag-split": "Done. The listings that you ticked have this tag now.",
	"tag-deleted": "Tag deleted.",
	"group-renamed": "Group renamed.",
	"change-real": "Done. The community can be ranked on those boards.",
	"change-kept-off":
		"Done. The community stays off those boards while its numbers include the change.",
	"change-undone": "Undone. The change waits for a decision again, and keeps the community off.",
} as const;

export type Notice = keyof typeof notices;

export function signInPage(problem?: string): string {
	return layout({
		title: `${problem === undefined ? "" : "Not sent: "}Sign in - Gangseer`,
		content: html`<section class="panel intro">
			<h1>Sign in</h1>
			<p>This page is for the reviewer of the site.</p>
			<form class="form" method="post" action="/review/sign-in#main">
				<div class="field">
					<label for="key">Key</label>
					${problem !== undefined && html`<p class="problem" id="key-problem"><strong>Not sent.</strong> ${problem}</p>`}
					<input
						id="key"
						name="key"
						type="password"
						required
						autocomplete="current-password"
						${problem !== undefined && html` aria-invalid="true" aria-describedby="key-problem"`}
					/>
				</div>
				<button class="button main-button" type="submit">Sign in</button>
			</form>
		</section>`,
	});
}

/** A short answer, such as when a page doesn't exist. */
export function messagePage(title: string, text: string, back = "/review"): string {
	return layout({
		title: `${title} - Gangseer`,
		content: html`<section class="panel intro">
			<h1>${title}</h1>
			<p>${text}</p>
			<p><a class="button" href="${back}">Back</a></p>
		</section>`,
	});
}

const tabs = [
	{ address: "/review", label: "Finds", count: "finds" },
	{ address: "/review/reports", label: "Reports", count: "reports" },
	{ address: "/review/filtered", label: "Filtered", count: "filtered" },
	{ address: "/review/decisions", label: "Decisions", count: undefined },
	{ address: "/review/listings", label: "Listings", count: undefined },
	{ address: "/review/tags", label: "Tags", count: undefined },
	{ address: "/review/crawler", label: "Crawler", count: undefined },
	{ address: "/review/boards", label: "Leaderboards", count: "held" },
] as const;

export type Tab = (typeof tabs)[number]["address"];

/** One admin page: the bar that all of them share, its title, and what it is for. */
export function shell(page: {
	tab?: Tab;
	title: string;
	lead?: Html;
	/** A form came back with a problem, which the title of the browser tab says first. */
	notSent?: boolean;
	waiting: Waiting;
	notice?: string;
	moreFonts: boolean;
	content: Html;
}): string {
	const { waiting, notice } = page;
	const news = page.notSent === true ? "Not sent: " : notice === undefined ? "" : `${notice} `;
	return layout({
		title: `${news}${page.title} - Gangseer admin`,
		moreFonts: page.moreFonts,
		content: html`<div class="panel admin-bar">
				<p>Admin</p>
				<nav aria-label="Admin">
					<ul>
						${tabs.map(
							({ address, label, count }) =>
								(count === undefined || waiting[count] !== null) &&
								html`<li>
									<a href="${address}" ${address === page.tab && html` aria-current="page"`}
										>${label}${count !== undefined && ` (${waiting[count]})`}</a
									>
								</li>`,
						)}
					</ul>
				</nav>
				<form method="post" action="/review/sign-out">
					<button type="submit">Sign out</button>
				</form>
			</div>
			<section class="panel intro">
				<h1>${page.title}</h1>
				${notice !== undefined && html`<p class="notice"><strong>${notice}</strong></p>`}
				${page.lead !== undefined && html`<p>${page.lead}</p>`}
			</section>
			${page.content}`,
	});
}

/** For the pages whose changes visitors can see. */
export const delay = "Public pages can take ten minutes to follow.";

function howMany(count: number, one: string, many: string): Html {
	return html`<strong>${plural(count, one, many)}</strong> ${count === 1 ? "is" : "are"} waiting.`;
}

/** Links to the pages before and after. Two lists on one page each need words of their own. */
export function pages(
	address: string,
	page: number,
	hasNext: boolean,
	{ word = "page", label = "Pages", at = "" } = {},
): Html | false {
	const link = (to: number): string =>
		`${address}${address.includes("?") ? "&" : "?"}${word}=${to}${at}`;
	return (
		(page > 1 || hasNext) &&
		html`<nav class="pages" aria-label="${label}">
			${page > 1 && html`<a class="button" href="${link(page - 1)}">Previous</a>`}
			<span>Page ${page}</span>
			${hasNext && html`<a class="button" href="${link(page + 1)}">Next</a>`}
		</nav>`
	);
}

export function date(at: number): Html {
	const day = Math.floor(at / 86_400);
	return html`<time datetime="${new Date(at * 1000).toISOString()}">${dayRange(day, day)}</time>`;
}

/** The whole address, because its path matters. Only a web address becomes a link. */
export function outside(address: string): Html {
	return webHost(address) === null
		? html`<span class="address">${address}</span>`
		: html`<a class="address" href="${address}" rel="noreferrer noopener">${address}</a>`;
}

export function title(name: string | null, language: string | null = null, address?: string): Html {
	const text = name === null ? "No name given" : html`<bdi>${name}</bdi>`;
	return html`<h3
		${name !== null && needsMoreFonts(name) && html` class="other-script"`}
		${name !== null && language !== null && html` lang="${language}"`}
	>
		${address === undefined ? text : html`<a href="${address}">${text}</a>`}
	</h3>`;
}

function named(name: string, language: string | null): Html {
	return html`<bdi ${language !== null && html` lang="${language}"`}>${name}</bdi>`;
}

const kindsOfDuplicate = { listing: "Listing", find: "Find", removal: "Taken down" };

function duplicate(known: Duplicate): Html {
	const status =
		known.kind === "find" ? (findStatuses[known.status] ?? known.status) : known.status;
	const address = known.url ?? known.url_key;
	return html`<li>
		${kindsOfDuplicate[known.kind]}, ${status}, ${known.why.join(" and ")}:
		${known.name !== null && named(known.name, known.language)}
		${address !== null && outside(address)}
		${
			known.kind === "listing" &&
			known.status === "listed" &&
			known.id !== null &&
			html`(<a href="${communityAddress(known.slug ?? known.id)}">its page here</a>)`
		}
	</li>`;
}

/** What this find asks for, and the credit for its source. `all` adds the other rules of the source. */
function legalPanel(find: Find, all: boolean): Html | false {
	const { notice, terms, license, license_url: url, credit_text: credit, source_terms } = find;
	const facts = [
		["Notice to show", notice],
		["Special terms", terms],
		["Credit for the source", credit],
		["License of the source", all && license],
		["Terms of the source", all && source_terms],
	].filter(([, value]) => value);
	return (
		facts.length > 0 &&
		html`<div>
			<h4>Credit and terms</h4>
			<ul class="bullets">
				${facts.map(
					([label, value]) =>
						html`<li>
							${label}:
							${
								value === license && url !== null
									? html`${value} (${outside(url)})`
									: html`<span dir="auto">${value}</span>`
							}
						</li>`,
				)}
			</ul>
		</div>`
	);
}

/** When a tag fits that is easy to give too often, by its word in addresses. */
const tagHints: Record<string, string> = {
	"co-op": "It is about playing together on the same side.",
	competitive: "It is about playing against others, with things such as tournaments or leagues.",
};

function basisText({ name, description, sections }: Basis): string {
	const signs = [
		name === true && "its name",
		description === true && "its title or description",
		sections !== undefined && plural(sections, "section", "sections"),
	].filter((sign) => sign !== false);
	return new Intl.ListFormat("en-GB", { type: "conjunction" }).format(signs);
}

/** What the tags for a play style go by, or why there are none. Only the reviewer sees this. */
function playStyle({ ownTags, details }: Find, known: Array<TagName>): Html | false {
	if (ownTags === null || !playStyles.some((style) => known.some(({ tag }) => tag === style))) {
		return false;
	}
	const { given, wasRead } = ownTags;
	if (given.length > 0) {
		return html`<p>
			<strong>Tagged by itself:</strong>
			${given.map(({ tag, basis }, index) => `${index > 0 ? "; " : ""}${labelOf(known, tag)}, going by ${basisText(basis)}`)}.
		</p>`;
	}
	// Someone who prepared it gave it one.
	if (playStyles.some((style) => details.tags.split(" ").includes(style))) {
		return false;
	}
	return html`<p class="quiet">
		${
			wasRead
				? "No sign of a play style on its page, so it has no tag for one."
				: "Its page couldn't be read for a play style, and its name doesn't tell, so it has no tag for one."
		}
	</p>`;
}

/** Where a find came from, and what else we know that looks like it. */
function about(find: Find, known: Array<TagName>, all = false): Html {
	return html`<p class="quiet">
			From ${find.source},
			${
				find.mentions.total === 0 &&
				find.from_id !== null &&
				find.from_name !== null &&
				html`mentioned by
				${
					find.from_status === "listed"
						? html`<a href="${communityAddress(find.from_slug ?? find.from_id)}"
								>${named(find.from_name, find.from_language)}</a
							>`
						: html`${named(find.from_name, find.from_language)} (${find.from_status})`
				},`
			}
			found ${date(find.found_at)}
		</p>
		${
			find.active_people !== null &&
			find.active_days !== null &&
			html`<p>
				Its source counted ${plural(find.active_people, "active person", "active people")} in
				${plural(find.active_days, "day", "days")}.
			</p>`
		}
		${find.can_display === 0 && html`<p>This source is not for display, so the name that it gives${find.name !== null && html`, <bdi>${find.name}</bdi>,`} is not used. If you approve the find, its address and details count as yours.</p>`}
		${legalPanel(find, all)} ${mentionPanel(find)} ${backingPanel(find)} ${suggestion(find)}
		${playStyle(find, known)}
		${find.community_id !== null && html`<p>It had a listing before. Approving it brings that back, with its number and history.</p>`}
		${
			find.duplicates.shown.length > 0 &&
			html`<div>
				<h4>Possible duplicates</h4>
				<ul class="bullets">
					${find.duplicates.shown.map((other) => duplicate(other))}
					${find.duplicates.more && html`<li>And more</li>`}
				</ul>
			</div>`
		}`;
}

/** Tells the buttons apart for people who hear them one by one. */
export function forWhat(name: string | null, address: string | null): Html {
	return html`<span class="sr-only"> ${name ?? address}</span>`;
}

/** Says that approving also lets the crawler visit, when it does. */
const approveLabel = (find: Find): string =>
	canVisit(find.obstacles) ? "Approve and crawl" : "Approve";

const decisions: Array<{ decision: FindDecision; label: string | ((find: Find) => string) }> = [
	{ decision: "approved", label: approveLabel },
	{ decision: "parked", label: "Park as single-game" },
	{ decision: "rejected", label: "Reject" },
];

/** Approving and parking make a listing. */
const makesListing = (decision: FindDecision): boolean =>
	decision === "approved" || decision === "parked";

/**
 * Opens the reasons, and picking one rejects the find. The last one is for no reason, because that is
 * never needed. It works without a script, and opening another one closes it.
 */
function rejectMenu(find: Find, isAdvised = false): Html {
	const what = forWhat(find.details.name || find.name, find.url);
	const { reject_reason: before } = find;
	const choice = (name: string, value: string, label: string): Html =>
		html`<li>
			<button name="${name}" value="${value}">
				<span class="sr-only">Reject, </span>${label}${what}
			</button>
		</li>`;
	return html`<details class="reject" name="reject">
		<summary class="button${isAdvised && " main-button"}">Reject${what}</summary>
		<ul>
			${Object.entries(givenReasons).map(([reason, label]) => choice("reason", reason, label))}
			${choice("decision", "rejected", before === null ? "No reason" : `As before: ${reasonText(before)}`)}
		</ul>
	</details>`;
}

/** Whether it can become part of a listing, which takes an address that is still free. */
const canJoin = ({ url, obstacles }: Find): boolean =>
	url !== null && obstacle(obstacles) === undefined;

function joinLink({ id }: Find, what?: Html): Html {
	return html`<a class="button" href="/review/join?find=${id}">Part of a listing${what}</a>`;
}

/** Decides with one press, or two to reject. The details that go with it are the ones that the page shows. */
function decideForm(find: Find): Html {
	const { details, obstacles, advice } = find;
	const what = forWhat(details.name || find.name, find.url);
	const blocked = obstacle(obstacles) !== undefined;
	const possible = decisions
		.filter(
			({ decision }) =>
				!makesListing(decision) || (!blocked && (decision === "parked" || hasEvidence(obstacles))),
		)
		.toSorted(
			(a, b) => Number(b.decision === advice?.decision) - Number(a.decision === advice?.decision),
		);
	return html`<form class="review-actions" method="post" action="${findAddress(find)}">
		${Object.entries(details).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
		${possible.map(({ decision, label }) => {
			const isAdvised = decision === advice?.decision;
			return decision === "rejected"
				? rejectMenu(find, isAdvised)
				: html`<button
						class="button${isAdvised && " main-button"}"
						name="decision"
						value="${decision}"
					>
						${typeof label === "string" ? label : label(find)}${what}
					</button>`;
		})}
		${obstacles.canBeSecondHand === 1 && !blocked && html`<button class="button" name="decision" value="second-hand">Approve as second-hand${what}</button>`}
		<a class="button" href="${findAddress(find)}">Edit first${what}</a>
		${canJoin(find) && joinLink(find, what)}
	</form>`;
}

export const adviceTexts: Record<FindDecision, string> = {
	approved: "approve",
	parked: "park as single-game",
	rejected: "reject",
};

function adviceLine({ advice }: Find): Html | false {
	return (
		advice !== null &&
		html`<p>
			<strong>Recommended: ${adviceTexts[advice.decision]}.</strong>
			<span dir="auto">${advice.reason}</span>
		</p>`
	);
}

/** What the listing would say. A detail that we don't know is left out. */
function detailList({ type, language, region, tags }: TypedDetails, known: Array<TagName>): Html {
	const facts = [
		["Kind", kinds.find((kind) => kind.type === type)?.label],
		["Language", language === "" ? undefined : nameOf(languageNames, language)],
		["Region", region === "" ? undefined : nameOf(regionNames, region)],
		[
			"Tags",
			tags === ""
				? undefined
				: tags
						.split(" ")
						.map((tag) => labelOf(known, tag))
						.join(", "),
		],
	].flatMap(([label, value]) =>
		value === undefined ? [] : [html`<li><span class="quiet">${label}:</span> ${value}</li>`],
	);
	return html`${
		facts.length > 0 &&
		html`<ul class="review-facts">
			${facts}
		</ul>`
	}`;
}

/** One find in the queue, with what we know beside the buttons. */
function findItem(find: Find, tags: Array<TagName>): Html {
	const { details, url } = find;
	const blocked = obstacle(find.obstacles);
	return html`<li class="review-item with-buttons">
		<div class="review-text">
			${title(details.name || find.name, details.language || null)}
			${url === null ? html`<p>No address, known only by name</p>` : html`<p>${outside(url)}</p>`}
			${detailList(details, tags)}
			${details.summary !== "" && html`<p dir="auto">${details.summary}</p>`} ${adviceLine(find)}
			${blocked !== undefined && html`<p class="problem">${blocked}</p>`} ${about(find, tags)}
		</div>
		${decideForm(find)}
	</li>`;
}

export function anyNeedMoreFonts(texts: Array<string | null>): boolean {
	return needsMoreFonts(texts.join(""));
}

export function findTexts(find: Find): Array<string | null> {
	return [
		find.name,
		find.details.name,
		find.details.summary,
		find.advice?.reason ?? null,
		find.scope_reason,
		find.notice,
		find.terms,
		find.credit_text,
		find.source_terms,
		find.from_name,
		...find.mentions.shown.map(({ name }) => name),
		...find.duplicates.shown.map(({ name }) => name),
	];
}

/** A find to approve together with others: what it is, what its listing would say, and why. */
function recommendedItem(find: Find, tags: Array<TagName>): Html {
	const { id, url, name, details, duplicates, mentions, advice } = find;
	const called = details.name || name;
	const known = duplicates.shown.length;
	return html`<li>
		<label class="tick">
			<input type="checkbox" name="find" value="${id}" checked />
			<span class="sr-only">Approve ${called ?? url}</span>
		</label>
		<div>
			${title(called, details.language || null, findAddress(find))}
			${url !== null && html`<p>${outside(url)}</p>`}
			${details.summary !== "" && html`<p dir="auto">${details.summary}</p>`}
		</div>
		<div>${detailList(details, tags)}</div>
		<div>
			<p dir="auto">${advice?.reason}</p>
			${playStyle(find, tags)}
			${known > 0 && html`<p><strong>Possible duplicate:</strong> ${duplicates.shown.map((duplicate, index) => html`${index > 0 && ", "}<bdi>${duplicate.name ?? duplicate.url_key}</bdi> (${kindsOfDuplicate[duplicate.kind].toLowerCase()}, ${duplicate.why.join(" and ")})`)}${duplicates.more && " and more"}</p>`}
			${mentions.total > 0 && html`<p class="quiet">${plural(mentions.total, "community links", "communities link")} to it</p>`}
			${!canVisit(find.obstacles) && html`<p class="quiet">The crawler won't visit it.</p>`}
		</div>
	</li>`;
}

/** The recommended finds, each with a box that is ticked, and one button for all of them. */
function recommendedPanel({ finds, until }: RecommendedFinds, tags: Array<TagName>): Html | false {
	return (
		finds.length > 0 &&
		html`<section class="panel" aria-labelledby="recommended">
			<h2 id="recommended">
				${plural(finds.length, "find is", "finds are")} recommended for approval
			</h2>
			<form method="post" action="/review/recommended">
				<input type="hidden" name="until" value="${until}" />
				<p>
					Take the tick off any that you doubt, or open one to change its details or turn it down.
					Approving lists them as shown here, and lets the crawler visit them to read the numbers.
					You can undo each one under Decisions.
				</p>
				<ul class="recommended">
					${finds.map((find) => recommendedItem(find, tags))}
				</ul>
				<button class="button main-button count-ticks">Approve selected</button>
			</form>
		</section>`
	);
}

interface RecommendedFinds {
	finds: Array<Find>;
	/** When the latest of them was prepared, in Unix seconds. */
	until: number;
}

export function findsPage(
	recommended: RecommendedFinds,
	finds: Array<Find>,
	tags: Array<TagName>,
	waiting: Waiting,
	page: number,
	notice?: string,
): string {
	const prepared = finds.filter(({ advice }) => advice !== null);
	const others = finds.filter(({ advice }) => advice === null);
	return shell({
		tab: "/review",
		title: "Finds",
		lead: html`${howMany(waiting.finds, "find", "finds")} ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts(
			[...recommended.finds, ...finds].flatMap((find) => findTexts(find)),
		),
		content: html`${page === 1 && recommendedPanel(recommended, tags)}
		${
			(prepared.length > 0 || waiting.finds === 0) &&
			html`<section class="panel" aria-labelledby="finds">
				<h2 id="finds">Ready to decide</h2>
				${
					finds.length === 0
						? html`<p>No finds are waiting.</p>`
						: html`<ul>
								${prepared.map((find) => findItem(find, tags))}
							</ul>`
				}
			</section>`
		}
		${
			others.length > 0 &&
			html`<section class="panel" aria-labelledby="unprepared">
				<h2 id="unprepared">Not prepared yet</h2>
				<p>
					These have no recommendation yet, so you can leave them. They move up once their details
					are filled in.
				</p>
				<ul>
					${others.map((find) => findItem(find, tags))}
				</ul>
			</section>`
		}
		${pages("/review", page, page * pageSize < waiting.finds - recommended.finds.length)}`,
	});
}

function detailField(
	name: "name" | "language" | "region",
	label: string,
	hint: string,
	longest: number,
	typed: TypedDetails,
	problems: Problems,
): Html {
	const problem = problems[name];
	return html`<div class="field">
		<label for="${name}">${label}</label>
		<p class="quiet" id="${name}-hint">${hint}</p>
		${problemText(name, problem)}
		<input
			id="${name}"
			name="${name}"
			value="${typed[name]}"
			maxlength="${longest}"
			autocomplete="off"
			${name === "name" ? html` required dir="auto"` : html` autocapitalize="none" spellcheck="false"`}
			aria-describedby="${name}-hint${problem !== undefined && ` ${name}-problem`}"
			${problem !== undefined && html` aria-invalid="true"`}
		/>
	</div>`;
}

function longField(
	name: string,
	label: string,
	hint: string,
	longest: number,
	value: string | null,
	problem: string | undefined,
): Html {
	return html`<div class="field">
		<label for="${name}">${label}</label>
		<p class="quiet" id="${name}-hint">${hint} Up to ${longest} characters.</p>
		${problemText(name, problem)}
		<textarea
			id="${name}"
			name="${name}"
			rows="3"
			maxlength="${longest}"
			dir="auto"
			aria-describedby="${name}-hint${problem !== undefined && ` ${name}-problem`}"
			${problem !== undefined && html` aria-invalid="true"`}
		>
${value}</textarea>
	</div>`;
}

function problemText(name: string, problem: string | undefined): Html | false {
	return (
		problem !== undefined &&
		html`<p class="problem" id="${name}-problem"><strong>Not sent.</strong> ${problem}</p>`
	);
}

/** One box for every tag, in their groups. */
function tagBoxes(known: Array<TagName>, typed: TypedDetails, problem: string | undefined): Html {
	const ticked = new Set(typed.tags.split(" "));
	return html`<fieldset
		class="field"
		aria-describedby="tags-hint${problem !== undefined && " tags-problem"}"
	>
		<legend>Tags (optional)</legend>
		<p class="quiet" id="tags-hint">
			Tick every one that fits what the community is about. Tags can overlap. You can
			<a href="/review/tags">change the list of tags</a>.
		</p>
		${problemText("tags", problem)}
		${byGroup(known).map(
			({ group, tags }) =>
				html`<fieldset class="ticks">
					<legend>${group}</legend>
					${
						tags.some(({ tag }) => tag in tagHints) &&
						html`<ul class="bullets quiet">
							${tags.map(({ tag, label }) => tag in tagHints && html`<li>${label}: ${tagHints[tag]}</li>`)}
							<li>Leave them off when neither is clear. That is the usual case.</li>
						</ul>`
					}
					${tags.map(
						({ tag, label }) =>
							html`<label
								><input
									type="checkbox"
									name="tags"
									value="${tag}"
									${ticked.has(tag) && html` checked`}
								/>
								${label}</label
							>`,
					)}
				</fieldset>`,
		)}
	</fieldset>`;
}

/** The page of a tag that a find was opened from, and where its list of finds was. */
export interface Origin {
	tag: string;
	label: string;
	page: number;
}

/** The page of a tag, with where its two lists are. */
export function tagAddress(tag: string, finds = 1, page = 1): string {
	const places = [finds > 1 && `finds=${finds}`, page > 1 && `page=${page}`].filter(Boolean);
	return `/review/tags/${tag}${places.length > 0 ? `?${places.join("&")}` : ""}`;
}

/**
 * The page of a find, which has the address of the find in its own. Only a group that is known by
 * name alone has a number there. It leads back to where the find was opened from.
 */
export function findAddress(
	{ id, url_key: key }: Pick<Find, "id" | "url_key">,
	origin?: Origin,
): string {
	const from =
		origin === undefined
			? ""
			: `?tag=${origin.tag}${origin.page > 1 ? `&finds=${origin.page}` : ""}`;
	const handle = (key ?? String(id)).split("/").map(encodeURIComponent).join("/");
	return `/review/finds/${handle}${from}`;
}

/** The pages that lead to the form for an approved listing. It goes back to the same one. */
export type EditedFrom = Extract<Tab, "/review/decisions" | "/review/reports">;

/** The form for an approved listing, which has the address of its find. */
export function editAddress(find: Pick<Find, "id" | "url_key">, from: EditedFrom): string {
	return `${findAddress(find)}${from === "/review/reports" ? "?from=reports" : ""}`;
}

/** The fields for what a listing says, which are the same before and after it is approved. */
function detailFields(
	tags: Array<TagName>,
	typed: TypedDetails,
	problems: Problems,
	legal: Legal,
	legalProblems: LegalProblems,
): Html {
	return html`${detailField("name", "Name", "As the community writes it", longestName, typed, problems)}
		<div class="field">
			<label for="summary">Summary (optional)</label>
			<p class="quiet" id="summary-hint">
				One sentence in your own words, up to ${longestSummary} characters
			</p>
			${problemText("summary", problems.summary)}
			<textarea
				id="summary"
				name="summary"
				rows="3"
				maxlength="${longestSummary}"
				dir="auto"
				aria-describedby="summary-hint${problems.summary !== undefined && " summary-problem"}"
				${problems.summary !== undefined && html` aria-invalid="true"`}
			>
${typed.summary}</textarea>
		</div>
		<div class="field">
			<label for="type">Kind of group</label>
			${problemText("type", problems.type)}
			<select
				id="type"
				name="type"
				${problems.type !== undefined && html` aria-invalid="true" aria-describedby="type-problem"`}
			>
				<option value="">Unknown</option>
				${kinds.map(
					({ type, label }) =>
						html`<option value="${type}" ${type === typed.type && html` selected`}>
							${label}
						</option>`,
				)}
			</select>
		</div>
		${detailField("language", "Language (optional)", "A code, such as en, ja or pt-BR, or mul for several languages. Leave it empty when it is unknown.", 35, typed, problems)}
		${detailField("region", "Country or region (optional)", "Two letters, such as BR, or 001 for an international community. Leave it empty when it is unknown.", 3, typed, problems)}
		${tagBoxes(tags, typed, problems.tags)}
		${longField("notice", "Notice (optional)", "A credit or legal line for this community alone. It is public, and shown wherever the listing is. Write a link as [text](https://...). The credit for the source is added by itself.", longestNotice, legal.notice, legalProblems.notice)}
		${longField("terms", "Special terms (optional)", "Conditions that apply to this community alone. Only you see them.", longestTerms, legal.terms, legalProblems.terms)}`;
}

/** The details of a find, with the form that lists it. */
export function findPage(
	find: Find,
	tags: Array<TagName>,
	waiting: Waiting,
	origin?: Origin,
	typed: TypedDetails = find.details,
	problems: Problems = {},
	legal: Legal = find,
	legalProblems: LegalProblems = {},
): string {
	const address = findAddress(find, origin);
	const { obstacles } = find;
	const blocked = obstacle(obstacles);
	const canApprove = hasEvidence(obstacles);
	const hasProblems = Object.keys({ ...problems, ...legalProblems }).length > 0;
	const form = html`<form class="form" method="post" action="${address}#find">
		${detailFields(tags, typed, problems, legal, legalProblems)}
		${!canApprove && html`<p>We have no address for it and no mention that we can show, so there is nothing to base a listing on. It can only be parked.</p>`}
		<div class="review-actions">
			${canApprove && html`<button class="button main-button" name="decision" value="approved">${approveLabel(find)}</button>`}
			${obstacles.canBeSecondHand === 1 && html`<button class="button" name="decision" value="second-hand">Approve as second-hand</button>`}
			<button class="button" name="decision" value="parked">Park as single-game</button>
		</div>
		<p class="quiet">
			${
				find.url === null
					? "It will be listed as second-hand, because we know it only from a mention. It shows while the community that mentioned it is listed and the mention is recent enough."
					: canVisit(obstacles)
						? "Approving also lets the crawler visit it. Its numbers appear after the first reading, usually within a day or two."
						: "It will be listed without numbers, because the crawler can't open it."
			}
			${obstacles.canBeSecondHand === 1 && "As second-hand, it says that we have not seen the group ourselves, and shows who mentioned it, for as long as such a mention is recent enough."}
		</p>
	</form>`;
	return shell({
		title: "Edit and decide",
		lead:
			origin &&
			html`<a href="${tagAddress(origin.tag, origin.page)}">Back to the tag ${origin.label}</a>`,
		notSent: hasProblems,
		waiting,
		moreFonts: anyNeedMoreFonts([...findTexts(find), typed.name, typed.summary]),
		content: html`<section class="panel intro" id="find" aria-labelledby="find-heading">
			<h2 id="find-heading">About this find</h2>
			${title(find.details.name || find.name)}
			${find.url === null ? html`<p>No address, known only by name</p>` : html`<p>${outside(find.url)}</p>`}
			${adviceLine(find)} ${about(find, tags, true)}
			${blocked === undefined ? form : html`<p class="problem">${blocked}</p>`}
			${
				canJoin(find) &&
				html`<h2>Or join it to a listing</h2>
					<p>For another address of a community that has a listing already.</p>
					<p>${joinLink(find)}</p>`
			}
			${
				find.decision === "pending" &&
				obstacles.placeOf === null &&
				html`<h2>Or leave it out</h2>
					<form class="review-actions" method="post" action="${address}">${rejectMenu(find)}</form>`
			}
		</section>`,
	});
}

/** The form that changes what the listing of an approved find says. */
export function editPage(
	find: Find,
	listing: { id: number; slug: string | null },
	tags: Array<TagName>,
	waiting: Waiting,
	from: EditedFrom,
	typed: TypedDetails = find.details,
	problems: Problems = {},
	legal: Legal = find,
	legalProblems: LegalProblems = {},
): string {
	return shell({
		tab: from,
		title: "Edit listing",
		lead: html`This changes what the listing says. Its approval, the address of its page and its
		numbers stay. A summary that Gangseer wrote is removed when you change what it is based on, and
		written again later. ${delay}`,
		notSent: Object.keys({ ...problems, ...legalProblems }).length > 0,
		waiting,
		moreFonts: anyNeedMoreFonts([...findTexts(find), typed.name, typed.summary]),
		content: html`<section class="panel intro" id="find" aria-labelledby="find-heading">
			<h2 id="find-heading">About this listing</h2>
			${title(find.details.name, find.details.language || null)}
			${find.url === null ? html`<p>No address, known only by name</p>` : html`<p>${outside(find.url)}</p>`}
			<p><a href="${communityAddress(listing.slug ?? listing.id)}">See its page here</a></p>
			${legalPanel(find, true)}
			<form class="form" method="post" action="${editAddress(find, from)}#find">
				${detailFields(tags, typed, problems, legal, legalProblems)}
				<div class="review-actions">
					<button class="button main-button" name="decision" value="edited">Save changes</button>
					<a class="button" href="${from}">Cancel</a>
				</div>
			</form>
		</section>`,
	});
}

export function reportsPage(
	reports: Array<WaitingReport>,
	waiting: Waiting,
	page: number,
	notice?: string,
): string {
	return shell({
		tab: "/review/reports",
		title: "Reports",
		lead: html`${howMany(waiting.reports, "report", "reports")} Nothing changes until you decide. To
		correct a listing, choose Edit listing, then close the report. Taking a listing down and closing
		a report both delete the report and its note for good. ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts(reports.flatMap(({ name, note }) => [name, note])),
		content: html`<section class="panel" aria-labelledby="reports">
				<h2 id="reports">Oldest first</h2>
				${reports.length === 0 && html`<p>No reports are waiting.</p>`}
				<ul>
					${reports.map((report) => {
						const what = forWhat(report.name, report.url);
						return html`<li class="review-item">
							${title(report.name, report.language)}
							<p><strong>${problems[report.problem]}</strong></p>
							${
								report.note === null
									? html`<p class="quiet">No note.</p>`
									: html`<p dir="auto">${report.note}</p>`
							}
							<p class="quiet">
								Reported on ${date(report.reported_at)}.
								${
									report.status === "listed"
										? html`<a href="${communityAddress(report.slug ?? report.community_id)}"
												>See its page</a
											>`
										: `The listing is not on the site: it is ${report.status}.`
								}
							</p>
							${report.url !== null && html`<p>${outside(report.url)}</p>`}
							${
								report.url === null &&
								html`<p>
									It has no address, so it can't be taken down here. Undo its approval under
									Decisions and reject the find instead.
								</p>`
							}
							<form class="review-actions" method="post" action="/review/reports">
								<input type="hidden" name="report" value="${report.id}" />
								${
									report.find_id !== null &&
									html`<a
										class="button"
										href="${editAddress({ id: report.find_id, url_key: report.find_key }, "/review/reports")}"
										>Edit listing${what}</a
									>`
								}
								${
									report.url !== null &&
									html`<button class="button" name="decision" value="take-down">
										Take down${what}
									</button>`
								}
								<button class="button" name="decision" value="close">Close report${what}</button>
							</form>
						</li>`;
					})}
				</ul>
			</section>
			${pages("/review/reports", page, page * pageSize < waiting.reports)}`,
	});
}

function madeText({ decision, is_removal: isRemoval }: Made): string {
	if (isRemoval === 1) {
		return decision === "undone" ? "Put back on the site" : "Taken down after a report";
	}
	return {
		approved: "Approved",
		parked: "Parked as single-game",
		rejected: "Rejected",
		adult: "Marked as adult content",
		undone: "Put back in the queue",
	}[decision];
}

/** The sign before a decision, so that the kinds can be told apart at a glance. */
const signs: Record<Made["decision"], string> = {
	approved: "✓",
	parked: "1",
	rejected: "×",
	adult: "!",
	undone: "↶",
};

/** A cell of the table, marked when there is nothing in it. */
function cell(content: Html | false): Html {
	return html`<td role="cell" ${content === false && html` class="nothing"`}>${content}</td>`;
}

function madeRow(item: Made): Html {
	const { id, name, language, address, decision, suggested } = item;
	const called = name ?? address ?? "No name given";
	// Taking a listing down is saved as approving the request for it.
	const kind = item.is_removal === 1 && decision !== "undone" ? "rejected" : decision;
	const byFilter = madeByFilter(item);
	return html`<tr role="row">
		<th role="rowheader" scope="row">
			<div class="made-name${needsMoreFonts(called) && " other-script"}">
				<bdi ${name !== null && language !== null && html` lang="${language}"`}>${called}</bdi>
			</div>
			${name !== null && address !== null && html`<div class="quiet">${address}</div>`}
		</th>
		${cell(
			html`<span class="made made-${kind}" data-sign="${signs[kind]}">${madeText(item)}</span>
				${item.reason !== null && html`<div class="quiet">${reasonText(item.reason)}</div>`}`,
		)}
		${cell(date(item.decided_at))}
		${cell(
			(suggested !== null || byFilter !== false) &&
				html`${suggested !== null && html`<span class="narrow-only">Suggested: </span>${scopeNames[suggested]}`}
				${byFilter}`,
		)}
		${cell(
			item.can_undo === 1 &&
				decision !== "undone" &&
				html`<div class="row-actions">
					${
						item.can_edit === 1 &&
						item.find_id !== null &&
						html`<a
							class="button"
							href="${findAddress({ id: item.find_id, url_key: item.find_key })}"
							>Edit${forWhat(name, address)}</a
						>`
					}
					<form method="post" action="/review/undo">
						<button class="button" name="decision" value="${id}">
							Undo${forWhat(name, address)}
						</button>
					</form>
				</div>`,
		)}
	</tr>`;
}

/** The roles repeat what the elements mean, because they get lost where a phone shows no table. */
function madeTable(made: Array<Made>): Html {
	return html`<table class="decisions with-edit" role="table" aria-labelledby="decisions">
		<thead role="rowgroup">
			<tr role="row">
				${["Community", "Decision", "Date", "Suggested", "Change"].map((heading) => html`<th role="columnheader" scope="col">${heading}</th>`)}
			</tr>
		</thead>
		<tbody role="rowgroup">
			${made.map((item) => madeRow(item))}
		</tbody>
	</table>`;
}

/** Undoes it, or says why that isn't possible. */
function undoOfJoin({ id, name, url, undone_at: undoneAt, can_undo: canUndo }: Join): Html {
	if (undoneAt !== null) {
		return html`Undone on ${date(undoneAt)}`;
	}
	return canUndo === 1
		? html`<form method="post" action="/review/undo">
				<button class="button" name="join" value="${id}">Undo${forWhat(name, url)}</button>
			</form>`
		: html`The other listing was merged or taken down later. Undo that first.`;
}

function joinRow(join: Join): Html {
	const { into, kind, name, language, url, joined_at: joinedAt } = join;
	const called = name ?? url ?? "No name given";
	return html`<tr role="row">
		<th role="rowheader" scope="row">
			<div class="made-name${needsMoreFonts(called) && " other-script"}">
				${named(called, name === null ? null : language)}
			</div>
			<div class="quiet">
				${kind === "find" ? "Find" : "Listing"}${name !== null && url !== null && html`, ${url}`}
			</div>
		</th>
		${cell(html`<span class="narrow-only">Joined to </span>${named(into.name, into.language)}`)}
		${cell(date(joinedAt))} ${cell(undoOfJoin(join))}
	</tr>`;
}

/** What the reviewer joined to a listing. It has its own pages, beside those of the decisions. */
function joinedPanel(joins: Array<Join>, page: number, decisions: number): Html | false {
	const address = `/review/decisions${decisions > 1 ? `?page=${decisions}` : ""}`;
	return (
		joins.length > 0 &&
		html`<section class="panel" aria-labelledby="joined">
			<h2 id="joined">Joined by hand</h2>
			<table class="decisions" role="table" aria-labelledby="joined">
				<thead role="rowgroup">
					<tr role="row">
						${["Joined", "Part of", "Date", "Undo"].map((heading) => html`<th role="columnheader" scope="col">${heading}</th>`)}
					</tr>
				</thead>
				<tbody role="rowgroup">
					${joins.slice(0, pageSize).map((join) => joinRow(join))}
				</tbody>
			</table>
			${pages(address, page, joins.length > pageSize, {
				word: "joins",
				label: "Pages of joins",
				at: "#joined",
			})}
		</section>`
	);
}

export function decisionsPage(
	{ made, page }: { made: Array<Made>; page: number },
	{ joins, page: joinsPage }: { joins: Array<Join>; page: number },
	agreement: Array<Agreement>,
	waiting: Waiting,
	notice?: string,
): string {
	const shown = made.slice(0, pageSize);
	return shell({
		tab: "/review/decisions",
		title: "Decisions",
		lead: html`Edit changes what an approved listing says, and leaves it on the site. Undo puts a
		find back in the queue and takes its listing off the site, or brings back a listing that was
		taken down. It also takes apart what you joined. ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts([
			...shown.map(({ name }) => name),
			...joins.flatMap(({ name, into }) => [name, into.name]),
		]),
		content: html`${page === 1 && agreementPanel(agreement)}
			<section class="panel" aria-labelledby="decisions">
				<h2 id="decisions">Latest first</h2>
				${shown.length === 0 && html`<p>Nothing has been decided here yet.</p>`}
				${shown.length > 0 && madeTable(shown)}
			</section>
			${pages(
				`/review/decisions${joinsPage > 1 ? `?joins=${joinsPage}` : ""}`,
				page,
				made.length > pageSize,
				{ label: "Pages of decisions" },
			)}
			${joinedPanel(joins, joinsPage, page)}`,
	});
}
