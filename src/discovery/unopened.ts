import type { Problem } from "../crawler/fetch.ts";

/** Problems that mean the site refuses the crawler. The others, such as a timeout, may pass. */
const refusals = ["robots", "login", "bot-check", "refused"] as const satisfies Array<Problem>;

/** Why the crawler can't open a find. "platform" means that we only link there and never try. */
export type Unopened = (typeof refusals)[number] | "platform";

/**
 * Remembers whether a waiting find could be opened, for whoever has looked at it. A refusal makes
 * it a possible second-hand listing. No problem means that it was opened, so that it isn't one.
 * Anything else says nothing about the group, so the find stays as it is.
 *
 * The caller has to stick to the crawler rules. This sends no requests.
 */
export async function markUnopened(
	db: D1Database,
	candidateId: number,
	problem: Problem | "platform" | undefined,
): Promise<void> {
	const known: Array<string> = [...refusals, "platform"];
	if (problem !== undefined && !known.includes(problem)) {
		return;
	}
	await db
		.prepare(
			`UPDATE candidates SET unopened = ?2
			WHERE id = ?1 AND decision = 'pending' AND unopened IS NOT ?2`,
		)
		.bind(candidateId, problem ?? null)
		.run();
}
