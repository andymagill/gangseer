import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { secondHandPage } from "../src/communities/second-hand-page.ts";

const db = env.DB;
const site = "https://gangseer.example";

type Row = Record<string, string | number | null>;

/** The status in the name service's answers. */
let nameStatus: number;

function run(sql: string, ...values: Array<unknown>): Promise<D1Result> {
	return db
		.prepare(sql)
		.bind(...values)
		.run();
}

function send(
	path: string,
	fields: Record<string, string>,
	headers: Record<string, string> = { Origin: site },
): Promise<Response> {
	return exports.default.fetch(
		new Request(site + path, { method: "POST", body: new URLSearchParams(fields), headers }),
	);
}

async function rows(table: "candidates" | "reports"): Promise<Array<Row>> {
	const { results } = await db.prepare(`SELECT * FROM ${table}`).all<Row>();
	return results;
}

async function setLimits(suggestions: number, reports: number): Promise<void> {
	await run("DELETE FROM settings");
	await run(
		"INSERT INTO settings VALUES ('submissions_waiting', ?), ('reports_waiting', ?)",
		suggestions,
		reports,
	);
}

function statusOf(id: number): Promise<string | null> {
	return db.prepare("SELECT status FROM communities WHERE id = ?").bind(id).first<string>("status");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = [
		"looks",
		"reports",
		"removals",
		"candidates",
		"community_links",
		"communities",
		"sources",
	];
	await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)));
	const add = "INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES";
	await run(`${add} (1, 'https://harbor.example/', 'harbor.example', 'Harbor', 'measured', 'listed'),
		(2, 'https://attic.example/', 'attic.example', 'Attic', 'measured', 'parked')`);
	await setLimits(5, 5);
	nameStatus = 0;
	vi.spyOn(globalThis, "fetch").mockImplementation(() =>
		Promise.resolve(Response.json({ Status: nameStatus })),
	);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe.each(["/submit", "/report"])("the form at %s", (path) => {
	it("opens for everyone, crawlers included", async () => {
		const response = await exports.default.fetch(new Request(site + path));
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Robots-Tag")).toBeNull();
		expect(await response.text()).toContain(`action="${path}#main"`);
	});

	it.each<Record<string, string>>([{}, { Origin: "https://elsewhere.example" }])(
		"refuses a form that wasn't sent from the site: %o",
		async (headers) => {
			const response = await send(path, { address: "https://tin.example" }, headers);
			expect(response.status).toBe(403);
			expect(await rows("candidates")).toEqual([]);
			expect(await rows("reports")).toEqual([]);
		},
	);

	it.each(["", "hello there", "mailto:me@tin.example", "http://localhost", "http://10.0.0.1/"])(
		"refuses an address that isn't a public website: %s",
		async (address) => {
			const response = await send(path, { address });
			expect(response.status).toBe(422);
			expect(response.headers.get("Cache-Control")).toBe("no-store");
			expect(await response.text()).toContain('aria-invalid="true"');
		},
	);

	it("refuses bots that fill in every field", async () => {
		const response = await send(path, { address: "https://tin.example", comment: "Buy now" });
		expect(response.status).toBe(422);
		expect(await rows("candidates")).toEqual([]);
		expect(await rows("reports")).toEqual([]);
	});

	it("refuses very long messages", async () => {
		expect((await send(path, { address: "a".repeat(20_000) })).status).toBe(413);
	});

	it("escapes what was typed", async () => {
		const response = await send(path, { address: '"><script>alert(1)</script>' });
		expect(await response.text()).not.toContain("<script>alert");
	});
});

