import { plural } from "../communities/format.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import type { Reason, Scope } from "../sorting/scope.ts";

export const scopeNames: Record<Scope, string> = {
	multi: "multi-game",
	single: "single-game",
	unclear: "unclear",
};

const subjects: Record<string, string> = {
	genre: "a kind of game",
	platform: "a device or platform",
	"older-games": "older games",
	language: "a language",
	region: "a place",
	audience: "a group of people",
	"play-style": "a way of playing",
};

function sections(count: number): string {
	return plural(count, "section", "sections");
}

function why(reason: Reason): Html | string | undefined {
	switch (reason.code) {
		case "purpose":
			return `By its own words it is about ${subjects[reason.purpose]}. Sections that fit: ${reason.sections}.`;
		case "several-games":
			return `Its sections name ${reason.games} unrelated games, in ${sections(reason.sections)}, and none dominates.`;
		case "named-after-game":
			return html`It is named after one game or series, <bdi>${reason.game}</bdi>.`;
		case "one-game":
			return html`One game or series, <bdi>${reason.game}</bdi>, has ${reason.sections} of the
				${sections(reason.of)} that are not general.`;
		case "no-limits":
			return "Its limits are not all set, so it can't judge. docs/setup.md lists them.";
		case "unreadable":
			return "The page could not be read.";
		case "few-sections":
			return `The page shows too little to judge: ${sections(reason.sections)}.`;
		case "general-sections":
			return "It has only general sections, such as news and off-topic.";
		case "nothing-known":
			return "Its sections name no game that we know, and its title and description don't say what it is about.";
		case "game-but-several":
			return html`It is named after <bdi>${reason.game}</bdi>, but its sections name ${reason.games}
				unrelated games.`;
		case "purpose-but-one-game":
			return html`By its own words it is about ${subjects[reason.purpose]}, but most of its sections
				are about <bdi>${reason.game}</bdi>.`;
		case "purpose-only":
			return `By its own words it is about ${subjects[reason.purpose]}, but its sections don't show that.`;
		case "few-games":
			return `Its sections name ${plural(reason.games, "game or series", "games or series")} that we know, which is not enough to tell.`;
		default:
			return undefined;
	}
}

/** What sorting made of a find, if it was sorted. The database only holds valid JSON here. */
export function suggestion(find: { scope: Scope; scope_reason: string | null }): Html | false {
	if (find.scope_reason === null) {
		return false;
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only src/sorting writes it.
	const reason = JSON.parse(find.scope_reason) as Reason;
	return html`<p><strong>Suggestion: ${scopeNames[find.scope]}.</strong> ${why(reason)}</p>`;
}

/** Decisions that say something about scope, by what was suggested. */
export interface Agreement {
	suggested: Scope;
	approved: number;
	parked: number;
}

/**
 * Goes by the last decision about each find, so an undone one doesn't count. Rejected finds and
 * adult content don't either, because those decisions say nothing about how many games there are.
 */
export async function countAgreement(db: D1Database): Promise<Array<Agreement>> {
	const { results } = await db
		.prepare(
			`SELECT suggested, count(*) FILTER (WHERE decision = 'approved') AS approved,
				count(*) FILTER (WHERE decision = 'parked') AS parked
			-- With max(), the other columns come from the same row.
			FROM (SELECT max(id), decision, suggested FROM decisions
				WHERE candidate_id IS NOT NULL GROUP BY candidate_id)
			WHERE suggested IS NOT NULL AND decision IN ('approved', 'parked')
			GROUP BY suggested`,
		)
		.all<Agreement>();
	return results;
}

export function agreementPanel(counts: Array<Agreement>): Html {
	const of = (scope: Scope): Agreement =>
		counts.find(({ suggested }) => suggested === scope) ?? {
			suggested: scope,
			approved: 0,
			parked: 0,
		};
	const line = (scope: "multi" | "single", agreed: "approved" | "parked"): Html => {
		const { approved, parked } = of(scope);
		return html`<li>
			<strong>${scope === "multi" ? "Multi-game" : "Single-game"}:</strong> ${approved + parked}
			suggested, you agreed with ${of(scope)[agreed]}
		</li>`;
	};
	const unclear = of("unclear");
	return html`<section class="panel" aria-labelledby="agreement">
		<h2 id="agreement">How often the sorting was right</h2>
		${
			counts.length === 0
				? html`<p>No find that was sorted has been approved or parked yet.</p>`
				: html`<ul class="bullets">
						${line("multi", "approved")} ${line("single", "parked")}
						<li>
							<strong>Unclear:</strong> ${unclear.approved + unclear.parked} left to you, of which
							you approved ${unclear.approved} and parked ${unclear.parked}
						</li>
					</ul>`
		}
		<p class="quiet">
			This counts finds that were sorted and then approved as multi-game or parked as single-game.
			Rejected finds, adult content and undone decisions don't count.
		</p>
	</section>`;
}
