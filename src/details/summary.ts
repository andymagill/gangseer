import { languageNames, nameOf, regionNames } from "../communities/format.ts";

/** What a summary can be made of. All of it is already in the database and may be displayed. */
export interface Facts {
	type: string | null;
	language: string | null;
	region: string | null;
	software: string | null;
	founded: number | null;
	games: Array<string>;
}

const longest = 300;
const mostGames = 5;

/** Each says no more than the type does in docs/spec.md. */
const openings: Record<string, string> = {
	retro: "A community for older games and systems.",
	genre: "A community about one kind of game.",
	regional: "A community of players who share a place or a language.",
	"web-games": "A community for browser games.",
	audience: "A community of players who share an identity, a play style or a device.",
	clan: "A group that plays several games together.",
	lan: "A group that meets to play in person.",
};

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** As many games as fit. It says "include", because there can be more. */
function gamesSentence(names: Array<string>, room: number): string | undefined {
	for (let count = Math.min(names.length, mostGames); count > 0; count -= 1) {
		const sentence = `Games there include ${list.format(names.slice(0, count))}.`;
		if (sentence.length <= room) {
			return sentence;
		}
	}
	return undefined;
}

/**
 * A summary in our own words, from fixed sentences and known facts. Nothing in it comes from a
 * page's text. Undefined when the facts say too little to be worth a sentence.
 */
export function composeSummary(facts: Facts): string | undefined {
	const { type, language, region, software, founded, games } = facts;
	if (type === null && games.length === 0 && language === null && region === null) {
		return undefined;
	}
	const others = [
		language !== null && `Language: ${nameOf(languageNames, language)}.`,
		region !== null && `Region: ${nameOf(regionNames, region)}.`,
		founded !== null && `Founded in ${founded}.`,
		software !== null && `Its forum runs on ${software}.`,
	].filter((sentence) => sentence !== false);
	const opening = openings[type ?? ""] ?? "A gaming community.";
	const room = longest - [opening, ...others].join(" ").length - 1;
	const names = games.map((name) => name.replaceAll(/\s+/g, " ").trim());
	return [opening, gamesSentence(names, room), ...others]
		.filter((sentence) => sentence !== undefined)
		.join(" ");
}
