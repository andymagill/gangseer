import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { communityAddress, readHandle } from "../src/communities/filters.ts";
import { giveSlugs, slugOf } from "../src/communities/slugs.ts";
import { madeUpVisitorSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const site = "https://gangseer.example";

function open(path: string): Promise<Response> {
	return exports.default.fetch(new Request(site + path, { redirect: "manual" }));
}

async function slugs(): Promise<Array<string | null>> {
	const { results } = await db
		.prepare("SELECT slug FROM communities ORDER BY id")
		.all<{ slug: string | null }>();
	return results.map(({ slug }) => slug);
}

async function add(name: string, host: string | null, status = "listed"): Promise<void> {
	await db
		.prepare(
			`INSERT INTO communities (url, url_key, name, evidence, status)
			VALUES ('https://' || ?2 || '/', ?2, ?1, iif(?2 IS NULL, 'second-hand', 'measured'), ?3)`,
		)
		.bind(name, host, status)
		.run();
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	vi.restoreAllMocks();
	await db.batch(
		["detail_sources", "sources", "communities", "settings"].map((table) =>
			db.prepare(`DELETE FROM ${table}`),
		),
	);
});

describe("the name in an address", () => {
	it.each([
		["Tin Lantern", "tin-lantern"],
		["  Tin.Lantern: Talk & Trade! ", "tin-lantern-talk-trade"],
		["The Tinker's Café", "the-tinkers-cafe"],
		["Ünïcode Größe", "unicode-große"],
		["Клуб «Дискета»", "клуб-дискета"],
		["ゲームの広場", "ゲームの広場"],
		["게임 마당", "게임-마당"],
		["★ ★", ""],
		[`${"lantern ".repeat(7)}lanterns`, `${"lantern-".repeat(7)}`.slice(0, -1)],
		["x".repeat(80), "x".repeat(60)],
	])("is made of its words: %s", (name, slug) => {
		expect(slugOf(name)).toBe(slug);
		if (slug !== "") {
			// Whatever it holds, the address leads back to it.
			expect(readHandle(communityAddress(slug).slice("/communities/".length))).toBe(slug);
		}
	});

	it.each(["", "0", "01", "a.php", "a b", "%E0%A4%A", "%2Fa", "x".repeat(151)])(
		"is nothing else: %s",
		(text) => {
			expect(readHandle(text)).toBeUndefined();
		},
	);
});

describe("giving names", () => {
	it("gives each listing one of its own, and never takes it back", async () => {
		await add("Tin Lantern", "tin.example");
		await add("Tin lantern!", "lantern.example");
		await add("1942", "www.planes.example");
		await add("Boards", "boards.example");
		await add("★", null);
		await add("★★", null);
		await giveSlugs(db);
		const given = [
			"tin-lantern",
			"tin-lantern-lantern-example",
			"1942-planes-example",
			"boards-boards-example",
			"community",
			"community-2",
		];
		expect(await slugs()).toEqual(given);
		await db.prepare("UPDATE communities SET name = 'Renamed'").run();
		await giveSlugs(db);
		expect(await slugs()).toEqual(given);
	});

	it("doesn't let a new listing wait for a long backlog", async () => {
		await db
			.prepare(
				`WITH RECURSIVE old(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM old WHERE n < 150)
				INSERT INTO communities (name, evidence, status)
				SELECT 'Old ' || n, 'second-hand', 'listed' FROM old`,
			)
			.run();
		await add("Tin Lantern", "tin.example");
		await giveSlugs(db);
		expect((await slugs()).at(-1)).toBe("tin-lantern");
		expect((await slugs())[0]).toBeNull();
		await giveSlugs(db);
		expect(await slugs()).not.toContain(null);
	});

	it("leaves out what the site doesn't show, so that no address tells a withheld name", async () => {
		await add("Attic", "attic.example", "hidden");
		await add("Borrowed name", "borrowed.example");
		await db.prepare("INSERT INTO sources (id, name, can_display) VALUES (1, 'Closed', 0)").run();
		await db
			.prepare(
				`INSERT INTO detail_sources (community_id, detail, source_id)
				SELECT id, 'name', 1 FROM communities WHERE name = 'Borrowed name'`,
			)
			.run();
		await giveSlugs(db);
		expect(await slugs()).toEqual([null, null]);
	});

	it("doesn't stop anything else when it fails", async () => {
		const log = vi.spyOn(console, "error").mockReturnValue();
		vi.spyOn(db, "prepare").mockImplementation(() => {
			throw new Error("No database");
		});
		await giveSlugs(db);
		expect(log).toHaveBeenCalledOnce();
	});
});

describe("the page of a community", () => {
	beforeEach(async () => {
		await add("Клуб Tin", "tin.example");
		await giveSlugs(db);
	});

	it("is at its name, however that is written", async () => {
		const address = communityAddress("клуб-tin");
		const page = await open(address);
		expect(page.status).toBe(200);
		expect(await page.text()).toContain("<bdi>Клуб Tin</bdi>");
		expect(await (await open("/communities")).text()).toContain(`href="${address}"`);
		const capitals = await open("/communities/Клуб-TIN?utm_source=a");
		expect(capitals.headers.get("Location")).toBe(address);
		expect((await open("/communities/somebody-else")).status).toBe(404);
	});

	it("can still be found by its number, but only behind the visitor check", async () => {
		const row = await db.prepare("SELECT id FROM communities").first<{ id: number }>();
		const old = `/communities/${row?.id}`;
		const response = await open(old);
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(communityAddress("клуб-tin"));

		await saveSettings(madeUpVisitorSettings);
		vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
		const answers = await Promise.all(
			[old, communityAddress("клуб-tin"), "/communities/somebody-else"].map(async (path) => {
				const answer = await open(path);
				return [answer.status, answer.headers.get("Location"), await answer.text()];
			}),
		);
		expect(answers[0]?.slice(0, 2)).toEqual([403, null]);
		// The same for a name that we don't have, so that trying names tells nothing.
		expect(answers[1]).toEqual(answers[0]);
		expect(answers[2]).toEqual(answers[0]);
	});
});
