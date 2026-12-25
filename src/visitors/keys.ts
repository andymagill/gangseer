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
