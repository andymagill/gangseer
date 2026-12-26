import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it } from "vite-plus/test";
import { isAllowed, parseRobots } from "../src/crawler/robots.ts";
import worker from "../src/index.ts";
import { kinds } from "../src/kinds.ts";
import { openAddresses } from "../src/open/pages.ts";
import { isTag, tagGroups } from "../src/tags.ts";

const db = env.DB;
const site = "https://gangseer.example";

function request(path: string, init?: RequestInit): Promise<Response> {
	return exports.default.fetch(new Request(site + path, { redirect: "manual", ...init }));
}

async function read(path: string): Promise<string> {
	const response = await request(path);
	expect(response.status, path).toBe(200);
	return await response.text();
}

/** What the pattern finds first in each open page. */
async function findInEach(pattern: RegExp): Promise<Array<string | undefined>> {
	const texts = await Promise.all(openAddresses.map((path) => read(path)));
	return texts.map((text) => pattern.exec(text)?.[1]);
}

async function siteMapAddresses(origin = site): Promise<Array<string>> {
	const response = await exports.default.fetch(new Request(`${origin}/sitemap.xml`));
	return [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, address = ""]) =>
		address.trim(),
	);
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
	await db
		.prepare(
			`INSERT INTO communities (id, url, url_key, name, type, language, evidence, status, members)
			VALUES (1, 'https://harbor.example/', 'harbor.example', 'Quartz Harbor', 'retro', 'en',
				'measured', 'listed', 48213)`,
		)
		.run();
});

