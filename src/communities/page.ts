import { boardAddress } from "../boards/boards.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { secondHand } from "../kinds.ts";
import { layout } from "../layout.ts";
import { sidePanel } from "../side.ts";
import { iconFor, shopFor } from "../starts.ts";
import { creditLines } from "./credits.ts";
import type { Filters, Sort } from "./filters.ts";
import {
	communityAddress,
	defaultSort,
	listAddress,
	maxTags,
	maxTextLength,
	sorts,
	withoutTag,
	withTag,
} from "./filters.ts";
import {
	daysAgo,
	describe,
	languageNames,
	multilingual,
	nameOf,
	needsMoreFonts,
	plural,
	regionNames,
	worldwide,
	wholeNumber,
} from "./format.ts";
import type { FilterOptions } from "./filter-options.ts";
import { posters, postersNeedMoreFonts, tagChips, wall } from "./posters.ts";
import { platforms } from "./platforms.ts";
import type { Community, CommunityList } from "./query.ts";
import { pageSize } from "./query.ts";
import { readSearch } from "./search.ts";
import type { SecondHandList } from "./second-hand.ts";
import { readingLine, statusLine } from "./signals-page.ts";
import type { TagChoice, TagChoices } from "./tag-choices.ts";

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
	const { average, people, last_post_day: lastPostDay } = community;
	return html`<div class="activity">
		${
			average !== null &&
			html`<p>
					<strong class="number">${wholeNumber.format(average.posts)}</strong>
					${average.posts === 1 ? "post" : "posts"} in
					${plural(average.last - average.first, "day", "days")}
				</p>
				${activityBar(average.postsPerDay)}`
		}
		${
			average === null &&
			people !== null &&
			html`<p>
				<strong class="number">${wholeNumber.format(people.count)}</strong>
				${people.count === 1 ? "person" : "people"} took part in
				${plural(people.days, "day", "days")}
			</p>`
		}
		${lastPostDay !== null && html`<p class="quiet">Last post: ${daysAgo(today - lastPostDay)}</p>`}
		${
			average === null &&
			people === null &&
			lastPostDay === null &&
			html`<p>We can't see how busy it is yet.</p>`
		}
		${statusLine(community.status)}
	</div>`;
}

/** One community in a list: something in front, what it is about, and its numbers beside that. */
export function listing(
	community: Pick<Community, "id" | "slug" | "name" | "summary" | "tags" | "language">,
	details: Array<string>,
	front: Html,
	numbers: Html,
): Html {
	const name = html`<bdi>${community.name}</bdi>`;
	return html`<li class="community">
