import { reportAddress } from "../forms/report.ts";
import { html } from "../html.ts";
import { secondHand } from "../kinds.ts";
import { layout } from "../layout.ts";
import { links, topics } from "./community-page.ts";
import { creditLines } from "./credits.ts";
import { daysAgo, describe, needsMoreFonts, webHost } from "./format.ts";
import { nameLink } from "./posters.ts";
import type { SecondHandDetails } from "./second-hand.ts";

/** The page of a group that we only know from mentions. It never shows numbers or a status. */
export function secondHandPage(group: SecondHandDetails, today: number): string {
	const { name, summary, language, url, mentions } = group;
	const facts = describe(group);
	const host = url === null ? null : webHost(url);
	const names = mentions.map((mention) => mention.name);
	return layout({
		title: `${name} - Gangseer`,
		moreFonts: needsMoreFonts(
			[name, summary, ...names, ...group.games, ...group.tags.map(({ label }) => label)].join(""),
		),
		content: html`<div class="wall">
				<section class="poster profile">
					<img src="${secondHand.icon}" alt="" width="96" height="96" />
					<div class="about">
						<h1
							${needsMoreFonts(name) && html` class="other-script"`}
							${language !== null && html` lang="${language}"`}
						>
							<bdi>${name}</bdi>
						</h1>
						<p><strong>Second-hand: we have not seen this group ourselves</strong></p>
						${summary !== null && html`<p class="summary" dir="auto">${summary}</p>`}
						${facts.length > 0 && html`<p>${facts.join(", ")}</p>`}
						${host === null && html`<p>We don't have a link to it.</p>`}
					</div>
					${
						host !== null &&
						html`<div>
							<a class="button main-button" href="${url}" rel="nofollow noopener"
								>Visit community</a
							>
							<p class="host">${host}</p>
						</div>`
					}
				</section>
			</div>
			<div class="pair">
				<section class="panel" aria-labelledby="mentions">
					<h2 id="mentions">Who mentioned it</h2>
					<ul class="links">
						${mentions.map(
							(mention) =>
								html`<li>
									${nameLink(mention)}
									<span class="quiet"
										>${mention.how === "link" ? "Linked to it" : "Named it"}, last seen
										${daysAgo(today - mention.day)}</span
									>
								</li>`,
						)}
					</ul>
				</section>
				${topics(group)}
			</div>
			${group.links.length > 1 && links(group.links)} ${creditLines(group.credits)}
			<p class="panel">
				Is something wrong here?
				<a href="${reportAddress(group)}" rel="nofollow">Report this listing</a>.
			</p>`,
	});
}
