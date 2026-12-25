import { html } from "../html.ts";
import { layout } from "../layout.ts";
import checkScript from "./check.js?url";
import type { Verdict } from "./turnstile.ts";

const problems: Record<Exclude<Verdict, "passed">, string> = {
	failed: "That didn't work. Please try again.",
	unavailable: "The check isn't available right now. Please try again in a few minutes.",
};

/** Shown in place of a page with community data. The form goes to the address of that page. */
export function checkPage(siteKey: string, problem?: keyof typeof problems): string {
	return layout({
		title: "Quick check - Gangseer",
		description:
			"Gangseer finds and tracks online gaming communities that the big platforms overlook.",
		content: html`<section class="panel intro">
			<h1>Quick check</h1>
			${problem !== undefined && html`<p role="alert"><strong>${problems[problem]}</strong></p>`}
			<p>
				We check that a person is visiting, to keep the community list from being copied by bots. It
				usually takes a few seconds, and the page then opens by itself.
			</p>
			<form method="post" id="check">
				<div
					class="cf-turnstile"
					data-sitekey="${siteKey}"
					data-callback="checkPassed"
					data-size="flexible"
				></div>
				<button class="button main-button" id="check-again" hidden>Try again</button>
			</form>
			<noscript
				><p><strong>The check needs JavaScript. Please turn it on.</strong></p></noscript
			>
			<p class="quiet">
				Does this page keep coming back? Allow cookies for this site, and turn off any blocker that
				stops challenges.cloudflare.com.
			</p>
			<script src="${checkScript}"></script>
			<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
		</section>`,
	});
}
