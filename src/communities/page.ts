import all from "../../assets/icons/all.png";
import pointer from "../../assets/icons/pointer.png";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds, secondHand } from "../kinds.ts";
import { layout } from "../layout.ts";
import { creditLines } from "./credits.ts";
import type { Filters, Sort } from "./filters.ts";
import {
	communityAddress,
	defaultSort,
	listAddress,
	maxTextLength,
	sizes,
	sorts,
} from "./filters.ts";
import {
	daysAgo,
	describe,
	languageNames,
	nameOf,
	needsMoreFonts,
	plural,
	rate,
	regionNames,
	wholeNumber,
} from "./format.ts";
import type { FilterOptions } from "./filter-options.ts";
import { posters, postersNeedMoreFonts, wall } from "./posters.ts";
import type { Community, CommunityList } from "./query.ts";
import { pageSize } from "./query.ts";
import { readSearch } from "./search.ts";
import type { SecondHandList } from "./second-hand.ts";
import { readingLine, statusLine } from "./signals-page.ts";

/** Logarithmic, so that small groups still show a bar. 255 posts a day fills it. */
function barWidth(postsPerDay: number): number {
	return Math.min(100, Math.round((Math.log2(postsPerDay + 1) / 8) * 100));
}

export function activityBar(postsPerDay: number): Html {
	return html`<svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
		<rect class="bar-top" width="${barWidth(postsPerDay)}" height="4" />
		<rect class="bar-bottom" y="4" width="${barWidth(postsPerDay)}" height="6" />
	</svg>`;
}

function activity(community: Community, today: number): Html {
	if (community.reading !== "taken") {
		return html`<div class="activity">${readingLine(community.reading)}</div>`;
	}
	const { postsPerDay, last_post_day: lastPostDay } = community;
	return html`<div class="activity">
		${
			postsPerDay === null
				? html`<p>Posts a day: <strong>Unknown</strong></p>`
				: html`<p><strong class="number">${rate(postsPerDay)}</strong> posts a day</p>
						${activityBar(postsPerDay)}`
		}
		<p class="quiet">
			Last post: ${lastPostDay === null ? "Unknown" : daysAgo(today - lastPostDay)}
		</p>
		${statusLine(community.status)}
	</div>`;
}

function row(community: Community, today: number): Html {
	const kind = kinds.find(({ type }) => type === community.type);
	const name = html`<bdi>${community.name}</bdi>`;
	const details = describe(community);
	if (community.reading === "taken") {
		details.push(
			community.members === null
				? "Members unknown"
				: plural(community.members, "member", "members"),
		);
	}
	return html`<li class="community">
<span class="slot"><img src="${kind?.icon ?? all}" alt="" width="48" height="48"></span>
<div class="about">
<h3${needsMoreFonts(community.name) && html` class="other-script"`}${community.language !== null && html` lang="${community.language}"`}><a href="${communityAddress(community.id)}">${name}</a></h3>
${community.summary !== null && html`<p dir="auto">${community.summary}</p>`}
<p class="quiet">${details.join(", ")}</p>
</div>
${activity(community, today)}
</li>`;
}

function choice(
	label: string,
	name: string,
	selected: string | undefined,
	options: Array<{ value: string; label: string }>,
	any?: string,
): Html {
	return html`<label
		>${label}<select name="${name}">
			${any !== undefined && html`<option value="">${any}</option>`}
			${options.map((option) => html`<option value="${option.value}" ${option.value === selected && html` selected`}>${option.label}</option>`)}
		</select></label
	>`;
}

function suggest(
	label: string,
	name: string,
	value: string | undefined,
	options: Array<string>,
): Html {
	return html`<label
			>${label}<input
				name="${name}"
				value="${value}"
				list="${name}-options"
				maxlength="100"
				placeholder="Any"
				autocomplete="off"
		/></label>
		<datalist id="${name}-options">
			${options.map((option) => html`<option value="${option}"></option>`)}
		</datalist>`;
}

/** Includes the selected code, because a shared link can name one that is no longer in use. */
function named(
	names: Intl.DisplayNames,
	codes: Array<string>,
	selected: string | undefined,
): Array<{ value: string; label: string }> {
	return [...new Set(selected === undefined ? codes : [...codes, selected])]
		.map((value) => ({ value, label: nameOf(names, value) }))
		.sort((a, b) => a.label.localeCompare(b.label, "en"));
}

