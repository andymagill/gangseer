import { html } from "../html.ts";
import { layout } from "../layout.ts";
import { userAgent } from "./fetch.ts";
import { robotsName } from "./robots.ts";

/** Every request from the crawler links here, for site owners who want to know what it is. */
export function crawlerPage(): string {
	return layout({
		title: "The Gangseer crawler",
		description: "What the Gangseer crawler reads, how often it visits, and how to keep it out.",
		content: html`<article class="panel prose">
			<h1>The Gangseer crawler</h1>
			<p>
				Gangseer lists gaming communities and shows how active they are. To do that, a small crawler
				reads the public totals that many forums show, such as the number of posts and members.
			</p>
			<p>
				It is in a trial for now. It visits communities that a person has approved for it. It also
				takes one short look at a community that we found ourselves, before a person decides whether
				to list it. Suggesting a community to us never makes it visit.
			</p>
			<h2>What it does</h2>
			<ul class="bullets">
				<li>It calls itself <code>${userAgent}</code>.</li>
				<li>
					It reads <code>robots.txt</code> first and follows it. If that file can't be read because
					of an error, it stays away.
				</li>
				<li>
					It waits at least 10 seconds between requests to one site, and longer if a
					<code>Crawl-delay</code> in your <code>robots.txt</code> asks for it.
				</li>
				<li>
					It opens the front page and, when needed, one page with totals and one list of recent
					topics. It checks a community once a day at most.
				</li>
				<li>
					Now and then it opens the front page of a listed community once more, to see which other
					gaming communities it links to. It keeps their addresses and names for a person to review,
					and shows your own chat or wiki on your listing.
				</li>
				<li>
					It can open the front page once more, at most once a day, when the listing lacks a detail:
					the language, the country, the kind of community, the games it covers, a link to its chat
					or wiki, or the year it began. When those can't be found, it waits before it tries again.
				</li>
				<li>
					If your front page redirects to another site, it follows that once, under the other site's
					own rules, and notes the new address for a person to look at. It takes no numbers there.
				</li>
				<li>
					It looks once at a community that we found ourselves and are thinking of listing, to see
					whether it is active and what it is about. That is the page we found, and at most two
					more, such as the front page or the latest topics. It never does that for a suggestion.
				</li>
				<li>
					It stops at a login, a bot check or a refusal, and then stays away for much longer than
					usual. It never signs in.
				</li>
				<li>
					It reads a directory of communities only after a person has read the directory's terms,
					and keeps to a daily limit there. It takes the addresses and names of the communities, and
					nothing about people.
				</li>
				<li>
					It keeps counts and dates, the details above, which forum software you use, whether a
					community that it looked at seemed active, and what went wrong if a visit failed. It never
					keeps names of people, messages or copies of pages.
				</li>
			</ul>
			<h2>How to keep it out</h2>
			<p>
				Add this to the <code>robots.txt</code> at the top level of your site. It takes effect
				within a day, because the crawler reads that file again after 24 hours.
			</p>
			<pre><code>User-agent: ${robotsName}
Disallow: /</code></pre>
			<p>
				To keep it out of one part only, name that part in place of the <code>/</code>. Rules for
				<code>User-agent: *</code> count as well, unless your file has rules for
				<code>${robotsName}</code>. Then it follows only those.
			</p>
			<p>
				You can also refuse it on your server, by the name <code>Gangseer</code> at the start of its
				user agent. An answer such as "403 Forbidden" tells it to stop.
			</p>
			<h2>If your community is listed</h2>
			<p>
				Keeping the crawler out stops new readings, but the listing stays with the last numbers we
				read. <a href="/method">How it works</a> explains what we do with the numbers. If something
				in the listing is wrong, <a href="/report">report it</a>.
			</p>
			<h2>Something looks wrong?</h2>
			<p>
				Please
				<a href="https://github.com/andymagill/gangseer/issues">open an issue on GitHub</a>. Issues
				are public.
			</p>
		</article>`,
	});
}
