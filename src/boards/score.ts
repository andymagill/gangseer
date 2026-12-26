// Turns the signals of a community into a score for each board. Nothing here reads the database.
import type { Signals, Status } from "../communities/signals.ts";
import type { BoardSettings, StatusSettings } from "../settings.ts";

/** What is known about one community. */
export interface Known {
	signals: Signals;
	status: Status | null;
	postsPerDay: number | null;
	members: number | null;
	/** How many listed communities link to it, as far as we have seen. */
	reach: number;
	foundedYear: number | null;
	lastCheckedAt: number | null;
}

/** Null means that it isn't on the board: it doesn't belong there, or we don't know enough. */
export interface Scores {
	liveliness: number | null;
	hiddenGems: number | null;
	growing: number | null;
	/** The founding year. */
	longestRunning: number | null;
}

/** The steadiness covers this many weeks. */
const steadyWeeks = 8;

/**
 * A scale where each step takes twice as much as the one before, so that ten times as many posts
 * don't count ten times as much. It is 1 after this many doublings. It has no end, because the
 * busiest communities would all share the first rank otherwise.
 */
function scale(value: number, doublings: number): number {
	return Math.log2(value + 1) / doublings;
}

/** Adds up the parts. Null when one that counts is unknown, because unknown is not zero. */
function weigh(parts: Array<[weight: number, value: number | null]>): number | null {
	let sum = 0;
	for (const [weight, value] of parts) {
		if (weight > 0) {
			if (value === null) {
				return null;
			}
			sum += weight * value;
		}
	}
	return sum;
}

/** In use, and checked recently enough to say so. */
function isInUse(
	{ signals: { freshness }, lastCheckedAt }: Known,
	limits: StatusSettings,
	today: number,
): boolean {
	return (
		freshness !== null &&
		lastCheckedAt !== null &&
		today - Math.floor(lastCheckedAt / 86_400) <= limits.status_checked_within_days &&
		freshness.most < limits.status_dormant_after_days
	);
}

/** Scores a community. A status also says that the readings are recent and close enough together. */
export function scoreCommunity(
	known: Known,
	settings: BoardSettings,
	limits: StatusSettings,
	today: number,
): Scores {
	const { signals, status, postsPerDay, members, reach, foundedYear } = known;
	const { trend, steadiness, intensity } = signals;
	const none = { liveliness: null, hiddenGems: null, growing: null };
	const longestRunning = isInUse(known, limits, today) ? foundedYear : null;
	if (
		(status !== "growing" && status !== "steady") ||
		trend === null ||
		steadiness === null ||
		postsPerDay === null ||
		trend.recent < settings.board_min_posts
	) {
		return { ...none, longestRunning };
	}

	const steady = steadiness.least / steadyWeeks;
	// About a thousand posts a month for every 100 members makes 1.
	const intense = intensity === null ? null : scale(intensity, 10);
	const isGem =
		members !== null &&
		members <= settings.board_gems_most_members &&
		reach <= settings.board_gems_most_reach;
	const start = settings.board_growing_start_posts;
	return {
		liveliness: weigh([
			// As on the activity bar, 255 posts a day make 1.
			[settings.board_liveliness_posts_weight, scale(postsPerDay, 8)],
			[settings.board_liveliness_intensity_weight, intense],
			[settings.board_liveliness_steadiness_weight, steady],
		]),
		hiddenGems: isGem
			? weigh([
					[settings.board_gems_intensity_weight, intense],
					[settings.board_gems_steadiness_weight, steady],
				])
			: null,
		// The same number added to both sides keeps going from two posts to twenty off the top.
		growing: status === "growing" ? (trend.recent + start) / (trend.before + start) : null,
		longestRunning,
	};
}
