import { isMerged } from "../communities/merged.ts";
import type { Settings } from "../settings.ts";
import type { Problem } from "./fetch.ts";
import type { Counts, Software } from "./forums.ts";

export const secondsPerDay = 86_400;

export interface DueCheck {
	id: number;
	url: string;
	/** When the last good reading was taken, in Unix seconds. */
	checkedAt: number | null;
}

/** What a finished check found. Missing numbers are left out. */
export interface Reading extends Counts {
	software: Software;
	newTopics?: number;
}

// A community that was taken down is left alone, and so is a listing that is part of another now.
const due = `FROM checks JOIN communities ON communities.id = checks.community_id
	WHERE status IN ('listed', 'hidden') AND evidence = 'measured'
	AND coalesce(retry_day, last_checked_at / ${secondsPerDay} + every_days, 0) <= ?1
	AND NOT EXISTS (
		SELECT 1 FROM removals
		WHERE removals.url_key = communities.url_key AND removals.status <> 'rejected'
	)
	AND NOT ${isMerged("communities.id")}`;

/** The checks that are due, those that have waited longest first, and how many there are in all. */
export async function findDueChecks(
	db: D1Database,
	today: number,
	limit: number,
): Promise<{ total: number; checks: Array<DueCheck> }> {
	const { results } = await db
		.prepare(
			`SELECT communities.id, last_checked_at AS checkedAt, count(*) OVER () AS total,
				coalesce(
					(SELECT min(url) FROM community_links WHERE community_id = communities.id AND kind = 'forum'),
					communities.url
				) AS url
			${due}
			ORDER BY coalesce(retry_day, last_checked_at / ${secondsPerDay} + every_days, 0), communities.id
			LIMIT ?2`,
		)
		.bind(today, limit)
		.all<DueCheck & { total: number }>();
	return {
		total: results[0]?.total ?? 0,
		checks: results.map(({ id, url, checkedAt }) => ({ id, url, checkedAt })),
	};
}

function sum(results: Array<D1Result>): number {
	return results.reduce((total, { meta }) => total + meta.rows_written, 0);
}

interface Current {
	members: number | null;
	posts_total: number | null;
	last_post_day: number | null;
	last_checked_at: number | null;
	every_days: number;
	failures: number;
}

function daysUntilNextCheck(
	lastPostDay: number | null,
	mayGrow: boolean,
	today: number,
	settings: Settings,
): number {
	if (mayGrow) {
		return settings.crawler_lively_every_days;
	}
	if (lastPostDay === null) {
		return settings.crawler_quiet_every_days;
	}
	const silentDays = today - lastPostDay;
	if (silentDays <= settings.crawler_lively_within_days) {
		return settings.crawler_lively_every_days;
	}
	return silentDays <= settings.crawler_quiet_within_days
		? settings.crawler_quiet_every_days
		: settings.crawler_dormant_every_days;
}

/**
 * Stores a reading and returns the number of rows written. A reading that shows nothing new only
 * updates the time of the check, which pages need to show how old a number is.
 */
