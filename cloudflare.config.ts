import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// A made-up ID for the local database, because cf only accepts IDs.
// The db:migrate and db:sample scripts in package.json use the same one.
const localDatabaseId = "7d3a1c52-6f0e-4b8a-9c41-2e5b8f90a6d7";

// An ID is not a key: reaching the database still needs access to the Cloudflare account.
// The db:migrate:live script uses the same one.
const liveDatabaseId = "285ddf3c-a716-467e-ab51-5dc0c69263aa";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "gangseer",
		compatibilityDate: "2026-12-17",
		entrypoint,
		// Follows the Cache-Control header of each response.
		cache: { enabled: true },
		env: {
			DB: bindings.d1({
				name: "gangseer",
				id: mode === "development" ? localDatabaseId : liveDatabaseId,
			}),
		},
	},
}));
