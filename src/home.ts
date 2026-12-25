import { html } from "./html.ts";
import { kinds, secondHand } from "./kinds.ts";
import { layout } from "./layout.ts";

/** Open to crawlers, so it must never show community names, counts or rankings. */
export function homePage(): string {
	return layout({
		title: "Gangseer",
		description:
			"Gangseer finds and tracks online gaming communities that the big platforms overlook.",
		content: html`<section class="panel intro">
				<h1>Find your gang</h1>
				<p>
					Gangseer finds and tracks online gaming communities that the big platforms overlook: genre
					and retro forums, regional and language groups, web-game communities, clans and LAN
					groups.
				</p>
				<p><a class="button main-button" href="/communities">See all communities</a></p>
				<p>Know one that we're missing? <a href="/submit">Suggest a community</a>.</p>
			</section>
			<nav class="panel" aria-labelledby="kinds">
				<h2 id="kinds">Kinds of group</h2>
				<ul class="kinds">
					${kinds.map(
						(kind) =>
							html`<li>
								<a href="/communities?type=${kind.type}" data-kind="${kind.type}"
									><img src="${kind.icon}" alt="" width="32" height="32" />${kind.label}</a
								>
							</li>`,
					)}
					<li>
						<a href="${secondHand.address}" data-kind="second-hand"
							><img src="${secondHand.icon}" alt="" width="32" height="32" />${secondHand.label}</a
						>
					</li>
				</ul>
				<p class="more">
					New to this? Read about the <a href="/types">types of community</a>,
					<a href="/genres">genres</a> and <a href="/languages">languages</a>.
				</p>
			</nav>`,
	});
}
