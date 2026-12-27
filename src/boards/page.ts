import { creditLines } from "../communities/credits.ts";
import {
	dayRange,
	daysAgo,
	describe,
	languageNames,
	nameOf,
	needsMoreFonts,
	plural,
	rate,
} from "../communities/format.ts";
import { activityBar, chosen, listing } from "../communities/page.ts";
import { change, monthly } from "../communities/signals-page.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";
import { sidePanel } from "../side.ts";
import type { BoardName, BoardView } from "./boards.ts";
import { boardAddress, boards, explanation } from "./boards.ts";
import type { Board, Ranked } from "./query.ts";

function weeksLine({ steady_weeks: weeks }: Ranked): Html | false {
	return (
		weeks !== null &&
		html`<p class="quiet">
			New posts in ${weeks === 8 ? "each" : `at least ${weeks}`} of the last eight weeks
		</p>`
	);
}

/** The numbers that say why a community is on this board. Scores stay private. */
function reasons(board: BoardName, community: Ranked): Html {
	const { posts_recent: recent, posts_before: before } = community;
	switch (board) {
		case "liveliness":
			return html`${
				community.posts_per_day !== null &&
				html`<p><strong class="number">${rate(community.posts_per_day)}</strong> posts a day</p>
					${activityBar(community.posts_per_day)}`
			}
			${weeksLine(community)}`;
		case "hidden-gems":
			return html`${
				community.intensity !== null &&
				html`<p><strong class="number">${monthly(community.intensity)}</strong></p>
					<p>a month for every 100 members</p>`
			}
			${weeksLine(community)}`;
		case "growing":
			return html`${
				recent !== null &&
				before !== null &&
				html`<p><strong class="number">${change({ recent, before })}</strong></p>
					<p>
						${plural(Math.round(recent), "post", "posts")} in four weeks, after
						${plural(Math.round(before), "post", "posts")} in the four before
					</p>`
			}`;
		default:
			return html`<p>Since <strong class="number">${community.founded_year}</strong></p>`;
	}
}

function place(board: BoardName, community: Ranked, today: number): Html {
	const { rank, last_post_day: lastPostDay } = community;
	return listing(
		community,
		describe(community),
		html`<a class="slot rank${rank <= 3 && " rank-top"}" href="${explanation(board)}"
			><span class="sr-only">Rank </span>${rank}<span class="sr-only">: what it measures</span></a
		>`,
		html`<div class="activity">
			${reasons(board, community)}
			<p class="quiet">
				Last post: ${lastPostDay === null ? "Unknown" : daysAgo(today - lastPostDay)}
			</p>
		</div>`,
	);
}

const needs: Record<BoardName, string> = {
	liveliness:
		"It takes about nine weeks of our own readings before a community can be ranked here.",
	"hidden-gems":
		"It takes about nine weeks of our own readings before a community can be ranked here, and it has to show how many members it has.",
	growing: "It takes about nine weeks of our own readings to tell whether a community is growing.",
	"longest-running":
		"A community can be ranked here when its site says in which year it began, and we know that it is still in use.",
};

/** What the board is limited to, in words. */
function limitOf(view: BoardView, { tag }: Board): string | undefined {
	return view.language === undefined ? tag?.label : nameOf(languageNames, view.language);
}

function tooFew(view: BoardView, limit: string | undefined): Html {
	return html`<h2 id="ranking">Too few to rank yet</h2>
		<p>
			${
				limit === undefined
					? "We don't know enough about enough communities for this board. A ranking of only a few would say little, so we wait."
					: html`Too few communities with the limit “<bdi>${limit}</bdi>” can be ranked on this
						board.`
			}
		</p>
		<p>${needs[view.board]}</p>
		<ul class="ways-out">
			${limit !== undefined && html`<li><a href="${boardAddress({ board: view.board })}">See the whole board</a></li>`}
			<li><a href="/communities">See all communities</a></li>
		</ul>`;
}

function choices(items: Array<{ label: string; address: string }>): Html {
	return html`<ul class="tags">
		${items.map(({ label, address }) => html`<li><a class="tag" href="${address}">${label}</a></li>`)}
	</ul>`;
}

/** The other boards, and the languages and tags that this one can be limited to. */
function boardLinks(view: BoardView, board: Board, limit: string | undefined): Html {
	const languages = board.languages
		.map((language) => ({ language, label: nameOf(languageNames, language) }))
		.filter(({ language }) => language !== view.language)
		.toSorted((a, b) => a.label.localeCompare(b.label, "en"));
	const tags = board.tags.filter(({ tag }) => tag !== board.tag?.tag);
	const groups = [...new Set(tags.map(({ group }) => group))];
	const links = html`<nav class="tag-links" aria-label="Leaderboards">
		<ul class="switch">
			${boards.map(
				({ board: name, label }) =>
					html`<li>
						<a
							href="${boardAddress({ ...view, board: name })}"
							${name === view.board && html` aria-current="page"`}
							>${label}</a
						>
					</li>`,
			)}
		</ul>
		${
			limit !== undefined &&
			html`<h3>Chosen</h3>
				<ul class="tags chosen">
					${chosen(limit, boardAddress({ board: view.board }))}
				</ul>`
		}
		${(languages.length > 0 || groups.length > 0) && html`<p class="quiet">Limit it to one language or tag.</p>`}
		${
			languages.length > 0 &&
			html`<h3>Language</h3>
				${choices(languages.map(({ language, label }) => ({ label, address: boardAddress({ board: view.board, language }) })))}`
		}
		${groups.map(
			(group) =>
				html`<h3>${group}</h3>
					${choices(
						tags
							.filter((tag) => tag.group === group)
							.map(({ tag, label }) => ({
								label,
								address: boardAddress({ board: view.board, tag }),
							})),
					)}`,
		)}
	</nav>`;
	return sidePanel("Leaderboards", limit === undefined ? 0 : 1, links);
}

export function boardPage(view: BoardView, board: Board, today: number): string {
	const { title, text } = boards.find((known) => known.board === view.board) ?? boards[0];
	const limit = limitOf(view, board);
	const { ranked, day } = board;
	return layout({
		title: `${limit === undefined ? "" : `${limit} - `}${title} - Gangseer`,
		moreFonts: ranked.some(({ name, summary }) => needsMoreFonts(name + (summary ?? ""))),
		hasList: true,
		content: html`<div class="columns">
			${boardLinks(view, board, limit)}
			<div class="results">
				<section class="panel intro">
					<h1>${title}</h1>
					<p>${text}</p>
					<p><a href="${explanation(view.board)}">What this board measures</a></p>
				</section>
				<section class="panel" aria-labelledby="ranking">
					${
						day === null
							? tooFew(view, limit)
							: html`<h2 id="ranking">
										${limit === undefined ? `Top ${ranked.length}` : html`Top ${ranked.length}: <bdi>${limit}</bdi>`}
									</h2>
									<p class="quiet">Worked out once a day, last on ${dayRange(day, day)}</p>
									<ol class="communities">
										${ranked.map((community) => place(view.board, community, today))}
									</ol>`
					}
				</section>
				${creditLines(board.credits)}
			</div>
		</div>`,
	});
}
