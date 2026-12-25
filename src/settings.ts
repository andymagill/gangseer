interface Rule {
	min: number;
	max?: number;
}

/** Every setting the code reads, with the values that make sense. The values in use are private. */
const rules = {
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

type SettingName = keyof typeof rules;
export type Settings = Record<SettingName, number>;

/** Names the setting that is wrong, but never a value, because error messages can end up in public. */
export class SettingsError extends Error {
	override name = "SettingsError";
}

function check(name: SettingName, value: number | undefined): number {
	const rule: Rule = rules[name];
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
	const read = (name: SettingName): number => check(name, values.get(name));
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

/** Limits that protect the forms from floods. These are private too. */
type FormLimit = "submissions_waiting" | "removals_per_day";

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
