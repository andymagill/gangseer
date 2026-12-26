import audience from "../assets/icons/audience.png";
import clans from "../assets/icons/clans.png";
import genre from "../assets/icons/genre.png";
import lan from "../assets/icons/lan.png";
import regional from "../assets/icons/regional.png";
import retro from "../assets/icons/retro.png";
import secondHandIcon from "../assets/icons/second-hand.png";
import webGames from "../assets/icons/web-games.png";

/**
 * The kinds of group, as stored in `communities.type`. The sorting uses them, and /types introduces
 * them. The list itself is filtered by tags.
 */
export const kinds = [
	{ type: "retro", label: "Retro", icon: retro },
	{ type: "genre", label: "Genre", icon: genre },
	{ type: "regional", label: "Regional", icon: regional },
	{ type: "web-games", label: "Web games", icon: webGames },
	{ type: "audience", label: "Audience", icon: audience },
	{ type: "clan", label: "Clans", icon: clans },
	{ type: "lan", label: "In-person events", icon: lan },
] as const;

/** Groups that we only know from mentions. They can be of any kind. */
export const secondHand = {
	label: "Second-hand",
	icon: secondHandIcon,
	address: "/communities?evidence=second-hand",
};
