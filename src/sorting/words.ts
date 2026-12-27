import { hasJoinedWords, plain } from "./text.ts";

// Plain dictionary words in the languages that the tests cover and a few more. They only say what a
// word means. How much it takes to be sure is private, and so are search phrases and spam rules.
// A star stands for any ending. All languages are searched at once, because many forums mix them.

/** What a community can be about without being about one game. */
export type Purpose =
	| "genre"
	| "platform"
	| "older-games"
	| "language"
	| "region"
	| "audience"
	| "play-style";

const words = {
	genre: `strategy, adventure, adventures, role playing, roleplaying, rpg, rpgs, jrpg, jrpgs, mmo,
		mmos, mmorpg, mmorpgs, roguelike*, shooter*, fighting games, puzzle, puzzles, racing,
		simulation*, simulator*, rhythm games, platformer*, visual novel*, interactive fiction,
		wargame*, strategie*, rollenspiel*, abenteuer*, aufbauspiel*, kampfspiel*, ratsel*, rennspiel*,
		estrategia, aventura, aventuras, juegos de rol, juegos de lucha, carreras, simulacion, puzles,
		jeux de role, jeux de combat, aventure, luta, corrida, simulacao,
		стратеги*, ролев*, приключен*, гонк*, симулятор*, шутер*, головоломк*, файтинг*,
		ストラテジー, 戦略, アドベンチャー, ロールプレイング, 格闘ゲーム, パズル, レースゲーム, シューティング,
		シミュレーション, リズムゲーム, 音ゲー, ローグライク, 전략, 롤플레잉, 어드벤처, 격투게임, 격투 게임, 퍼즐,
		레이싱, 슈팅, 시뮬레이션, 리듬게임, 로그라이크, استراتيج*, مغامر*, تقمص الادوار, سباق*, الغاز, محاكاه,
		العاب القتال`,
	platform: `console, consoles, handheld*, arcade*, emulation, emulator*, pc, pc games, home computers,
		mobile games, browser games, konsole*, heimcomputer*, browserspiel*, handyspiel*, consola*,
		recreativa*, ordenador*, juegos de navegador, bornes d arcade, консол*, приставк*, компьютер*,
		игровые автоматы, браузерн*, 家庭用ゲーム機, 携帯ゲーム機, アーケード, パソコンゲーム, ブラウザゲーム, 콘솔,
		아케이드, 오락실, 휴대용 게임기, 모바일 게임, 웹게임, اجهزه الالعاب, العاب الكمبيوتر, العاب المتصفح,
		الاركيد, nintendo, playstation, xbox, sega, atari, amiga, commodore, msx`,
	"older-games": `retro*, old games, classic games, vintage games, alte spiele, spieleklassiker,
		juegos clasicos, juegos antiguos, ретро*, старые игры, старых игр, レトロ, 昔のゲーム, 레트로, 고전게임,
		고전 게임, الالعاب القديمه, العاب قديمه, الكلاسيكيه`,
	region: `nordic*, scandinavia*, skandinav*, balkan*, benelux, europe, european, europa*, latin america,
		latinoamerica*, hispan*, british, american, brazilian, mexican, canadian, australian, indian,
		日本, 国内, 한국, 국내, خليج*, الشرق الاوسط`,
	language: `deutschsprachig*, habla hispana, francophone*, lusofono*, русскоязычн*, عرب, عربي*`,
	audience: `women, girls, girl gamers, parents, dads, seniors, students, lgbt*, frauen, eltern, erwachsene,
		mujeres, padres, adultos, femmes, девуш*, взрослых, 女性ゲーマー, 社会人ゲーマー, 여성 게이머, 직장인,
		للبنات, الكبار`,
	"play-style": `speedrun*, co op, coop, cooperative, multiplayer, esport*, e sport*, lan party, lan parties,
		casual, competitive, achievement*, multigaming, multi gaming, clan, clans, guild, guilds, koop*,
		mehrspieler*, gilde, gilden, multijugador, cooperativo*, clanes, multijoueur, кооператив*,
		киберспорт*, спидран*, клан*, мультиплеер*, 協力プレイ, 対戦, スピードラン, クラン, 이스포츠, 스피드런,
		협동, 클랜, 길드, لعب جماعي, اللعب الجماعي, رياضات الكترونيه, كلان*`,
	/** For the tags about how a community plays. Words for sharing in general are left out. */
	"co-op": `co op, coop, cooperative, koop, koop modus, kooperativ*, cooperativo*, cooperativa*,
		cooperatif*, cooperatives, cooperatief*, kooperac*, кооп, кооператив*, 協力プレイ, 協力ゲーム, 협동 플레이,
		협동플레이, 협동 게임, 협동게임, 코옵, 合作游戏, لعب تعاوني, اللعب التعاوني`,
	/** "League" by itself is more often part of the name of a game. */
	competitive: `competitive, esport*, e sport*, tournament*, leagues, league play, championship*, scrim,
		scrims, turnier*, ligen, wettkampf*, meisterschaft*, torneo*, tornei, competitivo*, competitiva*,
		campeonato*, campionat*, ligas, torneio*, tournoi*, competitif*, championnat*, toernooi*,
		competitief*, turniej*, turnuva*, турнир*, киберспорт*, соревнован*, чемпионат*, eスポーツ, 大会,
		トーナメント, 対戦, 이스포츠, 대회, 토너먼트, 电竞, 锦标赛, بطول*, رياضات الكترونيه, مسابقات`,
	/** Shows that a page is about games at all. "Strategy" alone could be about business. */
	gaming: `game, games, gamer, gamers, gaming, videogame*, spiel, spiele*, spieler*, gamen, juego*,
		videojuego*, jugador*, jeu, jeux, joueur*, jogo*, jogador*, игра, игры, игр, игров*, игрок*, геймер*,
		ゲーム, ゲーマー, 게임, 게이머, العاب, لعبه, لاعب*, rpg, rpgs, jrpg*, mmo, mmos, mmorpg*, roguelike*,
		nintendo, playstation, xbox, sega, atari, ролев*, 格ゲー, 音ゲー`,
	/** Says nothing about which games a section covers. */
	general: `a, about, all, an, and, announcements, any, anything, archive, archives, area, art, articles,
		bar, blog, board, boards, bug, bugs, builds, chat, classes, club, community, contact, contest,
		contests, corner, create, development, discussion, discussions, download, downloads, else, english,
		event, events, everything, faq, fan, fanart, fans, feedback, for, forum, forums, general, guide,
		guides, help, home, homepage, in, index, info, introduce, introductions, latest, log, login, lore,
		lounge, main, maps, market, marketplace, media, member, members, menu, misc, miscellaneous, mod,
		modding, mods, movies, music, my, new, news, of, off, official, offtopic, on, online, open, other,
		our, page, pages, portal, posts, privacy, questions, random, recruitment, register, rules, sale,
		screenshots, search, servers, shop, show, sign, site, staff, stuff, suggestions, support, talk, team,
		technical, terms, the, tips, to, topic, topics, trade, trading, tutorials, tv, unofficial, up,
		updates, us, video, videos, website, welcome, wiki, your, yourself,
		allgemein*, ankundigung*, bilder, das, der, die, diskussion*, fragen, gemeinschaft, handel, hilfe,
		im, impressum, inoffizielles, marktplatz, musik, neuigkeiten, plauder*, regeln, sonstiges, startseite,
		suche, technik, termine, und, von, vorstellung*, zum,
		anuncios, avisos, ayuda, bienvenid*, charla, comunidad, de, del, dudas, el, eventos, foro, foros,
		general, generales, guias, indice, inicio, la, las, los, mercado, musica, normas, noticias,
		oficial, otros, para, preguntas, presentaciones, reglas, soporte, temas, tema, trucos, varios, y,
		accueil, aide, annonces, autres, communaute, des, discussions, du, et, forum, generale, le, les,
		presentations, regles, ajuda, comunidade, duvidas, geral, regras,
		без темы, барахолка, вопросы, главная, и, индекс, клуб, музыка, новости, о, об, объявлени*, общени*,
		общий, общие, обсуждение, ответы, поддержка, помощь, правила, приветствие, разное, раздел, сайт*,
		сообщество, техподдержка, флудилка, форум*, фанат*, на,
		お知らせ, ニュース, 雑談, 質問, 回答, 掲示板, フォーラム, コミュニティ, 自己紹介, ルール, 攻略, トップページ,
		ホーム, 総合, その他, サポート, ファン, イベント, 募集, 交流, の, と,
		공지사항, 공지, 자유게시판, 자유, 게시판, 질문, 답변, 질문답변, 커뮤니티, 가입인사, 가입, 인사, 공략, 뉴스,
		포럼, 팬, 카페, 홈, 이벤트, 건의, 장터, 잡담, 정보,
		اخبار, اعلانات, عام, عامه, نقاش*, منتدي, منتديات, مجتمع, مساعده, دعم, فني, اسئله, اجوبه, ترحيب,
		قوانين, رئيسيه, صفحه, اقسام, قسم, سوق, مواضيع, متنوعه, ادله, و, في`,
};

