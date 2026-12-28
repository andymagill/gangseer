import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { readFilters } from "../src/communities/filters.ts";
import { findCommunities } from "../src/communities/query.ts";
import { sessionCookie } from "../src/review/session.ts";

const db = env.DB;
const site = "https://gangseer.example";
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.

let cookie: string;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

async function rows(sql: string): Promise<Array<unknown>> {
	return (await db.prepare(sql).raw()).map((row) => (row.length === 1 ? row[0] : row));
}

const tagsOf = (id: number): Promise<Array<unknown>> =>
	rows(`SELECT tag FROM community_tags WHERE community_id = ${id} ORDER BY tag`);

async function read(path: string): Promise<string> {
	const response = await exports.default.fetch(
		new Request(site + path, { headers: { Cookie: cookie }, redirect: "manual" }),
	);
	expect(response.status, path).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

/** Sends a form, and says where it leads or what the answer says. */
async function send(path: string, ...fields: Array<[string, string]>): Promise<string> {
	const response = await exports.default.fetch(
		new Request(site + path, {
			method: "POST",
			body: new URLSearchParams(fields),
			headers: { Origin: site, Cookie: cookie },
			redirect: "manual",
		}),
	);
	return response.headers.get("Location") ?? `${response.status} ${await response.text()}`;
}

/** What the public list finds with a tag in its address. */
async function listed(tag: string): Promise<Array<string>> {
	const filters = readFilters(new URLSearchParams({ tag, sort: "name" }));
	const { communities } = await findCommunities(db, filters, Math.floor(Date.now() / 86_400_000));
	return communities.map(({ name }) => name);
}

const add = (label: string, group: string): Promise<string> =>
	send("/review/tags", ["action", "add"], ["label", label], ["group", group]);
const save = (label: string): Promise<string> =>
	send("/review/tags/retro", ["action", "save"], ["label", label], ["group", "Era"]);
const merge = (from: string, into: string): Promise<string> =>
	send(`/review/tags/${from}`, ["action", "merge"], ["into", into]);
const split = (label: string, ...more: Array<[string, string]>): Promise<string> =>
	send("/review/tags/simulation", ["action", "split"], ["label", label], ...more);
const rename = (group: string, name: string): Promise<string> =>
	send("/review/tags", ["action", "rename-group"], ["group", group], ["name", name]);
const icon = (group: string, value: string): Promise<string> =>
	send("/review/tags", ["action", "group-icon"], ["group", group], ["icon", value]);
const icons = (): Promise<Array<unknown>> =>
	rows("SELECT group_name, icon FROM group_icons ORDER BY 1");

/** The icon that each group has picked on the page of tags, by group. */
const picked = (body: string): Array<string> =>
	[...body.matchAll(/name="icon" value="([^"]*)" checked/g)].map(([, value = ""]) => value);

/** Adds finds that wait with the tag "racing", the oldest first. */
async function addFinds(first: number, last: number): Promise<void> {
	for (let id = first; id <= last; id++) {
		await run(
			`INSERT INTO candidates (id, url, url_key, name, source_id, found_at)
			VALUES (?1, 'https://' || ?3, ?3, ?2, 1, ?1)`,
			id,
			`Find ${id}`,
			`f${id}.example`,
		);
		await run(
			`INSERT INTO prepared_finds (candidate_id, advice, reason, tags)
			VALUES (?, 'rejected', 'Quiet.', '["racing"]')`,
			id,
		);
	}
}

const filterOut = (id: number): Promise<D1Result> =>
	run(
		`INSERT INTO looks (candidate_id, looked_at, verdict, reason, pages, filtered_at)
		VALUES (?, 1, 'drop', 'too-quiet', 2, 1)`,
		id,
	);

/** The names in the section, in order. */
const names = (body: string): Array<string | undefined> =>
	[
		...(body.split('id="waiting"')[1]?.split("</section>")[0] ?? "").matchAll(/<bdi>(.*?)<\/bdi>/g),
	].map(([, name]) => name);

/** The names in the queue, in order. */
const queue = (body: string): Array<string | undefined> =>
	[...body.matchAll(/<h3 ?> (?:<a [^>]*>)?<bdi>(.*?)<\/bdi>/g)].map(([, name]) => name);

/** Decides about a find that was opened from the second page of finds with the tag "racing". */
const decide = (id: number, decision: string): Promise<string> =>
	send(`/review/finds/${id}?tag=racing&finds=2`, ["decision", decision], ["name", `Find ${id}`]);

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	cookie = `__Host-review=${(await sessionCookie(key, Math.floor(Date.now() / 1000))).split(";")[0]?.split("=")[1]}`;
});

