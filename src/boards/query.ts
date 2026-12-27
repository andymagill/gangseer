import type { Credit } from "../communities/credits.ts";
import { findCredits } from "../communities/credits.ts";
import type { TagChoice } from "../communities/tag-choices.ts";
import type { TagName } from "../communities/topics.ts";
import { findTagsOf } from "../communities/topics.ts";
import type { BoardSettings } from "../settings.ts";
import type { BoardView } from "./boards.ts";
import { columns, onBoard } from "./boards.ts";

/** A community on a board. The numbers are the ones it was ranked with. */
export interface Ranked {
	id: number;
	slug: string | null;
	/** Communities with the same score share a rank. */
	rank: number;
	name: string;
	summary: string | null;
	tags: Array<TagName>;
	language: string | null;
	region: string | null;
	last_post_day: number | null;
	posts_per_day: number | null;
	intensity: number | null;
	steady_weeks: number | null;
	posts_recent: number | null;
	posts_before: number | null;
	founded_year: number | null;
}

export interface Board {
	/** Empty while too few communities can be ranked. */
	ranked: Array<Ranked>;
	/** The latest day that any of them was worked out. */
	day: number | null;
	/** The tag that the board is limited to. One that was merged has the name of what it became. */
	tag: TagName | null;
	/** The languages and tags that leave enough communities to rank. */
	languages: Array<string>;
	tags: Array<Omit<TagChoice, "count">>;
	credits: Array<Credit>;
}

export async function findBoard(
	db: D1Database,
	view: BoardView,
	settings: BoardSettings,
	today: number,
): Promise<Board> {
	const { score, order } = columns[view.board];
	const { where, values } = onBoard(view, today);
	const whole = onBoard({ board: view.board }, today);
	const everyone = `WITH everyone AS MATERIALIZED (
		SELECT communities.id, language FROM board_numbers
		JOIN communities ON communities.id = community_id WHERE ${whole.where}
	)`;
	const [found, languages, tags, tag] = await Promise.all([
		db
			.prepare(
				`SELECT communities.id, rank() OVER (ORDER BY ${score} ${order}) AS rank,
					slug, name, summary, language, region, last_post_day, posts_per_day, intensity, steady_weeks,
					posts_recent, posts_before, board_numbers.founded_year, day,
					count(*) OVER () AS total
				FROM board_numbers JOIN communities ON communities.id = community_id
				WHERE ${where}
				ORDER BY ${score} ${order}, last_post_day DESC, communities.id LIMIT ?`,
			)
			.bind(...values, settings.board_places)
			.all<Omit<Ranked, "tags"> & { day: number; total: number }>(),
		db
			.prepare(
				`${everyone}
				SELECT substr(language, 1, instr(language || '-', '-') - 1) AS value FROM everyone
				WHERE language IS NOT NULL GROUP BY 1 HAVING count(*) >= ?`,
			)
			.bind(...whole.values, settings.board_min_ranked)
			.all<{ value: string }>(),
		db
			.prepare(
				`${everyone}
				SELECT tags.tag, label, group_name AS "group"
				FROM everyone JOIN community_tags ON community_id = everyone.id
				JOIN tags ON tags.tag = community_tags.tag
				GROUP BY tags.tag HAVING count(*) >= ?
				ORDER BY (SELECT count(*) FROM tags AS peers WHERE peers.group_name = tags.group_name) DESC,
					group_name, label`,
			)
			.bind(...whole.values, settings.board_min_ranked)
			.all<Omit<TagChoice, "count">>(),
		view.tag === undefined
			? null
			: db
					.prepare(
						`SELECT tag, label FROM tags
						WHERE tag = coalesce((SELECT merged_into FROM old_tags WHERE tag = ?1), ?1)`,
					)
					.bind(view.tag)
					.first<TagName>(),
	]);
	const { results } = found;
	const hasEnough = (results[0]?.total ?? 0) >= settings.board_min_ranked;
	const rows = hasEnough ? results : [];
	const ids = rows.map(({ id }) => id);
	const [tagsOf, credits] = await Promise.all([
		findTagsOf(db, ids),
		findCredits(db, {
			listings: ids,
			foundedOf: view.board === "longest-running" ? ids : [],
		}),
	]);
	return {
		ranked: rows.map(({ day: _, total: __, ...row }) => ({
			...row,
			tags: tagsOf.get(row.id) ?? [],
		})),
		day: hasEnough ? Math.max(...rows.map(({ day }) => day)) : null,
		tag: tag ?? (view.tag === undefined ? null : { tag: view.tag, label: view.tag }),
		languages: languages.results.map(({ value }) => value),
		tags: tags.results,
		credits,
	};
}
