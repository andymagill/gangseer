import { listed } from "../communities/query.ts";
import { secondsPerDay } from "../crawler/checks.ts";
import type { DiscoverySettings } from "../settings.ts";
import { attachedTo } from "../communities/places.ts";
import { isFilteredFind } from "./looks.ts";

const secondsPerWeek = 7 * secondsPerDay;

/** What a lane did in the recent weeks. */
export interface Results {
	/** Requests for its pages and for the looks at its finds. */
	requests: number;
	/** New finds, and how many of them still wait for a person. */
	found: number;
	waiting: number;
	/** Finds that were approved, as a full listing or as a second-hand one. */
	listed: number;
	secondHand: number;
}

/** What the loop has to know about a lane to choose it. */
export interface LoopLane {
	id: number;
	sourceId: number;
	phrase: string;
	language: string;
	tag: string | null;
	/** The first page of its source, with {phrase} and {language} where those go. */
	address: string;
	/** The latest day that a page was opened for it. Empty when it was never tried. */
	triedDay: number | null;
	/** Whether it was left halfway. */
	isUnfinished: boolean;
	/** The normal number of days between two turns. */
	repeatDays: number;
	/** The daily limit of its source. */
	requestsPerDay: number;
	/** The lane it is a variation of. */
	variedFrom: number | null;
	results: Results;
	/** From 0 for the most common language or tag among our listings, to 1 for one without any. */
	rarity: number;
}

export type Variation = Pick<LoopLane, "sourceId" | "phrase" | "language" | "tag"> & {
	variedFrom: number;
};

export const noResults: Results = { requests: 0, found: 0, waiting: 0, listed: 0, secondHand: 0 };

/**
 * What a lane has produced for the effort. Full listings and second-hand ones have a rate of their
 * own, and private settings say what each is worth.
 *
 * Every lane starts as if it already had some results. So one lucky find doesn't decide much, and
 * a lane without recent results is as promising as a new one.
 */
export function scoreLane(
	{ results, rarity }: Pick<LoopLane, "results" | "rarity">,
	settings: DiscoverySettings,
): number {
	const { requests, found, waiting, listed, secondHand } = results;
	// Nobody has judged the finds that wait, so the effort for them doesn't count yet.
	const judged = found === 0 ? 1 : 1 - Math.min(waiting / found, 1);
	const effort = requests * judged + settings.discovery_start_requests;
	const listedRate = (listed + settings.discovery_start_listed) / effort;
	const secondHandRate = (secondHand + settings.discovery_start_second_hand) / effort;
	return (
		(listedRate * settings.discovery_credit_listed +
			secondHandRate * settings.discovery_credit_second_hand) *
		(1 + (rarity * settings.discovery_rare_percent) / 100)
	);
}

/** Whether a lane has cost a lot lately and led to nothing. */
function isUnproductive({ results }: LoopLane, settings: DiscoverySettings): boolean {
	return (
		results.requests >= settings.discovery_slow_requests &&
		results.waiting + results.listed + results.secondHand === 0
	);
}

function isDue(lane: LoopLane, settings: DiscoverySettings, today: number): boolean {
	const times = isUnproductive(lane, settings) ? settings.discovery_slow_times : 1;
	return (
		lane.isUnfinished || lane.triedDay === null || lane.triedDay + lane.repeatDays * times <= today
	);
}

/** The places for untried lanes today. What is lost by rounding is made up on other days. */
function untriedPlaces(limit: number, percent: number, today: number): number {
	const until = (day: number): number => Math.floor((day * limit * percent) / 100);
	return until(today + 1) - until(today);
}

/** The best ones first. Among equals, the sources take turns. */
function rank<Item extends LoopLane>(lanes: Array<Item>, scores: Map<number, number>): Array<Item> {
	const scoreOf = ({ id }: LoopLane): number => scores.get(id) ?? 0;
	const turns = new Map<number, number>();
	return lanes
		.toSorted(
			(a, b) => scoreOf(b) - scoreOf(a) || (a.triedDay ?? 0) - (b.triedDay ?? 0) || a.id - b.id,
		)
		.map((lane) => {
			const turn = turns.get(lane.sourceId) ?? 0;
			turns.set(lane.sourceId, turn + 1);
			return { lane, turn };
		})
		.toSorted((a, b) => scoreOf(b.lane) - scoreOf(a.lane) || a.turn - b.turn)
		.map(({ lane }) => lane);
}