${front}
<div class="about">
<h3${needsMoreFonts(community.name) && html` class="other-script"`}${community.language !== null && html` lang="${community.language}"`}><a href="${communityAddress(community.slug ?? community.id)}">${name}</a></h3>
${community.summary !== null && html`<p dir="auto">${community.summary}</p>`}
${tagChips(community)}
${details.length > 0 && html`<p class="quiet">${details.join(", ")}</p>`}
</div>
${numbers}
</li>`;
}

function row(community: Community, today: number): Html {
	const details = describe(community);
	if (community.reading === "taken" && community.members !== null) {
		details.push(plural(community.members, "member", "members"));
	}
	const icon = html`<span class="slot"
		><img src="${iconFor(community)}" alt="" width="48" height="48"
	/></span>`;
	return listing(community, details, icon, activity(community, today));
}

/** A menu that says what it is for while nothing is picked, so its label is for screen readers. */
function choice(
	label: string,
	name: string,
	selected: string | undefined,
	options: Array<{ value: string; label: string }>,
): Html {
	return html`<select name="${name}" aria-label="${label}">
		<option value="">${label}</option>
		${options.map((option) => html`<option value="${option.value}" ${option.value === selected && html` selected`}>${option.label}</option>`)}
	</select>`;
}

/** These come first. They find only the listings that say so, not every listing. */
const allLabels = new Map([
	[worldwide, "All regions (international)"],
	[multilingual, "All languages (multilingual)"],
]);

/** Includes the selected code, because a shared link can name one that is no longer in use. */
function named(
	names: Intl.DisplayNames,
	codes: Array<string>,
	selected: string | undefined,
): Array<{ value: string; label: string }> {
	return [...new Set(selected === undefined ? codes : [...codes, selected])]
		.map((value) => ({ value, label: allLabels.get(value) ?? nameOf(names, value) }))
		.sort(
			(a, b) =>
				Number(allLabels.has(b.value)) - Number(allLabels.has(a.value)) ||
				a.label.localeCompare(b.label, "en"),
		);
}

/** Something the list is narrowed by, with a link that takes it off. */
export function chosen(label: string, address: string): Html {
	return html`<li>
		<a class="tag" href="${address}" aria-label="Remove ${label}"
			><bdi>${label}</bdi> <span aria-hidden="true">×</span></a
		>
	</li>`;
}

/** Lets the storefront on the street find the link. */
function shop(tag: string): Html | false {
	const name = shopFor(tag);
	return name !== undefined && html` data-kind="${name}"`;
}

/** The tags of one group. The minor ones are behind a button, unless that would save no room. */
function tagGroup(
	filters: Filters,
	group: string,
	offered: Array<TagChoice>,
	minorTags: Array<string>,
): Html {
	const own = offered.filter((tag) => tag.group === group);
	const minor = own.filter(({ tag }) => minorTags.includes(tag));
	const hidden = minor.length > 1 ? minor : [];
	const list = (tags: Array<TagChoice>): Html | false =>
		tags.length > 0 &&
		html`<ul class="tags">
			${tags.map(
				({ tag, label, count }) =>
					html`<li>
						<a class="tag" href="${withTag(filters, tag)}" ${shop(tag)}
							>${label} <span class="quiet">${wholeNumber.format(count)}</span></a
						>
					</li>`,
			)}
		</ul>`;
	return html`<h3>${group}</h3>
		${list(own.filter((tag) => !hidden.includes(tag)))}
		${
			hidden.length > 0 &&
			html`<details class="more-tags">
				<summary>
					${wholeNumber.format(hidden.length)} more<span class="sr-only"> tags: ${group}</span>
				</summary>
				${list(hidden)}
			</details>`
		}`;
}

/** The tags that still find something in the list, and what is chosen already. */
function tagLinks(filters: Filters, tags: TagChoices, minorTags: Array<string>): Html {
	const groups = [...new Set(tags.offered.map(({ group }) => group))];
	return html`<nav class="tag-links" aria-label="Tags">
		${
			(tags.chosen.length > 0 || filters.game !== undefined) &&
			html`<h3>Chosen</h3>
				<ul class="tags chosen">
					${tags.chosen.map(({ tag, label }) => chosen(label, withoutTag(filters, tag)))}
					${
						filters.game !== undefined &&
						chosen(`Game: ${filters.game}`, listAddress({ ...filters, game: undefined, page: 1 }))
					}
				</ul>`
		}
		${
			tags.highlights.length > 0 &&
			html`<h3>Worth a look</h3>
				<ul class="tags">
					${tags.highlights.map(
						({ tag, label }) =>
							html`<li><a class="tag" href="${withTag(filters, tag)}">${label}</a></li>`,
					)}
				</ul>`
		}
		${groups.map((group) => tagGroup(filters, group, tags.offered, minorTags))}
		${
			groups.length === 0 &&
			html`<p class="quiet">
				${
					filters.tags.length >= maxTags
						? `A list can have ${maxTags} tags at most.`
						: "There are no other tags in this list."
				}
			</p>`
		}
	</nav>`;
}

/** What works at a press: the tags, and the switch to second-hand groups. */
function tagPanel(filters: Filters, tags: TagChoices, minorTags: Array<string>): Html {
	const heard = filters.evidence !== undefined;
	return sidePanel(
		"Tags",
		filters.tags.length + (filters.game === undefined ? 0 : 1),
		html`${tagLinks(filters, tags, minorTags)}
			<ul class="switch">
				<li>
					<a
						href="${listAddress({ ...filters, evidence: undefined, page: 1 })}"
						${!heard && html` aria-current="true"`}
						>Seen by us</a
					>
				</li>
				<li>
					<a
						href="${listAddress({ ...filters, evidence: "second-hand", page: 1 })}"
						data-kind="second-hand"
						${heard && html` aria-current="true"`}
						>${secondHand.label}</a
					>
				</li>
			</ul>`,
	);
}

/** The search and the menus, which are sent together. */
function searchForm(filters: Filters, options: FilterOptions): Html {
	return html`<form class="panel search" id="search" action="/communities" role="search">
		<div class="search-row">
			<label class="sr-only" for="q">Search names, descriptions, games and tags</label>
			<input
				id="q"
				type="search"
				name="q"
				value="${filters.q}"
				placeholder="Names, games, tags"
				maxlength="${maxTextLength}"
				autocomplete="off"
				enterkeyhint="search"
			/>
			<div class="menus">
				${choice("Language", "language", filters.language, named(languageNames, options.languages, filters.language))}
				${choice("Region", "region", filters.region, named(regionNames, options.regions, filters.region))}
				${choice(
					"Platform",
					"platform",
					filters.platform,
					platforms
						.filter(
							({ platform }) =>
								options.platforms.includes(platform) || platform === filters.platform,
						)
						.map(({ platform, label }) => ({ value: platform, label })),
				)}
			</div>
			<button class="button main-button" type="submit">Search</button>
		</div>
		${filters.evidence !== undefined && html`<input type="hidden" name="evidence" value="second-hand" />`}
		${filters.tags.map((tag) => html`<input type="hidden" name="tag" value="${tag}" />`)}
		${filters.game !== undefined && html`<input type="hidden" name="game" value="${filters.game}" />`}
		${
			// The usual order isn't sent, so that a new search starts with the best match.
			filters.sort !== defaultSort(filters) &&
			html`<input type="hidden" name="sort" value="${filters.sort}" />`
		}
	</form>`;
}

/** Links, so that an order is used as soon as it is picked, with a script or without. */
function sortMenu(filters: Filters): Html {
	return html`<details class="sort" id="sort">
		<summary class="button">
			Sort: ${sorts.find(({ sort }) => sort === filters.sort)?.label}
		</summary>
		<ul>
			${sorts
				.filter(({ sort }) => sort !== "match" || filters.q !== undefined)
				.map(
					({ sort, label }) =>
						html`<li>
							<a
								href="${listAddress({ ...filters, sort, page: 1 })}"
								${sort === filters.sort && html` aria-current="true"`}
								>${label}</a
							>
						</li>`,
				)}
		</ul>
	</details>`;
}

/** Rows or cards. src/list.js makes it work, and it isn't shown without that. */
const viewSwitch = html`<div class="view" role="group" aria-label="Show the list as">
	<button type="button" data-shows="rows" aria-pressed="true" title="Rows">
		<svg viewBox="0 0 10 10" aria-hidden="true">
			<path d="M0 0h10v2H0zM0 4h10v2H0zM0 8h10v2H0z" />
		</svg>
		<span class="sr-only">Rows</span>
	</button>
	<button type="button" data-shows="cards" aria-pressed="false" title="Cards">
		<svg viewBox="0 0 10 10" aria-hidden="true">
			<path d="M0 0h4v4H0zM6 0h4v4H6zM0 6h4v4H0zM6 6h4v4H6z" />
		</svg>
		<span class="sr-only">Cards</span>
	</button>
