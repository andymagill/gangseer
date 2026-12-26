import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { list, turnDown, undo } from "../src/review/decide.ts";
import { countAgreement } from "../src/review/suggestion.ts";
import { GameNames, isSameSeries } from "../src/sorting/games.ts";
import type { Reason, SortingLimits, Suggestion } from "../src/sorting/scope.ts";
import { suggestScope } from "../src/sorting/scope.ts";
import { readOutline } from "../src/sorting/sections.ts";
import { loadSorting, sortFetchedLead } from "../src/sorting/sort.ts";

/** Made up for these small pages. The real values are private and must never be copied here. */
const limits: SortingLimits = {
	sorting_min_sections: 3,
	sorting_min_games: 3,
	sorting_dominant_percent: 60,
	sorting_min_purpose_sections: 2,
};

// Every game here is invented.
const gameList = [
	"Kettle Quest",
	"Kettle Quest II",
	"Kettle Quest: Ember Tide",
	"Marmor Parade",
	"Foggy Compass",
	"Zorblax",
	"Portal",
	"茶釜クエスト",
	"茶釜クエストⅡ",
	"月影の歯車",
	"霧の羅針盤物語",
	"Чайник Судьбы",
	"Туманный Компас",
	"Мраморный Парад",
	"مغامرة الإبريق",
	"بوصلة الضباب",
	"موكب الرخام",
	"주전자 원정대",
	"안개 나침반",
	"대리석 행진",
];
const games = new GameNames(gameList);

const url = new URL("https://kettle.example/");

interface MadeUp {
	title: string;
	lang?: string;
	description?: string;
	sections: Array<string>;
}

/** The forum index of each common package, with links that are not forums in between. */
const software = {
	phpBB: ({ title, lang = "en", description = "", sections }: MadeUp) => `<!DOCTYPE html>
<html dir="ltr" lang="${lang}"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${description}"></head><body id="phpbb">
<ul id="nav-main"><li><a href="./index.php">Index</a></li><li><a href="./memberlist.php">MoonlitOtter</a></li></ul>
${sections
	.map(
		(
			name,
			id,
		) => `<li class="row"><a href="./viewforum.php?f=${id + 1}" class="forumtitle">${name}</a>
<a href="./viewforum.php?f=${id + 1}&amp;mark=topics">Mark Foggy Compass read</a>
<a href="./viewtopic.php?p=9${id}">Marmor Parade is great</a></li>`,
	)
	.join("\n")}</body></html>`,
	SMF: ({ title, lang = "en", description = "", sections }: MadeUp) => `<!DOCTYPE html>
<html lang="${lang}"><head><title>${title}</title><meta name="description" content="${description}">
<script>var smf_scripturl = "https://kettle.example/index.php"; var fake = "<a href='?board=9.0'>Zorblax</a>";</script></head><body>
${sections
	.map(
		(
			name,
			id,
		) => `<a class="subject mobile_subject" href="https://kettle.example/index.php?board=${id + 1}.0" id="b${id}">
	${name}</a> <a href="https://kettle.example/index.php?topic=${id}.0">Marmor Parade</a>`,
	)
	.join("\n")}</body></html>`,
	XenForo: ({ title, lang = "en", description = "", sections }: MadeUp) => `<!DOCTYPE html>
<html id="XF" lang="${lang}" data-xf="2.3"><head><title>${title}</title>
<meta name="description" content="${description}"></head><body>
<nav><a href="/forums/">Forums</a><a href="/forums/-/index.rss">RSS</a></nav>
${sections
	.map(
		(
			name,
			id,
		) => `<h3 class="node-title"><a href="/forums/section-${id}.${id + 1}/">${name}</a></h3>
<a href="/threads/marmor-parade.${id}/">Marmor Parade</a>`,
	)
	.join("\n")}</body></html>`,
	Discourse: ({ title, lang = "en", description = "", sections }: MadeUp) => `<!DOCTYPE html>
<html lang="${lang}"><head><title>${title}</title><meta name="description" content="${description}">
<meta name="generator" content="Discourse 3.9.0"></head><body><noscript>
${sections
	.map(
		(name, id) => `<a href="/c/section-${id}/${id + 1}"><span>${name}</span></a>
<a href="/t/marmor-parade/${id}">Marmor Parade</a>`,
	)
	.join("\n")}</noscript></body></html>`,
};

