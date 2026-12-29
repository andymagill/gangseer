import { isMerged } from "../communities/merged.ts";
import { attachedTo } from "../communities/places.ts";
import { secondsPerDay } from "../crawler/checks.ts";
import type { Problem } from "../crawler/fetch.ts";
import { isFilteredFind } from "../discovery/looks.ts";
import type { SourceProblem } from "../discovery/sources.ts";
import { isCleared } from "../discovery/sources.ts";
import { sourceName as suggestions } from "../forms/submit.ts";
import { pageSize } from "./queue.ts";

/**
 * What the crawler did and what that led to. All of it is worked out from what is stored anyway, so
 * nothing is kept for these pages alone.
 */

/** Two weeks. */
export const daysShown = 14;

const secondsPerWeek = 7 * secondsPerDay;

/** One day (UTC). The numbers of the crawler are empty when it did nothing that day. */
export interface CrawlDay {
	day: number;
	due: number | null;
	finished: number | null;
	/** Those among the finished ones that found no numbers. */
	failed: number | null;
	crashed: number | null;
	requests: number | null;
	bytes: number | null;
	/** New finds, without suggestions from visitors. */
	found: number;
	/** New finds that were visited for a first look. */
	looked: number;
}

/** A find that visitors didn't suggest. Expects `candidates`, and `suggestions` as ?1. */
const isDiscovered = "source_id NOT IN (SELECT id FROM sources WHERE name = ?1)";

/** Without those that nobody had to visit, because their source counted enough people. */
const isLook = "looked_at IS NOT NULL AND reason <> 'counted'";

/** The latest day before another one on which anything happened. Each part reads one row. */
const dayBefore = (day: string): string => `(
	SELECT max(latest) FROM (
		SELECT (SELECT max(day) FROM crawl_days WHERE day < ${day}) AS latest
		UNION ALL SELECT (
			SELECT found_at / ${secondsPerDay} FROM candidates
			WHERE ${isDiscovered} AND unbacked = 0 AND found_at < ${day} * ${secondsPerDay}
			ORDER BY found_at DESC LIMIT 1
		)
		UNION ALL SELECT (
			SELECT looked_at / ${secondsPerDay} FROM looks
			WHERE ${isLook} AND looked_at < ${day} * ${secondsPerDay} ORDER BY looked_at DESC LIMIT 1
		)
	)
)`;

/** The numbers of the days in `shown`, each counted from the finds and looks of that day alone. */
const crawlDaysSql = `SELECT shown.day, due, finished, failed, crashed, requests, bytes, (
		SELECT count(*) FROM candidates WHERE ${isDiscovered} AND unbacked = 0
			AND found_at >= shown.day * ${secondsPerDay} AND found_at < (shown.day + 1) * ${secondsPerDay}
	) AS found, (
		SELECT count(*) FROM looks WHERE ${isLook}
			AND looked_at >= shown.day * ${secondsPerDay} AND looked_at < (shown.day + 1) * ${secondsPerDay}
	) AS looked
	FROM shown LEFT JOIN crawl_days ON crawl_days.day = shown.day`;

/** Latest first. One more than fit on a page, to show whether there is a next. */
export async function crawlDays(db: D1Database, page: number): Promise<Array<CrawlDay>> {
	const { results } = await db
		.prepare(
			// Steps from day to day, so that it never reads the finds of all the days before.
			`WITH RECURSIVE days (day) AS (
				SELECT ${dayBefore("9999999")}
				UNION ALL SELECT ${dayBefore("days.day")} FROM days WHERE days.day IS NOT NULL
				LIMIT ?2 + ?3
			), shown AS MATERIALIZED (
				SELECT day FROM days WHERE day IS NOT NULL ORDER BY day DESC LIMIT ?2 OFFSET ?3
			)
			${crawlDaysSql} ORDER BY shown.day DESC`,
		)
		.bind(suggestions, daysShown + 1, (page - 1) * daysShown)
		.all<CrawlDay>();
	return results;
}

/** What one search led to in one week. */
export interface SearchWeek {
	source: string;
	phrase: string;
	language: string;
	/** Whole weeks since 1970-01-01. */
	week: number;
	requests: number;
	found: number;
	/** How many of those are on the site now, and how many wait for the reviewer. */
	approved: number;
	waiting: number;
}

