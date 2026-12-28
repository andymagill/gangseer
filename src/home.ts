import { needsMoreFonts } from "./communities/format.ts";
import { html } from "./html.ts";
import { layout } from "./layout.ts";
import type { StartTag } from "./starts.ts";
import { shopLinks, startsFrom } from "./starts.ts";

/**
 * Open to crawlers, so it must never show community names, counts or rankings. The one thing from
 * the database is which tags have the most listings, in order, without their numbers.
 */
export function homePage(biggest: Array<StartTag>): string {
	return layout({
		title: "Gangseer",
		description:
			"Gangseer finds and tracks online gaming communities that the big platforms overlook.",
		moreFonts: biggest.some(({ label }) => needsMoreFonts(label)),
		shops: shopLinks,
		content: html`<div class="home">
			<section class="panel intro">
				<h1>Find your gang</h1>
				<p>
					Gangseer finds and tracks online gaming communities that the big platforms overlook: genre
					and retro forums, regional and language groups, web-game communities, clans and people who
					meet to play in person.
				</p>
				<p><a class="button main-button" href="/communities">See all communities</a></p>
				<p>Know one that we're missing? <a href="/submit">Suggest a community</a>.</p>
			</section>
			<nav class="panel" aria-labelledby="starts">
				<h2 id="starts">Good places to start</h2>
				<ul class="kinds">
					${startsFrom(biggest).map(
						({ shop, address, icon, label }) =>
							html`<li>
								<a href="${address}" ${shop !== undefined && html`data-kind="${shop}"`}
									><img src="${icon}" alt="" width="32" height="32" /><bdi>${label}</bdi></a
								>
							</li>`,
					)}
				</ul>
				<p class="more">
					New to this? Read about the <a href="/types">types of community</a>,
					<a href="/genres">genres</a> and <a href="/languages">languages</a>.
				</p>
			</nav>
		</div>`,
	});
}
