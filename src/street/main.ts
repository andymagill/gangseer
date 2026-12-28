import { blockWidth, City } from "./city.ts";
import type { View } from "./hearing.ts";
import { carriesOver, SoundSwitch } from "./hearing.ts";
import { Painter } from "./painter.ts";
import type { Saved } from "./saved.ts";
import { readSaved, storageKey, writeSaved } from "./saved.ts";
import { canPlaySound, StreetSpeaker } from "./sound.ts";

// Runs the street in the page header. The page works without it: the header then shows a
// still picture, and the links on the page do the same as the storefronts.

const root = document.documentElement;
const nightTheme = matchMedia("(prefers-color-scheme: dark)");
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** The browser throws when storage is blocked. */
function storage(): Storage | undefined {
	try {
		return sessionStorage;
	} catch {
		return undefined;
	}
}

function theme(): "day" | "night" {
	return (root.dataset.theme ?? (nightTheme.matches ? "night" : "day")) === "day" ? "day" : "night";
}

const startingHour = { day: 12.5, night: 21.5 };
const startingWeather = { day: "cloudy", night: "rain" } as const;

function weatherName(city: City): string {
	if (city.weather === "clear") {
		return city.darkness < 0.5 ? "Sunny" : "Clear";
	}
	return city.weather === "cloudy" ? "Cloudy" : "Rain";
}

function find<T extends Element>(selector: string): T {
	const element = document.querySelector<T>(selector);
	if (element === null) {
		throw new Error(`The page has no ${selector}`);
	}
	return element;
}

interface ShopLink {
	address: string;
	label: string;
}

function isShopLink(value: unknown): value is ShopLink {
	return (
		typeof value === "object" &&
		value !== null &&
		"address" in value &&
		typeof value.address === "string" &&
		value.address.startsWith("/") &&
		"label" in value &&
		typeof value.label === "string"
	);
}

/** The addresses that src/layout.ts gives some pages for storefronts without a link there. */
function readShops(canvas: HTMLCanvasElement): Map<string, ShopLink> {
	try {
		const shops: unknown = JSON.parse(canvas.dataset.shops ?? "{}");
		return new Map<string, ShopLink>(
			typeof shops === "object" && shops !== null
				? Object.entries(shops).filter((entry): entry is [string, ShopLink] => isShopLink(entry[1]))
				: [],
		);
	} catch {
		return new Map<string, ShopLink>();
	}
}

