// Tests for the data file check. They run in Node, because the other tests run inside
// Cloudflare's runtime, which has no git.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { problemsWith } from "./data-files.mjs";

const check = (path, content = "") =>
	problemsWith(path, typeof content === "string" ? new TextEncoder().encode(content) : content);

function refuses(path, content, reason = /./) {
	const problems = check(path, content);
	assert.equal(problems.length, 1, `${path} should have one problem`);
	assert.match(problems[0], reason);
}
const accepts = (path, content) => assert.deepEqual(check(path, content), [], path);

/** Six rows of three columns. */
const table = (separator) => `${["a", "b", "c"].join(separator)}\n`.repeat(6);

describe("data files", () => {
	it("are refused by name", () => {
		for (const path of [
			"communities.csv",
			"src/list.tsv",
			"src/list.json",
			"docs/list.jsonl",
			"docs/list.ndjson",
			"export.sql",
			"scripts/other-data.sql",
			"migrations/old/0001_x.sql",
			"list.xml",
			"list.yaml",
			".github/list.yml",
			"src/package.json",
			"COMMUNITIES.CSV",
			"communities.csv.txt",
			"communities.json.old",
		]) {
			refuses(path, "", /is a data file/);
		}
	});

	it("are refused as databases and archives, in the test folder too", () => {
		for (const name of ["a.db", "a.sqlite", "a.sqlite3-wal", "a.parquet", "a.xlsx", "a.csv.gz"]) {
			refuses(name, "", /database, archive/);
			refuses(`test/${name}`, "", /database, archive/);
		}
	});

	it("are refused by content, whatever the name says", () => {
		const database = "SQLite format 3\0 and pages";
		for (const path of ["logo.png", "notes.txt", "test/made-up.ts", "package.json", "LICENSE"]) {
			refuses(path, database, /database, archive/);
			refuses(path, gzipSync("a list"), /database, archive/);
		}
		refuses("notes", new Uint8Array([1, 2, 0, 3]), /binary/);
		refuses("assets/a.mp3", new Uint8Array([0xff, 0xfb, 0, 0]), /binary/);
		refuses("assets/street/rain.mp3", database, /database, archive/);
		// Spreadsheets often save text this way.
		refuses("notes.txt", Buffer.from("name,members", "utf16le"), /binary/);
	});

	it("are refused as text under a harmless name", () => {
		for (const content of [
			'[{"name": "Tin Lantern"}]',
			'\uFEFF{"name": "Tin Lantern"}',
			'{"id": 1}\n{"id": 2}\n',
			"<?xml version='1.0'?><list/>",
			"-- a dump\nINSERT INTO t VALUES (1);",
			table(","),
			table("\t"),
			table(";"),
			"tin.example\npewter.example/forum\nhttps://kettle.example/\n",
		]) {
			refuses("notes.txt", content, /holds data/);
		}
	});

	it("don't include code, documents, pictures and the listed files", () => {
		accepts("src/feed.json.ts", "export const a = [1, 2];\n");
		accepts("src/site.css", "a { color: red }\n".repeat(9));
		accepts("docs/a.md", "# A\n\nOne, two, three.\n\n| a | b |\n| - | - |\n");
		accepts("docs/b.md", "# B\n\n```sql\nINSERT INTO a VALUES (1);\n```\n");
		accepts(".gitignore", "dist/\n*.db\n.wrangler/\n");
		accepts("LICENSE", "");
		accepts("assets/a.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]));
		accepts("assets/a.svg", "<?xml version='1.0'?><svg/>");
		accepts("assets/street/rain.mp3", new Uint8Array([0xff, 0xfb, 0, 0]));
		accepts("package.json", "{}");
		accepts(".github/workflows/new.yml", "on: push");
		accepts("test/feed.xml", "<a href='https://tin.example/'>");
		accepts("test/list.csv", "a,b,c\n".repeat(9));
	});
});

describe("migrations", () => {
	const path = "migrations/0099_new.sql";

	it("may change the structure and copy rows between tables", () => {
		for (const sql of [
			"CREATE TABLE a (b TEXT DEFAULT 'INSERT INTO settings VALUES (1)') STRICT;",
			"-- Never INSERT INTO settings VALUES ('x', 1)\nCREATE INDEX a_b ON a (b);",
			"/* INSERT INTO a VALUES (1); */ ALTER TABLE a ADD COLUMN c INTEGER;",
			"INSERT INTO spare SELECT * FROM a; DROP TABLE a;",
			"UPDATE a SET b = NULL WHERE c = 'it''s; VALUES';",
			"DELETE FROM settings WHERE name = 'old';",
			"UPDATE settings SET name = 'new' WHERE name = 'old';",
			`CREATE TRIGGER t AFTER INSERT ON a WHEN CASE new.b WHEN 1 THEN 1 END BEGIN
				INSERT INTO log VALUES (new.b, CASE new.c WHEN 1 THEN 2 ELSE 3 END);
				UPDATE a SET c = 1;
			END;
			CREATE TABLE c (d TEXT);`,
		]) {
			accepts(path, sql);
		}
	});

	it("never fill in settings", () => {
		for (const sql of [
			"INSERT INTO settings VALUES ('made_up', 1);",
			"insert or replace\ninto settings (name, value) values ('made_up', 1);",
			"REPLACE INTO \"settings\" VALUES ('made_up', 1);",
			"INSERT INTO /* here */ main.[settings] SELECT 'made_up', 1 FROM a;",
			"UPDATE settings SET value = 1 WHERE name = 'made_up';",
			"CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO settings VALUES ('made_up', 1); END;",
		]) {
			refuses(path, sql, /settings table/);
		}
	});

	it("don't add rows", () => {
		for (const sql of [
			"INSERT INTO communities (name) VALUES ('Tin Lantern');",
			"INSERT INTO communities (name) SELECT 'Tin Lantern' UNION SELECT 'Pewter';",
			"INSERT INTO communities (name) SELECT value FROM json_each('[1]');",
			"WITH a AS (VALUES (1)) INSERT INTO b SELECT * FROM a;",
			"CREATE TRIGGER t AFTER INSERT ON a BEGIN DELETE FROM b; END; INSERT INTO b VALUES (1);",
		]) {
			refuses(path, sql, /adds rows/);
		}
	});
});

describe("addresses in tests", () => {
	it("may be reserved, private or incomplete", () => {
		accepts(
			"test/a.test.ts",
			[
				"https://tin.example/a?b=1",
				"http://user:secret@tin.example:8443/",
				"https://ゲーム.example",
				"https://example.com, http://www.example.org. https://a.test https://a.invalid",
				"http://localhost:8787 http://10.0.0.8/ http://0x7f.1/ http://[::1]/ http://printer.local/",
				"https://",
				"'https://' || ?1",
				"`https://${id}/`",
				"`https://tin.example${path}` `https://a-${id}.tin.example`",
				"https://github.com/discourse",
				'import a from "./site.css"; "tin.example"',
			].join("\n"),
		);
	});

	it("may not be real", () => {
		for (const line of [
			"https://real.dev/",
			"HTTP://WWW.REAL.DEV",
			"https://example.com.real.dev",
			"https://notexample.com",
			"https://tin.example@real.dev/",
			"`https://real.dev${path}`",
			"`https://${name}.real.dev`",
			String.raw`{"url": "https:\/\/real.dev\/"}`,
			"http://8.8.4.4/",
			"+https://real.dev/",
			"url_key: 'forum.real.org/board'",
		]) {
			refuses("test/a.test.ts", `\n${line}`, /real domain \(line 2\)/);
			refuses("scripts/sample-data.sql", `\n${line}`, /real domain \(line 2\)/);
			accepts("src/a.ts", line);
		}
	});
});

describe("the command", () => {
	const script = fileURLToPath(new URL("check-data-files.mjs", import.meta.url));
	// Git sets these inside a hook, and they would point the commands at this repository.
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
	);

	function run(t, files, change = () => {}) {
		const folder = mkdtempSync(join(tmpdir(), "data-files-"));
		t.after(() => rmSync(folder, { recursive: true }));
		const git = (...args) => execFileSync("git", args, { cwd: folder, env, stdio: "pipe" });
		git("init");
		for (const [path, content] of Object.entries(files)) {
			mkdirSync(dirname(join(folder, path)), { recursive: true });
			writeFileSync(join(folder, path), content);
		}
		git("add", "--all");
		change(folder);
		return spawnSync(process.execPath, [script], { cwd: folder, env, encoding: "utf8" });
	}

	it("passes when there is no data, and ignores files that git doesn't track", (t) => {
		const { status, stderr } = run(t, { "a.ts": "export {};" }, (folder) =>
			writeFileSync(join(folder, "export.csv"), "a,b"),
		);
		assert.equal(stderr, "");
		assert.equal(status, 0);
	});

	it("names each staged file and what to do, but never what is in it", (t) => {
		const { status, stdout, stderr } = run(
			t,
			{
				"lists/a b.csv": "Secret Harbor",
				"notes.txt": '["Secret Harbor"]',
				"test/a.ts": "// Secret Harbor\nhttps://secret-harbor.dev",
				"migrations/0001_a.sql": "INSERT INTO settings VALUES ('secret_harbor', 1);",
			},
			(folder) => rmSync(join(folder, "notes.txt")),
		);
		assert.equal(status, 1);
		for (const path of ["lists/a b.csv", "notes.txt", "test/a.ts", "migrations/0001_a.sql"]) {
			assert.ok(stderr.includes(`- "${path}" `), path);
		}
		assert.match(stderr, /git rm --cached/);
		assert.doesNotMatch(stdout + stderr, /secret.harbor/i);
	});

	it("fails when it can't check anything", (t) => {
		assert.notEqual(run(t, {}).status, 0);
	});
});
