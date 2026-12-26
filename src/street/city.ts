import vehicleBoxes from "../../assets/street/vehicles.json";
import type { Check } from "./checks.ts";
import { listOf, numberFrom, oneOf, optional, shape, wholeNumberFrom } from "./checks.ts";
import type { ShopDetails } from "./shops.ts";
import { isOpen, shops } from "./shops.ts";

// The city itself, without any drawing. All distances are in the pixels of the street picture.

/** The street picture repeats after this many pixels. */
export const blockWidth = 640;
export const busStopX = 470;

const secondsPerDay = 180;
const doorY = 113;
const peopleLooks = 17;
const umbrellaColors = 4;
/** The Y positions that people walk along. */
const highestLane = 121;
const lowestLane = 125;
/** Seconds between buses, at the least. */
const busEvery = 28;

type Points = ReadonlyArray<readonly [hour: number, value: number]>;

/** How dark it is, from 0 to 1. */
const darkness: Points = [
	[0, 1],
	[5, 1],
	[7, 0],
	[17.5, 0],
	[20, 1],
	[24, 1],
];
const walkers: Points = [
	[0, 0.5],
	[3, 0.2],
	[5, 0.15],
	[8, 0.8],
	[12, 1],
	[15, 0.8],
	[18, 1],
	[22, 0.8],
	[24, 0.5],
];
const traffic: Points = [
	[0, 0.35],
	[3, 0.15],
	[5, 0.25],
	[8, 1],
	[11, 0.7],
	[17, 1],
	[20, 0.7],
	[24, 0.35],
];

export type Weather = "clear" | "cloudy" | "rain";

/** How much of the sky is covered, how hard it rains, how many seconds it lasts, and what follows. */
const weathers: Record<
	Weather,
	{ cover: number; rain: number; lasts: [number, number]; next: Array<Weather> }
> = {
	clear: { cover: 0.22, rain: 0, lasts: [35, 60], next: ["cloudy"] },
	cloudy: { cover: 0.65, rain: 0, lasts: [20, 40], next: ["clear", "rain", "rain"] },
	rain: { cover: 1, rain: 1, lasts: [30, 50], next: ["cloudy"] },
};

export type VehicleKind = Exclude<keyof typeof vehicleBoxes, "stop">;

/** How common each vehicle is. The bus has a timetable instead. */
const vehicleShares: ReadonlyArray<readonly [kind: VehicleKind, share: number]> = [
	["sedan", 3],
	["sedan_blue", 3],
	["sedan_vintage", 2],
	["rounded_red", 3],
	["sports_yellow", 1],
	["suv_large", 2],
	["suv", 2],
	["station", 2],
	["taxi", 4],
	["van", 2],
	["van_large", 2],
	["truckdelivery", 2],
	["vendor", 1],
	["police", 1],
	["ambulance", 1],
];

export interface Shop extends ShopDetails {
	/** From 0, shut, to 1, open. */
	shutter: number;
	customers: number;
	/** Seconds until the next customer leaves. */
	wait: number;
	/** Seconds that the lights still flicker after opening. */
	flicker: number;
}

export interface Person {
	x: number;
	y: number;
	/** The row in the picture of people. */
	look: number;
	umbrella: number | undefined;
	direction: -1 | 1;
	facing: "viewer" | "shops";
	doing: "walk" | "stand" | "wait-for-bus" | "enter" | "leave";
	/** Distance walked, for the walking frames. */
	stride: number;
	/** The Y position they walk along. */
	lane: number;
	speed: number;
	wait: number;
	goal: { shop: Shop; x: number } | undefined;
}

export interface Vehicle {
	kind: VehicleKind;
	/** The far lane goes left and the near lane goes right. */
	lane: "far" | "near";
	x: number;
	width: number;
	speed: number;
	topSpeed: number;
	stopped: number;
	boarded: boolean;
}