function suggest(text: string, name: string | null = null): Promise<Suggestion> {
	return suggestScope({ url, text }, name, games, limits);
}

describe("sorting by purpose", () => {
	it.each<[string, keyof typeof software, MadeUp]>([
		[
			"English",
			"phpBB",
			{
				title: "Tin Lantern - Retro gaming boards",
				sections: ["News", "Home computers", "Arcade &amp; cabinets", "Handhelds", "Off-topic"],
			},
		],
		[
			"Japanese",
			"XenForo",
			{
				title: "月見レトロゲーム掲示板",
				lang: "ja",
				sections: ["お知らせ", "アーケード", "家庭用ゲーム機", "パズルゲーム", "雑談"],
			},
		],
		[
			"German",
			"phpBB",
			{
				title: "Blechlaterne",
				lang: "de",
				description: "Das Forum f&uuml;r Rollenspiele und ihre Spieler",
				sections: [
					"Ankündigungen",
					"PC-Rollenspiele",
					"Konsolen",
					"R&#228;tselspiele",
					"Sonstiges",
				],
			},
		],
		[
			"Spanish",
			"SMF",
			{
				title: "Farol de Lata: foro de juegos de estrategia",
				lang: "es",
				sections: ["Anuncios", "Estrategia por turnos", "Consolas", "Simulación", "Charla general"],
			},
		],
		[
			"Russian",
			"phpBB",
			{
				title: "Жестяной фонарь - форум ретро игр",
				lang: "ru",
				sections: ["Новости", "Консоли", "Стратегии", "Аркады", "Обо всём"],
			},
		],
		[
			"Arabic",
			"SMF",
			{
				title: "منتدى الفانوس للألعاب الاستراتيجية",
				lang: "ar",
				sections: ["الأخبار", "الاستراتيجية", "أجهزة الألعاب", "ألعاب السباقات", "نقاش عام"],
			},
		],
		[
			"Korean",
			"XenForo",
			{
				title: "양철등불 고전게임 카페",
				lang: "ko",
				sections: ["공지사항", "콘솔", "오락실", "퍼즐게임", "자유게시판"],
			},
		],
	])("takes a %s forum about a kind of game or device as multi-game", async (_, package_, page) => {
		const { scope, reason } = await suggest(software[package_](page));
		expect(reason).toMatchObject({ code: "purpose" });
		expect(scope).toBe("multi");
	});

	it.each([
		["Nordic gamers", "region"],
		["ドイツ語ゲーム掲示板", "language"],
		["Форум игроков Украины", "region"],
		["منتدى الألعاب العربية", "language"],
		["Mujeres y videojuegos", "audience"],
		["Speedrun games club", "play-style"],
	])("knows what %s is about", async (title, purpose) => {
		const { reason } = await suggest(
			software.phpBB({ title, sections: ["Consoles", "Strategy", "News"] }),
		);
		expect(reason).toEqual({ code: "purpose", purpose, sections: 2 });
	});

	it("is unclear when only the title says so, because that can be one game's slogan", async () => {
		const page = { title: "Tin Lantern, the MMORPG forum", sections: ["News", "Guilds", "Quests"] };
		expect(await suggest(software.phpBB(page))).toEqual({
			scope: "unclear",
			reason: { code: "purpose-only", purpose: "genre" },
		});
	});

	it("is unclear for a subject that has nothing to do with games", async () => {
		const page = { title: "Business strategy boards", sections: ["News", "Pricing", "Hiring"] };
		expect((await suggest(software.phpBB(page))).reason).toEqual({ code: "nothing-known" });
	});
});

