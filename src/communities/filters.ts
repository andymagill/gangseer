import { kinds } from "../kinds.ts";

/** Member counts, from `min` up to but not including `below`. */
export const sizes = [
	{ size: "small", label: "Under 100 members", min: 0, below: 100 },
	{ size: "medium", label: "100 to 999 members", min: 100, below: 1000 },
	{ size: "large", label: "1,000 to 9,999 members", min: 1000, below: 10_000 },
	{ size: "huge", label: "10,000 members or more", min: 10_000, below: Number.MAX_SAFE_INTEGER },
	{ size: "unknown", label: "Unknown", min: null, below: null },
] as const;

export const sorts = [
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
	type?: string;
	game?: string;
	language?: string;
	region?: string;
	size?: string;
	tag?: string;
	sort: Sort;
	page: number;
}

const maxTextLength = 100;

function text(value: string | null): string | undefined {
	return value?.trim().slice(0, maxTextLength).trim() || undefined;
}

function matching(value: string | undefined, pattern: RegExp): string | undefined {
	return value !== undefined && pattern.test(value) ? value : undefined;
}

/** Reads the filters from an address. Anything it doesn't recognize is ignored. */
export function readFilters(params: URLSearchParams): Filters {
	const secondHand = params.get("evidence") === "second-hand";
	const type = params.get("type");
	const size = params.get("size");
	const sort = params.get("sort");
	return {
		evidence: secondHand ? "second-hand" : undefined,
		type: kinds.find((kind) => kind.type === type)?.type,
		game: text(params.get("game")),
		language: matching(text(params.get("language"))?.toLowerCase(), /^[a-z]{2,3}$/),
		region: matching(text(params.get("region"))?.toUpperCase(), /^[A-Z]{2}$/),
		// Second-hand groups have no numbers to filter or sort by.
		size: secondHand ? undefined : sizes.find((item) => item.size === size)?.size,
		tag: text(params.get("tag"))?.toLowerCase(),
		sort: (secondHand ? undefined : sorts.find((item) => item.sort === sort)?.sort) ?? "latest",
		page: Number(matching(params.get("page") ?? undefined, /^[1-9]\d{0,3}$/) ?? 1),
	};
}

/**
 * The one address for these filters. Every other spelling redirects to it, so that each list
 * is cached once and shared links stay short.
 */
export function listAddress(filters: Filters): string {
	const params = new URLSearchParams();
	for (const name of ["evidence", "type", "game", "language", "region", "size", "tag"] as const) {
		const value = filters[name];
		if (value !== undefined) {
			params.set(name, value);
		}
	}
	if (filters.sort !== "latest") {
		params.set("sort", filters.sort);
	}
	if (filters.page > 1) {
		params.set("page", String(filters.page));
	}
	return params.size === 0 ? "/communities" : `/communities?${params.toString()}`;
}

export function communityAddress(id: number): string {
	return `/communities/${id}`;
}

/** The address of a community or a list, without anything that the page ignores. */
export function canonicalAddress(url: URL, id: number | undefined): string {
	return id === undefined ? listAddress(readFilters(url.searchParams)) : communityAddress(id);
}
