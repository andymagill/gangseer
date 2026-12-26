// Checks for what a page finds in the browser's storage. An older version of the site may have
// left it there, or someone may have changed it, so nothing in it is certain.

export type Check<T> = (value: unknown) => value is T;

export function numberFrom(low: number, high: number): Check<number> {
	return (value): value is number => typeof value === "number" && value >= low && value <= high;
}

export function wholeNumberFrom(low: number, high: number): Check<number> {
	const inRange = numberFrom(low, high);
	return (value): value is number => inRange(value) && Number.isInteger(value);
}

export function oneOf<const T>(...options: ReadonlyArray<T>): Check<T> {
	return (value): value is T => options.some((option) => option === value);
}

export function optional<T>(check: Check<T>): Check<T | undefined> {
	return (value): value is T | undefined => value === undefined || check(value);
}

export function listOf<T>(check: Check<T>, fewest: number, most: number): Check<Array<T>> {
	return (value): value is Array<T> =>
		Array.isArray(value) &&
		value.length >= fewest &&
		value.length <= most &&
		value.every((item) => check(item));
}

/** An object with these fields and no others. */
export function shape<T extends object>(checks: { [K in keyof T]-?: Check<T[K]> }): Check<T> {
	const fields = new Map<string, Check<unknown>>(Object.entries(checks));
	return (value): value is T => {
		if (typeof value !== "object" || value === null) {
			return false;
		}
		const found = new Map<string, unknown>(Object.entries(value));
		return (
			[...found.keys()].every((name) => fields.has(name)) &&
			[...fields].every(([name, check]) => check(found.get(name)))
		);
	};
}
