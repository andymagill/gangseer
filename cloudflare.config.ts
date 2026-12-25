import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// A made-up ID for the local database, because cf only accepts IDs.
// The db:migrate and db:sample scripts in package.json use the same one.
const localDatabaseId = "7d3a1c52-6f0e-4b8a-9c41-2e5b8f90a6d7";

// An ID is not a key: reaching the database still needs access to the Cloudflare account.
// The db:migrate:live script uses the same one.
const liveDatabaseId = "285ddf3c-a716-467e-ab51-5dc0c69263aa";

// Opens the review queue on your own computer. The live key is a secret in Cloudflare, and
// src/review/session.ts says why it isn't declared here.
const localReviewKey: string = "made-up-review-key-for-local-use-only";

export default defineConfig(({ isPreview, mode }) => ({
	worker: {
		name: "gangseer",
		compatibilityDate: "2026-12-17",
		entrypoint,
		// Follows the Cache-Control header of each response.
		cache: { enabled: true },
		// Keeps the processing time of each run, which the dashboard shows.
		observability: { enabled: true },
		exports: { Crawler: exports.durableObject({ storage: "sqlite" }) },
		// Wakes the crawler, which does nothing until it is switched on in the settings.
		// Previews share the live database, so they must never crawl.
		triggers: isPreview ? [] : [triggers.scheduled({ schedule: "17 * * * *" })],
		env: {
			// No name here. Cloudflare doesn't report one back, so after any change in the dashboard,
			// cf would see a conflict and refuse to deploy.
			DB: bindings.d1({ id: mode === "development" ? localDatabaseId : liveDatabaseId }),
			...(mode === "development" && { REVIEW_KEY: bindings.text(localReviewKey) }),
		},
	},
}));
