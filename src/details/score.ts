import type { DetailSettings } from "../settings.ts";

/** The standard details, by their names in `detail_status`. */
export type Detail =
	| "address"
	| "type"
	| "language"
	| "region"
	| "activity"
	| "summary"
	| "games"
	| "links"
	| "founded";

/** What is known about one detail of a listing. Days are counted from the start of 1970. */
export interface DetailState {
	detail: Detail;
	known: boolean;
	/** Whether filling in may write it: it is empty, or it was filled in before. */
	fillable: boolean;
	/** A person set it, or decided that there is none. */
	corrected: boolean;
	/** For activity, the day of the latest reading. */
	confirmedDay: number | null;
	triedDay: number | null;
	failures: number;
}

export interface Listing {
	evidence: "measured" | "second-hand";
	details: Array<DetailState>;
}

export interface Score {
	/** From 0 to 1: the points of the details that are complete, out of all that count. */
	completeness: number;
	/** What to look for now: missing or outdated, and not left alone for a while. */
	wanted: Array<Detail>;
}

/** What the page of a second-hand group can show. The rest is never missing there. */
const secondHandDetails = new Set<Detail>([
	"address",
	"type",
	"language",
	"region",
	"summary",
	"games",
]);

function isComplete(state: DetailState, settings: DetailSettings, today: number): boolean {
	const { detail, known, fillable, corrected, confirmedDay } = state;
	if (corrected || !known) {
		return corrected;
	}
	if (detail === "activity") {
		return confirmedDay !== null && today - confirmedDay < settings.details_activity_days;
	}
	// What a person filled in doesn't go out of date by itself.
	return !fillable || confirmedDay === null || today - confirmedDay < settings.details_fresh_days;
}

/** Whether it is too soon to look again for something that couldn't be found. */
function isResting(state: DetailState, settings: DetailSettings, today: number): boolean {
	const { failures, triedDay } = state;
	const wait =
		failures < settings.details_tries ? settings.details_retry_days : settings.details_rest_days;
	return failures > 0 && triedDay !== null && today - triedDay < wait;
}

/** How complete a listing is, and which details to look for. Details without points don't count. */
export function score(listing: Listing, settings: DetailSettings, today: number): Score {
	const points: Record<Detail, number> = {
		address: settings.details_points_address,
		type: settings.details_points_type,
		language: settings.details_points_language,
		region: settings.details_points_region,
		activity: settings.details_points_activity,
		summary: settings.details_points_summary,
		games: settings.details_points_games,
		links: settings.details_points_links,
		founded: settings.details_points_founded,
	};
	const counted = listing.details.filter(
		({ detail }) =>
			points[detail] > 0 && (listing.evidence === "measured" || secondHandDetails.has(detail)),
	);
	const incomplete = counted.filter((state) => !isComplete(state, settings, today));
	const sum = (states: Array<DetailState>): number =>
		states.reduce((total, { detail }) => total + points[detail], 0);
	const all = sum(counted);
	return {
		completeness: all === 0 ? 1 : (all - sum(incomplete)) / all,
		wanted: incomplete
			.filter((state) => state.fillable && !isResting(state, settings, today))
			.map(({ detail }) => detail),
	};
}
