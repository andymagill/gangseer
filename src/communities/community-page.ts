import { addressKey } from "../address.ts";
import type { Badge } from "../badge/badge.ts";
import { badgePanel } from "../badge/badge.ts";
import { reportAddress } from "../forms/report.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";
import { iconFor } from "../starts.ts";
import type { CommunityDetails, Link } from "./community.ts";
import { creditLines } from "./credits.ts";
import { listAddress } from "./filters.ts";
import {
	dayName,
	dayRange,
	daysAgo,
	describe,
	needsMoreFonts,
	plural,
	rate,
	timeAgo,
	webHost,
	wholeNumber,
} from "./format.ts";
import { platforms } from "./platforms.ts";
import { activityBar } from "./page.ts";
import { posters, postersNeedMoreFonts, tagChips, wall } from "./posters.ts";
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

function stat(label: string, value: string, note: string, extra?: Html | false): Html {
	return html`<div class="stat">
		<dt>${label}</dt>
		<dd>
			<strong class="number">${value}</strong>${extra}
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
	const { average, people, last_post_day: lastPostDay } = community;
	const checkedAt = community.last_checked_at;
	const read = checkedAt === null ? "date unknown" : `read ${timeAgo(checkedAt, now)}`;
	const count = (label: string, value: number | null): Html | false =>
		value !== null && stat(label, wholeNumber.format(value), `Its own site, ${read}`);
	const missing = [
		...(lastPostDay === null ? ["last post"] : []),
		...(community.members === null ? ["members"] : []),
		...(community.posts_total === null ? ["posts in total"] : []),
		...(community.online === null ? ["members online"] : []),
	];

	return html`<section class="panel" aria-labelledby="stats">
		<h2 id="stats">Stats</h2>
		${!charted && html`<p>There aren't enough readings for a weekly chart yet.</p>`}
		<dl class="stats">
			${
				average !== null &&
				stat(
					"Recent posts",
					`${wholeNumber.format(average.posts)} in ${plural(average.last - average.first, "day", "days")}`,
					average.bySite
						? `Counted by its own site, ${read}`
						: `How much its post total grew, ${dayRange(average.first, average.last)}`,
					activityBar(average.postsPerDay),
				)
			}
			${
				people !== null &&
				stat(
					"People taking part",
					`${wholeNumber.format(people.count)} in ${plural(people.days, "day", "days")}`,
					`Counted by its own site, ${read}`,
				)
			}
			${
				lastPostDay !== null &&
				stat(
					"Last post",
					capitalized(daysAgo(Math.floor(now / 86_400) - lastPostDay)),
					`Its own site, ${read}`,
				)
			}
			${count("Members", community.members)} ${count("Posts in total", community.posts_total)}
			${count("Members online", community.online)}
		</dl>
		${checkedAt !== null && missing.length > 0 && html`<p class="quiet">Not found on its site: ${missing.join(", ")}.</p>`}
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

/** What a link is called, and the address that tells it from another one on the same platform. */
function place({ url, kind, platform }: Link): { label: string; address: string } | undefined {
	const host = webHost(url);
	if (host === null) {
		return undefined;
	}
	const known = platforms.find((other) => other.platform === platform && platform !== "own");
	return known === undefined
		? { label: linkLabels[kind], address: host }
		: { label: known.label, address: addressKey(url) ?? host };
}

/** Every place where a community meets. */
export function links(all: Array<Link>): Html | false {
	const shown = all.flatMap((link) => {
		const known = place(link);
		return known === undefined ? [] : [{ ...known, url: link.url }];
	});
	return (
		shown.length > 0 &&
		html`<section class="panel" aria-labelledby="links">
			<h2 id="links">Where they hang out</h2>
			<ul class="links">
				${shown.map(
					({ url, label, address }) =>
						html`<li>
							<a href="${url}" rel="nofollow noopener">${label}</a>
							<span class="quiet">${address}</span>
						</li>`,
				)}
			</ul>
		</section>`
	);
}

function gameLinks(games: Array<string>): Html | false {
	return (
		games.length > 0 &&
		html`<h3>Games</h3>
			<ul class="topics">
				${games.map(
					(game) =>
						html`<li>
							<a href="${listAddress({ game, tags: [], sort: "latest", page: 1 })}"
								><bdi>${game}</bdi></a
							>
						</li>`,
				)}
			</ul>`
	);
}

export function topics({ games, tags }: Topics): Html | false {
	return (
		games.length + tags.length > 0 &&
		html`<section class="panel" aria-labelledby="topics">
			<h2 id="topics">What they're into</h2>
			${gameLinks(games)} ${tags.length > 0 && html`<h3>Tags</h3>`} ${tagChips({ tags })}
		</section>`
	);
}

export function communityPage(community: CommunityDetails, now: number, badge?: Badge): string {
	const { name, summary, language } = community;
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
				<span class="slot"><img src="${iconFor(community)}" alt="" width="96" height="96" /></span>
				<div class="about">
					<h1
						${needsMoreFonts(name) && html` class="other-script"`}
						${language !== null && html` lang="${language}"`}
					>
						<bdi>${name}</bdi>
					</h1>
					${summary !== null && html`<p class="summary" dir="auto">${summary}</p>`}
					${facts.length > 0 && html`<p class="quiet">${facts.join(", ")}</p>`}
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
			<div class="pair">${links(community.links)} ${topics(community)}</div>
			${community.mentioned.length > 0 && wall(posters(community.mentioned, Math.floor(now / 86_400)))}
			${creditLines(community.credits)} ${badge !== undefined && badgePanel(badge)}
			<p class="panel">
				Is something wrong here?
				<a href="${reportAddress(community)}" rel="nofollow">Report this listing</a>.
			</p>`,
	});
}
