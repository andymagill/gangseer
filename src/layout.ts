import fonts from "./fonts.css?url";
import type { Html } from "./html.ts";
import { html } from "./html.ts";
import list from "./list.js?url";
import moreFonts from "./more-fonts.css?url";
import styles from "./site.css?url";
import { streetScript } from "./street/script.ts";
import theme from "./theme.js?url";

interface Page {
	title: string;
	description?: string;
	/** Loads the large fonts for Japanese, Korean and Arabic. */
	moreFonts?: boolean;
	/** Loads what switches a list between rows and cards, and closes the panel beside it. */
	hasList?: boolean;
	/**
	 * Where storefronts lead when the page has no link for them, by the `data-kind` of such links.
	 * Without it, a storefront leads only to a link on the page.
	 */
	shops?: Record<string, { address: string; label: string }>;
	content: Html;
}

/** At the bottom of every page. */
const siteLinks = [
	{ path: "/about", label: "About" },
	{ path: "/method", label: "How it works" },
	{ path: "/crawler", label: "Our crawler" },
	{ path: "/submit", label: "Suggest a community" },
	{ path: "/report", label: "Report a listing" },
	{ path: "/terms", label: "Data terms" },
	{ path: "/privacy", label: "Privacy" },
];

export function layout(page: Page): string {
	return html`<!DOCTYPE html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>${page.title}</title>
				${page.description !== undefined && html`<meta name="description" content="${page.description}" />`}
				<link rel="stylesheet" href="${fonts}" />
				${page.moreFonts === true && html`<link rel="stylesheet" href="${moreFonts}" />`}
				<link rel="stylesheet" href="${styles}" />
				<script src="${theme}"></script>
				${page.hasList === true && html`<script src="${list}"></script>`}
				<script type="module" src="${streetScript}"></script>
			</head>
			<body>
				<a class="skip" href="#main">Skip to content</a>
				<header>
					<div class="street" id="street">
						<canvas
							${page.shops !== undefined && html`data-shops="${JSON.stringify(page.shops)}"`}
							role="img"
							aria-label="A pixel art city street with eight shops, people walking and traffic"
						></canvas>
						<a class="logo" href="/"><span class="sr-only">Gangseer</span></a>
						<p class="street-status" id="street-status" hidden></p>
						<div class="street-buttons">
							<button class="button street-run" type="button" id="street-run" hidden></button>
							<button class="button street-sound" type="button" id="street-sound" hidden></button>
						</div>
					</div>
					<nav class="menu" aria-label="Site">
						<a class="button" href="/communities">Communities</a>
						<button class="button" type="button" id="theme" hidden></button>
					</nav>
				</header>
				<main id="main">${page.content}</main>
				<footer>
					<nav aria-label="About this site">
						<ul class="site-links">
							${siteLinks.map(({ path, label }) => html`<li><a href="${path}">${label}</a></li>`)}
						</ul>
					</nav>
				</footer>
			</body>
		</html> `.toString();
}
