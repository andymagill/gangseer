import { addressKey, isPublicAddress, parseAddress } from "../address.ts";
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

const longestNote = 300;

interface Request {
	address: string;
	note: string;
}

/** The address of the form with a community already filled in. */
export function removalAddress(communityUrl: string): string {
	return `/remove?${new URLSearchParams({ address: communityUrl }).toString()}`;
}

export function readRemoval(values: URLSearchParams): Request {
	return {
		address: readText(values, "address", longestAddress),
		note: readText(values, "note", longestNote),
	};
}

/**
 * Open to crawlers, so it must never show community names, counts or rankings. An address that is
 * already filled in comes from the link that was followed, not from the database.
 */
export function removePage(request: Request, problem?: string): string {
	return layout({
		title: `${problem === undefined ? "" : "Not sent: "}Remove a community - Gangseer`,
		description: "Ask Gangseer to stop listing a community that you run.",
		content: html`<section class="panel intro">
			<h1>Remove a community</h1>
			<p>Do you run a community that is listed here? You can have it taken off the site.</p>
			<form class="form" method="post" action="/remove#main">
				${addressField(request.address, problem)}
				<div class="field">
					<label for="note">How can we check that you run it? (optional)</label>
					<p class="quiet" id="note-hint">
						A page on your site that says so works best. Please leave out names and email addresses.
					</p>
					<textarea
						id="note"
						name="note"
						rows="3"
						maxlength="${longestNote}"
						aria-describedby="note-hint"
					>
${request.note}</textarea>
				</div>
				${trapField()}
				<button class="button main-button" type="submit">Ask for removal</button>
			</form>
			<h2>How we check it</h2>
			<ul class="bullets">
				<li>
					We hide the listing first and check afterwards. It is usually gone within ten minutes, and
					within 24 hours at the latest. Our crawler stops visiting your site as well.
				</li>
				<li>
					A person then reads your note and looks at the community's own site. If the request looks
					like a prank, the listing comes back.
				</li>
				<li>
					After that we keep only the address, so that the community isn't added again. We delete
					your note.
				</li>
				<li>We don't ask who you are, so we can't write back.</li>
			</ul>
		</section>`,
	});
}

const outcomes = {
	hidden: {
		title: "The listing is hidden",
		text: "It can take ten minutes to disappear from every page. A person will check the request, and the community won't be added again unless it turns out to be a prank.",
	},
	waiting: {
		title: "We got your request",
		text: "The listing stays up until a person has looked at the request.",
	},
	unlisted: {
		title: "We got your request",
		text: "We don't show a community at this exact address. If a person confirms the request, it won't be added later. If you can see it on our site, open its page and use the link at the bottom, which fills in the address that we have.",
	},
	repeated: {
		title: "We already have this request",
		text: "Someone asked us to remove this community before. You don't need to do anything else.",
	},
};

function donePage({ title, text }: { title: string; text: string }): string {
	return layout({
		title: `${title} - Gangseer`,
		content: html`<section class="panel intro">
			<h1>${title}</h1>
			<p>${text}</p>
			<p><a class="button" href="/communities">See all communities</a></p>
		</section>`,
	});
}

/** Records a request, and hides the listing right away unless something looks unusual. */
async function record(
	db: D1Database,
	key: string,
	note: string,
	isPublic: boolean,
): Promise<keyof typeof outcomes | "invalid" | "busy"> {
	const known = await db
		.prepare(
			`SELECT
				(SELECT status FROM communities WHERE url_key = ?1) AS listing,
				(SELECT status FROM removals WHERE url_key = ?1) AS earlier,
				(SELECT count(*) FROM removals WHERE requested_at > unixepoch() - 86400) AS today`,
		)
		.bind(key)
		.first<{ listing: string | null; earlier: string | null; today: number }>();
	const listing = known?.listing ?? null;
	const earlier = known?.earlier ?? null;
	if (earlier === "pending" || earlier === "approved") {
		return "repeated";
	}
	if (listing === null && !isPublic) {
		return "invalid";
	}
	const busy = (known?.today ?? 0) >= (await readFormLimit(db, "removals_per_day"));
	// Requests for communities we have are always kept. There can't be more of those than listings.
	if (listing === null && busy) {
		return "busy";
	}
	// After a request was rejected, the next one can't hide the listing by itself.
	const hide = listing === "listed" && earlier === null && !busy;
	const statements = [
		db
			.prepare(
				`INSERT INTO removals (url_key, note, hid_listing) VALUES (?1, ?2, ?3)
				ON CONFLICT DO UPDATE SET status = 'pending', note = excluded.note, hid_listing = 0,
					requested_at = unixepoch(), decided_at = NULL
				WHERE status = 'rejected'`,
			)
			.bind(key, note || null, hide ? 1 : 0),
	];
	if (hide) {
		statements.push(
			db
				.prepare("UPDATE communities SET status = 'hidden' WHERE url_key = ? AND status = 'listed'")
				.bind(key),
		);
	}
	await db.batch(statements);
	if (hide) {
		return "hidden";
	}
	return listing === "listed" ? "waiting" : "unlisted";
}

export async function remove(db: D1Database, values: URLSearchParams): Promise<Answer> {
	const request = readRemoval(values);
	const refuse = (status: number, problem: string): Answer => ({
		status,
		body: removePage(request, problem),
	});

	if (isTrapped(values)) {
		return refuse(422, trappedProblem);
	}
	const url = parseAddress(request.address);
	const key = addressKey(request.address);
	const outcome =
		url === undefined || key === undefined
			? "invalid"
			: await record(db, key, request.note, isPublicAddress(url));
	switch (outcome) {
		case "invalid":
			return refuse(422, "That doesn't look like the address of a public website.");
		case "busy":
			return refuse(503, "We had unusually many requests today. Please try again tomorrow.");
		default:
			return { status: 200, body: donePage(outcomes[outcome]) };
	}
}
