import { passing, secondsPerDay } from "../crawler/checks.ts";
import type { Problem } from "../crawler/fetch.ts";
import type { LoopLane } from "./loop.ts";
import type { Reader, SourceSetup, Lane } from "./reader.ts";
import { readers } from "./readers.ts";

/** What can go wrong with a source, besides the problems of any visit. */
export type SourceProblem =
	| Problem
	/** Its address, reader or options in the database make no sense. */
	| "setup"
	/** The page isn't what the reader expects. The site may have changed, or an option is wrong. */
	| "unreadable"
	/** We took the site itself off Gangseer. */
	| "removed";

/**
 * Whether the rules of a source are written down, a person read its terms, and those allow the
 * results to be kept. An empty credit text says that it asks for no credit. A missing one means that
 * nobody looked.
 */
export const isCleared = `(can_keep = 1 AND terms_read_day IS NOT NULL
	AND EXISTS (
		SELECT 1 FROM sources WHERE sources.id = source_id AND trim(coalesce(license, '')) <> ''
		AND license_url IS NOT NULL AND credit_text IS NOT NULL AND trim(coalesce(terms, '')) <> ''
	))`;

/** When a source may be opened: it is on, it is cleared, and it isn't left alone after a problem. */
const usable = (today: string): string =>
	`(enabled = 1 AND ${isCleared} AND coalesce(retry_day, 0) <= ${today})`;

interface LaneRow extends Lane {
	id: number;
	source_id: number;
	next_url: string | null;
	pages: number;
	tried_day: number | null;
	reader: string;
	address: string;
	options: string;
}

/** A lane with everything that is needed to read it. */
export interface SourceLane {
	id: number;
	sourceId: number;
	lane: Lane;
	/** Undefined when the source is set up in a way that makes no sense. */
	setup?: { source: SourceSetup; reader: Reader };
	/** The page to go on with, if the lane isn't finished, and how many came before it. */
	nextUrl: string | null;
	pages: number;
	/** The latest day that a page was opened for it. */
	triedDay: number | null;
}

function readSetup(row: LaneRow): SourceLane["setup"] {
	const reader = readers[row.reader];
	const written: unknown = JSON.parse(row.options);
	const options: Array<[string, unknown]> = Object.entries(written ?? {});
	const known = options.flatMap(([name, value]) =>
		reader?.options.includes(name) === true && typeof value === "string" && value !== ""
			? [[name, value] as const]
			: [],
	);
	return reader === undefined || known.length < options.length
		? undefined
		: { reader, source: { address: row.address, options: Object.fromEntries(known) } };
}

function readLane(row: LaneRow): SourceLane {
	return {
		id: row.id,
		sourceId: row.source_id,
		lane: { phrase: row.phrase, language: row.language },
		setup: readSetup(row),
		nextUrl: row.next_url,
		pages: row.pages,
		triedDay: row.tried_day,
	};
}

const laneColumns = `lanes.id, source_id, phrase, language, next_url, pages, tried_day,
	reader, address, options`;

/**
 * The lanes to read today, those tried least recently first. The sources take turns, so that one
 * with many lanes doesn't keep the others waiting.
 */
export async function findDueLanes(
	db: D1Database,
	today: number,
	limit: number,
): Promise<Array<SourceLane>> {
	const { results } = await db
		.prepare(
			`SELECT * FROM (
				SELECT ${laneColumns}, requests_per_day,
					row_number() OVER (PARTITION BY source_id ORDER BY tried_day, lanes.id) AS turn
				FROM lanes JOIN discovery_sources USING (source_id)
				WHERE ${usable("?1")}
					AND (next_url IS NOT NULL OR coalesce(tried_day + repeat_days, 0) <= ?1)
			)
			WHERE turn <= requests_per_day ORDER BY turn, tried_day, id LIMIT ?2`,
		)
		.bind(today, limit)
		.all<LaneRow>();
	return results.map((row) => readLane(row));
}

/** Every lane of the sources that may be opened, whether it is its turn or not. */
export async function findOpenLanes(
	db: D1Database,
	today: number,
): Promise<Array<{ lane: SourceLane } & Omit<LoopLane, "results" | "rarity">>> {
	const { results } = await db
		.prepare(
			`SELECT ${laneColumns}, tag, varied_from, repeat_days, requests_per_day
			FROM lanes JOIN discovery_sources USING (source_id) WHERE ${usable("?1")}`,
		)
		.bind(today)
		.all<
			LaneRow & {
				tag: string | null;
				varied_from: number | null;
				repeat_days: number;
				requests_per_day: number;
			}
		>();
	return results.map((row) => ({
		lane: readLane(row),
		id: row.id,
		sourceId: row.source_id,
		phrase: row.phrase,
		language: row.language,
		tag: row.tag,
		address: row.address,
		triedDay: row.tried_day,
		isUnfinished: row.next_url !== null,
		repeatDays: row.repeat_days,
		requestsPerDay: row.requests_per_day,
		variedFrom: row.varied_from,
	}));
}

