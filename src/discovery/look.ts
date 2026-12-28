import { addressKey, parseAddress, siteOf } from "../address.ts";
import type { Errand, ErrandKind, Opened } from "../crawler/errands.ts";
import type { Page, Problem } from "../crawler/fetch.ts";
import { readTopicDates } from "../crawler/forums.ts";
import { sourceName as suggestions } from "../forms/submit.ts";
import type { FilterSettings } from "../settings.ts";
import { readFilterSettings } from "../settings.ts";
import { playOnPage } from "../sorting/play.ts";
import { loadSorting, sortFetchedLead } from "../sorting/sort.ts";
import { saveSigns } from "./find-tags.ts";
import type { Lead } from "./looks.ts";
import { platformGroup } from "./platforms.ts";
import { markUnopened } from "./unopened.ts";
import { askedToLeave, findLead, findUnseen, hasRefused, saveVerdict } from "./looks.ts";
import { isSameCommunity, readSigns } from "./signs.ts";
import type { Found, Verdict } from "./verdict.ts";
import { addDates, addSigns, conclude, mostPages, stepsLeft } from "./verdict.ts";

const refusals = new Set<Problem>(["robots", "login", "bot-check", "refused"]);

/** Suggests tags and a scope from the same page. The scope needs settings of its own. */
async function sort(db: D1Database, lead: Lead, page: Page): Promise<void> {
	try {
		const sorting = await loadSorting(db);
		const signs = await playOnPage(page, sorting.limits?.sorting_min_purpose_sections);
		await saveSigns(db, lead.id, signs);
		if (sorting.limits !== undefined) {
			await sortFetchedLead(db, sorting, lead.id, page);
		}
	} catch (error) {
		// Without a suggestion, the find waits all the same.
		console.error("A find could not be sorted", error);
	}
}

/** Whether an address is a group on a platform that Gangseer links to but never opens. */
function isOnPlatform(address: string): boolean {
	const url = parseAddress(address);
	return url !== undefined && platformGroup(url) !== undefined;
}

async function judge(
	db: D1Database,
	lead: Lead,
	found: Found,
	page: Page,
	limits: FilterSettings,
	now: number,
): Promise<Verdict | undefined> {
	if (!isSameCommunity(page.url, new URL(lead.url))) {
		return { verdict: "unsure", reason: "moved" };
	}
	const as = found.step?.as;
	if (as === "posts" || as === "comments") {
		const isFeed = /<(rss|feed|rdf:RDF)[\s>]/i.test(page.text.slice(0, 2000));
		return addDates(found, await readTopicDates(page, now), isFeed, limits, now);
	}
	const signs = await readSigns(page, lead.name, now);
	const verdict = addSigns(found, signs, limits, now);
	if (signs.isFront || as === "forum") {
		await sort(db, lead, page);
	}
	return verdict;
}

/** Sends a lead to a person without opening its next page, because its site refuses the crawler. */
async function giveUp(db: D1Database, errand: Errand, now: number): Promise<void> {
	const [lead, limits] = await Promise.all([
		findLead(db, Number(errand.key)),
		readFilterSettings(db),
	]);
	if (lead !== null && limits !== undefined) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only `read` sets it.
		const found = (errand.state as Found | undefined) ?? { pages: 0 };
		await saveVerdict(db, lead, { verdict: "unsure", reason: "refused" }, found, limits, now);
	}
}

/**
 * Looks at new leads, to filter out those that are clearly inactive or no community. Each gets one
 * look at its own page. Before it is dropped, its forum, latest posts or front page is opened as
 * well, which is at most two pages more. docs/spec.md describes the rules.
 */
export const lookKind: ErrandKind = {
	perDay: "looks_per_day",
	followsUp: true,

	async plan(db, _today, limit) {
		// Without thresholds a look says nothing, so no site is bothered with one.
		if ((await readFilterSettings(db)) === undefined) {
			return [];
		}
		const leads = await findUnseen(db, suggestions, limit);
		const errands: Array<Errand> = [];
		for (const { id, url } of leads) {
			if (isOnPlatform(url)) {
				await markUnopened(db, id, "platform");
			} else {
				errands.push({ key: String(id), url });
			}
		}
		return errands;
	},

	/**
	 * A redirect can still lead to a platform, or to a site that asked us to stay away. A site can
	 * also have refused another lead since this one was planned.
	 */
	async mayRequest(db, errand, now) {
		const isClosed = isOnPlatform(errand.url);
		const host = siteOf(new URL(errand.url));
		if (!isClosed && !(await askedToLeave(db, host))) {
			if (!(await hasRefused(db, host, Number(errand.key)))) {
				return true;
			}
			await giveUp(db, errand, now);
			return false;
		}
		await lookKind.read(db, errand, { problem: "private-address" }, now);
		if (isClosed && errand.state === undefined) {
			await markUnopened(db, Number(errand.key), "platform");
		}
		return false;
	},

	async read(db, errand, opened: Opened, now) {
		const [lead, limits] = await Promise.all([
			findLead(db, Number(errand.key)),
			readFilterSettings(db),
		]);
		if (lead === null || limits === undefined) {
			return undefined;
		}
		// A copy, because the crawler hands over the same state again when this fails halfway.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only this function sets it.
		const before = structuredClone(errand.state) as Found | undefined;
		const found = before ?? { pages: 0, opened: [], steps: [] };
		found.pages += 1;
		const addresses = [errand.url, ...("page" in opened ? [opened.page.url.href] : [])];
		found.opened.push(...addresses.flatMap((address) => addressKey(address) ?? []));
		const save = async (verdict: Verdict): Promise<undefined> => {
			await saveVerdict(db, lead, verdict, found, limits, now);
			return undefined;
		};
		if (before === undefined) {
			// Only its own page tells whether a person could list it as second-hand.
			await markUnopened(db, lead.id, "problem" in opened ? opened.problem : undefined);
		}
		if ("problem" in opened) {
			const reason = refusals.has(opened.problem) ? "refused" : "failed";
			return save({ verdict: "unsure", reason });
		}
		let verdict: Verdict | undefined;
		try {
			verdict = await judge(db, lead, found, opened.page, limits, now);
		} catch {
			// Some broken markup is more than the parser takes.
			verdict = { verdict: "unsure", reason: "unreadable" };
		}
		if (verdict !== undefined) {
			return save(verdict);
		}
		const step = found.pages < mostPages ? stepsLeft(found)[0] : undefined;
		if (step === undefined) {
			return save(conclude(found));
		}
		if (await askedToLeave(db, siteOf(new URL(step.url)))) {
			return save({ verdict: "unsure", reason: "refused" });
		}
		found.step = step;
		found.steps = found.steps.filter((other) => other !== step);
		return { url: step.url, state: found };
	},
};
