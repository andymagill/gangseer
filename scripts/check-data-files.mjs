// Fails when git tracks a data file, or is about to. The rules are in data-files.mjs.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { problemsWith } from "./data-files.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, maxBuffer: 2 ** 30 });

const root = git(process.cwd(), "rev-parse", "--show-toplevel")
	.toString()
	.replace(/\r?\n$/, "");

/** The file as it is now, or as it was staged if it has been deleted since. */
function read(path, id) {
	const file = join(root, path);
	const found = lstatSync(file, { throwIfNoEntry: false });
	return found?.isFile() ? readFileSync(file) : git(root, "cat-file", "blob", id);
}

// Git lists what is staged as well as what is committed. Each entry is "mode id stage<tab>path".
const entries = git(root, "ls-files", "--stage", "-z").toString().split("\0").filter(Boolean);
if (entries.length === 0) {
	throw new Error("Git lists no files, so nothing was checked.");
}

const problems = new Set();
for (const entry of entries) {
	const tab = entry.indexOf("\t");
	const path = entry.slice(tab + 1);
	const [mode, id] = entry.slice(0, tab).split(" ");
	// Only ordinary files (100644 and 100755) have contents of their own.
	const bytes = mode.startsWith("100") ? read(path, id) : undefined;
	for (const problem of problemsWith(path, bytes)) {
		// Quoted, so that an odd file name can't pass for a line of its own in the log.
		// A file in a merge conflict is listed more than once.
		problems.add(`${JSON.stringify(path)} ${problem}`);
	}
}

if (problems.size > 0) {
	const list = Array.from(problems, (line) => `- ${line}\n`).join("");
	process.stderr.write(
		`This repository is public, and data must stay out of it.\n\n${list}\n` +
			"If private data was already pushed, removing the file is not enough. " +
			"Tell the maintainers privately, as SECURITY.md explains.\n",
	);
	process.exitCode = 1;
}