/** Everything that the next page needs to go on with the same city. */
export interface SavedCity {
	version: typeof savedVersion;
	seed: number;
	hour: number;
	weather: Weather;
	cover: number;
	rain: number;
	time: number;
	width: number;
	weatherLeft: number;
	nextPerson: number;
	nextVehicle: { far: number; near: number };
	nextBus: number;
	nextHorn: number;
	nextTune: number;
	/** In the order of the street. */
	shops: Array<Pick<Shop, "shutter" | "customers" | "wait" | "flicker">>;
	people: Array<
		Omit<Person, "goal"> & {
			/** The shop is its place in the list above. */
			goal?: { shop: number; x: number } | undefined;
		}
	>;
	vehicles: Array<Omit<Vehicle, "width">>;
}

/** Raise this when a saved city from before a change would no longer make sense after it. */
const savedVersion = 1;
const longestTime = 1e8;
const widestStreet = 10_000;

/** Seconds until something happens. Some wait below 0 for a chance, such as an open arcade. */
const countdown = numberFrom(-longestTime, 120);
const place = numberFrom(-widestStreet, widestStreet);

const isSavedCity: Check<SavedCity> = shape<SavedCity>({
	version: oneOf(savedVersion),
	seed: wholeNumberFrom(0, 2 ** 32 - 1),
	hour: numberFrom(0, 24),
	weather: oneOf("clear", "cloudy", "rain"),
	cover: numberFrom(0, 1),
	rain: numberFrom(0, 1),
	time: numberFrom(0, longestTime),
	width: wholeNumberFrom(blockWidth, widestStreet),
	weatherLeft: countdown,
	nextPerson: countdown,
	nextVehicle: shape({ far: countdown, near: countdown }),
	nextBus: numberFrom(0, longestTime),
	nextHorn: countdown,
	nextTune: countdown,
	shops: listOf(
		shape({
			shutter: numberFrom(0, 1),
			customers: wholeNumberFrom(0, 1000),
			wait: countdown,
			flicker: numberFrom(0, 1),
		}),
		shops.length,
		shops.length,
	),
	people: listOf(
		shape({
			x: place,
			y: numberFrom(doorY, lowestLane),
			look: wholeNumberFrom(0, peopleLooks - 1),
			umbrella: optional(wholeNumberFrom(0, umbrellaColors - 1)),
			direction: oneOf(-1, 1),
			facing: oneOf("viewer", "shops"),
			doing: oneOf("walk", "stand", "wait-for-bus", "enter", "leave"),
			stride: numberFrom(0, longestTime),
			lane: wholeNumberFrom(highestLane, lowestLane),
			speed: numberFrom(1, 50),
			wait: countdown,
			goal: optional(shape({ shop: wholeNumberFrom(0, shops.length - 1), x: place })),
		}),
		0,
		1000,
	),
	vehicles: listOf(
		shape({
			kind: oneOf("bus", ...vehicleShares.map(([kind]) => kind)),
			lane: oneOf("far", "near"),
			x: place,
			speed: numberFrom(0, 100),
			topSpeed: numberFrom(10, 100),
			stopped: numberFrom(0, 60),
			boarded: oneOf(true, false),
		}),
		0,
		1000,
	),
});

/** What happens in the city that can be heard. A customer rings the bell on the shop's door. */
export type CityEvent = "customer" | "shutter" | "bus-doors" | "horn" | "arcade";

/** Where it happened, and which vehicle it was. */
type OnEvent = (event: CityEvent, x: number, vehicle?: Vehicle) => void;

interface CityOptions {
	hour: number;
	weather: Weather;
	random?: () => number;
	onEvent?: OnEvent;
}

function clamp(value: number, low: number, high: number): number {
	return Math.max(low, Math.min(high, value));
}

/** The value at an hour, on straight lines between the points. */
function valueAt(points: Points, hour: number): number {
	let [fromHour, fromValue] = points[0] ?? [0, 0];
	for (const [toHour, toValue] of points) {
		if (hour < toHour) {
			return fromValue + ((toValue - fromValue) * (hour - fromHour)) / (toHour - fromHour);
		}
		[fromHour, fromValue] = [toHour, toValue];
	}
	return fromValue;
}

