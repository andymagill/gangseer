import { plural } from "../communities/format.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import type { IconName } from "../starts.ts";
import { iconOf } from "../starts.ts";
import type { Fact } from "../tag-card.ts";
import { cartridge, tagCard } from "../tag-card.ts";
import {
	adviceTexts,
	anyNeedMoreFonts,
	delay,
	findAddress,
	findTexts,
	pages,
	shell,
	tagAddress,
} from "./pages.ts";
import type { Find, Waiting } from "./queue.ts";
import { pageSize } from "./queue.ts";
import type { Tag, Tagged } from "./tags.ts";
import { byGroup, listingsShown, longestLabel } from "./tags.ts";

/** Everything that has the tag, which a merge or a deletion changes. */
function uses({ listings, finds, filtered }: Tag): string {
	const parts = [
		finds > 0 && plural(finds, "waiting find", "waiting finds"),
		filtered > 0 && plural(filtered, "filtered find", "filtered finds"),
	].filter((part) => part !== false);
	const last = parts.pop();
	const rest = [plural(listings, "listing", "listings"), ...parts].join(", ");
	return last === undefined ? rest : `${rest} and ${last}`;
}

/** The lines on its card. Every card has the same ones, so zero is said too. */
function facts({ listings, finds, visits }: Tag): Array<Fact> {
	return [
		{ count: listings, one: "listing", many: "listings" },
		{ count: finds, one: "waiting find", many: "waiting finds" },
		...(visits === null ? [] : [{ count: visits, one: "recent visit", many: "recent visits" }]),
	];
}

/** How often its list was opened, over the days that count for pointing it out. */
function visitsOf({ visits }: Tag): string {
	return visits === null ? "" : `, ${plural(visits, "recent visit", "recent visits")}`;
}

function textField(id: string, name: string, label: string, value = "", list?: string): Html {
	return html`<div class="field">
		<label for="${id}">${label}</label>
		<input
			id="${id}"
			name="${name}"
			value="${value}"
			maxlength="${longestLabel}"
			required
			autocomplete="off"
			${list !== undefined && html` list="${list}"`}
		/>
	</div>`;
}

function suggestions(id: string, names: Array<string>): Html {
	return html`<datalist id="${id}">
		${names.map((name) => html`<option value="${name}"></option>`)}
	</datalist>`;
}

/** The icons that a group can have, with the one it has picked. The home page shows them. */
function iconChoices(group: string, own: IconName | undefined): Html {
	const choices = [
		{ value: "", label: "None of its own", icon: iconOf(null) },
		...kinds.map(({ type, label, icon }) => ({ value: type, label, icon })),
	];
	return html`<details>
		<summary>Change the icon<span class="sr-only">: ${group}</span></summary>
		<form class="form" method="post" action="/review/tags">
			<input type="hidden" name="group" value="${group}" />
			<fieldset class="ticks">
				<legend>Icon beside its tags on the home page</legend>
				${choices.map(
					({ value, label, icon }) =>
						html`<label>
							<input
								type="radio"
								name="icon"
								value="${value}"
								${(own ?? "") === value && " checked"}
							/>
							<img src="${icon}" alt="" width="32" height="32" />
							<span>${label}</span>
						</label>`,
				)}
			</fieldset>
			<button class="button" name="action" value="group-icon">Save icon</button>
		</form>
	</details>`;
}

/** Every tag, with forms to add one, and to rename a group or change its icon. */
export function tagsPage(
	tags: Array<Tag>,
	icons: Map<string, IconName>,
	waiting: Waiting,
	notice?: string,
): string {
	const groups = byGroup(tags);
	return shell({
		tab: "/review/tags",
		title: "Tags",
		lead: html`Choose a tag to rename it, merge it, split it or delete it. ${delay}`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts(tags.flatMap(({ label, group }) => [label, group])),
		content: html`<section class="panel" aria-label="All tags">
				${tags.length === 0 && html`<p>There are no tags yet.</p>`}
				${groups.map(
					({ group, tags: own }, index) =>
						html`<div class="review-item">
							<h2 class="group-heading">
								<img
									src="${iconOf(icons.get(group.toLowerCase()) ?? null)}"
									alt=""
									width="32"
									height="32"
								/>${group}
							</h2>
							<ul class="cartridges">
								${own.map(
									(tag) =>
										html`<li>
											${tagCard({
												href: tagAddress(tag.tag),
												label: tag.label,
												facts: facts(tag),
											})}
										</li>`,
								)}
							</ul>
							<details>
								<summary>Rename this group<span class="sr-only">: ${group}</span></summary>
								<form class="form" method="post" action="/review/tags">
									<input type="hidden" name="group" value="${group}" />
									${textField(`group-${index}`, "name", "New name", group, "groups")}
									<p class="quiet">With the name of another group, the two become one.</p>
									<button class="button" name="action" value="rename-group">Rename group</button>
								</form>
							</details>
							${iconChoices(group, icons.get(group.toLowerCase()))}
						</div>`,
				)}
			</section>
			<section class="panel intro" aria-labelledby="add">
				<h2 id="add">Add a tag</h2>
				<form class="form" method="post" action="/review/tags">
					${textField("label", "label", "Name")}
					${textField("group", "group", "Group, which can be a new one", "", "groups")}
					<button class="button main-button" name="action" value="add">Add tag</button>
				</form>
				${suggestions(
					"groups",
					groups.map(({ group }) => group),
				)}
			</section>`,
	});
}

function tickListing({ id, name, summary, language, status }: Tagged): Html {
	return html`<li>
		<label>
			<input type="checkbox" name="listing" value="${id}" />
			<span
				><bdi ${language !== null && html` lang="${language}"`}>${name}</bdi>
				${status !== "listed" && `(${status})`}
				${summary !== null && html`<span class="quiet" dir="auto">${summary}</span>`}</span
			>
		</label>
	</li>`;
}

