import type { Legal } from "../legal.ts";
import type { Backing } from "../discovery/backing.ts";
import { findBacking, noBacking } from "../discovery/backing.ts";
import type { LeadMentions } from "../discovery/mentions.ts";
import { findLeadMentions, isLeftOut, mentionedBySeveral } from "../discovery/mentions.ts";
import type { Problem } from "../forms/report.ts";
import type { Unopened } from "../discovery/unopened.ts";
import { sharedFolder } from "../discovery/platforms.ts";
import { filteredCount, isWaiting, waitingCount } from "../discovery/waiting.ts";
import { isFilteredFind } from "../discovery/looks.ts";
import type { Reason } from "../discovery/verdict.ts";
import type { Scope } from "../sorting/scope.ts";
import { heldCount } from "./holds.ts";
import type { Obstacles } from "./decide.ts";
import { findObstacles, isEditable, isLatest } from "./decide.ts";
import type { TypedDetails } from "./details.ts";
import type { Advice, OwnTags } from "./prepared.ts";
import { findPrepared } from "./prepared.ts";
import { lastReason } from "./reject-reasons.ts";

import { tagsOfFinds } from "./tags.ts";

/** Cards are in one to four columns, and this fills the last row in each case. */
export const pageSize = 24;

/** Possible duplicates shown for one find. */
const duplicatesShown = 5;

export interface Waiting {
	finds: number;
	reports: number;
	/** Finds that the filter keeps out of the queue. */
	filtered: number;
	/** Unusual changes on the leaderboards. Null while those are off. */
	held: number | null;
}

export interface Find extends Legal {
	id: number;
	url: string | null;
	url_key: string | null;
	name: string | null;
	/** What sorting made of it, and why. Without a reason it was never sorted. */
	scope: Scope;
	scope_reason: string | null;
	found_at: number;
	decision: string;
	/** The listing it had before a decision was undone. */
	community_id: number | null;
	/** Why the reviewer rejected it before that was undone. */
	reject_reason: string | null;
	source: string;
	/** The rules of its source. A credit is empty when none is asked for, and null when nobody looked. */
	license: string | null;
	license_url: string | null;
	credit_text: string | null;
	source_terms: string | null;
	/** 0 when nothing from its source may be on the site. */
	can_display: number;
	/** The community that mentioned it. */
	from_id: number | null;
	from_slug: string | null;
	from_name: string | null;
	from_language: string | null;
	from_status: string | null;
	/** Why the crawler can't open it, which makes it a possible second-hand listing. */
	unopened: Unopened | null;
	/** How many people its source counted as active, and in how many days. */
	active_people: number | null;
	active_days: number | null;
	/** The approved communities that link to it. */
	mentions: LeadMentions;
	/** The lane that found it first. Empty when no directory or search did. */
	lane_id: number | null;
	/** How many separate sites link to it, and how many sources found it. */
	backing: Backing;
	duplicates: Duplicates;
	/** What stands in the way of listing it. */
	obstacles: Obstacles;
	/** What its listing would say, as far as we know. */
	details: TypedDetails;
	/** What to decide, and why. Empty when nobody worked it out yet. */
	advice: Advice | null;
	/** The tags that it got by itself. Empty when a person chose its tags before. */
	ownTags: OwnTags | null;
}

/** What the database says about a find by itself. */
export type PlainFind = Omit<
	Find,
	"duplicates" | "mentions" | "backing" | "obstacles" | "details" | "advice" | "ownTags"
>;

/** Something we already know that could be the same community. */
export interface Duplicate {
	kind: "listing" | "find" | "removal";
	/** Empty for a listing that was taken down. */
	id: number | null;
	slug: string | null;
	name: string | null;
	language: string | null;
	url: string | null;
	url_key: string | null;
	status: string;
	why: Array<"same address" | "same site" | "same name">;
}

interface Duplicates {
	shown: Array<Duplicate>;
	/** Whether there are more than fit on the page. */
	more: boolean;
}

export interface WaitingReport {
	id: number;
	problem: Problem;
	note: string | null;
	reported_at: number;
	community_id: number;
	slug: string | null;
	name: string;
	language: string | null;
	url: string | null;
	status: string;
	/** The find that it was approved from, whose page edits it. Empty when it can't be edited. */
	find_id: number | null;
	find_key: string | null;
}

export interface Made {
	id: number;
	decision: "approved" | "parked" | "rejected" | "adult" | "undone";
	decided_at: number;
	/** Why it was rejected, if that is known. */
	reason: string | null;
	/** What sorting had suggested by then. */
	suggested: Scope | null;
	is_removal: number;
	/** What the filter had made of it. Empty while the find waits again, or without a look. */
	filter_reason: Reason | null;
	/** 1 when it came to a person only to check the filter. */
	is_check: number | null;
	name: string | null;
	language: string | null;
	address: string | null;
	can_undo: number;
	/** The find that it was about, for the address of its page. */
	find_id: number | null;
	find_key: string | null;
	/** 1 for the approval of a listing that is on the site now. */
	can_edit: number;
}

