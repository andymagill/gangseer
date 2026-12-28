import { communityAddress } from "../communities/filters.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import type { JoinListing, MergeObstacle } from "./join.ts";
import type { NameToCheck } from "./names.ts";
import { obstacle } from "./obstacle.ts";
import {
	anyNeedMoreFonts,
	delay,
	findAddress,
	forWhat,
	outside,
	shell,
	title as heading,
} from "./pages.ts";
import type { Find, Waiting } from "./queue.ts";
import { pageSize } from "./queue.ts";

/** Enough for a pasted address. */
export const longestSearch = 200;

/** What was typed, and what it found. Empty before the first search. */
export interface Search {
	words: string;
	found: Array<JoinListing>;
}

/** What becomes part of a listing. A listing that has left the site can't be shown. */
export type Joining =
	| { find: Find }
	| { id: number; listing: JoinListing | undefined; problem: MergeObstacle | undefined };

const namesIn = (listings: Array<JoinListing>): Array<string> => listings.map(({ name }) => name);

function aboutListing(listing: JoinListing): Html {
	return html`${heading(listing.name, listing.language)}
	${listing.url === null ? html`<p>No address</p>` : html`<p>${outside(listing.url)}</p>`}
	${
		listing.status === "listed"
			? html`<p>
					<a href="${communityAddress(listing.slug ?? listing.id)}"
						>See its page here${forWhat(listing.name, listing.url)}</a
					>
				</p>`
			: html`<p>Parked as single-game, so it is not on the site.</p>`
	}`;
}

/** Each listing with what can be done about it, which gets the words that tell it from the others. */
function listingItems<Item extends JoinListing>(
	listings: Array<Item>,
	action: (listing: Item, what: Html) => Html,
): Html {
	return html`<ul>
		${listings.map((listing) => {
			// Two listings of one community often have the same name.
			const hasTwin = listings.some(({ id, name }) => id !== listing.id && name === listing.name);
			const what = forWhat(
				hasTwin && listing.url !== null ? `${listing.name}, ${listing.url}` : listing.name,
				listing.url,
			);
			return html`<li class="review-item with-buttons">
				<div class="review-text">${aboutListing(listing)}</div>
				${action(listing, what)}
			</li>`;
		})}
	</ul>`;
}

function searchPanel(
	address: string,
	{ words, found }: Search,
	action: (listing: JoinListing, what: Html) => Html,
	hidden?: { name: string; value: number },
): Html {
	return html`<section class="panel" id="search" aria-labelledby="search-heading">
		<h2 id="search-heading">Search all listings</h2>
		<form class="form" action="${address}#search" role="search" aria-labelledby="search-heading">
			${hidden !== undefined && html`<input type="hidden" name="${hidden.name}" value="${hidden.value}" />`}
			<div class="field">
				<label for="q">Part of a name or address</label>
				<input
					id="q"
					type="search"
					name="q"
					value="${words}"
					maxlength="${longestSearch}"
					required
					dir="auto"
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					enterkeyhint="search"
				/>
			</div>
			<button class="button main-button">Search</button>
		</form>
		${
			words !== "" &&
			(found.length === 0
				? html`<p>No listing has "<bdi>${words}</bdi>" in its name or address.</p>`
				: listingItems(found, action))
		}
		${found.length >= pageSize && html`<p class="quiet">These are the best ${pageSize}. Type more to find others.</p>`}
	</section>`;
}

