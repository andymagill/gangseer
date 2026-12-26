import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import { answer as checkAccessibility } from "./scripts/accessibility.mjs";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					REVIEW_KEY: "made-up-review-key-for-the-tests-only",
					TURNSTILE_SITE_KEY: "made-up-site-key",
					TURNSTILE_SECRET_KEY: "made-up-secret",
				},
				// For the tests only. It runs in Node, where there is a document to check.
				serviceBindings: { ACCESSIBILITY: checkAccessibility },
			},
		}),
	],
	test: {
		// Otherwise Vitest hands over empty style sheets, and the contrast tests read site.css.
		css: { include: [/site\.css/] },
		provide: { migrations: await readD1Migrations("migrations") },
	},
});
