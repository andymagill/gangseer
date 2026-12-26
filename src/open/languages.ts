import { listAddress } from "../communities/filters.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";

interface Language {
	/** As in the list's filter. */
	code: string;
	name: string;
	text: string;
	/** Words to search for, with what they mean. */
	words: Array<[word: string, meaning: string]>;
}

/** General knowledge, in alphabetical order. It must never say what is listed or looked for. */
const languages: Array<Language> = [
	{
		code: "ar",
		name: "Arabic",
		text: "Arabic is shared by many countries, and members may write in standard Arabic, in the dialect of their region, or in Latin letters with digits for some sounds. Pages run from right to left. Searching in Arabic script finds far more than searching for a name spelled in English.",
		words: [
			["منتدى", "forum"],
			["ألعاب", "games"],
			["شرح", "explanation or guide"],
		],
	},
	{
		code: "zh",
		name: "Chinese",
		text: "Chinese is written in simplified characters in mainland China and Singapore, and in traditional ones in Taiwan and Hong Kong. Games often have a different title in each place, so try both. Many sites in mainland China ask for a local phone number before you can post, though reading may be open.",
		words: [
			["论坛 / 論壇", "forum"],
			["攻略", "strategy guide"],
			["公会 / 公會", "guild"],
		],
	},
	{
		code: "en",
		name: "English",
		text: "An English-speaking community may have members anywhere, many of them writing in a second language. So the language says little about the place or the hours when people are online. If you want teammates nearby, add a region to your search.",
		words: [
			["message board", "an older word for a forum"],
			["LFG", "looking for group"],
			["AAR", "after-action report, a written account of a game"],
		],
	},
	{
		code: "fr",
		name: "French",
		text: "French connects players in France, Belgium, Switzerland, Canada and much of Africa, so evenings fall at different hours. Jeu de rôle can mean a computer game, a tabletop game or a story written together on a forum. Greet people before you ask a question, because leaving that out can seem rude.",
		words: [
			["jeux vidéo", "video games"],
			["entraide", "helping each other"],
			["guilde", "guild"],
		],
	},
	{
		code: "de",
		name: "German",
		text: "German is used in Germany, Austria and Switzerland, among other places. Most German sites say who runs them on a page called Impressum, which is a handy way to see who is behind a forum. The word Spiele covers board games as well as video games, so check which one a group means.",
		words: [
			["Spieleforum", "games forum"],
			["Mitspieler gesucht", "looking for players"],
			["Browserspiele", "browser games"],
		],
	},
	{
		code: "ja",
		name: "Japanese",
		text: "Japanese players often gather around guide sites that everyone can edit, and around message boards where nobody gives a name. Games made by hobby groups have a large scene of their own. Search by the Japanese title, which can differ completely from the English one.",
		words: [
			["攻略", "strategy guide"],
			["掲示板", "message board"],
			["同人ゲーム", "games made by hobby groups"],
		],
	},
	{
		code: "ko",
		name: "Korean",
		text: "Many Korean communities are clubs hosted on large web portals, known as cafés. A club may need an account on the portal and a short application before you can read much, so what you see from outside says little about how busy it is. Games are also a night out, in the PC rooms found in most towns.",
		words: [
			["카페", "café, an online club"],
			["공략", "strategy guide"],
			["길드", "guild"],
		],
	},
	{
		code: "pl",
		name: "Polish",
		text: "Polish players keep up their own forums, guides and fan translations. Word endings change with grammar, so one word has many forms. If a search finds little, try the plural or a shorter part of the word. Letters such as ł and ż are often typed without their marks.",
		words: [
			["gry", "games"],
			["poradnik", "guide"],
			["spolszczenie", "a translation into Polish"],
		],
	},
	{
		code: "pt",
		name: "Portuguese",
		text: "Portuguese connects Brazil, Portugal and several countries in Africa. Spelling and everyday words differ between Brazil and Portugal, and so do the hours when people play. Choosing Portuguese in our list covers both, and you can add a region to narrow it down.",
		words: [
			["jogos", "games"],
			["fórum", "forum"],
			["detonado", "a walkthrough, in Brazil"],
		],
	},
	{
		code: "ru",
		name: "Russian",
		text: "Russian is a common language for players in many countries, so it doesn't tell you where a group is based. Fan translations of games have a long tradition and their own forums. Search in Cyrillic letters, and also try the title in Latin letters, because people use both.",
		words: [
			["форум", "forum"],
			["прохождение", "walkthrough"],
			["русификатор", "a translation into Russian"],
		],
	},
	{
		code: "es",
		name: "Spanish",
		text: "Spanish-speaking groups can span Spain and most of Latin America, with many hours between them. Everyday words for the same thing vary by country, and games may have two Spanish translations. If you want to play live, ask which country's evening a group means.",
		words: [
			["videojuegos", "video games"],
			["foro", "forum"],
			["guía", "guide"],
		],
	},
];

export function languagesPage(): string {
	return layout({
		title: "Gaming communities by language - Gangseer",
		description:
			"How gaming communities differ by language, with words that help you search in Arabic, Chinese, Japanese, Spanish and more.",
		// For the words in Arabic, Chinese, Japanese and Korean.
		moreFonts: true,
		content: html`<section class="panel prose">
				<h1>Gaming communities by language</h1>
				<p>
					The same game can have a separate world of guides, jokes and rivalries in every language.
					These introductions are for people who look beyond their own: what is different there, and
					which words to search for.
				</p>
				<p>
					They describe communities in general, and don't promise that one is in our list. Any
					language is welcome, also those that aren't on this page. If you know a community in one
					of them, <a href="/submit">suggest it</a>. See also
					<a href="/types/regional">regional and language groups</a>.
				</p>
			</section>
			<div class="pair">
				${languages.map(
					({ code, name, text, words }) =>
						html`<section class="panel prose" aria-labelledby="${code}">
							<h2 id="${code}">${name}</h2>
							<p>${text}</p>
							<ul class="bullets">
								${words.map(
									([word, meaning]) => html`<li><bdi lang="${code}">${word}</bdi>: ${meaning}</li>`,
								)}
							</ul>
							<p>
								<a href="${listAddress({ language: code, tags: [], sort: "latest", page: 1 })}"
									>Filter the list by ${name}</a
								>
							</p>
						</section>`,
				)}
			</div>`,
	});
}
