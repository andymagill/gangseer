import { html } from "../html.ts";
import { layout } from "../layout.ts";
import { userAgent } from "./fetch.ts";
import { robotsName } from "./robots.ts";

/** Every request from the crawler links here, for site owners who want to know what it is. */
export function crawlerPage(): string {
	return layout({
		title: "The Gangseer crawler",
		description: "What the Gangseer crawler reads, how often it visits, and how to keep it out.",
		content: html`<article class="panel">
			<h1>The Gangseer crawler</h1>
			<p>
				Gangseer lists gaming communities and shows how active they are. To do that, a small crawler
				reads the public totals that many forums show, such as the number of posts and members.
			</p>
			<h2>What it does</h2>
			<ul>
				<li>It calls itself <code>${userAgent}</code>.</li>
				<li>It reads <code>robots.txt</code> first and follows it.</li>
				<li>It waits at least 10 seconds between requests to one site.</li>
				<li>
					It opens the front page and, when needed, one page with totals and one list of recent
					topics. It checks a community once a day at most.
				</li>
				<li>It stops at a login, a bot check or a refusal.</li>
				<li>It keeps counts and dates. It never keeps names, messages or copies of pages.</li>
			</ul>
			<h2>How to keep it out</h2>
			<p>Add this to your site's <code>robots.txt</code>. It takes effect within a day.</p>
			<pre><code>User-agent: ${robotsName}
Disallow: /</code></pre>
			<p>
				If something looks wrong, please
				<a href="https://github.com/andymagill/gangseer/issues">open an issue on GitHub</a>. Issues
				are public.
			</p>
		</article>`,
	});
}
