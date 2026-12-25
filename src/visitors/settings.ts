import type { VisitorSettings } from "../settings.ts";
import { readVisitorSettings } from "../settings.ts";

const keepMs = 60_000;

let kept: { at: number; settings: VisitorSettings | undefined } | undefined;

/** The settings, or nothing while the check is off. A change takes up to a minute to apply. */
export async function currentVisitorSettings(db: D1Database): Promise<VisitorSettings | undefined> {
	const now = Date.now();
	if (kept === undefined || now - kept.at >= keepMs) {
		kept = { at: now, settings: await readVisitorSettings(db) };
	}
	return kept.settings;
}