/** Listed and parked listings, to find one that is about the same community as another. */
export function listingsPage(
	search: Search,
	names: Array<NameToCheck>,
	waiting: Waiting,
	notice?: string,
): string {
	return shell({
		tab: "/review/listings",
		title: "Listings",
		lead: html`When two listings are the same community, find one of them here and merge it into the
		other. ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts([
			search.words,
			...namesIn(search.found),
			...names.map(({ shorter }) => shorter),
			...namesIn(names),
		]),
		content: html`${namesPanel(names)}
		${searchPanel(
			"/review/listings",
			search,
			({ id }, what) =>
				html`<p class="review-actions">
					<a class="button" href="/review/join?listing=${id}">Merge into another listing${what}</a>
				</p>`,
		)}`,
	});
}

/**
 * Listings that are named after their forum, though they have other places too. Renaming them
 * is up to the owner, because the forum of a studio or a magazine needs the word.
 */
function namesPanel(names: Array<NameToCheck>): Html | false {
	return (
		names.length > 0 &&
		html`<section class="panel" aria-labelledby="names">
			<h2 id="names">Names to check</h2>
			<p>
				These are named after their forum, but have other places too, such as a chat. Without the
				word at the end, the name may fit the whole group better. Keep it where the group needs it,
				such as the forum of a studio or a magazine. The address of the page stays the same.
			</p>
			${listingItems(
				names,
				({ id, name, shorter }, what) =>
					html`<form class="review-actions" method="post" action="/review/listings">
						<input type="hidden" name="listing" value="${id}" />
						<input type="hidden" name="name" value="${name}" />
						<button class="button main-button" name="action" value="rename">
							Rename to "<bdi>${shorter}</bdi>"${what}
						</button>
						<button class="button" name="action" value="keep">Keep the name${what}</button>
					</form>`,
			)}
		</section>`
	);
}

const mergeProblems: Record<MergeObstacle, Html> = {
	gone: html`This listing doesn't exist, or it was taken off the site.`,
	merged: html`This listing is part of another one already. You can undo that under
		<a href="/review/decisions">Decisions</a>.`,
	reported: html`Someone reported this listing. Decide about that first, under
		<a href="/review/reports">Reports</a>.`,
};

function whyNot(joining: Joining): Html | string | undefined {
	if ("find" in joining) {
		const { url, obstacles } = joining.find;
		return url === null
			? "This find has no address, so there is nothing to add to a listing."
			: obstacle(obstacles);
	}
	return joining.problem && mergeProblems[joining.problem];
}

/** Chooses the listing that a find or another listing is part of. */
export function joinPage(
	joining: Joining,
	likely: Array<JoinListing>,
	search: Search,
	waiting: Waiting,
): string {
	const problem = whyNot(joining);
	const field =
		"find" in joining
			? { name: "find", value: joining.find.id }
			: { name: "listing", value: joining.id };
	const button = ({ id }: JoinListing, what: Html): Html =>
		html`<form class="review-actions" method="post" action="/review/join">
			<input type="hidden" name="${field.name}" value="${field.value}" />
			<button class="button" name="into" value="${id}">
				${"find" in joining ? "Join to this listing" : "Merge into this listing"}${what}
			</button>
		</form>`;
	const names =
		"find" in joining
			? [joining.find.details.name || joining.find.name]
			: [joining.listing?.name ?? null];
	return shell({
		...("find" in joining
			? {
					title: "Part of a listing",
					lead: html`Choose the listing that this find belongs to. The address of the find becomes
						one of that listing's own. You can undo it under
						<a href="/review/decisions">Decisions</a>. ${delay}`,
				}
			: {
					tab: "/review/listings",
					title: "Merge into another listing",
					lead: html`The other listing keeps its own details, and gains the address, links, tags and
						mentions of this one. The page of this one then leads to the other. You can undo it
						under <a href="/review/decisions">Decisions</a>. ${delay}`,
				}),
		waiting,
		moreFonts: anyNeedMoreFonts([
			...names,
			search.words,
			...namesIn(likely),
			...namesIn(search.found),
		]),
		content: html`<section class="panel" aria-labelledby="joining">
				<h2 id="joining">${"find" in joining ? "This find" : "This listing"}</h2>
				<div class="review-item">
					${
						"find" in joining
							? html`${heading(joining.find.details.name || joining.find.name, joining.find.details.language || null)}
									${joining.find.url === null ? html`<p>No address, known only by name</p>` : html`<p>${outside(joining.find.url)}</p>`}
									<p>
										<a href="${findAddress(joining.find)}">What we know about it</a>, or
										<a href="/review">back to all finds</a>
									</p>`
							: html`${joining.listing !== undefined && aboutListing(joining.listing)}
									<p><a href="/review/listings">Choose another listing</a></p>`
					}
					${problem !== undefined && html`<p class="problem">${problem}</p>`}
				</div>
			</section>
			${
				problem === undefined &&
				html`<section class="panel" aria-labelledby="likely">
						<h2 id="likely">Most likely</h2>
						${
							likely.length === 0
								? html`<p>No listing looks like it. Search for the right one below.</p>`
								: listingItems(likely, button)
						}
					</section>
					${searchPanel("/review/join", search, button, field)}`
			}`,
	});
}