export class City {
	/** Decides the clouds, raindrops and lit windows. */
	seed: number;
	hour: number;
	weather: Weather;
	/** How much of the sky is covered, from 0 to 1. */
	cover: number;
	/** How hard it rains, from 0 to 1. */
	rain: number;
	/** Seconds since the start. */
	time = 0;
	width = blockWidth;
	readonly shops: Array<Shop>;
	people: Array<Person> = [];
	vehicles: Array<Vehicle> = [];

	readonly #random: () => number;
	readonly #onEvent: OnEvent;
	#weatherLeft: number;
	#nextPerson = 0;
	#nextVehicle = { far: 0, near: 1.5 };
	#nextBus = 12;
	#nextHorn = 6;
	#nextTune = 2;

	constructor({ hour, weather, random = Math.random, onEvent = () => {} }: CityOptions) {
		this.hour = hour;
		this.weather = weather;
		this.cover = weathers[weather].cover;
		this.rain = weathers[weather].rain;
		this.#random = random;
		this.#onEvent = onEvent;
		this.seed = Math.floor(random() * 2 ** 32);
		this.#weatherLeft = this.#between(...weathers[weather].lasts);
		this.shops = shops.map((shop) => ({ ...shop, shutter: 0, customers: 0, wait: 2, flicker: 0 }));
		this.settleShops();
		this.#fill(this.left, this.right);
	}

	/** The left edge of the city. Wide screens show more than one block, centered on the first. */
	get left(): number {
		return Math.floor((blockWidth - this.width) / 2);
	}

	get right(): number {
		return this.left + this.width;
	}

	get darkness(): number {
		return valueAt(darkness, this.hour);
	}

	/** How busy the road is, from 0 to 1. */
	get traffic(): number {
		return valueAt(traffic, this.hour);
	}

	get openShops(): number {
		return this.shops.filter((shop) => isOpen(shop, this.hour)).length;
	}

	/** The storefront at a place on the street, if there is one. */
	shopAt(x: number): Shop | undefined {
		const inBlock = ((x % blockWidth) + blockWidth) % blockWidth;
		return this.shops.find((shop) => inBlock >= shop.x - 2 && inBlock < shop.x + shop.width + 2);
	}

	/** Everyone stays on the street, and the shops open and shut as the city goes on. */
	setHour(hour: number): void {
		this.hour = hour;
	}

	/** Opens and shuts the shops at once, for a city that stands still. */
	settleShops(): void {
		for (const shop of this.shops) {
			const goal = isOpen(shop, this.hour) ? 1 : 0;
			if (shop.shutter !== goal) {
				shop.shutter = goal;
				shop.customers = this.#wholeNumber(1, 3);
			}
			if (goal === 0) {
				shop.customers = 0;
			}
			shop.flicker = 0;
		}
	}

	/** Keeps everyone who still fits, and fills only the space that is new. */
	setWidth(width: number): void {
		const { left, right } = this;
		this.width = Math.max(blockWidth, width);
		this.#clearOutside();
		this.#fill(this.left, left);
		this.#fill(right, this.right);
	}

