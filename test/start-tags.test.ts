import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vite-plus/test";
import { findStartTags, pickStartTags, refreshStartTags } from "../src/start-tags.ts";
import { startCount } from "../src/starts.ts";

const db = env.DB;
const today = Math.floor(Date.now() / 86_400_000);

function run(...statements: Array<string>): Promise<Array<D1Result>> {
	return db.batch(statements.map((sql) => db.prepare(sql)));
}

/** The words of the tags that the home page shows, in order. */
async function shown(): Promise<Array<string>> {
	return (await findStartTags(db, today)).map(({ tag }) => tag);
}

/** Gives the listings with these IDs a tag. */
function tagged(tag: string, ...ids: Array<number>): string {
	return `INSERT INTO community_tags VALUES ${ids.map((id) => `(${id}, '${tag}')`).join(", ")}`;
}

beforeAll(async () => {
	await applyD1Migrations(db, inject("migrations"));
});

beforeEach(async () => {
	await run(
		...[
			"start_tags",
			"group_icons",
			"old_tags",
			"community_tags",
			"tags",
			"mentions",
			"communities",
			"settings",
		].map((table) => `DELETE FROM ${table}`),
		"INSERT INTO settings VALUES ('second_hand_shown_for_days', 100)",
		`INSERT INTO communities (id, url, url_key, name, evidence, status) VALUES
			(1, 'https://a.example', 'a.example', 'Pixel Harbor', 'measured', 'listed'),
			(2, 'https://b.example', 'b.example', 'Dice Lantern', 'measured', 'listed'),
			(3, 'https://c.example', 'c.example', 'Tin Parade', 'measured', 'listed'),
			(4, 'https://d.example', 'd.example', 'Hidden Mole', 'measured', 'hidden'),
			(5, NULL, NULL, 'Moonlit Raiders', 'second-hand', 'listed'),
			(6, NULL, NULL, 'Forgotten Crew', 'second-hand', 'listed')`,
		// Only the first second-hand group was mentioned lately, so only it is shown.
		`INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
			VALUES (5, 1, 'name', ${today}), (6, 1, 'name', ${today - 500})`,
		`INSERT INTO tags (tag, label, group_name) VALUES
			('retro', 'Retro', 'Focus'), ('racing', 'Racing', 'Genre'), ('pc', 'PC', 'Played on'),
			('arcade', 'Arcade', 'Genre'), ('quiet', 'Quiet', 'Genre')`,
	);
});

describe("the tags on the home page", () => {
	it("are the ones with the most listings, the biggest first, with ties by name", async () => {
		await run(tagged("pc", 1, 2, 3), tagged("racing", 1, 2), tagged("arcade", 2, 3));
		expect(await shown()).toEqual(["pc", "arcade", "racing"]);
	});

	it("count measured and second-hand listings that are shown, and no others", async () => {
		// Retro has two that are shown. Racing has one, and two that aren't.
		await run(tagged("retro", 1, 5), tagged("racing", 3, 4, 6));
		expect(await shown()).toEqual(["retro", "racing"]);
	});

	it("leave out tags without a listing", async () => {
		await run(tagged("retro", 1));
		expect(await shown()).toEqual(["retro"]);
	});

	it(`are ${startCount} at most`, async () => {
		const words = Array.from({ length: startCount + 2 }, (_, index) => `tag-${index + 10}`);
		await run(
			`INSERT INTO tags (tag, label, group_name) VALUES
				${words.map((word) => `('${word}', '${word}', 'Many')`).join(", ")}`,
			...words.map((word) => tagged(word, 1)),
		);
		expect(await shown()).toHaveLength(startCount);
	});

	it("are worked out the first time, and then only once a day", async () => {
		await run(tagged("retro", 1));
		expect(await shown()).toEqual(["retro"]);
		await run(tagged("pc", 1, 2));
		expect(await shown()).toEqual(["retro"]);
		await refreshStartTags(db, today);
		expect(await shown()).toEqual(["retro"]);
		await refreshStartTags(db, today + 1);
		expect(await shown()).toEqual(["pc", "retro"]);
	});

	it("aren't worked out again when there are none", async () => {
		await pickStartTags(db, today);
		await run(tagged("retro", 1));
		expect(await shown()).toEqual([]);
	});

	it("follow a tag that is renamed, merged or deleted", async () => {
		await run(tagged("retro", 1, 2), tagged("arcade", 1), tagged("racing", 3));
		await pickStartTags(db, today);
		await run(
			"UPDATE tags SET label = 'Old games' WHERE tag = 'retro'",
			// What the review area does when it merges arcade into racing, and deletes pc.
			"INSERT INTO old_tags VALUES ('arcade', 'racing')",
			"DELETE FROM community_tags WHERE tag = 'arcade'",
			"DELETE FROM tags WHERE tag = 'arcade'",
		);
		expect(await findStartTags(db, today)).toEqual([
			{ tag: "retro", label: "Old games", icon: null },
			{ tag: "racing", label: "Racing", icon: null },
		]);
		await run(
			"DELETE FROM community_tags WHERE tag = 'retro'",
			"DELETE FROM tags WHERE tag = 'retro'",
		);
		expect(await shown()).toEqual(["racing"]);
	});

	it("have the icon of their group, whatever its spelling", async () => {
		await run(
			tagged("retro", 1),
			tagged("racing", 1),
			"INSERT INTO group_icons VALUES ('focus', 'retro')",
		);
		expect(await findStartTags(db, today)).toEqual([
			{ tag: "racing", label: "Racing", icon: null },
			{ tag: "retro", label: "Retro", icon: "retro" },
		]);
	});
});
