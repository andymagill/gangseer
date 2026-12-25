import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					TURNSTILE_SITE_KEY: "made-up-site-key",
					TURNSTILE_SECRET_KEY: "made-up-secret",
				},
			},
		}),
	],
	test: {
		provide: { migrations: await readD1Migrations("migrations") },
	},
});
