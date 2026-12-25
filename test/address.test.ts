import { describe, expect, it } from "vite-plus/test";
import { addressKey, isPublicAddress } from "../src/address.ts";

describe("address keys", () => {
	it.each([
		"https://pixel-harbor.example",
		"http://pixel-harbor.example/",
		"HTTPS://WWW.Pixel-Harbor.example",
		"https://pixel-harbor.example:443/index.php",
		"https://pixel-harbor.example./#news",
		"https://pixel-harbor.example/?utm_source=list&fbclid=abc",
		" pixel-harbor.example ",
	])("treat %s as the same community", (address) => {
		expect(addressKey(address)).toBe("pixel-harbor.example");
	});

	it("keep communities on a shared host apart", () => {
		expect(addressKey("https://boards.example/retro/")).toBe("boards.example/retro");
		expect(addressKey("https://boards.example/chess")).toBe("boards.example/chess");
		expect(addressKey("https://boards.example/Chess")).toBe("boards.example/Chess");
		expect(addressKey("https://retro.boards.example")).toBe("retro.boards.example");
	});

	it("keep the parts of a query that choose the page, in any order", () => {
		expect(addressKey("https://boards.example/index.php?board=4&utm_medium=x&a=1")).toBe(
			"boards.example/index.php?a=1&board=4",
		);
		expect(addressKey("https://boards.example/index.php?a=1&board=4&sid=f00")).toBe(
			"boards.example/index.php?a=1&board=4",
		);
	});

	it("give international names one form", () => {
		expect(addressKey("https://bücher-spiele.example/ü")).toBe(
			"xn--bcher-spiele-dlb.example/%C3%BC",
		);
		expect(addressKey("https://XN--BCHER-SPIELE-DLB.example/%c3%bc")).toBe(
			"xn--bcher-spiele-dlb.example/%C3%BC",
		);
		expect(addressKey("https://ゲーム.example")).toBe(addressKey("https://xn--sckyeod.example"));
	});

	it("keep a site named www", () => {
		expect(addressKey("https://www.example")).toBe("www.example");
	});

	it.each(["", "mailto:someone@pixel-harbor.example", "javascript:alert(1)", "https://"])(
		"refuse %j",
		(address) => {
			expect(addressKey(address)).toBeUndefined();
		},
	);
});

describe("public addresses", () => {
	it.each(["https://pixel-harbor.example/forum", "http://xn--sckyeod.example"])(
		"include %s",
		(address) => {
			expect(isPublicAddress(new URL(address))).toBe(true);
		},
	);

	it.each([
		"http://127.0.0.1/",
		"http://2130706433/",
		"http://0x7f.1/",
		"http://10.0.0.8/",
		"http://8.8.8.8/",
		"http://[::1]/",
		"http://[fd00::1]/",
		"http://localhost/",
		"http://localhost./",
		"http://router/",
		"http://printer.local/",
		"http://metadata.google.internal/",
		"https://user:secret@pixel-harbor.example/",
		"https://pixel-harbor.example:8443/",
		"ftp://pixel-harbor.example/",
	])("don't include %s", (address) => {
		expect(isPublicAddress(new URL(address))).toBe(false);
	});
});