	/** The city as it is now, as plain values. */
	save(): SavedCity {
		return {
			version: savedVersion,
			seed: this.seed,
			hour: this.hour,
			weather: this.weather,
			cover: this.cover,
			rain: this.rain,
			time: this.time,
			width: this.width,
			weatherLeft: this.#weatherLeft,
			nextPerson: this.#nextPerson,
			nextVehicle: { ...this.#nextVehicle },
			nextBus: this.#nextBus,
			nextHorn: this.#nextHorn,
			nextTune: this.#nextTune,
			shops: this.shops.map(({ shutter, customers, wait, flicker }) => ({
				shutter,
				customers,
				wait,
				flicker,
			})),
			people: this.people.map(({ goal, ...person }) => ({
				...person,
				goal: goal && { shop: this.shops.indexOf(goal.shop), x: goal.x },
			})),
			vehicles: this.vehicles.map(({ width: _, ...vehicle }) => vehicle),
		};
	}

	/** Goes on with a saved city. Returns false, and changes nothing, if it makes no sense. */
	restore(saved: unknown): boolean {
		if (
			!isSavedCity(saved) ||
			saved.nextBus > saved.time + busEvery ||
			saved.people.some(({ doing, goal }) => doing === "enter" && goal === undefined)
		) {
			return false;
		}
		this.seed = saved.seed;
		this.hour = saved.hour;
		this.weather = saved.weather;
		this.cover = saved.cover;
		this.rain = saved.rain;
		this.time = saved.time;
		this.width = saved.width;
		this.#weatherLeft = saved.weatherLeft;
		this.#nextPerson = saved.nextPerson;
		this.#nextVehicle = { ...saved.nextVehicle };
		this.#nextBus = saved.nextBus;
		this.#nextHorn = saved.nextHorn;
		this.#nextTune = saved.nextTune;
		for (const [index, shop] of this.shops.entries()) {
			Object.assign(shop, saved.shops[index]);
		}
		this.people = saved.people.map(({ goal, umbrella, ...person }) => {
			const shop = goal && this.shops[goal.shop];
			return { ...person, umbrella, goal: goal && shop && { shop, x: goal.x } };
		});
		this.vehicles = saved.vehicles.map((vehicle) => {
			const [, width = 0] = vehicleBoxes[vehicle.kind];
			return { ...vehicle, width };
		});
		this.#clearOutside();
		return true;
	}

	step(seconds: number): void {
		this.time += seconds;
		this.hour = (this.hour + (seconds * 24) / secondsPerDay) % 24;
		this.#stepWeather(seconds);
		for (const shop of this.shops) {
			this.#stepShop(shop, seconds);
		}
		this.#stepPeople(seconds);
		this.#stepVehicles(seconds);
		this.#stepHorns(seconds);
		this.#stepArcade(seconds);
	}

	#between(low: number, high: number): number {
		return low + this.#random() * (high - low);
	}

	#wholeNumber(low: number, high: number): number {
		return Math.floor(this.#between(low, high + 1));
	}

	#pick<T>(items: ReadonlyArray<T>): T | undefined {
		return items[Math.floor(this.#random() * items.length)];
	}

	/** Fills a part of the street as if the city had been running for a while. */
	#fill(from: number, to: number): void {
		if (to <= from) {
			return;
		}
		// The rest of the division is left to chance, or a window that grows bit by bit stays empty.
		const share = (this.#peopleWanted() * (to - from)) / this.width;
		const arrivals = Math.floor(share + this.#random());
		for (let index = 0; index < arrivals; index += 1) {
			this.people.push(this.#newPerson(this.#between(from, to)));
		}
		for (const lane of ["far", "near"] as const) {
			let x = this.left + this.#between(60, 160);
			while (x < this.right - 60) {
				const kind = this.#randomVehicle();
				if (x >= from && x < to && this.#hasRoom(lane, kind, x)) {
					this.#addVehicle(lane, kind, x);
				}
				x += this.#between(110, 300) / (0.4 + this.traffic);
			}
		}
	}

	#hasRoom(lane: Vehicle["lane"], kind: VehicleKind, x: number): boolean {
		const [, width = 0] = vehicleBoxes[kind];
		return this.vehicles.every(
			(other) => other.lane !== lane || other.x > x + width + 20 || other.x + other.width < x - 20,
		);
	}

	/** Takes away everyone past the edges, where they can't be seen. */
	#clearOutside(): void {
		this.people = this.people.filter((person) => this.#isOnStreet(person));
		this.vehicles = this.vehicles.filter(
			({ x, width }) => x + width > this.left - 60 && x < this.right + 60,
		);
	}

	#isOnStreet({ x }: Person): boolean {
		return x > this.left - 20 && x < this.right + 4;
	}

	#stepWeather(seconds: number): void {
		this.#weatherLeft -= seconds;
		if (this.#weatherLeft <= 0) {
			this.weather = this.#pick(weathers[this.weather].next) ?? "clear";
			this.#weatherLeft = this.#between(...weathers[this.weather].lasts);
		}
		const goal = weathers[this.weather];
		this.cover += clamp(goal.cover - this.cover, -seconds / 7, seconds / 7);
		// Rain waits for the clouds to arrive, and stops before they leave.
		const rain = this.cover > 0.9 ? goal.rain : 0;
		this.rain += clamp(rain - this.rain, -seconds / 3, seconds / 5);
	}

