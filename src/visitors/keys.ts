import { SettingsError } from "../settings.ts";

/**
 * Both come from the Turnstile widget and are stored as secrets in Cloudflare. They are not
 * declared in cloudflare.config.ts, because a declared secret has to exist before every deployment.
 */
export interface TurnstileKeys {
	siteKey: string;
	secretKey: string;
}

export function readKeys(env: Env): TurnstileKeys {
	const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secretKey } = env as Env & {
		TURNSTILE_SITE_KEY?: string;
		TURNSTILE_SECRET_KEY?: string;
	};
	if (!siteKey || !secretKey) {
		throw new SettingsError(
			`The secret ${siteKey ? "TURNSTILE_SECRET_KEY" : "TURNSTILE_SITE_KEY"} is missing`,
		);
	}
	return { siteKey, secretKey };
}

/**
 * What the addresses of badges are signed with, or nothing when it is missing. Badges work without
 * the visitor check, so that isn't an error. A new key makes every badge out there a plain one.
 */
export function readBadgeKey(env: Env): string | undefined {
	return (env as Env & { TURNSTILE_SECRET_KEY?: string }).TURNSTILE_SECRET_KEY || undefined;
}
