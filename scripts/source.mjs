// Searches the sources from your own computer, without waiting for the timer. It runs the same
// crawler on a copy of the live data, shows what that found, and saves it only when asked to.
// docs/setup.md describes it.
import { execFile, spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
	copiedTables,
	findingsOf,
	insertRows,
	quote,
	saveFindings,
} from "../src/discovery/carry-over.ts";
import { reasons } from "../src/review/reasons.ts";

const help = `Searches the sources now, and shows what that finds.

  npm run source                          Search, visit the new finds and show them
  npm run source -- --save                The same, and add them to the live review queue
  npm run source -- --save-last           Add what the last run found, without searching again

  --source <part of its name>             Only this source. Repeat it for more.
  --searches <number>                     The most searches to start. All that are due without it.
  --visits <number>                       The most finds to visit. 200 without it, and 0 for none.
  --again                                 Also repeat searches that aren't due yet
  --from <folder>                         Copy a local database instead of the live one, to try this out
`;

const say = (text) => process.stdout.write(`${text}\n`);

class UsageError extends Error {}

const path = (address) => fileURLToPath(new URL(address, import.meta.url));
const cf = path("../node_modules/cf/bin/cf");
const project = path("..");
// Git ignores the whole folder.
const folder = path("../.cloudflare/sourcing");
const state = `${folder}/state`;
const memory = `${folder}/run.json`;
const log = `${folder}/server.log`;

function readOptions() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			source: { type: "string", multiple: true, default: [] },
			searches: { type: "string", default: "1000" },
			visits: { type: "string", default: "200" },
			again: { type: "boolean", default: false },
			save: { type: "boolean", default: false },
			"save-last": { type: "boolean", default: false },
			from: { type: "string" },
			help: { type: "boolean", default: false },
		},
	});
	const [localId, liveId, ...rest] = positionals;
	if (rest.length > 0) {
		throw new UsageError(`Unknown: ${rest.join(" ")}. Is there a -- after npm run source?`);
	}
	for (const name of ["searches", "visits"]) {
		if (!/^\d{1,6}$/.test(values[name])) {
			throw new UsageError(`--${name} needs a whole number.`);
		}
	}
	return { ...values, localId, liveId };
}

/** Runs the Cloudflare command line tool, and gives what it printed. */
async function runCf(args) {
	try {
		const { stdout } = await promisify(execFile)(process.execPath, [cf, ...args], {
			cwd: project,
			maxBuffer: 2 ** 28,
		});
		return stdout;
	} catch (error) {
		// The message of the error itself would repeat the whole command, with the data in it.
		const said = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim().slice(-1500);
		const [, message] = /"message":("(?:[^"\\]|\\.)*")/.exec(said) ?? [];
		throw new Error(
			message === undefined
				? said || "The Cloudflare command line tool failed."
				: JSON.parse(message),
			{ cause: error },
		);
	}
}

/** Runs one statement, and gives its rows. */
async function query(database, sql) {
	const answer = JSON.parse(
		await runCf(["d1", "raw", database.id, "--quiet", ...database.flags, `--sql=${sql}`]),
	);
	const { results } = [answer?.result ?? answer].flat().at(-1);
	return results;
}

async function rowsOf(database, sql) {
	const { columns, rows } = await query(database, sql);
	return rows.map((row) => Object.fromEntries(columns.map((name, at) => [name, row[at]])));
}

const firstOf = async (database, sql) => (await query(database, sql)).rows[0]?.[0];

/** Runs them in order, with as few commands as fit, because starting one takes a second. */
async function runAll(database, statements) {
	const commands = [""];
	for (const sql of statements) {
		if (commands.at(-1).length + sql.length > 25_000) {
			commands.push("");
		}
		commands[commands.length - 1] += `${sql}\n`;
	}
	for (const sql of commands.filter(Boolean)) {
		await query(database, sql);
	}
}

async function allOf(queries) {
	return Object.fromEntries(
		await Promise.all(Object.entries(queries).map(async ([name, rows]) => [name, await rows])),
	);
}

const findings = (copy, { copiedUpTo, startedAt }) =>
	allOf(
		Object.fromEntries(
			Object.entries(findingsOf(copiedUpTo, startedAt)).map(([name, sql]) => [
				name,
				rowsOf(copy, sql),
			]),
		),
	);

/** Both have to have the same tables, or rows would get lost. */
async function checkVersion(live) {
	const { rows } = await query(live, "SELECT name FROM d1_migrations");
	const applied = new Set(rows.flat());
	const here = readdirSync(path("../migrations")).filter((name) => name.endsWith(".sql"));
	if (here.some((name) => !applied.has(name))) {
		throw new UsageError(
			'This version changes the database, and that change isn\'t live yet. See "Database changes" in docs/setup.md.',
		);
	}
	if (applied.size > here.length) {
		throw new UsageError("The live database is newer than this copy of the project. Run git pull.");
	}
}

