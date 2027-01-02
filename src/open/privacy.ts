import { html } from "../html.ts";
import { layout } from "../layout.ts";

const repository = "https://github.com/andymagill/gangseer";

/** Change the date whenever the notice changes, and keep it true to what the code does. */
export function privacyPage(): string {
	return layout({
		title: "Privacy notice - Gangseer",
		description: "What Gangseer keeps when you visit, suggest a community or report a listing.",
		content: html`<article class="panel prose">
			<h1>Privacy notice</h1>
			<p class="quiet">Last changed on 2 January 2027.</p>
			<p>
				Gangseer is run by the Gangseer project, which develops it in the open
				<a href="${repository}">on GitHub</a>. This page says what we keep when you visit, suggest a
				community or report a listing, and who else handles it.
			</p>
			<p>
				In short: there are no accounts, no ads and no analytics services, and we use no cookies to
				follow you. We never ask who you are.
			</p>
			<h2>When you visit</h2>
			<ul class="bullets">
				<li>
					Cloudflare runs the site for us. Like any web host, it receives your IP address and what
					your browser sends, so that it can deliver pages and protect the site.
					<a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a> covers
					that.
				</li>
				<li>
					We have turned off Cloudflare's log of each request to the site. When something goes
					wrong, Cloudflare keeps the error message for up to 7 days. Details of the request, such
					as the address of the page, may be kept with it. We read these messages only to find
					faults.
				</li>
				<li>
					We count how often the list of each tag is opened in a day, to choose which tags to point
					out. The count holds only the tag, the day and a number, nothing about you. We delete old
					counts.
				</li>
				<li>Fonts, pictures and scripts all come from our own site, not from other services.</li>
			</ul>
			<h2>The visitor check</h2>
			<p>
				Before the list or the details of a community open, a short check by Cloudflare Turnstile
				tells people from bots. It looks at your browser, and
				<a href="https://www.cloudflare.com/turnstile-privacy-policy/"
					>Cloudflare's privacy addendum for Turnstile</a
				>
				says what it collects. When you pass:
			</p>
			<ul class="bullets">
				<li>
					Your browser gets a cookie named <code>__Host-pass</code>. It holds a random number, how
					many pages it is good for and when it ends, with a signature. It lasts 24 hours at most,
					and nothing else is stored about it.
				</li>
				<li>We count the pages that each pass opens, and delete the count when the pass ends.</li>
				<li>
					We count how much is used from each IP address in a day, under a scrambled name. It can't
					be turned back into the address and changes every day, and the count is deleted at the end
					of the day (UTC). Pages opened without the check are counted the same way.
				</li>
			</ul>
			<h2 id="badge">Our badge on other sites</h2>
			<p>
				Anyone can put a small Gangseer badge about a listed community on a web page. When you open
				such a page, your browser may ask our site for the picture. That works like a visit here:
			</p>
			<ul class="bullets">
				<li>
					Cloudflare, which runs our site, receives your IP address and what your browser sends. We
					keep no log of these requests, apart from the error messages described above.
				</li>
				<li>
					The address of the picture says which community the badge is about. The code we offer for
					the badge asks your browser to leave out which page you are on.
				</li>
				<li>
					The badge sets no cookies and has no scripts. We don't count who sees it, or follow anyone
					with it.
				</li>
				<li>
					Your browser can keep the picture for up to 12 hours, and then doesn't ask us again in
					that time.
				</li>
			</ul>
			<h2>What stays on your device</h2>
			<ul class="bullets">
				<li>Your choice of day or night colors is kept in your browser's local storage.</li>
				<li>
					So are your choices of rows or cards, and whether the filters beside a list are open.
				</li>
				<li>
					The street as you last saw it is kept for one tab in its session storage, so that the next
					page goes on from there: its time, weather, shops, people and vehicles, the part in view,
					whether it is paused or has sound, and when you left the page. Your browser clears it when
					you close the tab.
				</li>
			</ul>
			<p>None of this is ever sent to us.</p>
			<h2>When you suggest a community</h2>
			<ul class="bullets">
				<li>
					We keep the address and name that you typed, and when they arrived. We don't keep who sent
					them.
				</li>
				<li>
					To check that the website exists, we ask Cloudflare's public name service about its
					domain. That question holds the domain only, nothing about you.
				</li>
				<li>A person reviews the suggestion, and we keep the decision and its date.</li>
			</ul>
			<h2>When you report a listing</h2>
			<ul class="bullets">
				<li>
					We keep which listing it is about, what you say is wrong with it, your note if you wrote
					one, and when it arrived. We don't keep who sent it.
				</li>
				<li>
					We delete the report, with your note, as soon as a person has handled it. Please leave
					names and email addresses out of it.
				</li>
				<li>
					If we take the listing down, we keep its address and the date, so that the community isn't
					added again.
				</li>
			</ul>
			<h2>The communities we list</h2>
			<p>
				We keep facts about communities, not about the people in them: an address, a name, a short
				description, and counts and dates. We never store messages, usernames, member lists or
				profiles. If a listing says something about you,
				<a href="/report">report the listing</a> or contact us as described below.
			</p>
			<h2>The review queue</h2>
			<p>
				The person who reviews finds signs in with a key, and their browser keeps a cookie named
				<code>__Host-review</code> for 7 days. Visitors never get it.
			</p>
			<h2>Your rights</h2>
			<p>
				Depending on where you live, you may have the right to ask what we hold about you, to have
				it corrected or deleted, and to object to how we use it. Because we never ask who you are,
				we usually can't tell which records, if any, are yours. Tell us what you want, and we will
				help as far as we can. You can also complain to the authority for data protection where you
				live.
			</p>
			<h2>How to contact us</h2>
			<ul class="bullets">
				<li>
					<a href="${repository}/issues">Open an issue on GitHub</a>. Issues are public, so leave
					out anything private.
				</li>
				<li>
					For something private,
					<a href="${repository}/security/advisories/new">report it privately on GitHub</a>. Only
					the maintainers can see it.
				</li>
			</ul>
			<h2>Changes</h2>
			<p>
				We will update this page when what we keep changes. The date at the top says when it last
				changed. The <a href="/terms">terms for the community data</a> say what you may do with the
				list.
			</p>
		</article>`,
	});
}
