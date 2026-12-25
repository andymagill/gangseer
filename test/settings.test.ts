import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { readCrawlerSettings, readSettings } from "../src/settings.ts";
import { madeUpSettings, saveSettings } from "./made-up.ts";

const db = env.DB;

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await saveSettings(madeUpSettings);
});

describe("settings", () => {
	it("are read from the database", async () => {
		expect(await readSettings(db)).toEqual(madeUpSettings);
	});

	it("name the one that is missing, without showing any values", async () => {
		await db.prepare("DELETE FROM settings WHERE name = 'crawler_checks_per_day'").run();
		await expect(readSettings(db)).rejects.toThrow(
			/^The setting crawler_checks_per_day is missing$/,
		);
	});

	it.each([
		["crawler_site_gap_seconds", 9],
		["crawler_sites_at_once", 7],
		["crawler_checks_per_day", 1.5],
		["crawler_timeout_seconds", -31],
	])("refuse a value of %s that makes no sense", async (name, value) => {
		await db.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
		const error = await readSettings(db).catch(String);
		expect(error).toContain(name);
		expect(error).not.toContain(String(value));
	});

	it("leave the crawler off until it is switched on", async () => {
		await db.prepare("DELETE FROM settings").run();
		expect(await readCrawlerSettings(db)).toBeUndefined();
		await saveSettings({ ...madeUpSettings, crawler_enabled: 0 });
		expect(await readCrawlerSettings(db)).toBeUndefined();
		await saveSettings(madeUpSettings);
		expect(await readCrawlerSettings(db)).toEqual(madeUpSettings);
	});
});