/** Makes a new copy of what a run needs, and sets it up for one run. */
async function makeCopy(live, copy, options) {
	rmSync(folder, { recursive: true, force: true });
	mkdirSync(folder, { recursive: true });
	const [tables] = await Promise.all([
		Promise.all(
			copiedTables.map(async (name) => ({ name, ...(await query(live, `SELECT * FROM ${name}`)) })),
		),
		runCf(["d1", "migrations", "apply", copy.id, ...copy.flags]),
	]);
	await runAll(
		copy,
		tables.flatMap(({ name, columns, rows }) => insertRows(name, columns, rows)),
	);
	const settings = {
		crawler_enabled: 1,
		discovery_lanes_per_day: Number(options.searches),
		looks_per_day: Number(options.visits),
		// The rest is upkeep, which stays with the timer.
		links_per_day: 0,
		details_per_day: 0,
		// Its new searches would exist only here.
		discovery_variations_per_day: 0,
	};
	await runAll(copy, [
		...insertRows("settings", ["name", "value"], Object.entries(settings)).map((sql) =>
			sql.replace("INSERT", "INSERT OR REPLACE"),
		),
		// Whoever starts a run wants more finds, also when many are waiting.
		"DELETE FROM settings WHERE name = 'discovery_most_waiting';",
		// Sites say that to an address that sends a lot. The live crawler shares its own with others.
		"UPDATE discovery_sources SET failures = 0, problem = NULL, retry_day = NULL WHERE problem = 'busy';",
	]);
	if (options.source.length > 0) {
		await chooseSources(copy, options.source);
	}
	if (options.again) {
		await query(copy, "UPDATE lanes SET tried_day = NULL, next_url = NULL, pages = 0");
	}
}

async function chooseSources(copy, wanted) {
	const known = await rowsOf(
		copy,
		"SELECT id, name FROM sources JOIN discovery_sources ON source_id = id WHERE enabled = 1",
	);
	const chosen = wanted.flatMap((part) => {
		const found = known.filter(({ name }) => name.toLowerCase().includes(part.toLowerCase()));
		if (found.length === 0) {
			throw new UsageError(
				`No source that is switched on has "${part}" in its name. There are: ${known.map(({ name }) => name).join(", ")}.`,
			);
		}
		return found.map(({ id }) => id);
	});
	await query(
		copy,
		`UPDATE discovery_sources SET enabled = 0
		WHERE source_id NOT IN (SELECT value FROM json_each(${quote(JSON.stringify(chosen))}))`,
	);
}

async function freePort() {
	const server = createServer();
	await new Promise((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});
	const { port } = server.address();
	await new Promise((resolve) => {
		server.close(resolve);
	});
	return port;
}

/** Runs the site with the copy, which includes the crawler. */
async function startServer() {
	const port = await freePort();
	const output = openSync(log, "w");
	const server = spawn(process.execPath, [cf, "dev", "--port", String(port)], {
		cwd: project,
		env: { ...process.env, GANGSEER_SOURCING_STATE: state },
		stdio: ["ignore", output, output],
		// A group of its own, so that everything it starts can be stopped with it.
		detached: process.platform !== "win32",
	});
	const { pid } = server;
	if (pid === undefined) {
		throw new Error("The site could not be started.");
	}
	const isRunning = () => server.exitCode === null && server.signalCode === null;
	return {
		port,
		isRunning,
		stop() {
			if (isRunning()) {
				if (process.platform === "win32") {
					server.kill();
				} else {
					process.kill(-pid);
				}
			}
		},
	};
}

/** Does what the timer does. Waits until the server is ready for it. */
async function wakeCrawler(server, wasStopped) {
	const address = `http://localhost:${server.port}/cdn-cgi/local/scheduled`;
	for (let tries = 0; tries < 60 && server.isRunning() && !wasStopped(); tries += 1) {
		try {
			const { ok } = await fetch(address, { signal: AbortSignal.timeout(60_000) });
			if (ok) {
				return;
			}
			break;
		} catch {
			await wait(1000);
		}
	}
	if (wasStopped()) {
		return;
	}
	throw new Error(`The crawler didn't start:\n${readFileSync(log, "utf8").trim().slice(-1500)}`);
}

/** Waits until the crawler has nothing left to do. */
async function watch(copy, server, wasStopped, { copiedUpTo, startedAt }) {
	let last = "";
	for (;;) {
		const [now] = await rowsOf(
			copy,
			`SELECT (SELECT count(*) FROM candidates WHERE id > ${copiedUpTo}) AS found,
				(SELECT count(*) FROM looks WHERE looked_at >= ${startedAt}) AS judged,
				(SELECT count(*) FROM crawl_days) AS done`,
		);
		const line = `${now.found} new finds, ${now.judged} judged`;
		if (line !== last) {
			say(line);
			last = line;
		}
		if (now.done > 0 || wasStopped() || !server.isRunning()) {
			return now.done > 0;
		}
		await wait(5000);
	}
}

