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

async function rows(table: "candidates" | "removals"): Promise<Array<Row>> {
	const { results } = await db.prepare(`SELECT * FROM ${table}`).all<Row>();
	return results;
}

async function setLimits(waiting: number, perDay: number): Promise<void> {
	await run("DELETE FROM settings");
	await run(
		"INSERT INTO settings VALUES ('submissions_waiting', ?), ('removals_per_day', ?)",
		waiting,
		perDay,
	);
}

function statusOf(id: number): Promise<string | null> {
	return db.prepare("SELECT status FROM communities WHERE id = ?").bind(id).first<string>("status");
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	const tables = ["looks", "removals", "candidates", "communities", "sources"];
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

describe.each(["/submit", "/remove"])("the form at %s", (path) => {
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
			expect(await rows("removals")).toEqual([]);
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
		expect(await rows("removals")).toEqual([]);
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

describe("a removal request", () => {
	it("hides the listing right away and waits for a person", async () => {
		const response = await send("/remove", {
			address: "https://www.harbor.example/",
			note: "See harbor.example/about",
		});
		expect(await response.text()).toContain("The listing is hidden");
		expect(await statusOf(1)).toBe("hidden");
		expect(await rows("removals")).toMatchObject([
			{
				url_key: "harbor.example",
				status: "pending",
				note: "See harbor.example/about",
				hid_listing: 1,
			},
		]);
	});

	it("doesn't change a listing that isn't shown", async () => {
		const response = await send("/remove", { address: "attic.example" });
		expect(await response.text()).toContain("show a community at this exact address");
		expect(await statusOf(2)).toBe("parked");
		expect(await rows("removals")).toMatchObject([{ url_key: "attic.example", hid_listing: 0 }]);
	});

	it("can be made for a community that isn't listed yet", async () => {
		await send("/remove", { address: "tin.example" });
		expect((await send("/submit", { address: "tin.example" })).status).toBe(409);
	});

	it("isn't recorded twice", async () => {
		await send("/remove", { address: "harbor.example", note: "First" });
		const response = await send("/remove", { address: "harbor.example", note: "Second" });
		expect(await response.text()).toContain("We already have this request");
		expect(await rows("removals")).toMatchObject([{ note: "First", hid_listing: 1 }]);
	});

	it("can't hide a listing again after one was rejected", async () => {
		await run(
			"INSERT INTO removals (url_key, status, decided_at) VALUES ('harbor.example', 'rejected', 5)",
		);
		const response = await send("/remove", { address: "harbor.example" });
		expect(await response.text()).toContain("stays up until a person has looked");
		expect(await statusOf(1)).toBe("listed");
		expect(await rows("removals")).toMatchObject([{ status: "pending", decided_at: null }]);
	});

	it("is kept but hides nothing on a day with too many", async () => {
		await setLimits(5, 1);
		await send("/remove", { address: "tin.example" });
		await send("/remove", { address: "harbor.example" });
		expect(await statusOf(1)).toBe("listed");
		expect(await rows("removals")).toHaveLength(2);
		expect((await send("/remove", { address: "pewter.example" })).status).toBe(503);
	});

	it("loses its note once it is decided", async () => {
		await send("/remove", { address: "harbor.example", note: "Me" });
		const decide = "UPDATE removals SET status = 'approved', decided_at = unixepoch()";
		await expect(run(decide)).rejects.toThrow("CHECK");
		await run(`${decide}, note = NULL`);
	});
});

describe("the link on a community page", () => {
	it.each(["https://rumor.example/", null])(
		"is on second-hand pages with an address: %s",
		(url) => {
			const group = {
				id: 9,
				name: "Rumor",
				summary: null,
				type: null,
				language: null,
				region: null,
				url,
				mentions: [],
				credits: [],
				games: [],
				tags: [],
			};
			expect(secondHandPage(group, 20_000).includes("/remove?address=")).toBe(url !== null);
		},
	);

	it("opens the form with the address filled in, out of search engines", async () => {
		const community = await exports.default.fetch(new Request(`${site}/communities/1`));
		const link = /href="(\/remove\?[^"]+)"/.exec(await community.text())?.[1] ?? "";
		const response = await exports.default.fetch(new Request(site + link));
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(await response.text()).toContain('value="https://harbor.example/"');
	});
});