</div>`;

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
	tags: TagChoices,
	options: FilterOptions,
	title: string,
	moreFonts: boolean,
	results: Html,
): string {
	const search = filters.q === undefined ? [] : [filters.q];
	const chosenTags = tags.chosen.length === 0 ? [] : [labels(tags)];
	return layout({
		title: `${[...search, ...chosenTags, title].join(" - ")} - Gangseer`,
		moreFonts: moreFonts || needsMoreFonts(filters.q ?? ""),
		hasList: true,
		content: html`<h1 class="sr-only">Find your gang</h1>
			<div class="columns">
				${tagPanel(filters, tags, options.minorTags)}
				<div class="results">
					${searchForm(filters, options)} ${results}
					<p class="panel">Is one missing? <a href="/submit">Suggest a community</a>.</p>
				</div>
			</div>`,
	});
}

/** The list without its filters, or undefined when it has none. */
function unfiltered({ evidence, sort, ...filters }: Filters): string | undefined {
	const address = listAddress({ evidence, sort, tags: [], page: 1 });
	return listAddress({ ...filters, evidence, sort, page: 1 }) === address ? undefined : address;
}

const orderWords: Record<Sort, string> = {
	match: "An exact name comes first, then the best match.",
	latest: "The latest post comes first.",
	members: "The most members come first.",
	newest: "The newest listing comes first.",
	name: "They are in order of name.",
};

function labels(tags: TagChoices): string {
	return tags.chosen.map(({ label }) => label).join(", ");
}

/** The other filters in words, such as "Language: German". */
function otherFilters(filters: Filters, tags: TagChoices): Array<string> {
	const { game, language, region, platform } = filters;
	const named: Array<[string, string | undefined]> = [
		["Tags", labels(tags) || undefined],
		["Game", game],
		["Language", language && nameOf(languageNames, language)],
		["Region", region && nameOf(regionNames, region)],
		["Platform", platforms.find((item) => item.platform === platform)?.label],
	];
	return named.flatMap(([label, value]) => (value === undefined ? [] : [`${label}: ${value}`]));
}

const belowWords = "Second-hand groups that match are below.";

/** Why a list is empty, and ways out of it. */
function nothingFound(
	filters: Filters,
	tags: TagChoices,
	nothingListed: string,
	alsoBelow = false,
): Html {
	const { q, evidence, sort } = filters;
	if (q === undefined) {
		return html`<p>
			${
				unfiltered(filters) === undefined
					? nothingListed
					: "Nobody on this block. Try fewer filters."
			}
			${alsoBelow && belowWords}
		</p>`;
	}
	const others = otherFilters(filters, tags);
	return html`<p>
			${
				readSearch(q) === null
					? "Type at least one letter or number to search for."
					: html`Nothing here matches “<bdi>${q}</bdi>”. Check the spelling, or try fewer words.`
			}
			${alsoBelow && belowWords}
		</p>
		${others.length > 0 && html`<p>These filters are still on. ${others.join(", ")}.</p>`}
		<ul class="ways-out">
			${
				others.length > 0 &&
				html`<li>
					<a href="${listAddress({ evidence, q, sort, tags: [], page: 1 })}"
						>Search without the filters</a
					>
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
	tags: TagChoices,
	options: FilterOptions,
	today: number,
	lastPage = Infinity,
	hasBoards = false,
): string {
	const clear = unfiltered(filters);
	return listPage(
		filters,
		tags,
		options,
		"Communities",
		list.communities.some(({ name, summary }) => needsMoreFonts(name + (summary ?? ""))) ||
			postersNeedMoreFonts(heard.groups),
		html`<section class="panel" aria-labelledby="count">
				<div class="count">
					<h2 id="count">${plural(list.total, "community", "communities")}</h2>
					${list.total > 0 && html`<div class="list-tools">${sortMenu(filters)} ${viewSwitch}</div>`}
				</div>
				${
					(clear !== undefined || hasBoards) &&
					html`<p class="list-links">
						${clear !== undefined && html`<a href="${clear}">Clear filters</a>`}
						${hasBoards && html`<a href="${boardAddress({ board: "liveliness" })}">Leaderboards</a>`}
					</p>`
				}
				${
					filters.q !== undefined &&
					list.total > 0 &&
					html`<p class="quiet">
						Results for “<bdi>${filters.q}</bdi>”. ${orderWords[filters.sort]}
					</p>`
				}
				${
					list.total === 0
						? nothingFound(filters, tags, "Nothing is listed yet.", heard.total > 0)
						: html`<ul class="communities switchable">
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
					true,
				)
			}
			${creditLines([...list.credits, ...heard.credits])}`,
	);
}

/** Only second-hand groups. */
export function secondHandListPage(
	filters: Filters,
	list: SecondHandList,
	tags: TagChoices,
	options: FilterOptions,
	today: number,
	lastPage = Infinity,
): string {
	const clear = unfiltered(filters);
	return listPage(
		filters,
		tags,
		options,
		"Second-hand groups",
		postersNeedMoreFonts(list.groups),
		html`${wall(
			list.total === 0
				? html`<div class="poster">
						${nothingFound(filters, tags, "No second-hand groups are listed yet.")}
					</div>`
				: posters(list.groups, today),
			html`${filters.q !== undefined && list.total > 0 && html`<p>${orderWords.match}</p>`}
			${clear !== undefined && html`<a href="${clear}">Clear filters</a>`}
			${list.total > 0 && viewSwitch}`,
			true,
		)}
		${pageLinks(filters, list.total, lastPage)} ${creditLines(list.credits)}`,
	);
}
