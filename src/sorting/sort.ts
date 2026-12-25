import type { Page } from "../crawler/fetch.ts";
import { GameNames } from "./games.ts";
import type { SortingLimits, Suggestion } from "./scope.ts";
import { suggestScope } from "./scope.ts";

/** What sorting needs from the database. Load it once for many leads. */
export interface Sorting {
	limits: SortingLimits | undefined;
	games: GameNames;
}

const rules = {
	sorting_min_sections: { min: 1, max: Infinity },
	sorting_min_games: { min: 2, max: Infinity },
	sorting_dominant_percent: { min: 1, max: 100 },
	sorting_min_purpose_sections: { min: 0, max: Infinity },
} satisfies Record<keyof SortingLimits, { min: number; max: number }>;

function readLimits(rows: Array<{ name: string; value: number }>): SortingLimits | undefined {
	const values = new Map(rows.map(({ name, value }) => [name, value]));
	const read = (name: keyof SortingLimits): number => {
		const value = values.get(name) ?? Number.NaN;
		if (Number.isInteger(value) && value >= rules[name].min && value <= rules[name].max) {
			return value;
		}
		console.error(`The setting ${name} is missing or makes no sense`);
		return Number.NaN;
	};
	const limits = {
		sorting_min_sections: read("sorting_min_sections"),
		sorting_min_games: read("sorting_min_games"),
		sorting_dominant_percent: read("sorting_dominant_percent"),
		sorting_min_purpose_sections: read("sorting_min_purpose_sections"),
	};
	return Object.values(limits).some((value) => Number.isNaN(value)) ? undefined : limits;
}

export async function loadSorting(db: D1Database): Promise<Sorting> {
	const [settings, games] = await Promise.all([
		db
			.prepare("SELECT name, value FROM settings WHERE name IN (SELECT value FROM json_each(?))")
			.bind(JSON.stringify(Object.keys(rules)))
			.all<{ name: string; value: number }>(),
		db.prepare("SELECT name FROM games").all<{ name: string }>(),
	]);
	return {
		limits: readLimits(settings.results),
		games: new GameNames(games.results.map(({ name }) => name)),
	};
}

/**
 * Saves a suggestion for a lead, going by its forum index or front page. NOTHING CALLS THIS YET:
 * the crawler is approved for its trial forums only. Whoever opens pages of leads later calls it
 * with a page that was fetched under the crawler rules. It sends no requests itself.
 *
 * It decides nothing: the lead keeps waiting for a person. A lead can be sorted again after a second
 * look, but not once it is decided. Returns undefined for a lead that isn't waiting.
 */
export async function sortFetchedLead(
	db: D1Database,
	sorting: Sorting,
	id: number,
	page: Pick<Page, "url" | "text">,
): Promise<Suggestion | undefined> {
	const lead = await db
		.prepare("SELECT name FROM candidates WHERE id = ? AND decision = 'pending'")
		.bind(id)
		.first<{ name: string | null }>();
	if (lead === null) {
		return undefined;
	}
	const suggestion = await suggestScope(page, lead.name, sorting.games, sorting.limits);
	await db
		.prepare(
			`UPDATE candidates SET scope = ?2, scope_reason = ?3
			WHERE id = ?1 AND decision = 'pending' AND (scope, scope_reason) IS NOT (?2, ?3)`,
		)
		.bind(id, suggestion.scope, JSON.stringify(suggestion.reason))
		.run();
	return suggestion;
}
