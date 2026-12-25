import { describe, expect, it } from "vite-plus/test";
import { kinds } from "../src/kinds.ts";
import type { CityEvent, Vehicle } from "../src/street/city.ts";
import { blockWidth, City } from "../src/street/city.ts";
import { clockDots, clockText } from "../src/street/clock.ts";
import type { Speaker } from "../src/street/hearing.ts";
import { carriesOver, loudnessAt, panAt, SoundSwitch } from "../src/street/hearing.ts";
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
	const counts = { customer: 0, shutter: 0, "bus-doors": 0, horn: 0, arcade: 0 };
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

/** Every event of two days, with the city as it was at that moment. */
function listen(check: (city: City, event: CityEvent, x: number, vehicle?: Vehicle) => void) {
	const city: City = new City({
		hour: 8,
		weather: "clear",
		random: seeded(1),
		onEvent: (event, x, vehicle) => {
			check(city, event, x, vehicle);
		},
	});
	for (let step = 0; step < (secondsPerDay * 2) / frame; step += 1) {
		city.step(frame);
	}
}

/** A sound switch with a pretend speaker that writes down what it is told. */
function makeSwitch({ allowed = true, runs = true } = {}) {
	const calls: Array<string> = [];
	const speaker: Speaker = {
		start: () => {
			calls.push("start");
			return allowed ? Promise.resolve() : Promise.reject(new Error("Not allowed"));
		},
		rest: () => {
			calls.push("rest");
		},
		close: () => {
			calls.push("close");
		},
	};
	const sound = new SoundSwitch({
		makeSpeaker: () => {
			calls.push("make");
			return speaker;
		},
		onChange: () => {},
	});
	sound.setCityRuns(runs);
	return { sound, calls };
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

describe("events that can be heard", () => {
	it("has a horn now and then, from a vehicle on the street that isn't the bus", () => {
		const times: Array<number> = [];
		listen((city, event, x, vehicle) => {
			if (event !== "horn") {
				return;
			}
			times.push(city.time);
			expect(vehicle).toBeDefined();
			expect(vehicle?.kind).not.toBe("bus");
			expect(city.vehicles).toContain(vehicle);
			expect(x).toBeCloseTo((vehicle?.x ?? 0) + (vehicle?.width ?? 0) / 2, 5);
		});
		expect(times.length).toBeGreaterThan(10);
		for (const [index, time] of times.slice(1).entries()) {
			expect(time - (times[index] ?? 0)).toBeGreaterThan(6);
		}
	});

	it("has arcade tunes at the arcade's door, only while it is open", () => {
		let tunes = 0;
		listen((city, event, x) => {
			if (event === "arcade") {
				tunes += 1;
				expect(x).toBe(shopNamed("Arcade").door);
				expect(isOpen(shopNamed("Arcade"), city.hour)).toBe(true);
			}
		});
		expect(tunes).toBeGreaterThan(20);
	});

	it("has a shutter at every shop that opens and shuts, twice a day", () => {
		const heard = new Map<string | undefined, number>();
		listen((city, event, x) => {
			if (event === "shutter") {
				const name = city.shopAt(x)?.name;
				heard.set(name, (heard.get(name) ?? 0) + 1);
			}
		});
		expect(heard.size).toBe(shops.length - 1);
		expect(new Set(heard.values())).toEqual(new Set([4]));
	});

	it("has a bell at the door of an open shop", () => {
		listen((city, event, x) => {
			if (event === "customer") {
				expect(city.shopAt(x)?.shutter).toBe(1);
			}
		});
	});
});

describe("hearing", () => {
	const view = { left: 100, width: 400 };

	it("places a sound where it is on the screen", () => {
		expect(panAt(300, view)).toBe(0);
		expect(panAt(100, view)).toBe(-0.8);
		expect(panAt(500, view)).toBe(0.8);
		expect(panAt(200, view)).toBeCloseTo(-0.4);
		expect(panAt(-900, view)).toBe(-0.8);
	});

	it("is loudest in the middle, and silent well past the edges", () => {
		expect(loudnessAt(300, view)).toBe(1);
		expect(loudnessAt(500, view)).toBeCloseTo(0.375);
		expect(loudnessAt(100, view)).toBeCloseTo(0.375);
		expect(loudnessAt(700, view)).toBe(0);
	});

	it("goes on to the next page, but not to the next visit", () => {
		expect(carriesOver({ sound: true, leftAt: 1000 }, 3000)).toBe(true);
		expect(carriesOver({ sound: false, leftAt: 1000 }, 3000)).toBe(false);
		expect(carriesOver({ sound: true, leftAt: 1000 }, 3_600_000)).toBe(false);
		expect(carriesOver({ sound: true }, 3000)).toBe(false);
		expect(carriesOver({}, 3000)).toBe(false);
	});
});

describe("sound button", () => {
	it("starts off, without touching the speakers", async () => {
		const { sound, calls } = makeSwitch();
		await scheduler.wait(0);
		expect(sound.on).toBe(false);
		expect(calls).toEqual([]);
	});

	it("turns on with one press and off with the next", async () => {
		const { sound, calls } = makeSwitch();
		sound.press();
		await scheduler.wait(0);
		expect(sound.on).toBe(true);
		expect(calls).toEqual(["make", "start"]);
		sound.press();
		await scheduler.wait(0);
		expect(sound.on).toBe(false);
		expect(sound.wanted).toBe(false);
		expect(calls).toEqual(["make", "start", "close"]);
	});

	it("rests while the city doesn't run, and goes on after that", async () => {
		const { sound, calls } = makeSwitch();
		sound.press();
		await scheduler.wait(0);
		sound.setCityRuns(false);
		sound.setCityRuns(false);
		expect(calls).toEqual(["make", "start", "rest"]);
		sound.setCityRuns(true);
		await scheduler.wait(0);
		expect(calls).toEqual(["make", "start", "rest", "start"]);
		expect(sound.on).toBe(true);
	});

	it("stays silent when muted before the city runs again", async () => {
		const { sound, calls } = makeSwitch();
		sound.press();
		sound.setCityRuns(false);
		sound.press();
		sound.setCityRuns(true);
		await scheduler.wait(0);
		expect(sound.on).toBe(false);
		expect(calls).toEqual(["make", "start", "rest", "close"]);
	});

	it("goes back to off when the browser refuses", async () => {
		const { sound, calls } = makeSwitch({ allowed: false });
		sound.press();
		await scheduler.wait(0);
		expect(sound.on).toBe(false);
		expect(calls).toEqual(["make", "start", "close"]);
	});

	it("goes on from the last page, and says so only once there is sound", async () => {
		const { sound } = makeSwitch();
		sound.carryOn();
		expect(sound.on).toBe(false);
		await scheduler.wait(0);
		expect(sound.on).toBe(true);
	});

	it("stays off when the browser doesn't let the last page's sound go on", async () => {
		const { sound, calls } = makeSwitch({ allowed: false });
		sound.carryOn();
		await scheduler.wait(0);
		expect(sound.on).toBe(false);
		expect(sound.wanted).toBe(false);
		expect(calls).toEqual(["make", "start", "close"]);
	});

	it("waits for a paused city before going on from the last page", async () => {
		const { sound, calls } = makeSwitch({ runs: false });
		sound.carryOn();
		await scheduler.wait(0);
		expect(calls).toEqual([]);
		expect(sound.on).toBe(false);
		expect(sound.wanted).toBe(true);
		sound.setCityRuns(true);
		await scheduler.wait(0);
		expect(sound.on).toBe(true);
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
