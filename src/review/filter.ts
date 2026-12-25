import { plural } from "../communities/format.ts";
import { isFiltered, limitsText } from "../discovery/looks.ts";
import type { Reason, Verdict } from "../discovery/verdict.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { readFilterSettings } from "../settings.ts";
import { pageSize } from "./queue.ts";

/** Why the filter left a find out, or didn't. */
export const reasons: Record<Reason, string> = {
	active: "it has enough recent activity",
	event: "it has a recent or coming event",
	quiet: "its forum has too little recent activity",
	"no-event": "its latest event is long ago",
	"no-forum": "it is a website with no forum and no active comments",
	undated: "it shows too little to tell how active it is",
	unreadable: "its page could not be read",
	elsewhere: "its forum is on another site",
	moved: "its address leads to another site",
	refused: "the site refused the visit",
	failed: "the site did not answer properly",
};

const drops = new Set<Reason>(["quiet", "no-event", "no-forum"]);
const keeps = new Set<Reason>(["active", "event"]);

/**
 * What the filter made of a find that is decided. Before that, the queue shows nothing about it,
 * because knowing the verdict would influence the person whom it is compared with.
 */
export function madeByFilter(made: {
	filter_reason: Reason | null;
	is_check: number | null;
}): Html | false {
	const { filter_reason: reason } = made;
	if (reason === null) {
		return false;
	}
	const verdict = drops.has(reason)
		? "leave it out"
		: keeps.has(reason)
			? "keep it"
			: "leave it to you";
	return html`<p class="quiet">
		The filter's verdict was to ${verdict}:
		${reasons[reason]}.${made.is_check === 1 && " You got it to check the filter."}
	</p>`;
}

export interface FilteredFind {
	id: number;
	url: string;
	name: string | null;
	source: string;
	reason: Reason;
	filtered_at: number;
	latest_day: number | null;
}

/** What the filter keeps out of the queue, latest first. */
export async function filteredFinds(db: D1Database, page: number): Promise<Array<FilteredFind>> {
	const { results } = await db
		.prepare(
			`SELECT find.id, find.url, find.name, sources.name AS source, reason, filtered_at, latest_day
			FROM looks JOIN candidates AS find ON find.id = candidate_id
			JOIN sources ON sources.id = find.source_id
			WHERE ${isFiltered} AND find.decision = 'pending'
			ORDER BY filtered_at DESC, find.id DESC LIMIT ? OFFSET ?`,
		)
		.bind(pageSize, (page - 1) * pageSize)
		.all<FilteredFind>();
	return results;
}

/** Decisions about finds with the same verdict. */
export interface Compared {
	verdict: Verdict["verdict"];
	reason: Reason;
	is_check: number;
	approved: number;
	parked: number;
	turned_down: number;
}

export interface Comparison {
	state: "unset" | "trial" | "on";
	counts: Array<Compared>;
}

/**
 * Compares the verdicts with what a person decided without seeing them. Only verdicts by the
 * thresholds in use count, so that a change always starts a fresh sample. A find that
 * came back after a decision doesn't count, because its verdict was no secret by then.
 */
export async function compareFilter(db: D1Database): Promise<Comparison> {
	const settings = await readFilterSettings(db);
	if (settings === undefined) {
		return { state: "unset", counts: [] };
	}
	const { results } = await db
		.prepare(
			`SELECT verdict, reason, is_check, count(*) FILTER (WHERE decision = 'approved') AS approved,
				count(*) FILTER (WHERE decision = 'parked') AS parked,
				count(*) FILTER (WHERE decision IN ('rejected', 'adult')) AS turned_down
			FROM looks JOIN candidates ON candidates.id = candidate_id
			WHERE limits = ? AND (is_trial = 1 OR is_check = 1) AND restored_at IS NULL
				AND decision <> 'pending'
			GROUP BY verdict, reason, is_check ORDER BY verdict, reason`,
		)
		.bind(limitsText(settings))
		.all<Compared>();
	return { state: settings.isOn ? "on" : "trial", counts: results };
}

type Sums = Pick<Compared, "approved" | "parked" | "turned_down">;

function sum(counts: Array<Sums>): Sums {
	const add = (key: keyof Sums): number => counts.reduce((total, item) => total + item[key], 0);
	return { approved: add("approved"), parked: add("parked"), turned_down: add("turned_down") };
}

function decided({ approved, parked, turned_down: turnedDown }: Sums): string {
	return `${approved + parked + turnedDown} decided. You approved ${approved}, parked ${parked} and turned down ${turnedDown}.`;
}

const states = {
	unset:
		"The filter is off, because its thresholds are not all set. docs/setup.md lists them. Every find stays in the queue.",
	trial:
		"This is a trial run. The filter only notes its verdict about each find that it looks at, and every find stays in the queue.",
	on: "The filter is on. A small share of what it would leave out still comes to you as a check, without a mark.",
};

export function comparisonPanel({ state, counts }: Comparison): Html {
	const trial = counts.filter((item) => item.is_check === 0);
	const checks = counts.filter((item) => item.is_check === 1);
	const of = (verdict: Compared["verdict"]): Array<Compared> =>
		trial.filter((item) => item.verdict === verdict);
	const all = sum(trial);
	const lost = sum(of("drop"));
	const byReason = (items: Array<Compared>): Html | false =>
		items.length > 0 &&
		html`<ul class="bullets">
			${items.map((item) => html`<li>Because ${reasons[item.reason]}: ${decided(item)}</li>`)}
		</ul>`;
	return html`<section class="panel" aria-labelledby="comparison">
		<h2 id="comparison">How the filter compares with you</h2>
		<p>${states[state]}</p>
		${
			counts.length === 0
				? state !== "unset" &&
					html`<p>None of the finds it judged for a comparison has been decided yet.</p>`
				: html`${
						trial.length > 0 &&
						html`<h3>Trial run</h3>
							<p>
								Of the ${plural(all.approved, "find", "finds")} that you approved, the filter would
								have lost <strong>${lost.approved}</strong>. Of the
								${plural(all.parked, "find", "finds")} that you parked, it would have lost
								<strong>${lost.parked}</strong>.
							</p>
							<ul class="bullets">
								<li><strong>Would leave out:</strong> ${decided(lost)} ${byReason(of("drop"))}</li>
								<li><strong>Would keep:</strong> ${decided(sum(of("keep")))}</li>
								<li><strong>Could not tell:</strong> ${decided(sum(of("unsure")))}</li>
							</ul>`
					}
					${
						checks.length > 0 &&
						html`<h3>Checks since it was switched on</h3>
							<p><strong>Would have left out:</strong> ${decided(sum(checks))}</p>
							${byReason(checks)}`
					}`
		}
		<p class="quiet">
			This counts only finds that you decided without knowing the verdict, by the thresholds in use
			now. Changing a threshold starts a new comparison. Undone decisions don't count.
		</p>
	</section>`;
}
