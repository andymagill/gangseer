export const languageNames = new Intl.DisplayNames("en", { type: "language" });
export const regionNames = new Intl.DisplayNames("en", { type: "region" });
export const wholeNumber = new Intl.NumberFormat("en");
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** The standard codes for the whole world and for several languages. An empty one is unknown. */
export const worldwide = "001";
export const multilingual = "mul";

export function nameOf(names: Intl.DisplayNames, code: string): string {
	if (code === worldwide) {
		return "International";
	}
	if (code === multilingual) {
		return "Multilingual";
	}
	try {
		return names.of(code) ?? code;
	} catch {
		return code; // Not a valid code.
	}
}

/** The language and region of a group, in words, as far as they are known. */
export function describe(group: { language: string | null; region: string | null }): Array<string> {
	return [
		...(group.language === null ? [] : [nameOf(languageNames, group.language)]),
		...(group.region === null ? [] : [nameOf(regionNames, group.region)]),
	];
}

/** Press Start 2P covers Latin, Greek and Cyrillic, and common punctuation. */
export function needsMoreFonts(text: string): boolean {
	return /[\u0500-\u200f\u2040-\uffff]/.test(text);
}

/** The host of a web address, or null for anything that isn't one. */
export function webHost(address: string): string | null {
	const url = URL.parse(address);
	return url !== null && /^https?:$/.test(url.protocol) ? url.host : null;
}

export function plural(count: number, one: string, many: string): string {
	return `${wholeNumber.format(count)} ${count === 1 ? one : many}`;
}

export function daysAgo(days: number): string {
	if (days <= 0) {
		return "today";
	}
	if (days === 1) {
		return "yesterday";
	}
	if (days < 61) {
		return `${days} days ago`;
	}
	if (days < 730) {
		return `${Math.floor(days / 30.4)} months ago`;
	}
	return `${Math.floor(days / 365.25)} years ago`;
}

export function rate(postsPerDay: number): string {
	if (postsPerDay > 0 && postsPerDay < 0.1) {
		return "Under 0.1";
	}
	return (postsPerDay < 10 ? oneDecimal : wholeNumber).format(
		postsPerDay < 10 ? postsPerDay : Math.round(postsPerDay),
	);
}

const hour = 3600;

/** How long ago something was read. Times are in Unix seconds. */
export function timeAgo(at: number, now: number): string {
	const hours = Math.floor((now - at) / hour);
	if (hours < 1) {
		return "less than an hour ago";
	}
	if (hours < 24) {
		return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
	}
	return daysAgo(Math.floor(hours / 24));
}

const monthAndDay = new Intl.DateTimeFormat("en", {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

/** Days are counted from the start of 1970. */
export function dayName(day: number): string {
	return monthAndDay.format(day * 86_400_000);
}

const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

export function dayRange(first: number, last: number): string {
	return dates.formatRange(first * 86_400_000, last * 86_400_000);
}