// Names of languages and countries come from the runtime, so they need no list of their own.
const wideLocales = ["en", "de", "es", "fr", "pt", "ru", "ja", "ko", "zh", "ar"];
const languages = `ar cs da de el en es fi fr hi hu id it ja ko nl no pl pt ro ru sv th tr uk vi zh`;
const regions = `AR AT AU BE BR CA CH CL CN CO CZ DE DK EG ES FI FR GB GR HU ID IN IT JP KR MA MX MY
	NL NO NZ PE PH PL PT RO RU SA SE SG TH TR TW UA US VN ZA`;

function namesOf(type: "language" | "region", codes: string): Array<string> {
	return wideLocales.flatMap((locale) => {
		const names = new Intl.DisplayNames(locale, { type, fallback: "none" });
		return codes.split(/\s+/).flatMap((code) => {
			const name = plain(names.of(code) ?? "");
			// Two letters of these scripts are often part of another word.
			if (name === "" || /^[\p{sc=Katakana}\p{sc=Hangul}]{1,2}$/u.test(name)) {
				return [];
			}
			switch (locale) {
				case "ru":
					return [`${name.replace(/(ии|[аяь])$/, "")}*`];
				case "ar":
					return [`${name.replace(/^ال/, "").replace(/ه$/, "")}*`];
				case "de":
				case "es":
					return [`${name}*`];
				default:
					return [name];
			}
		});
	});
}

