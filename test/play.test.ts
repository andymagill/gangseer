import { describe, expect, it } from "vite-plus/test";
import { playInName, playOnPage } from "../src/sorting/play.ts";

const url = new URL("https://kettle.example/");

interface MadeUp {
	title?: string;
	siteName?: string;
	description?: string;
	/** In the menu, since these pages have no forum. */
	menu?: Array<string>;
	body?: string;
}

const read = (
	{ title = "Kettle Club", siteName = "", description = "", menu = [], body = "" }: MadeUp,
	minSections: number | undefined = 2,
): ReturnType<typeof playOnPage> =>
	playOnPage(
		{
			url,
			text: `<html><head><title>${title}</title><meta property="og:site_name" content="${siteName}">
				<meta name="description" content="${description}"></head><body>
				<nav>${menu.map((name, index) => `<a href="/${index}">${name}</a>`).join("")}</nav>
				${body}</body></html>`,
		},
		minSections,
	);

describe("a play style in a name", () => {
	it.each([
		["Moonlit Co-op Club", ["co-op"]],
		["Kettle Esports", ["competitive"]],
		["Co-op and Tournaments Hub", ["co-op", "competitive"]],
		["Кооператив и турниры", ["co-op", "competitive"]],
		["ケトル大会", ["competitive"]],
		["Kettle Club", []],
		// These only look like it.
		["League of Kettles", []],
		["Cooperation Street", []],
		["The Scoop", []],
	])("is found in %s", (name, styles) => {
		expect(Object.keys(playInName(name))).toEqual(styles);
	});
});

describe("a play style on a page", () => {
	it("counts when the site is named after it", async () => {
		expect(await read({ siteName: "Co-op Kettles" })).toEqual({ "co-op": { name: true } });
	});

	it("counts when the description says so and enough sections agree", async () => {
		const page = {
			description: "Tournaments for everyone",
			menu: ["Tournaments", "Leagues", "News"],
		};
		expect(await read(page)).toEqual({ competitive: { description: true, sections: 2 } });
		expect(await read(page, 3)).toEqual({});
	});

	it("can be both", async () => {
		expect(
			await read(
				{
					title: "Co-op nights and esports",
					menu: ["Co-op groups", "Co-op missions", "Esports teams", "Tournament results"],
				},
				2,
			),
		).toEqual({
			"co-op": { description: true, sections: 2 },
			competitive: { description: true, sections: 2 },
		});
	});

	it("doesn't count for a word in passing", async () => {
		expect(await read({ description: "Games, news and tournaments" })).toEqual({});
		expect(await read({ menu: ["Tournaments", "Leagues", "Esports"] })).toEqual({});
		expect(await read({ body: "<p>A co-op tournament</p><a href='/t/9'>Co-op?</a>" })).toEqual({});
	});

	it("needs a section even when the setting asks for none", async () => {
		expect(await read({ description: "Esports" }, 0)).toEqual({});
		expect(await read({ description: "Esports", menu: ["Esports"] }, 0)).toEqual({
			competitive: { description: true, sections: 1 },
		});
	});

	it("goes by the name alone without the setting", async () => {
		const text = `<title>Esports</title><nav><a href="/1">Esports</a></nav>
			<meta property="og:site_name" content="Co-op Kettles">`;
		expect(await playOnPage({ url, text }, undefined)).toEqual({ "co-op": { name: true } });
	});
});
