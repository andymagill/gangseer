import { addressKey, isPublicAddress, parseAddress, siteOf, withoutTracking } from "../address.ts";
import type { Errand, ErrandKind } from "../crawler/errands.ts";
import type { Problem } from "../crawler/fetch.ts";
import { sourceName as suggestions } from "../forms/submit.ts";
import { readDiscoverySettings } from "../settings.ts";
import type { Lead } from "./leads.ts";
import { hasRoom, recordEffort, saveLeads } from "./leads.ts";
import {
	addVariations,
	chooseLanes,
	countApproved,
	noResults,
	readRarity,
	readResults,
	varyLanes,
} from "./loop.ts";
import { saveCounted } from "./looks.ts";
import { platformGroup, sharedFolder } from "./platforms.ts";
import type { FoundLead } from "./reader.ts";
import type { SourceLane } from "./sources.ts";
import {
	clearSourceProblem,
	continueLane,
	dayOf,
	findDueLanes,
	findLane,
	findOpenLanes,
	findRemoved,
	saveSourceProblem,
	startPage,
	takeRequest,
} from "./sources.ts";

/** Keeps a page made to be huge from filling the database in one go. */
const mostLeads = 500;
const longestAddress = 500;
const longestName = 100;

/** Problems with one page. Opening it again soon wouldn't help. */
const lasting = new Set<Problem>(["not-found", "too-large", "wrong-type"]);

/** The page where the lane starts, or undefined when the source is set up wrong. */
function firstPage({ setup, lane }: SourceLane): URL | undefined {
	const url = setup === undefined ? null : URL.parse(setup.reader.firstPage(setup.source, lane));
	return url !== null && isPublicAddress(url) ? url : undefined;
}

/** How many pages were opened for the lane before the one in the errand. */
function pagesBefore({ state }: Errand): number {
	return typeof state === "number" ? state : 0;
}

/** Drops what is invisible or changes the direction of the text around it, and shortens the rest. */
function cleanName(name: string): string {
	return name
		.replaceAll(/\s+/g, " ")
		.replaceAll(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "")
		.trim()
		.slice(0, longestName)
		.replace(/[\uD800-\uDBFF]$/, "")
		.toWellFormed();
}

/**
 * The groups on a page, each once. A site's links to itself lead to more of the site, unless it is a
 * site that many groups share, such as a server of Lemmy, and the link leads to one of them.
 */
function pickLeads(found: Array<FoundLead>, site: string): Map<string, FoundLead> {
	const leads = new Map<string, FoundLead>();
	for (const { url: address, name = "", notice, terms, active } of found) {
		const link = parseAddress(address);
		// Every link to one group on a platform gives the same address, so it is found only once.
		const url = link && parseAddress(platformGroup(link)?.url ?? withoutTracking(link));
		const key = url && addressKey(url.href);
		if (
			leads.size < mostLeads &&
			url !== undefined &&
			key !== undefined &&
			url.href.length <= longestAddress &&
			(siteOf(url) !== site || sharedFolder(key) !== undefined)
		) {
			// A picture often links to the same place, without a name.
			const known = leads.get(key);
			leads.set(key, {
				url: url.href,
				name: known?.name || cleanName(name),
				notice: known?.notice ?? notice,
				terms: known?.terms ?? terms,
				active: known?.active ?? active,
			});
		}
	}
	return leads;
}

/** The next page, unless it is on another site, whose terms nobody has read. */
function nextPage(address: string | undefined, current: URL): string | undefined {
	const url = address === undefined ? null : URL.parse(address);
	return url !== null &&
		isPublicAddress(url) &&
		siteOf(url) === siteOf(current) &&
		url.href !== current.href &&
		url.href.length <= longestAddress
		? url.href
		: undefined;
}

/**
 * The lanes to read today. With its private settings, the loop goes by what each lane has led to,
 * and adds variations of successful ones for another day. Without them, all take turns.
 */
async function pickLanes(db: D1Database, today: number, limit: number): Promise<Array<SourceLane>> {
	const settings = await readDiscoverySettings(db);
	if (settings === undefined) {
		return await findDueLanes(db, today, limit);
	}
	await countApproved(db);
	const [open, results, rarityOf] = await Promise.all([
		findOpenLanes(db, today),
		readResults(db, today, settings.discovery_recent_weeks),
		readRarity(db),
	]);
	const lanes = open.map((lane) => ({
		...lane,
		results: results.get(lane.id) ?? noResults,
		rarity: rarityOf(lane),
	}));
	await addVariations(db, varyLanes(lanes, settings, limit));
	return chooseLanes(lanes, settings, limit, today).map(({ lane }) => lane);
}

/**
 * Reads the lanes of discovery: every combination of a source, a phrase and a language. The
 * readers know the kinds of source, and sources.ts keeps to the rules of each.
 */
