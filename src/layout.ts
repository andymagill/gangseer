import fonts from "./fonts.css?url";
import type { Html } from "./html.ts";
import { html } from "./html.ts";
import moreFonts from "./more-fonts.css?url";
import styles from "./site.css?url";
import theme from "./theme.js?url";

interface Page {
	title: string;
	description?: string;
	/** Loads the large fonts for Japanese, Korean and Arabic. */
	moreFonts?: boolean;
	content: Html;
}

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
			</head>
			<body>
				<a class="skip" href="#main">Skip to content</a>
				<header class="street">
					<a class="logo" href="/"><span class="sr-only">Gangseer</span></a>
					<nav class="menu" aria-label="Site">
						<a class="button" href="/communities">Communities</a>
						<button class="button" type="button" id="theme" hidden></button>
					</nav>
				</header>
				<main id="main">${page.content}</main>
			</body>
		</html> `.toString();
}