/** Nothing when the lane is gone or its source may not be opened any more. */
export async function findLane(
	db: D1Database,
	id: number,
	today: number,
): Promise<(SourceLane & { pagesPerLane: number; failures: number }) | undefined> {
	const row = await db
		.prepare(
			`SELECT ${laneColumns}, pages_per_lane, failures
			FROM lanes JOIN discovery_sources USING (source_id)
			WHERE lanes.id = ?1 AND ${usable("?2")}`,
		)
		.bind(id, today)
		.first<LaneRow & { pages_per_lane: number; failures: number }>();
	return row === null
		? undefined
		: { ...readLane(row), pagesPerLane: row.pages_per_lane, failures: row.failures };
}

/**
 * Counts a request before it is sent. Returns false when the source has had all it may get today,
 * or may not be opened any more. Counting and comparing are one statement, so lanes that run at
 * the same time can't go over the limit together.
 */
export async function takeRequest(
	db: D1Database,
	sourceId: number,
	today: number,
): Promise<boolean> {
	const { meta } = await db
		.prepare(
			`UPDATE discovery_sources
			SET requests = iif(request_day = ?2, requests, 0) + 1, request_day = ?2
			WHERE source_id = ?1 AND (request_day IS NOT ?2 OR requests < requests_per_day)
				AND ${usable("?2")}`,
		)
		.bind(sourceId, today)
		.run();
	return meta.changes > 0;
}

/**
 * Leaves the source alone for a while: 1, 2, 4 days and so on for a problem that may pass, and as
 * long as the crawler ever waits after a refusal.
 */
export async function saveSourceProblem(
	db: D1Database,
	sourceId: number,
	problem: SourceProblem,
	today: number,
): Promise<void> {
	const mayPass =
		problem === "setup" ||
		problem === "unreadable" ||
		(problem !== "removed" && passing.has(problem));
	await db
		.prepare(
			`UPDATE discovery_sources SET failures = failures + 1, problem = ?2,
				retry_day = ?3 + CASE WHEN ?4 THEN min(1 << min(failures, 20), longest.value)
					ELSE longest.value END
			FROM settings AS longest
			WHERE source_id = ?1 AND longest.name = 'crawler_dormant_every_days'`,
		)
		.bind(sourceId, problem, today, mayPass ? 1 : 0)
		.run();
}

export async function clearSourceProblem(db: D1Database, sourceId: number): Promise<void> {
	await db
		.prepare(
			`UPDATE discovery_sources SET failures = 0, problem = NULL, retry_day = NULL
			WHERE source_id = ?`,
		)
		.bind(sourceId)
		.run();
}

/**
 * Notes that a page of the lane is being opened. The lane counts as finished until `continueLane`
 * says otherwise, so a page that always breaks something isn't opened day after day.
 */
export async function startPage(db: D1Database, laneId: number, today: number): Promise<void> {
	await db
		.prepare(
			`UPDATE lanes SET tried_day = ?2, next_url = NULL
			WHERE id = ?1 AND (tried_day IS NOT ?2 OR next_url IS NOT NULL)`,
		)
		.bind(laneId, today)
		.run();
}

/** Remembers the page to go on with, today or another day. */
export async function continueLane(
	db: D1Database,
	laneId: number,
	url: string,
	pages: number,
): Promise<void> {
	await db
		.prepare("UPDATE lanes SET next_url = ?2, pages = ?3 WHERE id = ?1")
		.bind(laneId, url, pages)
		.run();
}

/** Which of these addresses, as `addressKey` writes them, asked to be left out of Gangseer. */
export async function findRemoved(db: D1Database, keys: Array<string>): Promise<Set<string>> {
	const { results } = await db
		.prepare(
			`SELECT url_key FROM removals
			WHERE status <> 'rejected' AND url_key IN (SELECT value FROM json_each(?))`,
		)
		.bind(JSON.stringify(keys))
		.all<{ url_key: string }>();
	return new Set(results.map((row) => row.url_key));
}

export function dayOf(now: number): number {
	return Math.floor(now / secondsPerDay);
}
