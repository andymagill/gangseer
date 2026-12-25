import { html } from "../html.ts";
import { layout } from "../layout.ts";

export function methodPage(): string {
	return layout({
		title: "How Gangseer finds and measures communities",
		description:
			"How gaming communities get into Gangseer, who reviews them, and what the member, post and activity numbers mean.",
		content: html`<article class="panel prose">
			<h1>How it works</h1>
			<p>
				A community is found, a person reviews it, and then our crawler reads its public totals.
				This page explains each step, and what the numbers can and can't tell you.
			</p>

			<h2 id="found">How communities are found</h2>
			<p>
				Anyone can <a href="/submit">suggest a community</a>. We check that the address isn't
				already known, that its domain exists, and that nobody asked us to leave it out. A
				suggestion that fails one of these checks is turned down right away, with the reason.
				Sending a suggestion never makes our crawler visit the site.
			</p>

			<h2 id="review">How they are reviewed</h2>
			<p>
				A person looks at every suggestion before it appears. The main question is whether the
				community covers several games. It does when either of these is true:
			</p>
			<ul class="bullets">
				<li>
					It is about something wider than one game, such as a genre, a console, a publisher, a
					language, a region or a style of play.
				</li>
				<li>Its sections cover several unrelated games, and no single game dominates.</li>
			</ul>
			<p>
				A series counts as one game. A community isn't judged on how large it is, or on which
				language it uses.
			</p>

			<h2 id="measured">How they are measured</h2>
			<p>
				Much forum software shows public totals: so many posts, so many members. Our crawler reads
				those totals from the community's own site, again and again over time. The difference
				between two readings shows how much was posted in between.
			</p>
			<p>
				The crawler visits only sites that a person has approved for it, follows
				<code>robots.txt</code>, and stops at a login or a refusal. It is in a trial for now, so
				expect many numbers to be missing. <a href="/crawler">The crawler's own page</a> has its
				rules, and says how to keep it out.
			</p>

			<h2 id="numbers">What the numbers mean</h2>
			<dl class="terms">
				<dt>Posts a day</dt>
				<dd>
					The average over roughly the last month, from the change in the post total. It needs at
					least two readings. The bar beside it isn't drawn to an even scale: each step up takes
					many more posts than the one before, so that small groups still show a bar.
				</dd>
				<dt>Last post</dt>
				<dd>
					The day of the latest post that our crawler could see. A forum with hidden sections may be
					livelier than this suggests.
				</dd>
				<dt>Members</dt>
				<dd>
					Accounts, as the community counts them. Old forums keep accounts for many years, so a
					large number doesn't mean that many people still visit.
				</dd>
				<dt>Posts in total</dt>
				<dd>
					Everything the community counts as a post since it began. Some forum software also counts
					private messages or hidden sections.
				</dd>
				<dt>Members online</dt>
				<dd>How many were there at the moment we looked. It depends heavily on the time of day.</dd>
				<dt>Week by week</dt>
				<dd>
					Average posts a day for each of the last eight weeks. A question mark means that our
					readings can't show that week.
				</dd>
			</dl>
			<p>
				To judge whether a place is alive, start with posts a day and the last post. Members and
				total posts say more about its past. The page of each community says where a number came
				from and how old it is.
			</p>

			<h2 id="unknown">Why a number can be unknown</h2>
			<p>
				Unknown never means zero. It means that the site doesn't show the number, shows it only
				rounded, or hasn't been read yet. Posts a day is also unknown when the post total went down,
				because that means posts were deleted. We leave the gap open and don't guess.
			</p>
			<p>Chat servers and other closed platforms aren't measured at all. We only link to them.</p>

			<h2 id="second-hand">Second-hand listings</h2>
			<p>
				Some groups can't be seen from outside, such as a private chat server or a forum that needs
				a login. We may know of one only because a listed community mentioned it. Those groups are
				kept apart under the heading "Word on the street", with a note that we have not seen them
				ourselves.
			</p>
			<p>
				A second-hand listing says who mentioned the group and when. It never shows members or
				activity, because we have no way to check them. It disappears when no listed community has
				mentioned the group for a long time. You can
				<a href="/communities?evidence=second-hand">see second-hand groups on their own</a>.
			</p>

			<h2 id="wrong">When something is wrong</h2>
			<p>
				If you run a community, you can <a href="/remove">ask us to remove it</a>. For a wrong name
				or number,
				<a href="https://github.com/andymagill/gangseer/issues">open an issue on GitHub</a>. Issues
				are public.
			</p>
		</article>`,
	});
}
