import { dayRange } from "../communities/format.ts";
import { html } from "../html.ts";
import type { Comparison, FilteredFind } from "./filter.ts";
import { comparisonPanel } from "./filter.ts";
import { anyNeedMoreFonts, date, forWhat, outside, pages, shell, title } from "./pages.ts";
import { reasons } from "./reasons.ts";
import type { Waiting } from "./queue.ts";
import { pageSize } from "./queue.ts";

/** The finds that the filter left out, apart from the queue, each with a way back. */
export function filteredPage(
	finds: Array<FilteredFind>,
	comparison: Comparison,
	waiting: Waiting,
	page: number,
	notice?: string,
): string {
	return shell({
		tab: "/review/filtered",
		title: "Filtered finds",
		lead: html`These left the queue without a decision, and are never deleted. One that you restore
		goes back to the queue, and the filter leaves it alone from then on.`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts(finds.map(({ name }) => name)),
		content: html`${page === 1 && comparisonPanel(comparison)}
			<section class="panel" aria-labelledby="filtered">
				<h2 id="filtered">Latest first</h2>
				${finds.length === 0 && html`<p>No finds are filtered out.</p>`}
				<ul>
					${finds.map(
						(find) =>
							html`<li class="review-item">
								${title(find.name)}
								<p>${outside(find.url)}</p>
								<p>
									<strong>Left out</strong> on ${date(find.filtered_at)}, because
									${reasons[find.reason]}.
									${find.latest_day !== null && `The latest activity we saw was on ${dayRange(find.latest_day, find.latest_day)}.`}
								</p>
								<p class="quiet">From ${find.source}</p>
								<form class="review-actions" method="post" action="/review/filtered">
									<button class="button" name="restore" value="${find.id}">
										Restore${forWhat(find.name, find.url)}
									</button>
								</form>
							</li>`,
					)}
				</ul>
			</section>
			${pages("/review/filtered", page, page * pageSize < waiting.filtered)}`,
	});
}
