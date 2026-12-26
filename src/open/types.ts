import { listAddress, readFilters } from "../communities/filters.ts";
import type { Html } from "../html.ts";
import { html } from "../html.ts";
import { kinds } from "../kinds.ts";
import { layout } from "../layout.ts";

type Kind = (typeof kinds)[number];

interface Introduction {
	/** The heading, which also makes the page's title. */
	name: string;
	/** One sentence for search engines and the overview. */
	summary: string;
	/** The words of the button that opens the list. */
	button: string;
	text: Html;
}

const introductions: Record<Kind["type"], Introduction> = {
	retro: {
		name: "Retro gaming communities",
		summary: "Forums and groups for older games, consoles, computers and arcade machines.",
		button: "See retro groups",
		text: html`<p>
				Retro communities keep older games and machines in use. Some gather around one console or
				home computer, others around a whole period or arcade cabinets. What they share is memory:
				an answer written fifteen years ago can still be the one that fixes your problem.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Repair and modify hardware, from leaking capacitors to modern video output.</li>
				<li>Preserve things that are disappearing, such as manuals, magazines and prototypes.</li>
				<li>Make new games, translations and patches for old systems.</li>
				<li>Play together, with high-score contests or a game of the month.</li>
				<li>Compare collections and help each other spot fakes.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Search the archive first. The regulars have often answered a repair question many times, and
				a link to the old topic shows that you looked. When you do ask, give the exact model and
				region of your machine, and add clear photos.
			</p>
			<p>
				Read the rules on sharing files. Many retro forums forbid links to copied games, even very
				old ones. A slow pace is normal here too. A forum with a few posts a week may still hold
				people who know a machine better than anyone.
			</p>`,
	},
	genre: {
		name: "Game genre communities",
		summary: "Places for people who love one kind of game, such as strategy, fighting or puzzles.",
		button: "Choose a genre in the list",
		text: html`<p>
				Genre communities form around a kind of game, not a title. Players move on from any single
				game sooner or later, but a taste for turn-based tactics or side-scrolling shooters tends to
				last. These groups carry that taste from one release to the next.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Recommend games by how they play: "like this one, but shorter".</li>
				<li>Compare ideas across games, such as how each one handles difficulty.</li>
				<li>Teach skills that carry over, such as reading an opponent or planning an economy.</li>
				<li>Notice small and independent releases that get little press.</li>
				<li>Show and test games that members are making.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Look at how the sections are divided. A place with one busy section for one game may really
				be that game's community, while the rest stands empty. A good first post names two or three
				games you enjoyed and says why. That gets better suggestions than asking for "the best".
			</p>
			<p>
				Expect arguments about definitions. Where a genre begins and ends is a favorite topic, and
				rarely settled. Our <a href="/genres">introduction to genres</a> describes what the
				communities of each one are like.
			</p>`,
	},
	regional: {
		name: "Regional and language gaming communities",
		summary: "Groups of players who share a country, a city or a language.",
		button: "Choose a language or region",
		text: html`<p>
				Regional communities bring together players who share a place or a language. The games vary.
				The common ground is being awake at the same hours, getting the same jokes and not having to
				write in a second language.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Find teammates nearby, where the connection is fast and the evenings line up.</li>
				<li>Follow local prices, release dates, shops and events.</li>
				<li>Write guides and translations for games that never got an official one.</li>
				<li>Talk about games made in their own country.</li>
				<li>Meet in person.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Check which language is expected. Some groups welcome posts in English, and others ask
				everyone to keep to their own language. If you are learning it, say so in your first post.
				People are often patient with a learner who tries.
			</p>
			<p>
				Place and language are different things. A Spanish-speaking group may have members on
				several continents, while a group for one city may use two languages. In the list you can
				filter by either one. Our <a href="/languages">introduction to languages</a> has words that
				help when you search.
			</p>`,
	},
	"web-games": {
		name: "Web game communities",
		summary: "Communities around browser games and the portals that host them.",
		button: "See web-game groups",
		text: html`<p>
				Web games need nothing but a browser, and their communities are just as easy to walk into.
				Some grew around portals that host many small games. Others share a liking for long-running
				browser games that you visit for a few minutes a day, or for short puzzles that everyone
				gets at the same time.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Pass on new finds, often made by one person.</li>
				<li>Compare scores and daily results.</li>
				<li>Give feedback to makers, who are often members themselves.</li>
				<li>Organize alliances in games where players trade, build or fight over weeks.</li>
				<li>Save older games whose technology browsers have dropped.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Browsers stopped running Flash around the end of 2020, so many older web games no longer
				open by themselves. Communities that look after them can usually say what still works and
				how.
			</p>
			<p>
				In a game that lasts for weeks, ask when the current round began. Joining at the start of
				the next one is more fun than arriving months behind. If you make games, read the rules on
				showing your own work before you post a link.
			</p>`,
	},
	audience: {
		name: "Gaming communities by audience",
		summary:
			"Groups for people who have something in common besides the game, such as a stage of life, a way of playing or a device.",
		button: "Look through the list",
		text: html`<p>
				Some communities start with who is playing or how, and the choice of game comes second. They
				include groups for older players, parents, women, LGBTQ+ players and disabled players. They
				also include groups for a play style, such as relaxed co-op or speedrunning, and for a
				device, such as a handheld or a certain operating system.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Play with people who won't need an explanation.</li>
				<li>Share what works, such as controller setups, accessibility options or settings.</li>
				<li>Plan sessions around jobs, children or energy.</li>
				<li>Recommend games that suit the group, and warn about ones that don't.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Read who the group is for. Some are open to anyone who is friendly, and others are only for
				the people they describe. If that isn't clear, ask the organizers in private.
			</p>
			<p>
				Look at the rules on conduct and see whether anyone enforces them. Good signs are named
				moderators, a clear way to report a problem, and recent answers to newcomers. You never have
				to share more about yourself than you want to.
			</p>`,
	},
	clan: {
		name: "Gaming clans and guilds",
		summary: "Organized groups that play several games together and move between them.",
		button: "Look through the list",
		text: html`<p>
				A clan or guild is a group with a name, members and usually some kind of plan. This page is
				about the ones that play several games together. They may run a team in a shooter, a guild
				in an online role-playing game and a casual evening of something else. When a game fades,
				the group moves on together.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Play at set times, from casual evenings to matches and raids.</li>
				<li>Train newer players.</li>
				<li>Run their own servers, tournaments or ladders.</li>
				<li>Share the work: recruiting, leading, organizing and keeping the peace.</li>
			</ul>
			<h2>Before you join</h2>
			<p>
				Ask what is expected of you. Groups differ a lot in how often you should turn up, whether
				voice chat is required, which hours they play, and whether there is a minimum age. "Casual"
				and "competitive" mean different things to different people, so ask what a normal week looks
				like.
			</p>
			<p>
				Many clans have a trial period. It works both ways, because you are also finding out whether
				you like them. Never hand over a password, and be careful with a group that wants money
				before you have played together. Much of the talk happens in voice or private chat, so a
				clan's public forum can look quieter than the group is.
			</p>`,
	},
	lan: {
		name: "LAN party and gaming event groups",
		summary: "People who meet to play in person, from living rooms to large halls.",
		button: "See in-person events",
		text: html`<p>
				LAN groups meet in the same room, often with their own computers, and play over a local
				network. The type also covers groups that meet around consoles, arcade machines or
				tournaments. Some fill a living room, others a sports hall for a whole weekend.
			</p>
			<h2>What people do there</h2>
			<ul class="bullets">
				<li>Announce dates, sell or hand out places, and arrange seats.</li>
				<li>Vote on games and draw up tournaments.</li>
				<li>Work out power, network and furniture, which takes more planning than the games.</li>
				<li>Share lifts and spare equipment.</li>
				<li>Keep in touch between events.</li>
			</ul>
			<h2>Before you go</h2>
			<p>
				Check what to bring. At many events that means your computer, screen, headphones, a power
				strip and a network cable. Install and update your games at home, because a hall full of
				people downloading at once is slow. For a longer event, ask about sleeping space, food and
				age limits.
			</p>
			<p>
				These groups follow a calendar. A forum can be silent for months and wake up shortly before
				the next event, so a quiet spell doesn't have to mean that it is over. Look for the date of
				the last event, and ask whether another is planned.
			</p>`,
	},
};

