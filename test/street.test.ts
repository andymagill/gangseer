import { describe, expect, it } from "vite-plus/test";
import { kinds } from "../src/kinds.ts";
import type { CityEvent, Vehicle } from "../src/street/city.ts";
import { blockWidth, City } from "../src/street/city.ts";
import { clockDots, clockText } from "../src/street/clock.ts";
import type { ShopDetails } from "../src/street/shops.ts";
import { isOpen, shops } from "../src/street/shops.ts";

const secondsPerDay = 180;
const frame = 1 / 30;

/** The same "random" numbers on every run. */
function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return state / 2 ** 32;
	};
}

function shopNamed(name: string): ShopDetails {
	const shop = shops.find((item) => item.name === name);
	if (shop === undefined) {
		throw new Error(`No shop named ${name}`);
	}
	return shop;
}

function openHours(name: string): Array<number> {
	const shop = shopNamed(name);
	return Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => isOpen(shop, hour));
}

/** Runs a city, calls `check` after every step, and counts what happened. */
function run(
	{ hour = 8, seconds = secondsPerDay, width = blockWidth, seed = 1 },
	check: (city: City) => void = () => {},
): Record<CityEvent, number> {
	const counts = { customer: 0, shutter: 0, "bus-doors": 0 };
	const city = new City({
		hour,
		weather: "clear",
		random: seeded(seed),
		onEvent: (event) => {
			counts[event] += 1;
		},
	});
	city.setWidth(width);
	for (let step = 0; step < seconds / frame; step += 1) {
		city.step(frame);
		check(city);
	}
	return counts;
}

describe("storefronts", () => {
	it("stand for every kind of group, and for second-hand ones", () => {
		expect(shops.map(({ type }) => type).toSorted()).toEqual(
			[...kinds.map(({ type }) => type), "second-hand"].toSorted(),
		);
	});

	it("keep their opening hours, also after midnight", () => {
		expect(openHours("Dojo")).toEqual([16, 17, 18, 19, 20, 21, 22]);
		expect(openHours("Net Cafe")).toEqual([0, ...Array.from({ length: 17 }, (_, i) => i + 7)]);
		expect(openHours("Arcade")).toEqual([0, 1, 2, ...Array.from({ length: 12 }, (_, i) => i + 12)]);
		expect(openHours("LAN 24H")).toHaveLength(24);
	});

	it("are found by their place on every block", () => {
		const city = new City({ hour: 12, weather: "clear" });
		for (const shop of shops) {
			expect(city.shopAt(shop.door)?.name).toBe(shop.name);
			expect(city.shopAt(shop.door - blockWidth)?.name).toBe(shop.name);
		}
		expect(city.shopAt(215)).toBeUndefined();
	});
});

describe("city", () => {
	it("passes a day in three minutes", () => {
		const city = new City({ hour: 8, weather: "clear" });
		for (let step = 0; step < secondsPerDay * 30; step += 1) {
			city.step(frame);
		}
		expect(city.hour).toBeCloseTo(8, 5);
	});

	it("opens and shuts the shops at their hours", () => {
		const city = new City({ hour: 15.9, weather: "clear", random: seeded(1) });
		const dojo = city.shops.find(({ name }) => name === "Dojo");
		expect(dojo?.shutter).toBe(0);
		for (let step = 0; step < 90; step += 1) {
			city.step(frame);
		}
		expect(dojo?.shutter).toBe(1);
	});

	it.each([blockWidth, 1280])(
		"lets people visit open shops and leave at closing, %i wide",
		(width) => {
			const shut = new Set<string>();
			const { customer } = run({ width, seconds: secondsPerDay * 2 }, (city) => {
				for (const shop of city.shops) {
					if (shop.shutter < 1 && !isOpen(shop, city.hour)) {
						shut.add(shop.name);
						expect(shop.customers).toBe(0);
					}
				}
			});
			expect(customer).toBeGreaterThan(10);
			expect(shut.size).toBe(shops.length - 1);
		},
	);

	it.each([1, 2, 3])("keeps vehicles in a lane apart, run %i", (seed) => {
		const lanes = { far: 0, near: 0 };
		const { "bus-doors": busStops } = run(
			{ seed, width: 1280, seconds: secondsPerDay * 2 },
			({ vehicles }) => {
				for (const lane of ["far", "near"] as const) {
					const inLane = vehicles
						.filter((vehicle) => vehicle.lane === lane)
						.toSorted((a, b) => a.x - b.x);
					lanes[lane] += inLane.length;
					let last: Vehicle | undefined;
					for (const vehicle of inLane) {
						if (last !== undefined) {
							expect(vehicle.x - (last.x + last.width)).toBeGreaterThan(0);
						}
						last = vehicle;
					}
				}
			},
		);
		expect(lanes.far).toBeGreaterThan(0);
		expect(lanes.near).toBeGreaterThan(0);
		expect(busStops).toBeGreaterThan(3);
	});

	it("only rains under a covered sky, and has every kind of weather", () => {
		const seen = new Set<string>();
		run({ seconds: secondsPerDay * 4 }, (city) => {
			seen.add(city.weather);
			if (city.rain > 0) {
				expect(city.cover).toBeGreaterThan(0.6);
			}
		});
		expect([...seen].toSorted()).toEqual(["clear", "cloudy", "rain"]);
	});
});

describe("clock", () => {
	it("shows both styles", () => {
		expect(clockText(0, true)).toBe("12:00 AM");
		expect(clockText(21.6, true)).toBe("9:30 PM");
		expect(clockText(9.99, false)).toBe("09:50");
	});

	it("has dots for every character it can show", () => {
		for (const character of "0123456789:APM") {
			expect(clockDots(character).length).toBeGreaterThan(1);
		}
	});
});
