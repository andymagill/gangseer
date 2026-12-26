// Finds weeks with far more posts than usual. Nothing here reads the database.
import type { Reading } from "../communities/readings.ts";
import { chartWeeks, totalOn } from "../communities/readings.ts";
import type { BoardSettings } from "../settings.ts";

/** Fewer weeks than this can't say what is usual. */
const fewestBefore = 3;

/** The first of the weeks that have to be known. The numbers on the boards go back this far. */
const firstNeeded = 4;

export interface WeekOfPosts {
	/** Its first day. */
	day: number;
	/** Null when the readings can't show it, or when posts were deleted. */
	posts: number | null;
}

/** A jump, or one that a person has said is real. */
export interface Jump {
	/** The first day of the first week with it. */
	day: number;
	/** Posts in a usual week before it. */
	was: number;
	/** Posts in the busiest week since. */
	became: number;
}

/**
 * New posts in each of the last eight full weeks, and in the week that has begun since. The weeks
 * are those of the steadiness, so that a week stays the same one from day to day.
 */
export function postsByWeek(readings: Array<Reading>): Array<WeekOfPosts> {
	const end = readings.at(-1);
	if (end === undefined) {
		return [];
	}
	const current = Math.floor((end.day + 1) / 7);
	const count = end.day >= 7 * current ? chartWeeks + 1 : chartWeeks;
	return Array.from({ length: count }, (_, index) => {
		const day = 7 * (current - chartWeeks + index);
		const before = totalOn(day - 1, readings);
		const after = totalOn(Math.min(day + 6, end.day), readings);
		const posts = before === null || after === null ? null : after - before;
		return { day, posts: posts === null || posts < 0 ? null : posts };
	});
}

function median(numbers: Array<number>): number {
	const sorted = numbers.toSorted((a, b) => a - b);
	const middle = sorted.length / 2;
	const [low = 0, high = low] = sorted.slice(Math.ceil(middle) - 1, Math.floor(middle) + 1);
	return (low + high) / 2;
}

/**
 * The jump in these weeks, or null when there is none. A week is compared with the usual one before
 * it, and with what a person has already said is real. Undefined when too few weeks are known to
 * tell, and then the community can't be ranked.
 */
export function findJump(
	weeks: Array<WeekOfPosts>,
	real: Array<Pick<Jump, "day" | "became">>,
	settings: BoardSettings,
): Jump | null | undefined {
	const jumps: Array<Jump> = [];
	for (const [index, { day, posts }] of weeks.entries()) {
		const before = weeks.slice(0, index).flatMap((week) => week.posts ?? []);
		if (posts === null || before.length < fewestBefore) {
			if (index >= firstNeeded) {
				return undefined;
			}
			continue;
		}
		const usual = median(before);
		const expected = Math.max(
			usual,
			...real.flatMap((known) => (known.day <= day ? [known.became] : [])),
		);
		if (
			posts >= settings.board_jump_posts &&
			posts * 100 >= expected * (100 + settings.board_jump_percent)
		) {
			jumps.push({ day, was: Math.round(usual), became: Math.ceil(posts) });
		}
	}
	const [first] = jumps;
	return first === undefined
		? null
		: { ...first, became: Math.max(...jumps.map(({ became }) => became)) };
}
