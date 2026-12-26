import { html } from "../html.ts";
import { layout } from "../layout.ts";

export function aboutPage(): string {
	return layout({
		title: "About Gangseer",
		description: "What Gangseer is, which gaming communities it lists, and what it never collects.",
		content: html`<article class="panel prose">
			<h1>About Gangseer</h1>
			<p>
				Gangseer is a free list of online gaming communities. It is for the ones that are easy to
				miss: independent forums, groups that share a language or a region, clans, web-game
				regulars, and people who still carry their computers to a LAN party.
			</p>
			<p>
				Many of these groups run on their own websites, away from the big platforms. Search engines
				often bury them, and a link from a friend may be the only way in. Gangseer puts them side by
				side, so that you can filter by kind, language, region or game and see how busy a place is
				before you sign up.
			</p>
			<h2>What you can do here</h2>
			<ul class="bullets">
				<li><a href="/communities">Look through the list</a>. You don't need an account.</li>
				<li><a href="/submit">Suggest a community</a>, whether or not you run it.</li>
				<li><a href="/remove">Ask us to remove a community</a> that you run.</li>
			</ul>
			<p>
				Gangseer is new. The list may be empty or very short when you visit, and the crawler that
				reads activity numbers is still in a trial.
			</p>
			<h2>What belongs in the list</h2>
			<p>
				A community belongs here when it covers more than one game. It can be about a genre, an old
				console, a language, a place or a way of playing. Its size doesn't matter, and neither does
				its country. A series counts as one game.
			</p>
			<p>
				For now, we leave out communities about a single game and those with adult content. The
				<a href="/types">types of community</a> page describes each kind.
			</p>
			<h2>What we don't collect</h2>
			<p>
				Gangseer keeps facts about communities, not about the people in them: an address, a name, a
				short description, and counts and dates. It never stores messages, usernames, member lists
				or profiles. <a href="/method">How it works</a> explains where the numbers come from, and
				the <a href="/privacy">privacy notice</a> says what the site keeps about visitors.
			</p>
			<h2>What search engines can see</h2>
			<p>
				Pages like this one are open to every crawler. The list, and the page of each community, are
				closed to all of them, search engines included. That makes it harder to copy the list in
				bulk. The rule is in our <a href="/robots.txt">robots.txt</a>, and people and crawlers see
				the same page at the same address. The <a href="/terms">terms for the community data</a> say
				what you may copy and reuse.
			</p>
			<h2>Who makes it</h2>
			<p>
				Gangseer is developed in the open. The code is
				<a href="https://github.com/andymagill/gangseer">on GitHub</a>, where you can also
				<a href="https://github.com/andymagill/gangseer/issues">report a problem</a>. Issues there
				are public, so please leave out anything private.
			</p>
		</article>`,
	});
}
