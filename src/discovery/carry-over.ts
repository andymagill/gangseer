/**
 * Carries sourcing between the live database and a copy of it, for scripts/source.mjs. The copy is
 * searched on someone's own computer, and what that found goes back.
 *
 * Everything is plain SQL text, because the script talks to both databases through the command line.
 */
import { attachedTo } from "../communities/places.ts";

type Value = string | number | null;
export type Row = Record<string, Value>;

/** What a run needs to know, in an order that suits the links between tables. */
export const copiedTables = [
	"settings",
	"sources",
	"tags",
	"old_tags",
	"games",
	"communities",
	"community_links",
	"community_games",
	"community_tags",
	"removals",
	"discovery_sources",
	"lanes",
	"lane_weeks",
	"candidates",
	"looks",
];

/** Command lines have a limit, which is lowest on Windows. */
const longestPart = 20_000;

/** A text for SQL. Nothing else in one has a meaning in SQLite. */
export function quote(text: string): string {
	return `'${text.replaceAll("'", "''")}'`;
}

/** Rows as JSON texts for SQL, each short enough for a command. */
function parts(rows: Array<unknown>): Array<string> {
	const texts: Array<string> = [];
	let part: Array<string> = [];
	let length = 0;
	for (const row of rows) {
		const text = JSON.stringify(row);
		if (length + text.length > longestPart && part.length > 0) {
			texts.push(quote(`[${part.join(",")}]`));
			part = [];
			length = 0;
		}
		part.push(text);
		length += text.length + 1;
	}
	return part.length === 0 ? texts : [...texts, quote(`[${part.join(",")}]`)];
}

/** Puts copied rows into an empty table. */
export function insertRows(
	table: string,
	columns: Array<string>,
	rows: Array<Array<Value>>,
): Array<string> {
	const values = columns.map((_, at) => `value ->> ${at}`);
	return parts(rows).map(
		(part) =>
			`INSERT INTO ${table} (${columns.join(", ")}) SELECT ${values.join(", ")} FROM json_each(${part});`,
	);
}

/** What to run on the copy. The highest number of a find that was copied, and when the run began. */
export const findingsOf = (copiedUpTo: number, startedAt: number) => ({
	finds: `SELECT url, url_key, name, scope, scope_reason, unopened, notice, terms, source_id, lane_id,
			found_at, read_for_tags, active_people, active_days, id > ${copiedUpTo} AS is_new,
			looked_at, verdict, reason, pages, latest_day, limits, is_trial, is_check, filtered_at,
			(SELECT json_group_array(json_array(tag, basis)) FROM find_tags
				WHERE candidate_id = candidates.id) AS tags
		FROM candidates LEFT JOIN looks ON candidate_id = candidates.id AND looked_at >= ${startedAt}
		WHERE decision = 'pending' AND url_key IS NOT NULL
			AND (id > ${copiedUpTo} OR looked_at IS NOT NULL OR active_people IS NOT NULL)
		ORDER BY source_id, id;`,
	lanes: "SELECT id, source_id, phrase, language, tried_day, next_url, pages FROM lanes;",
	weeks: "SELECT lane_id, week, requests, found FROM lane_weeks;",
	sources: `SELECT source_id, name, enabled, request_day, requests, failures, problem, retry_day
		FROM discovery_sources JOIN sources ON sources.id = source_id;`,
	// Known finds that another source turned up during the run, whatever was decided about them.
	hits: `SELECT url_key, found_by FROM candidates
		WHERE EXISTS (SELECT 1 FROM json_each(found_by) WHERE value >= ${Math.floor(startedAt / 86_400)});`,
});

export interface Findings {
	finds: Array<Row>;
	lanes: Array<Row>;
	weeks: Array<Row>;
	sources: Array<Row>;
	hits: Array<Row>;
}

const field = (name: string): string => `item.value ->> '${name}'`;

/** The rows of `after` that are not in `before`, or not the same, by these columns. */
function changed(before: Array<Row>, after: Array<Row>, key: Array<string>): Array<[Row?, Row?]> {
	const keyOf = (row: Row): string => JSON.stringify(key.map((name) => row[name]));
	const known = new Map(before.map((row) => [keyOf(row), row]));
	return after.flatMap((row): Array<[Row?, Row?]> => {
		const old = known.get(keyOf(row));
		return JSON.stringify(old) === JSON.stringify(row) ? [] : [[old, row]];
	});
}

const grown = (old: Row | undefined, row: Row | undefined, name: string): number =>
	Math.max(0, Number(row?.[name] ?? 0) - Number(old?.[name] ?? 0));

/**
 * SQL that saves what a run found, in statements that can each run by itself. `before` is what the
 * copy held at first. The live database may have moved on since, so whatever a person decided there
 * stays, and what it has found by now isn't added again.
 */
