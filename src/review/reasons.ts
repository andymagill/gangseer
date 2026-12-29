import type { Reason } from "../discovery/verdict.ts";
import type { SourceProblem } from "../discovery/sources.ts";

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

/** Why a visit to a site or a source failed. */
export const visitProblems: Record<SourceProblem, string> = {
	robots: "its robots.txt keeps our crawler out",
	login: "it needs a login",
	"bot-check": "it has a bot check, where our crawler stops",
	refused: "it refused our crawler",
	"private-address": "its address can't be opened from the internet",
	"too-many-redirects": "it kept sending us on to another address",
	moved: "its address leads to another site",
	"not-found": "the page doesn't exist",
	busy: "it said that it was too busy",
	"server-error": "it answered with an error",
	unreachable: "it couldn't be reached",
	timeout: "it took too long to answer",
	crashed: "our visit broke off twice",
	"too-large": "the page is too large",
	"wrong-type": "the address isn't a web page",
	"unknown-software": "we don't know its forum software",
	"no-numbers": "it shows no numbers that we can read",
	setup: "its reader, options or address are set up wrong",
	unreadable: "the page isn't what its reader expects",
	removed: "we took the site down",
};
