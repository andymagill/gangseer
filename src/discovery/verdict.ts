import { addressKey } from "../address.ts";
import type { FilterSettings } from "../settings.ts";
import type { Signs, Step } from "./signs.ts";

/** The lead's own page, and at most two more. */
export const mostPages = 3;

/** Why, in a fixed word that is stored. src/review/filter.ts has a sentence for each. */
export type Reason =
	// Keep
	| "active"
	| "event"
	| "counted"
	// Drop
	| "quiet"
	| "no-event"
	| "no-forum"
	// Unsure, so a person looks.
	| "undated"
	| "unreadable"
	| "elsewhere"
	| "moved"
	| "refused"
	| "failed";

export interface Verdict {
	verdict: "keep" | "drop" | "unsure";
	reason: Reason;
}

/** What the crawler remembers between two pages of one lead. It holds no text from a page. */
export interface Found {
	/** How many pages were opened. */
	pages: number;
	/** Their addresses, cleaned up, before and after redirects. */
	opened: Array<string>;
	/** What the page that is opened next should show. The lead's own page has none. */
	step?: Step;
	/** Pages that are known and not opened. */
	steps: Array<Step>;
	hasForum?: boolean;
	/** Set once a page showed that too little happens in the forum. */
	isQuiet?: boolean;
	comments?: "quiet" | "unknown";
	hasEvents?: boolean;
	/** Set once a front page or a page with events had dates of events, all of them long ago. */
	eventsAreOld?: boolean;
	sawFront?: boolean;
	isElsewhere?: boolean;
	/** The latest activity seen, in Unix seconds. */
	latestAt?: number;
}

const daySeconds = 86_400;

function remember(found: Found, dates: Array<number>, now: number): void {
	const past = dates.filter((date) => date <= now);
	if (past.length > 0) {
		found.latestAt = Math.max(found.latestAt ?? 0, ...past);
	}
}

/** Takes in a list of posts or comments. */
export function addDates(
	found: Found,
	dates: Array<number>,
	isFeed: boolean,
	limits: FilterSettings,
	now: number,
): Verdict | undefined {
	const since = now - limits.filter_active_within_days * daySeconds;
	remember(found, dates, now);
	const recent = dates.filter((date) => date >= since).length;
	if (recent >= limits.filter_min_active) {
		return { verdict: "keep", reason: "active" };
	}
	// A short list with nothing old on it may have left out more that is recent.
	const reachesBack = recent < dates.length;
	if (found.step?.as === "comments") {
		found.comments = reachesBack || (isFeed && dates.length === 0) ? "quiet" : "unknown";
	} else if (reachesBack && found.step?.sure === true) {
		found.isQuiet = true;
	}
	return undefined;
}

/** Takes in a page that isn't a list. */
export function addSigns(
	found: Found,
	signs: Signs,
	limits: FilterSettings,
	now: number,
): Verdict | undefined {
	const since = now - limits.filter_active_within_days * daySeconds;
	const { step } = found;
	remember(found, signs.activeAt, now);
	const recent = signs.activeAt.filter((date) => date >= since).length;
	if (recent >= limits.filter_min_active) {
		return { verdict: "keep", reason: "active" };
	}
	const eventSince = now - limits.filter_event_within_days * daySeconds;
	if (signs.eventsAt.some((date) => date >= eventSince)) {
		return { verdict: "keep", reason: "event" };
	}
	if (!signs.isForum && !signs.isReadable) {
		return { verdict: "unsure", reason: "unreadable" };
	}
	found.hasEvents ||= signs.hasEvents;
	if (signs.eventsAt.length > 0 && (signs.isFront || step?.as === "events")) {
		found.eventsAreOld = true;
	}
	found.sawFront ||= signs.isFront;
	found.isElsewhere ||= signs.isElsewhere;
	// A page that is called a forum but looks like none that we know is one we can't read.
	found.hasForum ||= signs.isForum || (step?.as === "forum" && step.sure);
	if (signs.isDatedIndex && signs.activeAt.length > 0 && recent === 0) {
		found.isQuiet = true;
	}
	if (!signs.isForum && signs.hasComments) {
		found.comments ??= "unknown";
	}
	const known = new Set([...found.opened, ...found.steps.map(({ url }) => addressKey(url))]);
	found.steps.push(
		...signs.steps.filter(
			({ as, url }) =>
				!known.has(addressKey(url)) && !(as === "front" && found.steps.some((s) => s.as === as)),
		),
	);
	return undefined;
}

/** Lower comes first. Undefined when the page can't change the verdict. */
function rank({ as, sure }: Step, found: Found): number | undefined {
	switch (as) {
		case "front": {
			const isNeeded = found.sawFront !== true && (found.hasForum !== true || found.hasEvents);
			// An old event on a page of its own says nothing about later ones.
			return isNeeded === true ? (found.hasEvents === true ? 0 : 5) : undefined;
		}
		case "posts":
			return found.isQuiet === true && found.pages > 1 ? undefined : sure ? 1 : 3;
		case "forum":
			return found.isQuiet === true && found.pages > 1 ? undefined : sure ? 2 : 4;
		case "comments":
			return found.comments === "quiet" ? undefined : 6;
		default:
			return found.hasEvents === true && found.eventsAreOld !== true ? 2.5 : undefined;
	}
}

/** The pages that could still save the lead, the most telling one first. */
export function stepsLeft(found: Found): Array<Step> {
	return found.steps
		.flatMap((step) => {
			const place = rank(step, found);
			return place === undefined || found.opened.includes(addressKey(step.url) ?? "")
				? []
				: [{ step, place }];
		})
		.toSorted((a, b) => a.place - b.place)
		.map(({ step }) => step);
}

/**
 * The verdict when no more pages are opened and none showed enough activity. A lead is only dropped
 * for what was seen. Whatever is missing, unreadable or still unopened leaves it to a person.
 */
export function conclude(found: Found): Verdict {
	const undated: Verdict = { verdict: "unsure", reason: "undated" };
	if (found.isElsewhere === true) {
		return { verdict: "unsure", reason: "elsewhere" };
	}
	const left = stepsLeft(found);
	const forumIsOpen =
		found.isQuiet !== true && (found.hasForum === true || left.some(({ as }) => as === "forum"));
	if (forumIsOpen || found.comments === "unknown") {
		return undated;
	}
	if (found.hasEvents === true) {
		return found.eventsAreOld === true ? { verdict: "drop", reason: "no-event" } : undated;
	}
	if (found.isQuiet === true) {
		return { verdict: "drop", reason: "quiet" };
	}
	return found.sawFront === true && left.length === 0
		? { verdict: "drop", reason: "no-forum" }
		: undated;
}
