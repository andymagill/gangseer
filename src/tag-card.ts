import { needsMoreFonts } from "./communities/format.ts";
import type { Html } from "./html.ts";
import { html } from "./html.ts";

interface TagCard {
	href: string;
	label: string;
	/** What to say about the tag, one line for each. */
	facts: Array<string>;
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
		${facts.map((fact) => html` <span class="cartridge-fact">${fact}</span>`)}
		${picked && html`<span class="cartridge-slot">Picked</span>`}
	</a>`;
}
