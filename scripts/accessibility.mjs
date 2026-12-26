// Checks a page against the WCAG 2.2 A and AA rules that axe-core can test. It runs in Node,
// because the other tests run inside Cloudflare's runtime, which has no document to check.
// vitest.config.ts hands it to those tests as the ACCESSIBILITY binding.
import axe from "axe-core";
import { JSDOM, VirtualConsole } from "jsdom";

const rules = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];

/**
 * The problems axe-core finds in a page, one line each. jsdom loads no style sheets and lays
 * nothing out, so contrast is left to test/accessibility.test.ts, which reads the colors.
 * @param {string} markup
 * @param {string} address
 * @returns {Promise<Array<string>>}
 */
export async function findProblems(markup, address) {
	// A console that prints nothing, because jsdom reports each feature it lacks, such as canvas.
	const virtualConsole = new VirtualConsole();
	const dom = new JSDOM(markup, { url: address, runScripts: "outside-only", virtualConsole });
	try {
		dom.window.eval(axe.source);
		/** @type {import("axe-core").AxeResults} */
		const results = await dom.window.axe.run(dom.window.document, {
			runOnly: { type: "tag", values: rules },
			rules: { "color-contrast": { enabled: false } },
		});
		return results.violations.flatMap((violation) =>
			violation.nodes.map((node) => `${violation.id}: ${violation.help} at ${node.html}`),
		);
	} finally {
		dom.window.close();
	}
}

/**
 * Takes a page as the body of a POST, and its address in the X-Address header.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function answer(request) {
	const address = request.headers.get("X-Address") ?? "https://gangseer.example/";
	return Response.json(await findProblems(await request.text(), address));
}
