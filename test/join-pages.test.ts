import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import worker from "../src/index.ts";

const db = env.DB;
const site = "https://gangseer.example";
const key = "made-up-review-key-for-the-tests-only"; // As in vitest.config.ts.

/** A cookie from a real sign-in. */
let cookie = "";

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function get(path: string, sent = cookie): Promise<Response> {
	return exports.default.fetch(
		new Request(site + path, { headers: { Cookie: sent }, redirect: "manual" }),
	);
}

/** The text of a page, with every run of white space as one space. */
async function read(path: string): Promise<string> {
	const response = await get(path);
	expect(response.status, path).toBe(200);
	return (await response.text()).replaceAll(/\s+/g, " ");
}

function post(
	path: string,
	fields: Record<string, string> | string,
	headers: Record<string, string> = {},
): Promise<Response> {
	return exports.default.fetch(
		new Request(site + path, {
			method: "POST",
			body: new URLSearchParams(fields),
			headers: { Origin: site, Cookie: cookie, ...headers },
			redirect: "manual",
		}),
	);
}

async function count(table: string): Promise<number | null> {
	return db.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");
}

async function statusOf(listing: number): Promise<string | null> {
	return db
		.prepare("SELECT status FROM communities WHERE id = ?")
		.bind(listing)
		.first<string>("status");
}

/** What each button that chooses a listing is called, and what it sends. */
function choices(page: string): Array<{ into: string; called: string }> {
	return [
		...page.matchAll(/<button class="button" name="into" value="(\d+)" ?>(.*?)<\/button>/g),
	].map(([, into = "", inside = ""]) => ({
		into,
		called: inside
			.replaceAll(/<[^>]*>/g, "")
			.replaceAll(/\s+/g, " ")
			.trim(),
	}));
}

/** The number that the first Undo button for a join sends. */
async function firstJoin(): Promise<string> {
	const page = await read("/review/decisions");
	return /name="join" value="(\d+)"/.exec(page)?.[1] ?? "none";
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const signedIn = await post("/review/sign-in", { key });
	cookie = signedIn.headers.get("Set-Cookie")?.split(";")[0] ?? "";
});