export async function saveReading(
	db: D1Database,
	id: number,
	reading: Reading,
	now: number,
	settings: Settings,
): Promise<number> {
	const current = await db
		.prepare(
			`SELECT members, posts_total, last_post_day, last_checked_at, every_days, failures
			FROM communities JOIN checks ON checks.community_id = communities.id WHERE communities.id = ?`,
		)
		.bind(id)
		.first<Current>();
	if (current === null) {
		// It was taken off the schedule while the check was running.
		return 0;
	}
	const today = Math.floor(now / secondsPerDay);
	const posts = reading.posts ?? null;
	const members = reading.members ?? null;
	const newTopics = reading.newTopics ?? null;
	const grew =
		(newTopics ?? 0) > 0 ||
		(posts !== null && current.posts_total !== null && posts > current.posts_total);

	let lastPostDay = current.last_post_day;
	if (reading.lastPostAt !== undefined) {
		lastPostDay = Math.floor(reading.lastPostAt / secondsPerDay);
	} else if (grew && today - Math.floor((current.last_checked_at ?? 0) / secondsPerDay) <= 1) {
		// The page shows no dates, but something was posted since yesterday's check.
		lastPostDay = today;
	}

	const firstDailyWeek = Math.floor((today - settings.history_daily_for_days) / 7);
	const statements = [
		db
			.prepare(
				`UPDATE communities SET software = ?2, members = ?3, posts_total = ?4, online = ?5,
				last_post_day = ?6, last_checked_at = ?7, lately_days = ?8, lately_posts = ?9,
				lately_people = ?10 WHERE id = ?1`,
			)
			.bind(
				id,
				reading.software,
				members,
				posts,
				reading.online ?? null,
				lastPostDay,
				now,
				reading.lately?.days ?? null,
				reading.lately?.posts ?? null,
				reading.lately?.people ?? null,
			),
	];
	const hasCounts = posts !== null || members !== null || newTopics !== null;
	// The number online differs at every check, so by itself it is not worth a row.
	if (
		hasCounts &&
		(grew ||
			posts !== current.posts_total ||
			members !== current.members ||
			current.last_checked_at === null)
	) {
		statements.push(
			db
				.prepare(
					`INSERT INTO history (community_id, day, posts_total, members, online, new_topics)
					VALUES (?1, ?2, ?3, ?4, ?5, ?6)
					ON CONFLICT DO UPDATE SET posts_total = excluded.posts_total, members = excluded.members,
						online = excluded.online,
						new_topics = coalesce(new_topics + excluded.new_topics, excluded.new_topics, new_topics)`,
				)
				.bind(id, today, posts, members, reading.online ?? null, newTopics),
			// Thins old readings to the last one of each week, keeping the week's count of new topics.
			db
				.prepare(
					`UPDATE history SET new_topics = (
						SELECT sum(new_topics) FROM history AS week
						WHERE week.community_id = history.community_id AND week.day / 7 = history.day / 7
					)
					WHERE community_id = ?1 AND day / 7 < ?2 AND new_topics IS NOT NULL
						AND EXISTS (
							SELECT 1 FROM history AS earlier WHERE earlier.community_id = history.community_id
							AND earlier.day / 7 = history.day / 7 AND earlier.day < history.day
						)
						AND NOT EXISTS (
							SELECT 1 FROM history AS later WHERE later.community_id = history.community_id
							AND later.day / 7 = history.day / 7 AND later.day > history.day
						)`,
				)
				.bind(id, firstDailyWeek),
			db
				.prepare(
					`DELETE FROM history WHERE community_id = ?1 AND day / 7 < ?2 AND EXISTS (
						SELECT 1 FROM history AS later WHERE later.community_id = history.community_id
						AND later.day / 7 = history.day / 7 AND later.day > history.day
					)`,
				)
				.bind(id, firstDailyWeek),
		);
	}
	// Without any date, only a second total soon after the first can show whether anyone posts.
	const isFirstTotal = posts !== null && current.posts_total === null && lastPostDay === null;
	const everyDays = daysUntilNextCheck(lastPostDay, grew || isFirstTotal, today, settings);
	if (everyDays !== current.every_days || current.failures > 0) {
		statements.push(
			db
				.prepare(
					`UPDATE checks SET every_days = ?2, failures = 0, problem = NULL, retry_day = NULL,
					moved_to = NULL WHERE community_id = ?1`,
				)
				.bind(id, everyDays),
		);
	}
	return sum(await db.batch(statements));
}

/** Problems that often pass by themselves, so they are tried again soon. */
export const passing = new Set<Problem>([
	"busy",
	"crashed",
	"not-found",
	"server-error",
	"timeout",
	"unreachable",
]);

/**
 * Records a check that failed and returns the number of rows written. The last good numbers stay.
 * After a refusal the site is left alone for as long as a dormant one.
 */
export async function saveProblem(
	db: D1Database,
	id: number,
	problem: Problem,
	now: number,
	settings: Settings,
	movedTo?: string,
): Promise<number> {
	const longest = settings.crawler_dormant_every_days;
	const result = await db
		.prepare(
			`UPDATE checks SET failures = failures + 1, problem = ?2, moved_to = ?3,
			-- 1, 2, 4, 8 days and so on for a problem that may pass.
			retry_day = ?4 + CASE WHEN ?5 THEN min(1 << min(failures, 20), ?6) ELSE ?6 END
			WHERE community_id = ?1`,
		)
		.bind(
			id,
			problem,
			movedTo ?? null,
			Math.floor(now / secondsPerDay),
			passing.has(problem) ? 1 : 0,
			longest,
		)
		.run();
	return result.meta.rows_written;
}
