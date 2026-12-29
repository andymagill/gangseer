import type { Page } from "../crawler/fetch.ts";
import { matches } from "../crawler/robots.ts";

/** What a source has to be asked for. Both can be empty. */
export interface Lane {
	phrase: string;
	/** BCP 47 tag, such as "pt-BR". */
	language: string;
}

/** The private part, from the source's row in `discovery_sources`. */
export interface SourceSetup {
	/** The address of a lane's first page, with {phrase} and {language} in the place of those. */
	address: string;
	/** Only names that the reader knows. */
	options: Partial<Record<string, string>>;
}

export interface FoundLead {
	/** As the page writes it, but complete. */
	url: string;
	name?: string;
	/** A credit or legal line that has to be shown with it, if the source gives one for each. */
	notice?: string;
	/** Special terms for it, for a person to read. */
	terms?: string;
	/** How many people the source counted as active lately, and in how many days. */
	active?: { people: number; days: number };
}

/**
 * How to read one kind of source. To add a kind, write one of these and name it in readers.ts.
 *
 * A reader never sends a request, and doesn't look after limits, duplicates or the source's own
 * links. The loop in lanes.ts does that for every kind.
 */
export interface Reader {
	/** The options it knows. A source with any other isn't opened, because it may be a typing error. */
	options: ReadonlyArray<string>;
	/** The address where a lane starts. */
	firstPage(source: SourceSetup, lane: Lane): string;
	/**
	 * The leads on a page, and the address of the next page if there is one. Returns undefined, or
	 * throws, when this isn't the kind of page it should be. An empty list is a normal answer.
	 */
	read(
		page: Page,
		source: SourceSetup,
		lane: Lane,
	): Promise<{ leads: Array<FoundLead>; next?: string } | undefined>;
}

/**
 * Fills in the lane's phrase and language, which is all that most kinds of source need. A slash
 * stays a slash in the path, so that a phrase can name a page several levels down.
 */
export function fillAddress({ address }: SourceSetup, { phrase, language }: Lane): string {
	const values: Record<string, string> = { "{phrase}": phrase, "{language}": language };
	const pathEnd = address.search(/[?#]/);
	return address.replaceAll(/\{phrase\}|\{language\}/g, (name, at: number) => {
		const value = encodeURIComponent((values[name] ?? "").toWellFormed());
		return pathEnd === -1 || at < pathEnd ? value.replaceAll("%2F", "/") : value;
	});
}

/** Whether an address fits the option `matching`: one or more patterns with a space between them. */
export function leadsTo(url: string, matching = ""): boolean {
	return matching.split(" ").some((pattern) => matches(pattern, url));
}
