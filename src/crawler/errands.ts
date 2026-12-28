import { laneErrands } from "../discovery/lanes.ts";
import { linkErrands } from "../discovery/links.ts";
import { lookKind } from "../discovery/look.ts";
import { fillDetails } from "../details/fill.ts";
import type { Page, Problem } from "./fetch.ts";

/**
 * A visit to a site for another reason than taking a reading, such as looking through a directory.
 * The crawler keeps it in its own storage, so everything in it must survive being saved as JSON.
 */
export interface Errand {
	/** What it is about, such as the ID of a row. Two errands of one kind never share a key. */
	key: string;
	/** The page to open next. */
	url: string;
	/** Whatever the kind has to remember from one page to the next. Keep it small. */
	state?: unknown;
}

/** The page that was opened, or why it couldn't be. After redirects, `page.url` is where it ended. */
export type Opened = { page: Page } | { problem: Problem };

/**
 * One kind of errand. The crawler does the visiting: it reads robots.txt, waits between requests to
 * one site, stops at logins and bot checks, and takes due readings first. A kind only says where to
 * go and what to make of the page, and must never send a request to a site by itself.
 */
export interface ErrandKind {
	/**
	 * The private setting that holds how many of these to start in a day. While it is missing or
	 * zero, the kind is switched off. It also needs the crawler itself to be on.
	 */
	perDay: string;
	/**
	 * True when other visits lead to more of these. Then more are planned each time the crawler has
	 * nothing left to do, up to the same daily limit, and each key once a day at most.
	 */
	followsUp?: true;
	/** What to do today, at most `limit`. Leave out every community that was taken down. */
	plan(db: D1Database, today: number, limit: number): Promise<Array<Errand>>;
	/**
	 * Called before each request for an errand, including those for robots.txt and after a redirect,
	 * with the page that the errand is on its way to. When the answer is false, nothing is sent and
	 * the errand ends, without a call to `read`. For kinds with limits of their own.
	 */
	mayRequest?(db: D1Database, errand: Errand, now: number): Promise<boolean>;
	/** Saves what a page says. Returns the next page to open, or nothing when the errand is done. */
	read(
		db: D1Database,
		errand: Errand,
		opened: Opened,
		now: number,
	): Promise<Pick<Errand, "url" | "state"> | undefined>;
}

/** Every kind, by the name that the crawler stores. Those listed first are planned first. */
export const errandKinds: Record<string, ErrandKind> = {
	lane: laneErrands,
	links: linkErrands,
	look: lookKind,
	details: fillDetails,
};
