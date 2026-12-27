import { needsMoreFonts, wholeNumber } from "./communities/format.ts";
import type { Html } from "./html.ts";
import { html } from "./html.ts";

/** How many of something the tag has, zero included, with the word for one and for more. */
export interface Fact {
	count: number;
	one: string;
	many: string;
}

interface TagCard {
	href: string;
	label: string;
	/** One line for each. Cards in a group say the same things, so that their lines match. */
	facts: Array<Fact>;
	picked?: boolean;
}

/**
 * A tag as a game cartridge, and one link as a whole. It is read in the order of the markup: the
 * name, the facts, and whether it is picked. Put several in a list with the class "cartridges".
 */
export function tagCard({ href, label, facts, picked = false }: TagCard): Html {
	return html`<a class="cartridge${picked && " picked"}" href="${href}">
		<span class="cartridge-label${needsMoreFonts(label) && " other-script"}"
			><bdi>${label}</bdi></span
		>
		${facts.map(
			({ count, one, many }) =>
				html` <span class="cartridge-fact"
					><strong>${wholeNumber.format(count)}</strong> ${count === 1 ? one : many}</span
				>`,
		)}
		${picked && html`<span class="cartridge-slot">Picked</span>`}
	</a>`;
}
