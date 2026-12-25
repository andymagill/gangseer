import { homePage } from "./home.ts";

const securityHeaders = {
	"Content-Security-Policy":
		"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Content-Type-Options": "nosniff",
};

export default {
	fetch(request): Response {
		const { pathname } = new URL(request.url);

		if (pathname !== "/") {
			return new Response("Page not found", { status: 404, headers: securityHeaders });
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method not allowed", {
				status: 405,
				headers: { ...securityHeaders, Allow: "GET, HEAD" },
			});
		}
		return new Response(request.method === "HEAD" ? null : homePage, {
			headers: { ...securityHeaders, "Content-Type": "text/html; charset=utf-8" },
		});
	},
} satisfies ExportedHandler;