export async function countWaiting(db: D1Database): Promise<Waiting> {
	const row = await db
		.prepare(
			// In one go, because this is on every page of the review area.
			`SELECT ${waitingCount} AS finds, ${filteredCount} AS filtered,
				(SELECT count(*) FROM reports) AS reports, ${heldCount} AS held`,
		)
		.first<Waiting>();
	return row ?? { finds: 0, reports: 0, filtered: 0, held: null };
}

const findColumns = `SELECT find.id, find.url, find.url_key, find.name, find.scope, find.scope_reason,
		find.found_at, find.decision, find.community_id, find.unopened, find.notice, find.terms,
		find.active_people, find.active_days, find.lane_id, ${lastReason("find.id")} AS reject_reason,
		sources.name AS source, license, license_url, credit_text, sources.terms AS source_terms, sources.can_display,
		origin.id AS from_id, origin.slug AS from_slug,
		origin.name AS from_name, origin.language AS from_language, origin.status AS from_status
	FROM candidates AS find JOIN sources ON sources.id = find.source_id
	LEFT JOIN communities AS origin ON origin.id = find.found_from
		AND NOT ${isLeftOut("find.found_from")}`;

/**
 * Spellings of a name to look for. The database ignores case in A to Z only, so other alphabets
 * need the usual ones spelled out.
 */
export function spellings(name: string): Array<string> {
	const lower = name.toLowerCase();
	return [
		...new Set([
			name,
			lower,
			name.toUpperCase(),
			lower.replace(/^./u, (letter) => letter.toUpperCase()),
			lower.replaceAll(/(?<=^|\s)\S/gu, (letter) => letter.toUpperCase()),
		]),
	];
}

const known = {
	listing: {
		table: "communities",
		columns:
			"known.id, known.slug, known.name, known.language, known.url, known.url_key, known.status",
		// The listing it had before is not a duplicate.
		other: "known.id IS NOT wanted.own",
	},
	find: {
		table: "candidates",
		columns: `known.id, NULL AS slug, known.name, NULL AS language, known.url, known.url_key, CASE
				WHEN known.decision = 'pending' AND known.unbacked = 1 THEN 'unbacked'
				WHEN known.decision = 'pending' AND ${isFilteredFind("known.id")} THEN 'filtered'
				ELSE known.decision
			END AS status`,
		other: "known.id <> wanted.find",
	},
	removal: {
		table: "removals",
		columns:
			"NULL AS id, NULL AS slug, NULL AS name, NULL AS language, NULL AS url, known.url_key, known.status",
		other: "true",
	},
};

/**
 * The addresses at the same host as another one, as ranges of the index on addresses: the host by
 * itself, what is below it, and its front page with a query. On a site that many groups share, the
 * folder with the groups is left out, because that can be most of what we know.
 */
function sameSite(key: string): Array<{ low: string; high: string }> {
	const host = /^[^/?]*/.exec(key)?.[0] ?? key;
	const folder = sharedFolder(key);
	// "!" comes before every character that can follow a host, and "0" right after "/".
	const below =
		folder === undefined
			? [{ low: `${host}/`, high: `${host}0` }]
			: [
					{ low: `${host}/`, high: folder },
					{ low: `${folder.slice(0, -1)}0`, high: `${host}0` },
				];
	return [{ low: host, high: `${host}!` }, ...below, { low: `${host}?`, high: `${host}@` }].filter(
		({ low, high }) => low < high,
	);
}

/** How to look for each kind of duplicate. The database can use an index for all of them. */
const ways = {
	site: "known.url_key >= wanted.text AND known.url_key < wanted.high",
	// On a shared site, the same group and its own pages. Its name can be spelled in another case.
	group: `known.url_key >= wanted.text COLLATE NOCASE
		AND known.url_key < wanted.high COLLATE NOCASE`,
	name: "known.name = wanted.text COLLATE NOCASE",
};

type Match = Omit<Duplicate, "kind" | "why"> & { find: number; exact: number };

