/** The name that a site uses in robots.txt to give this crawler its own rules. */
export const robotsName = "gangseer";

export interface RobotsRule {
	allow: boolean;
	path: string;
}

export interface Robots {
	rules: Array<RobotsRule>;
	/** Seconds between requests, if the site asks for a certain time. */
	delay?: number;
}

/** RFC 9309 asks for at least 500 KiB. Anything after that is ignored. */
const maxLength = 512_000;

/** Reads the rules for this crawler, or the ones for every crawler when it has none of its own. */
export function parseRobots(text: string): Robots {
	const own: Robots = { rules: [] };
	const everyone: Robots = { rules: [] };
	let hasOwn = false;
	let targets: Array<Robots> = [];
	let inNames = false;

	for (const line of text.slice(0, maxLength).split(/\r\n|\r|\n/)) {
		const [, field = "", value = ""] = /^\s*([^:#]+?)\s*:\s*([^#]*)/.exec(line) ?? [];
		switch (field.toLowerCase()) {
			case "user-agent": {
				// Several names in a row share the rules that follow.
				if (!inNames) {
					targets = [];
					inNames = true;
				}
				const name = value.trim().toLowerCase();
				if (name === "*") {
					targets.push(everyone);
				} else if (/^[a-z_-]+/.exec(name)?.[0] === robotsName) {
					targets.push(own);
					hasOwn = true;
				}
				break;
			}
			case "allow":
			case "disallow": {
				inNames = false;
				const path = value.trim();
				// An empty "Disallow:" means that everything is allowed.
				if (path !== "") {
					for (const target of targets) {
						target.rules.push({ allow: field.toLowerCase() === "allow", path });
					}
				}
				break;
			}
			case "crawl-delay": {
				inNames = false;
				const delay = Number(value.trim());
				if (value.trim() !== "" && Number.isFinite(delay) && delay >= 0) {
					for (const target of targets) {
						target.delay = delay;
					}
				}
				break;
			}
			default:
		}
	}
	return hasOwn ? own : everyone;
}

/** Same letters, whether or not they are written as %-codes. */
function normalize(path: string): string {
	return encodeURI(path)
		.replaceAll("%25", "%")
		.replaceAll(/%[0-9a-f]{2}/gi, (code) => {
			const character = String.fromCodePoint(Number.parseInt(code.slice(1), 16));
			return /[\w.~-]/.test(character) ? character : code.toUpperCase();
		});
}

/**
 * Whether a pattern matches the start of a path. "*" stands for anything and a "$" at the end for
 * the end of the path. This takes no longer for a pattern written to be slow, unlike a regular
 * expression.
 */
export function matches(pattern: string, path: string): boolean {
	const toEnd = pattern.endsWith("$");
	const parts = (toEnd ? pattern.slice(0, -1) : pattern).split("*");
	const first = parts.shift() ?? "";
	if (!path.startsWith(first)) {
		return false;
	}
	let position = first.length;
	const last = toEnd ? parts.pop() : undefined;
	for (const part of parts) {
		const found = path.indexOf(part, position);
		if (found === -1) {
			return false;
		}
		position = found + part.length;
	}
	if (!toEnd) {
		return true;
	}
	return last === undefined
		? position === path.length
		: path.length - last.length >= position && path.endsWith(last);
}

/** The longest rule that matches decides, and "allow" wins a tie. */
export function isAllowed(robots: Robots, url: URL): boolean {
	const path = normalize(url.pathname + url.search);
	let best: { allow: boolean; length: number } = { allow: true, length: -1 };
	for (const rule of robots.rules) {
		const pattern = normalize(rule.path);
		if (
			matches(pattern, path) &&
			(pattern.length > best.length || (pattern.length === best.length && rule.allow))
		) {
			best = { allow: rule.allow, length: pattern.length };
		}
	}
	return best.allow;
}
