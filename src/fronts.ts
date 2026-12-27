import { boardAddress, boards, readBoardView } from "./boards/boards.ts";
import type { Credit } from "./communities/credits.ts";
import { findCredits } from "./communities/credits.ts";
import type { Handle } from "./communities/filters.ts";
import { communityAddress, communityHandle } from "./communities/filters.ts";
import { needsMoreFonts } from "./communities/format.ts";
import { shownAnywhere } from "./communities/second-hand.ts";
import type { Html } from "./html.ts";
import { html } from "./html.ts";
import { readBoardSettings } from "./settings.ts";

/**
 * What anyone sees of a page with community data before the visitor check, crawlers included: what
 * the page is, and for a community its name. Everything else is data, and stays behind the check.
 */
export interface Front {
	/** The one address of the page, which search engines are told about. */
	address: string;
	title: string;
	description: string;
	heading: Html | string;
	text: string;
	moreFonts?: boolean;
	credits?: Array<Credit>;
}

/** A listing by name. This is all that is open to everyone. */
export interface Named {
	id: number;
	slug: string | null;
	name: string;
	language: string | null;
	credits: Array<Credit>;
}

/** The listing that an address stands for, if the site shows it. */
export async function findNamed(
	db: D1Database,
	handle: Handle,
	today: number,
): Promise<Named | null> {
	const listing = await db
		.prepare(
			`SELECT id, slug, name, language FROM communities
			WHERE ${typeof handle === "number" ? "id" : "slug"} = ? AND ${shownAnywhere}`,
		)
		.bind(handle, today)
		.first<Omit<Named, "credits">>();
	return (
		listing && { ...listing, credits: await findCredits(db, { listings: [], named: [listing.id] }) }
	);
}

const listFront: Front = {
	address: "/communities",
	title: "Gaming communities",
	description:
		"A list of online gaming communities that the big platforms overlook, with filters for tags, languages, regions and platforms.",
	heading: "Find your gang",
	text: "This is our list of online gaming communities. You can filter it by tag, language, region and platform, and see how busy each place is.",
};

function communityFront({ id, slug, name, language, credits }: Named): Front {
	return {
		address: communityAddress(slug ?? id),
		title: name,
		description: `${name} is an online gaming community in the Gangseer list. See what it is about, where to find it and how active it is.`,
		heading: html`<bdi ${language !== null && html` lang="${language}"`}>${name}</bdi>`,
		text: "This is an online gaming community in our list. Its page says what it is about, where to find it and how active it is, as far as we know.",
		moreFonts: needsMoreFonts(name),
		credits,
	};
}

/**
 * The front of the page at an address at or below /communities, or nothing when there is no such
 * page. `find` gives the listing, so that it can come from a cache.
 */
export async function findFront(
	url: URL,
	db: D1Database,
	find: (handle: Handle) => Promise<Named | null>,
): Promise<Front | undefined> {
	const view = readBoardView(url);
	if (view !== undefined) {
		const board = boards.find((known) => known.board === view.board);
		// While the boards are off, there is no such page.
		return board === undefined || (await readBoardSettings(db)) === undefined
			? undefined
			: {
					address: boardAddress({ board: view.board }),
					title: board.title,
					description: `${board.title} in the Gangseer list of online gaming communities. ${board.text}`,
					heading: board.title,
					text: board.text,
				};
	}
	const handle = communityHandle(url);
	if (handle === undefined) {
		return listFront;
	}
	const named = await find(handle);
	return named === null ? undefined : communityFront(named);
}

/** A site map can hold 50,000 addresses. This leaves room for the pages that are always there. */
const mostInSiteMap = 49_900;

/** The pages with a front, for the site map. */
export async function findFrontAddresses(db: D1Database, today: number): Promise<Array<string>> {
	const [settings, { results }] = await Promise.all([
		readBoardSettings(db),
		db
			.prepare(
				`SELECT slug FROM communities WHERE slug IS NOT NULL AND ${shownAnywhere}
				ORDER BY id DESC LIMIT ?`,
			)
			.bind(today, mostInSiteMap)
			.all<{ slug: string }>(),
	]);
	return [
		listFront.address,
		...(settings === undefined ? [] : boards.map(({ board }) => boardAddress({ board }))),
		...results.map(({ slug }) => communityAddress(slug)),
	];
}
