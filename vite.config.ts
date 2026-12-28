import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

const sourcingState = process.env["GANGSEER_SOURCING_STATE"];

export default defineConfig({
	// scripts/source.mjs keeps its copy of the live data apart from the local database.
	plugins: [
		cloudflare({ persistState: sourcingState === undefined ? true : { path: sourcingState } }),
	],
	// The content security policy blocks files that are written into the page or style sheet.
	build: { assetsInlineLimit: 0 },
	environments: {
		// The street's script runs in the browser. Its address is in src/street/script.ts.
		client: {
			build: {
				rollupOptions: {
					input: { street: "src/street/main.ts" },
					output: { entryFileNames: "[name].js" },
				},
			},
		},
	},
	fmt: { useTabs: true, ignorePatterns: ["**/*.md", "assets/**"] },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
		options: { typeAware: true, typeCheck: true },
		overrides: [
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				// cf only reads the entrypoint's path and doesn't load the module.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
			{
				// Node waits for its own tests, so their promises need no handling.
				files: ["scripts/test-*.mjs"],
				rules: {
					"typescript/no-floating-promises": [
						"error",
						{
							allowForKnownSafeCalls: [
								{ from: "package", name: ["describe", "it"], package: "node:test" },
							],
						},
					],
				},
			},
		],
	},
});
