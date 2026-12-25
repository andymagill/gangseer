import type { Page } from "../crawler/fetch.ts";
import type { GameNames } from "./games.ts";
import { isSameSeries } from "./games.ts";
import type { Outline } from "./sections.ts";
import { readOutline } from "./sections.ts";
import { plain } from "./text.ts";
import type { Purpose } from "./words.ts";
import { findPurpose, has, isGeneral, isKindOfGame } from "./words.ts";

/** How much it takes to be sure. The values are private. docs/setup.md explains each one. */
export interface SortingLimits {
	sorting_min_sections: number;
	sorting_min_games: number;
	sorting_dominant_percent: number;
	sorting_min_purpose_sections: number;
}

export type Scope = "multi" | "single" | "unclear";

/** Why. It is stored, so it holds codes, counts and names from our own `games` table only. */
export type Reason =
	// Multi-game
	| { code: "purpose"; purpose: Purpose; sections: number }
	| { code: "several-games"; games: number; sections: number }
	// Single-game
	| { code: "named-after-game"; game: string }
	| { code: "one-game"; game: string; sections: number; of: number }
	// Unclear
	| { code: "no-limits" | "unreadable" | "general-sections" | "nothing-known" }
	| { code: "few-sections"; sections: number }
	| { code: "game-but-several"; game: string; games: number }
	| { code: "purpose-but-one-game"; purpose: Purpose; game: string }
	| { code: "purpose-only"; purpose: Purpose }
	| { code: "few-games"; games: number };

export interface Suggestion {
	scope: Scope;
	reason: Reason;
}

/** One game, or all the games of one series. */
interface Series {
	names: Array<string>;
	sections: number;
	inTitle: boolean;
}

/** Counts in how many sections each series is named. */
function countSeries(titles: Array<string>, sections: Array<string>, games: GameNames) {
	const all: Array<Series> = [];
	const seriesOf = (name: string): Series => {
		let series = all.find(({ names }) => names.some((known) => isSameSeries(known, name)));
		if (series === undefined) {
			series = { names: [], sections: 0, inTitle: false };
			all.push(series);
		}
		if (!series.names.includes(name)) {
			series.names.push(name);
		}
		return series;
	};
	for (const title of titles) {
		for (const name of games.find(title)) {
			seriesOf(name).inTitle = true;
		}
	}
	let named = 0;
	for (const section of sections) {
		const inSection = new Set(games.find(section).map((name) => seriesOf(name)));
		named += inSection.size > 0 ? 1 : 0;
		for (const series of inSection) {
			series.sections += 1;
		}
	}
	return { all, named };
}

/** The shortest name is the closest to the name of the series. */
function nameOf({ names }: Series): string {
	const [shortest = ""] = names.toSorted((a, b) => a.length - b.length);
	return shortest.slice(0, 80);
}

/** Judges an outline whose titles include the name of the lead or listing. */
export function judge(
	{ titles, description, sections }: Outline,
	games: GameNames,
	limits: SortingLimits,
): Suggestion {
	if (sections.length < limits.sorting_min_sections) {
		return { scope: "unclear", reason: { code: "few-sections", sections: sections.length } };
	}
	const { all, named } = countSeries(titles, sections, games);
	const inSections = all.filter((series) => series.sections > 0);
	const [top] = inSections.toSorted((a, b) => b.sections - a.sections);
	const dominates = (count: number, of: number): boolean =>
		count * 100 >= limits.sorting_dominant_percent * of;
	const coversSeveral =
		top !== undefined &&
		inSections.length >= limits.sorting_min_games &&
		!dominates(top.sections, named);

	const inTitle = all.filter((series) => series.inTitle);
	const [titleGame] = inTitle;
	if (titleGame !== undefined && inTitle.length === 1) {
		const game = nameOf(titleGame);
		return coversSeveral
			? { scope: "unclear", reason: { code: "game-but-several", game, games: inSections.length } }
			: { scope: "single", reason: { code: "named-after-game", game } };
	}

	const texts = [...titles, description];
	const isAboutGames =
		all.length > 0 || [...texts, ...sections].some((text) => has("gaming", text));
	const purpose = isAboutGames ? findPurpose(texts.join(" ")) : undefined;

	// Sections such as "News" say nothing about games, so they don't count against one.
	const special = sections.filter((section) => !isGeneral(section)).length;
	if (
		top !== undefined &&
		special >= limits.sorting_min_sections &&
		dominates(top.sections, special)
	) {
		const game = nameOf(top);
		return purpose === undefined
			? { scope: "single", reason: { code: "one-game", game, sections: top.sections, of: special } }
			: { scope: "unclear", reason: { code: "purpose-but-one-game", purpose, game } };
	}
	if (coversSeveral) {
		return {
			scope: "multi",
			reason: { code: "several-games", games: inSections.length, sections: named },
		};
	}
	if (purpose !== undefined) {
		// "The role-playing community" can also be the slogan of one game that we don't know, so the
		// sections have to agree.
		const agreeing = sections.filter(
			(section) => isKindOfGame(section) || games.find(section).length > 0,
		).length;
		return agreeing >= limits.sorting_min_purpose_sections
			? { scope: "multi", reason: { code: "purpose", purpose, sections: agreeing } }
			: { scope: "unclear", reason: { code: "purpose-only", purpose } };
	}
	if (inSections.length > 0) {
		return { scope: "unclear", reason: { code: "few-games", games: inSections.length } };
	}
	return {
		scope: "unclear",
		reason: { code: special === 0 ? "general-sections" : "nothing-known" },
	};
}

/**
 * Suggests whether a community is about several games or one, from a page that was fetched before.
 * It opens nothing itself and stores nothing. The rule is in docs/spec.md. When the evidence is
 * thin or points both ways the answer is "unclear", and a person decides.
 *
 * @param name What the lead is called, if anything.
 * @param limits Undefined when one is missing, and then everything is unclear.
 */
export async function suggestScope(
	page: Pick<Page, "url" | "text">,
	name: string | null,
	games: GameNames,
	limits: SortingLimits | undefined,
): Promise<Suggestion> {
	if (limits === undefined) {
		return { scope: "unclear", reason: { code: "no-limits" } };
	}
	let outline: Outline;
	try {
		outline = await readOutline(page);
	} catch {
		// Some broken markup is more than the parser takes.
		return { scope: "unclear", reason: { code: "unreadable" } };
	}
	outline.titles.push(plain((name ?? "").slice(0, 300)));
	return judge(outline, games, limits);
}
