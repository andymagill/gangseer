interface Rule {
	min: number;
	max?: number;
}

// Every setting the code reads, with the values that make sense. The values in use are private.

const crawlerRules = {
	crawler_enabled: { min: 0, max: 1 },
	crawler_checks_per_day: { min: 1 },
	crawler_sites_at_once: { min: 1, max: 6 },
	// The crawler rules in docs/spec.md promise at least 10 seconds.
	crawler_site_gap_seconds: { min: 10 },
	crawler_timeout_seconds: { min: 1, max: 60 },
	crawler_max_page_kilobytes: { min: 1, max: 10_000 },
	crawler_lively_within_days: { min: 1 },
	crawler_quiet_within_days: { min: 1 },
	crawler_lively_every_days: { min: 1 },
	crawler_quiet_every_days: { min: 1 },
	crawler_dormant_every_days: { min: 1 },
	history_daily_for_days: { min: 30 },
} satisfies Record<string, Rule>;

const visitorRules = {
	visitor_checks_enabled: { min: 0, max: 1 },
	visitor_daily_allowance: { min: 1 },
	visitor_pass_allowance: { min: 1 },
	visitor_extra_allowance: { min: 1 },
	visitor_list_cost: { min: 1 },
	// Counters are deleted when a pass ends, and docs/spec.md promises that this happens daily.
	visitor_pass_hours: { min: 1, max: 24 },
	visitor_pages_per_list: { min: 1 },
	// For people who can't pass the check. 0 offers no way around it.
	visitor_free_allowance: { min: 0 },
} satisfies Record<string, Rule>;

type SettingName = keyof typeof crawlerRules;
export type Settings = Record<SettingName, number>;
export type VisitorSettings = Record<keyof typeof visitorRules, number>;

/** What tells one status from another. The crawler works without these. */
const statusRules = {
	status_checked_within_days: { min: 1 },
	status_active_within_days: { min: 1 },
	status_dormant_after_days: { min: 1 },
	status_archived_after_days: { min: 2 },
	status_growing_percent: { min: 1 },
	status_growing_posts: { min: 1 },
	// The signals cover eight weeks.
	status_steady_weeks: { min: 1, max: 8 },
} satisfies Record<string, Rule>;

export type StatusSettings = Record<keyof typeof statusRules, number>;

/** What a complete listing is, and how often to look for what it lacks. The crawler works without. */
const detailRules = {
	details_points_address: { min: 0 },
	details_points_type: { min: 0 },
	details_points_language: { min: 0 },
	details_points_region: { min: 0 },
	details_points_activity: { min: 0 },
	details_points_summary: { min: 0 },
	details_points_games: { min: 0 },
	details_points_links: { min: 0 },
	details_points_founded: { min: 0 },
	details_fresh_days: { min: 1 },
	details_activity_days: { min: 1 },
	details_retry_days: { min: 1 },
	details_tries: { min: 1 },
	details_rest_days: { min: 1 },
	// Each list in src/details/language.ts has this many words.
	details_language_words: { min: 1, max: 14 },
} satisfies Record<string, Rule>;

export type DetailSettings = Record<keyof typeof detailRules, number>;

/** Names the setting that is wrong, but never a value, because error messages can end up in public. */
export class SettingsError extends Error {
	override name = "SettingsError";
}

function check(name: string, rule: Rule, value: number | undefined): number {
	if (value === undefined) {
		throw new SettingsError(`The setting ${name} is missing`);
	}
	if (!Number.isInteger(value) || value < rule.min || value > (rule.max ?? Infinity)) {
		throw new SettingsError(
			rule.max === undefined
				? `The setting ${name} must be a whole number of at least ${rule.min}`
				: `The setting ${name} must be a whole number from ${rule.min} to ${rule.max}`,
		);
	}
	return value;
}

async function readAll(db: D1Database): Promise<Map<string, number>> {
	const { results } = await db
		.prepare("SELECT name, value FROM settings")
		.all<{ name: string; value: number }>();
	return new Map(results.map(({ name, value }) => [name, value]));
}

