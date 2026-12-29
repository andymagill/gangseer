import { communityAddress } from "../communities/filters.ts";
import {
	dayRange,
	languageNames,
	nameOf,
	needsMoreFonts,
	plural,
	wholeNumber,
} from "../communities/format.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import type {
	CrawlDay,
	CrawlSource,
	CrawlState,
	DayFind,
	FailingSite,
	FoundOnDay,
	Rejections,
	SearchWeek,
} from "./crawl.ts";
import { daysShown } from "./crawl.ts";
import { findStatuses } from "./obstacle.ts";
import { anyNeedMoreFonts, date, findAddress, outside, pages, shell } from "./pages.ts";
import type { Waiting } from "./queue.ts";
import { pageSize } from "./queue.ts";
import { visitProblems } from "./reasons.ts";
import { reasonText } from "./reject-reasons.ts";

const address = "/review/crawler";

const isoDay = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

function onDay(day: number): Html {
	return html`<time datetime="${isoDay(day)}">${dayRange(day, day)}</time>`;
}

/** The heading of a row. */
function rowName(content: Html | string, more: Html | false = false, isOtherScript = false): Html {
	return html`<th role="rowheader" scope="row">
		<div class="made-name${isOtherScript && " other-script"}">${content}</div>
		${more !== false && html`<div class="quiet">${more}</div>`}
	</th>`;
}

/** The start of a cell, from words that also stand inside a sentence. */
const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A phone shows no headings, so each cell has its own there. */
function cell(heading: string, content: Html | string | number | false): Html {
	return html`<td role="cell" ${content === false && html` class="nothing"`}>
		${content !== false && html`<span class="narrow-only">${heading}: </span>${content}`}
	</td>`;
}

/** The roles repeat what the elements mean, because they get lost where a phone shows no table. */
function table(labelledBy: string, headings: Array<string>, rows: Array<Html>): Html {
	return html`<table class="decisions plain" role="table" aria-labelledby="${labelledBy}">
		<thead role="rowgroup">
			<tr role="row">
				${headings.map((heading) => html`<th role="columnheader" scope="col">${heading}</th>`)}
			</tr>
		</thead>
		<tbody role="rowgroup">
			${rows.map(
				(row) =>
					html`<tr role="row">
						${row}
					</tr>`,
			)}
		</tbody>
	</table>`;
}

/** The checks of listed communities on one day, or false when the crawler did nothing. */
function checksText({ due, finished, failed, crashed }: CrawlDay): string | false {
	if (due === null || finished === null) {
		return false;
	}
	const problems = [
		(failed ?? 0) > 0 && `${wholeNumber.format(failed ?? 0)} failed`,
		(crashed ?? 0) > 0 && plural(crashed ?? 0, "visit broke off", "visits broke off"),
	].filter((text) => text !== false);
	return [`${wholeNumber.format(finished)} of ${wholeNumber.format(due)}`, ...problems].join(", ");
}

function requestsText({ requests, bytes }: CrawlDay): string | false {
	return (
		requests !== null &&
		`${wholeNumber.format(requests)} (${wholeNumber.format(Math.round((bytes ?? 0) / 1_000_000))} MB)`
	);
}

function dayRow(item: CrawlDay): Html {
	return html`${rowName(html`<a href="${address}/${isoDay(item.day)}">${onDay(item.day)}</a>`)}
	${cell("Checks", checksText(item))} ${cell("New finds", wholeNumber.format(item.found))}
	${cell("First looks", wholeNumber.format(item.looked))} ${cell("Requests", requestsText(item))}`;
}

const languageOf = (code: string | null): string =>
	code === null || code === "" ? "" : nameOf(languageNames, code);

/** The heading of a row about one search. */
function searchName(source: string, phrase: string, code: string | null): Html {
	const language = languageOf(code);
	return rowName(
		html`<bdi>${phrase || source}</bdi>`,
		html`${phrase !== "" && html`<bdi>${source}</bdi>`}${phrase !== "" && language !== "" && ", "}${language}`,
		needsMoreFonts(phrase || source),
	);
}

function rejectionRow({ source, phrase, language, ...counts }: Rejections): Html {
	const { decided, rejected, reasons } = counts;
	const texts = reasons.map(
		({ reason, finds }) =>
			`${reason === null ? "No reason given" : reasonText(reason)}: ${wholeNumber.format(finds)}`,
	);
	return html`${
		phrase === null
			? rowName(html`<bdi>${source}</bdi>`, false, needsMoreFonts(source))
			: searchName(source, phrase, language)
	}
	${cell("Rejected", `${wholeNumber.format(rejected)} of ${wholeNumber.format(decided)} decided`)}
	${cell("Reasons", texts.join("; "))}`;
}

