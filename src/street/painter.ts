import cloudsUrl from "../../assets/street/clouds.png";
import dayOpenUrl from "../../assets/street/day-open.png";
import dayShutUrl from "../../assets/street/day-shut.png";
import map from "../../assets/street/map.json";
import nightOpenUrl from "../../assets/street/night-open.png";
import nightShutUrl from "../../assets/street/night-shut.png";
import peopleUrl from "../../assets/street/people.png";
import skyDayUrl from "../../assets/street/sky-day.png";
import skyNightUrl from "../../assets/street/sky-night.png";
import vehicleBoxes from "../../assets/street/vehicles.json";
import vehiclesUrl from "../../assets/street/vehicles.png";
import type { City, Person, Vehicle } from "./city.ts";
import { blockWidth, busStopX } from "./city.ts";
import { clockCharacterWidth, clockDots, clockText } from "./clock.ts";

const streetHeight = 156;
/** Where the wheels of each lane touch the road. */
const roadY = { far: 140, near: 153 };
const clock = { x: 256, y: 35, width: 49 };
const outline = "#140f18";
const umbrellas = [
	["#ff3fc4", "#b0128a"],
	["#b6f22c", "#6fa312"],
	["#2b9cf0", "#1a62a8"],
	["#3a3448", "#241f30"],
] as const;

type Picture = HTMLImageElement | HTMLCanvasElement;

interface Pictures {
	day: { shut: Picture; open: Picture; sky: Picture };
	night: { shut: Picture; open: Picture; sky: Picture };
	people: Picture;
	peopleAtNight: Picture;
	vehicles: Picture;
	vehiclesAtNight: Picture;
	clouds: Picture;
	cloudsAtNight: Picture;
	cloudsInRain: Picture;
}

interface Cloud {
	picture: number;
	/** Across and down the sky, from 0 to 1. */
	x: number;
	y: number;
	speed: number;
	/** Clouds with a low rank arrive first. */
	rank: number;
}

interface Drop {
	x: number;
	y: number;
	speed: number;
	/** How far down the road it lands, from 0 to 1. */
	landing: number;
}

function newContext(width: number, height: number): CanvasRenderingContext2D {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return contextOf(canvas);
}

function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
	const context = canvas.getContext("2d");
	if (context === null) {
		throw new Error("This browser cannot draw the street");
	}
	return context;
}

async function load(url: string): Promise<HTMLImageElement> {
	const image = new Image();
	image.src = url;
	await image.decode();
	return image;
}

/** A copy of a picture with a color laid over its solid parts. */
function tint(picture: Picture, color: string): HTMLCanvasElement {
	const context = newContext(picture.width, picture.height);
	context.drawImage(picture, 0, 0);
	context.globalCompositeOperation = "source-atop";
	context.fillStyle = color;
	context.fillRect(0, 0, picture.width, picture.height);
	return context.canvas;
}

