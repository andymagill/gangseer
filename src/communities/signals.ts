// Turns post totals into signals and a status. Nothing here reads the database, so that a job that
// goes through every community can use it too. docs/spec.md says what each signal means.
import type { StatusSettings } from "../settings.ts";
import type { Average, Reading } from "./readings.ts";
import { chartWeeks, totalHeldUntil, totalOn, upToCheck } from "./readings.ts";

export const statuses = ["growing", "steady", "active", "quiet", "dormant", "archived"] as const;
export type Status = (typeof statuses)[number];

/** Days in each of the two periods that the trend compares. */
const trendDays = 28;

/** Intensity is posts in this many days for this many members, so that most are easy to read. */
const intensityDays = 30;
const intensityMembers = 100;

/** The stored numbers of a community that the signals start from. */
export interface Counted {
	members: number | null;
	posts_total: number | null;
	last_post_day: number | null;
	last_checked_at: number | null;
}

/** Days without a post, up to the latest check. The two differ when the exact day isn't known. */
export interface Freshness {
	least: number;
	most: number;
}

export interface Steadiness {
	/** Weeks that certainly had a new post. */
	least: number;
	/** Weeks that can have had one. */
	most: number;
	first: number;
	last: number;
}

export interface Trend {
	/** Posts in the latest four weeks, and in the four before. */
	recent: number;
	before: number;
	first: number;
	last: number;
}

/** Each is null when the readings can't show it. */
export interface Signals {
	freshness: Freshness | null;
	/** Posts a month for every 100 members. */
	intensity: number | null;
	steadiness: Steadiness | null;
	trend: Trend | null;
	/** The most posts that the latest four weeks can have had, which can be known without a trend. */
	recentAtMost: number | null;
	/** The day of the latest known total, which can be older than the latest check. */
	totalsUntil: number | null;
}

interface Step {
	from: Reading;
	to: Reading;
	posts: number;
}

/** Each reading next to the one before. */
function steps(readings: Array<Reading>): Array<Step> {
	return readings.slice(1).flatMap((to, index) => {
		const from = readings[index];
		return from === undefined ? [] : [{ from, to, posts: to.posts_total - from.posts_total }];
	});
}

function freshnessOf(community: Counted, readings: Array<Reading>): Freshness | null {
	if (community.last_checked_at === null) {
		return null;
	}
	const checked = Math.floor(community.last_checked_at / 86_400);
	const between = (first: number, last: number): Freshness => ({
		least: Math.max(0, checked - last),
		most: Math.max(0, checked - first),
	});
	const { last_post_day: seen } = community;
	const rise = steps(readings).findLast(({ posts }) => posts > 0);
	// The total also counts posts in hidden sections, which can be later than the last one in sight.
	if (seen !== null && seen <= checked && (rise === undefined || rise.from.day <= seen)) {
		return between(seen, seen);
	}
	if (rise !== undefined) {
		// Without a total at the latest check, there can have been more posts since.
		return between(rise.from.day, community.posts_total === null ? checked : rise.to.day);
	}
	const first = readings[0];
	return first === undefined || community.posts_total === null
		? null
		: between(-Infinity, first.day);
}

/**
 * In how many of the last eight full weeks there were new posts. Weeks are the ones that old
 * readings are thinned to, so thinning doesn't change the answer.
 */
function steadinessOf(readings: Array<Reading>): Steadiness | null {
	const start = readings[0];
	const end = readings.at(-1);
	if (start === undefined || end === undefined) {
		return null;
	}
	const lastWeek = Math.floor((end.day + 1) / 7) - 1;
	const firstWeek = lastWeek - chartWeeks + 1;
	if (start.day > firstWeek * 7) {
		return null;
	}
	const inside = (week: number): boolean => week >= firstWeek && week <= lastWeek;

	// A new total counts for the week it was seen in. After a week or more without a reading, the
	// posts can be from any week since.
	const certain = new Set<number>();
	const spread: Array<{ weeks: Array<number>; posts: number }> = [];
	for (const { from, to, posts } of steps(readings)) {
		if (posts === 0) {
			continue;
		}
		const week = Math.floor(to.day / 7);
		const after = Math.min(Math.floor(from.day / 7) + 1, week);
		if (after === week && posts > 0) {
			certain.add(week);
		} else {
			spread.push({ weeks: Array.from({ length: week - after + 1 }, (_, n) => after + n), posts });
		}
	}
	let least = [...certain].filter((week) => inside(week)).length;
	let most = least;
	for (const { weeks, posts } of spread) {
		const open = weeks.filter((week) => inside(week) && !certain.has(week));
		// When the total fell, any number of posts can have been added and deleted.
		most += posts > 0 ? Math.min(open.length, posts) : open.length;
		least += posts > 0 && open.length === weeks.length ? 1 : 0;
	}
	return { least, most, first: firstWeek * 7, last: lastWeek * 7 + 6 };
}

