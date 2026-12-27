import type { Handle } from "./filters.ts";
import { webHost } from "./format.ts";
import { listed } from "./query.ts";

/** How much of a name an address can hold. */
const longestSlug = 60;

/** Listings that get a slug at once. More than can be approved together. */
const atOnce = 100;

/** Spellings to try before giving up until the next time. */
const triesForSlug = 10;

/** Below /communities, something else is already there. */
const reserved = new Set(["boards"]);

/**
 * The words of a name, for use in an address. Accents on Latin letters go, but every alphabet
 * stays, because a name in Japanese or Russian has no spelling in A to Z that its members use.
 */
export function slugOf(name: string): string {
	const words = name
		.normalize("NFKD")
		.replaceAll(/(\p{Script=Latin})\p{M}+/gu, "$1")
		.toLowerCase()
		.normalize("NFC")
		.replaceAll(/['’]/g, "")
		.replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, "-")
		.replaceAll(/^-|-$/g, "");
	const letters = Array.from(words);
	if (letters.length <= longestSlug) {
		return words;
	}
	const cut = letters.slice(0, longestSlug + 1).join("");
	const lastWord = cut.lastIndexOf("-");
	return lastWord > 0 ? cut.slice(0, lastWord) : letters.slice(0, longestSlug).join("");
}

/** What a listing can be called in its address, best first. Only digits would look like a number. */
function spellings(name: string, url: string | null): Array<string> {
	const own = slugOf(name);
	const site = slugOf(webHost(url ?? "")?.replace(/^www\./, "") ?? "");
	const both = [own, site].filter((part) => part !== "").join("-") || "community";
	const numbered = Array.from({ length: triesForSlug }, (_, index) => `${both}-${index + 2}`);
	return [own, both, ...numbered].filter((slug) => /\D/.test(slug) && !reserved.has(slug));
}

/**
 * Gives a slug to every listing on the site that has none. It runs after each approval and once an
 * hour, so one that fails is only late: until then, the address has the number of the listing.
 */
export async function giveSlugs(db: D1Database): Promise<void> {
	try {
		const { results } = await db
			.prepare(
				`SELECT id, name, url FROM communities WHERE slug IS NULL AND ${listed} ORDER BY id DESC LIMIT ?`,
			)
			.bind(atOnce)
			.all<{ id: number; name: string; url: string | null }>();
		// The latest ones, so that a long backlog never keeps a new listing waiting. The oldest of those
		// goes first, because it has the best claim to a name that several share.
		let left = results
			.toReversed()
			.map(({ id, name, url }) => ({ id, slugs: spellings(name, url) }));
		for (let attempt = 0; attempt < triesForSlug && left.length > 0; attempt++) {
			const saved = await db.batch(
				left.map(({ id, slugs }) =>
					// Ignored when another listing has that slug.
					db
						.prepare("UPDATE OR IGNORE communities SET slug = ?2 WHERE id = ?1 AND slug IS NULL")
						.bind(id, slugs[attempt] ?? null),
				),
			);
			left = left.filter((_, index) => saved[index]?.meta.changes === 0);
		}
	} catch (error) {
		console.error("Could not give every listing a slug", error);
	}
}

/** The number of the listing that an address stands for. */
export async function findId(db: D1Database, handle: Handle): Promise<number | undefined> {
	if (typeof handle === "number") {
		return handle;
	}
	const row = await db
		.prepare("SELECT id FROM communities WHERE slug = ?")
		.bind(handle)
		.first<{ id: number }>();
	return row?.id;
}
