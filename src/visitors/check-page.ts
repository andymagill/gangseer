import { creditLines } from "../communities/credits.ts";
import type { Front } from "../fronts.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";
import checkScript from "./check.js?url";
import type { Verdict } from "./turnstile.ts";

/** What the second form sends, for people who can't pass the check. */
export const withoutCheck = { name: "without-check", value: "yes" };

export const problems: Record<Exclude<Verdict, "passed"> | "used-up", string> = {
	failed: "That didn't work. Please try again.",
	unavailable: "The check isn't available right now. Please try again in a few minutes.",
	"used-up":
		"Your connection has opened as many pages without the check as we allow in a day. Please try the check, or come back tomorrow.",
};

export type Problem = keyof typeof problems;

/**
 * Shown in place of a page with community data, to people and crawlers alike. Of that data it holds
 * nothing but what `Front` allows. Both forms go to the address of the page.
 */
export function checkPage(siteKey: string, front: Front, problem?: Problem): string {
	return layout({
		title: `${problem === undefined ? "" : "Not opened: "}${front.title} - Gangseer`,
		description: front.description,
		moreFonts: front.moreFonts === true,
		content: html`<section class="panel intro">
				<h1 ${front.moreFonts === true && html` class="other-script"`}>${front.heading}</h1>
				<p>${front.text}</p>
				<h2>Quick check</h2>
				${problem !== undefined && html`<p role="alert"><strong>${problems[problem]}</strong></p>`}
				<p>
					We check that a person is visiting, to keep the community list from being copied by bots.
					It usually takes a few seconds, and the page then opens by itself.
				</p>
				<form class="check" method="post" id="check">
					<div
						class="cf-turnstile"
						data-sitekey="${siteKey}"
						data-callback="checkPassed"
						data-size="flexible"
					></div>
					<button class="button main-button" id="check-again" hidden>Try again</button>
				</form>
				<noscript
					><p>
						<strong
							>The check needs JavaScript. Without it, you can still use the button below.</strong
						>
					</p></noscript
				>
				<p class="quiet">
					Does this page keep coming back? Allow cookies for this site, and turn off any blocker
					that stops challenges.cloudflare.com.
				</p>
				<h2>Can't get past the check?</h2>
				<p>
					You can open this page without it. Each connection can open a few pages a day this way, so
					please use the check when it works for you.
				</p>
				<form method="post">
					<input type="hidden" name="${withoutCheck.name}" value="${withoutCheck.value}" />
					<button class="button" type="submit">Open this page without the check</button>
				</form>
				<script src="${checkScript}"></script>
				<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
			</section>
			${creditLines(front.credits ?? [])}`,
	});
}
