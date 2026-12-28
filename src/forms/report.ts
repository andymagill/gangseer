import { addressKey } from "../address.ts";
import type { Handle } from "../communities/filters.ts";
import { communityAddress, communityHandle } from "../communities/filters.ts";
import { findCurrent } from "../fronts.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";
import { readFormLimit } from "../settings.ts";
import type { Answer } from "./form.ts";
import {
	addressField,
	isTrapped,
	longestAddress,
	readText,
	trapField,
	trappedProblem,
} from "./form.ts";

const longestNote = 500;

/** What can be wrong with a listing, in the words of the form. */
export const problems = {
	wrong: "Something is wrong or out of date",
	gone: "The community is gone",
	harmful: "It is harmful or unsafe",
	personal: "It shows personal details",
	copied: "It uses copied text",
	other: "Something else",
};

export type Problem = keyof typeof problems;

interface Report {
	address: string;
	problem: Problem | undefined;
	note: string;
}

/** What is wrong with the form itself, by field. */
interface Mistakes {
	address?: Html | string;
	problem?: string;
}

/** The address of the form with a listing already filled in. */
export function reportAddress(listing: {
	id: number;
	slug: string | null;
	url: string | null;
}): string {
	// A group known only by name has no address of its own, so its page stands for it.
	const address = listing.url ?? communityAddress(listing.slug ?? listing.id);
	return `/report?${new URLSearchParams({ address }).toString()}`;
}

export function readReport(values: URLSearchParams): Report {
	const problem = values.get("problem");
	return {
		address: readText(values, "address", longestAddress),
		problem: Object.keys(problems).find((known): known is Problem => known === problem),
		note: readText(values, "note", longestNote),
	};
}

/**
 * Open to crawlers, so it must never show community names, counts or rankings. An address that is
 * already filled in comes from the link that was followed, not from the database.
 */
export function reportPage(report: Report, mistakes: Mistakes = {}): string {
	const notSent = Object.keys(mistakes).length > 0;
	return layout({
		title: `${notSent ? "Not sent: " : ""}Report a listing - Gangseer`,
		description: "Tell Gangseer what is wrong with a listing.",
		content: html`<section class="panel intro">
			<h1>Report a listing</h1>
			<p>Is something wrong with a community on this site? Tell us what, and a person will look.</p>
			<form class="form" method="post" action="/report#main">
				${addressField(report.address, mistakes.address)}
				<div class="field">
					<label for="problem">What is wrong?</label>
					${
						mistakes.problem !== undefined &&
						html`<p class="problem" id="problem-problem">
							<strong>Not sent.</strong> ${mistakes.problem}
						</p>`
					}
					<select
						id="problem"
						name="problem"
						required
						${mistakes.problem !== undefined && html` aria-invalid="true" aria-describedby="problem-problem"`}
					>
						<option value="">Choose one</option>
						${Object.entries(problems).map(
							([problem, label]) =>
								html`<option value="${problem}" ${problem === report.problem && html` selected`}>
									${label}
								</option>`,
						)}
					</select>
				</div>
				<div class="field">
					<label for="note">Tell us more (optional)</label>
					<p class="quiet" id="note-hint">
						Such as which detail is wrong, and where we can check it. Please leave out names and
						email addresses.
					</p>
					<textarea
						id="note"
						name="note"
						rows="4"
						maxlength="${longestNote}"
						aria-describedby="note-hint"
					>
${report.note}</textarea>
				</div>
				${trapField()}
				<button class="button main-button" type="submit">Send report</button>
			</form>
			<h2>What happens next</h2>
			<ul class="bullets">
				<li>A person reads every report. Until then, nothing about the listing changes.</li>
				<li>We may correct the listing, take it down or leave it as it is.</li>
				<li>We delete the report, with your note, as soon as we have handled it.</li>
				<li>We don't ask who you are, so we can't write back.</li>
			</ul>
			<p>
				To keep our crawler off your site, you don't need this form.
				<a href="/crawler">Our crawler</a> explains how.
			</p>
		</section>`,
	});
}

function sentPage(): string {
	return layout({
		title: "Report sent - Gangseer",
		content: html`<section class="panel intro">
			<h1>Thanks, we got it</h1>
			<p>A person will read your report. Until then, the listing stays as it is.</p>
			<p><a class="button" href="/communities">See all communities</a></p>
		</section>`,
	});
}

/** The listing whose page on this site an address leads to, with or without the site itself. */
function readPage(address: string, site: string): Handle | undefined {
	const url = URL.parse(address, site);
	return url?.origin === site ? communityHandle(url) : undefined;
}

/** The listing at the address of a community itself, whatever its status. */
async function findAt(db: D1Database, address: string): Promise<number | undefined> {
	const row = await db
		.prepare("SELECT id FROM communities WHERE url_key = ?")
		.bind(addressKey(address) ?? null)
		.first<{ id: number }>();
	return row?.id;
}

/** Takes in a report. `site` is the origin that the form was sent from, which is our own. */
export async function report(
	db: D1Database,
	values: URLSearchParams,
	site: string,
): Promise<Answer> {
	const sent = readReport(values);
	const refuse = (status: number, mistakes: Mistakes): Answer => ({
		status,
		body: reportPage(sent, mistakes),
	});

	if (isTrapped(values)) {
		return refuse(422, { address: trappedProblem });
	}
	const about = readPage(sent.address, site) ?? (await findAt(db, sent.address));
	// A merged listing isn't shown any more, so the report is about the one that it is part of now.
	const current = about === undefined ? undefined : await findCurrent(db, about);
	const listing = await db
		.prepare(
			`SELECT id, (SELECT count(*) FROM reports) AS waiting FROM communities
			WHERE status = 'listed' AND id = ?`,
		)
		.bind(current?.id ?? null)
		.first<{ id: number; waiting: number }>();
	const mistakes: Mistakes = {};
	if (listing === null) {
		mistakes.address =
			"We don't list a community at this exact address. If you can see it on our site, open its page and use the link at the bottom, which fills in the address.";
	}
	if (sent.problem === undefined) {
		mistakes.problem = "Please choose what is wrong.";
	}
	if (listing === null || sent.problem === undefined) {
		return refuse(422, mistakes);
	}
	if (listing.waiting >= (await readFormLimit(db, "reports_waiting"))) {
		return refuse(503, {
			address: "We have more reports than we can read. Please try again in a few days.",
		});
	}
	// If the same problem is waiting already, the first report stays.
	await db
		.prepare(
			"INSERT INTO reports (community_id, problem, note) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
		)
		.bind(listing.id, sent.problem, sent.note || null)
		.run();
	return { status: 200, body: sentPage() };
}
