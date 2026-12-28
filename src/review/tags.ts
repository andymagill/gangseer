import { attachedTo } from "../communities/places.ts";
import { isFilteredFind } from "../discovery/looks.ts";
import type { IconName } from "../starts.ts";
import { isIconName } from "../starts.ts";
import { addReviewer, reviewer } from "./sources.ts";

export const longestLabel = 40;

/** How many listings the page of a tag shows at once. */
export const listingsShown = 100;

export interface Tag {
	/** The word in addresses and in `community_tags`. It never changes. */
	tag: string;
	/** What people read. */
	label: string;
	group: string;
	/** How many listings have it, hidden and parked ones included. */
	listings: number;
	/** How many finds in the queue have it. */
	finds: number;
	/** How many more the filter keeps out of the queue. */
	filtered: number;
	/** How often its list was opened lately. Empty while nothing is counted. */
	visits: number | null;
}

/** A listing with a certain tag. */
export interface Tagged {
	id: number;
	name: string;
	summary: string | null;
	language: string | null;
	status: string;
}

const waits = `decision = 'pending' AND ${attachedTo("candidates.url_key")} IS NULL`;

/**
 * The tags of the finds without a decision, as `find` and `tag`: those of the listing it had
 * before, or else the ones that were worked out or that they got by themselves.
 */
export const tagsOfFinds = `SELECT candidates.id AS find, item.value AS tag
	FROM candidates JOIN prepared_finds ON candidate_id = candidates.id
	JOIN json_each(prepared_finds.tags) AS item
	WHERE ${waits} AND candidates.community_id IS NULL
	UNION SELECT candidates.id, tag FROM candidates JOIN find_tags ON candidate_id = candidates.id
	WHERE ${waits} AND candidates.community_id IS NULL
	UNION SELECT candidates.id, tag
	FROM candidates JOIN community_tags ON community_tags.community_id = candidates.community_id
	WHERE ${waits}`;

/** Every tag, by group. */
export async function findTags(db: D1Database): Promise<Array<Tag>> {
	const { results } = await db
		.prepare(
			`WITH waiting AS (
				SELECT tag, count(*) AS everything, sum(${isFilteredFind("find")}) AS filtered
				FROM (${tagsOfFinds}) GROUP BY tag
			)
			SELECT tags.tag, label, group_name AS "group", coalesce(everything - filtered, 0) AS finds,
				coalesce(filtered, 0) AS filtered,
				(SELECT count(*) FROM community_tags WHERE community_tags.tag = tags.tag) AS listings,
				(SELECT coalesce((
					SELECT sum(visits) FROM tag_visits
					WHERE tag_visits.tag = tags.tag AND day > unixepoch() / 86400 - value
				), 0) FROM settings WHERE name = 'highlight_days' AND value > 0) AS visits
			FROM tags LEFT JOIN waiting ON waiting.tag = tags.tag
			ORDER BY group_name, label`,
		)
		.all<Tag>();
	return results;
}

export function byGroup(tags: Array<Tag>): Array<{ group: string; tags: Array<Tag> }> {
	const names = [...new Set(tags.map(({ group }) => group))];
	return names.map((group) => ({ group, tags: tags.filter((tag) => tag.group === group) }));
}

/** An unknown tag is shown as it is. */
export function labelOf(tags: Array<Tag>, word: string): string {
	return tags.find(({ tag }) => tag === word)?.label ?? word;
}

/** The listings with a tag, by name. */
export async function findTagged(
	db: D1Database,
	tag: string,
	page: number,
): Promise<Array<Tagged>> {
	const { results } = await db
		.prepare(
			`SELECT id, name, summary, language, status
			FROM community_tags JOIN communities ON communities.id = community_id
			WHERE tag = ? ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`,
		)
		.bind(tag, listingsShown, (page - 1) * listingsShown)
		.all<Tagged>();
	return results;
}