describe("a suggestion", () => {
	it("waits for review", async () => {
		const response = await send("/submit", {
			address: " Tin.example/index.php?utm_source=x ",
			name: " Tin   Lantern ",
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Thanks, we got it");
		expect(await rows("candidates")).toMatchObject([
			{
				url: "https://tin.example/index.php?utm_source=x",
				url_key: "tin.example",
				name: "Tin Lantern",
				decision: "pending",
			},
		]);
		expect(await db.prepare("SELECT count(*) AS n FROM communities").first("n")).toBe(2);
	});

	it("names the find after the group, not its forum", async () => {
		await send("/submit", { address: "https://tin.example/", name: "Tin Lantern Forums" });
		expect(await rows("candidates")).toMatchObject([{ name: "Tin Lantern" }]);
	});

	it("never contacts the site itself", async () => {
		await send("/submit", { address: "https://tin.example" });
		const urls = vi.mocked(fetch).mock.calls.map(([input]) => new Request(input).url);
		expect(urls).toEqual(["https://cloudflare-dns.com/dns-query?name=tin.example"]);
	});

	it("is refused when the domain doesn't exist", async () => {
		nameStatus = 3;
		const response = await send("/submit", { address: "https://tin.example" });
		expect(response.status).toBe(422);
		expect(await response.text()).toContain("There is no website at that address");
		expect(await rows("candidates")).toEqual([]);
	});

	it("is accepted when the name service doesn't answer", async () => {
		vi.mocked(fetch).mockRejectedValue(new Error("No answer"));
		expect((await send("/submit", { address: "https://tin.example" })).status).toBe(200);
	});

	it("names the listing that an address is a place of, however it is written", async () => {
		await run(`INSERT INTO community_links (community_id, url, kind) VALUES
			(1, 'https://discord.gg/harbor', 'chat'), (2, 'https://t.me/attic', 'chat')`);
		const response = await send("/submit", {
			address: "http://www.discord.gg/harbor/?utm_source=a",
		});
		expect(response.status).toBe(409);
		expect(await response.text()).toContain('It is already listed. <a href="/communities/1">');
		const parked = await (await send("/submit", { address: "t.me/attic" })).text();
		expect(parked).toContain("We already know this one.");
		await run("UPDATE communities SET status = 'removed' WHERE id = 1");
		const removed = await (await send("/submit", { address: "discord.gg/harbor" })).text();
		expect(removed).not.toContain("/communities/1");
		expect(await rows("candidates")).toEqual([]);
	});

	it("links to the listing when there is one already", async () => {
		const response = await send("/submit", { address: "http://www.harbor.example" });
		expect(response.status).toBe(409);
		expect(await response.text()).toContain('It is already listed. <a href="/communities/1">');
	});

	it("doesn't say more than needed about a listing that isn't shown", async () => {
		const response = await send("/submit", { address: "attic.example" });
		expect(response.status).toBe(409);
		const body = await response.text();
		expect(body).toContain("We already know this one.");
		expect(body).not.toContain("Attic");
	});

	it.each([
		["pending", "already waiting for review"],
		["rejected", "decided not to list it"],
		["adult", "decided not to list it"],
		["parked", "We already know this one"],
	])("is refused when an earlier one is %s", async (decision, reason) => {
		await send("/submit", { address: "https://tin.example" });
		if (decision !== "pending") {
			await run("UPDATE candidates SET decision = ?, decided_at = unixepoch()", decision);
		}
		const response = await send("/submit", { address: "https://tin.example" });
		expect(response.status).toBe(409);
		expect(await response.text()).toContain(reason);
		expect(await rows("candidates")).toHaveLength(1);
	});

	it.each(["pending", "approved"])("is refused after a removal that is %s", async (status) => {
		await run("INSERT INTO removals (url_key, status) VALUES ('tin.example', ?)", status);
		expect((await send("/submit", { address: "https://tin.example" })).status).toBe(409);
		expect(await rows("candidates")).toEqual([]);
	});

	it("is refused while too many wait for review", async () => {
		await setLimits(1, 5);
		expect((await send("/submit", { address: "https://tin.example" })).status).toBe(200);
		expect((await send("/submit", { address: "https://pewter.example" })).status).toBe(503);
	});

	it("is refused when the limit isn't set", async () => {
		await run("DELETE FROM settings");
		const log = vi.spyOn(console, "error").mockReturnValue();
		expect((await send("/submit", { address: "https://tin.example" })).status).toBe(503);
		expect(log).toHaveBeenCalledWith(expect.stringContaining("submissions_waiting"));
	});
});

function about(fields: Record<string, string>): Promise<Response> {
	return send("/report", { address: "harbor.example", problem: "wrong", ...fields });
}

describe("a report", () => {
	it("waits for a person, and changes nothing by itself", async () => {
		const response = await about({
			address: "https://www.harbor.example/",
			note: " The name is  Old Harbor ",
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Until then, the listing stays as it is.");
		expect(await rows("reports")).toMatchObject([
			{ community_id: 1, problem: "wrong", note: "The name is Old Harbor" },
		]);
		expect(await statusOf(1)).toBe("listed");
		const page = await exports.default.fetch(new Request(`${site}/communities/1?after=report`));
		expect(await page.text()).not.toContain("The name is Old Harbor");
	});

	it.each(["/communities/3", `${site}/communities/3`, "gangseer.example/communities/3"])(
		"can be about a group without an address of its own: %s",
		async (address) => {
			await run(`INSERT INTO communities (id, name, evidence, status)
				VALUES (3, 'Whisper Den', 'second-hand', 'listed')`);
			const { status } = await about({ address, problem: "personal" });
			// People copy addresses with "https://". Without it, this is some other site's page.
			expect(status).toBe(address.startsWith("gangseer") ? 422 : 200);
		},
	);

	it("can name the page of the listing", async () => {
		await run("UPDATE communities SET slug = 'old-harbor' WHERE id = 1");
		expect((await about({ address: `${site}/communities/old-harbor` })).status).toBe(200);
		expect((await about({ address: "/communities/new-harbor" })).status).toBe(422);
		expect(await rows("reports")).toMatchObject([{ community_id: 1 }]);
	});

	it.each([
		["attic.example", "a listing that isn't shown"],
		["tin.example", "a site that we don't have"],
		["/communities/2", "the page of a listing that isn't shown"],
		["https://elsewhere.example/communities/1", "a page on another site"],
	])("needs a listing: %s", async (address) => {
		const response = await about({ address, note: "Look" });
		expect(response.status).toBe(422);
		const body = await response.text();
		expect(body).toContain("list a community at this exact address");
		expect(body).toMatch(/value="wrong"\s+selected/);
		expect(body).toContain("Look</textarea>");
		expect(await rows("reports")).toEqual([]);
	});

	it.each(["", "boring"])("needs to say what is wrong: %s", async (problem) => {
		const response = await about({ problem });
		expect(response.status).toBe(422);
		const body = await response.text();
		expect(body).toContain("Please choose what is wrong.");
		expect(body.match(/aria-invalid="true"/g)).toHaveLength(1);
		expect(await rows("reports")).toEqual([]);
	});

	it("waits once for each problem of a listing", async () => {
		await about({ note: "First" });
		expect((await about({ note: "Second" })).status).toBe(200);
		await about({ problem: "gone" });
		expect(await rows("reports")).toMatchObject([
			{ problem: "wrong", note: "First" },
			{ problem: "gone", note: null },
		]);
	});

	it("is refused when too many wait, or without a limit", async () => {
		await setLimits(5, 1);
		await about({});
		expect((await about({ problem: "gone" })).status).toBe(503);
		await run("DELETE FROM settings");
		await run("DELETE FROM reports");
		vi.spyOn(console, "error").mockReturnValue();
		expect((await about({})).status).toBe(503);
	});

	it("has the old address of the form lead to it", async () => {
		const response = await exports.default.fetch(
			new Request(`${site}/remove?address=harbor.example`, { redirect: "manual" }),
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/report?address=harbor.example");
	});
});

describe("the link on a community page", () => {
	it.each(["https://rumor.example/", null])(
		"is on second-hand pages, with or without an address: %s",
		(url) => {
			const group = {
				id: 9,
				slug: null,
				name: "Rumor",
				summary: null,
				type: null,
				language: null,
				region: null,
				url,
				links: [],
				mentions: [],
				credits: [],
				games: [],
				tags: [],
			};
			const address = url ?? "/communities/9";
			expect(secondHandPage(group, 20_000)).toContain(
				`/report?address=${encodeURIComponent(address)}"`,
			);
		},
	);

	it("opens the form with the address filled in, out of search engines", async () => {
		const community = await exports.default.fetch(new Request(`${site}/communities/1`));
		const link = /href="(\/report\?[^"]+)"/.exec(await community.text())?.[1] ?? "";
		const response = await exports.default.fetch(new Request(site + link));
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(await response.text()).toContain('value="https://harbor.example/"');
	});
});
