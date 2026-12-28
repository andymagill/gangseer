// What the stored post totals show. Nothing here reads the database.

/** Posts a day are averaged over readings from this many days. */
export const averageDays = 30;

/** How many weeks the chart and the signals cover. */
export const chartWeeks = 8;

/** Between totals further apart than this, new posts can't be placed in one week or another. */
export const longestGap = 14;

export interface Reading {
	day: number;
	posts_total: number;
}

/** New posts, and the days in which they came. */
export interface Average {
	posts: number;
	postsPerDay: number;
	first: number;
	last: number;
	/** Whether the site counts them itself. Otherwise they are the growth of its post total. */
	bySite: boolean;
}

/** What a site itself counts for the last few weeks, as of the latest check. */
export interface Lately {
	lately_days: number | null;
	lately_posts: number | null;
	lately_people: number | null;
}

/** Who took part in the last days, as the site itself counts them. */
export interface People {
	count: number;
	days: number;
}

export interface Week {
	/** The last day of the week. */
	day: number;
	/** Null when the readings can't show it. */
	postsPerDay: number | null;
}

/**
 * When a check last saw the latest total. When the latest check found no total, the last one can't
 * be taken to hold until then.
 */
export function totalHeldUntil(community: {
	posts_total: number | null;
	last_checked_at: number | null;
}): number | null {
	return community.posts_total === null ? null : community.last_checked_at;
}

/**
 * The readings, oldest first, up to the latest check.
 *
 * A check that finds the same total adds no reading, so the last total holds until the latest check.
 */
export function upToCheck(readings: Array<Reading>, checkedAt: number | null): Array<Reading> {
	const last = readings.at(-1);
	const day = Math.floor((checkedAt ?? 0) / 86_400);
	return last !== undefined && day > last.day ? [...readings, { ...last, day }] : readings;
}

/** The posts between the first and the last of some readings. Null when they can't show it. */
function averagePosts(readings: Array<Reading>): Average | null {
	const start = readings[0];
	const end = readings.at(-1);
	if (start === undefined || end === undefined) {
		return null;
	}
	const posts = end.posts_total - start.posts_total;
	// A falling total means posts were deleted, which says nothing about how busy it is.
	return end.day > start.day && posts >= 0
		? {
				posts,
				postsPerDay: posts / (end.day - start.day),
				first: start.day,
				last: end.day,
				bySite: false,
			}
		: null;
}

/**
 * The growth of the post total over roughly the last month. It starts from the total at the start
 * of the month, which can come from an earlier reading.
 */
function recentGrowth(
	readings: Array<Reading>,
	checkedAt: number | null,
	today: number,
): Average | null {
	const start = readings.findLastIndex(({ day }) => day <= today - averageDays);
	return averagePosts(upToCheck(readings.slice(Math.max(start, 0)), checkedAt));
}

/** A site's own counts are for the days before the latest check, so they get old. */
function lastDay(checkedAt: number | null, today: number): number | null {
	const day = Math.floor((checkedAt ?? 0) / 86_400);
	return today - day <= averageDays ? day : null;
}

export function recentPeople(
	community: Lately & { last_checked_at: number | null },
	today: number,
): People | null {
	const { lately_days: days, lately_people: count, last_checked_at: checkedAt } = community;
	return days === null || count === null || lastDay(checkedAt, today) === null
		? null
		: { count, days };
}

/** The posts of roughly the last month: what the site itself counts, or else what our readings show. */
export function recentPosts(
	community: Omit<Lately, "lately_people"> & {
		posts_total: number | null;
		last_checked_at: number | null;
	},
	readings: Array<Reading>,
	today: number,
): Average | null {
	const { lately_days: days, lately_posts: posts, last_checked_at: checkedAt } = community;
	const last = lastDay(checkedAt, today);
	return days !== null && posts !== null && last !== null
		? { posts, postsPerDay: posts / days, first: last - days, last, bySite: true }
		: recentGrowth(readings, totalHeldUntil(community), today);
}

/** The post total on a day, assuming an even pace between the readings around it. */
export function totalOn(day: number, readings: Array<Reading>): number | null {
	const after = readings.findIndex((reading) => reading.day >= day);
	const next = readings[after];
	if (next === undefined) {
		return null;
	}
	if (next.day === day) {
		return next.posts_total;
	}
	const previous = readings[after - 1];
	const posts = previous === undefined ? null : next.posts_total - previous.posts_total;
	// Checks that find the same total add no reading, so a gap between equal totals is a quiet time.
	if (previous === undefined || (posts !== 0 && next.day - previous.day > longestGap)) {
		return null;
	}
	const share = (day - previous.day) / (next.day - previous.day);
	return previous.posts_total + share * (next.posts_total - previous.posts_total);
}

/** Average posts a day for each of the last eight weeks, counted back from the latest check. */
export function weeklyPosts(found: Array<Reading>, checkedAt: number | null): Array<Week> {
	const readings = upToCheck(found, checkedAt);
	const latest = readings.at(-1);
	if (latest === undefined) {
		return [];
	}
	return Array.from({ length: chartWeeks }, (_, index) => {
		const day = latest.day - 7 * (chartWeeks - 1 - index);
		const start = totalOn(day - 7, readings);
		const end = totalOn(day, readings);
		// A falling total means posts were deleted.
		const known = start !== null && end !== null && end >= start;
		return { day, postsPerDay: known ? (end - start) / 7 : null };
	});
}
