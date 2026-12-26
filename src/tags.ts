/**
 * Every tag that a listing can have, in the order the groups are shown. A community can have any
 * number of them. `tag` is what `community_tags` and addresses hold, so don't rename one without
 * changing the stored ones too.
 *
 * The place and language of a community have their own columns, so they are not tags.
 */
export const tagGroups = [
	{
		label: "Genre",
		tags: [
			{ tag: "adventure", label: "Adventure" },
			{ tag: "card-games", label: "Card games and deck-builders" },
			{ tag: "cozy", label: "Cozy games" },
			{ tag: "fighting", label: "Fighting" },
			{ tag: "horror", label: "Horror" },
			{ tag: "idle", label: "Idle and incremental" },
			{ tag: "interactive-fiction", label: "Interactive fiction" },
			{ tag: "mmo", label: "Online worlds (MMO)" },
			{ tag: "platformer", label: "Platformers" },
			{ tag: "puzzle", label: "Puzzle" },
			{ tag: "racing", label: "Racing" },
			{ tag: "rhythm", label: "Rhythm" },
			{ tag: "roguelike", label: "Roguelikes" },
			{ tag: "role-playing", label: "Role-playing (RPG)" },
			{ tag: "shooter", label: "Shooters" },
			{ tag: "simulation", label: "Simulation" },
			{ tag: "strategy", label: "Strategy" },
			{ tag: "survival", label: "Survival and sandbox" },
			{ tag: "visual-novel", label: "Visual novels" },
		],
	},
	{
		label: "Played on",
		tags: [
			{ tag: "arcade", label: "Arcade machines" },
			{ tag: "browser", label: "Browser" },
			{ tag: "handheld", label: "Handhelds" },
			{ tag: "home-computer", label: "Classic home computers" },
			{ tag: "linux", label: "Linux" },
			{ tag: "mobile", label: "Mobile" },
			{ tag: "nintendo", label: "Nintendo" },
			{ tag: "pc", label: "PC" },
			{ tag: "playstation", label: "PlayStation" },
			{ tag: "tabletop", label: "Tabletop" },
			{ tag: "vr", label: "VR" },
			{ tag: "xbox", label: "Xbox" },
		],
	},
	{
		label: "Into",
		tags: [
			{ tag: "co-op", label: "Co-op" },
			{ tag: "competitive", label: "Esports and competitive play" },
			{ tag: "game-making", label: "Making games" },
			{ tag: "indie", label: "Indie games" },
			{ tag: "modding", label: "Modding" },
			{ tag: "music", label: "Game music" },
			{ tag: "preservation", label: "Preservation and emulation" },
			{ tag: "retro", label: "Retro" },
			{ tag: "speedrunning", label: "Speedrunning" },
		],
	},
	{
		label: "Gets together as",
		tags: [
			{ tag: "clan", label: "Clan or guild" },
			// Meetups, tournaments and LAN parties.
			{ tag: "in-person", label: "In-person events" },
		],
	},
	{
		label: "For",
		tags: [
			{ tag: "disabled-players", label: "Disabled players" },
			{ tag: "families", label: "Parents and families" },
			{ tag: "lgbtq", label: "LGBTQ+ players" },
			{ tag: "older-players", label: "Older players" },
			{ tag: "women", label: "Women" },
		],
	},
] as const;

const labels = new Map<string, string>(
	tagGroups.flatMap(({ tags }) => tags.map(({ tag, label }) => [tag, label] as const)),
);

export function isTag(text: string): boolean {
	return labels.has(text);
}

/** What visitors read. An unknown tag is shown as it is. */
export function tagLabel(tag: string): string {
	return labels.get(tag) ?? tag;
}
