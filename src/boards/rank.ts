import { countLinksTo, foundedYear } from "../communities/community.ts";
import { findReadings } from "../communities/history.ts";
import { shown } from "../communities/query.ts";
import type { Lately, Reading } from "../communities/readings.ts";
import { recentPosts, totalHeldUntil, upToCheck } from "../communities/readings.ts";
import { calculateSignals, findStatus } from "../communities/signals.ts";
import { ownSource } from "../details/listings.ts";
import type { BoardSettings, StatusSettings } from "../settings.ts";
import { readBoardSettings, readStatusSettings } from "../settings.ts";
import type { Jump } from "./jumps.ts";
import { findJump, postsByWeek } from "./jumps.ts";
import { scoreCommunity } from "./score.ts";

/** How many communities to work out at once. The hourly calls get through 12,000 in a day. */
const atOnce = 500;

/** A jump matters for as long as its week can be among those that are compared, in days. */
const jumpMattersFor = 63;

interface Listing extends Omit<Lately, "lately_people"> {
	id: number;
	members: number | null;
	posts_total: number | null;
	last_post_day: number | null;
	last_checked_at: number | null;
	founded_year: number | null;
	/** 1 when the crawler read the year on the community's own site. */
	year_from_site: number;
	/** From when it was last worked out. */
	year_before: number | null;
	posts_hold: number | null;
	founded_hold: number | null;
}

/** An unusual change, as `board_holds` has it. */
export interface Hold extends Jump {
	id: number;
	community_id: number;
	change: "posts" | "founded";
	decision: "real" | "not-real" | null;
}

/** What becomes of a hold: the ID of one that stays or changes, a new one, or nothing. */
type Next = { id: number; became?: number } | { add: Jump } | null;

function nextPostsHold(
	latest: Hold | undefined,
	jump: Jump | null | undefined,
	today: number,
): Next {
	const matters = latest !== undefined && today - latest.day < jumpMattersFor;
	if (jump === undefined || jump === null) {
		// One that is real is kept, so that undoing the decision works at once.
		return matters && (jump === undefined || latest.decision === "real") ? { id: latest.id } : null;
	}
	// Until the numbers are back to normal, it is the same change, whatever was decided about it.
	return latest === undefined || latest.decision === "real"
		? { add: jump }
		: { id: latest.id, became: Math.max(latest.became, jump.became) };
}

/** An earlier year than before moves a community up the board, so a person has to look at it. */
function nextFoundedHold(
	{ founded_year: year, year_from_site: fromSite, year_before: before }: Listing,
	latest: Hold | undefined,
	today: number,
): Next {
	if (year !== null && latest?.became === year) {
		return { id: latest.id };
	}
	const known = latest === undefined || latest.decision === "real" ? before : latest.was;
	return fromSite === 1 && year !== null && known !== null && year < known
		? { add: { day: today, was: known, became: year } }
		: null;
}

function workOut(
	listing: Listing,
	readings: Array<Reading>,
	reach: number,
	holds: Array<Hold>,
	settings: BoardSettings,
	limits: StatusSettings,
	today: number,
) {
	const heldUntil = totalHeldUntil(listing);
	const average = recentPosts(listing, readings, today);
	const signals = calculateSignals(listing, readings, average);
	const jump = findJump(
		postsByWeek(upToCheck(readings, heldUntil)),
		holds.filter(({ change, decision }) => change === "posts" && decision === "real"),
		settings,
	);
	const scores = scoreCommunity(
		{
			signals,
			status: findStatus(signals, listing.last_checked_at, today, limits),
			postsPerDay: average?.postsPerDay ?? null,
			members: listing.members,
			reach,
			foundedYear: listing.founded_year,
			lastCheckedAt: listing.last_checked_at,
		},
		settings,
		limits,
		today,
	);
	// Without knowing what is usual, a jump could go unnoticed.
	const canTell = jump !== undefined;
	const { steadiness, trend, intensity } = signals;
	return {
		id: listing.id,
		liveliness: canTell ? scores.liveliness : null,
		hiddenGems: canTell ? scores.hiddenGems : null,
		growing: canTell ? scores.growing : null,
		longestRunning: scores.longestRunning,
		postsPerDay: average?.postsPerDay ?? null,
		intensity,
		steadyWeeks: steadiness?.least ?? null,
		recent: trend?.recent ?? null,
		before: trend?.before ?? null,
		foundedYear: listing.founded_year ?? listing.year_before,
		postsHold: nextPostsHold(
			holds.find(({ id }) => id === listing.posts_hold),
			jump,
			today,
		),
		foundedHold: nextFoundedHold(
			listing,
			holds.find(({ id }) => id === listing.founded_hold),
			today,
		),
	};
}

type Numbers = ReturnType<typeof workOut>;

/** The hold that a row refers to: one that was there, or the one that was just added. */
function holdId(name: "postsHold" | "foundedHold", change: Hold["change"]): string {
	return `iif(
		value -> '${name}' ->> 'add' IS NULL, value -> '${name}' ->> 'id',
		(SELECT max(id) FROM board_holds WHERE community_id = value ->> 'id' AND change = '${change}')
	)`;
}