describe("sorting by content", () => {
	it.each<[string, MadeUp]>([
		[
			"English",
			{ title: "Tin Lantern", sections: ["Kettle Quest", "Marmor Parade", "Zorblax guides"] },
		],
		[
			"Japanese",
			{ title: "月見亭", sections: ["茶釜クエスト攻略", "月影の歯車", "霧の羅針盤物語について"] },
		],
		[
			"German",
			{
				title: "Blechlaterne",
				sections: ["Kettle Quest - Hilfe", "Marmor Parade", "Zorblax", "Plauderecke"],
			},
		],
		[
			"Spanish",
			{
				title: "Farol",
				sections: ["Guías de Kettle Quest", "Marmor Parade", "Foggy Compass", "Dudas"],
			},
		],
		[
			"Russian",
			{
				title: "Фонарь",
				sections: ["Чайник судьбы", "Туманный компас: помощь", "Мраморный парад"],
			},
		],
		[
			"Arabic",
			{ title: "الفانوس", sections: ["مُغامرة الابريق", "بوصلة الضباب", "موكب الرخام", "نقاش عام"] },
		],
		[
			"Korean",
			{ title: "양철등불", sections: ["주전자 원정대 공략", "안개 나침반", "대리석 행진의 비밀"] },
		],
	])("takes several unrelated games in %s as multi-game", async (_, page) => {
		for (const build of Object.values(software)) {
			expect(await suggest(build(page))).toEqual({
				scope: "multi",
				reason: { code: "several-games", games: 3, sections: 3 },
			});
		}
	});

	it.each<[string, MadeUp, string]>([
		[
			"English",
			{
				title: "Tin Lantern",
				sections: ["Kettle Quest", "Kettle Quest II", "Kettle Quest: Ember Tide maps", "News"],
			},
			"Kettle Quest",
		],
		[
			"Japanese",
			{ title: "月見亭", sections: ["茶釜クエスト", "茶釜クエストⅡ", "茶釜クエスト攻略", "雑談"] },
			"茶釜クエスト",
		],
	])("counts a series as one game in %s", async (_, page, game) => {
		expect(await suggest(software.SMF(page))).toEqual({
			scope: "single",
			reason: { code: "one-game", game, sections: 3, of: 3 },
		});
	});

	it("takes one dominant game as single-game, even beside several others", async () => {
		const sections = ["maps", "mods", "guides", "trading", "help"].map((s) => `Kettle Quest ${s}`);
		const page = {
			title: "Tin Lantern",
			sections: [...sections, "Marmor Parade", "Foggy Compass"],
		};
		expect(await suggest(software.XenForo(page))).toEqual({
			scope: "single",
			reason: { code: "one-game", game: "Kettle Quest", sections: 5, of: 7 },
		});
	});

	it("is unclear when most sections are about something we don't know", async () => {
		const page = {
			title: "Tin Lantern",
			sections: ["Kettle Quest", "Whisper Den", "Copper Badger"],
		};
		expect(await suggest(software.phpBB(page))).toEqual({
			scope: "unclear",
			reason: { code: "few-games", games: 1 },
		});
	});
});

describe("a community named after a game", () => {
	it.each<[string, MadeUp]>([
		[
			"English",
			{
				title: "Kettle Quest II fan forum - Index page",
				sections: ["News", "Guides", "Off-topic"],
			},
		],
		["Japanese", { title: "茶釜クエスト掲示板", sections: ["お知らせ", "攻略", "雑談"] }],
		["German", { title: "Zorblax Gemeinschaft", sections: ["Neuigkeiten", "Fragen", "Sonstiges"] }],
		["Spanish", { title: "Comunidad de Kettle Quest", sections: ["Noticias", "Dudas", "Mercado"] }],
		[
			"Russian",
			{
				title: "Туманный Компас - русскоязычный форум",
				sections: ["Новости", "Вопросы", "Разное"],
			},
		],
		["Arabic", { title: "منتدى بوصلة الضباب", sections: ["أخبار", "أسئلة", "نقاش عام"] }],
		["Korean", { title: "주전자 원정대 팬카페", sections: ["공지사항", "공략", "자유게시판"] }],
	])("is single-game in %s", async (_, page) => {
		const { scope, reason } = await suggest(software.phpBB(page));
		expect(reason).toMatchObject({ code: "named-after-game" });
		expect(scope).toBe("single");
	});

	it("can be recognized by the name of the lead", async () => {
		const page = software.phpBB({ title: "Index page", sections: ["News", "Guides", "Off-topic"] });
		expect((await suggest(page, "Kettle Quest Haven")).scope).toBe("single");
		expect((await suggest(page)).reason).toEqual({ code: "general-sections" });
	});

	it("is unclear when its sections cover several games after all", async () => {
		const page = {
			title: "Kettle Quest forum",
			sections: ["Kettle Quest", "Marmor Parade", "Foggy Compass"],
		};
		expect(await suggest(software.phpBB(page))).toEqual({
			scope: "unclear",
			reason: { code: "game-but-several", game: "Kettle Quest", games: 3 },
		});
	});
});

