import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// A made-up ID for the local database, because cf only accepts IDs.
// The db:migrate script in package.json uses the same one.
const localDatabaseId = "7d3a1c52-6f0e-4b8a-9c41-2e5b8f90a6d7";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "gangseer",
		compatibilityDate: "2026-12-17",
		entrypoint,
		env: {
			DB: bindings.d1({
				name: "gangseer",
				id: mode === "development" ? localDatabaseId : undefined,
			}),
		},
	},
}));
