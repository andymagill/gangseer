import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { dayRange, plural, wholeNumber } from "./format.ts";
import type { Reading } from "./query.ts";
import { chartWeeks } from "./readings.ts";
import type { Signals, Status, Steadiness, Trend } from "./signals.ts";

const statusLabels: Record<Status, string> = {
	growing: "Growing",
	steady: "Steady",
	quiet: "Quiet",
	dormant: "Dormant",
	archived: "Archived",
};

/** Nothing until a status is known. The signals already say what the readings can't show yet. */
export function statusLine(status: Status | null): Html | false {
	return (
		status !== null &&
		html`<p class="status status-${status}">Status: <strong>${statusLabels[status]}</strong></p>`
	);
}

/** Stands in for every number of a community that has no reading yet. */
export function readingLine(reading: Exclude<Reading, "taken">): Html {
	return reading === "soon"
		? html`<p><strong>New here.</strong> First reading soon.</p>`
		: html`<p>No readings yet.</p>`;
}

function signal(label: string, value: string, note: string): Html {
	return html`<div class="stat">
		<dt>${label}</dt>
		<dd>
			<strong class="number">${value}</strong>
			<p class="quiet">${note}</p>
		</dd>
	</div>`;
}

function weeksWithPosts({ least, most }: Steadiness): string {
	if (least === 0 && most > 0) {
		return `Up to ${most} of ${chartWeeks} weeks`;
	}
	return `${least < most ? "At least " : ""}${least} of ${chartWeeks} weeks`;
}

export function change({ recent, before }: Pick<Trend, "recent" | "before">): string {
	if (before === 0) {
		return recent === 0 ? "No change" : "Up from none";
	}
	const percent = Math.round((recent / before - 1) * 100);
	return percent === 0
		? "No change"
		: `${percent > 0 ? "Up" : "Down"} ${wholeNumber.format(Math.abs(percent))}%`;
}

export function monthly(posts: number): string {
	return posts > 0 && posts < 1 ? "Under 1 post" : plural(Math.round(posts), "post", "posts");
}

function reachSignal(reach: number): Html {
	return signal(
		"Reach",
		reach === 0 ? "None found" : wholeNumber.format(reach),
		reach === 0
			? "We haven't seen a listed community link to it"
			: `Listed ${reach === 1 ? "community that links" : "communities that link"} to it`,
	);
}

/** The one signal that needs no reading. Nothing when no listed community links to it. */
export function reachPanel(reach: number): Html | false {
	return (
		reach > 0 &&
		html`<section class="panel" aria-labelledby="signals">
			<h2 id="signals">Signals</h2>
			<dl class="stats signals">${reachSignal(reach)}</dl>
		</section>`
	);
}

/** The signals that the other panels don't show. Recent posts and the last post are in the stats. */
export function signalsPanel(signals: Signals, reach: number): Html {
	const { trend, steadiness, intensity } = signals;
	const isWaiting = trend === null || steadiness === null;
	return html`<section class="panel" aria-labelledby="signals">
		<h2 id="signals">Signals</h2>
		<p>Worked out from our readings. <a href="/method#signals">What they mean</a></p>
		<dl class="stats signals">
			${
				trend !== null &&
				signal(
					"Trend",
					change(trend),
					`Four weeks compared with the four before, ${dayRange(trend.first, trend.last)}`,
				)
			}
			${
				steadiness !== null &&
				signal(
					"Steadiness",
					weeksWithPosts(steadiness),
					`Weeks with new posts, ${dayRange(steadiness.first, steadiness.last)}`,
				)
			}
			${
				intensity !== null &&
				signal(
					"Intensity",
					monthly(intensity),
					"A month for every 100 members, at the current pace",
				)
			}
			${reachSignal(reach)}
		</dl>
		${
			isWaiting &&
			html`<p class="quiet">
				${
					trend === null && steadiness === null
						? "Trend and steadiness need"
						: trend === null
							? "Trend needs"
							: "Steadiness needs"
				}
				post totals from about eight weeks.
			</p>`
		}
	</section>`;
}