describe("thin evidence", () => {
	it.each<[string, Array<string>]>([
		["English", ["News", "Introductions", "General discussion", "Off-Topic"]],
		["Japanese", ["お知らせ", "自己紹介", "雑談掲示板"]],
		["German", ["Ankündigungen", "Vorstellungen", "Plauderecke"]],
		["Spanish", ["Anuncios", "Presentaciones", "Charla general"]],
		["Russian", ["Новости и объявления", "Общение", "Барахолка"]],
		["Arabic", ["الأخبار والإعلانات", "الترحيب", "نقاش عام"]],
		["Korean", ["공지사항", "가입인사", "자유게시판"]],
	])("is unclear with only general sections in %s", async (_, sections) => {
		expect(await suggest(software.phpBB({ title: "~", sections }))).toEqual({
			scope: "unclear",
			reason: { code: "general-sections" },
		});
	});

	it.each([
		"",
		" ",
		"<html></html>",
		"not a page",
		"{}",
		"\0",
		software.phpBB({ title: "Kettle Quest", sections: [] }),
	])("is unclear for an empty page: %j", async (text) => {
		const { scope, reason } = await suggest(text, "Kettle Quest retro games");
		expect(scope).toBe("unclear");
		expect(reason.code).toBe("few-sections");
	});

	it("is unclear without limits", async () => {
		const text = software.phpBB({
			title: "Tin",
			sections: ["Kettle Quest", "Zorblax", "Foggy Compass"],
		});
		expect(await suggestScope({ url, text }, null, games, undefined)).toEqual({
			scope: "unclear",
			reason: { code: "no-limits" },
		});
	});
});

describe("reading a page", () => {
	it("uses the menu and headings of a page without forums", async () => {
		const text = `<title>Tin</title><svg><title>Zorblax</title></svg>
			<nav><a href="/a">Marmor Parade</a></nav><h2>Kettle Quest</h2><h3><a href="/b">Foggy Compass</a></h3>`;
		expect((await suggest(text)).scope).toBe("multi");
	});

	it("leaves out forums on other sites, sentences and repeated names", async () => {
		const { sections } = await readOutline({
			url,
			text: `<a href="https://other.example/viewforum.php?f=1">Zorblax</a>
				<a href="/viewforum.php?f=1">Kettle   Quest</a><a href="/viewforum.php?f=1">KETTLE QUEST</a>
				<a href="/viewforum.php?f=2">${"Marmor Parade ".repeat(20)}</a>
				<a href="/viewforum.php?f=3">42</a>`,
		});
		expect(sections).toEqual(["kettle quest"]);
	});

	it.each([
		["unclosed links", '<a href="/viewforum.php?f=1">Kettle Quest'.repeat(3000)],
		["deep nesting", `${"<div><nav>".repeat(20_000)}<a href="/viewforum.php?f=1">x`],
		["a cut-off tag", '<title>Tin</title><a href="/viewforum.php?f=1'],
		["bad entities", '<a href="/viewforum.php?f=1">&#x110000;&#99999999;&bogus;&#0;&</a>'],
		["a bad address", '<a href="https://[">x</a><a href="javascript:alert(1)?board=1">x</a>'],
		["a long address", `<a href="/viewforum.php?${"a&".repeat(50_000)}f=1">x</a>`],
		["a long title", `<title>${"retro ".repeat(50_000)}</title>`],
		[
			"many forums",
			Array.from(
				{ length: 20_000 },
				(_, id) => `<a href="/viewforum.php?f=${id}">Den ${id} x</a>`,
			).join(""),
		],
	])("survives %s", async (_, text) => {
		const { scope, reason } = await suggest(text);
		expect(scope).toBe("unclear");
		expect(JSON.stringify(reason).length).toBeLessThan(200);
	});

	it("never puts text from the page in the reason", async () => {
		const evil = "&lt;b&gt;MoonlitOtter&lt;/b&gt; <i>mail me</i>";
		const page = { title: `Kettle Quest ${evil}`, sections: [`Zorblax ${evil}`, "News", evil] };
		expect((await suggest(software.phpBB(page))).reason).toEqual({
			code: "named-after-game",
			game: "Kettle Quest",
		});
	});
});