beforeEach(async () => {
	const tables = [
		"looks",
		"lead_mentions",
		"decisions",
		"prepared_finds",
		"candidates",
		"checks",
		"community_tags",
		"old_tags",
		"tag_visits",
		"tags",
		"group_icons",
		"detail_sources",
		"communities",
		"sources",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run("INSERT INTO sources (id, name, can_display) VALUES (1, 'Open', 1), (2, 'Closed', 0)");
	await run(`INSERT INTO communities (id, url, url_key, name, summary, evidence, status) VALUES
		(1, 'https://a.example', 'a.example', 'Anvil', 'Trains and planes.', 'measured', 'listed'),
		(2, 'https://b.example', 'b.example', 'Beacon', NULL, 'measured', 'listed'),
		(3, 'https://c.example', 'c.example', 'Candle', NULL, 'measured', 'hidden')`);
	await run(`INSERT INTO tags (tag, label, group_name) VALUES
		('simulation', 'Simulation', 'Genre'), ('racing', 'Racing', 'Genre'), ('retro', 'Retro', 'Into')`);
	await run(`INSERT INTO community_tags (community_id, tag) VALUES
		(1, 'simulation'), (2, 'simulation'), (2, 'racing'), (3, 'simulation'), (1, 'retro')`);
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id) VALUES
		(1, 'https://d.example', 'd.example', 'Drum', 1)`);
	await run(`INSERT INTO prepared_finds (candidate_id, advice, reason, tags) VALUES
		(1, 'approved', 'Busy.', '["racing","simulation"]')`);
	await run(
		`INSERT INTO find_tags (candidate_id, tag, basis) VALUES (1, 'racing', '{"name":true}')`,
	);
	await run(
		`INSERT INTO find_tags (candidate_id, tag, basis) VALUES (1, 'simulation', '{"name":true}')`,
	);
});

describe("the list of tags", () => {
	it("shows each group with what has the tag", async () => {
		const body = await read("/review/tags");
		expect(body).toMatch(
			/<h2 class="group-heading"> <img [^>]*>Genre <\/h2>.*Racing.*Simulation.*<img [^>]*>Into <\/h2>.*Retro/,
		);
		expect(body).toContain('<a class="cartridge" href="/review/tags/simulation">');
		expect(body.replaceAll(/<[^>]*>/g, "").replaceAll(/\s+/g, " ")).toContain(
			"Simulation 3 listings 1 waiting find",
		);
		expect(body).toContain("<strong>0</strong> waiting finds");
		expect(body).not.toContain("recent visit");
		expect(body.match(/<summary>Rename this group/g)).toHaveLength(2);
	});

	it("shows recent visits while they are counted", async () => {
		await run("INSERT INTO settings VALUES ('highlight_days', 9)");
		await run("INSERT INTO tag_visits VALUES (unixepoch() / 86400, 'racing', 4)");
		const body = await read("/review/tags");
		expect(body).toContain("<strong>4</strong> recent visits</span");
		expect(body).toContain("<strong>0</strong> recent visits</span");
		expect(await read("/review/tags/racing")).toContain("1 waiting find, 4 recent visits.");
		await run("DELETE FROM settings WHERE name = 'highlight_days'");
	});

	it("is there without any tags", async () => {
		await db.batch(["community_tags", "tags"].map((table) => db.prepare(`DELETE FROM ${table}`)));
		expect(await read("/review/tags")).toContain("There are no tags yet.");
	});

	it("takes a new tag, with a word for addresses and the group's usual spelling", async () => {
		expect(await add("  Pokémon &  friends ", "genre")).toBe("/review/tags?done=tag-added#main");
		expect(await rows("SELECT * FROM tags WHERE tag LIKE 'pok%'")).toEqual([
			["pokemon-friends", "Pokémon & friends", "Genre"],
		]);
		expect(await add("RETRO", "Into")).toContain("There is already a tag like that: Retro.");
		expect(await add("Pokemon friends", "Into")).toContain("already a tag like that");
		expect(await add("", "Into")).toContain("needs a name and a group");
		expect(await add("レトロ", "Into")).toContain("needs a letter from A to Z");
		expect(await add("x".repeat(41), "Into")).toContain("40 characters at most");
		expect(await rows("SELECT count(*) FROM tags")).toEqual([4]);
	});

	it("renames a group, or makes one of two", async () => {
		const rename = (name: string): Promise<string> =>
			send("/review/tags", ["action", "rename-group"], ["group", "Into"], ["name", name]);
		expect(await rename("Focus")).toBe("/review/tags?done=group-renamed#main");
		expect(await rows("SELECT DISTINCT group_name FROM tags ORDER BY 1")).toEqual([
			"Focus",
			"Genre",
		]);
		expect(await rename("Again")).toContain("Nothing was changed");
		await send("/review/tags", ["action", "rename-group"], ["group", "Focus"], ["name", "GENRE"]);
		expect(await rows("SELECT DISTINCT group_name FROM tags")).toEqual(["Genre"]);
	});

	it("gives a group an icon, or takes it away", async () => {
		expect(picked(await read("/review/tags"))).toEqual(["", ""]);
		expect(await icon("genre", "clan")).toBe("/review/tags?done=group-icon-saved#main");
		expect(await icons()).toEqual([["Genre", "clan"]]);
		const body = await read("/review/tags");
		expect(picked(body)).toEqual(["clan", ""]);
		expect(body).toMatch(/<img src="[^"]*clans[^"]*"[^>]*>Genre <\/h2>/);
		expect(await icon("Genre", "lan")).toContain("group-icon-saved");
		expect(await icons()).toEqual([["Genre", "lan"]]);
		expect(await icon("Genre", "")).toContain("group-icon-saved");
		expect(await icons()).toEqual([]);
	});

	it("refuses an icon that isn't one, or a group that isn't there", async () => {
		expect(await icon("Genre", "pointer")).toMatch(/^4\d\d /);
		expect(await icon("Nowhere", "retro")).toMatch(/^4\d\d /);
		expect(await icons()).toEqual([]);
	});

	it("keeps the icon of a group that is renamed, unless the other group has one", async () => {
		await icon("Into", "retro");
		await rename("Into", "Era");
		expect(await icons()).toEqual([["Era", "retro"]]);
		await rename("Era", "era");
		expect(await rows("SELECT count(*) FROM group_icons")).toEqual([1]);
		await icon("Genre", "genre");
		await rename("era", "Genre");
		expect(await icons()).toEqual([["Genre", "genre"]]);
	});
});

describe("a tag", () => {
	it("can be renamed, and keeps its word in addresses", async () => {
		expect(await save("Old games")).toBe("/review/tags/retro?done=tag-saved#main");
		expect(await rows("SELECT * FROM tags WHERE tag = 'retro'")).toEqual([
			["retro", "Old games", "Era"],
		]);
		expect(await read("/communities/1")).toMatch(
			/href="\/communities\?tag=retro"\s*><bdi>Old games<\/bdi><\/a/,
		);
		expect(await save("racing")).toContain("Another tag has that name");
	});

	it("can be merged into another, in listings, waiting finds and links", async () => {
		expect(await merge("racing", "simulation")).toBe(
			"/review/tags/simulation?done=tag-merged#main",
		);
		expect(await tagsOf(2)).toEqual(["simulation"]);
		expect(await rows("SELECT tags FROM prepared_finds")).toEqual(['["simulation"]']);
		expect(await rows("SELECT tag FROM find_tags")).toEqual(["simulation"]);
		expect(await listed("racing")).toEqual(["Anvil", "Beacon"]);

		// A link still works after the second merge.
		await merge("simulation", "retro");
		expect(await tagsOf(1)).toEqual(["retro"]);
		expect(await listed("racing")).toEqual(["Anvil", "Beacon"]);
		expect(await rows("SELECT * FROM old_tags ORDER BY tag")).toEqual([
			["racing", "retro"],
			["simulation", "retro"],
		]);

		// The old name can be a tag of its own again.
		await send("/review/tags", ["action", "add"], ["label", "Racing"], ["group", "Genre"]);
		expect(await rows("SELECT tag FROM old_tags")).toEqual(["simulation"]);
	});

	it.each(["", "retro", "nope"])("can't be merged into '%s'", async (into) => {
		expect(await send("/review/tags/retro", ["action", "merge"], ["into", into])).toContain(
			"Choose another tag",
		);
		expect(await tagsOf(1)).toEqual(["retro", "simulation"]);
	});

	it("can be split, with a new tag or one that is there", async () => {
		expect(await read("/review/tags/simulation")).toMatch(/Anvil.*Trains and planes.*Candle/);
		await run("INSERT INTO detail_sources (community_id, detail, source_id) VALUES (1, 'tags', 1)");
		expect(await split("Flight sims", ["listing", "1"], ["listing", "3"], ["move", "yes"])).toBe(
			"/review/tags/flight-sims?done=tag-split#main",
		);
		expect(await rows("SELECT * FROM tags WHERE tag = 'flight-sims'")).toEqual([
			["flight-sims", "Flight sims", "Genre"],
		]);
		expect(await tagsOf(1)).toEqual(["flight-sims", "retro"]);
		expect(await tagsOf(2)).toEqual(["racing", "simulation"]);
		expect(await tagsOf(3)).toEqual(["flight-sims"]);
		// What the reviewer decides is the reviewer's.
		expect(
			await rows(`SELECT name FROM detail_sources JOIN sources ON sources.id = source_id
				WHERE detail = 'tags' ORDER BY community_id`),
		).toEqual(["Reviewer", "Reviewer"]);

		// Tags can overlap, so the first one stays unless it is taken off.
		await split("retro", ["listing", "2"]);
		expect(await tagsOf(2)).toEqual(["racing", "retro", "simulation"]);
	});

	it("only gives another tag to listings that have the first", async () => {
		await send("/review/tags/racing", ["action", "split"], ["label", "Karts"], ["listing", "1"]);
		expect(await tagsOf(1)).toEqual(["retro", "simulation"]);
	});

	it("needs listings and another name to be split", async () => {
		expect(await split("Trains")).toContain("Tick at least one listing.");
		expect(await split("Simulation", ["listing", "1"])).toContain("already have that tag");
		expect(await split("", ["listing", "1"])).toContain("needs a name");
		expect(await rows("SELECT count(*) FROM tags")).toEqual([3]);
	});

	it("can be deleted, with the links that led to it", async () => {
		await send("/review/tags/racing", ["action", "merge"], ["into", "simulation"]);
		expect(await send("/review/tags/simulation", ["action", "delete"])).toBe(
			"/review/tags?done=tag-deleted#main",
		);
		expect(await rows("SELECT DISTINCT tag FROM community_tags")).toEqual(["retro"]);
		expect(await rows("SELECT tags FROM prepared_finds")).toEqual(["[]"]);
		expect(await rows("SELECT tag FROM find_tags")).toEqual([]);
		expect(await rows("SELECT count(*) FROM old_tags")).toEqual([0]);
		expect(await send("/review/tags/simulation", ["action", "delete"])).toContain("409");
	});

	it("also changes where it is withheld, so that it doesn't come back", async () => {
		await run(`INSERT INTO detail_sources (community_id, detail, source_id) VALUES
			(1, 'tags', 2), (1, 'summary', 2)`);
		expect(await tagsOf(1)).toEqual([]);
		await send("/review/tags/simulation", ["action", "merge"], ["into", "racing"]);
		await send("/review/tags/retro", ["action", "delete"]);
		await run("UPDATE sources SET can_display = 1 WHERE id = 2");
		expect(await tagsOf(1)).toEqual(["racing"]);
		expect(await rows("SELECT summary FROM communities WHERE id = 1")).toEqual([
			"Trains and planes.",
		]);
	});
});

describe("the waiting finds of a tag", () => {
	it("are listed in the order of the queue, each with a link to its page", async () => {
		await addFinds(2, 4);
		const body = await read("/review/tags/racing");
		expect(names(body)).toEqual(["Drum", "Find 2", "Find 3", "Find 4"]);
		expect(names(body)).toEqual(queue(await read("/review")));
		expect(body).toContain('<a class="cartridge" href="/review/finds/f2.example?tag=racing">');
		expect(body.replaceAll(/<[^>]*>/g, "").replaceAll(/\s+/g, " ")).toContain(
			"Find 2 https://f2.example Recommended: reject. Quiet.",
		);
		expect(body).toContain("1 listing and 4 waiting finds.");
		expect(names(await read("/review/tags/simulation"))).toEqual(["Drum"]);
	});

	it("are said to be none when there are none", async () => {
		const body = await read("/review/tags/retro");
		expect(body).toContain("<p>No find with this tag is waiting.</p>");
		expect(body).not.toContain("The filter keeps");
	});

	it("leave out those that the filter kept out, and counts them apart", async () => {
		await addFinds(2, 3);
		await filterOut(2);
		const body = await read("/review/tags/racing");
		expect(names(body)).toEqual(["Drum", "Find 3"]);
		expect(body).toContain("1 listing, 2 waiting finds and 1 filtered find.");
		expect(body).toContain("The filter keeps 1 find with this tag out of the queue.");
		expect(await read("/review/tags")).toMatch(/Racing.*?<strong>2<\/strong> waiting finds/);

		await run("UPDATE looks SET restored_at = 2");
		expect(names(await read("/review/tags/racing"))).toEqual(["Drum", "Find 2", "Find 3"]);
	});

	it("go by the tags of the listing for one whose approval was undone", async () => {
		await run("UPDATE candidates SET community_id = 1");
		expect(names(await read("/review/tags/racing"))).toEqual([]);
		// The page of a find shows the name of its listing.
		expect(names(await read("/review/tags/retro"))).toEqual(["Anvil"]);
		expect(await read("/review/tags")).toMatch(/Retro.*?<strong>1<\/strong> waiting find</);
	});

	it("have pages apart from those of the listings", async () => {
		await addFinds(2, 26);
		await run(`WITH RECURSIVE more(id) AS (SELECT 10 UNION ALL SELECT id + 1 FROM more WHERE id < 120)
			INSERT INTO communities (id, name, evidence, status)
			SELECT id, 'More ' || id, 'second-hand', 'hidden' FROM more`);
		await run(`INSERT INTO community_tags (community_id, tag)
			SELECT id, 'racing' FROM communities WHERE id >= 10`);
		const first = await read("/review/tags/racing");
		expect(first).toContain('href="/review/tags/racing?finds=2#waiting"');
		expect(first).toContain('href="/review/tags/racing?page=2#split"');
		const second = await read("/review/tags/racing?finds=2&page=2");
		expect(names(second)).toEqual(["Find 25", "Find 26"]);
		expect(second).toContain('href="/review/tags/racing?page=2&amp;finds=1#waiting"');
		expect(second).toContain('href="/review/tags/racing?finds=2&amp;page=1#split"');
		expect(second).toContain('href="/review/finds/f25.example?tag=racing&amp;finds=2"');
	});

	it("lead back to the page of the tag once decided", async () => {
		await addFinds(2, 26);
		const page = await read("/review/finds/25?tag=racing&finds=2");
		expect(page).toContain('<a href="/review/tags/racing?finds=2">Back to the tag Racing</a>');
		expect(
			page.match(/action="\/review\/finds\/f25\.example\?tag=racing&amp;finds=2/g),
		).toHaveLength(2);

		const back = "/review/tags/racing?finds=2&done=";
		expect(await decide(25, "approved")).toBe(`${back}approved#main`);
		expect(await decide(26, "rejected")).toBe(`${back}rejected#main`);
		// Both were the last on their page, so the first one says what happened.
		const response = await exports.default.fetch(
			new Request(`${site}${back}rejected`, { headers: { Cookie: cookie }, redirect: "manual" }),
		);
		expect(response.headers.get("Location")).toBe("/review/tags/racing?done=rejected#main");
		// A second press changes nothing, and leads back too.
		const late = await decide(26, "rejected");
		expect(late).toContain("409");
		expect(late).toContain('href="/review/tags/racing?finds=2">Back');
	});

	it("lead to the queue when the tag is gone or was never there", async () => {
		await addFinds(2, 3);
		expect(await send("/review/finds/2?tag=gone", ["decision", "rejected"])).toBe(
			"/review?done=rejected#main",
		);
		expect(await send("/review/finds/3?tag=//evil.example", ["decision", "rejected"])).toBe(
			"/review?done=rejected#main",
		);
	});
});