export const laneErrands: ErrandKind = {
	perDay: "discovery_lanes_per_day",

	async plan(db, today, limit) {
		if (!(await hasRoom(db))) {
			return [];
		}
		const lanes = (await pickLanes(db, today, limit)).map((lane) => ({
			...lane,
			first: firstPage(lane),
		}));
		const removed = await findRemoved(
			db,
			lanes.flatMap(({ first }) =>
				first === undefined ? [] : [siteOf(first), addressKey(first.href) ?? ""],
			),
		);
		const errands: Array<Errand> = [];
		const problems = new Map<number, "setup" | "removed">();
		for (const { id, sourceId, first, nextUrl, pages } of lanes) {
			if (first === undefined) {
				problems.set(sourceId, "setup");
			} else if (removed.has(siteOf(first)) || removed.has(addressKey(first.href) ?? "")) {
				problems.set(sourceId, "removed");
			} else {
				// The source may have moved to another address since the lane was left halfway.
				const next = nextUrl === null ? null : URL.parse(nextUrl);
				errands.push(
					next !== null && siteOf(next) === siteOf(first)
						? { key: String(id), url: next.href, state: pages }
						: { key: String(id), url: first.href, state: 0 },
				);
			}
		}
		for (const [sourceId, problem] of problems) {
			await saveSourceProblem(db, sourceId, problem, today);
		}
		return errands;
	},

	async mayRequest(db, errand, now) {
		const today = dayOf(now);
		const lane = await findLane(db, Number(errand.key), today);
		if (lane === undefined) {
			return false;
		}
		const first = firstPage(lane);
		const url = new URL(errand.url);
		if (first === undefined || siteOf(url) !== siteOf(first)) {
			// Whoever read the terms read those of the old site.
			await saveSourceProblem(db, lane.sourceId, first === undefined ? "setup" : "moved", today);
			return false;
		}
		if (!(await hasRoom(db)) || !(await takeRequest(db, lane.sourceId, today))) {
			if (lane.nextUrl === null && lane.triedDay === today) {
				// A limit was reached on the way to this page, so another day goes on from here.
				await continueLane(db, lane.id, errand.url, pagesBefore(errand));
			}
			return false;
		}
		await startPage(db, lane.id, today);
		await recordEffort(db, lane.id, { requests: 1, found: 0 }, now);
		return true;
	},

	async read(db, errand, opened, now) {
		const today = dayOf(now);
		const pages = pagesBefore(errand) + 1;
		const lane = await findLane(db, Number(errand.key), today);
		if (lane?.setup === undefined) {
			// It was switched off or changed while the page was being opened.
			return undefined;
		}
		const more = pages < lane.pagesPerLane;
		if ("problem" in opened) {
			const { problem } = opened;
			// Many lists end in a missing page, or close all pages but the first to crawlers.
			if (pages > 1 && (problem === "not-found" || problem === "robots")) {
				return undefined;
			}
			await saveSourceProblem(db, lane.sourceId, problem, today);
			if (problem === "busy") {
				// The page was never read, so the lane goes on with it once the source has had its rest.
				await continueLane(db, lane.id, errand.url, pages - 1);
			} else if (more && !lasting.has(problem)) {
				await continueLane(db, lane.id, errand.url, pages);
			}
			return undefined;
		}

		const { page } = opened;
		const { reader, source } = lane.setup;
		const found = await reader.read(page, source, lane.lane).catch((error: unknown) => {
			console.error(`The reader of lane ${lane.id} failed`, error);
			return undefined;
		});
		if (found === undefined) {
			await saveSourceProblem(db, lane.sourceId, "unreadable", today);
			if (more) {
				await continueLane(db, lane.id, errand.url, pages);
			}
			return undefined;
		}
		const leads = [...pickLeads(found.leads, siteOf(page.url)).values()].map((lead): Lead => ({
			...lead,
			sourceId: lane.sourceId,
			laneId: lane.id,
		}));
		const saved = await saveLeads(db, leads, now);
		if (leads.some(({ active }) => active !== undefined)) {
			await saveCounted(db, suggestions, now);
		}
		if (saved > 0) {
			await recordEffort(db, lane.id, { requests: 0, found: saved }, now);
		}
		if (lane.failures > 0) {
			await clearSourceProblem(db, lane.sourceId);
		}
		if (saved < leads.length && !(await hasRoom(db))) {
			// Some may have been left out, so this page is read again once there is room.
			await continueLane(db, lane.id, errand.url, pages - 1);
			return undefined;
		}
		const url = more ? nextPage(found.next, page.url) : undefined;
		if (url === undefined) {
			return undefined;
		}
		await continueLane(db, lane.id, url, pages);
		return { url, state: pages };
	},
};
