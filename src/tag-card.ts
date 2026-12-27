import { needsMoreFonts, wholeNumber } from "./communities/format.ts";
import type { Html } from "./html.ts";
import { html } from "./html.ts";

/** How many of something the tag has, zero included, with the word for one and for more. */
export interface Fact {
	count: number;
	one: string;
	many: string;
}

interface Cartridge {
	href: string;
	label: string;
	/** The language of the label, when it is known. */
	language?: string | null;
	/** What it says below the plate. */
	lines: Array<Html>;
	picked?: boolean;
}

/**
 * A game cartridge, and one link as a whole. It is read in the order of the markup: the name, the
 * lines, and whether it is picked. Put several in a list with the class "cartridges".
 */
export function cartridge({
	href,
	label,
	language = null,
	lines,
	picked = false,
}: Cartridge): Html {
	return html`<a class="cartridge${picked && " picked"}" href="${href}">
		<span class="cartridge-label${needsMoreFonts(label) && " other-script"}"
			><bdi${language !== null && html` lang="${language}"`}>${label}</bdi></span
		>
		${lines.map((line) => html` ${line}`)}
		${picked && html`<span class="cartridge-slot">Picked</span>`}
	</a>`;
}

interface TagCard {
	href: string;
	label: string;
	/** One line for each. Cards in a group say the same things, so that their lines match. */
	facts: Array<Fact>;
	picked?: boolean;
}

/** A tag as a cartridge, with its numbers. */
export function tagCard({ facts, ...card }: TagCard): Html {
	return cartridge({
		...card,
		lines: facts.map(
			({ count, one, many }) =>
				html`<span class="cartridge-fact"
					><strong>${wholeNumber.format(count)}</strong> ${count === 1 ? one : many}</span
				>`,
		),
	});
}
