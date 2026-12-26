import { applyD1Migrations, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { openAddresses } from "../src/open/pages.ts";
import { readVisitorSettings } from "../src/settings.ts";
import { networkOf, passCookie, scrambledAddress } from "../src/visitors/passes.ts";
import { madeUpVisitorSettings, saveSettings } from "./made-up.ts";

const db = env.DB;
const secret = "made-up-secret";
const hour = 3_600_000;

/** Each test starts two days later, so that no count or kept setting carries over. */
let now = Date.parse("2027-03-01T08:00:00Z");
let answer: { success: boolean; "error-codes"?: Array<string> } | Error;
let asked: Array<unknown>;

function request(path: string, init?: RequestInit): Promise<Response> {
	return exports.default.fetch(
		new Request(`https://gangseer.example${path}`, { redirect: "manual", ...init }),
	);
}

function open(path: string, cookie?: string): Promise<Response> {
	return request(path, cookie === undefined ? {} : { headers: { Cookie: `other=1; ${cookie}` } });
}

function sendCheck(path: string, address = "203.0.113.5"): Promise<Response> {
	return request(path, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
			"Content-Length": "35",
			"CF-Connecting-IP": address,
		},
		body: "cf-turnstile-response=a-token-12345",
	});
}

function openWithoutCheck(path: string, address = "203.0.113.5"): Promise<Response> {
	return request(path, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
			"Content-Length": "17",
			"CF-Connecting-IP": address,
		},
		body: "without-check=yes",
	});
}

async function pass(address?: string): Promise<string> {
	const response = await sendCheck("/communities/1", address);
	expect(response.status).toBe(303);
	return response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
}

/** How many community pages the pass opens before the next check. */
async function pagesOpened(cookie: string): Promise<number> {
	for (let count = 0; ; count += 1) {
		const response = await open("/communities/1", cookie);
		const text = await response.text();
		if (response.status !== 200) {
			expect(text).toContain("Quick check");
			return count;
		}
	}
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	const add = db.prepare(
		`INSERT INTO communities (id, url, url_key, name, evidence, status)
		VALUES (?1, 'https://c' || ?1 || '.example', 'c' || ?1 || '.example', 'Teapot League ' || ?1,
			'measured', 'listed')`,
	);
	await db.batch(Array.from({ length: 80 }, (_, index) => add.bind(index + 1)));
});

beforeEach(async () => {
	now += 48 * hour;
	vi.useFakeTimers({ toFake: ["Date"], now });
	answer = { success: true };
	asked = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
		expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
		asked.push(JSON.parse(String(init?.body)));
		if (answer instanceof Error) {
			throw answer;
		}
		return Response.json(answer);
	});
	await saveSettings(madeUpVisitorSettings);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("without the check", () => {
	it("is offered on the check page, with a form that needs no script", async () => {
		const text = await (await open("/communities/1")).text();
		expect(text).toContain("<h2>Can't get past the check?</h2>");
		expect(text).toMatch(
			/<form method="post">\s*<input type="hidden" name="without-check" value="yes" \/>\s*<button class="button" type="submit">Open this page without the check<\/button>/,
		);
	});

	it("opens the page asked for this once, without a pass", async () => {
		const response = await openWithoutCheck("/communities?sort=name");
		expect(response.status).toBe(200);
		expect(response.headers.get("Set-Cookie")).toBeNull();
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(await response.text()).toContain("Teapot League");
		expect(asked).toEqual([]);
		expect((await open("/communities?sort=name")).status).toBe(403);
	});

	it("has a small daily allowance for each address, which a list uses faster", async () => {
		const statuses = [];
		for (let count = 0; count < 6; count += 1) {
			statuses.push((await openWithoutCheck("/communities/1")).status);
		}
		expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
		const usedUp = await openWithoutCheck("/communities/1");
		expect(await usedUp.text()).toContain("as many pages without the check as we allow in a day");
		expect((await openWithoutCheck("/communities", "203.0.113.6")).status).toBe(200);
		expect((await openWithoutCheck("/communities", "203.0.113.6")).status).toBe(429);
		expect((await sendCheck("/communities/1")).status).toBe(303);
		vi.setSystemTime(now + 24 * hour);
		expect((await openWithoutCheck("/communities/1")).status).toBe(200);
	});

	it("is counted under a scrambled name and deleted at the end of the day", async () => {
		await openWithoutCheck("/communities/1");
		const day = Math.floor(now / (24 * hour));
		const name = await scrambledAddress("203.0.113.5", day, secret);
		const count = exports.Allowance.getByName(`free:${name}`);
		expect(await runInDurableObject(count, (_, state) => state.storage.kv.get("used"))).toBe(1);
		expect(await runInDurableObject(count, (_, state) => state.storage.getAlarm())).toBe(
			(day + 1) * 24 * hour,
		);
	});

	it("can be switched off", async () => {
		await saveSettings({ visitor_free_allowance: 0 });
		expect((await openWithoutCheck("/communities/1")).status).toBe(429);
	});

	it("stays closed while the check is off", async () => {
		await db.prepare("DELETE FROM settings").run();
		expect((await openWithoutCheck("/communities/1")).status).toBe(405);
	});
});

