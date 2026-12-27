import { multilingual, worldwide } from "../communities/format.ts";
import { kinds } from "../kinds.ts";

export const longestName = 100;
export const longestSummary = 300;

const regions = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const languages = new Intl.DisplayNames("en", { type: "language", fallback: "none" });

/** What a listing says about a community. Empty means that we don't know. */
export interface Details {
	name: string;
	summary: string | null;
	type: string | null;
	language: string | null;
	region: string | null;
	/** In alphabetical order, each one once. */
	tags: Array<string>;
}

/** The same, as typed. Tags have a space between them. */
export type TypedDetails = Record<keyof Details, string>;
export type Problems = Partial<TypedDetails>;

export function readDetails(values: URLSearchParams): TypedDetails {
	const read = (name: string): string => (values.get(name) ?? "").replaceAll(/\s+/g, " ").trim();
	return {
		name: read("name"),
		summary: read("summary"),
		type: read("type"),
		language: read("language"),
		region: read("region"),
		// One for each box that is ticked, or all of them in one field.
		tags: values.getAll("tags").join(" ").replaceAll(/\s+/g, " ").trim(),
	};
}

/**
 * The usual spelling of a language code, such as "pt-BR", or "mul" for several languages. Nothing
 * when there is no such one.
 */
function languageCode(typed: string): string | undefined {
	if (typed.toLowerCase() === multilingual) {
		return multilingual;
	}
	try {
		const [code] = Intl.getCanonicalLocales(typed);
		const [language = ""] = code?.split("-") ?? [];
		// The site's filters only know the short codes.
		return /^[a-z]{2,3}$/.test(language) && languages.of(language) !== undefined ? code : undefined;
	} catch {
		return undefined;
	}
}

/** The code in capitals, or 001 for the whole world. Nothing when there is no such one. */
export function regionCode(typed: string): string | undefined {
	const code = typed.toUpperCase();
	if (code === worldwide) {
		return code;
	}
	return /^[A-Z]{2}$/.test(code) && code !== "ZZ" && regions.of(code) !== undefined
		? code
		: undefined;
}

/** Turns what was typed into details to save, with `known` as the tags to choose from. Without them, it says what is wrong with each field. */
export function checkDetails(
	typed: TypedDetails,
	known: Array<{ tag: string }>,
): { details?: Details; problems: Problems } {
	const problems: Problems = {};
	const language = languageCode(typed.language);
	const region = regionCode(typed.region);
	if (typed.name === "") {
		problems.name = "A listing needs a name.";
	} else if (typed.name.length > longestName) {
		problems.name = `A name can have ${longestName} characters at most.`;
	}
	if (typed.summary.length > longestSummary) {
		problems.summary = `A summary can have ${longestSummary} characters at most.`;
	}
	if (typed.type !== "" && !kinds.some(({ type }) => type === typed.type)) {
		problems.type = "Choose one from the list.";
	}
	if (typed.language !== "" && language === undefined) {
		problems.language = "There is no language with that code.";
	}
	if (typed.region !== "" && region === undefined) {
		problems.region = "There is no country or region with that code.";
	}
	const tags = [...new Set(typed.tags.split(" "))].filter((tag) => tag !== "").toSorted();
	const unknown = tags.filter((word) => !known.some(({ tag }) => tag === word));
	if (unknown.length > 0) {
		problems.tags = `Not in the list of tags: ${unknown.join(", ")}.`;
	}
	if (Object.keys(problems).length > 0) {
		return { problems };
	}
	return {
		details: {
			name: typed.name,
			summary: typed.summary || null,
			type: typed.type || null,
			language: language ?? null,
			region: region ?? null,
			tags,
		},
		problems,
	};
}
