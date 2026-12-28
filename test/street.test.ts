import { describe, expect, it } from "vite-plus/test";
import { shopLinks } from "../src/starts.ts";
import type { CityEvent, SavedCity, Vehicle } from "../src/street/city.ts";
import { blockWidth, City } from "../src/street/city.ts";
import { clockDots, clockText } from "../src/street/clock.ts";
import type { Speaker } from "../src/street/hearing.ts";
import { carriesOver, loudnessAt, panAt, SoundSwitch } from "../src/street/hearing.ts";
import type { Saved } from "../src/street/saved.ts";
import { readSaved, writeSaved } from "../src/street/saved.ts";
import { cloudPlaces, makeScenery } from "../src/street/scenery.ts";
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
		rest: (slowly) => {
			calls.push(slowly ? "rest slowly" : "rest");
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
	it("each lead somewhere, also from a page without a link for them", () => {
		expect(shops.map(({ type }) => type).toSorted()).toEqual(Object.keys(shopLinks).toSorted());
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

/** A city that has been running for a while, at noon in the rain unless told otherwise. */
function busyCity({ hour = 12, seconds = 20, width = blockWidth, seed = 1 } = {}): City {
	const city = new City({ hour, weather: "rain", random: seeded(seed) });
	city.setWidth(width);
	runFor(city, seconds);
	return city;
}

function runFor(city: City, seconds: number): void {
	for (let step = 0; step < seconds / frame; step += 1) {
		city.step(frame);
	}
}

/** What the next page finds in the browser's storage. */
function stored(city: City): SavedCity {
	const text = JSON.stringify(city.save());
	const found: SavedCity = JSON.parse(text);
	return found;
}

/** Seconds until the weather changes. */
function weatherLasts(city: City): number {
	const { time, weather } = city;
	while (city.weather === weather) {
		city.step(frame);
	}
	return city.time - time;
}

/** Session storage that holds one entry. */
function memory(entry: string | null = null) {
	return {
		entry,
		getItem(): string | null {
			return this.entry;
		},
		setItem(_: string, value: string): void {
			this.entry = value;
		},
	};
}

/** The new city of the next page, before it finds the old one. */
function nextPage(seed = 99): City {
	return new City({ hour: 21.5, weather: "cloudy", random: seeded(seed) });
}

/** A saved city with other values in some of its fields, of any type. */
function withFields(fields: object): SavedCity {
	return Object.assign(stored(busyCity()), fields);
}

function withPerson(fields: object): SavedCity {
	const city = stored(busyCity());
	Object.assign(city.people[0] ?? {}, fields);
	return city;
}

function withVehicle(fields: object): SavedCity {
	const city = stored(busyCity());
	Object.assign(city.vehicles[0] ?? {}, fields);
	return city;
}

describe("a city on the next page", () => {
	it.each([1, 2, 3, 4, 5])("is the same, and goes on in the same way, run %i", (seed) => {
		const before = busyCity({ seed, seconds: 20 + seed * 23, hour: seed * 4, width: 900 });
		const saved = stored(before);
		// Both get the same luck from here on.
		const next = seeded(7);
		const again = seeded(7);
		const first = new City({ hour: 0, weather: "clear", random: next });
		const second = new City({ hour: 0, weather: "clear", random: again });
		expect(first.restore(saved)).toBe(true);
		expect(second.restore(saved)).toBe(true);
		expect(stored(first)).toEqual(saved);
		expect(first.people).toEqual(before.people);
		expect(first.vehicles).toEqual(before.vehicles);
		expect(first.shops).toEqual(before.shops);
		expect(first.darkness).toBe(before.darkness);
		runFor(first, 60);
		runFor(second, 60);
		expect(stored(first)).toEqual(stored(second));
	});

	it("moves on by a small step, not by a jump", () => {
		const before = busyCity();
		const city = nextPage();
		city.restore(stored(before));
		city.step(frame);
		const places = new Map(before.vehicles.map((vehicle, index) => [index, vehicle.x]));
		for (const [index, x] of places) {
			expect(Math.abs((city.vehicles[index]?.x ?? 0) - x)).toBeLessThan(3);
		}
	});

	it("sends people into the shops of the new page", () => {
		const city = nextPage();
		city.restore(stored(busyCity({ seconds: 40 })));
		const goals = city.people.flatMap(({ goal }) => goal ?? []);
		expect(goals.length).toBeGreaterThan(0);
		for (const { shop } of goals) {
			expect(city.shops).toContain(shop);
		}
	});

	it("keeps the strength of the weather and the time it has left", () => {
		const before = new City({ hour: 12, weather: "clear", random: seeded(3) });
		while (before.rain === 0 || before.rain > 0.5) {
			before.step(frame);
		}
		const city = nextPage();
		city.restore(stored(before));
		expect([city.weather, city.cover, city.rain]).toEqual([
			before.weather,
			before.cover,
			before.rain,
		]);
		expect(weatherLasts(city)).toBeCloseTo(weatherLasts(before), 5);
	});

	it("keeps the bus to its timetable, however often the page changes", () => {
		let city = busyCity({ seconds: 0 });
		const buses: Array<number> = [];
		for (let page = 0; page < 60; page += 1) {
			for (let step = 0; step < 90; step += 1) {
				const before = city.vehicles.filter(({ kind }) => kind === "bus").length;
				city.step(frame);
				if (city.vehicles.filter(({ kind }) => kind === "bus").length > before) {
					buses.push(city.time);
				}
			}
			const next = nextPage(page);
			next.restore(stored(city));
			city = next;
		}
		expect(buses.length).toBeGreaterThanOrEqual(3);
		for (const [index, time] of buses.slice(1).entries()) {
			expect(time - (buses[index] ?? 0)).toBeGreaterThan(28);
		}
	});

	it("takes little room", () => {
		expect(JSON.stringify(busyCity({ width: 1280 }).save()).length).toBeLessThan(20_000);
	});

	const crowded = stored(busyCity());
	it.each<[string, unknown]>([
		["nothing", undefined],
		["null", null],
		["text", "rain"],
		["a list", []],
		["an empty object", {}],
		["an older version", withFields({ version: 0 })],
		["a missing field", withFields({ hour: undefined })],
		["an unknown field", withFields({ extra: 1 })],
		["an hour that is text", withFields({ hour: "12" })],
		["an hour past midnight", withFields({ hour: 25 })],
		["a time that is no number", withFields({ time: Number.NaN })],
		["an endless time", withFields({ time: Infinity })],
		["unknown weather", withFields({ weather: "toString" })],
		["a huge street", withFields({ width: 1e9 })],
		["a bus that never comes", withFields({ nextBus: 1e7 })],
		["weather that never ends", withFields({ weatherLeft: 1e7 })],
		["too few shops", withFields({ shops: [] })],
		["a crowd", withFields({ people: Array.from({ length: 5000 }, () => crowded.people[0]) })],
		["people that are no list", withFields({ people: { length: 1 } })],
		["an unknown person", withPerson({ look: 17 })],
		["a person nowhere", withPerson({ x: null })],
		["a person without a door to enter", withPerson({ doing: "enter", goal: undefined })],
		["a shop that isn't there", withPerson({ goal: { shop: 8, x: 100 } })],
		["an unknown vehicle", withVehicle({ kind: "stop" })],
	])("starts anew from %s", (_, saved) => {
		const city = nextPage();
		const before = stored(city);
		expect(city.restore(saved)).toBe(false);
		expect(stored(city)).toEqual(before);
	});

	it("leaves out whoever is far off the street", () => {
		const city = nextPage();
		expect(city.restore(withVehicle({ x: -9000 }))).toBe(true);
		expect(city.vehicles.every(({ x }) => x > city.left - 200)).toBe(true);
	});
});

describe("switching between day and night", () => {
	it.each([
		["night", 12.5, 21.5],
		["day", 21.5, 12.5],
	])("keeps everyone on the street, to %s", (_, from, to) => {
		const city = busyCity({ hour: from });
		const people = [...city.people];
		const vehicles = [...city.vehicles];
		const places = people.map(({ x }) => x);
		city.setHour(to);
		expect(city.hour).toBe(to);
		expect(city.people).toEqual(people);
		expect(city.vehicles).toEqual(vehicles);
		expect(city.people.map(({ x }) => x)).toEqual(places);
	});

	it("opens and shuts the shops with their shutters, after the last customer", () => {
		const city = busyCity({ hour: 12.5 });
		const shutting = city.shops.filter((shop) => shop.shutter === 1 && !isOpen(shop, 21.5));
		const opening = city.shops.filter((shop) => shop.shutter === 0 && isOpen(shop, 21.5));
		expect(shutting.length).toBeGreaterThan(0);
		expect(opening.length).toBeGreaterThan(0);
		const inside = shutting.reduce((sum, { customers }) => sum + customers, 0);
		expect(inside).toBeGreaterThan(0);
		city.setHour(21.5);
		const halfway = new Set<string>();
		let left = 0;
		for (let step = 0; step < 15 / frame; step += 1) {
			const before = shutting.reduce((sum, { customers }) => sum + customers, 0);
			city.step(frame);
			left += Math.max(0, before - shutting.reduce((sum, { customers }) => sum + customers, 0));
			for (const shop of city.shops) {
				if (shop.shutter > 0 && shop.shutter < 1) {
					halfway.add(shop.name);
				}
			}
			for (const shop of shutting) {
				if (shop.shutter < 1) {
					expect(shop.customers).toBe(0);
				}
			}
		}
		expect(left).toBeGreaterThanOrEqual(inside);
		for (const shop of [...shutting, ...opening]) {
			expect(halfway).toContain(shop.name);
			expect(shop.shutter).toBe(isOpen(shop, city.hour) ? 1 : 0);
		}
	});

	it("opens and shuts the shops at once in a city that stands still", () => {
		const city = busyCity({ hour: 12.5 });
		const people = [...city.people];
		city.setHour(21.5);
		city.settleShops();
		expect(city.people).toEqual(people);
		for (const shop of city.shops) {
			expect(shop.shutter).toBe(isOpen(shop, 21.5) ? 1 : 0);
			if (!isOpen(shop, 21.5)) {
				expect(shop.customers).toBe(0);
			}
		}
	});
});

describe("resizing", () => {
	it("keeps everyone and only fills the space that is new", () => {
		const city = busyCity();
		const { left, right } = city;
		const people = [...city.people];
		const vehicles = [...city.vehicles];
		const saved = JSON.stringify([people, vehicles]);
		city.setWidth(1600);
		expect(city.people.slice(0, people.length)).toEqual(people);
		expect(city.vehicles.slice(0, vehicles.length)).toEqual(vehicles);
		expect(JSON.stringify([people, vehicles])).toBe(saved);
		const newPeople = city.people.slice(people.length);
		const newVehicles = city.vehicles.slice(vehicles.length);
		expect(newPeople.length).toBeGreaterThan(5);
		expect(newVehicles.length).toBeGreaterThan(1);
		for (const { x } of [...newPeople, ...newVehicles]) {
			expect(x < left || x >= right).toBe(true);
			expect(x >= city.left && x < city.right).toBe(true);
		}
	});

	it("only takes away those who no longer fit", () => {
		const city = busyCity({ width: 1600 });
		const people = [...city.people];
		const vehicles = [...city.vehicles];
		city.setWidth(900);
		expect(city.people).toEqual(people.filter(({ x }) => x > city.left - 20 && x < city.right + 4));
		for (const vehicle of vehicles) {
			if (vehicle.x + vehicle.width > city.left && vehicle.x < city.right) {
				expect(city.vehicles).toContain(vehicle);
			}
		}
		expect(city.vehicles.length).toBeLessThan(vehicles.length);
	});

	it("changes nothing when the width stays the same", () => {
		const city = busyCity({ width: 900 });
		const before = stored(city);
		city.setWidth(900);
		expect(stored(city)).toEqual(before);
	});

	it("also fills a window that grows bit by bit", () => {
		const city = busyCity();
		const before = city.people.length;
		for (let width = blockWidth; width <= 1600; width += 4) {
			city.setWidth(width);
		}
		expect(city.people.length).toBeGreaterThan(before + 8);
		expect(city.people.length).toBeLessThan(before + 40);
	});

	it.each([1, 2, 3])("keeps vehicles in a lane apart, run %i", (seed) => {
		const city = busyCity({ seed });
		for (const width of [900, 1300, 700, 1600, 640, 2000]) {
			city.setWidth(width);
			for (const lane of ["far", "near"] as const) {
				const inLane = city.vehicles
					.filter((vehicle) => vehicle.lane === lane)
					.toSorted((a, b) => a.x - b.x);
				for (const [index, vehicle] of inLane.slice(1).entries()) {
					const last = inLane[index];
					expect(vehicle.x - ((last?.x ?? 0) + (last?.width ?? 0))).toBeGreaterThan(0);
				}
			}
			runFor(city, 1);
		}
	});
});

describe("scenery", () => {
	it("is the same for the same city, and different for another", () => {
		expect(makeScenery(12)).toEqual(makeScenery(12));
		expect(makeScenery(12)).not.toEqual(makeScenery(13));
		const before = busyCity();
		const city = nextPage();
		expect(city.seed).not.toBe(before.seed);
		city.restore(stored(before));
		expect(city.seed).toBe(before.seed);
	});

	it("keeps clouds in place when the window gets wider, and drifts them slowly", () => {
		for (const cloud of makeScenery(5).clouds) {
			const narrow = cloudPlaces(cloud, 120, 500, { left: 0, width: 640 });
			const wide = cloudPlaces(cloud, 120, 500, { left: -480, width: 1600 });
			expect(wide).toEqual(expect.arrayContaining(narrow));
			expect(wide.length).toBeGreaterThan(0);
			for (const x of wide) {
				expect(x).toBeGreaterThanOrEqual(-480 - 120);
				expect(x).toBeLessThan(1120);
			}
			const [first = 0] = cloudPlaces(cloud, 120, 500, { left: -2000, width: 4000 });
			const [later = 0] = cloudPlaces(cloud, 120, 500.1, { left: -2000, width: 4000 });
			expect(Math.abs(later - first) % 900).toBeLessThan(0.5);
		}
	});
});

describe("what a visit remembers", () => {
	const blocked = {
		getItem: () => {
			throw new Error("Blocked");
		},
		setItem: () => {
			throw new Error("Full");
		},
	};

	it("comes back as it was", () => {
		const storage = memory();
		const city = busyCity();
		const state: Saved = { city: city.save(), look: 300, moving: false, sound: true, leftAt: 5 };
		writeSaved(storage, state);
		const found = readSaved(storage);
		expect(found).toMatchObject({ look: 300, moving: false, sound: true, leftAt: 5 });
		expect(nextPage().restore(found.city)).toBe(true);
	});

	it("is nothing without storage, or with a damaged entry", () => {
		expect(readSaved(undefined)).toEqual({});
		expect(readSaved(blocked)).toEqual({});
		expect(readSaved(memory())).toEqual({});
		for (const entry of ["", "{", "null", "7", '"rain"', "[]"]) {
			expect(readSaved(memory(entry)).city).toBeUndefined();
		}
		const state: Saved = { city: busyCity().save(), look: 226, moving: true };
		expect(() => {
			writeSaved(blocked, state);
			writeSaved(undefined, state);
		}).not.toThrow();
	});

	it("keeps a pause from an older version of the site, but not its city", () => {
		const old = '{"hour":14.2,"weather":"rain","look":226,"moving":false,"sound":false,"leftAt":9}';
		const found = readSaved(memory(old));
		expect(found).toEqual({ look: 226, moving: false, sound: false, leftAt: 9, city: undefined });
		expect(nextPage().restore(found.city)).toBe(false);
	});

	it("leaves out fields that make no sense", () => {
		const entry = '{"look":1e999,"moving":"yes","sound":1,"leftAt":"now"}';
		expect(readSaved(memory(entry))).toEqual({ city: undefined });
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

	it("fades out slowly only while the street is scrolled away", async () => {
		const { sound, calls } = makeSwitch();
		sound.press();
		await scheduler.wait(0);
		sound.setCityRuns(false, true);
		sound.setCityRuns(false, true);
		expect(calls).toEqual(["make", "start", "rest slowly"]);
		// The tab was hidden or the city paused before the sound was gone.
		sound.setCityRuns(false);
		sound.setCityRuns(false);
		expect(calls).toEqual(["make", "start", "rest slowly", "rest"]);
		sound.setCityRuns(true);
		await scheduler.wait(0);
		sound.setCityRuns(false);
		expect(calls).toEqual(["make", "start", "rest slowly", "rest", "start", "rest"]);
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
