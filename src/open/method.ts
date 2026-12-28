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
				Sending a suggestion never makes our crawler visit the site. It goes there only after a
				person has approved the community, and then fills in the details that the site states.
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
				The crawler reads the numbers only of communities that a person has approved for it. Before
				that, it may take one short look at one that we found ourselves, never at a suggestion. It
				follows <code>robots.txt</code>, and stops at a login or a refusal. It is in a trial for
				now, so expect many numbers to be missing. <a href="/crawler">The crawler's own page</a> has
				its rules, and says how to keep it out.
			</p>

			<h2 id="numbers">What the numbers mean</h2>
			<dl class="terms">
				<dt>Recent posts</dt>
				<dd>
					How many posts there were in how many days. Some sites count the last month themselves,
					and then we show their number. For the others, it is how much the post total grew between
					our readings, which can be only a few days at first. The bar shows the posts a day. It
					isn't drawn to an even scale: each step up takes many more posts than the one before, so
					that small groups still show a bar.
				</dd>
				<dt>People taking part</dt>
				<dd>
					Who did more than read in the last month, as the site counts them. That can include people
					who only liked a post or voted. Few sites show this.
				</dd>
				<dt>Last post</dt>
				<dd>
					The day of the latest post that our crawler could see. A forum with hidden sections may be
					livelier than this suggests.
				</dd>
				<dt>Members</dt>
				<dd>
					Accounts, as the community counts them. Old forums keep accounts for many years, so a
					large number doesn't mean that many people still visit. On Lemmy, they are the
					subscribers.
				</dd>
				<dt>Posts in total</dt>
				<dd>
					Everything the community counts as a post since it began. Some forum software also counts
					private messages or hidden sections. On Lemmy, it is the posts and the comments together.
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
				To judge whether a place is alive, start with the recent posts and the last one. Members and
				total posts say more about its past. The page of each community says where a number came
				from and how old it is.
			</p>

			<h2 id="signals">Signals and status</h2>
			<p>
				Signals say how a community is doing, not how big it is. Most are worked out from its post
				totals.
			</p>
			<dl class="terms">
				<dt>Trend</dt>
				<dd>Posts in the latest four weeks, compared with the four weeks before.</dd>
				<dt>Steadiness</dt>
				<dd>
					In how many of the last eight full weeks there were new posts. "At least" and "up to" mean
					that our readings were too far apart to be sure about every week.
				</dd>
				<dt>Intensity</dt>
				<dd>
					Posts a month for every 100 members. A small group that talks a lot scores higher than a
					large one that rarely does.
				</dd>
				<dt>Reach</dt>
				<dd>How many communities listed here link to it, as far as we have seen.</dd>
			</dl>
			<p>The trend, the steadiness and the last post lead to a status, in one word:</p>
			<dl class="terms">
				<dt>Growing</dt>
				<dd>Clearly more posts in the latest four weeks than in the four before.</dd>
				<dt>Steady</dt>
				<dd>
					New posts in enough of the last eight weeks, without clear growth. There can be fewer
					posts than before.
				</dd>
				<dt>Quiet</dt>
				<dd>Still in use, with new posts in fewer weeks than that.</dd>
				<dt>Dormant</dt>
				<dd>No new post for a long time.</dd>
				<dt>Archived</dt>
				<dd>No new post for so long that it is probably only there to read.</dd>
			</dl>
			<p>
				A signal is left out until we have enough readings, which takes about nine weeks for most of
				them. It is also left out when posts were deleted. A listing shows no status until one is
				known, which takes as long for most. It also shows none when our last visit was too long
				ago, or when the readings fit more than one answer. The exact limits between one status and
				the next are private, so that they are harder to game.
			</p>

			<h2 id="boards">Leaderboards</h2>
			<p>
				Leaderboards rank activity, not size, so a small group can beat a large one. They open once
				enough communities have enough readings, and can be limited to one language or one tag.
			</p>
			<dl class="terms">
				<dt id="board-liveliness">Liveliest</dt>
				<dd>
					Combines posts a day, intensity and steadiness. Ten times as many posts count for more,
					but not for ten times as much.
				</dd>
				<dt id="board-hidden-gems">Hidden gems</dt>
				<dd>
					Combines intensity and steadiness. Only small communities can be here, and only those that
					few or no others in our list link to.
				</dd>
				<dt id="board-growing">Growing</dt>
				<dd>
					Compares posts in the latest four weeks with the four before. Only communities with the
					status "growing" are here. Growth from very few posts counts for less, so going from two
					posts to twenty doesn't lead the board.
				</dd>
				<dt id="board-longest-running">Longest running</dt>
				<dd>
					The year a community says it began, oldest first. It has to be still in use. We take the
					year from its own site or from a source, and can't check it.
				</dd>
			</dl>
			<ul class="bullets">
				<li>
					Only communities that we measure ourselves can be ranked. One that lacks a number that a
					board needs is left out, because unknown isn't zero.
				</li>
				<li>
					The first three boards need about nine weeks of readings, some recent posts, and the
					status "growing" or "steady".
				</li>
				<li>
					When a community suddenly has far more posts than usual, or its site gives an earlier
					founding year than before, it stays off the boards that this affects. It returns when a
					person has seen that the change is real, or when the numbers no longer include it. Its
					page and its place in the list stay the same.
				</li>
				<li>Ranks are worked out once a day. Communities with the same result share a rank.</li>
				<li>
					How much each part counts, and the exact limits, are private, so that the boards are
					harder to game. A good rank can't be bought.
				</li>
			</ul>

			<h2 id="badge">The badge</h2>
			<p>
				The page of each measured community has a badge for other sites. It says "Growing" when that
				is the status, and "Active" when the status is steady. In every other case it says "Listed",
				which only means that the community is in our list. It says nothing about how busy it is.
			</p>

			<h2 id="tags">Tags worth a look</h2>
			<p>
				The list can point out a few tags. Most of them have many communities and are opened often.
				Some places always go to tags that few people open. For this we count how often the list of
				each tag is opened in a day. The count doesn't say who opened it.
			</p>

			<h2 id="unknown">Why a number can be missing</h2>
			<p>
				A missing number never means zero. It means that the site doesn't show the number, shows it
				only rounded, or hasn't been read yet. Recent posts are also missing when the post total
				went down, because that means posts were deleted. We leave a number out and don't guess.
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
				A second-hand listing says who mentioned the group and when. It never shows members,
				activity or a status, because we have no way to check them. It disappears when no listed
				community has mentioned the group for a long time. You can
				<a href="/communities?evidence=second-hand">see second-hand groups on their own</a>.
			</p>

			<h2 id="wrong">When something is wrong</h2>
			<p>
				Wrong name, dead link, or something that shouldn't be here?
				<a href="/report">Report the listing</a>, and a person will look at it.
			</p>
		</article>`,
	});
}