function kindLinks(filters: Filters): Html {
	const link = (
		type: string | undefined,
		label: string,
		icon: string,
		evidence?: "second-hand",
	): Html => {
		const selected =
			filters.evidence === evidence && (evidence !== undefined || filters.type === type);
		const name = evidence ?? type;
		return html`<li>
			<a
				href="${listAddress({ ...filters, evidence, type, page: 1 })}"
				${name !== undefined && html` data-kind="${name}"`}
				${selected && html` aria-current="true"`}
				>${
					selected && html`<img class="pointer" src="${pointer}" alt="" width="32" height="32" />`
				}<img src="${icon}" alt="" width="32" height="32" />${label}</a
			>
		</li>`;
	};
	return html`<nav class="panel" aria-labelledby="kinds">
		<h2 id="kinds">Kind of group</h2>
		<ul class="kinds">
			${link(undefined, "All", all)}
			${kinds.map(({ type, label, icon }) => link(type, label, icon))}
			${link(undefined, secondHand.label, secondHand.icon, "second-hand")}
		</ul>
	</nav>`;
}

function filterForm(filters: Filters, options: FilterOptions): Html {
	const heard = filters.evidence !== undefined;
	const usual = defaultSort(filters);
	return html`<form class="panel filters" action="/communities" aria-label="Search and filters">
		<div class="search">
			<label for="q">Search names, descriptions, games and tags</label>
			<input
				id="q"
				type="search"
				name="q"
				value="${filters.q}"
				maxlength="${maxTextLength}"
				autocomplete="off"
				enterkeyhint="search"
			/>
			<button class="button" type="submit">Search</button>
		</div>
		${
			heard
				? html`<input type="hidden" name="evidence" value="second-hand" /> ${choice(
							"Kind",
							"type",
							filters.type,
							kinds.map(({ type, label }) => ({ value: type, label })),
							"Any kind",
						)}`
				: filters.type !== undefined &&
					html`<input type="hidden" name="type" value="${filters.type}" />`
		}
		${suggest("Game", "game", filters.game, options.games)}
		${choice("Language", "language", filters.language, named(languageNames, options.languages, filters.language), "Any language")}
		${choice("Region", "region", filters.region, named(regionNames, options.regions, filters.region), "Any region")}
		${
			!heard &&
			choice(
				"Size",
				"size",
				filters.size,
				sizes.map(({ size, label }) => ({ value: size, label })),
				"Any size",
			)
		}
		${suggest("Tag", "tag", filters.tag, options.tags)}
		${
			!heard &&
			choice(
				"Sort by",
				"sort",
				filters.sort === usual ? "" : filters.sort,
				// The usual order has no value, so that a new search starts with the best match.
				sorts
					.filter(({ sort }) => sort !== "match" || filters.q !== undefined)
					.map(({ sort, label }) => ({ value: sort === usual ? "" : sort, label })),
			)
		}
		<button class="button main-button" type="submit">Show results</button>
	</form>`;
}

function pageLinks(filters: Filters, total: number, lastPage: number): Html | false {
	const allPages = Math.ceil(total / pageSize);
	const pages = Math.min(allPages, lastPage);
	const { page } = filters;
	return (
		allPages > 1 &&
		html`<nav class="pages" aria-label="Pages">
			${page > 1 && html`<a class="button" rel="prev" href="${listAddress({ ...filters, page: page - 1 })}">Previous</a>`}
			<span>Page ${wholeNumber.format(page)} of ${wholeNumber.format(pages)}</span>
			${page < pages && html`<a class="button" rel="next" href="${listAddress({ ...filters, page: page + 1 })}">Next</a>`}
			${pages < allPages && page === pages && html`<p>The list stops here. Add a filter to find more.</p>`}
		</nav>`
	);
}

function listPage(
	filters: Filters,
	options: FilterOptions,
	title: string,
	moreFonts: boolean,
	results: Html,
): string {
	return layout({
		title: `${filters.q === undefined ? "" : `${filters.q} - `}${title} - Gangseer`,
		moreFonts: moreFonts || needsMoreFonts(filters.q ?? ""),
		content: html`<h1 class="sr-only">Find your gang</h1>
			<div class="columns">
				${kindLinks(filters)}
				<div class="results">
					${filterForm(filters, options)} ${results}
					<p class="panel">Is one missing? <a href="/submit">Suggest a community</a>.</p>
				</div>
			</div>`,
	});
}

/** The list without its filters, or undefined when it has none. */
function unfiltered({ evidence, sort, ...filters }: Filters): string | undefined {
	const address = listAddress({ evidence, sort, page: 1 });
	return listAddress({ ...filters, evidence, sort, page: 1 }) === address ? undefined : address;
}

const orderWords: Record<Sort, string> = {
	match: "An exact name comes first, then the best match.",
	latest: "The latest post comes first.",
	members: "The most members come first.",
	newest: "The newest listing comes first.",
	name: "They are in order of name.",
};

