import { addressKey, parseAddress, siteOf } from "../address.ts";
import { isPlaceOfRemoved } from "../communities/places.ts";
import type { ErrandKind } from "../crawler/errands.ts";
import { ownSource } from "../details/listings.ts";
import { readDailyLimit } from "../settings.ts";
import { leadName, saveLeads } from "./leads.ts";
import { countMentionsOfPlaces, isApproved, saveMentions, sourceName } from "./mentions.ts";
import type { LinkedGroup, OwnPlace, SortedLinks } from "./page-links.ts";
import { hasWholeSite, sortLinks } from "./page-links.ts";
import { platformGroup } from "./platforms.ts";
import { isUntouched, readSitesNeeded, updateBacking } from "./unbacked.ts";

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
			SELECT 'removed' AS what, known.url_key AS address FROM link
				CROSS JOIN removals AS known ON ${sameSite}
				WHERE known.status <> 'rejected'
			UNION SELECT 'removed', known.url_key FROM link
				CROSS JOIN communities AS known ON ${sameSite}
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

/**
 * Takes back leads that this page brought in earlier, once the same link counts as no group any
 * more. One that a person worked on stays, and so does one that another community links to.
 */
async function dropLeads(
	db: D1Database,
	id: number,
	source: number,
	keys: Array<string>,
): Promise<void> {
	if (keys.length === 0) {
		return;
	}
	const { results } = await db
		.prepare(
			// The plus sign keeps the database from starting with every waiting find of the source.
			`SELECT id FROM candidates AS lead
			WHERE url_key IN (SELECT value FROM json_each(?3)) AND decision = 'pending'
				AND +source_id = ?2 AND found_from = ?1
				AND NOT EXISTS (
					SELECT 1 FROM lead_mentions WHERE candidate_id = lead.id AND mentioned_by <> ?1
				)
				AND ${isUntouched("lead")}`,
		)
		.bind(id, source, JSON.stringify(keys))
		.all<{ id: number }>();
	if (results.length === 0) {
		return;
	}
	const ids = JSON.stringify(results.map((lead) => lead.id));
	const theirs = "candidate_id IN (SELECT value FROM json_each(?))";
	// A decision made in the meantime refers to the lead, so then the database refuses all of this.
	await db.batch([
		db.prepare(`DELETE FROM lead_mentions WHERE ${theirs}`).bind(ids),
		db.prepare(`DELETE FROM looks WHERE ${theirs}`).bind(ids),
		db.prepare("DELETE FROM candidates WHERE id IN (SELECT value FROM json_each(?))").bind(ids),
	]);
}

/** Corrects the names of leads that this page brought in earlier and that still wait. */
async function renameLeads(
	db: D1Database,
	id: number,
	source: number,
	groups: Array<LinkedGroup & { key: string }>,
): Promise<void> {
	const named = groups.flatMap(({ key, name }) => {
		const called = leadName(name);
		return called === null ? [] : { key, name: called };
	});
	await db
		.prepare(
			// The plus sign keeps the database from starting with every waiting find of the source.
			`UPDATE candidates SET name = lead.value ->> 'name' FROM json_each(?3) AS lead
			WHERE url_key = lead.value ->> 'key' AND decision = 'pending' AND +source_id = ?2
				AND found_from = ?1 AND candidates.name IS NOT lead.value ->> 'name'`,
		)
		.bind(id, source, JSON.stringify(named))
		.run();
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
			isTheirs(place) ? { ...place, name: undefined, neverOpened: true, isFriend: false } : [],
		),
	].filter((group) => !isRemoved(group, removed));
	await saveLeads(
		db,
		mentioned.map(({ url, name }) => ({ url, name, sourceId: community.source_id, foundFrom: id })),
		now,
		// Each starts as a link that nothing backs, and becomes a find below if something does.
		(await readSitesNeeded(db)) > 0,
	);
	await saveMentions(db, id, mentioned, Math.floor(now / secondsPerDay));
	await renameLeads(db, id, community.source_id, groups);
	const kept = new Set(groups.map(({ key }) => key));
	const leftOut = new Set(sorted.leftOut.flatMap((url) => addressKey(url) ?? []));
	await dropLeads(
		db,
		id,
		community.source_id,
		[...leftOut].filter((key) => !kept.has(key)),
	);
	await updateBacking(
		db,
		now,
		mentioned.map(({ key }) => key),
	);
}

/**
 * Looks at the links on the front pages of approved communities. Their own chats and wikis are
 * attached to their listings, and other groups become leads once they are backed. Leads are never followed themselves,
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
