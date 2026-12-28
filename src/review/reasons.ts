import type { Reason } from "../discovery/verdict.ts";

/** Why the filter left a find out, or didn't. */
export const reasons: Record<Reason, string> = {
	active: "it has enough recent activity",
	event: "it has a recent or coming event",
	counted: "its source counted enough active people",
	quiet: "its forum has too little recent activity",
	"no-event": "its latest event is long ago",
	"no-forum": "it is a website with no forum and no active comments",
	undated: "it shows too little to tell how active it is",
	unreadable: "its page could not be read",
	elsewhere: "its forum is on another site",
	moved: "its address leads to another site",
	refused: "the site refused the visit",
	failed: "the site did not answer properly",
};
