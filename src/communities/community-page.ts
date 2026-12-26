import all from "../../assets/icons/all.png";
import { removalAddress } from "../forms/remove.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import { layout } from "../layout.ts";
import type { CommunityDetails, Link } from "./community.ts";
import { creditLines } from "./credits.ts";
import type { Filters } from "./filters.ts";
import { listAddress } from "./filters.ts";
import {
	dayName,
	dayRange,
	daysAgo,
	describe,
	needsMoreFonts,
	rate,
	timeAgo,
	webHost,
	wholeNumber,
} from "./format.ts";
import { activityBar } from "./page.ts";
import { posters, postersNeedMoreFonts, wall } from "./posters.ts";
import type { Week } from "./readings.ts";
import { reachPanel, readingLine, signalsPanel, statusLine } from "./signals-page.ts";
import type { Topics } from "./topics.ts";

/** The height of the tallest bar in the chart, in pixels. */
const chartHeight = 200;

const linkLabels: Record<Link["kind"], string> = {
	site: "Website",
	forum: "Forum",
	wiki: "Wiki",
	chat: "Chat",
	other: "Other page",
};

function capitalized(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

function stat(label: string, value: string | null, note: string, extra?: Html | false): Html {
	return html`<div class="stat">
		<dt>${label}</dt>
		<dd>
			<strong class="number">${value ?? "Unknown"}</strong>${extra}
			<p class="quiet">${note}</p>
		</dd>
	</div>`;
}

function stats(community: CommunityDetails, now: number, charted: boolean): Html {
	if (community.reading !== "taken") {
		return html`<section class="panel" aria-labelledby="stats">
			<h2 id="stats">Stats</h2>
			${readingLine(community.reading)}
		</section>`;
	}
	const { average, last_post_day: lastPostDay } = community;
	const checkedAt = community.last_checked_at;
	/** Where a number came from and how old it is, or why it is missing. */
	const note = (value: number | null): string => {
		if (value === null) {
			return checkedAt === null
				? "We haven't read its site yet"
				: `Not found on its site, checked ${timeAgo(checkedAt, now)}`;
		}
		return checkedAt === null
			? "Its own site, date unknown"
			: `Its own site, read ${timeAgo(checkedAt, now)}`;
	};
	const count = (label: string, value: number | null): Html =>
		stat(label, value === null ? null : wholeNumber.format(value), note(value));

	return html`<section class="panel" aria-labelledby="stats">
		<h2 id="stats">Stats</h2>
		${!charted && html`<p>There aren't enough readings for a weekly chart yet.</p>`}
		<dl class="stats">
			${stat(
				"Posts a day",
				average === null ? null : rate(average.postsPerDay),
				average === null
					? "Our readings can't show this yet"
					: `Our average from its post totals, ${dayRange(average.first, average.last)}`,
				average !== null && activityBar(average.postsPerDay),
			)}
			${stat(
				"Last post",
				lastPostDay === null ? null : capitalized(daysAgo(Math.floor(now / 86_400) - lastPostDay)),
				note(lastPostDay),
			)}
			${count("Members", community.members)} ${count("Posts in total", community.posts_total)}
			${count("Members online", community.online)}
		</dl>
	</section>`;
}

/** A number short enough to sit above a narrow bar. */
function shortRate(postsPerDay: number): string {
	if (postsPerDay > 0 && postsPerDay < 0.1) {
		return "<0.1";
	}
	return postsPerDay < 1000
		? rate(postsPerDay)
		: new Intl.NumberFormat("en", { notation: "compact" }).format(postsPerDay);
}

/** Nothing when there are too few readings to compare weeks. */
function chart(weeks: Array<Week>): Html | false {
	const known = weeks.flatMap(({ postsPerDay }) => (postsPerDay === null ? [] : [postsPerDay]));
	const first = weeks[0];
	const last = weeks.at(-1);
	if (known.length < 2 || first === undefined || last === undefined) {
		return false;
	}
	const most = Math.max(...known);
	const bar = ({ day, postsPerDay }: Week): Html => {
		const height =
			postsPerDay === null || most === 0 ? 0 : Math.round((postsPerDay / most) * chartHeight);
		return html`<li>
			<span class="sr-only">Week to ${dayName(day)}: </span>${
				postsPerDay === null
					? html`<span aria-hidden="true">?</span><span class="sr-only">Unknown</span>`
					: html`<span>${shortRate(postsPerDay)}</span>`
			}
			${
				height > 0 &&
				html`<svg class="week-bar" height="${height}" aria-hidden="true">
					<rect class="bar-bottom" width="100%" height="100%" />
					<rect class="bar-top" width="25%" height="100%" />
					<rect class="bar-side" x="70%" width="30%" height="100%" />
				</svg>`
			}
		</li>`;
	};
	return html`<section class="panel" aria-labelledby="weeks">
		<h2 id="weeks">Week by week</h2>
		<p>Average posts a day, from its post totals</p>
		<ol class="weeks">
			${weeks.map((week) => bar(week))}
		</ol>
		<p class="week-names" aria-hidden="true">
			<span>Week to ${dayName(first.day)}</span><span>Week to ${dayName(last.day)}</span>
		</p>
		${known.length < weeks.length && html`<p class="quiet">A question mark means unknown.</p>`}
	</section>`;
}

function links(community: CommunityDetails): Html | false {
	const own = community.links.find(({ url }) => url === community.url);
	const others = community.links.filter((link) => link !== own);
	const shown = [own ?? { url: community.url, kind: "site" as const }, ...others].flatMap(
		(link) => {
			const host = webHost(link.url);
			return host === null ? [] : [{ ...link, host }];
		},
	);
	return (
		shown.length > 0 &&
		html`<section class="panel" aria-labelledby="links">
			<h2 id="links">Where they hang out</h2>
			<ul class="links">
				${shown.map(
					({ url, kind, host }) =>
						html`<li>
							<a href="${url}" rel="nofollow noopener">${linkLabels[kind]}</a>
							<span class="quiet">${host}</span>
						</li>`,
				)}
			</ul>
		</section>`
	);
}

function topicList(
	label: string,
	items: Array<{ value: string; label: string }>,
	filter: "game" | "tag",
): Html | false {
	return (
		items.length > 0 &&
		html`<h3>${label}</h3>
			<ul class="topics">
				${items.map((item) => {
					const filters: Filters = { [filter]: item.value, sort: "latest", page: 1 };
					return html`<li>
						<a href="${listAddress(filters)}"><bdi>${item.label}</bdi></a>
					</li>`;
				})}
			</ul>`
	);
}

export function topics({ games, tags }: Topics): Html | false {
	return (
		games.length + tags.length > 0 &&
		html`<section class="panel" aria-labelledby="topics">
			<h2 id="topics">What they're into</h2>
			${topicList(
				"Games",
				games.map((name) => ({ value: name, label: name })),
				"game",
			)}
			${topicList(
				"Tags",
				tags.map(({ tag, label }) => ({ value: tag, label })),
				"tag",
			)}
		</section>`
	);
}

export function communityPage(community: CommunityDetails, now: number): string {
	const { name, summary, language } = community;
	const kind = kinds.find(({ type }) => type === community.type);
	const facts = describe(community);
	if (community.founded_year !== null) {
		facts.push(`Founded in ${community.founded_year}`);
	}
	const weekly = chart(community.weeks);
	const labels = community.tags.map(({ label }) => label);
	return layout({
		title: `${name} - Gangseer`,
		moreFonts:
			needsMoreFonts([name, summary, ...community.games, ...labels].join("")) ||
			postersNeedMoreFonts(community.mentioned),
		content: html`<section class="panel profile">
				<span class="slot"><img src="${kind?.icon ?? all}" alt="" width="96" height="96" /></span>
				<div class="about">
					<h1
						${needsMoreFonts(name) && html` class="other-script"`}
						${language !== null && html` lang="${language}"`}
					>
						<bdi>${name}</bdi>
					</h1>
					${summary !== null && html`<p class="summary" dir="auto">${summary}</p>`}
					<p class="quiet">${facts.join(", ")}</p>
					${community.reading === "taken" && statusLine(community.status)}
				</div>
				${
					webHost(community.url) !== null &&
					html`<a class="button main-button" href="${community.url}" rel="nofollow noopener"
						>Visit community</a
					>`
				}
			</section>
			<div class="pair">${weekly} ${stats(community, now, weekly !== false)}</div>
			${community.reading === "taken" ? signalsPanel(community.signals, community.reach) : reachPanel(community.reach)}
			<div class="pair">${links(community)} ${topics(community)}</div>
			${community.mentioned.length > 0 && wall(posters(community.mentioned, Math.floor(now / 86_400)))}
			${creditLines(community.credits)}
			<p class="panel">
				Do you run this community?
				<a href="${removalAddress(community.url)}" rel="nofollow">Ask us to remove it</a>.
			</p>`,
	});
}
