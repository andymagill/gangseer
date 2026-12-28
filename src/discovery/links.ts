import { addressKey, parseAddress, siteOf } from "../address.ts";
import { isPlaceOfRemoved } from "../communities/places.ts";
import type { ErrandKind } from "../crawler/errands.ts";
import { ownSource } from "../details/listings.ts";
import { readDailyLimit } from "../settings.ts";
import { saveLeads } from "./leads.ts";
import { countMentionsOfPlaces, isApproved, saveMentions } from "./mentions.ts";
import type { LinkedGroup, OwnPlace, SortedLinks } from "./page-links.ts";
import { hasWholeSite, sortLinks } from "./page-links.ts";
import { platformGroup } from "./platforms.ts";

/** The row in `sources` for what is found this way. The owner adds it, with its rules. */
export const sourceName = "Links from communities";

const secondsPerDay = 86_400;

interface Community {
	url: string;
	name: string;
	source_id: number;
	/** 1 when a person set its links, which are then never changed. */
	corrected: number;
}

function findCommunity(db: D1Database, id: number): Promise<Community | null> {
	return db
		.prepare(
			`SELECT url, communities.name, sources.id AS source_id,
				EXISTS (
					SELECT 1 FROM detail_status
					WHERE community_id = communities.id AND detail = 'links' AND corrected = 1
				) AS corrected
			FROM communities JOIN sources ON sources.name = ?2
			WHERE communities.id = ?1 AND ${isApproved("?1")}`,
		)
		.bind(id, sourceName)
		.first<Community>();
}

/** Everything at the same host, as in src/review/queue.ts. */
const sameSite = `(known.url_key = link.site
	OR known.url_key >= link.site || '/' AND known.url_key < link.site || '0'
	OR known.url_key >= link.site || '?' AND known.url_key < link.site || '@')`;

/** What we know about the addresses on a page. */
interface Known {
	/** Those of listings, whatever their status. */
	listings: Set<string>;
	/** Those of places of other communities, such as their chats. */
	places: Set<string>;
	removed: Array<string>;
}

async function findKnown(db: D1Database, id: number, links: Array<Link>): Promise<Known> {
	const { results } = await db
		.prepare(
			`WITH link AS MATERIALIZED (
				SELECT value ->> 'key' AS key, value ->> 'site' AS site
				FROM json_each(?1)
			)
			SELECT 'removed' AS what, known.url_key AS address FROM link JOIN removals AS known ON ${sameSite}
				WHERE known.status <> 'rejected'
			UNION SELECT 'removed', known.url_key FROM link JOIN communities AS known ON ${sameSite}
				WHERE known.status = 'removed'
			UNION SELECT 'listing', url_key FROM link JOIN communities ON url_key = link.key
			UNION SELECT 'removed', link.key FROM link WHERE ${isPlaceOfRemoved("link.key")}
			UNION SELECT 'place', known.url_key FROM link
				JOIN community_links AS known ON known.url_key = link.key
				JOIN communities AS holder ON holder.id = known.community_id
				WHERE holder.id <> ?2 AND holder.status <> 'hidden'`,
		)
		.bind(JSON.stringify(links.map(({ key, site }) => ({ key, site }))), id)
		.all<{ what: "removed" | "listing" | "place"; address: string }>();
	const all = (wanted: string): Array<string> =>
		results.flatMap(({ what, address }) => (what === wanted ? address : []));
	return {
		listings: new Set(all("listing")),
		places: new Set(all("place")),
		removed: all("removed"),
	};
}

type Link = (LinkedGroup | OwnPlace) & { key: string; site: string };

function withKeys<Item extends LinkedGroup | OwnPlace>(items: Array<Item>) {
	return items.flatMap((item) => {
		const url = parseAddress(item.url);
		const key = addressKey(item.url);
		return url === undefined || key === undefined ? [] : [{ ...item, key, site: siteOf(url) }];
	});
}

/** Whether a link leads to a community that asked to be left out, or to a page of it. */
function isRemoved({ key, site }: Link, removed: Array<string>): boolean {
	return removed.some((other) => {
		const url = parseAddress(other);
		return (
			key === other ||
			key.startsWith(`${other}/`) ||
			key.startsWith(`${other}?`) ||
			(url !== undefined && siteOf(url) === site && hasWholeSite(url))
		);
	});
}

/**
 * Attaches a community's own places, and lets go of those that this attached before when the page no
 * longer says that they are theirs. Links from anywhere else stay. `stillOwn` has the keys of all
 * that the page calls its own, also when they can't be attached.
 */
