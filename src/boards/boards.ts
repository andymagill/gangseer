import { foundedYear } from "../communities/community.ts";
import { conditions, shown } from "../communities/query.ts";

/** Every leaderboard. The words are in addresses, and in /method, which explains each. */
export const boards = [
	{
		board: "liveliness",
		label: "Liveliest",
		title: "Liveliest communities",
		text: "Where the most is going on, week after week. It goes by posts, not by the number of members.",
	},
	{
		board: "hidden-gems",
		label: "Hidden gems",
		title: "Hidden gems",
		text: "Small groups that talk a lot for their size, and that few other communities link to.",
	},
	{
		board: "growing",
		label: "Growing",
		title: "Growing communities",
		text: "Clearly more posts in the latest four weeks than in the four before.",
	},
	{
		board: "longest-running",
		label: "Longest running",
		title: "Longest running communities",
		text: "The oldest communities that are still in use, by the year they say they began.",
	},
] as const;

export type BoardName = (typeof boards)[number]["board"];

/** What the visitor asked for. A board can be limited to one language or one tag, never to more. */
export interface BoardView {
	board: BoardName;
	language?: string;
	tag?: string;
}

/** At or below /communities, because the visitor check covers those addresses. */
export const boardsPath = "/communities/boards";

/** The board at an address, or nothing when it is another page. Unknown limits are ignored. */
export function readBoardView(url: URL): BoardView | undefined {
	const known =
		url.pathname === boardsPath
			? boards[0]
			: boards.find(({ board }) => url.pathname === `${boardsPath}/${board}`);
	if (known === undefined) {
		return undefined;
	}
	const { board } = known;
	const language = url.searchParams.get("language")?.trim().toLowerCase() ?? "";
	const tag = url.searchParams.get("tag")?.trim().toLowerCase() ?? "";
	// One limit is the most, so that combinations can't be used to copy the whole list.
	if (/^[a-z]{2,3}$/.test(language)) {
		return { board, language };
	}
	return /^[a-z0-9-]{1,40}$/.test(tag) ? { board, tag } : { board };
}

/** The one address of a board. Every other spelling redirects to it. */
export function boardAddress({ board, language, tag }: BoardView): string {
	const address = `${boardsPath}/${board}`;
	if (language !== undefined) {
		return `${address}?language=${language}`;
	}
	return tag === undefined ? address : `${address}?tag=${tag}`;
}

/** Where /method explains the board. */
export function explanation(board: BoardName): string {
	return `/method#board-${board}`;
}

/** Numbers that were worked out longer ago than this are not shown, in days. */
const shownForDays = 3;

/** The column with the score, and the one with a change that a person may have to decide about. */
export const columns: Record<BoardName, { score: string; hold: string; order: "ASC" | "DESC" }> = {
	liveliness: { score: "liveliness", hold: "posts_hold", order: "DESC" },
	"hidden-gems": { score: "hidden_gems", hold: "posts_hold", order: "DESC" },
	growing: { score: "growing", hold: "posts_hold", order: "DESC" },
	// The score is the founding year.
	"longest-running": { score: "longest_running", hold: "founded_hold", order: "ASC" },
};

/** The communities on a board as SQL, for a query on both `board_numbers` and `communities`. */
export function onBoard(
	{ board, language, tag }: BoardView,
	today: number,
): { where: string; values: Array<string | number> } {
	const { score, hold } = columns[board];
	// The year can have changed since, or its source may no longer be displayed.
	const stillTrue = board === "longest-running" ? ` AND ${score} = ${foundedYear}` : "";
	return conditions(
		{ language, tags: tag === undefined ? [] : [tag], sort: "latest", page: 1 },
		`${shown} AND ${score} IS NOT NULL AND board_numbers.day > ${today - shownForDays}
			AND (${hold} IS NULL OR EXISTS (
				SELECT 1 FROM board_holds WHERE board_holds.id = ${hold} AND decision = 'real'))${stillTrue}`,
	);
}