/** Compares the latest four weeks with the four before, and finds the most posts in the latest. */
function trendOf(readings: Array<Reading>): Pick<Signals, "trend" | "recentAtMost"> {
	const end = readings.at(-1);
	if (end === undefined) {
		return { trend: null, recentAtMost: null };
	}
	const middle = end.day - trendDays;
	const first = middle - trendDays;
	// A falling total means posts were deleted, so it can't be compared with earlier ones.
	const fellAfter = (day: number): boolean =>
		steps(readings).some(({ to, posts }) => posts < 0 && to.day > day);

	const earlier = readings.findLast(({ day }) => day <= middle);
	const recentAtMost =
		earlier === undefined || fellAfter(middle) ? null : end.posts_total - earlier.posts_total;

	const atFirst = totalOn(first, readings);
	const atMiddle = totalOn(middle, readings);
	const trend =
		atFirst === null || atMiddle === null || fellAfter(first)
			? null
			: { recent: end.posts_total - atMiddle, before: atMiddle - atFirst, first, last: end.day };
	return { trend, recentAtMost };
}

/** The signals of a measured community. Its readings are the post totals, oldest first. */
export function calculateSignals(
	community: Counted,
	readings: Array<Reading>,
	average: Average | null,
): Signals {
	const { members } = community;
	const known = upToCheck(readings, totalHeldUntil(community));
	return {
		freshness: freshnessOf(community, known),
		intensity:
			average === null || members === null || members === 0
				? null
				: (average.postsPerDay * intensityDays * intensityMembers) / members,
		steadiness: steadinessOf(known),
		...trendOf(known),
		totalsUntil: known.at(-1)?.day ?? null,
	};
}

function isGrowing({ trend, recentAtMost }: Signals, settings: StatusSettings): boolean | null {
	// Going from one post to two is no growth. This also settles it for quiet communities, whose
	// readings are often too far apart for a trend.
	if (recentAtMost !== null && recentAtMost < settings.status_growing_posts) {
		return false;
	}
	return trend === null
		? null
		: trend.recent >= settings.status_growing_posts &&
				trend.recent * 100 >= trend.before * (100 + settings.status_growing_percent);
}

/**
 * The status that sums up the signals. While the readings leave room for more than one answer, a
 * recent post is enough for "active", because some forums never show the totals that the others
 * need. Null when no status is known: without the private settings or a recent check, or when the
 * latest post isn't known to be recent either.
 */
export function findStatus(
	signals: Signals,
	checkedAt: number | null,
	today: number,
	settings: StatusSettings | undefined,
): Status | null {
	const { freshness, steadiness, totalsUntil } = signals;
	if (settings === undefined || checkedAt === null || freshness === null) {
		return null;
	}
	const isRecent = (day: number): boolean => today - day <= settings.status_checked_within_days;
	const checked = Math.floor(checkedAt / 86_400);
	if (!isRecent(checked)) {
		return null;
	}
	if (freshness.least >= settings.status_archived_after_days) {
		return "archived";
	}
	if (freshness.least >= settings.status_dormant_after_days) {
		return freshness.most < settings.status_archived_after_days ? "dormant" : null;
	}
	if (freshness.most >= settings.status_dormant_after_days) {
		return null;
	}

	// The freshness ends at the latest check, and there may have been no post since.
	const unsure =
		freshness.most + today - checked <= settings.status_active_within_days ? "active" : null;
	const growing = isGrowing(signals, settings);
	if (growing === null || steadiness === null || totalsUntil === null || !isRecent(totalsUntil)) {
		return unsure;
	}
	if (growing) {
		return "growing";
	}
	if (steadiness.least >= settings.status_steady_weeks) {
		return "steady";
	}
	return steadiness.most < settings.status_steady_weeks ? "quiet" : unsure;
}
