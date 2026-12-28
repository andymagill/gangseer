import { languageNames, multilingual, nameOf, regionNames } from "../communities/format.ts";

/** What a summary can be made of. All of it is already in the database and may be displayed. */
export interface Facts {
	type: string | null;
	language: string | null;
	region: string | null;
	software: string | null;
	founded: number | null;
	games: Array<string>;
	/** The words of its tags, as in addresses. */
	tags: Array<string>;
}

const longest = 300;
const mostGames = 5;

/** Each says no more than the type does in docs/spec.md. For listings whose tags say nothing. */
const openings: Record<string, string> = {
	retro: "A community for older games and systems",
	genre: "A community about one kind of game",
	regional: "A community of players who share a place or a language",
	"web-games": "A community for browser games",
	audience: "A community of players who share an identity, a play style or a device",
	clan: "A group that plays several games together",
	lan: "A group that meets to play in person",
};

// What tags mean, by their words in addresses, which never change. A tag that isn't here is left
// out of summaries, because its name alone doesn't say how to put it in a sentence.

const everyGenre = "all-genres";
const genres: Record<string, string> = {
	fighting: "fighting games",
	horror: "horror games",
	idle: "idle games",
	"interactive-fiction": "interactive fiction",
	mmo: "MMOs",
	racing: "racing games",
	roguelike: "roguelikes",
	"role-playing": "role-playing games",
	shooter: "shooters",
	simulation: "simulation games",
	strategy: "strategy games",
	"visual-novel": "visual novels",
};

const everyPlatform = "all-platforms";
const platforms: Record<string, string> = {
	arcade: "arcade machines",
	browser: "the web",
	handheld: "handhelds",
	"home-computer": "classic home computers",
	linux: "Linux",
	nintendo: "Nintendo",
	pc: "PC",
	playstation: "PlayStation",
	tabletop: "the tabletop",
	xbox: "Xbox",
};

const interests: Record<string, string> = {
	"co-op": "co-op play",
	competitive: "competitive play",
	emulation: "emulation",
	"game-making": "making games",
	"game-music": "game music",
	"in-person": "in-person events",
	indie: "indie games",
	modding: "modding",
	preservation: "game preservation",
	retro: "retro games",
};

const audiences: Record<string, string> = {
	"older-players": "older players",
	women: "women",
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

/** Whether a tag says something that a summary can repeat. */
export function saysSomething(tag: string): boolean {
	return (
		[everyGenre, everyPlatform].includes(tag) ||
		[genres, platforms, interests, audiences].some((known) => tag in known)
	);
}

/** What the tags with a phrase in this list say, in the order of the list. */
function phrases(tags: Array<string>, known: Record<string, string>): Array<string> {
	return Object.entries(known).flatMap(([tag, phrase]) => (tags.includes(tag) ? phrase : []));
}

interface Subject {
	opening: string;
	/** What else the tags say, in whole sentences. */
	more: Array<string>;
}

/** What the tags say a community is about. Undefined when they say nothing. */
function readTags(tags: Array<string>): Subject | undefined {
	const forWhom = phrases(tags, audiences);
	const into = phrases(tags, interests);
	const played = tags.includes(everyPlatform) ? ["all platforms"] : phrases(tags, platforms);
	const kinds = tags.includes(everyGenre) ? ["all kinds of games"] : phrases(tags, genres);
	const isAboutPlay = kinds.length > 0 || played.length > 0;
	if (!isAboutPlay && into.length === 0 && forWhom.length === 0) {
		return undefined;
	}
	const about = isAboutPlay
		? [
				kinds.length > 0 ? list.format(kinds) : "games",
				...(played.length > 0 ? [`on ${list.format(played)}`] : []),
			].join(" ")
		: list.format(into);
	return {
		opening: about === "" ? "A gaming community" : `A community for ${about}`,
		more: [
			...(isAboutPlay && into.length > 0 ? [`Also about ${list.format(into)}.`] : []),
			...(forWhom.length > 0 ? [`Meant for ${list.format(forWhom)}.`] : []),
		],
	};
}

/**
 * A summary in our own words, from fixed sentences and known facts. Nothing in it comes from a
 * page's text. Undefined when the facts say too little to be worth a sentence.
 */
export function composeSummary(facts: Facts): string | undefined {
	const { type, language, region, software, founded, games, tags } = facts;
	const typed = openings[type ?? ""];
	const subject =
		readTags(tags) ?? (typed === undefined ? undefined : { opening: typed, more: [] });
	// The language and region are on the listing anyway.
	if (subject === undefined && games.length === 0) {
		return undefined;
	}
	const { opening, more } = subject ?? { opening: "A gaming community", more: [] };
	const first =
		language === null
			? opening
			: `${opening}, in ${language === multilingual ? "several languages" : nameOf(languageNames, language)}`;
	const others = [
		...more,
		region !== null && `Region: ${nameOf(regionNames, region)}.`,
		founded !== null && `Founded in ${founded}.`,
		software !== null &&
			(software === "Lemmy" || software === "Mastodon"
				? `It is on a ${software} server.`
				: `Its forum runs on ${software}.`),
	].filter((sentence) => sentence !== false);
	// With very many tags, what matters least is left out.
	while ([`${first}.`, ...others].join(" ").length > longest) {
		if (others.pop() === undefined) {
			return undefined;
		}
	}
	const room = longest - [`${first}.`, ...others].join(" ").length - 1;
	const names = games.map((name) => name.replaceAll(/\s+/g, " ").trim());
	return [`${first}.`, gamesSentence(names, room), ...others]
		.filter((sentence) => sentence !== undefined)
		.join(" ");
}
