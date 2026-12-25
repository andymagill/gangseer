import { SettingsError } from "../settings.ts";

/**
 * Both come from the Turnstile widget and are stored as secrets in Cloudflare. They are not
 * declared in cloudflare.config.ts, because a declared secret has to exist before every deployment.
 */
export interface TurnstileKeys {
	siteKey: string;
	secretKey: string;
}

interface KeyEnv {
	TURNSTILE_SITE_KEY?: string;
	TURNSTILE_SECRET_KEY?: string;
	/** Only in local development and previews, which don't get the live keys. */
	TURNSTILE_TEST_SITE_KEY?: string;
	TURNSTILE_TEST_SECRET_KEY?: string;
}

/** The live keys always win, so test keys can't weaken the check on the live site. */
export function readKeys(env: KeyEnv): TurnstileKeys {
	if (!env.TURNSTILE_SITE_KEY && !env.TURNSTILE_SECRET_KEY) {
		const { TURNSTILE_TEST_SITE_KEY: siteKey, TURNSTILE_TEST_SECRET_KEY: secretKey } = env;
		if (siteKey && secretKey) {
			return { siteKey, secretKey };
		}
	}
	const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secretKey } = env;
	if (!siteKey || !secretKey) {
		throw new SettingsError(
			`The secret ${siteKey ? "TURNSTILE_SECRET_KEY" : "TURNSTILE_SITE_KEY"} is missing`,
		);
	}
	return { siteKey, secretKey };
}
