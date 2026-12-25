import { html } from "../html.ts";
import { layout } from "../layout.ts";

/** Says the same for every address, so that it never tells whether a listing was hidden. */
export function notFoundPage(): string {
	return layout({
		title: "Page not found - Gangseer",
		content: html`<section class="panel intro">
			<h1>Page not found</h1>
			<p>There is nothing at this address. It may be misspelled, or the page may be gone.</p>
			<p><a class="button main-button" href="/">Go to the home page</a></p>
			<p>You can also <a href="/communities">look through the list of communities</a>.</p>
		</section>`,
	});
}
