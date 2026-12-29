import { parseAddress } from "../address.ts";
import type { Json } from "../crawler/forums.ts";
import { at, parseJson } from "../crawler/forums.ts";
import type { Reader } from "./reader.ts";
import { fillAddress, leadsTo } from "./reader.ts";

function text(value: Json | undefined, path: string): string | undefined {
	const found = at(value, ...path.split("."));
	return typeof found === "string" && found.trim() !== "" ? found.trim() : undefined;
}

/**
 * A list in JSON, such as the answer of a search service. Each option is a path, such as
 * "answer.items".
 *
 * - `items`: where the list is. Without it, the whole answer is the list.
 * - `url` and `name`: where each item has these. Without them, an item has a "url" and a "name".
 * - `matching`: what the address of an item starts with, as in the reader for links.
 * - `about`: where each item says what it is about. Several paths have a space between them. Only
 *   items that have the phrase of the lane in one of them are taken, for a list that can't be
 *   searched.
 * - `notice` and `terms`: where each item has a credit to show and special terms, if it does.
 * - `number` and `least`: where each item has a number, such as how many people were active, and the
 *   lowest one to take. An item with less, or without one, is left out.
 * - `days`: how many days that number covers, when it is a number of active people. Then it is kept
 *   with the find.
 * - `next`: where the address of the next page is. Without it, there is only one page.
 */
export const jsonReader: Reader = {
	options: [
		"items",
		"url",
		"name",
		"matching",
		"about",
		"notice",
		"terms",
		"number",
		"least",
		"days",
		"next",
	],
	firstPage: fillAddress,
	async read(page, { options }, { phrase }) {
		// An address that starts with a slash belongs to this site. "forum.example" is complete.
		const complete = (address: string): string | undefined =>
			(address.startsWith("/") ? URL.parse(address, page.url) : parseAddress(address))?.href;

		const answer = await parseJson(page.text);
		const items =
			options["items"] === undefined ? answer : at(answer, ...options["items"].split("."));
		if (!Array.isArray(items)) {
			return undefined;
		}
		const least = Number(options["least"]);
		const days = Number(options["days"]);
		const numberOf = (item: Json): number | undefined => {
			const number = at(item, ...(options["number"] ?? "").split("."));
			return typeof number === "number" ? number : undefined;
		};
		const isAbout = (item: Json): boolean =>
			options["about"]
				?.split(" ")
				.some((path) => text(item, path)?.toLowerCase().includes(phrase.toLowerCase())) ?? true;
		const leads = items.flatMap((item) => {
			if (!isAbout(item)) {
				return [];
			}
			const number = numberOf(item);
			if (options["least"] !== undefined && !(number !== undefined && number >= least)) {
				return [];
			}
			const optional = (option: "notice" | "terms"): string | undefined =>
				options[option] === undefined ? undefined : text(item, options[option]);
			const url = complete(text(item, options["url"] ?? "url") ?? "");
			return url === undefined || !leadsTo(url, options["matching"])
				? []
				: [
						{
							url,
							name: text(item, options["name"] ?? "name"),
							notice: optional("notice"),
							terms: optional("terms"),
							active:
								number !== undefined && number >= 0 && Number.isInteger(days) && days >= 1
									? { people: Math.floor(number), days }
									: undefined,
						},
					];
		});
		const next = options["next"] === undefined ? undefined : text(answer, options["next"]);
		return { leads, next: next === undefined ? undefined : URL.parse(next, page.url)?.href };
	},
};