export function saveFindings(
	before: Omit<Findings, "finds" | "hits">,
	after: Findings,
): Array<string> {
	const finds = parts(after.finds).flatMap((part) => [
		`INSERT INTO candidates (url, url_key, name, scope, scope_reason, unopened, notice, terms, source_id,
			lane_id, found_at, read_for_tags, active_people, active_days)
		SELECT ${field("url")}, ${field("url_key")}, ${field("name")}, ${field("scope")},
			${field("scope_reason")}, ${field("unopened")}, ${field("notice")}, ${field("terms")}, sources.id,
			(SELECT id FROM lanes WHERE id = ${field("lane_id")} AND source_id = sources.id),
			${field("found_at")}, ${field("read_for_tags")}, ${field("active_people")}, ${field("active_days")}
		FROM json_each(${part}) AS item JOIN sources ON sources.id = ${field("source_id")}
		WHERE ${field("is_new")} = 1
			AND NOT EXISTS (SELECT 1 FROM communities WHERE url_key = ${field("url_key")})
			AND NOT EXISTS (
				SELECT 1 FROM removals WHERE url_key = ${field("url_key")} AND status <> 'rejected'
			)
			AND ${attachedTo(field("url_key"))} IS NULL
		ON CONFLICT DO NOTHING;`,
		`UPDATE candidates SET
			unopened = iif(${field("looked_at")} IS NULL, unopened, ${field("unopened")}),
			read_for_tags = max(read_for_tags, ${field("read_for_tags")}),
			scope = iif(scope = 'unclear', ${field("scope")}, scope),
			scope_reason = coalesce(scope_reason, ${field("scope_reason")}),
			active_people = coalesce(${field("active_people")}, active_people),
			active_days = coalesce(${field("active_days")}, active_days)
		FROM json_each(${part}) AS item
		WHERE candidates.url_key = ${field("url_key")} AND decision = 'pending';`,
		`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages, latest_day, limits, is_trial,
			is_check, filtered_at)
		SELECT candidates.id, ${["looked_at", "verdict", "reason", "pages", "latest_day", "limits", "is_trial", "is_check", "filtered_at"].map((name) => field(name)).join(", ")}
		FROM json_each(${part}) AS item JOIN candidates ON candidates.url_key = ${field("url_key")}
		WHERE decision = 'pending' AND ${field("looked_at")} IS NOT NULL
		ON CONFLICT DO NOTHING;`,
		`INSERT INTO find_tags (candidate_id, tag, basis)
		SELECT candidates.id, tags.tag, given.value ->> 1
		FROM json_each(${part}) AS item JOIN json_each(${field("tags")}) AS given
		JOIN candidates ON candidates.url_key = ${field("url_key")}
		JOIN tags ON tags.tag = given.value ->> 0
		WHERE decision = 'pending' AND candidates.community_id IS NULL
		ON CONFLICT DO NOTHING;`,
	]);
	const lanes = parts(changed(before.lanes, after.lanes, ["id"]).map(([, row]) => row)).map(
		(part) => `UPDATE lanes SET tried_day = ${field("tried_day")}, next_url = ${field("next_url")},
			pages = ${field("pages")}
		FROM json_each(${part}) AS item
		WHERE lanes.id = ${field("id")} AND lanes.source_id = ${field("source_id")}
			AND phrase = ${field("phrase")} AND language = ${field("language")}
			AND coalesce(lanes.tried_day, 0) <= ${field("tried_day")};`,
	);
	const sources = parts(
		changed(before.sources, after.sources, ["source_id"]).map(([old, row]) => ({
			...row,
			sent: grown(old?.["request_day"] === row?.["request_day"] ? old : undefined, row, "requests"),
		})),
	).map(
		(part) => `UPDATE discovery_sources SET
			requests = iif(discovery_sources.request_day = ${field("request_day")}, requests, 0) + ${field("sent")},
			request_day = ${field("request_day")}, failures = ${field("failures")},
			problem = ${field("problem")}, retry_day = ${field("retry_day")}
		FROM json_each(${part}) AS item
		WHERE discovery_sources.source_id = ${field("source_id")} AND ${field("sent")} > 0
			AND coalesce(discovery_sources.request_day, 0) <= ${field("request_day")};`,
	);
	const weeks = parts(
		changed(before.weeks, after.weeks, ["lane_id", "week"]).map(([old, row]) => ({
			...row,
			requests: grown(old, row, "requests"),
			found: grown(old, row, "found"),
		})),
	).map(
		(part) => `INSERT INTO lane_weeks (lane_id, week, requests, found)
		SELECT lanes.id, ${field("week")}, ${field("requests")}, ${field("found")}
		FROM json_each(${part}) AS item JOIN lanes ON lanes.id = ${field("lane_id")} WHERE true
		ON CONFLICT DO UPDATE SET requests = requests + excluded.requests, found = found + excluded.found;`,
	);
	// After the finds, so that a new one is there. Each source keeps its latest day.
	const hits = parts(after.hits).map(
		(part) => `UPDATE candidates SET found_by = (
			SELECT json_group_object(key, day) FROM (
				SELECT key, max(day) AS day FROM (
					SELECT key, value AS day FROM json_each(coalesce(candidates.found_by, '{}'))
					UNION ALL SELECT key, value FROM json_each(${field("found_by")})
						WHERE CAST(key AS INTEGER) <> candidates.source_id
				) GROUP BY key
			)
		)
		FROM json_each(${part}) AS item
		WHERE candidates.url_key = ${field("url_key")}
			AND EXISTS (
				SELECT 1 FROM json_each(${field("found_by")})
				WHERE CAST(key AS INTEGER) <> candidates.source_id
			);`,
	);
	return [...finds, ...lanes, ...sources, ...weeks, ...hits];
}
