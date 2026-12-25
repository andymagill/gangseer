import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { secondHand } from "../kinds.ts";
import { communityAddress } from "./filters.ts";
import { daysAgo, describe, needsMoreFonts } from "./format.ts";
import type { SecondHandGroup } from "./second-hand.ts";

/** A link to a community, by name. */
export function nameLink(group: { id: number; name: string; language: string | null }): Html {
	return html`<a
		href="${communityAddress(group.id)}"
		${group.language !== null && html` lang="${group.language}"`}
		><bdi>${group.name}</bdi></a
	>`;
}

function poster(group: SecondHandGroup, today: number): Html {
	const { heard } = group;
	return html`<li class="poster">
		<h3 ${needsMoreFonts(group.name) && html` class="other-script"`}>${nameLink(group)}</h3>
		${group.summary !== null && html`<p dir="auto">${group.summary}</p>`}
		<p>${describe(group).join(", ")}</p>
		<p class="heard">
			Heard from ${nameLink(heard)}${group.heardFromOthers && " and others"},
			${daysAgo(today - heard.day)}.
		</p>
	</li>`;
}

export function posters(groups: Array<SecondHandGroup>, today: number): Html {
	return html`<ul class="posters">
		${groups.map((group) => poster(group, today))}
	</ul>`;
}

export function postersNeedMoreFonts(groups: Array<SecondHandGroup>): boolean {
	return groups.some(({ name, summary, heard }) =>
		needsMoreFonts(name + (summary ?? "") + heard.name),
	);
}

/** The brick wall that sets second-hand groups apart from measured ones. */
export function wall(content: Html, extra: Html | false = false): Html {
	return html`<section class="wall" aria-labelledby="second-hand">
		<div class="wall-sign">
			<img src="${secondHand.icon}" alt="" width="48" height="48" />
			<div>
				<h2 id="second-hand">Word on the street</h2>
				<p>Second-hand: we have not seen these groups ourselves.</p>
			</div>
			${extra}
		</div>
		${content}
	</section>`;
}
