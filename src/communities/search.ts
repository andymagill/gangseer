/** Letters whose accent or sign the search ignores, and what they count as. */
const plainLetters = {
	from: "ŁłĐđØøıЁёЙйΆάΈέΉήΊίΌόΎύΏώآأإ",
	to: "LlDdOoiЕеИиΑαΕεΗηΙιΟοΥυΩωااا",
};

/**
 * Text as the index holds it. This has to do exactly what the community_search_words view does,
 * which explains why. The database itself ignores case and most other accents.
 */
export function searchable(text: string): string {
	return text
		.replaceAll(/[\u064b-\u0652]|\u0640|\u0670/g, "")
		.replaceAll(new RegExp(`[${plainLetters.from}]`, "g"), (letter) =>
			plainLetters.to.charAt(plainLetters.from.indexOf(letter)),
		)
		.replaceAll(/ẞ|ß/g, "ss")
		.replaceAll(/Æ|æ/g, "ae")
		.replaceAll(/Œ|œ/g, "oe")
		.replaceAll(
			/[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u318f\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff66-\uff9f\u{20000}-\u{3ffff}]/gu,
			" $& ",
		);
}

/** The same search for three groups of listings, each inside the one before it. */
interface Search {
	/** Every word is somewhere in the name, summary, games or tags. */
	all: string;
	/** Every word is in the name. */
	named: string;
	/** The name is exactly this. */
	exact: string;
}

/**
 * What a visitor typed, in the language of SQLite's full-text search. Every word is in quotes, so
 * nothing in it is read as an instruction. Null when there is no letter or number to look for.
 */
export function readSearch(query: string): Search | null {
	const text = query.replaceAll('"', " ");
	const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
	if (words.length === 0) {
		return null;
	}
	// The star also finds words that start with this one.
	const all = [...new Set(words)].map((word) => `"${searchable(word).trim()}" *`).join(" ");
	return {
		all,
		named: `name : (${all})`,
		// In the index, U+E000 marks the end of a name.
		exact: `name : ^ "${searchable(text)} \ue000"`,
	};
}

/** A table called `matches` for a WITH clause. Its values are those of `matchValues`. */
export const matches = `matches AS MATERIALIZED (
	SELECT rowid AS match_id, rank AS relevance,
		rowid IN (SELECT rowid FROM community_search WHERE community_search MATCH ?) AS exact,
		rowid IN (SELECT rowid FROM community_search WHERE community_search MATCH ?) AS named
	FROM community_search WHERE community_search MATCH ?
)`;

export function matchValues({ all, named, exact }: Search): Array<string> {
	return [exact, named, all];
}

/** An exact name, then other names with all the words, then the rest. */
export const matchOrder = "exact DESC, named DESC, relevance";
