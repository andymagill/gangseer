import map from "../../assets/street/map.json";
import { blockWidth } from "./city.ts";

// The parts of the picture that are up to chance: clouds, raindrops and lit windows. One number
// decides them all, so a page only has to leave that number and the time for the next page.

/** The clouds repeat after this many pixels. It is more than a block, so that few screens show it. */
const skyWidth = blockWidth + 260;

export interface Cloud {
	picture: number;
	/** Across and down the sky, from 0 to 1. */
	x: number;
	y: number;
	speed: number;
	/** Clouds with a low rank arrive first. */
	rank: number;
}

export interface Drop {
	x: number;
	y: number;
	speed: number;
	/** How far down the road it lands, from 0 to 1. */
	landing: number;
}

export interface Scenery {
	/** From 0 to 1 for each window. The painter decides from it when the light is on. */
	windows: Array<number>;
	clouds: Array<Cloud>;
	drops: Array<Drop>;
}

/** Numbers from 0 to 1 that look random, and are the same every time for the same seed. */
function numbersFrom(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d_2b_79_f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
}

export function makeScenery(seed: number): Scenery {
	const next = numbersFrom(seed);
	return {
		windows: map.windows.map(() => next()),
		clouds: Array.from({ length: 14 }, (_, index) => ({
			picture: index % map.clouds.length,
			x: next(),
			y: next(),
			speed: 1.5 + next() * 2.5,
			rank: (index * 0.37 + 0.1) % 1,
		})),
		drops: Array.from({ length: 400 }, () => ({
			x: next(),
			y: next(),
			speed: 130 + next() * 40,
			landing: next(),
		})),
	};
}

/**
 * The left edges of a cloud, as far as it is in view. They don't depend on the width of the
 * window, so clouds stay where they are when that changes.
 */
export function cloudPlaces(
	{ x, speed }: Cloud,
	cloudWidth: number,
	time: number,
	view: { left: number; width: number },
): Array<number> {
	const place = x * skyWidth + time * speed;
	const behind = Math.floor((place - view.left + cloudWidth) / skyWidth);
	const places: Array<number> = [];
	for (let next = place - behind * skyWidth; next < view.left + view.width; next += skyWidth) {
		places.push(next);
	}
	return places;
}