beforeEach(async () => {
	const tables = [
		"joins",
		"looks",
		"prepared_finds",
		"lead_mentions",
		"detail_sources",
		"decisions",
		"reports",
		"removals",
		"candidates",
		"checks",
		"mentions",
		"community_tags",
		"community_links",
		"communities",
		"sources",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	await run("INSERT INTO sources (id, name, can_display) VALUES (1, 'Suggestion form', 1)");
	await run(`INSERT INTO communities (id, url, url_key, name, language, evidence, status) VALUES
		(1, 'https://harbor.example/', 'harbor.example', 'Pixel Harbor', 'de', 'measured', 'listed'),
		(2, 'https://old-harbor.example/', 'old-harbor.example', 'Harbor Archive', NULL, 'measured',
			'listed'),
		(3, 'https://moss.example/', 'moss.example', 'Moss Hall', NULL, 'measured', 'parked')`);
	await run(`INSERT INTO candidates (id, url, url_key, name, source_id, found_at) VALUES
		(1, 'https://chat.example/harbor', 'chat.example/harbor', 'Harbor chat', 1, 1700000000),
		(2, NULL, NULL, 'Whisper Den', 1, 1700000001)`);
});

describe("joining a find", () => {
	it("goes from the queue to the listing's page, and back again", async () => {
		const queue = await read("/review");
		const link = /href="([^"]*)" ?>Part of a listing<span class="sr-only"> Harbor chat</.exec(
			queue,
		);
		expect(link?.[1]).toBe("/review/join?find=1");

		const page = await read("/review/join?find=1");
		expect(page).toContain("<bdi>Harbor chat</bdi>");
		expect(page).toContain('href="https://chat.example/harbor"');
		expect(page).toMatch(/<form class="form" action="\/review\/join#search" role="search"/);
		expect(page).toMatch(/<input type="hidden" name="find" value="1" \/>/);

		const found = await read("/review/join?find=1&q=pixel");
		expect(choices(found)).toContainEqual({
			into: "1",
			called: "Join to this listing Pixel Harbor",
		});
		expect(found).toContain('<h3 lang="de" > <bdi>Pixel Harbor</bdi>');
		expect(found).toContain('href="/communities/1"');
		expect(await read("/communities/1")).not.toContain("chat.example/harbor");

		const joined = await post("/review/join", { find: "1", into: "1" });
		expect(joined.status).toBe(303);
		expect(joined.headers.get("Location")).toBe("/review?done=joined#main");
		const after = await read("/review?done=joined");
		expect(after).toContain("Joined. Its address is now part of that listing.");
		expect(after).not.toContain("Harbor chat");
		expect(await read("/communities/1")).toContain("https://chat.example/harbor");
		const explained = await read("/review/finds/1");
		expect(explained).toContain("because you joined the two");
		expect(explained).not.toContain("Part of a listing");

		const decisions = await read("/review/decisions");
		expect(decisions).toContain("Joined by hand");
		expect(decisions).toMatch(/Undo<span class="sr-only"> Harbor chat</);
		expect(decisions).toContain('<bdi lang="de">Pixel Harbor</bdi>');
		const undone = await post("/review/undo", { join: await firstJoin() });
		expect(undone.headers.get("Location")).toBe("/review/decisions?done=undone#main");
		expect(await read("/review")).toContain("Harbor chat");
		expect(await read("/communities/1")).not.toContain("chat.example/harbor");
		const later = await read("/review/decisions");
		expect(later).toContain("Undone on");
		expect(later).not.toContain('name="join"');
	});

	it("is offered on the page of a find too, only with an address", async () => {
		expect(await read("/review/finds/1")).toContain('href="/review/join?find=1"');
		expect(await read("/review/finds/2")).not.toContain("Part of a listing");
		expect(await read("/review")).not.toContain("/review/join?find=2");
		const page = await read("/review/join?find=2");
		expect(page).toContain("This find has no address");
		expect(page).not.toContain('role="search"');
		expect(choices(page)).toEqual([]);
	});

	it("isn't offered for a find that was decided", async () => {
		await post("/review/finds/1", { decision: "rejected" });
		const page = await read("/review/join?find=1");
		expect(page).toContain("Someone decided this already");
		expect(choices(page)).toEqual([]);
		expect((await post("/review/join", { find: "1", into: "1" })).status).toBe(409);
		expect(await count("joins")).toBe(0);
	});

	it("can go to a parked listing, which says so and has no public page", async () => {
		const page = await read("/review/join?find=1&q=moss.example");
		expect(choices(page).map(({ into }) => into)).toContain("3");
		expect(page).toContain("Parked as single-game");
		expect(page).not.toContain('href="/communities/3"');
	});

	it("tells listings with the same name apart", async () => {
		await run("UPDATE communities SET name = 'Pixel Harbor' WHERE id = 2");
		const page = await read("/review/listings?q=pixel+harbor");
		for (const address of ["https://harbor.example/", "https://old-harbor.example/"]) {
			expect(page).toContain(
				`Merge into another listing<span class="sr-only"> Pixel Harbor, ${address}</span>`,
			);
		}
	});

	it("happens once, however often the button is pressed", async () => {
		const fields = { find: "1", into: "1" };
		expect((await post("/review/join", fields)).status).toBe(303);
		const again = await post("/review/join", fields);
		expect(again.status).toBe(409);
		expect(await again.text()).toContain('href="/review/join?find=1"');
		expect(await count("joins")).toBe(1);
	});
});

