import { env } from "cloudflare:workers";
import type {
	BoardSettings,
	DetailSettings,
	Settings,
	StatusSettings,
	VisitorSettings,
} from "../src/settings.ts";

/** Obviously made up. The real values are private and must never be copied here. */
export const madeUpSettings: Settings = {
	crawler_enabled: 1,
	crawler_checks_per_day: 111,
	crawler_sites_at_once: 2,
	crawler_site_gap_seconds: 77,
	crawler_timeout_seconds: 5,
	crawler_max_page_kilobytes: 22,
	crawler_lively_within_days: 3,
	crawler_quiet_within_days: 33,
	crawler_lively_every_days: 2,
	crawler_quiet_every_days: 11,
	crawler_dormant_every_days: 44,
	history_daily_for_days: 55,
};

export const madeUpVisitorSettings: VisitorSettings = {
	visitor_checks_enabled: 1,
	visitor_daily_allowance: 14,
	visitor_pass_allowance: 7,
	visitor_extra_allowance: 4,
	visitor_list_cost: 3,
	visitor_pass_hours: 5,
	visitor_pages_per_list: 2,
	visitor_free_allowance: 5,
};

/** Obviously made up too. */
export const madeUpStatusSettings: StatusSettings = {
	status_checked_within_days: 77,
	status_active_within_days: 44,
	status_dormant_after_days: 111,
	status_archived_after_days: 555,
	status_growing_percent: 33,
	status_growing_posts: 22,
	status_steady_weeks: 5,
};

/** Obviously made up too. */
export const madeUpBoardSettings: BoardSettings = {
	board_places: 4,
	board_min_ranked: 2,
	board_min_posts: 22,
	board_liveliness_posts_weight: 1,
	board_liveliness_intensity_weight: 1,
	board_liveliness_steadiness_weight: 1,
	board_gems_intensity_weight: 1,
	board_gems_steadiness_weight: 1,
	board_gems_most_members: 111,
	board_gems_most_reach: 2,
	board_growing_start_posts: 33,
	board_jump_percent: 444,
	board_jump_posts: 222,
};

export async function saveSettings(
	settings: Settings | StatusSettings | DetailSettings | BoardSettings | Record<string, number>,
): Promise<void> {
	await env.DB.batch(
		Object.entries(settings).map(([name, value]) =>
			env.DB.prepare(
				"INSERT INTO settings VALUES (?1, ?2) ON CONFLICT DO UPDATE SET value = ?2",
			).bind(name, value),
		),
	);
}

export const phpbbPage = (statistics: string, extra = ""): string => `<!DOCTYPE html>
<html lang="en-gb"><head><title>Tin Lantern Boards</title>
<link rel="alternate" type="application/atom+xml" href="/app.php/feed?sid=1">
<link rel="alternate" type="application/atom+xml" href="/app.php/feed/topics">
</head><body id="phpbb" class="section-index">
<a href="./viewforum.php?f=2">Old consoles</a> ${extra}
<div class="stat-block online-list"><h3>Who is online</h3>
<p>In total there are <strong>7</strong> users online<br>Registered users: <strong>MoonlitOtter</strong></p></div>
${statistics}
<footer>Powered by phpBB® Forum Software © phpBB Limited</footer></body></html>`;

export const phpbbStatistics = `<div class="stat-block statistics"><h3>Statistics</h3>
<p>Total posts <strong>54321</strong> &bull; Total topics <strong>987</strong> &bull; Total members <strong>65</strong>
&bull; Our newest member <strong><a href="./memberlist.php">CopperBadger</a></strong></p></div>`;

export const smfPage = (line: string): string => `<!DOCTYPE html>
<html><head><title>Kettle Quest Club</title>
<script>var smf_theme_url = "https://kettle.example/Themes"; var smf_scripturl = "https://kettle.example/index.php";</script>
<link rel="alternate" type="application/rss+xml" href="https://kettle.example/index.php?action=.xml;type=rss2">
</head><body><div id="info_center"><p class="inline">${line}</p>
<p class="inline">Online: 12 Guests, 3 Users: VelvetTurnip</p></div></body></html>`;

export const xenforoPage = (statistics: string): string => `<!DOCTYPE html>
<html id="XF" lang="de-DE" data-xf="2.3"><head><title>Marmor Parade</title>
<link rel="alternate" type="application/rss+xml" href="/forums/-/index.rss"></head>
<body><time class="u-dt" datetime="2027-05-03T10:00:00+0200">Montag</time>${statistics}</body></html>`;

/** The front page of a XenForo site that shows articles in place of its forums. */
export const xenforoPortal = `<!DOCTYPE html>
<html id="XF" lang="de-DE" data-xf="2.3"><head><title>Marmor Parade</title></head>
<body><a href="/forums/">Foren</a><a href="/forums/marmor.5/">Marmor</a>
<article><time datetime="2027-05-09T10:00:00+0200">Ein Artikel</time></article></body></html>`;

export const ipBoardPage = (statistics: string): string => `<!DOCTYPE html>
<html xml:lang="en" lang="en"><head><title>Plaster Moat Forums</title>
<script>ipb.vars['board_url'] = 'https://plaster.example';</script></head><body>
<abbr class="published" title="2027-05-03T08:00:00+00:00">May 03 2027 08:00 AM</abbr>
<abbr class="published" title="2027-05-01T08:00:00+00:00">May 01 2027 08:00 AM</abbr>
<div id='board_statistics' class='statistics'><div id='stats'><dl>${statistics}</dl></div></div></body></html>`;

/** What the pages of both have in common. Everything else on them is filled in by scripts. */
export const lemmyPage = `<!DOCTYPE html><html lang="en"><head><title>Teapots - Moss</title>
<script nonce="0f0f">window.isoData = {"path":"/c/:name"}</script>
<script>window.lemmyConfig = {}</script></head><body><div id="root"></div></body></html>`;

export const mastodonPage = `<!DOCTYPE html><html lang="en"><head><title>Brass</title></head>
<body class="app-body"><div class="notranslate app-holder" data-props="{}" id="mastodon"></div></body></html>`;

export const discoursePage = `<!DOCTYPE html><html lang="en"><head><title>Foggy Compass</title>
<meta name="generator" content="Discourse 3.9.0 - https://github.com/discourse/discourse version 0f0f">
</head><body></body></html>`;

/** Obviously made up too. */
export const madeUpDetailSettings: DetailSettings = {
	details_points_address: 9,
	details_points_type: 8,
	details_points_language: 7,
	details_points_region: 6,
	details_points_activity: 5,
	details_points_summary: 4,
	details_points_games: 3,
	details_points_links: 2,
	details_points_founded: 1,
	details_fresh_days: 700,
	details_activity_days: 70,
	details_retry_days: 7,
	details_tries: 2,
	details_rest_days: 77,
	details_language_words: 4,
};