function either(texts: Array<string>): string {
	return texts.toSorted((a, b) => b.length - a.length).join("|");
}

/** One pattern for a whole list. Longer words come first, so that they win from their beginnings. */
function pattern(list: Array<string>): RegExp {
	const between: Array<string> = [];
	const anywhere: Array<string> = [];
	for (const word of new Set(list)) {
		const text = plain(word);
		if (hasJoinedWords(text)) {
			anywhere.push(text);
		} else {
			between.push(word.endsWith("*") ? String.raw`${text}\S*` : text);
		}
	}
	// Arabic writes "the", "and", "for" and "with" as part of the next word.
	const start = "(?<=^| )(?:و?(?:ال|لل|بال))?";
	return new RegExp(`${start}(?:${either(between)})(?= |$)|${either(anywhere)}`, "gu");
}

function split(list: string): Array<string> {
	return list.split(",").map((word) => word.trim());
}

type List = keyof typeof words;
const patterns = new Map<List, RegExp>();

/** Built when it is first needed, because most requests never sort anything. */
function patternOf(list: List): RegExp {
	let found = patterns.get(list);
	if (found === undefined) {
		const names =
			list === "language" || list === "region"
				? namesOf(list, list === "language" ? languages : regions)
				: [];
		found = pattern([...split(words[list]), ...names]);
		patterns.set(list, found);
	}
	return found;
}

/** Whether a text, as `plain` writes it, has a word from the list. */
export function has(list: List, text: string): boolean {
	return text.search(patternOf(list)) !== -1;
}

/** True when nothing is left of a text without its general words. */
export function isGeneral(text: string): boolean {
	return /^[\s\p{N}]*$/u.test(text.replaceAll(patternOf("general"), " "));
}

const purposes: Array<Purpose> = [
	"genre",
	"platform",
	"older-games",
	"language",
	"region",
	"audience",
	"play-style",
];

export function findPurpose(text: string): Purpose | undefined {
	return purposes.find((purpose) => has(purpose, text));
}

/** Whether a section is for a kind of game or a device, which one game's forum rarely needs. */
export function isKindOfGame(text: string): boolean {
	return has("genre", text) || has("platform", text) || has("older-games", text);
}
