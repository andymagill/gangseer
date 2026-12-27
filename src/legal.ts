export const longestNotice = 500;
export const longestTerms = 1000;

/** What one find asks for, besides the rules of its source. */
export interface Legal {
	/** A credit or legal line to show wherever its listing is. Links are written as [text](https://...). */
	notice: string | null;
	/** Special terms to follow, in words. Never public. */
	terms: string | null;
}

const clean = (text: string | undefined): string | null =>
	text?.replaceAll(/\s+/g, " ").trim() || null;

/**
 * Tidies what a source says about a find. A notice is shown in full or not at all, so one that is
 * too long becomes something for a person to look at.
 */
export function readLegal(found: { notice?: string; terms?: string }): Legal {
	const notice = clean(found.notice);
	const fits = notice === null || notice.length <= longestNotice;
	const terms = clean(found.terms);
	const all = [!fits && "Its notice is too long to show. Read it at the source.", terms]
		.filter(Boolean)
		.join(" ");
	return {
		notice: fits ? notice : null,
		terms:
			all.length > longestTerms ? "Its terms are too long. Read them at the source." : all || null,
	};
}

export type LegalProblems = Partial<Record<keyof Legal, string>>;

/** The same, from the form of a find. Undefined when the form didn't have these fields. */
export function readTypedLegal(
	values: URLSearchParams,
): { legal: Legal; problems: LegalProblems } | undefined {
	const [notice, terms] = [values.get("notice"), values.get("terms")];
	if (notice === null || terms === null) {
		return undefined;
	}
	const legal = { notice: clean(notice), terms: clean(terms) };
	const problems: LegalProblems = {};
	if ((legal.notice?.length ?? 0) > longestNotice) {
		problems.notice = `A notice can have ${longestNotice} characters at most.`;
	}
	if ((legal.terms?.length ?? 0) > longestTerms) {
		problems.terms = `Special terms can have ${longestTerms} characters at most.`;
	}
	return { legal, problems };
}