async function save(db: D1Database, numbers: Array<Numbers>, today: number): Promise<void> {
	const holds = numbers.flatMap(({ id, postsHold, foundedHold }) => [
		{ community: id, change: "posts", next: postsHold },
		{ community: id, change: "founded", next: foundedHold },
	]);
	const added = holds.flatMap(({ community, change, next }) =>
		next !== null && "add" in next ? [{ community, change, ...next.add }] : [],
	);
	const grown = holds.flatMap(({ next }) => (next !== null && "became" in next ? [next] : []));
	await db.batch([
		db
			.prepare(
				`INSERT INTO board_holds (community_id, change, day, was, became)
				SELECT value ->> 'community', value ->> 'change', value ->> 'day', value ->> 'was',
					value ->> 'became'
				FROM json_each(?)`,
			)
			.bind(JSON.stringify(added)),
		db
			.prepare(
				`UPDATE board_holds SET became = value ->> 'became' FROM json_each(?)
				WHERE board_holds.id = value ->> 'id' AND became < value ->> 'became'`,
			)
			.bind(JSON.stringify(grown)),
		db
			.prepare(
				`INSERT INTO board_numbers (community_id, day, liveliness, hidden_gems, growing,
					longest_running, posts_per_day, intensity, steady_weeks, posts_recent, posts_before,
					founded_year, posts_hold, founded_hold)
				SELECT value ->> 'id', ?2, value ->> 'liveliness', value ->> 'hiddenGems',
					value ->> 'growing', value ->> 'longestRunning', value ->> 'postsPerDay',
					value ->> 'intensity', value ->> 'steadyWeeks', value ->> 'recent', value ->> 'before',
					value ->> 'foundedYear', ${holdId("postsHold", "posts")},
					${holdId("foundedHold", "founded")}
				FROM json_each(?1) WHERE true
				ON CONFLICT DO UPDATE SET day = excluded.day, liveliness = excluded.liveliness,
					hidden_gems = excluded.hidden_gems, growing = excluded.growing,
					longest_running = excluded.longest_running, posts_per_day = excluded.posts_per_day,
					intensity = excluded.intensity, steady_weeks = excluded.steady_weeks,
					posts_recent = excluded.posts_recent, posts_before = excluded.posts_before,
					founded_year = excluded.founded_year, posts_hold = excluded.posts_hold,
					founded_hold = excluded.founded_hold`,
			)
			.bind(JSON.stringify(numbers), today),
		// Nobody decided about these, and now there is nothing to decide.
		db
			.prepare(
				`DELETE FROM board_holds WHERE decision IS NULL
				AND community_id IN (SELECT value ->> 'id' FROM json_each(?))
				AND NOT EXISTS (
					SELECT 1 FROM board_numbers WHERE board_numbers.community_id = board_holds.community_id
						AND board_holds.id IN (posts_hold, founded_hold)
				)`,
			)
			.bind(JSON.stringify(numbers)),
	]);
}

/**
 * Works out what the boards rank by, for communities that have no numbers from today yet. Each call
 * does some of them, so that a long list is spread over the day. Without the private settings for
 * the boards, or for the status, it does nothing.
 */
export async function rankCommunities(db: D1Database, today: number): Promise<void> {
	const settings = await readBoardSettings(db);
	const limits = settings === undefined ? undefined : await readStatusSettings(db);
	if (settings === undefined || limits === undefined) {
		return;
	}
	const { results: listings } = await db
		.prepare(
			`SELECT communities.id, members, posts_total, last_post_day, last_checked_at,
				lately_days, lately_posts,
				${foundedYear} AS founded_year, coalesce(founded_source_id = ${ownSource}, 0) AS year_from_site,
				board_numbers.founded_year AS year_before, posts_hold, founded_hold
			FROM communities LEFT JOIN board_numbers ON community_id = communities.id
			WHERE ${shown} AND last_checked_at IS NOT NULL AND (day IS NULL OR day < ?)
			ORDER BY day, communities.id LIMIT ?`,
		)
		.bind(today, atOnce)
		.all<Listing>();
	if (listings.length === 0) {
		return;
	}
	const ids = listings.map(({ id }) => id);
	const [readings, reaches, { results: holds }] = await Promise.all([
		findReadings(db, ids, today),
		countLinksTo(db, ids),
		db
			.prepare("SELECT * FROM board_holds WHERE community_id IN (SELECT value FROM json_each(?))")
			.bind(JSON.stringify(ids))
			.all<Hold>(),
	]);
	const holdsOf = Map.groupBy(holds, ({ community_id: id }) => id);
	const numbers = listings.map((listing) =>
		workOut(
			listing,
			readings.get(listing.id) ?? [],
			reaches.get(listing.id) ?? 0,
			holdsOf.get(listing.id) ?? [],
			settings,
			limits,
			today,
		),
	);
	await save(db, numbers, today);
}
