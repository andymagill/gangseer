import { attachedTo } from "../communities/places.ts";
import { noGroup } from "../review/reject-reasons.ts";
import { sourceName } from "./links.ts";
import { isNoCommunity, platformGroup } from "./platforms.ts";

/**
 * Rejects waiting finds from links whose address now counts as no group, such as a shop or the page
 * of one person, as the filters grow. A later look at the page that linked to one would take it back
 * too, but that can be weeks away. One that a person worked on stays, as with `dropLeads`. Each one
 * is a decision with a reason of its own, so it can be told apart and undone. It runs once an hour, so one that fails is only late.
 */
export async function rejectStaleLinks(db: D1Database): Promise<void> {
	try {
		const { results } = await db
			.prepare(
				`SELECT find.id, find.url FROM candidates AS find JOIN sources ON sources.id = find.source_id
				WHERE sources.name = ? AND find.decision = 'pending' AND find.community_id IS NULL
					AND find.url IS NOT NULL AND ${attachedTo("find.url_key")} IS NULL
					AND NOT EXISTS (
						SELECT 1 FROM looks WHERE candidate_id = find.id AND restored_at IS NOT NULL
					)
					AND NOT EXISTS (SELECT 1 FROM prepared_finds WHERE candidate_id = find.id)
					AND NOT EXISTS (SELECT 1 FROM decisions WHERE candidate_id = find.id)
					AND NOT EXISTS (SELECT 1 FROM joins WHERE candidate_id = find.id)`,
			)
			.bind(sourceName)
			.all<{ id: number; url: string }>();
		// A group on a platform is sorted before these filters, as on the page.
		const stale = results.flatMap(({ id, url }) => {
			const parsed = URL.parse(url);
			return parsed !== null && platformGroup(parsed) === undefined && isNoCommunity(parsed)
				? id
				: [];
		});
		if (stale.length === 0) {
			return;
		}
		const ids = JSON.stringify(stale);
		// The decision first, while the find still waits. One decided in the meantime gets neither.
		await db.batch([
			db
				.prepare(
					`INSERT INTO decisions (candidate_id, decision, suggested, reason)
					SELECT id, 'rejected', iif(scope_reason IS NOT NULL, scope, NULL), ?2 FROM candidates
					WHERE id IN (SELECT value FROM json_each(?1)) AND decision = 'pending'`,
				)
				.bind(ids, noGroup),
			db
				.prepare(
					`UPDATE candidates SET decision = 'rejected', decided_at = unixepoch()
					WHERE id IN (SELECT value FROM json_each(?)) AND decision = 'pending'`,
				)
				.bind(ids),
		]);
	} catch (error) {
		console.error("Could not reject the finds from links that count as no group", error);
	}
}