function checkAll(values: Map<string, number>): Settings {
	const read = (name: SettingName): number => check(name, crawlerRules[name], values.get(name));
	return {
		crawler_enabled: read("crawler_enabled"),
		crawler_checks_per_day: read("crawler_checks_per_day"),
		crawler_sites_at_once: read("crawler_sites_at_once"),
		crawler_site_gap_seconds: read("crawler_site_gap_seconds"),
		crawler_timeout_seconds: read("crawler_timeout_seconds"),
		crawler_max_page_kilobytes: read("crawler_max_page_kilobytes"),
		crawler_lively_within_days: read("crawler_lively_within_days"),
		crawler_quiet_within_days: read("crawler_quiet_within_days"),
		crawler_lively_every_days: read("crawler_lively_every_days"),
		crawler_quiet_every_days: read("crawler_quiet_every_days"),
		crawler_dormant_every_days: read("crawler_dormant_every_days"),
		history_daily_for_days: read("history_daily_for_days"),
	};
}

export async function readSettings(db: D1Database): Promise<Settings> {
	return checkAll(await readAll(db));
}

/**
 * The settings, or nothing while the crawler is off. It is off until it is switched on, so a
 * database without any settings is not an error here.
 */
export async function readCrawlerSettings(db: D1Database): Promise<Settings | undefined> {
	const values = await readAll(db);
	return (values.get("crawler_enabled") ?? 0) === 0 ? undefined : checkAll(values);
}

/** The settings for the visitor check, or nothing while it is off. It works like the crawler's. */
export async function readVisitorSettings(db: D1Database): Promise<VisitorSettings | undefined> {
	const values = await readAll(db);
	if ((values.get("visitor_checks_enabled") ?? 0) === 0) {
		return undefined;
	}
	const read = (name: keyof VisitorSettings): number =>
		check(name, visitorRules[name], values.get(name));
	const settings: VisitorSettings = {
		visitor_checks_enabled: read("visitor_checks_enabled"),
		visitor_daily_allowance: read("visitor_daily_allowance"),
		visitor_pass_allowance: read("visitor_pass_allowance"),
		visitor_extra_allowance: read("visitor_extra_allowance"),
		visitor_list_cost: read("visitor_list_cost"),
		visitor_pass_hours: read("visitor_pass_hours"),
		visitor_pages_per_list: read("visitor_pages_per_list"),
		visitor_free_allowance: read("visitor_free_allowance"),
	};
	// Otherwise a new pass could be too small to open the list, and the check would never end.
	for (const name of ["visitor_pass_allowance", "visitor_extra_allowance"] as const) {
		if (settings.visitor_list_cost > settings[name]) {
			throw new SettingsError(`The setting visitor_list_cost must not be larger than ${name}`);
		}
	}
	return settings;
}