/**
 * The lanes to read today. Most places go to those with the best results, and some always go to
 * lanes that were never tried. Untried ones come first, because the daily limit of a source could
 * otherwise be used up before their turn. Places that one kind can't fill go to the other.
 */
export function chooseLanes<Item extends LoopLane>(
	lanes: Array<Item>,
	settings: DiscoverySettings,
	limit: number,
	today: number,
): Array<Item> {
	const own = new Map(lanes.map((lane) => [lane.id, scoreLane(lane, settings)]));
	// A variation is as promising as the lane it comes from, until it has results of its own.
	const scores = new Map(
		lanes.map(({ id, triedDay, variedFrom }) => {
			const score = own.get(id) ?? 0;
			const from = triedDay === null && variedFrom !== null ? own.get(variedFrom) : undefined;
			return [id, Math.max(score, from ?? 0)];
		}),
	);
	const due = rank(
		lanes.filter((lane) => isDue(lane, settings, today)),
		scores,
	);
	const perSource = new Map<number, number>();
	const chosen = new Set<Item>();
	const take = (from: Array<Item>, places: number): void => {
		const most = Math.min(chosen.size + places, limit);
		for (const lane of from) {
			const taken = perSource.get(lane.sourceId) ?? 0;
			if (chosen.size < most && !chosen.has(lane) && taken < lane.requestsPerDay) {
				chosen.add(lane);
				perSource.set(lane.sourceId, taken + 1);
			}
		}
	};
	const untried = due.filter(({ triedDay }) => triedDay === null);
	take(untried, untriedPlaces(limit, settings.discovery_untried_percent, today));
	take(
		due.filter(({ triedDay }) => triedDay !== null),
		limit,
	);
	take(untried, limit);
	return [...chosen];
}

/**
 * New lanes that are close to successful ones: the same phrase in another language, or another
 * phrase in the same language. Both come from other lanes of the same source, so nothing is
 * searched for that a person didn't choose for it.
 *
 * None are added while more untried lanes wait than one day has places for.
 */
export function varyLanes(
	lanes: Array<LoopLane>,
	settings: DiscoverySettings,
	limit: number,
): Array<Variation> {
	if (lanes.filter(({ triedDay }) => triedDay === null).length >= limit) {
		return [];
	}
	const keyOf = ({ sourceId, phrase, language }: Omit<Variation, "tag" | "variedFrom">): string =>
		JSON.stringify([sourceId, phrase, language]);
	const known = new Set(lanes.map((lane) => keyOf(lane)));
	const rarestFirst = lanes.toSorted((a, b) => b.rarity - a.rarity || a.id - b.id);
	const successful = lanes
		.filter(({ results }) => results.listed + results.secondHand > 0)
		.toSorted((a, b) => scoreLane(b, settings) - scoreLane(a, settings) || a.id - b.id);

	const variationOf = (lane: LoopLane): Variation | undefined => {
		const { sourceId, address, id: variedFrom } = lane;
		for (const other of rarestFirst) {
			if (other.sourceId === sourceId) {
				const { phrase, language, tag } = other;
				const close = [
					// Without a place for it in the address, the page would be the same.
					...(address.includes("{language}") && language !== ""
						? [{ sourceId, phrase: lane.phrase, language, tag: lane.tag, variedFrom }]
						: []),
					...(address.includes("{phrase}") && phrase !== ""
						? [{ sourceId, phrase, language: lane.language, tag, variedFrom }]
						: []),
				].find((variation) => !known.has(keyOf(variation)));
				if (close !== undefined) {
					return close;
				}
			}
		}
		return undefined;
	};

	// One for each successful lane, and only then a second one.
	const added: Array<Variation> = [];
	let before = -1;
	while (before < added.length) {
		before = added.length;
		for (const lane of successful) {
			const variation =
				added.length < settings.discovery_variations_per_day ? variationOf(lane) : undefined;
			if (variation !== undefined) {
				known.add(keyOf(variation));
				added.push(variation);
			}
		}
	}
	return added;
}

/**
 * Counts again how many finds of each lane were approved, by the week they were found in. Going by
 * the finds themselves keeps this right when a decision is late, is undone, or the listing is taken
 * down later.
 */
