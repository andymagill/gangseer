import { numberFrom, oneOf } from "./checks.ts";
import type { SavedCity } from "./city.ts";
import type { LeftSound } from "./hearing.ts";

// What a visit remembers from page to page, so that the city doesn't start over. It stays in the
// tab's session storage. src/open/privacy.ts tells visitors what is in it.

export interface Saved extends LeftSound {
	city: SavedCity;
	/** The middle of the view, on screens that show only a part of the street. */
	look: number;
	/** Only if the visitor chose it. Otherwise each page follows the device. */
	moving?: boolean;
}

/** What is left of an entry after its checks. Only the city itself can check the city. */
export interface Found extends LeftSound {
	city?: unknown;
	look?: number;
	moving?: boolean;
}

interface Unchecked {
	city?: unknown;
	look?: unknown;
	moving?: unknown;
	sound?: unknown;
	leftAt?: unknown;
}

/** src/theme.js reads the hour from it too. */
export const storageKey = "street";

const isLook = numberFrom(-10_000, 10_000);
const isTime = numberFrom(0, Number.MAX_SAFE_INTEGER);
const isSwitch = oneOf(true, false);

/** Every field stands on its own, so that a pause outlasts a city that can't be used. */
export function parseSaved(text: string): Found {
	const entry: unknown = JSON.parse(text);
	if (typeof entry !== "object" || entry === null) {
		return {};
	}
	const { city, look, moving, sound, leftAt }: Unchecked = entry;
	return {
		city,
		...(isLook(look) && { look }),
		...(isSwitch(moving) && { moving }),
		...(isSwitch(sound) && { sound }),
		...(isTime(leftAt) && { leftAt }),
	};
}

export function readSaved(storage: Pick<Storage, "getItem"> | undefined): Found {
	try {
		return parseSaved(storage?.getItem(storageKey) ?? "{}");
	} catch {
		return {}; // Storage is blocked or damaged.
	}
}

export function writeSaved(storage: Pick<Storage, "setItem"> | undefined, state: Saved): void {
	try {
		storage?.setItem(storageKey, JSON.stringify(state));
	} catch {
		// The next page goes on from an earlier state, or starts a new city.
	}
}