describe("visitor check", () => {
	it("is off until it is switched on", async () => {
		await db.prepare("DELETE FROM settings").run();
		expect((await open("/communities")).status).toBe(200);
		expect((await open("/communities/1")).status).toBe(200);
		expect((await sendCheck("/communities")).status).toBe(405);
	});

	it.each([
		"/communities",
		"/communities/1",
		"/communities/999",
		"/communities?sort=name",
		"/communities?q=teapot",
		"/communities?evidence=second-hand",
	])("comes before %s and shows no community data", async (path) => {
		const response = await open(path);
		expect(response.status).toBe(403);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
		// The street in its header loads the sound of the rain from the site.
		expect(response.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");
		const text = await response.text();
		expect(text).toContain('data-sitekey="made-up-site-key"');
		expect(text).not.toContain("Teapot League");
		expect(text).not.toContain(secret);
	});

	it.each([...openAddresses, "/robots.txt"])("leaves %s open to everyone", async (path) => {
		const response = await open(path);
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain("Quick check");
	});

	it("opens the page that was asked for once it is passed", async () => {
		const sent = await sendCheck("/communities?sort=name&page=2");
		expect(sent.status).toBe(303);
		expect(sent.headers.get("Location")).toBe("/communities?sort=name&page=2");
		expect(sent.headers.get("Set-Cookie")).toMatch(/; Secure; HttpOnly; SameSite=Lax$/);
		expect(asked).toEqual([{ secret, response: "a-token-12345", remoteip: "203.0.113.5" }]);
		const cookie = sent.headers.get("Set-Cookie")?.split(";")[0];
		const page = await open("/communities?sort=name&page=2", cookie);
		expect(page.status).toBe(200);
		expect(await page.text()).toContain("Teapot League");
	});

	it("comes back when it is failed", async () => {
		answer = { success: false, "error-codes": ["invalid-input-response"] };
		const response = await sendCheck("/communities");
		expect(response.status).toBe(403);
		expect(response.headers.get("Set-Cookie")).toBeNull();
		expect(await response.text()).toContain("That didn&#39;t work");
	});

	it.each([
		["can't be reached", new Error("offline")],
		["has a wrong key", { success: false, "error-codes": ["invalid-input-secret"] }],
	])("says so when Turnstile %s", async (_, problem) => {
		vi.spyOn(console, "error").mockReturnValue();
		answer = problem;
		const response = await sendCheck("/communities");
		expect(response.status).toBe(503);
		expect(response.headers.get("Set-Cookie")).toBeNull();
		expect(await response.text()).toContain("isn&#39;t available right now");
	});

	it("ignores other data sent to a guarded page", async () => {
		expect((await request("/communities", { method: "POST", body: "{}" })).status).toBe(405);
		expect(asked).toEqual([]);
	});
});

describe("pass", () => {
	it("ends with another check after its allowance, which a list uses faster", async () => {
		const cookie = await pass();
		expect((await open("/communities", cookie)).status).toBe(200);
		expect(await pagesOpened(cookie)).toBe(4);
		expect(await pagesOpened(await pass())).toBe(7);
	});

	it("isn't used up by addresses that only redirect", async () => {
		const cookie = await pass();
		for (let count = 0; count < 5; count += 1) {
			expect((await open("/communities?type=&sort=latest", cookie)).status).toBe(302);
		}
		expect(await pagesOpened(cookie)).toBe(7);
	});

	it("ends after its time", async () => {
		const cookie = await pass();
		vi.setSystemTime(now + 5 * hour - 1000);
		expect((await open("/communities/1", cookie)).status).toBe(200);
		vi.setSystemTime(now + 5 * hour);
		expect((await open("/communities/1", cookie)).status).toBe(403);
	});

	it("can't be changed or made without the secret", async () => {
		const cookie = await pass();
		const bigger = cookie.replace(".7.", ".700.");
		expect(bigger).not.toBe(cookie);
		const madeUp = { id: crypto.randomUUID(), allowance: 700, endsAt: now + hour };
		const forged = (await passCookie(madeUp, "another-secret")).split(";")[0];
		for (const wrong of [bigger, forged, "__Host-pass=", "__Host-pass=a.b.c.d"]) {
			expect((await open("/communities/1", wrong)).status).toBe(403);
		}
	});
});

describe("daily allowance", () => {
	it("makes later passes smaller but never locks an address out", async () => {
		const sizes = [];
		for (let count = 0; count < 5; count += 1) {
			sizes.push(await pagesOpened(await pass()));
		}
		expect(sizes).toEqual([7, 7, 4, 4, 4]);
		expect(await pagesOpened(await pass("203.0.113.6"))).toBe(7);
		vi.setSystemTime(now + 24 * hour);
		expect(await pagesOpened(await pass())).toBe(7);
	});

	it("is counted under a scrambled name and deleted at the end of the day", async () => {
		await pass();
		const day = Math.floor(now / (24 * hour));
		const name = await scrambledAddress("203.0.113.5", day, secret);
		expect(name).toMatch(/^[0-9a-f]{64}$/);
		expect(await scrambledAddress("203.0.113.5", day + 1, secret)).not.toBe(name);

		const count = exports.Allowance.getByName(`address:${name}`);
		const stored = (): Promise<{ alarm: number | null; used: unknown }> =>
			runInDurableObject(count, async (_, state) => ({
				alarm: await state.storage.getAlarm(),
				used: state.storage.kv.get("used"),
			}));
		expect(await stored()).toEqual({ alarm: (day + 1) * 24 * hour, used: 7 });
		await runDurableObjectAlarm(count);
		expect(await stored()).toEqual({ alarm: null, used: undefined });
	});

	it.each([
		["203.0.113.5", "203.0.113.5"],
		["2001:DB8:1:2:3:4:5:6", "2001:db8:1:2"],
		["2001:db8:1:2::9", "2001:db8:1:2"],
		["2001:db8::9", "2001:db8:0:0"],
		["2001:0db8:0000:0000::9", "2001:db8:0:0"],
		["::1", "0:0:0:0"],
	])("counts %s as %s", (address, network) => {
		expect(networkOf(address)).toBe(network);
	});
});

describe("list", () => {
	it("stops at the last page that is shown", async () => {
		const first = await (await open("/communities", await pass())).text();
		expect(first).toContain("Page 1 of 2");
		expect(first).not.toContain("The list stops here");
		const last = await (await open("/communities?page=2", await pass())).text();
		expect(last).toContain("The list stops here. Add a filter to find more.");
		expect(last).not.toContain('rel="next"');
		const beyond = await open("/communities?page=3", await pass());
		expect(beyond.headers.get("Location")).toBe("/communities");
	});
});

describe("visitor settings", () => {
	it("name the one that is wrong, without its value", async () => {
		await saveSettings({ ...madeUpVisitorSettings, visitor_pass_hours: 25 });
		await expect(readVisitorSettings(db)).rejects.toThrow(
			/^The setting visitor_pass_hours must be a whole number from 1 to 24$/,
		);
	});

	it("refuse passes that are too small to open a list", async () => {
		await saveSettings({ ...madeUpVisitorSettings, visitor_list_cost: 5 });
		await expect(readVisitorSettings(db)).rejects.toThrow(
			/^The setting visitor_list_cost must not be larger than visitor_extra_allowance$/,
		);
	});
});