function clean(text: string | null): string {
	return (text ?? "").replaceAll(/\s+/g, " ").trim();
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The word for addresses, such as "role-playing" for "Role-playing". */
function wordFor(label: string): string {
	return label
		.normalize("NFKD")
		.replaceAll(/\p{M}/gu, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-|-$/g, "");
}

/** The tag it is about now, or why nothing was changed. */
export type Outcome = { tag: string } | { problem: string };

/** What was typed, with a group that is already there in its usual spelling. */
function readTyped(
	tags: Array<Tag>,
	typedLabel: string | null,
	typedGroup: string | null,
): { label: string; group: string } | { problem: string } {
	const label = clean(typedLabel);
	const group = clean(typedGroup);
	if (label === "" || group === "") {
		return { problem: "A tag needs a name and a group." };
	}
	if (label.length > longestLabel || group.length > longestLabel) {
		return { problem: `A name can have ${longestLabel} characters at most.` };
	}
	return { label, group: tags.find((tag) => same(tag.group, group))?.group ?? group };
}

/** Adds a tag. One that was merged into another before starts again as a tag of its own. */
function insert(
	db: D1Database,
	tag: string,
	label: string,
	group: string,
): Array<D1PreparedStatement> {
	return [
		db.prepare("DELETE FROM old_tags WHERE tag = ?").bind(tag),
		db
			.prepare("INSERT INTO tags (tag, label, group_name) VALUES (?, ?, ?)")
			.bind(tag, label, group),
	];
}

function newWord(tags: Array<Tag>, label: string): Outcome {
	const word = wordFor(label);
	if (word === "") {
		return { problem: "The name of a tag needs a letter from A to Z or a number." };
	}
	const taken = tags.find((tag) => tag.tag === word || same(tag.label, label));
	return taken === undefined
		? { tag: word }
		: { problem: `There is already a tag like that: ${taken.label}.` };
}

export async function addTag(
	db: D1Database,
	typedLabel: string | null,
	typedGroup: string | null,
): Promise<Outcome> {
	const tags = await findTags(db);
	const typed = readTyped(tags, typedLabel, typedGroup);
	if ("problem" in typed) {
		return typed;
	}
	const outcome = newWord(tags, typed.label);
	if ("tag" in outcome) {
		await db.batch(insert(db, outcome.tag, typed.label, typed.group));
	}
	return outcome;
}

/** Changes the name or group of a tag. Its word in addresses stays. */
export async function editTag(
	db: D1Database,
	tag: string,
	typedLabel: string | null,
	typedGroup: string | null,
): Promise<Outcome> {
	const tags = await findTags(db);
	const typed = readTyped(tags, typedLabel, typedGroup);
	if ("problem" in typed) {
		return typed;
	}
	if (tags.some((other) => other.tag !== tag && same(other.label, typed.label))) {
		return { problem: "Another tag has that name. You can merge them instead." };
	}
	await db
		.prepare("UPDATE tags SET label = ?, group_name = ? WHERE tag = ?")
		.bind(typed.label, typed.group, tag)
		.run();
	return { tag };
}

/** Renames a group. With the name of another group, the two become one. */
export async function renameGroup(
	db: D1Database,
	group: string,
	typedName: string | null,
): Promise<boolean> {
	const name = clean(typedName);
	if (name === "" || name.length > longestLabel) {
		return false;
	}
	const tags = await findTags(db);
	const known = tags.find((tag) => tag.group !== group && same(tag.group, name))?.group;
	const [, , renamed] = await db.batch([
		// The icon goes along, unless the other group has one already.
		db
			.prepare(
				`INSERT INTO group_icons (group_name, icon) SELECT ?2, icon FROM group_icons
				WHERE group_name = ?1 ON CONFLICT DO NOTHING`,
			)
			.bind(group, known ?? name),
		db
			.prepare("DELETE FROM group_icons WHERE group_name = ?1 AND group_name <> ?2")
			.bind(group, known ?? name),
		db.prepare("UPDATE tags SET group_name = ? WHERE group_name = ?").bind(known ?? name, group),
	]);
	return (renamed?.meta.changes ?? 0) > 0;
}

/** The icon of each group that has one, by its name in small letters. */
export async function findGroupIcons(db: D1Database): Promise<Map<string, IconName>> {
	const { results } = await db
		.prepare("SELECT group_name, icon FROM group_icons")
		.all<{ group_name: string; icon: string }>();
	return new Map(
		results.flatMap(({ group_name: group, icon }) =>
			isIconName(icon) ? [[group.toLowerCase(), icon] as const] : [],
		),
	);
}

/** Gives a group one of the icons, or takes its own away when `typed` is empty. */
export async function setGroupIcon(
	db: D1Database,
	group: string,
	typed: string | null,
): Promise<boolean> {
	const own = (await findTags(db)).find((tag) => same(tag.group, group))?.group;
	if (own === undefined) {
		return false;
	}
	if (typed === null || typed === "") {
		await db.prepare("DELETE FROM group_icons WHERE group_name = ?").bind(own).run();
		return true;
	}
	if (!isIconName(typed)) {
		return false;
	}
	await db
		.prepare(
			`INSERT INTO group_icons (group_name, icon) VALUES (?, ?)
			ON CONFLICT DO UPDATE SET group_name = excluded.group_name, icon = excluded.icon`,
		)
		.bind(own, typed)
		.run();
	return true;
}

/** Whether a JSON list has the tag ?1. */
const has = (list: string): string => `EXISTS (SELECT 1 FROM json_each(${list}) WHERE value = ?1)`;

/** A JSON list with ?2 in place of ?1, or without ?1 when ?2 is empty. */
const changed = (list: string): string => `(
	SELECT json_group_array(tag) FROM (
		SELECT DISTINCT iif(value = ?1, ?2, value) AS tag FROM json_each(${list})
		WHERE value <> ?1 OR ?2 IS NOT NULL ORDER BY tag
	)
)`;

/**
 * Puts another tag in place of one, everywhere, or takes it away when `other` is empty. That
 * includes the lists of waiting finds and the tags that are withheld because of their source.
 */
function replaceTag(db: D1Database, tag: string, other: string | null): Array<D1PreparedStatement> {
	return [
		db
			.prepare(
				`INSERT INTO community_tags (community_id, tag)
				SELECT community_id, ?2 FROM community_tags WHERE tag = ?1 AND ?2 IS NOT NULL
				ON CONFLICT DO NOTHING`,
			)
			.bind(tag, other),
		db.prepare("DELETE FROM community_tags WHERE tag = ?").bind(tag),
		// What is kept of other details isn't JSON.
		db
			.prepare(
				`UPDATE detail_sources SET kept = ${changed("kept")}
				WHERE withheld = 1 AND detail = 'tags' AND ${has("iif(detail = 'tags', kept, '[]')")}`,
			)
			.bind(tag, other),
		db
			.prepare(`UPDATE prepared_finds SET tags = ${changed("tags")} WHERE ${has("tags")}`)
			.bind(tag, other),
		db
			.prepare(
				`INSERT INTO find_tags (candidate_id, tag, basis, added_at)
				SELECT candidate_id, ?2, basis, added_at FROM find_tags WHERE tag = ?1 AND ?2 IS NOT NULL
				ON CONFLICT DO NOTHING`,
			)
			.bind(tag, other),
		db.prepare("DELETE FROM find_tags WHERE tag = ?").bind(tag),
		db
			.prepare(
				`INSERT INTO tag_visits (day, tag, visits)
				SELECT day, ?2, visits FROM tag_visits WHERE tag = ?1 AND ?2 IS NOT NULL
				ON CONFLICT DO UPDATE SET visits = visits + excluded.visits`,
			)
			.bind(tag, other),
		db.prepare("DELETE FROM tag_visits WHERE tag = ?").bind(tag),
		db.prepare("UPDATE lanes SET tag = ?2 WHERE tag = ?1").bind(tag, other),
	];
}

/** Makes one tag of two. Links to the first lead to the second from then on. */
export async function mergeTag(db: D1Database, tag: string, into: string): Promise<void> {
	await db.batch([
		...replaceTag(db, tag, into),
		db.prepare("UPDATE old_tags SET merged_into = ?2 WHERE merged_into = ?1").bind(tag, into),
		db.prepare("INSERT INTO old_tags (tag, merged_into) VALUES (?, ?)").bind(tag, into),
		db.prepare("DELETE FROM tags WHERE tag = ?").bind(tag),
	]);
}

export async function deleteTag(db: D1Database, tag: string): Promise<void> {
	await db.batch([
		...replaceTag(db, tag, null),
		db.prepare("DELETE FROM old_tags WHERE merged_into = ?").bind(tag),
		db.prepare("DELETE FROM tags WHERE tag = ?").bind(tag),
	]);
}

/**
 * Gives some of the listings with a tag another one, which is how a tag is split. The other tag is
 * new when no tag has that name yet, and starts in the same group. They keep the first tag
 * too, because tags can overlap, unless `move` is set.
 */
export async function splitTag(
	db: D1Database,
	tag: string,
	typedLabel: string | null,
	listings: Array<number>,
	move: boolean,
): Promise<Outcome> {
	const tags = await findTags(db);
	const typed = readTyped(tags, typedLabel, tags.find((known) => known.tag === tag)?.group ?? "");
	if ("problem" in typed) {
		return typed;
	}
	if (listings.length === 0) {
		return { problem: "Tick at least one listing." };
	}
	const known = tags.find(({ label }) => same(label, typed.label));
	const outcome = known === undefined ? newWord(tags, typed.label) : { tag: known.tag };
	if ("problem" in outcome) {
		return outcome;
	}
	if (outcome.tag === tag) {
		return { problem: "These listings already have that tag. Type the name of another one." };
	}
	const ids = JSON.stringify(listings);
	const chosen = "tag = ?1 AND community_id IN (SELECT value FROM json_each(?2))";
	await db.batch([
		...(known === undefined ? insert(db, outcome.tag, typed.label, typed.group) : []),
		addReviewer(db),
		db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT community_id, 'tags', ${reviewer} FROM community_tags WHERE ${chosen}
				ON CONFLICT DO UPDATE SET source_id = excluded.source_id`,
			)
			.bind(tag, ids),
		db
			.prepare(
				`INSERT INTO community_tags (community_id, tag)
				SELECT community_id, ?3 FROM community_tags WHERE ${chosen} ON CONFLICT DO NOTHING`,
			)
			.bind(tag, ids, outcome.tag),
		...(move ? [db.prepare(`DELETE FROM community_tags WHERE ${chosen}`).bind(tag, ids)] : []),
	]);
	return outcome;
}
