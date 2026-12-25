import all from "../../assets/icons/all.png";
import pointer from "../../assets/icons/pointer.png";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import { layout } from "../layout.ts";
import type { Filters } from "./filters.ts";
import { listAddress, sizes, sorts } from "./filters.ts";
import type { Community, CommunityList, FilterOptions } from "./query.ts";
import { pageSize } from "./query.ts";

const languageNames = new Intl.DisplayNames("en", { type: "language" });
const regionNames = new Intl.DisplayNames("en", { type: "region" });
const wholeNumber = new Intl.NumberFormat("en");
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function nameOf(names: Intl.DisplayNames, code: string): string {
	try {
		return names.of(code) ?? code;
	} catch {
		return code; // Not a valid code.
	}
}

/** Press Start 2P covers Latin, Greek and Cyrillic, and common punctuation. */
function needsMoreFonts(text: string): boolean {
	return /[\u0500-\u200f\u2040-\uffff]/.test(text);
}

function plural(count: number, one: string, many: string): string {
	return `${wholeNumber.format(count)} ${count === 1 ? one : many}`;
}

export function daysAgo(days: number): string {
	if (days <= 0) {
		return "today";
	}
	if (days === 1) {
		return "yesterday";
	}
	if (days < 60) {
		return `${days} days ago`;
	}
	if (days < 730) {
		return `${Math.floor(days / 30.4)} months ago`;
	}
	return `${Math.floor(days / 365.25)} years ago`;
}

function rate(postsPerDay: number): string {
	if (postsPerDay > 0 && postsPerDay < 0.1) {
		return "Under 0.1";
	}
	return (postsPerDay < 10 ? oneDecimal : wholeNumber).format(
		postsPerDay < 10 ? postsPerDay : Math.round(postsPerDay),
	);
}

/** Logarithmic, so that small groups still show a bar. 255 posts a day fills it. */
function barWidth(postsPerDay: number): number {
	return Math.min(100, Math.round((Math.log2(postsPerDay + 1) / 8) * 100));
}

function activity(community: Community, today: number): Html {
	const { postsPerDay, last_post_day: lastPostDay } = community;
	return html`<div class="activity">
		${
			postsPerDay === null
				? html`<p>Posts a day: <strong>Unknown</strong></p>`
				: html`<p><strong class="number">${rate(postsPerDay)}</strong> posts a day</p>
						<svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
							<rect class="bar-top" width="${barWidth(postsPerDay)}" height="4" />
							<rect class="bar-bottom" y="4" width="${barWidth(postsPerDay)}" height="6" />
						</svg>`
		}
		<p class="quiet">
			Last post: ${lastPostDay === null ? "Unknown" : daysAgo(today - lastPostDay)}
		</p>
	</div>`;
}

function row(community: Community, today: number): Html {
	const kind = kinds.find(({ type }) => type === community.type);
	const name = html`<bdi>${community.name}</bdi>`;
	const details = [
		kind?.label ?? "Kind unknown",
		community.language === null ? "Language unknown" : nameOf(languageNames, community.language),
		community.region === null ? "Region unknown" : nameOf(regionNames, community.region),
		community.members === null ? "Members unknown" : plural(community.members, "member", "members"),
	];
	return html`<li class="community">
<span class="slot"><img src="${kind?.icon ?? all}" alt="" width="48" height="48"></span>
<div class="about">
<h3${needsMoreFonts(community.name) && html` class="other-script"`}${community.language !== null && html` lang="${community.language}"`}>${
		/^https?:\/\//i.test(community.url)
			? html`<a href="${community.url}" rel="nofollow noopener">${name}</a>`
			: name
	}</h3>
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
	const link = (type: string | undefined, label: string, icon: string): Html => {
		const selected = filters.type === type;
		return html`<li>
			<a
				href="${listAddress({ ...filters, type, page: 1 })}"
				${type !== undefined && html` data-kind="${type}"`}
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
		</ul>
	</nav>`;
}

function filterForm(filters: Filters, options: FilterOptions): Html {
	return html`<form class="panel filters" action="/communities" aria-label="Filters">
		${filters.type !== undefined && html`<input type="hidden" name="type" value="${filters.type}" />`}
		${suggest("Game", "game", filters.game, options.games)}
		${choice("Language", "language", filters.language, named(languageNames, options.languages, filters.language), "Any language")}
		${choice("Region", "region", filters.region, named(regionNames, options.regions, filters.region), "Any region")}
		${choice(
			"Size",
			"size",
			filters.size,
			sizes.map(({ size, label }) => ({ value: size, label })),
			"Any size",
		)}
		${suggest("Tag", "tag", filters.tag, options.tags)}
		${choice(
			"Sort by",
			"sort",
			filters.sort,
			sorts.map(({ sort, label }) => ({ value: sort, label })),
		)}
		<button class="button main-button" type="submit">Show results</button>
	</form>`;
}

function pageLinks(filters: Filters, total: number): Html | false {
	const pages = Math.ceil(total / pageSize);
	const { page } = filters;
	return (
		pages > 1 &&
		html`<nav class="pages" aria-label="Pages">
			${page > 1 && html`<a class="button" rel="prev" href="${listAddress({ ...filters, page: page - 1 })}">Previous</a>`}
			<span>Page ${wholeNumber.format(page)} of ${wholeNumber.format(pages)}</span>
			${page < pages && html`<a class="button" rel="next" href="${listAddress({ ...filters, page: page + 1 })}">Next</a>`}
		</nav>`
	);
}

export function communityListPage(
	filters: Filters,
	list: CommunityList,
	options: FilterOptions,
	today: number,
): string {
	const unfiltered = listAddress({ sort: filters.sort, page: 1 });
	const filtered = listAddress({ ...filters, page: 1 }) !== unfiltered;
	const kind = kinds.find(({ type }) => type === filters.type);
	return layout({
		title: `${kind === undefined ? "Communities" : `${kind.label} communities`} - Gangseer`,
		moreFonts: list.communities.some(({ name, summary }) => needsMoreFonts(name + (summary ?? ""))),
		content: html`<h1 class="sr-only">Find your gang</h1>
			<div class="columns">
				${kindLinks(filters)}
				<div class="results">
					${filterForm(filters, options)}
					<section class="panel" aria-labelledby="count">
						<div class="count">
							<h2 id="count">${plural(list.total, "community", "communities")}</h2>
							${filtered && html`<a href="${unfiltered}">Clear filters</a>`}
						</div>
						${
							list.total === 0
								? html`<p>
										${filtered ? "Nobody on this block. Try fewer filters." : "Nothing is listed yet."}
									</p>`
								: html`<ul class="communities">
										${list.communities.map((community) => row(community, today))}
									</ul>`
						}
					</section>
					${pageLinks(filters, list.total)}
				</div>
			</div>`,
	});
}