/** Nothing when a setting is missing or makes no sense. Then no status is known. */
export async function readStatusSettings(db: D1Database): Promise<StatusSettings | undefined> {
	const values = await readAll(db);
	const read = (name: keyof StatusSettings): number =>
		check(name, statusRules[name], values.get(name));
	try {
		const settings = {
			status_checked_within_days: read("status_checked_within_days"),
			status_active_within_days: read("status_active_within_days"),
			status_dormant_after_days: read("status_dormant_after_days"),
			status_archived_after_days: read("status_archived_after_days"),
			status_growing_percent: read("status_growing_percent"),
			status_growing_posts: read("status_growing_posts"),
			status_steady_weeks: read("status_steady_weeks"),
		};
		if (settings.status_active_within_days >= settings.status_dormant_after_days) {
			throw new SettingsError(
				"The setting status_active_within_days must be less than status_dormant_after_days",
			);
		}
		if (settings.status_archived_after_days <= settings.status_dormant_after_days) {
			throw new SettingsError(
				"The setting status_archived_after_days must be more than status_dormant_after_days",
			);
		}
		return settings;
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** Nothing when a setting is missing or makes no sense. Then no details are filled in. */
export async function readDetailSettings(db: D1Database): Promise<DetailSettings | undefined> {
	const values = await readAll(db);
	const read = (name: keyof DetailSettings): number =>
		check(name, detailRules[name], values.get(name));
	try {
		return {
			details_points_address: read("details_points_address"),
			details_points_type: read("details_points_type"),
			details_points_language: read("details_points_language"),
			details_points_region: read("details_points_region"),
			details_points_activity: read("details_points_activity"),
			details_points_summary: read("details_points_summary"),
			details_points_games: read("details_points_games"),
			details_points_links: read("details_points_links"),
			details_points_founded: read("details_points_founded"),
			details_fresh_days: read("details_fresh_days"),
			details_activity_days: read("details_activity_days"),
			details_retry_days: read("details_retry_days"),
			details_tries: read("details_tries"),
			details_rest_days: read("details_rest_days"),
			details_language_words: read("details_language_words"),
		};
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** What the filter calls too little activity. src/discovery/verdict.ts applies it. */
const filterRules = {
	filter_active_within_days: { min: 1 },
	filter_min_active: { min: 1 },
	filter_event_within_days: { min: 1 },
	// At least 1, because some of what is filtered always has to go to a person.
	filter_check_percent: { min: 1, max: 100 },
} satisfies Record<string, Rule>;

export type FilterSettings = Record<keyof typeof filterRules, number> & {
	/** Whether finds may leave the queue. Without it, verdicts are only recorded. */
	isOn: boolean;
};

/** Nothing when a threshold is missing or makes no sense. Then no find is judged or filtered. */
export async function readFilterSettings(db: D1Database): Promise<FilterSettings | undefined> {
	const values = await readAll(db);
	const read = (name: keyof typeof filterRules): number =>
		check(name, filterRules[name], values.get(name));
	try {
		return {
			filter_active_within_days: read("filter_active_within_days"),
			filter_min_active: read("filter_min_active"),
			filter_event_within_days: read("filter_event_within_days"),
			filter_check_percent: read("filter_check_percent"),
			isOn: values.get("filter_enabled") === 1,
		};
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** Which tags the list points out. src/communities/highlights.ts applies it. */
const highlightRules = {
	highlight_days: { min: 1 },
	highlight_places: { min: 2 },
	// At least 1, because some places always go to tags that get few visits.
	highlight_quiet_places: { min: 1 },
	highlight_min_listings: { min: 1 },
	highlight_listings_weight: { min: 0 },
	highlight_visits_weight: { min: 0 },
} satisfies Record<string, Rule>;

export type HighlightSettings = Record<keyof typeof highlightRules, number>;

/** Nothing while it is off, or when a setting is missing or makes no sense. */
export async function readHighlightSettings(
	db: D1Database,
): Promise<HighlightSettings | undefined> {
	const values = await readAll(db);
	if ((values.get("highlight_places") ?? 0) === 0) {
		return undefined;
	}
	const read = (name: keyof HighlightSettings): number =>
		check(name, highlightRules[name], values.get(name));
	try {
		const settings = {
			highlight_days: read("highlight_days"),
			highlight_places: read("highlight_places"),
			highlight_quiet_places: read("highlight_quiet_places"),
			highlight_min_listings: read("highlight_min_listings"),
			highlight_listings_weight: read("highlight_listings_weight"),
			highlight_visits_weight: read("highlight_visits_weight"),
		};
		if (settings.highlight_quiet_places > settings.highlight_places) {
			throw new SettingsError(
				"The setting highlight_quiet_places must not be larger than highlight_places",
			);
		}
		return settings;
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** What the leaderboards rank by. src/boards/score.ts and src/boards/jumps.ts apply it. */
const boardRules = {
	// A board shows as many communities as one page of the list, at most.
	board_places: { min: 1, max: 25 },
	board_min_ranked: { min: 2 },
	board_min_posts: { min: 1 },
	board_liveliness_posts_weight: { min: 0 },
	board_liveliness_intensity_weight: { min: 0 },
	board_liveliness_steadiness_weight: { min: 0 },
	board_gems_intensity_weight: { min: 0 },
	board_gems_steadiness_weight: { min: 0 },
	board_gems_most_members: { min: 1 },
	board_gems_most_reach: { min: 0 },
	board_growing_start_posts: { min: 1 },
	board_jump_percent: { min: 1 },
	board_jump_posts: { min: 1 },
} satisfies Record<string, Rule>;

export type BoardSettings = Record<keyof typeof boardRules, number>;

/** Nothing while they are off, or when a setting is missing or makes no sense. */
export async function readBoardSettings(db: D1Database): Promise<BoardSettings | undefined> {
	const values = await readAll(db);
	if ((values.get("board_places") ?? 0) === 0) {
		return undefined;
	}
	const read = (name: keyof BoardSettings): number =>
		check(name, boardRules[name], values.get(name));
	try {
		const settings = {
			board_places: read("board_places"),
			board_min_ranked: read("board_min_ranked"),
			board_min_posts: read("board_min_posts"),
			board_liveliness_posts_weight: read("board_liveliness_posts_weight"),
			board_liveliness_intensity_weight: read("board_liveliness_intensity_weight"),
			board_liveliness_steadiness_weight: read("board_liveliness_steadiness_weight"),
			board_gems_intensity_weight: read("board_gems_intensity_weight"),
			board_gems_steadiness_weight: read("board_gems_steadiness_weight"),
			board_gems_most_members: read("board_gems_most_members"),
			board_gems_most_reach: read("board_gems_most_reach"),
			board_growing_start_posts: read("board_growing_start_posts"),
			board_jump_percent: read("board_jump_percent"),
			board_jump_posts: read("board_jump_posts"),
		};
		if (settings.board_gems_intensity_weight + settings.board_gems_steadiness_weight === 0) {
			throw new SettingsError("One of the settings that start with board_gems_ needs a weight");
		}
		if (
			settings.board_liveliness_posts_weight +
				settings.board_liveliness_intensity_weight +
				settings.board_liveliness_steadiness_weight ===
			0
		) {
			throw new SettingsError(
				"One of the settings that start with board_liveliness_ needs a weight",
			);
		}
		return settings;
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** How the loop in src/discovery/loop.ts chooses among lanes. */
const discoveryRules = {
	discovery_recent_weeks: { min: 1 },
	// What every lane starts with, as if it had already spent and found this much.
	discovery_start_requests: { min: 1 },
	discovery_start_listed: { min: 0 },
	discovery_start_second_hand: { min: 0 },
	discovery_credit_listed: { min: 0 },
	discovery_credit_second_hand: { min: 0 },
	// At least 1, because some places always go to lanes that were never tried.
	discovery_untried_percent: { min: 1, max: 100 },
	discovery_rare_percent: { min: 0 },
	discovery_slow_requests: { min: 1 },
	discovery_slow_times: { min: 1 },
	discovery_variations_per_day: { min: 0 },
	discovery_most_waiting: { min: 1 },
} satisfies Record<string, Rule>;

export type DiscoverySettings = Record<keyof typeof discoveryRules, number>;

/**
 * Nothing while the loop is off, which it is without `discovery_recent_weeks`, or when a setting is
 * missing or makes no sense. Then the lanes tried least recently go first.
 */
export async function readDiscoverySettings(
	db: D1Database,
): Promise<DiscoverySettings | undefined> {
	const values = await readAll(db);
	if (!values.has("discovery_recent_weeks")) {
		return undefined;
	}
	const read = (name: keyof DiscoverySettings): number =>
		check(name, discoveryRules[name], values.get(name));
	try {
		return {
			discovery_recent_weeks: read("discovery_recent_weeks"),
			discovery_start_requests: read("discovery_start_requests"),
			discovery_start_listed: read("discovery_start_listed"),
			discovery_start_second_hand: read("discovery_start_second_hand"),
			discovery_credit_listed: read("discovery_credit_listed"),
			discovery_credit_second_hand: read("discovery_credit_second_hand"),
			discovery_untried_percent: read("discovery_untried_percent"),
			discovery_rare_percent: read("discovery_rare_percent"),
			discovery_slow_requests: read("discovery_slow_requests"),
			discovery_slow_times: read("discovery_slow_times"),
			discovery_variations_per_day: read("discovery_variations_per_day"),
			discovery_most_waiting: read("discovery_most_waiting"),
		};
	} catch (error) {
		if (!(error instanceof SettingsError)) {
			throw error;
		}
		console.error(error.message);
		return undefined;
	}
}

/** Limits that protect the forms from floods. These are private too. */
type FormLimit = "submissions_waiting" | "reports_waiting";

/** Zero when the limit is missing or makes no sense, which is the careful choice for both forms. */
export async function readFormLimit(db: D1Database, name: FormLimit): Promise<number> {
	const value = await db
		.prepare("SELECT value FROM settings WHERE name = ?")
		.bind(name)
		.first<number>("value");
	if (value === null || !Number.isInteger(value) || value < 0) {
		console.error(`The setting ${name} must be a whole number of at least 0`);
		return 0;
	}
	return value;
}

/** How much of a kind of work to start in a day. Zero, which is off, until the setting is right. */
export async function readDailyLimit(db: D1Database, name: string): Promise<number> {
	const value =
		(await db
			.prepare("SELECT value FROM settings WHERE name = ?")
			.bind(name)
			.first<number>("value")) ?? 0;
	if (!Number.isInteger(value) || value < 0) {
		console.error(`The setting ${name} must be a whole number of at least 0`);
		return 0;
	}
	return value;
}
