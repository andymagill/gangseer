import type { Weather } from "./city.ts";
import { blockWidth, City } from "./city.ts";
import { Painter } from "./painter.ts";

// Runs the street in the page header. The page works without it: the header then shows a
// still picture, and the links to each kind of group do the same as the storefronts.

/** What a visit remembers from page to page, so that the city doesn't start over. */
interface Saved {
	hour?: number;
	weather?: Weather;
	/** The middle of the view, on screens that show only a part of the street. */
	look?: number;
	moving?: boolean;
}

const storageKey = "street";
const root = document.documentElement;
const nightTheme = matchMedia("(prefers-color-scheme: dark)");
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** Only this script writes the entry, so its fields can be trusted. */
function isSaved(value: unknown): value is Saved {
	return typeof value === "object" && value !== null;
}

function readSaved(): Saved {
	try {
		const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}");
		return isSaved(saved) ? saved : {};
	} catch {
		return {}; // Storage is blocked.
	}
}

function save(state: Saved): void {
	try {
		sessionStorage.setItem(storageKey, JSON.stringify(state));
	} catch {
		// The city starts over on the next page.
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

async function start(): Promise<void> {
	const street = find<HTMLElement>("#street");
	const canvas = find<HTMLCanvasElement>("#street canvas");
	const status = find<HTMLElement>("#street-status");
	const button = find<HTMLButtonElement>("#street-run");
	const painter = await Painter.create(canvas);

	const saved = readSaved();
	const city = new City({
		hour: saved.hour ?? startingHour[theme()],
		weather: saved.weather ?? startingWeather[theme()],
	});
	// A narrow screen starts at the pizza shop, whose roof has the clock.
	let look = saved.look ?? 226;
	let moving = saved.moving ?? !lessMotion.matches;
	let onScreen = true;
	let frame = 0;

	const viewLeft = (): number => {
		const left = Math.round(look - canvas.width / 2);
		return Math.max(city.left, Math.min(city.right - canvas.width, left));
	};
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
		if (canvas.width === width && canvas.height === height) {
			return;
		}
		canvas.width = width;
		canvas.height = height;
		// Whole multiples only, so that every pixel stays square.
		canvas.style.width = `${width * scale}px`;
		canvas.style.height = `${height * scale}px`;
		if (Math.max(blockWidth, width) !== city.width) {
			city.setWidth(width);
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
	};
	const update = (): void => {
		const running = moving && onScreen && !document.hidden;
		if (running && frame === 0) {
			last = performance.now();
			frame = requestAnimationFrame(animate);
		} else if (!running && frame !== 0) {
			cancelAnimationFrame(frame);
			frame = 0;
		}
		street.dataset.state = moving ? "moving" : "paused";
		button.setAttribute("aria-label", moving ? "Pause the city" : "Play the city");
	};

	const applyTheme = (): void => {
		painter.setPageColor(getComputedStyle(document.body).backgroundColor);
		draw();
	};
	const changeTheme = (): void => {
		city.setHour(startingHour[theme()]);
		applyTheme();
	};

	applyTheme();
	resize();
	update();
	status.hidden = false;
	button.hidden = false;

	button.addEventListener("click", () => {
		moving = !moving;
		update();
	});
	lessMotion.addEventListener("change", () => {
		moving = !lessMotion.matches;
		update();
	});
	new MutationObserver(changeTheme).observe(root, { attributeFilter: ["data-theme"] });
	nightTheme.addEventListener("change", () => {
		if (root.dataset.theme === undefined) {
			changeTheme();
		}
	});
	new ResizeObserver(resize).observe(street);
	new IntersectionObserver((entries) => {
		onScreen = entries.at(-1)?.isIntersecting ?? true;
		update();
	}).observe(street);
	document.addEventListener("visibilitychange", update);
	addEventListener("pagehide", () => {
		save({ hour: city.hour, weather: city.weather, look, moving });
	});

	/** The page's own link for the storefront under the pointer. */
	const linkAt = (event: MouseEvent): HTMLAnchorElement | null => {
		const box = canvas.getBoundingClientRect();
		const scale = box.width / canvas.width;
		const x = (event.clientX - box.left) / scale + viewLeft();
		const y = (event.clientY - box.bottom) / scale + 156;
		const shop = y > 56 && y < 113 ? city.shopAt(x) : undefined;
		return shop === undefined
			? null
			: document.querySelector<HTMLAnchorElement>(`a[data-kind="${shop.type}"]`);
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
		canvas.title = link?.textContent.trim() ?? "";
	});
	canvas.addEventListener("click", (event) => {
		if (!dragged) {
			linkAt(event)?.click();
		}
	});
}

start().catch((error: unknown) => {
	console.warn("The street stays still.", error);
});
