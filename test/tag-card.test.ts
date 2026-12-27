import { describe, expect, it } from "vite-plus/test";
import { tagCard } from "../src/tag-card.ts";

type Card = Parameters<typeof tagCard>[0];

const card = (more: Partial<Card> = {}): string =>
	tagCard({
		href: "/review/tags/retro",
		label: "Retro",
		facts: [
			{ count: 1200, one: "listing", many: "listings" },
			{ count: 1, one: "visit", many: "visits" },
			{ count: 0, one: "find", many: "finds" },
		],
		...more,
	}).toString();

/** What a screen reader gets, in order. */
const words = (markup: string): string =>
	markup
		.replaceAll(/<[^>]*>/g, "")
		.replaceAll(/\s+/g, " ")
		.trim();

describe("a tag card", () => {
	it("is one link that reads the name first and then the facts", () => {
		expect(card()).toMatch(/^<a class="cartridge" href="\/review\/tags\/retro">.*<\/a>$/s);
		expect(card().match(/<a /g)).toHaveLength(1);
		expect(words(card())).toBe("Retro 1,200 listings 1 visit 0 finds");
	});

	it("gives each fact a line, with the number apart from its word", () => {
		expect(card().match(/class="cartridge-fact"/g)).toHaveLength(3);
		expect(card()).toContain("<strong>0</strong> finds");
	});

	it("says in words that it is picked", () => {
		expect(card({ picked: true })).toContain('class="cartridge picked"');
		expect(words(card({ picked: true }))).toBe("Retro 1,200 listings 1 visit 0 finds Picked");
	});

	it.each([
		["Pokémon", false],
		["レトロ", true],
		["ألعاب قديمة", true],
	])("picks the lettering for %s", (label, other) => {
		expect(card({ label }).includes("other-script")).toBe(other);
	});

	it("escapes what people typed", () => {
		expect(card({ label: "<b>Cats</b> & dogs" })).toContain(
			"<bdi>&lt;b&gt;Cats&lt;/b&gt; &amp; dogs</bdi>",
		);
	});
});