async function attach(
	db: D1Database,
	id: number,
	source: number,
	own: Array<OwnPlace & { key: string }>,
	stillOwn: Set<string>,
): Promise<void> {
	const { results: before } = await db
		.prepare(
			// Filling in details saves the chat on the same page, by the same rule.
			`SELECT url, url_key AS key,
				coalesce(source_id = ?2 OR (kind = 'chat' AND source_id = ${ownSource}), 0) AS fromPage
			FROM community_links WHERE community_id = ?1`,
		)
		.bind(id, source)
		.all<{ url: string; key: string; fromPage: number }>();
	const known = new Set(before.map(({ key }) => key));
	const added = own.filter(({ key }) => !known.has(key));
	const gone = before.filter((link) => link.fromPage === 1 && !stillOwn.has(link.key));
	if (added.length + gone.length === 0) {
		return;
	}
	await db.batch([
		db
			.prepare(
				`DELETE FROM community_links
				WHERE community_id = ?1 AND url IN (SELECT value FROM json_each(?2))`,
			)
			.bind(id, JSON.stringify(gone.map(({ url }) => url))),
		db
			.prepare(
				`INSERT INTO community_links (community_id, url, url_key, kind, source_id)
				SELECT ?1, value ->> 'url', value ->> 'key', value ->> 'kind', ?3 FROM json_each(?2) WHERE true
				ON CONFLICT DO NOTHING`,
			)
			.bind(id, JSON.stringify(added), source),
		countMentionsOfPlaces(db, id),
	]);
}

async function save(
	db: D1Database,
	id: number,
	community: Community,
	sorted: SortedLinks & { isBlank: boolean },
	now: number,
): Promise<void> {
	const own = withKeys(sorted.own);
	const groups = withKeys(sorted.groups);
	if (sorted.isBlank) {
		return;
	}
	const { listings, places, removed } = await findKnown(db, id, [...own, ...groups]);
	const isTheirs = ({ key }: Link): boolean => listings.has(key) || places.has(key);
	if (community.corrected === 0) {
		await attach(
			db,
			id,
			community.source_id,
			own.filter((place) => !isTheirs(place) && !isRemoved(place, removed)),
			new Set(own.map(({ key }) => key)),
		);
	}
	// A lone invitation to a group that is listed, or to a place of one, is a mention of that group.
	const mentioned = [
		...groups,
		...own.flatMap((place) =>
			isTheirs(place) ? { ...place, name: undefined, neverOpened: true } : [],
		),
	].filter((group) => !isRemoved(group, removed));
	await saveLeads(
		db,
		mentioned.map(({ url, name }) => ({ url, name, sourceId: community.source_id, foundFrom: id })),
		now,
	);
	await saveMentions(db, id, mentioned, Math.floor(now / secondsPerDay));
}

/**
 * Looks at the links on the front pages of approved communities. Their own chats and wikis are
 * attached to their listings, and other groups become leads. Leads are never followed themselves,
 * so a bad one can't bring in more.
 */
export const linkErrands: ErrandKind = {
	perDay: "links_per_day",

	async plan(db, today, limit) {
		// Zero while the setting is missing or makes no sense, which also means never.
		const days = await readDailyLimit(db, "links_every_days");
		if (days === 0) {
			return [];
		}
		// Only a row in `checks` lets the crawler visit, and not every approved listing has one. A site
		// that failed or refused its last check is left alone for as long as that says.
		const { results } = await db
			.prepare(
				`SELECT mine.id, mine.url FROM checks JOIN communities AS mine ON mine.id = checks.community_id
				LEFT JOIN link_looks ON link_looks.community_id = mine.id
				WHERE ${isApproved("mine.id")}
					AND (retry_day IS NULL OR retry_day <= ?1)
					AND (looked_day IS NULL OR looked_day + ?2 <= ?1)
					AND EXISTS (SELECT 1 FROM sources WHERE name = ?4)
				ORDER BY looked_day, mine.id LIMIT ?3`,
			)
			.bind(today, days, limit, sourceName)
			.all<{ id: number; url: string }>();
		return results.flatMap(({ id, url }) => {
			const parsed = parseAddress(url);
			return parsed === undefined || platformGroup(parsed) !== undefined
				? []
				: { key: String(id), url: parsed.href };
		});
	},

	async read(db, { key }, opened, now) {
		const id = Number(key);
		// Much can happen between planning and opening, such as a listing being taken down.
		const community = await findCommunity(db, id);
		if (community === null) {
			return undefined;
		}
		// Saved first and also after a problem, so that a page we can't handle isn't opened each day.
		await db
			.prepare(
				`INSERT INTO link_looks (community_id, looked_day) VALUES (?1, ?2)
				ON CONFLICT DO UPDATE SET looked_day = excluded.looked_day
				WHERE excluded.looked_day <> link_looks.looked_day`,
			)
			.bind(id, Math.floor(now / secondsPerDay))
			.run();
		const url = new URL(community.url);
		// A page on another site may no longer be the community that was approved.
		if ("page" in opened && siteOf(opened.page.url) === siteOf(url)) {
			const links = await sortLinks(opened.page, { url, name: community.name });
			await save(db, id, community, links, now);
		}
		return undefined;
	},
};
