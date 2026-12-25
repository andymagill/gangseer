import type { Html } from "../html.ts";
import { html } from "../html.ts";

export const longestAddress = 500;

/** People never see this field, but simple bots fill in everything. */
const trap = "comment";

/** What a form answers. The page shows either the form again or what happened. */
export interface Answer {
	status: number;
	body: string;
}

/** Reads a field on one line. Longer text than the page allows is cut off. */
export function readText(values: URLSearchParams, name: string, longest: number): string {
	return (values.get(name) ?? "").replaceAll(/\s+/g, " ").trim().slice(0, longest).trim();
}

export function isTrapped(values: URLSearchParams): boolean {
	return (values.get(trap) ?? "") !== "";
}

export const trappedProblem = "Please leave the last field empty. It is there to catch bots.";

export function trapField(): Html {
	return html`<label class="trap" aria-hidden="true"
		>Leave this empty<input name="${trap}" tabindex="-1" autocomplete="off"
	/></label>`;
}

export function addressField(value: string, problem?: Html | string): Html {
	return html`<div class="field">
		<label for="address">Address of the community</label>
		<p class="quiet" id="address-hint">Its front page, such as forum.example</p>
		${problem !== undefined && html`<p class="problem" id="address-problem"><strong>Not sent.</strong> ${problem}</p>`}
		<input
			id="address"
			name="address"
			value="${value}"
			required
			maxlength="${longestAddress}"
			inputmode="url"
			autocapitalize="none"
			autocomplete="off"
			spellcheck="false"
			aria-describedby="address-hint${problem !== undefined && " address-problem"}"
			${problem !== undefined && html` aria-invalid="true"`}
		/>
	</div>`;
}
