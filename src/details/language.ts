import { plain } from "../sorting/text.ts";

// Forum software often says lang="en" whatever people write, so the attribute alone proves nothing.
// Here the page's own words have to agree with it.

/** Short, common words that a page in the language can hardly do without. */
const commonWords: Record<string, string> = {
	ar: "في من على إلى هذا أن مع التي عن كل أو لا ما بعد",
	cs: "a v na se je že pro od jak není nebo jsou jako vše",
	da: "og at det som er på ikke med af hvad blev meget efter kun",
	de: "der die das und ist nicht mit auf für von den ein zu im",
	en: "the and of to in is for with this you are from all your",
	es: "el los las y en que por para con una del su más todos",
	fi: "ja on ei se että ovat kun mutta tai myös kaikki sekä ovat olen",
	fr: "le les des et en est pour dans une du sur pas vous avec",
	hu: "a az és hogy nem egy is van meg ez csak vagy mint minden",
	it: "il gli di e che per con una del sono non della nel più",
	nl: "de het een en van is niet met voor op zijn dat ook alle",
	no: "og at det som er på ikke med av hva ble mye etter bare",
	pl: "i w na z do się nie jest to dla od jak oraz wszystkie",
	pt: "o os as e em que por para com uma do da não mais",
	ro: "și în de la nu cu este pentru din care sau mai toate sunt",
	ru: "и в не на что с по как это для все от или мы",
	sv: "och att det som är på för inte med av till ett eller alla",
	tr: "ve bir bu için ile da de çok gibi olarak daha en tüm yeni",
	uk: "і в не на що з по як це для та всі від або",
};

const wordsOf = Object.entries(commonWords).map(
	([code, words]) => [code, new Set(words.split(" ").map((word) => plain(word)))] as const,
);

/** Scripts that only one of the languages here uses. */
const scripts: Array<[string, RegExp]> = [
	["ja", /[\p{sc=Hiragana}\p{sc=Katakana}]/u],
	["ko", /\p{sc=Hangul}/u],
	["th", /\p{sc=Thai}/u],
	["el", /\p{sc=Greek}/u],
	["he", /\p{sc=Hebrew}/u],
];

/** How many different words speak for a language. */
function countSigns(words: Set<string>): Map<string, number> {
	const signs = new Map<string, number>();
	for (const [code, common] of wordsOf) {
		signs.set(code, [...common].filter((word) => words.has(word)).length);
	}
	for (const [code, script] of scripts) {
		signs.set(code, [...words].filter((word) => script.test(word)).length);
	}
	// Japanese uses Chinese characters too.
	const chinese = [...words].filter((word) => /\p{sc=Han}/u.test(word)).length;
	signs.set("zh", signs.get("ja") === 0 ? chinese : 0);
	return signs;
}

/**
 * The language of a page, if its `lang` attribute and its text agree. Undefined for a language that
 * isn't known here. A country in the attribute, as in "en-GB", is usually only the software's
 * default, so it is left out.
 *
 * @param minWords The fewest different words that have to speak for it.
 */
export function readLanguage(lang: string, text: string, minWords: number): string | undefined {
	let code: string;
	try {
		code = new Intl.Locale(lang.trim()).language;
	} catch {
		return undefined;
	}
	const signs = countSigns(new Set(plain(text).split(" ")));
	const own = code === "nb" ? "no" : code;
	const count = signs.get(own) ?? 0;
	const isClearest = [...signs].every(([other, found]) => other === own || found < count);
	return count >= minWords && isClearest ? code : undefined;
}