function searchRow(item: SearchWeek): Html {
	const { source, phrase, week, requests, found, approved, waiting } = item;
	const results = [
		wholeNumber.format(found),
		found > 0 && `${wholeNumber.format(approved)} approved`,
		waiting > 0 && `${wholeNumber.format(waiting)} waiting`,
	].filter((text) => text !== false);
	return html`${searchName(source, phrase, item.language)}
	${cell("Week", html`<time datetime="${isoDay(week * 7)}">${dayRange(week * 7, week * 7 + 6)}</time>`)}
	${cell("New finds", results.join(", "))} ${cell("Requests", wholeNumber.format(requests))}`;
}

function sourceState(source: CrawlSource, today: number): Html | string {
	const { enabled, problem, retry_day: retryDay } = source;
	if (enabled === 0) {
		return "Off";
	}
	if (source.is_cleared === 0) {
		return "On, but never read, because its license, credit or terms are not filled in";
	}
	if (problem === null) {
		return "On";
	}
	return html`Failed, because ${visitProblems[problem] ?? problem}.
	${retryDay !== null && retryDay > today ? html`Left alone until ${onDay(retryDay)}` : "It can be read again"}`;
}

function sourceRow(source: CrawlSource, today: number): Html {
	const { name, request_day: day, searches, untried } = source;
	return html`${rowName(html`<bdi>${name}</bdi>`, false, needsMoreFonts(name))}
	${cell("State", sourceState(source, today))}
	${cell("Last read", day === null ? "Never" : html`${onDay(day)}, with ${wholeNumber.format(source.requests)} of ${plural(source.requests_per_day, "request", "requests")}`)}
	${cell("Searches", `${wholeNumber.format(searches)}${untried > 0 ? `, ${wholeNumber.format(untried)} never tried` : ""}`)}`;
}

function failingRow(site: FailingSite): Html {
	const { name, language, url, problem, moved_to: movedTo } = site;
	const called = html`<bdi ${language !== null && html` lang="${language}"`}>${name}</bdi>`;
	return html`${rowName(
		site.status === "listed"
			? html`<a href="${communityAddress(site.slug ?? site.id)}">${called}</a>`
			: called,
		url !== null && outside(url),
		needsMoreFonts(name),
	)}
	${cell("Problem", html`${capitalized(visitProblems[problem] ?? problem)}${movedTo !== null && html`: ${outside(movedTo)}`}`)}
	${cell("Failed in a row", wholeNumber.format(site.failures))}
	${cell("Last reading", site.last_checked_at === null ? "Never" : date(site.last_checked_at))}
	${cell("Next try", onDay(site.retry_day))}`;
}

const none = (text: string): Html => html`<p class="quiet">${text}</p>`;

function panel(id: string, heading: string, lead: string, content: Html | string): Html {
	return html`<section class="panel" aria-labelledby="${id}">
		<h2 id="${id}">${heading}</h2>
		<p>${lead}</p>
		${content}
	</section>`;
}

/** What goes wrong with the finds of each source and search, by the reviewer's own decisions. */
function rejectionsPanel({
	bySource,
	bySearch,
	page,
}: {
	bySource: Array<Rejections>;
	bySearch: Array<Rejections>;
	page: number;
}): Html {
	return panel(
		"rejected",
		"Rejected finds",
		"Why the finds of each source and search were rejected, by the decisions as they are now. Those with the most rejected finds come first.",
		bySource.length === 0
			? none("No find has been rejected yet.")
			: html`<h3 id="rejected-sources">By source</h3>
					${table(
						"rejected-sources",
						["Source", "Rejected", "Reasons"],
						bySource.map((item) => rejectionRow(item)),
					)}
					${
						bySearch.length > 0 &&
						html`<h3 id="rejected-searches">By search</h3>
							${table(
								"rejected-searches",
								["Search", "Rejected", "Reasons"],
								bySearch.slice(0, pageSize).map((item) => rejectionRow(item)),
							)}
							${pages(address, page, bySearch.length > pageSize, {
								word: "rejected",
								label: "Pages of searches with rejected finds",
								at: "#rejected-searches",
							})}`
					}`,
	);
}