/** The other filters in words, such as "Language: German". */
function otherFilters(filters: Filters): Array<string> {
	const { type, game, language, region, size, tag } = filters;
	const named: Array<[string, string | undefined]> = [
		["Kind", kinds.find((kind) => kind.type === type)?.label],
		["Game", game],
		["Language", language && nameOf(languageNames, language)],
		["Region", region && nameOf(regionNames, region)],
		["Size", sizes.find((item) => item.size === size)?.label],
		["Tag", tag],
	];
	return named.flatMap(([label, value]) => (value === undefined ? [] : [`${label}: ${value}`]));
}

/** Why a list is empty, and ways out of it. */
function nothingFound(filters: Filters, nothingListed: string, alsoBelow = false): Html {
	const { q, evidence, sort } = filters;
	if (q === undefined) {
		return html`<p>
			${
				unfiltered(filters) === undefined
					? nothingListed
					: "Nobody on this block. Try fewer filters."
			}
		</p>`;
	}
	const others = otherFilters(filters);
	return html`<p>
			${
				readSearch(q) === null
					? "Type at least one letter or number to search for."
					: html`Nothing here matches “<bdi>${q}</bdi>”. Check the spelling, or try fewer words.`
			}
			${alsoBelow && "Second-hand groups that match are below."}
		</p>
		${others.length > 0 && html`<p>These filters are still on. ${others.join(", ")}.</p>`}
		<ul class="ways-out">
			${
				others.length > 0 &&
				html`<li>
					<a href="${listAddress({ evidence, q, sort, page: 1 })}">Search without the filters</a>
				</li>`
			}
			<li>
				<a href="${listAddress({ ...filters, q: undefined, page: 1 })}"
					>${others.length > 0 ? "Clear the search and keep the filters" : "Clear the search"}</a
				>
			</li>
		</ul>`;
}

/** Measured communities, with a few second-hand groups below the first page. */
export function communityListPage(
	filters: Filters,
	list: CommunityList,
	heard: SecondHandList,
	options: FilterOptions,
	today: number,
	lastPage = Infinity,
): string {
	const clear = unfiltered(filters);
	const kind = kinds.find(({ type }) => type === filters.type);
	return listPage(
		filters,
		options,
		kind === undefined ? "Communities" : `${kind.label} communities`,
		list.communities.some(({ name, summary }) => needsMoreFonts(name + (summary ?? ""))) ||
			postersNeedMoreFonts(heard.groups),
		html`<section class="panel" aria-labelledby="count">
				<div class="count">
					<h2 id="count">${plural(list.total, "community", "communities")}</h2>
					${clear !== undefined && html`<a href="${clear}">Clear filters</a>`}
				</div>
				${
					filters.q !== undefined &&
					list.total > 0 &&
					html`<p class="quiet">
						Results for “<bdi>${filters.q}</bdi>”. ${orderWords[filters.sort]}
					</p>`
				}
				${
					list.total === 0
						? nothingFound(filters, "Nothing is listed yet.", heard.total > 0)
						: html`<ul class="communities">
								${list.communities.map((community) => row(community, today))}
							</ul>`
				}
			</section>
			${pageLinks(filters, list.total, lastPage)}
			${
				heard.groups.length > 0 &&
				wall(
					html`${posters(heard.groups, today)}
					${
						heard.total > heard.groups.length &&
						html`<p class="wall-more">
							<a
								class="button"
								href="${listAddress({ ...filters, evidence: "second-hand", sort: "latest", page: 1 })}"
								>See all second-hand groups</a
							>
						</p>`
					}`,
					filters.q !== undefined && html`<p>${orderWords.match}</p>`,
				)
			}
			${creditLines([...list.credits, ...heard.credits])}`,
	);
}

/** Only second-hand groups. */
export function secondHandListPage(
	filters: Filters,
	list: SecondHandList,
	options: FilterOptions,
	today: number,
	lastPage = Infinity,
): string {
	const clear = unfiltered(filters);
	return listPage(
		filters,
		options,
		"Second-hand groups",
		postersNeedMoreFonts(list.groups),
		html`${wall(
			list.total === 0
				? html`<div class="poster">
						${nothingFound(filters, "No second-hand groups are listed yet.")}
					</div>`
				: posters(list.groups, today),
			html`${filters.q !== undefined && list.total > 0 && html`<p>${orderWords.match}</p>`}
			${clear !== undefined && html`<a href="${clear}">Clear filters</a>`}`,
		)}
		${pageLinks(filters, list.total, lastPage)} ${creditLines(list.credits)}`,
	);
}
