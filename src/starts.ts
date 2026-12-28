import all from "../assets/icons/all.png";
import audience from "../assets/icons/audience.png";
import clans from "../assets/icons/clans.png";
import genre from "../assets/icons/genre.png";
import lan from "../assets/icons/lan.png";
import regional from "../assets/icons/regional.png";
import retro from "../assets/icons/retro.png";
import webGames from "../assets/icons/web-games.png";
import { tagAddress } from "./communities/filters.ts";
import { kinds, secondHand } from "./kinds.ts";

/**
 * Tags with a storefront on the street, as in src/street/shops.ts, the most telling first. A
 * listing with one of them has its picture. A tag that the reviewer deletes finds nothing from here.
 */
const tags = [
	{ tag: "retro", label: "Retro", icon: retro, shop: "retro" },
	{ tag: "fighting", label: "Fighting games", icon: clans, shop: "clan" },
	{ tag: "browser", label: "Browser games", icon: webGames, shop: "web-games" },
	{ tag: "in-person", label: "In-person events", icon: lan, shop: "lan" },
	{ tag: "pc", label: "PC games", icon: audience, shop: "audience" },
	{ tag: "all-genres", label: "All genres", icon: genre, shop: "genre" },
];

/** How many tags the home page shows. */
export const startCount = 10;

/** The pictures that a group of tags can have: those of the kinds of group. */
type IconName = (typeof kinds)[number]["type"];

/**
 * The picture beside the tags of each group on the home page, by the group's name in any case. A
 * group that isn't here, such as one that was renamed, has the picture for everything.
 */
const groupIcons = new Map<string, IconName>([
	["genre", "genre"],
	["played on", "web-games"],
	["play style", "clan"],
	["focus", "audience"],
]);

/** The picture for the tags of a group. */
export function groupIcon(group: string): IconName | null {
	return groupIcons.get(group.toLowerCase()) ?? null;
}

/** One of the tags with the most listings. */
export interface StartTag {
	tag: string;
	label: string;
	/** The picture of its group. Empty when the group has none. */
	icon: IconName | null;
}

/** A shortcut on the home page. */
export interface Start {
	label: string;
	icon: string;
	address: string;
	/** The storefront on the street that leads to the same list, if there is one. */
	shop?: string;
}

/** The picture for a group of tags. One without its own has the picture for everything. */
export function iconOf(name: IconName | null): string {
	return kinds.find(({ type }) => type === name)?.icon ?? all;
}

const languages = { label: "Languages", icon: regional, shop: "regional", address: "/languages" };

/** The shortcuts on the home page: the biggest tags, then the languages and second-hand groups. */
export function startsFrom(biggest: Array<StartTag>): Array<Start> {
	return [
		...biggest.map(({ tag, label, icon }) => ({
			label,
			icon: iconOf(icon),
			address: tagAddress(tag),
			shop: shopFor(tag),
		})),
		languages,
		{ ...secondHand, shop: "second-hand" },
	];
}

/**
 * Where each storefront leads, with what it is called there. The home page gives the street these,
 * because not every storefront has a shortcut there.
 */
export const shopLinks = Object.fromEntries<{ address: string; label: string }>([
	...tags.map(({ tag, label, shop }) => [shop, { address: tagAddress(tag), label }] as const),
	[languages.shop, { address: languages.address, label: languages.label }],
	["second-hand", { address: secondHand.address, label: secondHand.label }],
]);

/** The storefront that stands for a tag, if there is one. */
export function shopFor(tag: string): string | undefined {
	return tags.find((start) => start.tag === tag)?.shop;
}

/** The picture beside a listing. */
export function iconFor(listing: { tags: Array<{ tag: string }> }): string {
	return tags.find(({ tag }) => listing.tags.some((own) => own.tag === tag))?.icon ?? all;
}