describe("open pages", () => {
	it("cover every type of community", () => {
		expect(openAddresses).toEqual(
			expect.arrayContaining(kinds.map(({ type }) => `/types/${type}`)),
		);
	});

	it.each([...openAddresses, "/robots.txt", "/sitemap.xml"])(
		"never read the database: %s",
		async (path) => {
			const closed = new Proxy(env.DB, {
				get: () => {
					throw new Error("An open page used the database");
				},
			});
			const response = await worker.fetch(
				new Request(site + path),
				{ ...env, DB: closed },
				createExecutionContext(),
			);
			expect(response.status).toBe(200);
			const text = await response.text();
			expect(text).not.toMatch(/Quartz Harbor|harbor\.example|48,?213/);
			expect(text).not.toMatch(/\/communities\/\d/);
		},
	);

	it.each(openAddresses)("are the same for people and crawlers: %s", async (path) => {
		const [person, crawler] = await Promise.all(
			["Mozilla/5.0 (Windows NT 10.0)", "Mozilla/5.0 (compatible; Googlebot/2.1)"].map(
				(userAgent) => request(path, { headers: { "User-Agent": userAgent } }),
			),
		);
		expect(crawler?.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
		expect(crawler?.headers.get("Cache-Control")).toContain("s-maxage=");
		expect(crawler?.headers.get("X-Robots-Tag")).toBeNull();
		expect(await crawler?.text()).toBe(await person?.text());
	});

	it("have their own title, description and heading", async () => {
		for (const pattern of [
			/<title>([^<]+)<\/title>/,
			/<meta name="description" content="([^"]+)"/,
			/<h1[^>]*>([^<]+)<\/h1>/,
		]) {
			const found = await findInEach(pattern);
			expect(found).not.toContain(undefined);
			expect(new Set(found).size, String(pattern)).toBe(openAddresses.length);
		}
	});

	it.each(openAddresses)("have one main heading and unique IDs: %s", async (path) => {
		const text = await read(path);
		expect(text.match(/<h1[\s>]/g)).toHaveLength(1);
		const ids = [...text.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("name one address, whatever was added to it", async () => {
		for (const address of ["/types/retro?utm_source=a", "/submit?utm_source=a"]) {
			const response = await request(address);
			expect(response.headers.get("Link")).toBe(
				`<${site}${address.split("?")[0]}>; rel="canonical"`,
			);
		}
		const filledIn = await request("/remove?address=harbor.example");
		expect(filledIn.headers.get("Link")).toBeNull();
		expect(filledIn.headers.get("X-Robots-Tag")).toBe("noindex");
	});

	it("only link to addresses that work", async () => {
		const links = new Set<string>();
		for (const path of openAddresses) {
			for (const [, link = ""] of (await read(path)).matchAll(/<a\s[^>]*?href="([^"]+)"/g)) {
				const address = link.replaceAll("&amp;", "&");
				links.add(address.startsWith("#") ? path + address : address);
			}
		}
		const internal = [...links].filter((link) => link.startsWith("/"));
		// Filters are only linked to at the one address that isn't redirected.
		expect(internal).toEqual(
			expect.arrayContaining(["/communities?type=retro", "/communities?language=ja", "/about"]),
		);
		for (const link of internal) {
			const [address = "", id] = link.split("#");
			const text = await read(address);
			if (id !== undefined) {
				expect(text, link).toContain(`id="${id}"`);
			}
		}
		for (const link of links) {
			expect(link).toMatch(/^\/|^https:\/\/github\.com\/andymagill\/gangseer/);
		}
	});

	it("are linked from the foot of every page", async () => {
		for (const path of [...openAddresses, "/communities", "/communities/1", "/missing"]) {
			const footer = /<footer>.*<\/footer>/s.exec(await (await request(path)).text())?.[0];
			for (const link of ["/about", "/method", "/crawler", "/submit", "/remove"]) {
				expect(footer, path).toContain(`href="${link}"`);
			}
		}
	});

	it("can be found by following links from the home page", async () => {
		const found = new Set(["/"]);
		for (const path of found) {
			for (const [, link = ""] of (await read(path)).matchAll(/<a\s[^>]*?href="([^"#]+)"/g)) {
				if (openAddresses.includes(link)) {
					found.add(link);
				}
			}
		}
		expect([...found].toSorted()).toEqual(openAddresses.toSorted());
	});

	it.each(["/about/", "/types/", "/types/nope", "/types/second-hand", "/genres/strategy"])(
		"don't exist at %s",
		async (path) => {
			expect((await request(path)).status).toBe(404);
		},
	);
});

describe("robots.txt", () => {
	it("has one rule for every crawler", async () => {
		const response = await request("/robots.txt");
		expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
		const text = await response.text();
		expect(text.match(/^User-agent: .*$/gm)).toEqual(["User-agent: *"]);
		expect(text).toContain(`\nSitemap: ${site}/sitemap.xml\n`);
	});

	it("closes the community pages and the review page, and nothing else", async () => {
		const robots = parseRobots(await read("/robots.txt"));
		const allowed = (path: string): boolean => isAllowed(robots, new URL(path, site));
		for (const path of ["/communities", "/communities?type=retro", "/communities/1", "/review"]) {
			expect(allowed(path), path).toBe(false);
		}
		// Search engines need the styles and pictures to see a page as people do.
		const home = await read("/");
		const files = [...home.matchAll(/(?:src|href)="(\/[^"]+\.(?:css|js|ts|png)[^"]*)"/g)];
		expect(files.length).toBeGreaterThan(0);
		for (const [, path = ""] of files) {
			expect(allowed(path), path).toBe(true);
		}
	});

	it("answers HEAD without a body and refuses other methods", async () => {
		for (const path of ["/robots.txt", "/sitemap.xml"]) {
			const head = await request(path, { method: "HEAD" });
			expect(head.status).toBe(200);
			expect(await head.text()).toBe("");
			expect((await request(path, { method: "POST" })).status).toBe(405);
		}
	});
});

describe("site map", () => {
	it("lists every open page and nothing else", async () => {
		const response = await request("/sitemap.xml");
		expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
		expect(await response.text()).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<urlset /);
		expect(await siteMapAddresses()).toEqual(openAddresses.map((path) => site + path));
	});

	it("agrees with robots.txt, and every address opens", async () => {
		const robots = parseRobots(await read("/robots.txt"));
		for (const address of await siteMapAddresses()) {
			const url = new URL(address);
			expect(url.pathname).not.toMatch(/^\/(communities|review)/);
			expect(isAllowed(robots, url), address).toBe(true);
			const response = await request(url.pathname);
			expect(response.status, address).toBe(200);
			expect(response.headers.get("Link")).toBe(`<${address}>; rel="canonical"`);
		}
	});

	it("uses the address that was asked for", async () => {
		const [first] = await siteMapAddresses("https://elsewhere.example");
		expect(first).toBe("https://elsewhere.example/");
	});
});

describe("the crawler's page", () => {
	it("gives rules that keep the crawler out", async () => {
		const example = /<pre><code>([^<]+)<\/code><\/pre>/.exec(await read("/crawler"))?.[1] ?? "";
		expect(isAllowed(parseRobots(example), new URL("https://harbor.example/"))).toBe(false);
	});
});

describe("the tags", () => {
	it("are all different, and can be stored", () => {
		const tags = tagGroups.flatMap((group) => group.tags.map(({ tag }) => tag));
		expect(new Set(tags).size).toBe(tags.length);
		for (const tag of tags) {
			expect(tag).toMatch(/^[a-z]+(-[a-z]+)*$/);
			expect(tag.length).toBeLessThanOrEqual(40);
		}
	});

	it("include every one that the introduction to genres links to", async () => {
		const links = [...(await read("/genres")).matchAll(/\/communities\?tag=([^"&]+)/g)];
		expect(links.length).toBeGreaterThan(0);
		expect(links.flatMap(([, tag = ""]) => (isTag(tag) ? [] : [tag]))).toEqual([]);
	});
});
