import type { Page } from "../crawler/fetch.ts";
import { readOutline } from "./sections.ts";
import { plain } from "./text.ts";
import { has } from "./words.ts";

/** The tags for how a community plays, by their words in addresses, which never change. */
export const playStyles = ["co-op", "competitive"] as const;
export type PlayStyle = (typeof playStyles)[number];

/** What a tag goes by. It is stored, so it never holds text from a page. */
export interface Basis {
	name?: true;
	/** The title of the page or its description. */
	description?: true;
	/** How many forums, or items of the menu and headings, name the play style. */
	sections?: number;
}

export type PlaySigns = Partial<Record<PlayStyle, Basis>>;

/** What the name of a find says by itself, for one whose pages are never opened. */
export function playInName(name: string): PlaySigns {
	const text = plain(name.slice(0, 300));
	return Object.fromEntries(
		playStyles.flatMap((style) => (has(style, text) ? [[style, { name: true }]] : [])),
	);
}

/**
 * The play styles that a community is clearly about, going by its front page or forum index. Its
 * name is enough. Otherwise its title or description has to say so and its sections have to agree,
 * because a word in passing, or one section of a general forum, says little.
 *
 * @param minSections How many sections have to agree. That is private. Without it, only names count.
 */
export async function playOnPage(
	page: Pick<Page, "url" | "text">,
	minSections: number | undefined,
): Promise<PlaySigns> {
	const {
		titles: [title = "", siteName = ""],
		description,
		sections,
	} = await readOutline(page);
	const about = `${title} ${description}`;
	return Object.fromEntries(
		playStyles.flatMap((style) => {
			const agreeing = sections.filter((section) => has(style, section)).length;
			const inName = has(style, siteName);
			const inWords =
				minSections !== undefined && has(style, about) && agreeing >= Math.max(1, minSections);
			const basis: Basis = {
				...(inName && { name: true }),
				...(inWords && { description: true, sections: agreeing }),
			};
			return inName || inWords ? [[style, basis]] : [];
		}),
	);
}