function describe(find) {
	const verdict =
		find.reason === null
			? find.unopened === null
				? "not visited"
				: "can't be opened by the crawler"
			: `${find.verdict}: ${reasons[find.reason] ?? find.reason}`;
	const active =
		find.active_people === null
			? ""
			: `, ${find.active_people} active people in ${find.active_days} days`;
	return `  ${find.name ?? "No name"} (${find.url})\n    ${verdict}${active}`;
}

function report(before, after) {
	for (const source of after.sources) {
		const old = before.sources.find(({ source_id: id }) => id === source.source_id);
		const lanes = after.lanes.filter(
			(lane) =>
				lane.source_id === source.source_id &&
				JSON.stringify(lane) !== JSON.stringify(before.lanes.find(({ id }) => id === lane.id)),
		);
		const finds = after.finds.filter(
			(find) => find.is_new === 1 && find.source_id === source.source_id,
		);
		if (source.enabled === 1) {
			const isFailed = source.problem !== null && source.failures !== old?.failures;
			say(
				`\n${source.name}: ${lanes.length} searches, ${finds.length} new finds${isFailed ? `. It failed: ${source.problem}` : ""}`,
			);
			if (!isFailed && source.problem !== null) {
				say(`  Left alone for now, because it failed before: ${source.problem}`);
			} else if (lanes.length === 0 && !isFailed) {
				say("  Nothing was due. Add --again to repeat its searches.");
			}
		}
		for (const find of finds) {
			say(describe(find));
		}
	}
	const earlier = after.finds.filter((find) => find.is_new === 0 && find.reason !== null);
	if (earlier.length > 0) {
		say(`\nFinds that were waiting already: ${earlier.length} judged`);
		for (const find of earlier) {
			say(describe(find));
		}
	}
}

async function save(live, copy) {
	let run;
	try {
		run = JSON.parse(readFileSync(memory, "utf8"));
	} catch {
		throw new UsageError("There is no run to save yet.");
	}
	if (run.savedAt !== undefined) {
		throw new UsageError("The last run was saved already.");
	}
	if (run.from !== live.from) {
		throw new UsageError("The last run copied another database.");
	}
	await checkVersion(live);
	const count = () => firstOf(live, "SELECT count(*) FROM candidates");
	const known = await count();
	await runAll(live, saveFindings(run.before, await findings(copy, run)));
	writeFileSync(memory, JSON.stringify({ ...run, savedAt: Date.now() }));
	say(`\nSaved. ${(await count()) - known} finds were added to the review queue.`);
}

async function main() {
	const options = readOptions();
	if (options.help) {
		say(help);
		return;
	}
	const live = {
		id: options.from === undefined ? options.liveId : options.localId,
		flags: options.from === undefined ? [] : ["--local", "--persist-to", options.from],
		from: options.from,
	};
	const copy = { id: options.localId, flags: ["--local", "--persist-to", state] };
	if (options["save-last"]) {
		await save(live, copy);
		return;
	}

	say("Copying what is known already");
	await checkVersion(live);
	await makeCopy(live, copy, options);
	const start = {
		copiedUpTo: (await firstOf(copy, "SELECT max(id) FROM candidates")) ?? 0,
		startedAt: Math.floor(Date.now() / 1000),
	};
	const before = await findings(copy, start);
	writeFileSync(memory, JSON.stringify({ ...start, before, from: live.from }));

	say("Searching. This takes a while, because the crawler never hurries a site.");
	// Control and C ends the search early, and what it found until then still counts.
	let isStopped = false;
	const stop = () => {
		isStopped = true;
	};
	const wasStopped = () => isStopped;
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	const server = await startServer();
	let isDone = false;
	try {
		await wakeCrawler(server, wasStopped);
		isDone = await watch(copy, server, wasStopped, start);
	} catch (error) {
		// The key press also ends the command that was running.
		if (!isStopped) {
			throw error;
		}
	} finally {
		server.stop();
	}
	process.off("SIGINT", stop);
	process.off("SIGTERM", stop);
	report(before, await findings(copy, start));
	if (!isDone) {
		say("\nIt was stopped before it was done.");
	}
	if (options.save) {
		await save(live, copy);
	} else {
		say("\nNothing was saved. To add this to the review queue: npm run source -- --save-last");
	}
}

try {
	await main();
} catch (error) {
	const isUsage = error instanceof UsageError || String(error.code).startsWith("ERR_PARSE_ARGS");
	const more = isUsage ? "\nnpm run source -- --help lists the options." : "";
	process.stderr.write(`${error.message}${more}\n`);
	process.exitCode = 1;
}