/** What the crawler did lately, what each search led to, and what goes wrong. */
export function crawlPage(
	{ isOn, sources }: CrawlState,
	{ days, page }: { days: Array<CrawlDay>; page: number },
	{ searches, page: searchesPage }: { searches: Array<SearchWeek>; page: number },
	{ failing, page: failingPage }: { failing: Array<FailingSite>; page: number },
	rejections: { bySource: Array<Rejections>; bySearch: Array<Rejections>; page: number },
	waiting: Waiting,
): string {
	const today = Math.floor(Date.now() / 86_400_000);
	return shell({
		tab: address,
		title: "Crawler",
		lead: html`The crawler is <strong>${isOn ? "on" : "off"}</strong>. Days and weeks are in UTC,
			and the numbers of today can be half an hour behind.`,
		waiting,
		moreFonts: anyNeedMoreFonts([
			...sources.map(({ name }) => name),
			...searches.flatMap(({ phrase, source }) => [phrase, source]),
			...failing.map(({ name }) => name),
			...rejections.bySource.map(({ source }) => source),
			...rejections.bySearch.flatMap(({ phrase, source }) => [phrase, source]),
		]),
		content: html`${panel(
			"days",
			"Day by day",
			"Checks read the numbers of listed communities, out of those that were due. A first look opens a new find to see whether it is active. Finds from a search on your own computer count here too, but its requests only count under Searches. Open a day to see its finds.",
			days.length === 0
				? none("The crawler hasn't done anything yet.")
				: html`${table(
						"days",
						["Day", "Checks", "New finds", "First looks", "Requests"],
						days.slice(0, daysShown).map((day) => dayRow(day)),
					)}
					${pages(address, page, days.length > daysShown, { label: "Pages of days", at: "#days" })}`,
		)}
		${panel(
			"searches",
			"Searches",
			"What each search of a directory or search service cost and found, week by week. Requests include the first looks at its finds.",
			searches.length === 0
				? none("No search has been made yet.")
				: html`${table(
						"searches",
						["Search", "Week", "New finds", "Requests"],
						searches.slice(0, pageSize).map((search) => searchRow(search)),
					)}
					${pages(address, searchesPage, searches.length > pageSize, {
						word: "searches",
						label: "Pages of searches",
						at: "#searches",
					})}`,
		)}
		${panel(
			"sources",
			"Sources",
			"The directories and search services that the crawler can read, and what went wrong at the latest visit.",
			sources.length === 0
				? none("No source is set up yet.")
				: table(
						"sources",
						["Source", "State", "Last read", "Searches"],
						sources.map((source) => sourceRow(source, today)),
					),
		)}
		${rejectionsPanel(rejections)}
		${panel(
			"failing",
			"Communities that can't be read",
			"Their latest check failed, so their pages show older numbers or none. Those that failed most often come first.",
			failing.length === 0
				? none("The latest check of every community went well.")
				: html`${table(
						"failing",
						["Community", "Problem", "Failed in a row", "Last reading", "Next try"],
						failing.slice(0, pageSize).map((site) => failingRow(site)),
					)}
					${pages(address, failingPage, failing.length > pageSize, {
						word: "failing",
						label: "Pages of communities that can't be read",
						at: "#failing",
					})}`,
		)}`,
	});
}

function findRow(find: DayFind): Html {
	const { name, url, source, phrase, from_name: fromName } = find;
	const called = name ?? url ?? "No name given";
	const language = languageOf(find.language);
	const search = [phrase, language].filter((text) => text !== null && text !== "").join(", ");
	return html`${rowName(
		html`<a href="${findAddress(find)}"><bdi>${called}</bdi></a>`,
		name !== null && url !== null && outside(url),
		needsMoreFonts(called),
	)}
	${cell("Found through", html`<bdi>${source}</bdi>${search !== "" && html`: <bdi>${search}</bdi>`}${fromName !== null && html`, on the page of <bdi ${find.from_language !== null && html` lang="${find.from_language}"`}>${fromName}</bdi>`}`)}
	${cell("Now", capitalized(find.status === "place" ? "part of a listing" : (findStatuses[find.status] ?? find.status)))}`;
}

/** What one day of crawling and searching led to. */
export function crawlDayPage(
	day: number,
	{ totals, finds }: FoundOnDay,
	waiting: Waiting,
	page: number,
): string {
	const checks = totals !== undefined && checksText(totals);
	const requests = totals !== undefined && requestsText(totals);
	return shell({
		tab: address,
		title: `Crawler on ${dayRange(day, day)}`,
		lead: html`<a href="${address}">Back to all days</a>`,
		waiting,
		moreFonts: anyNeedMoreFonts(
			finds.flatMap(({ name, phrase, source, from_name: from }) => [name, phrase, source, from]),
		),
		content: html`<section class="panel" aria-labelledby="totals">
				<h2 id="totals">What it did</h2>
				<ul class="bullets">
					${
						checks === false
							? html`<li>No record of the crawler on this day</li>`
							: html`<li>Checks of listed communities: ${checks}</li>`
					}
					${requests !== false && html`<li>Requests: ${requests}</li>`}
					<li>New finds: ${wholeNumber.format(totals?.found ?? 0)}</li>
					<li>First looks at finds: ${wholeNumber.format(totals?.looked ?? 0)}</li>
				</ul>
			</section>
			<section class="panel" aria-labelledby="finds">
				<h2 id="finds">New finds</h2>
				${
					finds.length === 0
						? html`<p>Nothing new was found on this day.</p>`
						: table(
								"finds",
								["Find", "Found through", "Now"],
								finds.slice(0, pageSize).map((find) => findRow(find)),
							)
				}
			</section>
			${pages(`${address}/${isoDay(day)}`, page, finds.length > pageSize, { label: "Pages of finds" })}`,
	});
}
