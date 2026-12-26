import { listAddress } from "../communities/filters.ts";
import { html } from "../html.ts";
import { layout } from "../layout.ts";

/** General knowledge, in alphabetical order. It must never say what is listed or looked for. */
const genres = [
	{
		tag: "adventure",
		name: "Adventure games",
		text: "Story, exploration and puzzles, from text adventures to point-and-click games. Members trade hints that nudge without giving the answer away, and many write games themselves with free tools. Hide spoilers, even for games that are decades old: someone is always playing them for the first time.",
	},
	{
		tag: "fighting",
		name: "Fighting games",
		text: "One against one, and built on practice. Talk turns to matchups, timing and training routines, in a shorthand that takes a while to learn. Local meetups matter here, because playing side by side avoids delay. Ask for someone at your level, and expect to lose a lot at first.",
	},
	{
		tag: "mmo",
		name: "Online worlds",
		text: "Large shared worlds where people play for years. Forums hold guides, trading and guild recruitment, and also a good deal of shared history. Things change with each update, so check the date of a guide. Groups that span several of these games often follow their members from one world to the next.",
	},
	{
		tag: "puzzle",
		name: "Puzzle games",
		text: "Logic, words, blocks and mazes. These communities tend to be calm and friendly to newcomers. Members build their own puzzles, test each other's levels and look for the shortest solution. A good puzzle maker is glad to hear where you got stuck, so say so and leave out the answer.",
	},
	{
		tag: "racing",
		name: "Racing games",
		text: "Two crowds share this name. One likes quick, colorful races, and the other likes simulations with a wheel and pedals. Simulation groups often run leagues with a calendar, practice sessions and rules on clean driving. Before you join a league, ask which equipment is expected and how incidents are judged.",
	},
	{
		tag: "rhythm",
		name: "Rhythm games",
		text: "Music, timing and long practice. Players make their own note charts, compare scores and build or repair special controllers. Arcade machines draw people together in person as well. Rules on sharing music differ from place to place, so read them before you upload a chart.",
	},
	{
		tag: "roguelike",
		name: "Roguelikes",
		text: "Every run is different and defeat is usually final, so stories of a run gone wrong are half the fun. Many of these games are free and have been developed by volunteers for a very long time. Expect a lively argument about what counts as a roguelike, and good advice if you describe how your last run ended.",
	},
	{
		tag: "role-playing",
		name: "Role-playing games",
		text: "Characters, choices and long stories. The word covers computer games, tabletop games and stories written together post by post, so find out which one a community means. Builds, lore and mods are common topics. Places for written role-play usually ask you to read their setting and rules first.",
	},
	{
		tag: "shooter",
		name: "Shooters",
		text: "From fast arena games to slow tactical ones, along with arcade shooters where you dodge patterns of bullets. Many groups run their own servers, which keep older games playable after the official ones close. Look at how a group handles cheating and voice chat, because that shapes the mood more than the game does.",
	},
	{
		tag: "simulation",
		name: "Simulation games",
		text: "Trains, planes, farms, cities and more. Members like detail and are generous with it: long guides, home-made vehicles and maps, and projects that run for months. Some know the real thing from their work. Start with a post about what you are building, and give the version and add-ons you use when you ask for help.",
	},
	{
		tag: "strategy",
		name: "Strategy games",
		text: "Planning, either in turns or against the clock. Turn-based games suit slow play, so some forums run matches with one turn a day, and long written accounts of a campaign are a tradition of their own. Real-time players care more about practice partners and build orders. Say which of the two you prefer.",
	},
];

export function genresPage(): string {
	return layout({
		title: "Game genres and their communities - Gangseer",
		description:
			"What communities are like for role-playing, strategy, fighting, puzzle and other genres, and how to find a good one.",
		content: html`<section class="panel prose">
				<h1>Game genres and their communities</h1>
				<p>
					Each kind of game draws its own kind of crowd. A fighting game group practices together,
					while an adventure game forum trades hints. These short introductions say what to expect
					and how to make a good start.
				</p>
				<p>
					They describe such communities in general, and don't promise that one is in our list. The
					link below each introduction filters the list by a tag, which only finds communities that
					carry it. In the list you can add more tags to narrow it down. See also what
					<a href="/types/genre">genre communities</a> have in common.
				</p>
			</section>
			<div class="pair">
				${genres.map(
					({ tag, name, text }) =>
						html`<section class="panel prose" aria-labelledby="${tag}">
							<h2 id="${tag}">${name}</h2>
							<p>${text}</p>
							<p>
								<a href="${listAddress({ tags: [tag], sort: "latest", page: 1 })}"
									>Filter the list by "${tag}"</a
								>
							</p>
						</section>`,
				)}
			</div>`,
	});
}
