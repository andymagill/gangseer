import { webHost } from "../communities/format.ts";
import { platformGroup } from "../discovery/platforms.ts";
import type { Obstacles } from "./decide.ts";

/** How a find is called after each decision. */
export const findStatuses: Record<string, string> = {
	pending: "waiting",
	filtered: "filtered out",
	unbacked: "only a link so far",
	approved: "approved",
	parked: "parked as single-game",
	rejected: "rejected",
	adult: "marked as adult content",
};

/** Why a find can't be approved, or nothing when it can. */
export function obstacle(obstacles: Obstacles): string | undefined {
	const { decision, url, listing } = obstacles;
	if (decision !== "pending") {
		return `Someone decided this already: it is ${findStatuses[decision] ?? decision}. You can undo that under Decisions.`;
	}
	if (url !== null && webHost(url) === null) {
		return "Its address is not a web address, so it can't be listed.";
	}
	if (obstacles.isRemoved === 1) {
		return "We took this community down, so it can't be listed again. To allow it, undo that under Decisions first.";
	}
	if (obstacles.placeOf !== null) {
		return "It belongs to a community that is listed already, because that community's own page links to it or because you joined the two. So there is nothing to decide. You can undo a join under Decisions.";
	}
	return listing === null
		? undefined
		: "Another listing already has this address, so it can't be listed again. You can reject this find.";
}

/** Without an address, a mention is all the evidence there can be. */
export function hasEvidence({ url, foundFrom }: Obstacles): boolean {
	return url !== null || foundFrom !== null;
}

/**
 * Whether approving a find also lets the crawler visit it. A site that refused the crawler before
 * is left alone, and platforms such as Discord or Steam are never opened.
 */
export function canVisit({ url, unopened }: Obstacles): boolean {
	const address = URL.parse(url ?? "");
	return address !== null && unopened === null && platformGroup(address) === undefined;
}
