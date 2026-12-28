import { communityAddress } from "../communities/filters.ts";
import { dayRange, plural } from "../communities/format.ts";
import type { Hit } from "../discovery/backing.ts";
import type { LeadMention } from "../discovery/mentions.ts";
import type { Unopened } from "../discovery/unopened.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import type { Find } from "./queue.ts";

const reasons: Record<Unopened, string> = {
	platform: "It is on a platform that we link to but never open.",
	robots: "Its robots.txt keeps our crawler out.",
	login: "It needs a login.",
	"bot-check": "It has a bot check, where our crawler stops.",
	refused: "It refused our crawler.",
};

function onDay(day: number): Html {
	return html`<time datetime="${new Date(day * 86_400_000).toISOString().slice(0, 10)}"
		>${dayRange(day, day)}</time
	>`;
}

function mention({ id, slug, name, language, day }: LeadMention): Html {
	return html`<li>
		<a href="${communityAddress(slug ?? id)}"
			><bdi ${language !== null && html` lang="${language}"`}>${name}</bdi></a
		>, last seen ${onDay(day)}
	</li>`;
}

function hit({ source, day }: Hit, index: number): Html {
	return html`${index > 0 && ", "}<bdi>${source}</bdi> (last ${onDay(day)})`;
}

/**
 * How well a find is backed from outside its own site, once more than its first source backs it:
 * how many separate sites link to it, and which other sources found it too.
 */
export function backingPanel({ backing: { sites, sources, hits } }: Find): Html | false {
	if (sites + sources < 2) {
		return false;
	}
	const parts = [
		sites > 0 && `linked from ${plural(sites, "site", "separate sites")}`,
		sources > 0 && `found by ${plural(sources, "directory or search", "directories and searches")}`,
	].filter((part) => part !== false);
	const said = parts.join(", ");
	return html`<p>
		<strong>Backing:</strong> ${said.charAt(0).toUpperCase() + said.slice(1)}.
		${hits.length > 0 && html`Also found by ${hits.map((one, index) => hit(one, index))}.`}
	</p>`;
}

/** Which approved communities link to a find, and whether we could open it ourselves. */
export function mentionPanel({ unopened, mentions: { shown, total } }: Find): Html {
	return html`${unopened !== null && html`<p><strong>Possible second-hand listing.</strong> ${reasons[unopened]}</p>`}
	${
		total > 0 &&
		html`<div>
			<h4>Linked from</h4>
			<ul class="bullets">
				${shown.map((from) => mention(from))}
				${total > shown.length && html`<li>And ${total - shown.length} more</li>`}
			</ul>
		</div>`
	}`;
}
