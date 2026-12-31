import { addressKey } from "../address.ts";
import { decodeEntities } from "../sorting/text.ts";
import type { FoundLead, Reader } from "./reader.ts";
import { fillAddress, leadsTo } from "./reader.ts";

/** Longer texts are not names. It also keeps a page made to be slow from being slow. */
const longestText = 300;
const mostLinks = 5000;

/**
 * A page whose links are the leads, such as a directory.
 *
 * - `links`: a CSS selector for the links to take. Without it, all of them.
 * - `matching`: what their addresses start with, where * stands for anything and $ for the end. Of
 *   several with a space between them, one is enough.
 * - `heading`: a CSS selector for the texts that say whose links follow, such as the name of a town.
 *   Each one goes in front of the names of the links after it. Without it, a link has its own text.
 * - `next`: a CSS selector for the link to the next page. Without it, the one marked rel="next".
 */
export const linksReader: Reader = {
	options: ["links", "matching", "heading", "next"],
	firstPage: fillAddress,
	async read(page, { options }) {
		const found: Array<{ url: string; text: string; heading: { text: string } | undefined }> = [];
		let heading: { text: string } | undefined;
		let taking = false;
		let next: string | undefined;
		const complete = (link: Element): string | undefined =>
			URL.parse(decodeEntities(link.getAttribute("href") ?? ""), page.url)?.href;

		const rewriter = new HTMLRewriter();
		if (options["heading"] !== undefined) {
			rewriter.on(options["heading"], {
				element() {
					heading = { text: "" };
				},
				text(chunk) {
					if (heading !== undefined && heading.text.length < longestText) {
						heading.text += chunk.text;
					}
				},
			});
		}
		await rewriter
			.on(options["links"] ?? "a[href]", {
				element(link) {
					const url = link.hasAttribute("href") ? complete(link) : undefined;
					taking =
						url !== undefined && found.length < mostLinks && leadsTo(url, options["matching"]);
					if (taking && url !== undefined) {
						found.push({ url, text: "", heading });
					}
				},
				text(chunk) {
					const last = found.at(-1);
					if (taking && last !== undefined && last.text.length < longestText) {
						last.text += chunk.text;
					}
				},
			})
			.on(options["next"] ?? 'a[rel~="next"], link[rel~="next"]', {
				element(link) {
					next ??= link.hasAttribute("href") ? complete(link) : undefined;
				},
			})
			.transform(new Response(page.text))
			.arrayBuffer();
		const leads = found.map(({ url, text, heading: above }): FoundLead => ({
			url,
			name: nameUnder(decodeEntities(above?.text ?? "").trim(), decodeEntities(text).trim(), url),
		}));
		return { leads, next };
	},
};

/**
 * Such as "Springfield: Discord". A heading says enough for a link that only shows its address, also
 * when that is written without "https://".
 */
function nameUnder(heading: string, text: string, url: string): string {
	const isAddress = URL.canParse(text) || addressKey(text) === addressKey(url);
	if (heading === "" || heading.includes(text) || isAddress) {
		return heading || text;
	}
	return `${heading.replace(/:$/, "")}: ${text}`;
}
