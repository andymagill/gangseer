import { plural } from "../communities/format.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { tagCard } from "../tag-card.ts";
import { anyNeedMoreFonts, delay, pages, shell } from "./pages.ts";
import type { Waiting } from "./queue.ts";
import type { Tag, Tagged } from "./tags.ts";
import { byGroup, listingsShown, longestLabel } from "./tags.ts";

function tagAddress(tag: string): string {
	return `/review/tags/${tag}`;
}

function uses({ listings, finds }: Tag): string {
	const waiting = finds > 0 ? ` and ${plural(finds, "waiting find", "waiting finds")}` : "";
	return plural(listings, "listing", "listings") + waiting;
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

/** Every tag, with forms to add one and to rename a group. */
export function tagsPage(tags: Array<Tag>, waiting: Waiting, notice?: string): string {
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
							<h2>${group}</h2>
							<ul class="cartridges">
								${own.map(
									(tag) =>
										html`<li>
											${tagCard({
												href: tagAddress(tag.tag),
												label: tag.label,
												facts: [uses(tag) + visitsOf(tag)],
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

/** One tag, with everything that can be done to it. */
export function tagPage(
	tag: Tag,
	tags: Array<Tag>,
	tagged: Array<Tagged>,
	waiting: Waiting,
	page: number,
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
			<section class="panel" aria-labelledby="split">
				<h2 id="split">Split, or add another tag</h2>
				${
					tagged.length === 0
						? html`<p>No listing has this tag yet.</p>`
						: html`<p>
									Tick the listings that another tag fits too. They keep this one unless you take it
									off. Waiting finds don't change here.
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
								${pages(address, page, page * listingsShown < tag.listings)}`
				}
			</section>
			<section class="panel intro" aria-labelledby="delete">
				<h2 id="delete">Delete</h2>
				<p>This takes the tag off ${uses(tag)}. You can't undo it.</p>
				<form class="review-actions" method="post" action="${address}">
					<button class="button" name="action" value="delete">Delete "${tag.label}"</button>
				</form>
			</section>`,
	});
}
