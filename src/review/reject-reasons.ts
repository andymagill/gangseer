/** Why the reviewer rejects a find, by the word in `decisions`, with what its button says. */
export const givenReasons = {
	"not-games": "Not about games",
	tabletop: "Tabletop or board games",
	shop: "Shop or company",
	sponsor: "Sponsor",
	mirror: "Mirror",
	quiet: "Too quiet",
	"one-game": "One game only",
	duplicate: "Duplicate",
	other: "Other",
} as const;

export type GivenReason = keyof typeof givenReasons;

/** The reason when the system rejects a find by itself, because its address counts as no group. */
export const noGroup = "no-group";

const reasonTexts = new Map<string, string>([
	...Object.entries(givenReasons),
	[noGroup, "Address of no group, by itself"],
]);

/** A word that a later version no longer knows still says something. */
export const reasonText = (reason: string): string => reasonTexts.get(reason) ?? reason;

const isGiven = (typed: string): typed is GivenReason => Object.hasOwn(givenReasons, typed);

export function readReason(typed: string): GivenReason | undefined {
	return isGiven(typed) ? typed : undefined;
}

/**
 * The reason that the reviewer last gave for a find, whether or not that was undone since. Rejecting
 * it again without a reason keeps this one. `find` is the SQL for its number.
 */
export const lastReason = (find: string): string => `(
	SELECT reason FROM decisions WHERE candidate_id = ${find} AND reason <> '${noGroup}'
	ORDER BY id DESC LIMIT 1
)`;
