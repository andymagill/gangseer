// Fills the local database with the made-up communities in sample-data.sql.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [databaseId] = process.argv.slice(2);
const cf = fileURLToPath(new URL("../node_modules/cf/bin/cf", import.meta.url));
const sql = readFileSync(new URL("sample-data.sql", import.meta.url), "utf8");

// --local is fixed here, so this can't reach the live database.
const { status } = spawnSync(
	process.execPath,
	[cf, "d1", "raw", databaseId, "--local", "--quiet", `--sql=${sql}`],
	{ stdio: ["inherit", "ignore", "inherit"] },
);
process.exitCode = status ?? 1;
