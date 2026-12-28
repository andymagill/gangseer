import type { Status } from "../communities/signals.ts";
import { html } from "../html.ts";

/** The word on a badge. A badge without one is what every address without a listing gets. */
export type BadgeWord = "Growing" | "Active" | "Listed";

export const badgeSize = { width: 164, height: 68 };

/**
 * A steady community and one with the status active get the same word, because both are in use. A
 * quiet or dormant one, and one whose status isn't known yet, all get the same true word too.
 * So the badge never calls a place inactive, and never hints at it either.
 */
export function badgeWord(status: Status | null): BadgeWord {
	switch (status) {
		case "growing":
			return "Growing";
		case "steady":
		case "active":
			return "Active";
		default:
			return "Listed";
	}
}

/**
 * The lettering, traced from Press Start 2P at 8 pixels. A picture on another site can't load a
 * font, and the letters have to look the same everywhere.
 */
const lettering: Record<"Gangseer" | BadgeWord, Array<string>> = {
	Gangseer: [
		"..#####.........................................................",
		".##.............................................................",
		"##.......#####..######...######..#####...#####...#####...##.###.",
		"##..###......##.##...##.##...##.##......##...##.##...##..###....",
		"##...##..######.##...##.##...##..#####..#######.#######..##.....",
		".##..##.##...##.##...##..######......##.##......##.......##.....",
		"..#####..######.##...##......##.######...#####...#####...##.....",
		".........................#####..................................",
	],
	Growing: [
		"..#####............................##...................",
		".##.....................................................",
		"##.......##.###..#####..##.#.##...###...######...######.",
		"##..###..###....##...##.##.#.##....##...##...##.##...##.",
		"##...##..##.....##...##.##.#.##....##...##...##.##...##.",
		".##..##..##.....##...##.##.#.##....##...##...##..######.",
		"..#####..##......#####...##.##...######.##...##......##.",
		".................................................#####..",
	],
	Active: [
		"..###..............##......##...................",
		".##.##.............##...........................",
		"##...##..######..######...###....##..##..#####..",
		"##...##.##.........##......##....##..##.##...##.",
		"#######.##.........##......##....##..##.#######.",
		"##...##.##.........##......##.....####..##......",
		"##...##..######....##....######....##....#####..",
	],
	Listed: [
		".##........##..............##................##.",
		".##........................##................##.",
		".##.......###....#####...######..#####...######.",
		".##........##...##.........##...##...##.##...##.",
		".##........##....#####.....##...#######.##...##.",
		".##........##........##....##...##......##...##.",
		".######..######.######.....##....#####...######.",
	],
};

/** Draws a word at twice its size, as one path with a box for each run of pixels. */
function letters(word: keyof typeof lettering, left: number, top: number): string {
	return lettering[word]
		.flatMap((row, y) =>
			[...row.matchAll(/#+/g)].map(
				({ 0: run, index: x }) =>
					`M${left + x * 2} ${top + y * 2}h${run.length * 2}v2h-${run.length * 2}z`,
			),
		)
		.join("");
}

/** The lamps of the community page. "Listed" has none, because it says nothing about activity. */
const lamps: Partial<Record<BadgeWord, string>> = { Growing: "#b6f22c", Active: "#ffb01f" };

/**
 * The badge as an SVG picture: a small panel of the night theme. It brings its own background, so
 * the text is as readable on a light page as on a dark one. It never holds a name or a number.
 */
export function badgeImage(word: BadgeWord | null): string {
	const { width, height } = badgeSize;
	const lamp = word === null ? undefined : lamps[word];
	const title = word === null ? "Gangseer" : `Gangseer: ${word}`;
	return html`<svg
		xmlns="http://www.w3.org/2000/svg"
		width="${width}"
		height="${height}"
		viewBox="0 0 ${width} ${height}"
		role="img"
		shape-rendering="crispEdges"
	>
		<title>${title}</title>
		<path fill="#08070b" d="M0 0h${width}v${height}h-${width}z" />
		<path fill="#5d5869" d="M3 3h${width - 6}l-3 3h-${width - 12}v${height - 12}l-3 3z" />
		<path
			fill="#121017"
			d="M${width - 3} 3v${height - 6}h-${width - 6}l3-3h${width - 12}v-${height - 12}z"
		/>
		<path fill="#2b2833" d="M6 6h${width - 12}v${height - 12}h-${width - 12}z" />
		<path fill="#b6f22c" d="${letters("Gangseer", 16, word === null ? 27 : 14)}" />
		${
			lamp !== undefined &&
			html`<path fill="#08070b" d="M16 38h16v16h-16z" /><path
					fill="${lamp}"
					d="M18 40h12v12h-12z"
				/>`
		}${
			word !== null &&
			html`<path fill="#fbf5ea" d="${letters(word, lamp === undefined ? 16 : 38, 39)}" />`
		}
	</svg>`.toString();
}
