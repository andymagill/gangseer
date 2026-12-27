import type { Html } from "./html.ts";
import { html } from "./html.ts";

/**
 * The panel beside a list, which stays on the screen and scrolls by itself. It closes to a strip
 * at the side, or on a phone to a bar at the top. src/list.js opens and closes it, so its page
 * needs `hasList`. Put it first in an element with the class "columns".
 *
 * @param inUse How many things in the panel narrow the list now.
 */
export function sidePanel(title: string, inUse: number, content: Html): Html {
	return html`<section class="panel side" id="side" aria-labelledby="side-title">
		<h2 id="side-title">
			<button
				class="side-toggle"
				type="button"
				id="side-toggle"
				aria-expanded="true"
				aria-controls="side-body"
				disabled
			>
				<span
					>${title}${inUse > 0 && html` <span>(${inUse}<span class="sr-only"> in use</span>)</span>`}</span
				>
			</button>
		</h2>
		<div class="side-body" id="side-body">${content}</div>
	</section>`;
}
