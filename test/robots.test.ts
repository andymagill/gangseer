import { describe, expect, it } from "vite-plus/test";
import { isAllowed, parseRobots } from "../src/crawler/robots.ts";

function allowed(robots: string, path: string): boolean {
	return isAllowed(parseRobots(robots), new URL(path, "https://pixel-harbor.example"));
}

describe("robots.txt", () => {
	it("allows everything when there are no rules", () => {
		expect(allowed("", "/forum")).toBe(true);
		expect(allowed("User-agent: *\nDisallow:", "/forum")).toBe(true);
		expect(allowed("<!DOCTYPE html><p>Not found</p>", "/forum")).toBe(true);
	});

	it("can close the whole site", () => {
		expect(allowed("User-agent: *\nDisallow: /", "/")).toBe(false);
	});

	it("uses this crawler's own rules instead of the general ones", () => {
		const robots = "User-agent: *\nDisallow: /\n\nUser-Agent: Gangseer/1.0\nDisallow: /private";
		expect(allowed(robots, "/forum")).toBe(true);
		expect(allowed(robots, "/private/1")).toBe(false);
		expect(allowed("User-agent: gangseer\nDisallow: /", "/")).toBe(false);
	});

	it("shares rules between names that are listed together", () => {
		const robots =
			"User-agent: otherbot\r\nUser-agent: gangseer # us\r\nDisallow: /a\r\nUser-agent: x\r\nDisallow: /b";
		expect(allowed(robots, "/a")).toBe(false);
		expect(allowed(robots, "/b")).toBe(true);
	});

	it("ignores rules for other crawlers with a similar name", () => {
		expect(allowed("User-agent: gangseer-images\nDisallow: /", "/")).toBe(true);
	});

	it("lets the longest rule decide, and allows on a tie", () => {
		const robots =
			"User-agent: *\nDisallow: /forum\nAllow: /forum/open\nAllow: /tie\nDisallow: /tie";
		expect(allowed(robots, "/forum/1")).toBe(false);
		expect(allowed(robots, "/forum/open/1")).toBe(true);
		expect(allowed(robots, "/tie")).toBe(true);
	});

	it("understands * and $", () => {
		const robots = "User-agent: *\nDisallow: /*?action=\nDisallow: /*.xml$\nDisallow: /a*b*c$";
		expect(allowed(robots, "/index.php?action=stats")).toBe(false);
		expect(allowed(robots, "/index.php?board=1")).toBe(true);
		expect(allowed(robots, "/feed.xml")).toBe(false);
		expect(allowed(robots, "/feed.xml?page=2")).toBe(true);
		expect(allowed(robots, "/a1b2c")).toBe(false);
		expect(allowed(robots, "/a1c2b")).toBe(true);
	});

	it("compares %-codes and letters as the same", () => {
		expect(allowed("User-agent: *\nDisallow: /f%6frum/ü", "/forum/%C3%BC")).toBe(false);
	});

	it("reads the waiting time", () => {
		expect(parseRobots("User-agent: *\nCrawl-delay: 30").delay).toBe(30);
		expect(parseRobots("User-agent: *\nCrawl-delay: soon").delay).toBeUndefined();
	});
});
