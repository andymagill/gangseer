import { communityAddress } from "../communities/filters.ts";
import { dayRange, wholeNumber } from "../communities/format.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import type { HeldChange } from "./holds.ts";
import {
	anyNeedMoreFonts,
	date,
	delay,
	forWhat,
	outside,
	pages,
	shell,
	title as heading,
} from "./pages.ts";
import type { Waiting } from "./queue.ts";
import { pageSize } from "./queue.ts";

/** What changed, in numbers, and which boards that affects. */
function whatChanged({ change, day, was, became }: HeldChange): Html {
	return change === "founded"
		? html`<p>
				<strong>Its site says that it began in ${became}.</strong> Before, that was ${was}. We
				noticed on ${dayRange(day, day)}. This is about the board Longest running.
			</p>`
		: html`<p>
				<strong>${wholeNumber.format(became)} new posts in a week.</strong> A usual week before that
				had ${wholeNumber.format(was)}. It began in the week of ${dayRange(day, day + 6)}. This is
				about the boards Liveliest, Hidden gems and Growing.
			</p>`;
}

function item(held: HeldChange): Html {
	const what = forWhat(held.name, held.url);
	return html`<li class="review-item">
		${heading(held.name, held.language)} ${whatChanged(held)}
		${
			held.decision !== null &&
			held.decided_at !== null &&
			html`<p>
				<strong>${held.decision === "real" ? "Real" : "Kept off"}</strong>, decided on
				${date(held.decided_at)}
			</p>`
		}
		<p class="quiet">
			<a href="${communityAddress(held.slug ?? held.community_id)}">See its page</a
			>${held.url !== null && html`, or its site: ${outside(held.url)}`}
		</p>
		${
			(held.decision === null || held.matters === 1) &&
			html`<form class="review-actions" method="post" action="/review/boards">
				<input type="hidden" name="hold" value="${held.id}" />
				${
					held.decision === null
						? html`<button class="button" name="decision" value="real">It is real${what}</button>
								<button class="button" name="decision" value="not-real">Keep it off${what}</button>`
						: html`<button class="button" name="decision" value="undo">Undo${what}</button>`
				}
			</form>`
		}
	</li>`;
}

/** Unusual changes on the leaderboards: those that wait, and the latest decisions. */
export function holdsPage(
	held: Array<HeldChange>,
	decided: Array<HeldChange>,
	waiting: Waiting,
	page: number,
	notice?: string,
): string {
	return shell({
		tab: "/review/boards",
		title: "Unusual changes",
		lead: html`An unusual change keeps a community off the boards that it affects until you decide.
		If it is real, the community is ranked. If you keep it off, or don't decide, it comes back once
		the numbers no longer include the change. The rest of the site isn't affected. ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts([...held, ...decided].map(({ name }) => name)),
		content: html`<section class="panel" aria-labelledby="held">
				<h2 id="held">Waiting, oldest first</h2>
				${held.length === 0 && html`<p>No unusual changes are waiting.</p>`}
				<ul>
					${held.map((change) => item(change))}
				</ul>
			</section>
			${pages("/review/boards", page, page * pageSize < (waiting.held ?? 0))}
			${
				page === 1 &&
				decided.length > 0 &&
				html`<section class="panel" aria-labelledby="decided">
					<h2 id="decided">Latest decisions</h2>
					<ul>
						${decided.map((change) => item(change))}
					</ul>
				</section>`
			}`,
	});
}
