import map from "../../assets/street/map.json";

/** Left edge, top edge, width and height, in the pixels of the street picture. */
export type Box = readonly [x: number, y: number, width: number, height: number];

/** The shops in the order they stand on the street, from left to right, as in `map.json`. */
const details = [
	{
		name: "Pawn",
		type: "second-hand",
		door: 43,
		opens: 9,
		closes: 20,
		signs: [[8, 67, 41, 15]],
		glow: [5, 46],
	},
	{
		name: "Net Cafe",
		type: "web-games",
		door: 91,
		opens: 7,
		closes: 25,
		signs: [[58, 67, 65, 15]],
		glow: [63, 56],
	},
	{ name: "Dojo", type: "clan", door: 160, opens: 16, closes: 23, signs: [], glow: [131, 58] },
	{
		name: "Pizza",
		type: "audience",
		door: 274,
		opens: 11,
		closes: 26,
		signs: [[256, 67, 47, 15]],
		glow: [259, 42],
	},
	{
		name: "Arcade",
		type: "retro",
		door: 376,
		opens: 12,
		closes: 27,
		signs: [
			[327, 56, 88, 26],
			[409, 49, 27, 63],
		],
		glow: [327, 105],
	},
	{
		name: "Games",
		type: "genre",
		door: 445,
		opens: 10,
		closes: 21,
		signs: [[436, 67, 47, 15]],
		glow: [435, 50],
	},
	{
		name: "LAN 24H",
		type: "lan",
		door: 544,
		opens: 0,
		closes: 24,
		signs: [[497, 67, 59, 15]],
		glow: [501, 50],
	},
	{
		name: "Imports",
		type: "regional",
		door: 601,
		opens: 8,
		closes: 19,
		signs: [[571, 67, 59, 15]],
		glow: [573, 56],
	},
] as const;

export interface ShopDetails {
	name: string;
	/** Which of the shortcuts in src/starts.ts it stands for. */
	type: string;
	x: number;
	width: number;
	/** The middle of the door. */
	door: number;
	opens: number;
	/** Hours past 24 are after midnight. */
	closes: number;
	/** Lit parts of the picture, with the light they cast on the wall. */
	signs: ReadonlyArray<Box>;
	/** Left edge and width of the light on the road. */
	glow: readonly [x: number, width: number];
}

export const shops: ReadonlyArray<ShopDetails> = details.map((shop, index) => {
	const [x = 0, width = 0] = map.shops[index] ?? [];
	return { ...shop, x, width };
});

export function isOpen(shop: ShopDetails, hour: number): boolean {
	return (hour >= shop.opens && hour < shop.closes) || hour + 24 < shop.closes;
}
