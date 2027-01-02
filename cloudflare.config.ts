import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// A made-up ID for the local database, because cf only accepts IDs.
// The db:migrate and db:sample scripts in package.json use the same one.
const localDatabaseId = "7d3a1c52-6f0e-4b8a-9c41-2e5b8f90a6d7";

// An ID is not a key: reaching the database still needs access to the Cloudflare account.
// The db:migrate:live script uses the same one.
const liveDatabaseId = "285ddf3c-a716-467e-ab51-5dc0c69263aa";

// Cloudflare's public test keys, which always pass. The live keys are secrets in Cloudflare, and
// src/visitors/keys.ts says why they are not declared here.
const testKeys = {
	TURNSTILE_SITE_KEY: bindings.text("1x00000000000000000000AA"),
	TURNSTILE_SECRET_KEY: bindings.text("1x0000000000000000000000000000000AA"),
};

// Opens the review queue on your own computer. The live key is a secret in Cloudflare, and
// src/review/session.ts says why it isn't declared here.
const localReviewKey: string = "made-up-review-key-for-local-use-only";

export default defineConfig(({ isPreview, mode }) => ({
	worker: {
		name: "gangseer",
		compatibilityDate: "2026-12-17",
		entrypoint,
		// Keeps our own error messages, but no log of each request, because that holds the visitor's IP
		// address. The Metrics tab in the dashboard shows processing times without it.
		observability: { logs: { enabled: true, invocationLogs: false } },
		exports: {
			// Caches follow the Cache-Control header of each response. The default entrypoint has none,
			// because it checks visitors, and a cached page would skip the check.
			default: exports.worker({ cache: { enabled: false } }),
			CommunityNames: exports.worker({ cache: { enabled: true } }),
			CommunityPages: exports.worker({ cache: { enabled: true } }),
			FilterOptions: exports.worker({ cache: { enabled: true } }),
			BadgeWords: exports.worker({ cache: { enabled: true } }),
			StartTags: exports.worker({ cache: { enabled: true } }),
			Crawler: exports.durableObject({ storage: "sqlite" }),
			Allowance: exports.durableObject({ storage: "sqlite" }),
		},
		// Wakes the crawler, which does nothing until it is switched on in the settings.
		// Previews share the live database, so they must never crawl.
		triggers: isPreview ? [] : [triggers.scheduled({ schedule: "17,30 * * * *" })],
		env: {
			// No name here. Cloudflare doesn't report one back, so after any change in the dashboard,
			// cf would see a conflict and refuse to deploy.
			DB: bindings.d1({ id: mode === "development" ? localDatabaseId : liveDatabaseId }),
			...(mode === "development" && { ...testKeys, REVIEW_KEY: bindings.text(localReviewKey) }),
		},
	},
}));
