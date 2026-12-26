import all from "../assets/icons/all.png";
import audience from "../assets/icons/audience.png";
import clans from "../assets/icons/clans.png";
import genre from "../assets/icons/genre.png";
import lan from "../assets/icons/lan.png";
import regional from "../assets/icons/regional.png";
import retro from "../assets/icons/retro.png";
import webGames from "../assets/icons/web-games.png";
import { listAddress } from "./communities/filters.ts";
import { secondHand } from "./kinds.ts";

/**
 * Tags with an icon, the most telling first. `shop` is the storefront on the street that leads to
 * the same list, as in src/street/shops.ts. A tag that the owner deletes finds nothing from here.
 */
const tags = [
	{ tag: "retro", label: "Retro", icon: retro, shop: "retro" },
	{ tag: "fighting", label: "Fighting games", icon: clans, shop: "clan" },
	{ tag: "browser", label: "Browser games", icon: webGames, shop: "web-games" },
	{ tag: "in-person", label: "In-person events", icon: lan, shop: "lan" },
	{ tag: "pc", label: "PC games", icon: audience, shop: "audience" },
	{ tag: "all-genres", label: "All genres", icon: genre, shop: "genre" },
];

/** Shortcuts on the home page, one for each storefront. */
export const starts = [
	...tags.map(({ tag, ...start }) => ({
		...start,
		address: listAddress({ tags: [tag], sort: "latest", page: 1 }),
	})),
	{ label: "Languages", icon: regional, shop: "regional", address: "/languages" },
	{ ...secondHand, shop: "second-hand" },
];

/** The storefront that stands for a tag, if there is one. */
export function shopFor(tag: string): string | undefined {
	return tags.find((start) => start.tag === tag)?.shop;
}

/** The picture beside a listing. */
export function iconFor(listing: { tags: Array<{ tag: string }> }): string {
	return tags.find(({ tag }) => listing.tags.some((own) => own.tag === tag))?.icon ?? all;
}
