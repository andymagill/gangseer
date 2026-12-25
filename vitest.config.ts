import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: { bindings: { REVIEW_KEY: "made-up-review-key-for-the-tests-only" } },
		}),
	],
	test: {
		provide: { migrations: await readD1Migrations("migrations") },
	},
});