describe("merging a listing", () => {
	it("goes from the list of listings to one page for both, and back again", async () => {
		const empty = await read("/review/listings");
		expect(empty).toMatch(/<a href="\/review\/listings" aria-current="page" ?>Listings/);
		expect(empty).not.toContain("Merge into another listing");
		const list = await read("/review/listings?q=archive");
		expect(list).toContain('href="/review/join?listing=2"');

		const page = await read("/review/join?listing=2&q=harbor");
		expect(page).toContain("The other listing keeps its own details");
		const offered = choices(page);
		expect(offered).toContainEqual({
			into: "1",
			called: "Merge into this listing Pixel Harbor",
		});
		expect(offered.map(({ into }) => into)).not.toContain("2");

		const merged = await post("/review/join", { listing: "2", into: "1" });
		expect(merged.status).toBe(303);
		expect(merged.headers.get("Location")).toBe("/review/listings?done=merged#main");
		expect(await read("/review/listings?done=merged")).toContain("Merged.");
		expect(await read("/communities/1")).toContain("https://old-harbor.example/");
		expect(await statusOf(2)).toBe("hidden");
		expect(await read("/review/listings?q=archive")).toContain("No listing has");
		expect(await read("/review/join?listing=2")).toContain("part of another one already");

		expect((await post("/review/undo", { join: await firstJoin() })).status).toBe(303);
		expect(await statusOf(2)).toBe("listed");
		expect(await read("/communities/1")).not.toContain("old-harbor.example");
	});

	it("waits until the reports are handled", async () => {
		await run("INSERT INTO reports (community_id, problem) VALUES (2, 'gone')");
		const page = await read("/review/join?listing=2&q=harbor");
		expect(page).toContain("Someone reported this listing");
		expect(page).toContain('<a href="/review/reports">Reports</a>');
		expect(choices(page)).toEqual([]);
		const refused = await post("/review/join", { listing: "2", into: "1" });
		expect(refused.status).toBe(409);
		expect(await refused.text()).toContain('href="/review/join?listing=2"');
		expect(await statusOf(2)).toBe("listed");
	});

	it("says why a join can't be undone while the other listing is merged itself", async () => {
		await post("/review/join", { find: "1", into: "2" });
		await post("/review/join", { listing: "2", into: "1" });
		const page = await read("/review/decisions");
		expect(page).toContain("The other listing was merged or taken down later. Undo that first.");
		expect(page.match(/name="join"/g)).toHaveLength(1);
		const first = await db.prepare("SELECT min(id) AS id FROM joins").first<number>("id");
		expect((await post("/review/undo", { join: String(first) })).status).toBe(409);
	});
});

describe("the joins under Decisions", () => {
	it("can't be undone while the other listing is taken down", async () => {
		await post("/review/join", { find: "1", into: "1" });
		const join = await firstJoin();
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		const page = await read("/review/decisions");
		expect(page).toContain("merged or taken down later");
		expect(page).not.toContain('name="join"');
		expect((await post("/review/undo", { join })).status).toBe(409);
	});

	it("are hidden while there are none", async () => {
		expect(await read("/review/decisions")).not.toContain("Joined by hand");
	});

	it("have pages of their own", async () => {
		await db.batch(
			Array.from({ length: 30 }, (_, index) =>
				db
					.prepare(
						`INSERT INTO joins (into_id, candidate_id, added, joined_at, undone_at)
						VALUES (1, 1, '[]', ?1, ?1)`,
					)
					.bind(1_700_000_000 + index * 86_400),
			),
		);
		const first = await read("/review/decisions");
		expect(first.match(/Undone on/g)).toHaveLength(24);
		expect(first).toContain('href="/review/decisions?joins=2#joined"');
		const second = await read("/review/decisions?joins=2");
		expect(second.match(/Undone on/g)).toHaveLength(6);
		expect(second).toContain('href="/review/decisions?joins=1#joined"');
		const beyond = await get("/review/decisions?joins=9");
		expect(beyond.headers.get("Location")).toBe("/review/decisions");
	});

	it("leave the undoing of decisions as it was", async () => {
		await post("/review/finds/1", { decision: "rejected" });
		const id = await db.prepare("SELECT max(id) AS id FROM decisions").first<number>("id");
		expect((await post("/review/undo", { decision: String(id) })).status).toBe(303);
		expect(await read("/review")).toContain("Harbor chat");
	});
});

