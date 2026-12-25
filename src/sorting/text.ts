/** Scripts that don't always put spaces between words, or that add endings to them, as Korean does. */
const joined = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}ー`;
const isJoined = new RegExp(`[${joined}]`, "u");
const scriptChange = new RegExp(
	String.raw`(?<=[${joined}])(?=[\p{sc=Latin}\p{Nd}])|(?<=[\p{sc=Latin}\p{Nd}])(?=[${joined}])`,
	"gu",
);

/** True when a word in this text can be found anywhere, and not only between spaces. */
export function hasJoinedWords(text: string): boolean {
	return isJoined.test(text);
}

const entities: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	szlig: "ß",
	ndash: "–",
	mdash: "—",
	middot: "·",
	bull: "•",
	raquo: "»",
	laquo: "«",
};

/** Decodes the entities that names on forum pages use. HTMLRewriter leaves them as they are. */
export function decodeEntities(text: string): string {
	return text.replaceAll(
		/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi,
		(whole, decimal?: string, hex?: string, name: string = "") => {
			const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);
			if (!Number.isNaN(code)) {
				return code <= 0x10_ff_ff ? String.fromCodePoint(code) : " ";
			}
			// Such as "&auml;". The accent doesn't matter for comparing.
			const letter = /^([a-z])(?:uml|acute|grave|circ|tilde|cedil|ring)$/i.exec(name)?.[1];
			return letter ?? entities[name.toLowerCase()] ?? whole;
		},
	);
}

/**
 * Spells text in one way, to compare it: lower case, no accents or punctuation, one space between
 * words, and a space where Latin letters or digits touch a script such as Japanese.
 */
export function plain(text: string): string {
	return (
		text
			.normalize("NFKC")
			.toLowerCase()
			.normalize("NFD")
			// Accents, and the vowel signs and long dashes that Arabic text may leave out.
			.replaceAll(/[\u0300-\u036F\u064B-\u0652\u0640'’‘`]/g, "")
			.normalize("NFC")
			.replaceAll(/[أإآ]/g, "ا")
			.replaceAll("ة", "ه")
			.replaceAll("ى", "ي")
			.replaceAll("ß", "ss")
			.replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, " ")
			.replaceAll(scriptChange, " ")
			.trim()
	);
}