	#stepShop(shop: Shop, seconds: number): void {
		const open = isOpen(shop, this.hour);
		shop.flicker = Math.max(0, shop.flicker - seconds);
		if (shop.customers > 0) {
			// Everyone leaves more quickly at closing time, and the shutter waits for them.
			shop.wait -= open ? seconds : seconds * 3;
			if (shop.wait <= 0) {
				shop.wait = open ? this.#between(3, 9) : this.#between(0.8, 1.6);
				shop.customers -= 1;
				this.#leaveShop(shop);
			}
			if (!open) {
				return;
			}
		}
		const goal = open ? 1 : 0;
		if (shop.shutter === goal) {
			return;
		}
		if (shop.shutter === 0 || shop.shutter === 1) {
			this.#onEvent("shutter", shop.x + shop.width / 2);
		}
		shop.shutter = clamp(shop.shutter + (open ? seconds : -seconds) / 1.6, 0, 1);
		if (shop.shutter === 1) {
			shop.flicker = 0.9;
			shop.wait = 4;
		}
	}

	#peopleWanted(): number {
		const share = valueAt(walkers, this.hour) * (1 - this.rain * 0.3);
		return Math.round((share * 15 * this.width) / blockWidth);
	}

	#newPerson(x?: number): Person {
		const direction = this.#random() < 0.5 ? -1 : 1;
		const lane = this.#wholeNumber(highestLane, lowestLane);
		return {
			x: x ?? (direction === 1 ? this.left - 16 : this.right),
			y: lane,
			look: this.#wholeNumber(0, peopleLooks - 1),
			umbrella: this.#random() < 0.6 ? this.#wholeNumber(0, umbrellaColors - 1) : undefined,
			direction,
			facing: "viewer",
			doing: "walk",
			stride: this.#between(0, 9),
			lane,
			speed: this.#between(11, 19),
			wait: 0,
			goal: undefined,
		};
	}

	/** Where to stand for a shop's door, once for each copy of the shop on a wide screen. */
	#doors(shop: Shop): Array<number> {
		const doors: Array<number> = [];
		const first = Math.floor(this.left / blockWidth);
		for (let x = first * blockWidth + shop.door - 8; x < this.right - 16; x += blockWidth) {
			if (x > this.left) {
				doors.push(x);
			}
		}
		return doors;
	}

	#leaveShop(shop: Shop): void {
		const person = this.#newPerson(this.#pick(this.#doors(shop)));
		person.y = doorY;
		person.doing = "leave";
		this.people.push(person);
	}

	/** Picks an open shop further along the way they are walking. */
	#chooseShop(person: Person): void {
		person.goal = this.#pick(
			this.shops
				.filter((shop) => shop.shutter === 1 && isOpen(shop, this.hour))
				.flatMap((shop) => this.#doors(shop).map((x) => ({ shop, x })))
				.filter(({ x }) => (x - person.x) * person.direction > 10),
		);
	}

	#stepPeople(seconds: number): void {
		this.#nextPerson -= seconds;
		if (this.#nextPerson <= 0) {
			this.#nextPerson = this.#between(0.4, 1.6);
			if (this.people.length < this.#peopleWanted()) {
				this.people.push(this.#newPerson());
			}
		}
		this.people = this.people.filter((person) => this.#stepPerson(person, seconds));
		this.#queueForBus();
	}

	/** Returns whether the person is still on the street. */
	#stepPerson(person: Person, seconds: number): boolean {
		if (person.doing === "wait-for-bus") {
			return true;
		}
		if (person.doing === "stand") {
			person.wait -= seconds;
			if (person.wait <= 0) {
				person.doing = "walk";
			}
			return true;
		}
		person.stride += (seconds * person.speed) / 2.6;
		if (person.doing === "leave") {
			person.y = Math.min(person.lane, person.y + seconds * 9);
			if (person.y === person.lane) {
				person.doing = "walk";
			}
			return true;
		}
		if (person.doing === "enter" && person.goal !== undefined) {
			const { shop } = person.goal;
			if (shop.shutter < 1) {
				person.doing = "leave";
				person.goal = undefined;
				return true;
			}
			person.y -= seconds * 9;
			if (person.y > doorY) {
				return true;
			}
			shop.customers += 1;
			this.#onEvent("customer", person.x);
			return false;
		}
		return this.#walk(person, seconds);
	}

	#walk(person: Person, seconds: number): boolean {
		const hurry = 1 + this.rain * (person.umbrella === undefined ? 0.7 : 0.2);
		person.x += person.direction * person.speed * hurry * seconds;
		if (person.goal !== undefined) {
			if ((person.goal.x - person.x) * person.direction <= 0) {
				if (person.goal.shop.shutter === 1) {
					person.x = person.goal.x;
					person.doing = "enter";
				} else {
					// They found it shut.
					person.goal = undefined;
					this.#pause(person, "shops", 1.5);
				}
			}
		} else if (this.#random() < seconds * 0.05) {
			this.#chooseShop(person);
		} else if (this.#random() < seconds * 0.025) {
			this.#pause(person, this.#random() < 0.5 ? "shops" : "viewer", this.#between(1, 4));
		}
		return this.#isOnStreet(person);
	}

	#pause(person: Person, facing: Person["facing"], seconds: number): void {
		person.doing = "stand";
		person.facing = facing;
		person.wait = seconds;
	}

	#queueForBus(): void {
		const waiting = this.people.filter(({ doing }) => doing === "wait-for-bus").length;
		if (waiting >= 3) {
			return;
		}
		const place = busStopX + 6 + waiting * 9;
		const next = this.people.find(
			({ doing, goal, x }) => doing === "walk" && goal === undefined && Math.abs(x - place) < 1,
		);
		if (next !== undefined && this.#random() < 0.1) {
			next.doing = "wait-for-bus";
			next.facing = "viewer";
		}
	}

	/** Takes in everyone who waits for the bus, and lets some others off. */
	#swapPassengers(): void {
		this.people = this.people.filter(({ doing }) => doing !== "wait-for-bus");
		const leaving = this.#wholeNumber(1, 3);
		for (let index = 0; index < leaving; index += 1) {
			const person = this.#newPerson(busStopX - 8 + index * 9);
			this.#pause(person, "viewer", 0.5 + index * 0.6);
			this.people.push(person);
		}
		this.#onEvent("bus-doors", busStopX);
	}

	#randomVehicle(): VehicleKind {
		let share = this.#between(0, 1) * vehicleShares.reduce((sum, [, next]) => sum + next, 0);
		const found = vehicleShares.find(([, next]) => {
			share -= next;
			return share < 0;
		});
		return found?.[0] ?? "sedan";
	}

	#addVehicle(lane: Vehicle["lane"], kind: VehicleKind, x?: number): void {
		const [, width = 0] = vehicleBoxes[kind];
		const topSpeed = kind === "bus" ? 30 : this.#between(34, 52);
		this.vehicles.push({
			kind,
			lane,
			x: x ?? (lane === "near" ? this.left - width - 8 : this.right + 8),
			width,
			speed: topSpeed,
			topSpeed,
			stopped: 0,
			boarded: false,
		});
	}

	#stepVehicles(seconds: number): void {
		for (const lane of ["far", "near"] as const) {
			this.#nextVehicle[lane] -= seconds;
			if (this.#nextVehicle[lane] <= 0) {
				this.#nextVehicle[lane] = this.#between(1.6, 6) / (0.3 + this.traffic);
				this.#sendVehicle(lane);
			}
		}
		this.vehicles = this.vehicles.filter((vehicle) => this.#stepVehicle(vehicle, seconds));
	}

	/** Now and then someone honks, most likely a driver who is held up. Bus drivers don't. */
	#stepHorns(seconds: number): void {
		this.#nextHorn -= seconds;
		if (this.#nextHorn > 0) {
			return;
		}
		const drivers = this.vehicles.filter(
			({ kind, x, width }) => kind !== "bus" && x + width > this.left && x < this.right,
		);
		const heldUp = drivers.filter(({ speed, topSpeed }) => speed < topSpeed * 0.7);
		const vehicle = this.#pick(heldUp.length > 0 ? heldUp : drivers);
		if (vehicle !== undefined) {
			this.#nextHorn = this.#between(9, 24) / (0.4 + this.traffic);
			this.#onEvent("horn", vehicle.x + vehicle.width / 2, vehicle);
		}
	}

	/** While the arcade is open, its machines play a few notes every now and then. */
	#stepArcade(seconds: number): void {
		this.#nextTune -= seconds;
		const arcade = this.shops.find(({ name }) => name === "Arcade");
		if (this.#nextTune <= 0 && arcade?.shutter === 1) {
			this.#nextTune = this.#between(2, 6);
			this.#onEvent("arcade", arcade.door);
		}
	}

	#sendVehicle(lane: Vehicle["lane"]): void {
		const blocked = this.vehicles.some(
			(vehicle) =>
				vehicle.lane === lane &&
				(lane === "near"
					? vehicle.x < this.left + 10
					: vehicle.x + vehicle.width > this.right - 10),
		);
		if (blocked) {
			return;
		}
		if (lane === "far" && this.time > this.#nextBus) {
			this.#nextBus = this.time + busEvery;
			this.#addVehicle(lane, "bus");
		} else {
			this.#addVehicle(lane, this.#randomVehicle());
		}
	}

	/** Returns whether the vehicle is still on the street. */
	#stepVehicle(vehicle: Vehicle, seconds: number): boolean {
		const near = vehicle.lane === "near";
		let goal = vehicle.topSpeed;
		for (const other of this.vehicles) {
			if (other.lane !== vehicle.lane || (near ? other.x <= vehicle.x : other.x >= vehicle.x)) {
				continue;
			}
			const gap = near
				? other.x - (vehicle.x + vehicle.width)
				: vehicle.x - (other.x + other.width);
			if (gap < 40) {
				goal = Math.min(goal, gap < 7 ? 0 : other.speed * 0.9 + (gap - 7) * 0.6);
			}
		}
		if (vehicle.kind === "bus" && vehicle.stopped <= 4) {
			const gap = vehicle.x - (busStopX - 14);
			if (gap < 34 && gap > -4) {
				goal = Math.min(goal, Math.max(0, gap * 1.4));
			}
			if (gap < 2 && gap > -6) {
				goal = 0;
				vehicle.speed = 0;
				vehicle.stopped += seconds;
				if (vehicle.stopped > 1.2 && !vehicle.boarded) {
					vehicle.boarded = true;
					this.#swapPassengers();
				}
			}
		}
		vehicle.speed = Math.max(
			0,
			vehicle.speed + clamp(goal - vehicle.speed, -70 * seconds, 24 * seconds),
		);
		vehicle.x += (near ? 1 : -1) * vehicle.speed * seconds;
		return near ? vehicle.x < this.right + 60 : vehicle.x > this.left - vehicle.width - 60;
	}
}