describe("a request that makes no sense", () => {
	it.each([
		"",
		"into=1",
		"find=1",
		"listing=2",
		"find=x&into=1",
		"find=1&into=1+OR+1%3D1",
		"find=1&listing=2&into=3",
		"listing=1&into=1",
	])("changes nothing: %s", async (fields) => {
		expect((await post("/review/join", fields)).status).toBe(400);
		expect(await count("joins")).toBe(0);
	});

	it.each([
		"find=999&into=1",
		"find=1&into=999",
		"find=2&into=1",
		"listing=999&into=1",
		"listing=1&into=999",
	])("is refused when one of the two isn't there: %s", async (fields) => {
		expect((await post("/review/join", fields)).status).toBe(409);
		expect(await count("joins")).toBe(0);
		expect(await statusOf(1)).toBe("listed");
	});

	it("finds no page and nothing to undo", async () => {
		for (const query of ["", "?find=x", "?listing=0", "?find=999", "?listing=999"]) {
			expect((await get(`/review/join${query}`)).status, query).toBe(404);
		}
		expect((await post("/review/undo", { join: "999" })).status).toBe(409);
		expect((await post("/review/undo", { join: "x" })).status).toBe(400);
		// The page takes only the form for a name to check, and a search goes by its address.
		expect((await post("/review/listings", { q: "harbor" })).status).toBe(400);
	});
});

describe("what was typed", () => {
	it("is never markup, nor are the names", async () => {
		const name = `<img src=x onerror="a()">`;
		await run("UPDATE communities SET name = ? WHERE id = 1", name);
		await run("UPDATE candidates SET name = ? WHERE id = 1", name);
		const q = encodeURIComponent(name);
		for (const path of [
			`/review/join?find=1&q=${q}`,
			`/review/join?listing=1&q=${q}`,
			`/review/listings?q=${q}`,
			`/review/listings?q=${encodeURIComponent('"><script>a()</script>')}`,
		]) {
			const page = await read(path);
			expect(page).not.toContain("<img src=x");
			expect(page).not.toContain("<script>a()");
			expect(page).toMatch(/&lt;(img|script)/);
		}
		await post("/review/join", { find: "1", into: "1" });
		const decisions = await read("/review/decisions");
		expect(decisions).toContain("&lt;img src=x");
		expect(decisions).not.toContain("<img src=x");
	});

	it("can be long, odd or empty", async () => {
		for (const words of ["a".repeat(5000), "%", "_", "'", "\\", '"', "\u0000", "広場", "  "]) {
			await read(`/review/listings?q=${encodeURIComponent(words)}`);
		}
		expect(await read("/review/listings?q=%25")).toContain("No listing has");
		expect(await read("/review/listings?q=++")).not.toContain("No listing has");
	});
});

describe("a visitor who is signed out", () => {
	const paths = ["/review/join?find=1", "/review/join?listing=1", "/review/listings?q=harbor"];

	it("sees only the sign-in form, without a look in the database", async () => {
		const signIn = await (await get("/review", "")).text();
		const guarded = {
			...env,
			DB: new Proxy(db, {
				get: () => {
					throw new Error("The database was used");
				},
			}),
		};
		for (const path of [...paths, "/review/join?find=999"]) {
			const response = await get(path, "");
			expect(response.status).toBe(403);
			expect(await response.text()).toBe(signIn);
			const unread = await worker.fetch(
				new Request(site + path),
				guarded,
				createExecutionContext(),
			);
			expect(unread.status).toBe(403);
		}
	});

	it("can't join or undo anything, and neither can another site", async () => {
		const fields = { find: "1", into: "1" };
		expect((await post("/review/join", fields, { Cookie: "" })).status).toBe(403);
		const elsewhere = { Origin: "https://elsewhere.example" };
		expect((await post("/review/join", fields, elsewhere)).status).toBe(403);
		expect(await count("joins")).toBe(0);
		await post("/review/join", fields);
		const join = await firstJoin();
		expect((await post("/review/undo", { join }, { Cookie: "" })).status).toBe(403);
		expect((await post("/review/undo", { join }, elsewhere)).status).toBe(403);
		expect(await count("joins WHERE undone_at IS NULL")).toBe(1);
	});

	it("never gets a copy that a cache kept", async () => {
		for (const path of paths) {
			const { headers } = await get(path);
			expect(headers.get("Cache-Control")).toBe("no-store");
			expect(headers.get("X-Robots-Tag")).toBe("noindex");
		}
	});
});