/** A find as a cartridge, with what it takes to pick the ones to look at. */
function findCard({ name, url, details, advice }: Find, href: string): Html {
	return cartridge({
		href,
		label: details.name || name || "No name given",
		language: details.language || null,
		lines: [
			html`<span class="cartridge-line address">${url ?? "No address, known only by name"}</span>`,
			...(advice === null
				? []
				: [
						html`<span class="cartridge-line"
							><strong>Recommended: ${adviceTexts[advice.decision]}.</strong>
							<span dir="auto">${advice.reason}</span></span
						>`,
					]),
		],
	});
}

/** The finds in the queue that have the tag, each with a link to decide about it. */
function findsPanel(tag: Tag, finds: Array<Find>, page: number, listingsPage: number): Html {
	return html`<section class="panel" aria-labelledby="waiting">
		<h2 id="waiting">Waiting finds</h2>
		${
			finds.length === 0
				? html`<p>No find with this tag is waiting.</p>`
				: html`<ul class="cartridges">
						${finds.map((find) => html`<li>${findCard(find, findAddress(find, { ...tag, page }))}</li>`)}
					</ul>`
		}
		${
			tag.filtered > 0 &&
			html`<p class="quiet">
				The filter keeps ${plural(tag.filtered, "find", "finds")} with this tag out of the queue.
				See
				<a href="/review/filtered">Filtered finds</a>.
			</p>`
		}
		${pages(tagAddress(tag.tag, 1, listingsPage), page, page * pageSize < tag.finds, {
			word: "finds",
			label: "Pages of waiting finds",
			at: "#waiting",
		})}
	</section>`;
}

/** One tag, with everything that can be done to it. */
export function tagPage(
	tag: Tag,
	tags: Array<Tag>,
	{ tagged, page }: { tagged: Array<Tagged>; page: number },
	{ finds, page: findsPage }: { finds: Array<Find>; page: number },
	waiting: Waiting,
	notice?: string,
): string {
	const others = tags.filter((other) => other.tag !== tag.tag);
	const address = tagAddress(tag.tag);
	return shell({
		tab: "/review/tags",
		title: `Tag: ${tag.label}`,
		lead: html`${uses(tag)}${visitsOf(tag)}. <a href="/review/tags">All tags</a>`,
		waiting,
		notice,
		moreFonts: anyNeedMoreFonts([
			...tags.flatMap(({ label, group }) => [label, group]),
			...tagged.flatMap(({ name, summary }) => [name, summary]),
			...finds.flatMap((find) => findTexts(find)),
		]),
		content: html`<section class="panel intro" aria-labelledby="tag">
				<h2 id="tag">Name and group</h2>
				<form class="form" method="post" action="${address}">
					${textField("label", "label", "Name", tag.label)}
					${textField("group", "group", "Group, which can be a new one", tag.group, "groups")}
					<p class="quiet">
						Addresses use the word "${tag.tag}". It stays the same, so that links keep working.
					</p>
					<button class="button main-button" name="action" value="save">Save</button>
				</form>
				${suggestions(
					"groups",
					byGroup(tags).map(({ group }) => group),
				)}
			</section>
			${findsPanel(tag, finds, findsPage, page)}
			<div class="side-by-side">
				${
					others.length > 0 &&
					html`<section class="panel intro" aria-labelledby="merge">
						<h2 id="merge">Merge into another tag</h2>
						<p>
							${uses(tag)} will have the other tag instead, and links to this one lead there. You
							can't undo this, only split the tag again by hand.
						</p>
						<form class="form" method="post" action="${address}">
							<div class="field">
								<label for="into">Other tag</label>
								<select id="into" name="into" required>
									<option value="">Choose one</option>
									${byGroup(others).map(
										({ group, tags: own }) =>
											html`<optgroup label="${group}">
												${own.map((other) => html`<option value="${other.tag}">${other.label}</option>`)}
											</optgroup>`,
									)}
								</select>
							</div>
							<button class="button" name="action" value="merge">Merge</button>
						</form>
					</section>`
				}
				<section class="panel intro" aria-labelledby="split">
					<h2 id="split">Split, or add another tag</h2>
					${
						tagged.length === 0
							? html`<p>No listing has this tag yet.</p>`
							: html`<p>
										Tick the listings that another tag fits too. They keep this one unless you take
										it off. Waiting finds don't change here.
									</p>
									<form class="form" method="post" action="${address}">
										<ul class="ticks">
											${tagged.map((listing) => tickListing(listing))}
										</ul>
										${textField("other", "label", "Other tag. A new name makes a new tag.", "", "labels")}
										<div class="ticks">
											<label>
												<input type="checkbox" name="move" value="yes" />
												<span>Take "${tag.label}" off them</span>
											</label>
										</div>
										<button class="button" name="action" value="split">
											Give them the other tag
										</button>
									</form>
									${suggestions(
										"labels",
										others.map(({ label }) => label),
									)}
									${pages(
										tagAddress(tag.tag, findsPage),
										page,
										page * listingsShown < tag.listings,
										{
											label: "Pages of listings",
											at: "#split",
										},
									)}`
					}
				</section>
			</div>
			<section class="panel intro" aria-labelledby="delete">
				<h2 id="delete">Delete</h2>
				<p>This takes the tag off ${uses(tag)}. You can't undo it.</p>
				<form class="review-actions" method="post" action="${address}">
					<button class="button" name="action" value="delete">Delete "${tag.label}"</button>
				</form>
			</section>`,
	});
}
