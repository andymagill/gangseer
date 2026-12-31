import { addressKey, isPublicAddress, parseAddress } from "../address.ts";
import { communityAddress } from "../communities/filters.ts";
import { attachedTo, isPlaceOfRemoved } from "../communities/places.ts";
import { shown } from "../communities/query.ts";
import { tagByName } from "../discovery/find-tags.ts";
import { leadName } from "../discovery/leads.ts";
import { sendToPerson } from "../discovery/looks.ts";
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

const longestName = 100;

/** The row in `sources` for everything that arrives through the form. */
export const sourceName = "Suggestion form";

interface Suggestion {
	address: string;
	name: string;
}

/** Open to crawlers, so it must never show community names, counts or rankings. */
export function submitPage(
	suggestion: Suggestion = { address: "", name: "" },
	problem?: Html | string,
): string {
	return layout({
		title: `${problem === undefined ? "" : "Not sent: "}Suggest a community - Gangseer`,
		description: "Suggest an online gaming community for Gangseer to list.",
		content: html`<section class="panel intro">
			<h1>Suggest a community</h1>
			<p>Know a gaming community that we're missing? Send us its address.</p>
			<form class="form" method="post" action="/submit#main">
				${addressField(suggestion.address, problem)}
				<div class="field">
					<label for="name">Its name (optional)</label>
					<input
						id="name"
						name="name"
						value="${suggestion.name}"
						maxlength="${longestName}"
						autocomplete="off"
					/>
				</div>
				${trapField()}
				<button class="button main-button" type="submit">Send</button>
			</form>
			<h2>What happens next</h2>
			<ul class="bullets">
				<li>A person looks at every suggestion before it is listed.</li>
				<li>
					Only after a person has approved it, our <a href="/crawler">crawler</a> visits the site
					and fills in what it can, such as the language, the games and how active it is. So the
					address is enough, also when the community is your own.
				</li>
				<li>
					We list communities that cover several video games, in any language and of any size. We
					leave out groups for board games and other tabletop games and, for now, communities about
					a single game.
				</li>
				<li>We keep the address and name of the community. We don't ask who you are.</li>
			</ul>
			<p>
				Is something wrong with a community that is already here?
				<a href="/report">Report the listing</a>.
			</p>
		</section>`,
	});
}

function sentPage(): string {
	return layout({
		title: "Suggestion sent - Gangseer",
		content: html`<section class="panel intro">
			<h1>Thanks, we got it</h1>
			<p>A person will look at it. If it fits, it will appear in the list.</p>
			<p><a class="button" href="/submit">Suggest another</a></p>
		</section>`,
	});
}

interface Known {
	id: number | null;
	slug: string | null;
	isShown: number | null;
	decision: string | null;
	removal: string | null;
	waiting: number;
}

/** What the database already holds for an address, and how many suggestions wait for review. */
async function findKnown(db: D1Database, key: string): Promise<Known | null> {
	return await db
		.prepare(
			`WITH listing AS (
				SELECT id, slug, ${shown} AS isShown FROM communities
				WHERE url_key = ?1 OR id = ${attachedTo("?1")} ORDER BY isShown DESC LIMIT 1
			)
			SELECT
				(SELECT id FROM listing) AS id, (SELECT slug FROM listing) AS slug,
				(SELECT isShown FROM listing) AS isShown,
				(SELECT decision FROM candidates WHERE url_key = ?1) AS decision,
				iif(${isPlaceOfRemoved("?1")}, 'approved', (
					SELECT status FROM removals WHERE url_key = ?1
				)) AS removal,
				(SELECT count(*) FROM candidates WHERE decision = 'pending'
					AND source_id = (SELECT id FROM sources WHERE name = ?2)) AS waiting`,
		)
		.bind(key, sourceName)
		.first<Known>();
}

/** Why an address can't be suggested, if it is one we know. */
function knownProblem({ id, slug, isShown, decision, removal }: Known): Html | string | undefined {
	if (removal !== null && removal !== "rejected") {
		return "We decided to leave this community out.";
	}
	if (id !== null) {
		return isShown === 1
			? html`It is already listed. <a href="${communityAddress(slug ?? id)}">See its page</a>.`
			: "We already know this one.";
	}
	switch (decision) {
		case null:
			return undefined;
		case "pending":
			return "It is already waiting for review.";
		case "rejected":
		case "adult":
			return "We looked at this one before and decided not to list it.";
		default:
			return "We already know this one.";
	}
}

/**
 * Whether a domain name doesn't exist. This asks Cloudflare's public name service and never
 * contacts the site itself, which is left to the crawler and its rules.
 */
async function isMissingDomain(host: string): Promise<boolean> {
	const query = new URL("https://cloudflare-dns.com/dns-query");
	query.searchParams.set("name", host);
	try {
		const response = await fetch(query, {
			headers: { Accept: "application/dns-json" },
			signal: AbortSignal.timeout(3000),
		});
		const { Status } = await response.json<{ Status?: number }>();
		// 3 means that there is no such name.
		return Status === 3;
	} catch {
		// Without an answer, the person who reviews it will find out.
		return false;
	}
}

export async function submit(db: D1Database, values: URLSearchParams): Promise<Answer> {
	const suggestion = {
		address: readText(values, "address", longestAddress),
		name: readText(values, "name", longestName),
	};
	const refuse = (status: number, problem: Html | string): Answer => ({
		status,
		body: submitPage(suggestion, problem),
	});

	if (isTrapped(values)) {
		return refuse(422, trappedProblem);
	}
	const url = parseAddress(suggestion.address);
	const key = addressKey(suggestion.address);
	if (url === undefined || key === undefined || !isPublicAddress(url)) {
		return refuse(422, "That doesn't look like the address of a public website.");
	}
	const known = await findKnown(db, key);
	const problem = known === null ? undefined : knownProblem(known);
	if (problem !== undefined) {
		if (known?.decision === "pending") {
			// What people suggest goes to a person, also when discovery had found it first.
			await sendToPerson(db, key);
		}
		return refuse(409, problem);
	}
	if ((known?.waiting ?? 0) >= (await readFormLimit(db, "submissions_waiting"))) {
		return refuse(
			503,
			"We have more suggestions than we can review. Please try again in a few days.",
		);
	}
	if (await isMissingDomain(url.hostname)) {
		return refuse(422, "There is no website at that address. Please check the spelling.");
	}
	const saved = await db.batch<{ id: number }>([
		db
			.prepare("INSERT INTO sources (name, can_display) VALUES (?, 1) ON CONFLICT DO NOTHING")
			.bind(sourceName),
		// If someone else sent the same address a moment ago, theirs stays.
		db
			.prepare(
				`INSERT INTO candidates (url, url_key, name, source_id)
				SELECT ?1, ?2, ?3, id FROM sources WHERE name = ?4
				ON CONFLICT DO NOTHING RETURNING id`,
			)
			.bind(url.href, key, leadName(suggestion.name), sourceName),
	]);
	await tagByName(
		db,
		(saved[1]?.results ?? []).map(({ id }) => id),
	);
	return { status: 200, body: sentPage() };
}