function kindIcon(kind: Kind): Html {
	return html`<span class="slot"><img src="${kind.icon}" alt="" width="48" height="48" /></span>`;
}

/** The same list that an old link to the type finds. */
function listOf(type: Kind["type"]): string {
	return listAddress(readFilters(new URLSearchParams({ type })));
}

export function typesPage(): string {
	return layout({
		title: "Types of gaming community - Gangseer",
		description:
			"Seven types of gaming community, from retro forums and clans to in-person events, and how to choose between them.",
		content: html`<section class="panel prose">
				<h1>Types of gaming community</h1>
				<p>
					What holds a community together says more about it than the games it plays, because most
					of them play several. Each type has a short introduction: what people do there, and what
					to know before you join.
				</p>
				<p>
					Many groups fit more than one type. A Polish forum about old computers is both regional
					and retro. That is why you can combine tags, languages and regions in the list. Some
					groups are listed
					<a href="/method#second-hand">second-hand</a>, which says how we know about them and not
					what they are like.
				</p>
			</section>
			<ul class="cards">
				${kinds.map(
					(kind) =>
						html`<li class="panel card">
							${kindIcon(kind)}
							<div>
								<h2><a href="/types/${kind.type}">${introductions[kind.type].name}</a></h2>
								<p>${introductions[kind.type].summary}</p>
							</div>
						</li>`,
				)}
			</ul>`,
	});
}

export function typePage(type: Kind["type"]): string {
	const { name, summary, button, text } = introductions[type];
	return layout({
		title: `${name} - Gangseer`,
		description: `${summary} What people do there, and what to know before you join.`,
		content: html`<article class="panel prose">
				<div class="card">
					${kinds.filter((kind) => kind.type === type).map((kind) => kindIcon(kind))}
					<h1>${name}</h1>
				</div>
				${text}
				<p><a class="button main-button" href="${listOf(type)}">${button}</a></p>
				<p>Do you know one? <a href="/submit">Suggest it to us</a>.</p>
			</article>
			<nav class="panel" aria-labelledby="other-types">
				<h2 id="other-types">Other types</h2>
				<ul class="kinds">
					${kinds
						.filter((kind) => kind.type !== type)
						.map(
							(kind) =>
								html`<li>
									<a href="/types/${kind.type}"
										><img src="${kind.icon}" alt="" width="32" height="32" />${kind.label}</a
									>
								</li>`,
						)}
				</ul>
			</nav>`,
	});
}