async function findDuplicates(
	db: D1Database,
	finds: Array<PlainFind>,
): Promise<Map<number, Duplicates>> {
	const wanted = {
		site: finds.flatMap(({ id, url_key: key, community_id: own }) =>
			key === null
				? []
				: sameSite(key).map(({ low, high }) => ({ find: id, own, key, text: low, high })),
		),
		group: finds.flatMap(({ id, url_key: key, community_id: own }) =>
			key === null || sharedFolder(key) === undefined
				? []
				: [
						{ find: id, own, key, text: key, high: `${key}!` },
						{ find: id, own, key, text: `${key}/`, high: `${key}0` },
					],
		),
		name: finds.flatMap(({ id, name, url_key: key, community_id: own }) =>
			name === null ? [] : spellings(name).map((text) => ({ find: id, own, key, text })),
		),
	};
	const search = (kind: Duplicate["kind"], by: keyof typeof ways): D1PreparedStatement => {
		const { table, columns, other } = known[kind];
		return db
			.prepare(
				`WITH wanted AS MATERIALIZED (
					SELECT value ->> 'find' AS find, value ->> 'own' AS own, value ->> 'key' AS key,
						value ->> 'text' AS text, value ->> 'high' AS high
					FROM json_each(?1)
				), matches AS (
					SELECT DISTINCT wanted.find, ${columns}, known.url_key IS wanted.key AS exact
					FROM wanted JOIN ${table} AS known
						ON ${ways[by]}
					WHERE ${other}
				)
				SELECT * FROM (
					SELECT *, row_number() OVER (PARTITION BY find ORDER BY exact DESC, id DESC) AS place
					FROM matches
				) WHERE place <= ?2 ORDER BY find, place`,
			)
			.bind(JSON.stringify(wanted[by]), duplicatesShown + 1);
	};
	const searches = [
		["listing", "site"],
		["listing", "group"],
		["listing", "name"],
		["find", "site"],
		["find", "group"],
		["find", "name"],
		["removal", "site"],
		["removal", "group"],
	] as const;
	const results = await db.batch<Match>(searches.map(([kind, by]) => search(kind, by)));

	const found = new Map<number, Map<string, Duplicate>>();
	for (const [index, [kind, by]] of searches.entries()) {
		for (const { find, exact, ...match } of results[index]?.results ?? []) {
			const duplicates = found.get(find) ?? new Map<string, Duplicate>();
			found.set(find, duplicates);
			const key = `${kind} ${match.id ?? match.url_key}`;
			const duplicate = duplicates.get(key) ?? {
				kind,
				id: match.id,
				slug: match.slug,
				name: match.name,
				language: match.language,
				url: match.url,
				url_key: match.url_key,
				status: match.status,
				why: [],
			};
			duplicates.set(key, duplicate);
			if (by === "name") {
				duplicate.why.push("same name");
			} else {
				duplicate.why.push(exact === 1 ? "same address" : "same site");
			}
		}
	}
	const weight = ({ why }: Duplicate): number =>
		(why.includes("same address") ? 2 : 0) + (why.includes("same name") ? 1 : 0);
	return new Map(
		[...found].map(([find, duplicates]) => {
			const sorted = [...duplicates.values()].toSorted((a, b) => weight(b) - weight(a));
			return [
				find,
				{ shown: sorted.slice(0, duplicatesShown), more: sorted.length > duplicatesShown },
			];
		}),
	);
}

async function withDetails(db: D1Database, finds: Array<PlainFind>): Promise<Array<Find>> {
	if (finds.length === 0) {
		return [];
	}
	const ids = finds.map(({ id }) => id);
	const [duplicates, mentions, backing, obstacles, prepared] = await Promise.all([
		findDuplicates(db, finds),
		findLeadMentions(db, ids),
		findBacking(db, finds),
		findObstacles(db, ids),
		findPrepared(db, ids),
	]);
	return finds.flatMap((find) => {
		const inTheWay = obstacles.get(find.id);
		const known = prepared.get(find.id);
		return inTheWay === undefined || known === undefined
			? []
			: {
					...find,
					mentions: mentions.get(find.id) ?? { shown: [], total: 0 },
					backing: backing.get(find.id) ?? noBacking,
					duplicates: duplicates.get(find.id) ?? { shown: [], more: false },
					obstacles: inTheWay,
					...known,
				};
	});
}

/**
 * The finds that wait for a decision. Those to approve come first, then others that are prepared,
 * and then the rest. Among each, those that several communities mention lead, then the oldest.
 * With a tag, only the finds that have it, and never those in `without`. A place of a listing isn't
 * among them, because its community already said whose it is.
 */