export async function countApproved(db: D1Database): Promise<void> {
	await db
		.prepare(
			`UPDATE lane_weeks SET approved = counted.listed, second_hand = counted.rumored,
				found = max(found, counted.finds)
			FROM (
				SELECT lane_id, found_at / ${secondsPerWeek} AS week, count(*) AS finds,
					count(*) FILTER (WHERE is_listed AND evidence = 'measured') AS listed,
					count(*) FILTER (WHERE is_listed AND evidence = 'second-hand') AS rumored
				FROM (
					SELECT lane_id, found_at, evidence,
						decision = 'approved' AND coalesce(communities.status = 'listed', 0) AS is_listed
					FROM candidates LEFT JOIN communities ON communities.id = community_id
					WHERE lane_id IS NOT NULL
				)
				GROUP BY lane_id, week
			) AS counted
			WHERE lane_weeks.lane_id = counted.lane_id AND lane_weeks.week = counted.week
				AND (approved <> counted.listed OR second_hand <> counted.rumored)`,
		)
		.run();
}

/** What each lane did in the latest weeks, this one included. Lanes that did nothing are left out. */
export async function readResults(
	db: D1Database,
	today: number,
	weeks: number,
): Promise<Map<number, Results>> {
	const { results } = await db
		.prepare(
			`SELECT lane_id AS id, sum(requests) AS requests, sum(found) AS found,
				sum(approved) AS listed, sum(second_hand) AS secondHand, (
					SELECT count(*) FROM candidates
					WHERE lane_id = lane_weeks.lane_id AND decision = 'pending' AND found_at >= ?1 * ?2
						AND NOT ${isFilteredFind("candidates.id")}
						AND ${attachedTo("candidates.url_key")} IS NULL
				) AS waiting
			FROM lane_weeks WHERE week >= ?1 GROUP BY lane_id`,
		)
		.bind(Math.floor(today / 7) - weeks + 1, secondsPerWeek)
		.all<Results & { id: number }>();
	return new Map(results.map(({ id, ...lane }) => [id, lane]));
}

/** "pt" for "pt-BR", so that all of its variants count as one language. */
const mainLanguage = (code: string): string => code.split("-")[0]?.toLowerCase() ?? "";

function rarity(counts: Map<string, number>, word: string): number {
	const most = Math.max(0, ...counts.values());
	return word === "" || most === 0 ? 0 : 1 - (counts.get(word) ?? 0) / most;
}

/**
 * How rare languages and tags are among our listings, from 0 for the most common one to 1 for one
 * without any. A lane goes by the rarest that it has. One without either is not rare.
 */
export async function readRarity(
	db: D1Database,
): Promise<(lane: Pick<LoopLane, "language" | "tag">) => number> {
	const [languages, tags] = await db.batch<{ word: string; listings: number }>([
		db.prepare(
			`SELECT language AS word, count(*) AS listings FROM communities
			WHERE ${listed} AND language IS NOT NULL GROUP BY language`,
		),
		db.prepare(
			`SELECT tag AS word, count(*) AS listings
			FROM community_tags JOIN communities ON communities.id = community_id
			WHERE ${listed} GROUP BY tag`,
		),
	]);
	const byLanguage = new Map<string, number>();
	for (const { word, listings } of languages?.results ?? []) {
		const language = mainLanguage(word);
		byLanguage.set(language, (byLanguage.get(language) ?? 0) + listings);
	}
	const byTag = new Map((tags?.results ?? []).map(({ word, listings }) => [word, listings]));
	return ({ language, tag }) =>
		Math.max(rarity(byLanguage, mainLanguage(language)), rarity(byTag, tag ?? ""));
}

/** Adds lanes for another day. The database leaves out any that are there already. */
export async function addVariations(db: D1Database, variations: Array<Variation>): Promise<void> {
	if (variations.length === 0) {
		return;
	}
	await db
		.prepare(
			`INSERT INTO lanes (source_id, phrase, language, tag, varied_from)
			SELECT value ->> 'sourceId', value ->> 'phrase', value ->> 'language', value ->> 'tag',
				value ->> 'variedFrom'
			FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
		)
		.bind(JSON.stringify(variations))
		.run();
}
