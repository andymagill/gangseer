import { platforms } from "./platforms.ts";

/** Member counts, from `min` up to but not including `below`. */
export const sizes = [
	{ size: "small", label: "Under 100 members", min: 0, below: 100 },
	{ size: "medium", label: "100 to 999 members", min: 100, below: 1000 },
	{ size: "large", label: "1,000 to 9,999 members", min: 1000, below: 10_000 },
	{ size: "huge", label: "10,000 members or more", min: 10_000, below: Number.MAX_SAFE_INTEGER },
	{ size: "unknown", label: "Unknown", min: null, below: null },
] as const;

export const sorts = [
	/** Only while searching. */
	{ sort: "match", label: "Best match" },
	{ sort: "latest", label: "Latest post" },
	{ sort: "members", label: "Most members" },
	{ sort: "newest", label: "Newly listed" },
	{ sort: "name", label: "Name" },
] as const;

export type Sort = (typeof sorts)[number]["sort"];

/** What the visitor asked for. A missing filter means any. */
export interface Filters {
	/** Shows only the groups that we know from mentions, instead of the measured ones. */
	evidence?: "second-hand";
	/** The words to search for. */
	q?: string;
	/** In order. A listing has to have all of them. */
	tags: Array<string>;
	game?: string;
	language?: string;
	region?: string;
	platform?: string;
	size?: string;
	sort: Sort;
	page: number;
}

export const maxTextLength = 100;

/** Every combination is a list of its own, so there is a limit to them. */
export const maxTags = 5;

/** The list had kinds before it had tags. Links to the other kinds find the whole list. */
const tagsForKinds = new Map([
	["retro", "retro"],
	["web-games", "browser"],
	["lan", "in-person"],
]);

function text(value: string | null): string | undefined {
	return value?.trim().slice(0, maxTextLength).trim() || undefined;
}

/** Leaves out what can't be seen, and cuts between whole characters. */
function searchText(value: string | null): string | undefined {
	const words = value
		?.toWellFormed()
		.normalize("NFC")
		.replaceAll(/\p{Co}/gu, "")
		.replaceAll(/[\s\p{Cc}]+/gu, " ")
		.trim();
	return (
		Array.from(words ?? "")
			.slice(0, maxTextLength)
			.join("")
			.trim() || undefined
	);
}

/** The order when the visitor hasn't picked one. */
export function defaultSort(filters: Pick<Filters, "q">): Sort {
	return filters.q === undefined ? "latest" : "match";
}

function matching(value: string | undefined, pattern: RegExp): string | undefined {
	return value !== undefined && pattern.test(value) ? value : undefined;
}

function readTags(params: URLSearchParams): Array<string> {
	const kind = tagsForKinds.get(params.get("type") ?? "") ?? "";
	const words = [kind, ...params.getAll("tag")].flatMap(
		(word) => matching(word.trim().toLowerCase(), /^[a-z0-9-]{1,40}$/) ?? [],
	);
	return [...new Set(words)].slice(0, maxTags).toSorted();
}

/** Reads the filters from an address. Anything it doesn't recognize is ignored. */
export function readFilters(params: URLSearchParams): Filters {
	const secondHand = params.get("evidence") === "second-hand";
	const size = params.get("size");
	const platform = params.get("platform")?.trim().toLowerCase();
	const q = searchText(params.get("q"));
	const sort = sorts.find((item) => item.sort === params.get("sort"))?.sort;
	// Second-hand groups have no numbers to sort by, and only a search has a best match.
	const canSort = !secondHand && (sort !== "match" || q !== undefined);
	return {
		evidence: secondHand ? "second-hand" : undefined,
		q,
		tags: readTags(params),
		game: text(params.get("game")),
		language: matching(text(params.get("language"))?.toLowerCase(), /^[a-z]{2,3}$/),
		region: matching(text(params.get("region"))?.toUpperCase(), /^[A-Z]{2}$/),
		platform: platforms.find((item) => item.platform === platform)?.platform,
		// Second-hand groups have no numbers to filter by either.
		size: secondHand ? undefined : sizes.find((item) => item.size === size)?.size,
		sort: (canSort ? sort : undefined) ?? defaultSort({ q }),
		page: Number(matching(params.get("page") ?? undefined, /^[1-9]\d{0,3}$/) ?? 1),
	};
}

/**
 * The one address for these filters. Every other spelling redirects to it, so that each list
 * is cached once and shared links stay short.
 */
export function listAddress(filters: Filters): string {
	const params = new URLSearchParams();
	for (const name of ["evidence", "q", "game", "language", "region", "platform", "size"] as const) {
		const value = filters[name];
		if (value !== undefined) {
			params.set(name, value);
		}
	}
	for (const tag of filters.tags) {
		params.append("tag", tag);
	}
	const usual = [defaultSort(filters), "match"].includes(filters.sort);
	if (filters.evidence === undefined && !usual) {
		params.set("sort", filters.sort);
	}
	if (filters.page > 1) {
		params.set("page", String(filters.page));
	}
	return params.size === 0 ? "/communities" : `/communities?${params.toString()}`;
}

/** The same list with one more tag, from its first page. */
export function withTag(filters: Filters, tag: string): string {
	return listAddress({ ...filters, tags: [...filters.tags, tag].toSorted(), page: 1 });
}

export function withoutTag(filters: Filters, tag: string): string {
	return listAddress({ ...filters, tags: filters.tags.filter((own) => own !== tag), page: 1 });
}

/** Everything that has a tag. */
export function tagAddress(tag: string): string {
	return listAddress({ tags: [tag], sort: "latest", page: 1 });
}

/** What stands for a listing in an address: its slug, or its number for as long as it has none. */
export type Handle = string | number;

/** Reads a part of an address that stands for a listing, however it is written. */
export function readHandle(text: string): Handle | undefined {
	if (/^[1-9]\d{0,14}$/.test(text)) {
		return Number(text);
	}
	let slug: string;
	try {
		slug = decodeURIComponent(text).toLowerCase().normalize("NFC");
	} catch {
		return undefined;
	}
	return /^[\p{L}\p{M}\p{N}-]{1,150}$/u.test(slug) && /\D/.test(slug) ? slug : undefined;
}

/** The page of a listing. Give it `slug ?? id`, so that new listings have an address right away. */
export function communityAddress(handle: Handle): string {
	return `/communities/${encodeURIComponent(handle)}`;
}

/** The listing that a page of this site is about, or nothing when it is another page. */
export function communityHandle({ pathname }: URL): Handle | undefined {
	return readHandle(/^\/communities\/([^/]+)$/.exec(pathname)?.[1] ?? "");
}

/** The address of a community or a list, without anything that the page ignores. */
export function canonicalAddress(url: URL, handle: Handle | undefined): string {
	return handle === undefined
		? listAddress(readFilters(url.searchParams))
		: communityAddress(handle);
}