export async function waitingFinds(
	db: D1Database,
	page: number,
	{ tag = null, without = [] }: { tag?: string | null; without?: Array<number> } = {},
): Promise<Array<Find>> {
	const inQueue = `${isWaiting} AND find.id NOT IN (SELECT value FROM json_each(?3))`;
	// Those with a reason to come first are few, so they are sorted by themselves. The others are in
	// the order of an index, so only as many are read as the page needs. With a tag, those with the
	// tag are all sorted.
	const [some, reason, others] =
		tag === null
			? [
					`SELECT candidate_id AS find FROM prepared_finds
					UNION SELECT candidate_id FROM lead_mentions GROUP BY candidate_id HAVING count(*) > 1`,
					"AND (advice IS NOT NULL OR mentions > 0)",
					`UNION ALL SELECT * FROM (
						SELECT find.id, find.found_at, 0, NULL, 0 FROM candidates AS find
						WHERE ${inQueue} AND find.id NOT IN (SELECT id FROM ahead)
						ORDER BY find.found_at, find.id LIMIT ?1 + ?2
					)`,
				]
			: [`SELECT find FROM (${tagsOfFinds("?4")})`, "", ""];
	const { results } = await db
		.prepare(
			`WITH ahead AS MATERIALIZED (
				SELECT find.id, find.found_at, ${mentionedBySeveral} AS mentions, (
					SELECT iif(advice = 'approved', 2, 1) FROM prepared_finds WHERE candidate_id = find.id
				) AS advice
				FROM (${some}) AS chosen CROSS JOIN candidates AS find
				WHERE find.id = chosen.find AND ${inQueue} ${reason}
			)
			SELECT id FROM (
				SELECT id, found_at, mentions, advice, 1 AS is_ahead FROM ahead ${others}
			) ORDER BY is_ahead DESC, advice DESC, mentions DESC, found_at, id LIMIT ?1 OFFSET ?2`,
		)
		.bind(pageSize, (page - 1) * pageSize, JSON.stringify(without), ...(tag === null ? [] : [tag]))
		.all<{ id: number }>();
	return theseFinds(
		db,
		results.map(({ id }) => id),
	);
}

/** These finds, in the same order. */
export async function theseFinds(db: D1Database, ids: Array<number>): Promise<Array<Find>> {
	const { results } = await db
		.prepare(
			`${findColumns} JOIN json_each(?) AS wanted ON wanted.value = find.id ORDER BY wanted.key`,
		)
		.bind(JSON.stringify(ids))
		.all<PlainFind>();
	return withDetails(db, results);
}

/** The number of the find that an address of the review area stands for. */
export async function findFind(db: D1Database, handle: string): Promise<number | undefined> {
	if (/^[1-9]\d{0,14}$/.test(handle)) {
		return Number(handle);
	}
	const row = await db
		.prepare("SELECT id FROM candidates WHERE url_key = ?")
		.bind(handle)
		.first<{ id: number }>();
	return row?.id;
}

export async function oneFind(db: D1Database, id: number): Promise<Find | undefined> {
	const [find] = await theseFinds(db, [id]);
	return find;
}

/** The reports that wait for a person, oldest first. */
export async function waitingReports(db: D1Database, page: number): Promise<Array<WaitingReport>> {
	const { results } = await db
		.prepare(
			`SELECT reports.id, problem, note, reported_at, reports.community_id, listing.slug,
				listing.name, listing.language, listing.url, listing.status,
				approved.id AS find_id, approved.url_key AS find_key
			FROM reports JOIN communities AS listing ON listing.id = reports.community_id
			LEFT JOIN candidates AS approved ON approved.id = (
				SELECT find.id FROM candidates AS find
				WHERE find.community_id = listing.id AND ${isEditable} ORDER BY find.id LIMIT 1
			)
			ORDER BY reports.id LIMIT ? OFFSET ?`,
		)
		.bind(pageSize, (page - 1) * pageSize)
		.all<WaitingReport>();
	return results;
}

/** What was decided, latest first. One more than fit on a page, to show whether there is a next. */
export async function decisionsMade(db: D1Database, page: number): Promise<Array<Made>> {
	const { results } = await db
		.prepare(
			`SELECT made.id, made.decision, made.decided_at, made.reason, made.suggested,
				made.removal_key IS NOT NULL AS is_removal,
				iif(find.decision = 'pending', NULL, looks.reason) AS filter_reason, looks.is_check,
				coalesce(listing.name, find.name) AS name, listing.language,
				coalesce(find.url, made.removal_key) AS address,
				made.decision = coalesce(find.decision, removals.status) AND ${isLatest} AS can_undo,
				find.id AS find_id, find.url_key AS find_key,
				coalesce(made.decision = 'approved' AND ${isEditable} AND ${isLatest}, 0) AS can_edit
			FROM (SELECT * FROM decisions ORDER BY id DESC LIMIT ? OFFSET ?) AS made
			LEFT JOIN candidates AS find ON find.id = made.candidate_id
			LEFT JOIN looks ON looks.candidate_id = made.candidate_id
			LEFT JOIN removals ON removals.url_key = made.removal_key
			LEFT JOIN communities AS listing
				ON listing.id = find.community_id OR listing.url_key = made.removal_key
			ORDER BY made.id DESC`,
		)
		.bind(pageSize + 1, (page - 1) * pageSize)
		.all<Made>();
	return results;
}