async function start(): Promise<void> {
	const street = find<HTMLElement>("#street");
	const canvas = find<HTMLCanvasElement>("#street canvas");
	const status = find<HTMLElement>("#street-status");
	const button = find<HTMLButtonElement>("#street-run");
	// A page that Cloudflare kept from before this button has none.
	const soundButton = document.querySelector<HTMLButtonElement>("#street-sound");
	const painter = await Painter.create(canvas);

	const saved = readSaved(storage());
	let speaker: StreetSpeaker | undefined;
	const city = new City({
		hour: startingHour[theme()],
		weather: startingWeather[theme()],
		onEvent: (event, x, vehicle) => {
			speaker?.play(event, x, view(), vehicle);
		},
	});
	city.restore(saved.city);
	// A narrow screen starts at the pizza shop, whose roof has the clock.
	let look = saved.look ?? 226;
	/** What the visitor chose with the button. Until then, the city follows the device. */
	let chosen = saved.moving;
	const shouldMove = (): boolean => chosen ?? !lessMotion.matches;
	let moving = shouldMove();
	let onScreen = true;
	/** The visitor is on another page, and the browser keeps this one for the Back button. */
	let away = false;
	let frame = 0;

	const viewLeft = (): number => {
		const left = Math.round(look - canvas.width / 2);
		return Math.max(city.left, Math.min(city.right - canvas.width, left));
	};
	const view = (): View => ({ left: viewLeft(), width: canvas.width });
	const draw = (): void => {
		painter.draw(city, viewLeft());
		const text = `${weatherName(city)}, ${city.openShops} of ${city.shops.length} shops open`;
		if (status.textContent !== text) {
			status.textContent = text;
		}
	};

	const resize = (): void => {
		const { clientWidth, clientHeight } = street;
		const scale = clientWidth < 1700 ? 2 : 3;
		const width = Math.ceil(clientWidth / scale);
		const height = Math.ceil(clientHeight / scale);
		const cityWidth = Math.max(blockWidth, width);
		if (canvas.width === width && canvas.height === height && city.width === cityWidth) {
			return;
		}
		canvas.width = width;
		canvas.height = height;
		// Whole multiples only, so that every pixel stays square.
		canvas.style.width = `${width * scale}px`;
		canvas.style.height = `${height * scale}px`;
		if (city.width !== cityWidth) {
			city.setWidth(cityWidth);
		}
		draw();
	};

	let last = 0;
	const animate = (now: number): void => {
		frame = requestAnimationFrame(animate);
		// About 30 pictures a second is plenty for pixel art.
		if (now - last < 30) {
			return;
		}
		city.step(Math.min(0.1, (now - last) / 1000));
		last = now;
		draw();
		speaker?.update(city, view());
	};
	const showSound = (): void => {
		if (soundButton === null) {
			return;
		}
		// A paused city is silent, so there is nothing to turn on or off until it plays again.
		const audible = sound.on && moving;
		soundButton.disabled = !moving;
		soundButton.dataset.sound = audible ? "on" : "off";
		soundButton.setAttribute("aria-label", audible ? "Turn the sound off" : "Turn the sound on");
	};
	const sound = new SoundSwitch({
		makeSpeaker: () => {
			speaker = new StreetSpeaker();
			return speaker;
		},
		onChange: showSound,
	});
	const update = (): void => {
		const inUse = moving && !away && !document.hidden;
		const running = inUse && onScreen;
		if (running && frame === 0) {
			last = performance.now();
			frame = requestAnimationFrame(animate);
		} else if (!running && frame !== 0) {
			cancelAnimationFrame(frame);
			frame = 0;
		}
		street.dataset.state = moving ? "moving" : "paused";
		button.setAttribute("aria-label", moving ? "Pause the city" : "Play the city");
		showSound();
		sound.setCityRuns(running, inUse && !onScreen);
	};

	const save = (): void => {
		const state: Saved = {
			city: city.save(),
			look,
			...(chosen !== undefined && { moving: chosen }),
			sound: sound.wanted,
			leftAt: Date.now(),
		};
		writeSaved(storage(), state);
	};

	const applyTheme = (): void => {
		painter.setPageColor(getComputedStyle(document.body).backgroundColor);
		draw();
	};
	const changeTheme = (): void => {
		city.setHour(startingHour[theme()]);
		if (!moving) {
			city.settleShops();
		}
		applyTheme();
	};

	applyTheme();
	resize();
	update();
	status.hidden = false;
	button.hidden = false;
	// src/theme.js holds the last page's street on the screen until now.
	document.dispatchEvent(new Event("street-ready"));
	if (soundButton !== null && canPlaySound()) {
		soundButton.hidden = false;
		soundButton.addEventListener("click", () => {
			sound.press();
		});
		if (carriesOver(saved, Date.now())) {
			sound.carryOn();
		}
	}

	button.addEventListener("click", () => {
		moving = !moving;
		// What the device asks for anyway is no choice, so a later change on the device still counts.
		chosen = moving === lessMotion.matches ? moving : undefined;
		update();
	});
	lessMotion.addEventListener("change", () => {
		if (lessMotion.matches) {
			// Asking the device for less motion is the newer choice.
			chosen = undefined;
		}
		moving = shouldMove();
		update();
	});
	new MutationObserver(changeTheme).observe(root, { attributeFilter: ["data-theme"] });
	nightTheme.addEventListener("change", () => {
		if (root.dataset.theme === undefined) {
			changeTheme();
		}
	});
	// On wide windows only the padding changes, so the content alone would never tell.
	new ResizeObserver(resize).observe(street, { box: "border-box" });
	new IntersectionObserver((entries) => {
		onScreen = entries.at(-1)?.isIntersecting ?? true;
		update();
	}).observe(street);
	document.addEventListener("visibilitychange", () => {
		// A phone may close a hidden tab without another word, and load the page again later.
		if (document.hidden && !away) {
			save();
		}
		update();
	});
	addEventListener("pagehide", () => {
		save();
		away = true;
		update();
		// The browser may keep this page for the Back button, and must not keep its sound.
		sound.turnOff();
	});
	/** Takes over the city as the visitor last saw it, on whichever page that was. */
	const catchUp = (): void => {
		const latest = readSaved(storage());
		if (city.restore(latest.city)) {
			look = latest.look ?? look;
			chosen = latest.moving;
			moving = shouldMove();
		}
		resize();
		draw();
		update();
		if (carriesOver(latest, Date.now())) {
			sound.carryOn();
		} else {
			sound.turnOff();
		}
	};
	addEventListener("pageshow", ({ persisted }) => {
		if (persisted) {
			away = false;
			catchUp();
		}
	});
	// A page that the Back button brings back may show before the other page has saved the city.
	// Only pages in the same tab share this storage, so nothing else can cause this.
	addEventListener("storage", ({ key }) => {
		if (key === storageKey && !away) {
			catchUp();
		}
	});

	const shops = readShops(canvas);
	/**
	 * Where the storefront under the pointer leads: the page's own link for it, or else the address
	 * that the page gave for it.
	 */
	const linkAt = (event: MouseEvent): { label: string; open: () => void } | null => {
		const box = canvas.getBoundingClientRect();
		const scale = box.width / canvas.width;
		const x = (event.clientX - box.left) / scale + viewLeft();
		const y = (event.clientY - box.bottom) / scale + 156;
		const shop = y > 56 && y < 113 ? city.shopAt(x) : undefined;
		if (shop === undefined) {
			return null;
		}
		const link = document.querySelector<HTMLAnchorElement>(`a[data-kind="${shop.type}"]`);
		if (link !== null) {
			return { label: link.textContent.trim(), open: () => link.click() };
		}
		const given = shops.get(shop.type);
		return given === undefined
			? null
			: { label: given.label, open: () => location.assign(given.address) };
	};
	let drag: { x: number; look: number } | undefined;
	let dragged = false;
	canvas.addEventListener("pointerdown", (event) => {
		drag = { x: event.clientX, look: viewLeft() + canvas.width / 2 };
		dragged = false;
	});
	addEventListener("pointermove", (event) => {
		if (drag === undefined || canvas.width >= city.width) {
			return;
		}
		const distance = event.clientX - drag.x;
		dragged ||= Math.abs(distance) > 6;
		look = drag.look - (distance * canvas.width) / canvas.clientWidth;
		if (frame === 0) {
			draw();
		}
	});
	for (const end of ["pointerup", "pointercancel"]) {
		addEventListener(end, () => {
			drag = undefined;
		});
	}
	canvas.addEventListener("mousemove", (event) => {
		const link = linkAt(event);
		canvas.style.cursor = link === null ? "" : "pointer";
		canvas.title = link?.label ?? "";
	});
	canvas.addEventListener("click", (event) => {
		if (!dragged) {
			linkAt(event)?.open();
		}
	});
}

start().catch((error: unknown) => {
	console.warn("The street stays still.", error);
});