describe("names of games", () => {
	it("count in a longer text only when they can't be everyday words", () => {
		expect(games.find("trip to zorblax and back")).toEqual([]);
		expect(games.find("zorblax guides")).toEqual(["Zorblax"]);
		expect(games.find("zorblax kettle quest ii")).toEqual(["Zorblax", "Kettle Quest II"]);
		expect(games.find("portal")).toEqual([]);
		expect(games.find("kettle quests")).toEqual([]);
	});

	it.each([
		["Kettle Quest", "Kettle Quest Tactics"],
		["Kettle Quest: Dawn", "Kettle Quest: Dusk"],
		["Kettle Quest 2 Embers", "Kettle Quest 3 Ashes"],
		["Copper Kettle Dawn", "Copper Kettle Dusk"],
		["Zorblax II", "Zorblax - The Return"],
		["茶釜クエスト2", "茶釜クエストⅤ"],
	])("belong to one series: %s and %s", (one, other) => {
		expect(isSameSeries(one, other)).toBe(true);
		expect(isSameSeries(other, one)).toBe(true);
	});

	it.each([
		["World of Kettles", "World of Lanterns"],
		["Tin 4 Tea", "Tin 5 Soup"],
		["The Last Kettle", "The Last Lantern"],
		["2048", "1942"],
		["茶釜クエスト", "月影の歯車"],
	])("belong to two series: %s and %s", (one, other) => {
		expect(isSameSeries(one, other)).toBe(false);
	});
});

