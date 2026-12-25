import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

function request(path: string, method = "GET"): Promise<Response> {
	return exports.default.fetch(new Request(`https://gangseer.example${path}`, { method }));
}

describe("website", () => {
	it("shows the home page", async () => {
		const response = await request("/");
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
		expect(await response.text()).toContain("<h1>Find your gang</h1>");
	});

	it("answers HEAD requests without a body", async () => {
		const response = await request("/", "HEAD");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("");
	});

	it("returns 404 for unknown pages", async () => {
		const response = await request("/missing");
		expect(response.status).toBe(404);
		expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(await response.text()).toContain("<h1>Page not found</h1>");

		const head = await request("/missing", "HEAD");
		expect(head.status).toBe(404);
		expect(await head.text()).toBe("");
	});

	it("refuses other methods on the home page", async () => {
		const response = await request("/", "POST");
		expect(response.status).toBe(405);
		expect(response.headers.get("Allow")).toBe("GET, HEAD");
	});
});