/** Latest week first, and in it the searches that found the most. */
export async function searchWeeks(db: D1Database, page: number): Promise<Array<SearchWeek>> {
	const { results } = await db
		.prepare(
			// lane_weeks has a count of approvals too, but only the loop keeps that up to date.
			`WITH shown AS (
				SELECT * FROM lane_weeks
				ORDER BY week DESC, found DESC, requests DESC, lane_id LIMIT ?1 OFFSET ?2
			), results AS MATERIALIZED (
				SELECT shown.lane_id, week, count(*) FILTER (WHERE decision = 'approved' AND communities.status = 'listed') AS approved,
					count(*) FILTER (
						WHERE decision = 'pending' AND NOT ${isFilteredFind("candidates.id")}
							AND ${attachedTo("candidates.url_key")} IS NULL
					) AS waiting
				FROM shown CROSS JOIN candidates ON candidates.lane_id = shown.lane_id
					AND found_at >= week * ${secondsPerWeek} AND found_at < (week + 1) * ${secondsPerWeek}
				LEFT JOIN communities ON communities.id = community_id
				GROUP BY 1, 2
			)
			SELECT sources.name AS source, phrase, lanes.language, shown.week, requests, found,
				coalesce(results.approved, 0) AS approved, coalesce(waiting, 0) AS waiting
			FROM shown JOIN lanes ON lanes.id = shown.lane_id JOIN sources ON sources.id = source_id
			LEFT JOIN results ON results.lane_id = shown.lane_id AND results.week = shown.week
			ORDER BY shown.week DESC, found DESC, requests DESC, shown.lane_id`,
		)
		.bind(pageSize + 1, (page - 1) * pageSize)
		.all<SearchWeek>();
	return results;
}

/** How the finds of one source, or of one search of it, were decided. */
export interface Rejections {
	source: string;
	/** Empty for a whole source. */
	phrase: string | null;
	language: string | null;
	decided: number;
	rejected: number;
	/** How many were rejected for each reason, most first. Those without one have an empty reason. */
	reasons: Array<{ reason: string | null; finds: number }>;
}

/**
 * Goes by the decisions as they are now, so an undone one doesn't count. Those with the most
 * rejected finds come first. One more than fit on a page, to show whether there is a next, or all of
 * them without a page.
 */
export async function countRejections(
	db: D1Database,
	by: "source" | "search",
	page?: number,
): Promise<Array<Rejections>> {
	const [column, columns, names] =
		by === "source"
			? [
					"source_id",
					"NULL AS phrase, NULL AS language",
					"JOIN sources ON sources.id = shown.place",
				]
			: [
					"lane_id",
					"phrase, lanes.language",
					"JOIN lanes ON lanes.id = shown.place JOIN sources ON sources.id = source_id",
				];
	const { results } = await db
		.prepare(
			// The reason comes from the latest rejection, which is the one that stands. That a rejected find
			// isn't pending goes without saying, but the database needs it to use the index.
			`WITH shown AS (
				SELECT ${column} AS place, count(*) AS decided,
					count(*) FILTER (WHERE decision = 'rejected') AS rejected
				FROM candidates WHERE decision <> 'pending' AND ${column} IS NOT NULL
				GROUP BY 1 HAVING rejected > 0
				ORDER BY rejected DESC, decided, place LIMIT ?1 OFFSET ?2
			), counted AS (
				SELECT ${column} AS place, (
					SELECT reason FROM decisions WHERE candidate_id = candidates.id
						AND decision = 'rejected' ORDER BY id DESC LIMIT 1
				) AS reason, count(*) AS finds
				FROM candidates
				WHERE decision <> 'pending' AND decision = 'rejected'
					AND ${column} IN (SELECT place FROM shown)
				GROUP BY 1, 2
			)
			SELECT sources.name AS source, ${columns}, decided, rejected,
				(
					SELECT json_group_array(
						json_object('reason', reason, 'finds', finds) ORDER BY reason IS NULL, finds DESC, reason
					) FROM counted WHERE counted.place = shown.place
				) AS reasons
			FROM shown ${names} ORDER BY rejected DESC, decided, shown.place`,
		)
		.bind(...(page === undefined ? [-1, 0] : [pageSize + 1, (page - 1) * pageSize]))
		.all<Omit<Rejections, "reasons"> & { reasons: string }>();
	return results.map((item) => ({
		...item,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The query above made it.
		reasons: JSON.parse(item.reasons) as Rejections["reasons"],
	}));
}

/** A directory or search service that discovery can read. */
export interface CrawlSource {
	name: string;
	enabled: number;
	/** 0 while its rules or terms aren't filled in, so that it is never opened. */
	is_cleared: number;
	/** The latest day that it was opened, and the requests on that day. */
	request_day: number | null;
	requests: number;
	requests_per_day: number;
	problem: SourceProblem | null;
	retry_day: number | null;
	/** Its searches, and how many of them were never tried. */
	searches: number;
	untried: number;
}