describe("saving a suggestion", () => {
	const db = env.DB;
	const page = {
		url,
		text: software.phpBB({
			title: "Tin Lantern",
			sections: ["Kettle Quest", "Zorblax", "Foggy Compass"],
		}),
	};
	const details = {
		name: "Tin",
		summary: null,
		type: null,
		language: null,
		region: null,
		tags: [],
	};

	function save(text: string): Promise<D1Result> {
		return db.prepare("UPDATE candidates SET scope_reason = ? WHERE id = 1").bind(text).run();
	}

	function lead(): Promise<Record<string, string | null> | null> {
		return db.prepare("SELECT scope, scope_reason, decision FROM candidates WHERE id = 1").first();
	}

	async function suggestedAs(id: number, scope: string): Promise<void> {
		await db
			.prepare(
				"INSERT INTO candidates (id, name, source_id, found_from, scope, scope_reason) VALUES (?, ?, 1, 9, ?, ?)",
			)
			.bind(id, `Lead ${id}`, scope, '{"code":"unreadable"}')
			.run();
	}

	async function undoLatest(): Promise<void> {
		const id = await db.prepare("SELECT max(id) AS id FROM decisions").first<number>("id");
		expect(await undo(db, id ?? 0)).toBe(true);
	}

	beforeAll(async () => {
		await applyD1Migrations(db, inject("migrations"));
	});

	beforeEach(async () => {
		const tables = [
			"looks",
			"decisions",
			"candidates",
			"mentions",
			"detail_sources",
			"communities",
			"sources",
			"settings",
			"games",
		];
		await db.batch([
			...tables.map((table) => db.prepare(`DELETE FROM ${table}`)),
			db.prepare("INSERT INTO sources (id, name, can_display) VALUES (1, 'Mentions', 1)"),
			db.prepare(
				"INSERT INTO communities (id, url, url_key, name, evidence) VALUES (9, 'https://harbor.example/', 'harbor.example', 'Harbor', 'measured')",
			),
			db.prepare(
				"INSERT INTO candidates (id, url, url_key, source_id) VALUES (1, 'https://tin.example/', 'tin.example', 1)",
			),
			...gameList.map((name) => db.prepare("INSERT INTO games (name) VALUES (?)").bind(name)),
			...Object.entries(limits).map(([name, value]) =>
				db.prepare("INSERT INTO settings VALUES (?, ?)").bind(name, value),
			),
		]);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("keeps the lead waiting, whatever it suggests, and opens no page", async () => {
		const fetched = vi.spyOn(globalThis, "fetch");
		await sortFetchedLead(db, await loadSorting(db), 1, page);
		expect(await lead()).toEqual({
			scope: "multi",
			scope_reason: '{"code":"several-games","games":3,"sections":3}',
			decision: "pending",
		});
		expect(fetched).not.toHaveBeenCalled();
	});

	it("leaves a decided or unknown lead alone", async () => {
		const sorting = await loadSorting(db);
		await turnDown(db, 1, "rejected");
		expect(await sortFetchedLead(db, sorting, 1, page)).toBeUndefined();
		expect(await sortFetchedLead(db, sorting, 77, page)).toBeUndefined();
		expect(await lead()).toMatchObject({ scope: "unclear", scope_reason: null });
	});

	it.each([
		...Object.keys(limits).map((name) => [`DELETE FROM settings WHERE name = '${name}'`]),
		["UPDATE settings SET value = 0.5 WHERE name = 'sorting_min_sections'"],
		["UPDATE settings SET value = 101 WHERE name = 'sorting_dominant_percent'"],
		["UPDATE settings SET value = 1 WHERE name = 'sorting_min_games'"],
	])("makes everything unclear after %s", async (sql) => {
		const log = vi.spyOn(console, "error").mockReturnValue();
		await db.prepare(sql).run();
		const suggestion = await sortFetchedLead(db, await loadSorting(db), 1, page);
		expect(suggestion).toEqual({ scope: "unclear", reason: { code: "no-limits" } });
		expect(log).toHaveBeenCalledOnce();
		expect(await lead()).toMatchObject({ scope: "unclear", decision: "pending" });
	});

	it("keeps the suggestion with the decision, also after undoing and sorting again", async () => {
		const sorting = await loadSorting(db);
		await sortFetchedLead(db, sorting, 1, page);
		await list(db, [{ id: 1, visit: false, details }], "parked");
		await undoLatest();
		await sortFetchedLead(db, { ...sorting, limits: undefined }, 1, page);
		await list(db, [{ id: 1, visit: false, details }], "approved");
		const { results } = await db
			.prepare("SELECT decision, suggested FROM decisions ORDER BY id")
			.all();
		expect(results).toEqual([
			{ decision: "parked", suggested: "multi" },
			{ decision: "undone", suggested: null },
			{ decision: "approved", suggested: "unclear" },
		]);
		expect(await countAgreement(db)).toEqual([{ suggested: "unclear", approved: 1, parked: 0 }]);
	});

	it("measures agreement by decisions about scope that still stand", async () => {
		await Promise.all(
			["multi", "multi", "multi", "single", "single", "unclear", "multi", "single", "multi"].map(
				(scope, index) => suggestedAs(index + 10, scope),
			),
		);
		await list(db, [{ id: 10, visit: false, details }], "approved");
		await list(db, [{ id: 11, visit: false, details }], "approved");
		await list(db, [{ id: 12, visit: false, details }], "parked");
		await list(db, [{ id: 13, visit: false, details }], "parked");
		await list(db, [{ id: 14, visit: false, details }], "approved");
		await list(db, [{ id: 15, visit: false, details }], "parked");
		await turnDown(db, 16, "rejected");
		await turnDown(db, 17, "adult");
		await list(db, [{ id: 18, visit: false, details }], "approved");
		await undoLatest();
		// Never sorted, so there is nothing to compare.
		await list(db, [{ id: 1, visit: false, details }], "approved");
		expect(await countAgreement(db)).toEqual([
			{ suggested: "multi", approved: 2, parked: 1 },
			{ suggested: "single", approved: 1, parked: 1 },
			{ suggested: "unclear", approved: 0, parked: 1 },
		]);
	});

	it("only stores a reason that can be read back", async () => {
		const reason: Reason = { code: "named-after-game", game: '"'.repeat(80) };
		await expect(save(JSON.stringify(reason))).resolves.toBeDefined();
		await expect(save("because")).rejects.toThrow("CHECK");
	});
});