/** Fades with a fixed pattern of pixels instead of see-through ones, as old consoles did. */
function dither(x: number, y: number, amount: number): boolean {
	const pattern = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
	return amount > ((pattern[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16;
}

function headlightBeam(): HTMLCanvasElement {
	const context = newContext(34, 12);
	context.fillStyle = "#ffe7a0";
	for (let x = 0; x < 34; x += 1) {
		for (let y = 0; y < 12; y += 1) {
			const inBeam = Math.abs(y - 3 - x * 0.16) < 2 + x * 0.13;
			if (inBeam && dither(x, y, (1 - x / 34) * 0.6)) {
				context.fillRect(x, y, 1, 1);
			}
		}
	}
	return context.canvas;
}

/** The share of windows with a light on. */
function litWindows(hour: number): number {
	if (hour < 6) {
		return hour < 1 ? 0.3 : 0.15;
	}
	return hour < 18 ? 0.55 : 0.7;
}

export class Painter {
	readonly #context: CanvasRenderingContext2D;
	readonly #pictures: Pictures;
	readonly #beam = headlightBeam();
	readonly #blocks = {
		day: newContext(blockWidth, streetHeight),
		night: newContext(blockWidth, streetHeight),
	};
	readonly #windows = map.windows.map((box) => ({ box, seed: Math.random() }));
	readonly #clouds: Array<Cloud> = Array.from({ length: 14 }, (_, index) => ({
		picture: index % map.clouds.length,
		x: Math.random(),
		y: Math.random(),
		speed: 1.5 + Math.random() * 2.5,
		rank: (index * 0.37 + 0.1) % 1,
	}));
	readonly #drops: Array<Drop> = Array.from({ length: 400 }, () => ({
		x: Math.random(),
		y: Math.random(),
		speed: 130 + Math.random() * 40,
		landing: Math.random(),
	}));
	#painted = "";
	#pageColor = "";
	#pageEdge: CanvasPattern | null = null;

	private constructor(canvas: HTMLCanvasElement, pictures: Pictures) {
		this.#context = contextOf(canvas);
		this.#pictures = pictures;
	}

	static async create(canvas: HTMLCanvasElement): Promise<Painter> {
		const [dayShut, dayOpen, daySky, nightShut, nightOpen, nightSky, people, vehicles, clouds] =
			await Promise.all([
				load(dayShutUrl),
				load(dayOpenUrl),
				load(skyDayUrl),
				load(nightShutUrl),
				load(nightOpenUrl),
				load(skyNightUrl),
				load(peopleUrl),
				load(vehiclesUrl),
				load(cloudsUrl),
			]);
		return new Painter(canvas, {
			day: { shut: dayShut, open: dayOpen, sky: daySky },
			night: { shut: nightShut, open: nightOpen, sky: nightSky },
			people,
			peopleAtNight: tint(people, "rgb(24 14 48 / 16%)"),
			vehicles,
			vehiclesAtNight: tint(vehicles, "rgb(24 14 48 / 30%)"),
			clouds,
			cloudsAtNight: tint(clouds, "rgb(24 14 48 / 80%)"),
			cloudsInRain: tint(clouds, "rgb(58 78 104 / 50%)"),
		});
	}

	/** The bottom of the street fades into this color. */
	setPageColor(color: string): void {
		this.#pageColor = color;
		this.#pageEdge = null;
	}

	/** Draws the part of the city that starts at `left`. */
	draw(city: City, left: number): void {
		const context = this.#context;
		const { width, height } = context.canvas;
		const top = height - streetHeight;
		this.#paintBlocks(city);
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.imageSmoothingEnabled = false;
		this.#drawSky(city, left, top);
		this.#acrossBlocks(this.#blocks.day.canvas, 1, left, top);
		this.#acrossBlocks(this.#blocks.night.canvas, city.darkness, left, top);
		if (city.rain > 0) {
			context.globalAlpha = city.rain * 0.28;
			context.fillStyle = "#1a2238";
			context.fillRect(0, top + 112, width, streetHeight - 112);
			context.globalAlpha = 1;
		}
		this.#drawPageEdge(width, height);

		// From here on, positions are those of the city.
		context.setTransform(1, 0, 0, 1, -left, top);
		for (let x = this.#firstBlock(left); x < left + width; x += blockWidth) {
			this.#drawClock(city.hour, x);
		}
		this.#drawBusStop(city.darkness);
		for (const person of city.people.toSorted((a, b) => a.y - b.y)) {
			this.#drawPerson(person, city);
		}
		for (const lane of ["far", "near"] as const) {
			for (const vehicle of city.vehicles) {
				if (vehicle.lane === lane) {
					this.#drawVehicle(vehicle, city);
				}
			}
		}
		if (city.rain > 0) {
			this.#drawRain(city, left, width, top);
		}
	}

	#firstBlock(left: number): number {
		return Math.floor(left / blockWidth) * blockWidth;
	}

	#acrossBlocks(picture: Picture, alpha: number, left: number, top: number): void {
		const context = this.#context;
		if (alpha <= 0) {
			return;
		}
		context.globalAlpha = alpha;
		for (let x = this.#firstBlock(left) - left; x < context.canvas.width; x += blockWidth) {
			context.drawImage(picture, x, top);
		}
		context.globalAlpha = 1;
	}

	/** Repaints the street by day and by night, if a light or shutter has changed. */
	#paintBlocks(city: City): void {
		const shopLights = city.shops.map((shop) => ({
			shop,
			lit: shop.shutter === 1 && Math.floor(shop.flicker * 6) % 3 !== 1,
		}));
		const windowsOn = this.#windows.map(
			({ seed }) =>
				(seed + Math.floor(city.hour * 2 + seed * 9) * 0.381) % 1 < litWindows(city.hour),
		);
		const state = [windowsOn, shopLights.map(({ shop, lit }) => [shop.shutter, lit])].join();
		if (state === this.#painted) {
			return;
		}
		this.#painted = state;
		for (const time of ["day", "night"] as const) {
			const { shut, open } = this.#pictures[time];
			const context = this.#blocks[time];
			const copyOpen = (x: number, y: number, width: number, height: number): void => {
				context.drawImage(open, x, y, width, height, x, y, width, height);
			};
			context.clearRect(0, 0, blockWidth, streetHeight);
			context.drawImage(shut, 0, 0);
			for (const [index, { box }] of this.#windows.entries()) {
				const [x = 0, y = 0, width = 0, height = 0] = box;
				if (windowsOn[index] === true) {
					copyOpen(x, y, width, height);
				}
			}
			for (const { shop, lit } of shopLights) {
				const x = shop.x - 1;
				const width = shop.width + 2;
				const shutter = Math.round(22 * (1 - shop.shutter));
				if (shop.shutter > 0) {
					copyOpen(x, 90, width, 22);
				}
				if (shop.shutter > 0 && shutter > 0) {
					// The bottom of the shutter comes down first.
					context.drawImage(shut, x, 112 - shutter, width, shutter, x, 90, width, shutter);
				}
				if (lit) {
					for (const sign of shop.signs) {
						copyOpen(...sign);
					}
					const [glowX, glowWidth] = shop.glow;
					copyOpen(glowX, 129, glowWidth, 27);
				}
			}
		}
	}

	#drawSky(city: City, left: number, top: number): void {
		const context = this.#context;
		const { width, height } = context.canvas;
		const { darkness } = city;
		for (const [picture, color, alpha] of [
			[this.#pictures.day.sky, "#1583e0", 1],
			[this.#pictures.night.sky, "#140f26", darkness],
		] as const) {
			context.globalAlpha = alpha;
			context.fillStyle = color;
			context.fillRect(0, 0, width, top);
			this.#acrossBlocks(picture, alpha, left, top);
		}
		const gray = Math.max(0, city.cover - 0.5) * 2;
		context.globalAlpha = gray * 0.75;
		context.fillStyle = darkness > 0.5 ? "#2a2440" : "#7a8fa6";
		context.fillRect(0, 0, width, height);

		const track = city.width + 260;
		for (const cloud of this.#clouds) {
			const shown = Math.min(1, (city.cover - cloud.rank) * 5);
			const [sourceX = 0, cloudWidth = 0, cloudHeight = 0] = map.clouds[cloud.picture] ?? [];
			if (shown <= 0) {
				continue;
			}
			const drift = (cloud.x + (city.time * cloud.speed) / track) % 1;
			const x = Math.round(drift * track - 130 + city.left - left);
			const y = Math.round(cloud.y * (top + 28) - 6);
			for (const [picture, alpha] of [
				[this.#pictures.clouds, 1 - darkness],
				[this.#pictures.cloudsInRain, gray * (1 - darkness)],
				[this.#pictures.cloudsAtNight, darkness],
			] as const) {
				context.globalAlpha = shown * alpha;
				context.drawImage(
					picture,
					sourceX,
					0,
					cloudWidth,
					cloudHeight,
					x,
					y,
					cloudWidth,
					cloudHeight,
				);
			}
		}
		context.globalAlpha = 1;
	}

	#drawPageEdge(width: number, height: number): void {
		const context = this.#context;
		const rows = 9;
		if (this.#pageEdge === null) {
			const edge = newContext(4, rows);
			edge.fillStyle = this.#pageColor;
			for (let y = 0; y < rows; y += 1) {
				for (let x = 0; x < 4; x += 1) {
					if (dither(x, y + 3, (y + 1) / rows)) {
						edge.fillRect(x, y, 1, 1);
					}
				}
			}
			this.#pageEdge = context.createPattern(edge.canvas, "repeat-x");
		}
		if (this.#pageEdge !== null) {
			context.save();
			context.translate(0, height - rows);
			context.fillStyle = this.#pageEdge;
			context.fillRect(0, 0, width, rows);
			context.restore();
		}
	}

	/** The sign on the pizza shop's roof. */
	#drawClock(hour: number, blockX: number): void {
		const context = this.#context;
		const text = clockText(hour).split("");
		const textWidth = text.reduce((sum, next) => sum + clockCharacterWidth(next), -1);
		let x = blockX + clock.x + Math.ceil((clock.width - textWidth) / 2);
		context.fillStyle = "#c6f832";
		for (const character of text) {
			for (const [dotX, dotY] of clockDots(character)) {
				context.fillRect(x + dotX, clock.y + dotY, 1, 1);
			}
			x += clockCharacterWidth(character);
		}
	}

	/** Draws part of a picture, with its night version over it as it gets dark. */
	#drawSprite(
		name: "people" | "vehicles",
		darkness: number,
		source: { x: number; y: number; width: number; height: number },
		x: number,
		y: number,
	): void {
		const context = this.#context;
		for (const [picture, alpha] of [
			[this.#pictures[name], 1],
			[this.#pictures[`${name}AtNight`], darkness],
		] as const) {
			context.globalAlpha = alpha;
			context.drawImage(
				picture,
				source.x,
				source.y,
				source.width,
				source.height,
				x,
				y,
				source.width,
				source.height,
			);
		}
		context.globalAlpha = 1;
	}

	#drawBusStop(darkness: number): void {
		const [x = 0, width = 0, height = 0] = vehicleBoxes.stop;
		this.#drawSprite("vehicles", darkness, { x, y: 0, width, height }, busStopX, 124 - height);
	}

	#drawPerson(person: Person, city: City): void {
		const context = this.#context;
		const size = 16;
		const x = Math.round(person.x);
		const y = Math.round(person.y);
		const still = person.doing === "stand" || person.doing === "wait-for-bus";
		// The picture has three frames each of facing left, down, up and right.
		let facing = person.direction === 1 ? 3 : 0;
		if (still) {
			facing = person.facing === "viewer" ? 1 : 2;
		} else if (person.doing === "enter") {
			facing = 2;
		} else if (person.doing === "leave") {
			facing = 1;
		}
		const frame = still ? 0 : ([0, 1, 0, 2][Math.floor(person.stride) % 4] ?? 0);
		context.fillStyle = "rgb(12 8 18 / 35%)";
		context.fillRect(x + 3, y - 1, 10, 2);
		this.#drawSprite(
			"people",
			city.darkness,
			{ x: (facing * 3 + frame) * size, y: person.look * size, width: size, height: size },
			x,
			y - size,
		);
		const outside = person.doing !== "enter" && person.doing !== "leave";
		if (city.rain > 0.3 && outside && person.umbrella !== undefined) {
			this.#drawUmbrella(x + 8, y - 17, person.umbrella);
		}
	}

	#drawUmbrella(x: number, y: number, color: number): void {
		const context = this.#context;
		const [light, dark] = umbrellas[color] ?? umbrellas[0];
		context.fillStyle = outline;
		context.fillRect(x - 4, y - 5, 8, 1);
		context.fillRect(x - 6, y - 4, 12, 1);
		context.fillRect(x - 8, y - 3, 16, 3);
		context.fillRect(x, y, 1, 7);
		context.fillStyle = light;
		context.fillRect(x - 4, y - 4, 8, 1);
		context.fillRect(x - 6, y - 3, 12, 1);
		context.fillRect(x - 7, y - 2, 14, 1);
		context.fillStyle = dark;
		context.fillRect(x + 1, y - 4, 3, 1);
		context.fillRect(x + 2, y - 3, 4, 1);
		context.fillRect(x + 2, y - 2, 5, 1);
	}

	#drawVehicle(vehicle: Vehicle, city: City): void {
		const context = this.#context;
		const [sourceX = 0, width = 0, height = 0] = vehicleBoxes[vehicle.kind];
		const road = roadY[vehicle.lane];
		const x = Math.round(vehicle.x);
		const bump = vehicle.speed > 4 && Math.floor(vehicle.x / 11) % 5 === 0 ? 1 : 0;
		const y = road - height + bump;
		context.fillStyle = "rgb(12 8 18 / 40%)";
		context.fillRect(x + 2, road - 1, width - 4, 2);
		context.save();
		if (vehicle.lane === "far") {
			// The pictures face right.
			context.translate(x * 2 + width, 0);
			context.scale(-1, 1);
		}
		this.#drawSprite("vehicles", city.darkness, { x: sourceX, y: 0, width, height }, x, y);
		const lamps = Math.max(city.darkness, city.rain * 0.7);
		if (lamps > 0.3) {
			context.globalAlpha = lamps;
			context.drawImage(this.#beam, x + width - 1, y + height - 9);
			context.fillStyle = "#fff3c4";
			context.fillRect(x + width - 2, y + height - 7, 2, 2);
			context.fillStyle = "#ff3b3b";
			context.fillRect(x, y + height - 7, 1, 2);
		}
		context.restore();
	}

	#drawRain(city: City, left: number, width: number, top: number): void {
		const context = this.#context;
		const height = streetHeight + top;
		context.fillStyle = "rgb(205 228 255 / 55%)";
		for (const drop of this.#drops.slice(0, Math.round(width * 0.34 * city.rain))) {
			const fallen = drop.y * height + city.time * drop.speed;
			const y = fallen % height;
			// Each time a drop starts again, it falls somewhere else.
			const across = (drop.x + Math.floor(fallen / height) * 0.618) % 1;
			const x = Math.floor(across * width + left - y * 0.18 + 14);
			const landing = top + 113 + drop.landing * 40;
			if (y < landing) {
				context.fillRect(x, Math.floor(y - top), 1, 3);
				context.fillRect(x + 1, Math.floor(y - top) - 2, 1, 2);
			} else if (y < landing + 14) {
				const splash = Math.floor(landing - top);
				context.fillRect(x - 1, splash, 1, 1);
				context.fillRect(x + 1, splash, 1, 1);
				if (y > landing + 6) {
					context.fillRect(x - 2, splash - 1, 1, 1);
					context.fillRect(x + 2, splash - 1, 1, 1);
				}
			}
		}
	}
}
