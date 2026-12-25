import { hasJoinedWords, plain } from "./text.ts";
import { findPurpose, isGeneral } from "./words.ts";

interface Game {
	/** As written in the `games` table. */
	name: string;
	text: string;
	/** Several words, or a long one in a script without spaces. It can't be an everyday word. */
	distinct: boolean;
}

/** The start under which a name is filed, so that finding names stays quick with many games. */
function startOf(text: string): string {
	return hasJoinedWords(text.slice(0, 1)) ? text.slice(0, 2) : (text.split(" ", 1)[0] ?? "");
}

/** Known games, ready to be found in text. Build it once for many pages. */
export class GameNames {
	readonly #byStart = new Map<string, Array<Game>>();

	constructor(names: Iterable<string>) {
		for (const name of names) {
			const text = plain(name);
			if (text !== "") {
				const start = startOf(text);
				const games = this.#byStart.get(start) ?? [];
				this.#byStart.set(start, games);
				const distinct = text.includes(" ") || (hasJoinedWords(text) && text.length >= 4);
				games.push({ name, text, distinct });
			}
		}
		for (const games of this.#byStart.values()) {
			// The longest name first, so that a sequel isn't taken for the first game.
			games.sort((a, b) => b.text.length - a.text.length);
		}
	}

	/** The names of the games in a text, which has to be written as `plain` does. */
	find(text: string): Array<string> {
		const found: Array<Game> = [];
		let rest = "";
		let at = 0;
		while (at < text.length) {
			const position = at;
			const startsWord = position === 0 || text[position - 1] === " ";
			const joined = hasJoinedWords(text.slice(position, position + 1));
			const game =
				startsWord || joined
					? this.#byStart.get(startOf(text.slice(position)))?.find(({ text: name }) => {
							const next = text[position + name.length];
							return (
								text.startsWith(name, position) &&
								(next === undefined || next === " " || hasJoinedWords(name.slice(-1)))
							);
						})
					: undefined;
			if (game === undefined) {
				rest += text[at];
				at += 1;
			} else {
				found.push(game);
				rest += " ";
				at += game.text.length;
			}
		}
		// Many games are called after an everyday word, such as "Journey". Such a name only counts when
		// the text says nothing else, as in "Journey guides", and never when it is a word we use.
		const onlyNames = isGeneral(rest);
		return found.flatMap(({ name, text: word, distinct }) =>
			distinct || (onlyNames && !isGeneral(word) && findPurpose(word) === undefined) ? [name] : [],
		);
	}
}

/** What the games of a series have in common: the name without a subtitle or a number. */
function seriesName(name: string): string {
	const words = plain(/^(.*?\p{L}.*?)(?:[:：]|\s[-–—]\s)/u.exec(name)?.[1] ?? name).split(" ");
	const number = words.findIndex(
		// "Tin 4 Tea" has a number in its name, but "Tin Kettle 4 Tea Time" is a fourth part.
		(word, at) =>
			at > 0 &&
			/^(\d+|[ivx]+)$/.test(word) &&
			(at > 1 || at === words.length - 1 || hasJoinedWords(words[0] ?? "")),
	);
	return (number === -1 ? words : words.slice(0, number)).join(" ");
}

/**
 * Whether two games belong to one series, going by their names. When in doubt they do, because
 * taking one series for several games would make a single-game community look like a multi-game one.
 */
export function isSameSeries(one: string, other: string): boolean {
	const [a, b] = [seriesName(one), seriesName(other)].toSorted((x, y) => x.length - y.length);
	if (a === undefined || b === undefined) {
		return false;
	}
	if (b === a || b.startsWith(`${a} `)) {
		return true;
	}
	if (hasJoinedWords(a)) {
		// Without spaces, a shared start can be one common word, so it has to be long.
		return (a.length >= 3 && b.startsWith(a)) || (a.length > 6 && b.startsWith(a.slice(0, 6)));
	}
	const others = b.split(" ");
	const words = a.split(" ");
	const different = words.findIndex((word, at) => word !== others[at]);
	// Two real words. "World of" or "The Last" say nothing.
	return words.slice(0, different).filter((word) => word.length > 3).length >= 2;
}