export interface CrawlState {
	isOn: boolean;
	sources: Array<CrawlSource>;
}

export async function crawlState(db: D1Database): Promise<CrawlState> {
	const [enabled, { results: sources }] = await Promise.all([
		db.prepare("SELECT value FROM settings WHERE name = 'crawler_enabled'").first<number>("value"),
		db
			.prepare(
				`SELECT name, enabled, ${isCleared} AS is_cleared, request_day, requests, requests_per_day,
					problem, retry_day,
					(SELECT count(*) FROM lanes WHERE lanes.source_id = sources.id) AS searches,
					(SELECT count(*) FROM lanes WHERE lanes.source_id = sources.id AND tried_day IS NULL)
						AS untried
				FROM discovery_sources JOIN sources ON sources.id = source_id
				ORDER BY enabled DESC, name COLLATE NOCASE`,
			)
			.all<CrawlSource>(),
	]);
	return { isOn: (enabled ?? 0) !== 0, sources };
}

/** A community whose latest check failed. */
export interface FailingSite {
	id: number;
	slug: string | null;
	name: string;
	language: string | null;
	url: string | null;
	status: string;
	problem: Problem;
	failures: number;
	retry_day: number;
	moved_to: string | null;
	/** When it last went well, in Unix seconds. */
	last_checked_at: number | null;
}

/** Those that failed most often first. One more than fit on a page. */
export async function failingSites(db: D1Database, page: number): Promise<Array<FailingSite>> {
	const { results } = await db
		.prepare(
			`SELECT communities.id, slug, name, language, url, status, problem, failures, retry_day,
				moved_to, last_checked_at
			FROM checks JOIN communities ON communities.id = community_id
			WHERE failures > 0 AND status IN ('listed', 'hidden') AND NOT ${isMerged("communities.id")}
			ORDER BY failures DESC, name COLLATE NOCASE, communities.id LIMIT ? OFFSET ?`,
		)
		.bind(pageSize + 1, (page - 1) * pageSize)
		.all<FailingSite>();
	return results;
}

/** A find with how it turned up and what became of it. */
export interface DayFind {
	id: number;
	url: string | null;
	url_key: string | null;
	name: string | null;
	source: string;
	/** Empty when it didn't come from a search. */
	phrase: string | null;
	language: string | null;
	/** The community whose page linked to it. */
	from_name: string | null;
	from_language: string | null;
	/** One of `findStatuses`, or "place" when it is part of a listing. */
	status: string;
}

export interface FoundOnDay {
	/** Nothing when neither the crawler nor a search did anything that day. */
	totals: CrawlDay | undefined;
	/** One more than fit on a page. */
	finds: Array<DayFind>;
}

/** What the crawler did on one day, and the finds of that day. */
export async function crawlDay(db: D1Database, day: number, page: number): Promise<FoundOnDay> {
	const [totals, { results: finds }] = await Promise.all([
		db
			.prepare(
				`WITH shown AS (SELECT CAST(?2 AS INTEGER) AS day)
				SELECT * FROM (${crawlDaysSql}) WHERE due IS NOT NULL OR found > 0 OR looked > 0`,
			)
			.bind(suggestions, day)
			.first<CrawlDay>(),
		db
			.prepare(
				// The verdict of the first look isn't here, because it must not influence the reviewer.
				`SELECT find.id, find.url, find.url_key, find.name, sources.name AS source, phrase,
					lanes.language, origin.name AS from_name, origin.language AS from_language,
					CASE
						WHEN decision <> 'pending' THEN decision
						WHEN ${attachedTo("find.url_key")} IS NOT NULL THEN 'place'
						WHEN ${isFilteredFind("find.id")} THEN 'filtered'
						ELSE 'pending'
					END AS status
				FROM candidates AS find JOIN sources ON sources.id = find.source_id
				LEFT JOIN lanes ON lanes.id = lane_id
				LEFT JOIN communities AS origin ON origin.id = found_from AND origin.status <> 'removed'
				WHERE found_at >= ?2 * ${secondsPerDay} AND found_at < (?2 + 1) * ${secondsPerDay}
					AND find.${isDiscovered} AND unbacked = 0
				ORDER BY source, phrase, lanes.language, find.id LIMIT ?3 OFFSET ?4`,
			)
			.bind(suggestions, day, pageSize + 1, (page - 1) * pageSize)
			.all<DayFind>(),
	]);
	return { totals: totals ?? undefined, finds };
}
