// Decides which files look like data, because this repository is public and the data is not.
// check-data-files.mjs runs these rules over every file that git tracks.

/**
 * Data files that belong here. To allow another, add its path with a short reason.
 * A * stands for any part of one file or folder name. Never allow real community data.
 */
export const allowedFiles = [
	// Settings for npm, TypeScript and GitHub Actions
	"package.json",
	"package-lock.json",
	"tsconfig.json",
	"src/street/tsconfig.json",
	".github/workflows/*.yml",
	// Where the pictures are cut up. Written by the scripts in art/.
	"assets/logo-wobble.json",
	"assets/street/map.json",
	"assets/street/vehicles.json",
	// The recording of the rain, made by art/rain.py. Sounds always have to be listed.
	"assets/street/rain.mp3",
	// Database structure. The rules for migrations below still apply.
	"migrations/*.sql",
	// Made-up communities for local development. The rule for test addresses below still applies.
	"scripts/sample-data.sql",
];

/** Where test data may go, as text. Databases and archives are refused here too. */
const testFolder = "test/";

/** Files outside the test folder that hold made-up communities. */
const madeUpFiles = ["scripts/sample-data.sql"];

/** Real services that the code itself talks to or recognizes. Never add a community. */
const allowedHosts = new Set([
	"challenges.cloudflare.com",
	"cloudflare-dns.com",
	// Its privacy policies, which the privacy notice links to.
	"www.cloudflare.com",
	// Chat invitations, which the code recognizes. Tests only use made-up codes.
	"discord.gg",
	"discord.com",
	"github.com",
	"gangseer.andymagill.workers.dev",
	// Platforms that Gangseer links to but never opens. src/discovery/platforms.ts has the list.
	"discord.gg",
	"discord.com",
	"t.me",
	"www.reddit.com",
	"old.reddit.com",
	"chat.whatsapp.com",
	"line.me",
	"open.kakao.com",
	"www.facebook.com",
	"steamcommunity.com",
	// The same platforms in the cleaned-up form, or with "www." where that opens the same page.
	"www.discord.gg",
	"reddit.com",
	"facebook.com",
	// A public address, to test that the crawler refuses bare numbers.
	"8.8.8.8",
]);

/** Migrations that may add rows, such as a fixed list of types. Settings are refused even here. */
const migrationsWithRows = [];

const words = (text) => new Set(text.trim().split(/\s+/));

const textData = words(`
	csv tsv psv tab json json5 jsonc jsonl ndjson geojson jsonld har sql ddl dump xml rss atom rdf opml
	yaml yml ttl nt nq n3 ldif vcf ics mbox eml plist
`);

const binaryData = words(`
	db db3 s3db sl3 sqlite sqlite2 sqlite3 duckdb mdb accdb dbf mdf ldf frm ibd rdb realm lmdb
	parquet arrow feather avro orc hdf5 h5 npy npz pkl pickle rds rdata sav dta sas7bdat msgpack bson
	cbor protobuf pb xls xlsx xlsm xlsb xltx ods numbers doc docx odt pdf bak backup
	gz tgz zip zipx 7z rar tar bz2 tbz tbz2 xz txz zst tzst lz lz4 lzma br warc cab iso dmg jar
`);

/** In a name like format.json.ts, only the last part says what the file is. */
const code = words("ts tsx mts cts js jsx mjs cjs css html py sh");

const picturesAndFonts = words("png jpg jpeg gif webp avif ico woff woff2 ttf otf");

const sounds = words("mp3");

/** What these files start with, whatever they are called. */
const signatures = [
	"SQLite format 3\0",
	"\u001f\u008b", // gzip
	"PK\u0003\u0004", // zip, and the office formats built on it
	"PK\u0005\u0006", // an empty zip
	"7z\u00bc\u00af\u0027\u001c",
	"Rar!\u001a\u0007",
	"BZh",
	"\u00fd7zXZ\0",
	"\u0028\u00b5\u002f\u00fd", // zstd
	"PAR1", // parquet
	"ARROW1",
	"Obj\u0001", // avro
	"PGDMP", // PostgreSQL
	"%PDF-",
	"\u00d0\u00cf\u0011\u00e0\u00a1\u00b1\u001a\u00e1", // old office files
];

const dataAdvice =
	"Remove it with `git rm --cached` and keep it outside the repository. " +
	"If it has to be here and holds no private data, add its path to allowedFiles in scripts/data-files.mjs.";
const binaryAdvice =
	"Remove it with `git rm --cached` and keep it outside the repository. " +
	"Tests should make what they need as they run.";
const settingsAdvice =
	"Settings are private. Set them in the live database, as docs/setup.md explains, and list only their names there.";
const rowsAdvice =
	"Migrations change the structure, and copy rows only from other tables. Remove the rows. " +
	"If they hold no private data, add the file to migrationsWithRows in scripts/data-files.mjs.";
const addressAdvice =
	"Use a made-up name that ends in .example. " +
	"If it is a service that the code itself uses, add it to allowedHosts in scripts/data-files.mjs.";

const matches = (path, patterns) =>
	patterns.some((pattern) => {
		const parts = pattern
			.split("*")
			.map((part) => part.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`));
		return new RegExp(`^${parts.join("[^/]*")}$`).test(path);
	});

/** Every ending counts, so that members.csv.txt is still a CSV file. */
function endings(path) {
	const parts = path.toLowerCase().split("/").at(-1).split(".").slice(1);
	// SQLite keeps recent changes in files such as gangseer.db-wal.
	const all = parts.map((part) => part.replace(/(-wal|-shm|-journal|~)$/, ""));
	return code.has(all.at(-1)) ? [] : all;
}

function isJson(text) {
	if (!/^[[{]/.test(text)) {
		return false;
	}
	try {
		JSON.parse(text);
		return true;
	} catch {
		return false;
	}
}

/** Recognizes data in a text file whose name doesn't say so. Prose and code don't match. */
function looksLikeData(text) {
	const trimmed = text.replace(/^\uFEFF/, "").trim();
	const lines = trimmed.split(/\r?\n/).filter((line) => line.trim() !== "");
	const everyLine = (minimum, test) => lines.length >= minimum && lines.every(test);
	const isTable = (separator, columns) => {
		const count = lines[0].split(separator).length;
		return count >= columns && everyLine(5, (line) => line.split(separator).length === count);
	};
	return (
		isJson(trimmed) ||
		everyLine(2, isJson) ||
		/^(<\?xml|<rss|<opml|<feed)\b/i.test(trimmed) ||
		// A database export. Documents may show a statement further down.
		/^(INSERT INTO|REPLACE INTO|CREATE TABLE|BEGIN TRANSACTION|PRAGMA \w+ ?=)/i.test(
			lines.find((line) => !line.startsWith("--")) ?? "",
		) ||
		// A list of addresses, such as sites to visit
		everyLine(3, (line) => /^(https?:\/\/\S+|([\w-]+\.)+[a-z]{2,}(\/\S*)?)$/i.test(line.trim())) ||
		(lines.length > 0 && (isTable("\t", 2) || isTable(",", 3) || isTable(";", 3)))
	);
}

/** Drops comments, empties strings and unquotes names, so that only the statements are left. */
const sqlOutline = (sql) =>
	sql.replaceAll(
		/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"((?:[^"]|"")*)"|`([^`]*)`|\[([^\]]*)\]/g,
		(found, ...names) => {
			if (found.startsWith("--") || found.startsWith("/*")) {
				return " ";
			}
			return found.startsWith("'") ? "''" : ` ${names.slice(0, 3).find(Boolean) ?? ""} `;
		},
	);

/** Removes triggers. Their inserts run later, on rows that the site writes. */
function withoutTriggers(outline) {
	let rest = "";
	let position = 0;
	for (const { index } of outline.matchAll(/\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/gi)) {
		if (index < position) {
			continue;
		}
		rest += outline.slice(position, index);
		position = outline.length;
		let depth = 0;
		const blocks = /\b(BEGIN|CASE|END)\b/gi;
		blocks.lastIndex = index;
		for (let word = blocks.exec(outline); word; word = blocks.exec(outline)) {
			depth += word[1].toUpperCase() === "END" ? -1 : 1;
			// A WHEN clause can hold a CASE of its own, before the trigger's BEGIN.
			if (depth === 0 && /\bBEGIN\b/i.test(outline.slice(index, word.index))) {
				position = blocks.lastIndex;
				break;
			}
		}
	}
	return rest + outline.slice(position);
}

const insert = /\b(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO\b/i;
const settingsName = String.raw`(?:main\s*\.\s*)?settings\b`;
const fillsSettings = new RegExp(String.raw`${insert.source}\s+${settingsName}`, "i");
const changesSettings = new RegExp(
	String.raw`\bUPDATE\s+(?:OR\s+\w+\s+)?${settingsName}[^;]*?\bSET\b[^;]*?\bvalue\s*=`,
	"i",
);

/** Copying rows from another table is how a table is rebuilt, so that is fine. */
const addsRows = (statement) =>
	insert.test(statement) &&
	(/\b(VALUES|json_each|json_tree)\b/i.test(statement) || !/\bFROM\s+\w/i.test(statement));

function isReserved(name) {
	let host;
	try {
		// Gives numeric addresses one form: 0x7f.1 becomes 127.0.0.1.
		host = new URL(`http://${name}`).hostname.replace(/\.$/, "");
	} catch {
		// Not an address, such as part of a regular expression.
		return true;
	}
	if (host.startsWith("[")) {
		return /^\[(::1?\]|f[cd]|fe80:|2001:db8:)/.test(host);
	}
	if (/^[\d.]+$/.test(host)) {
		return /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|192\.0\.2|198\.51\.100|203\.0\.113)\./.test(
			host,
		);
	}
	return (
		// One word, such as localhost, or the start of an address that the code completes
		!host.includes(".") ||
		/\.(example|test|invalid|localhost|local|internal)$/.test(host) ||
		/(^|\.)example\.(com|org|net)$/.test(host)
	);
}

/** Lines with a web address on a domain that could be a real community's. */
function linesWithRealAddresses(text) {
	const found = [];
	for (const [index, original] of text.split("\n").entries()) {
		// Undo the escapes in JSON and regular expressions, and stand in for ${values}.
		const line = original.replaceAll(/\\([/.])/g, "$1").replaceAll(/\$\{[^}]*\}/g, "\uE000");
		const hosts = [
			...line.matchAll(/(?<![a-z])[a-z]+:\/\/([^\s/?#"'`<>(),;|\\]+)/gi),
			// An address without https://, on its own in quotes, as the database stores them
			...line.matchAll(
				/["'`]((?:[\p{L}\p{N}-]+\.)+(?:com|org|net|info|biz|io|gg|eu|de|fr|es|it|nl|pl|ru|jp|kr|cn|br|uk))(?:\/[^"'`\s]*)?["'`]/giu,
			),
		].map(([, host]) =>
			host
				.split("@")
				.at(-1)
				.replace(/\uE000+$/, "")
				.replaceAll("\uE000", "x"),
		);
		if (hosts.some((host) => !isReserved(host) && !allowedHosts.has(host.toLowerCase()))) {
			found.push(index + 1);
		}
	}
	return found;
}

/**
 * Says what is wrong with a file, without repeating anything that is in it.
 * @param {string} path from the top of the repository, with forward slashes
 * @param {Uint8Array} [bytes] what is in it. Left out for links to other places.
 * @returns {string[]}
 */
export function problemsWith(path, bytes = new Uint8Array()) {
	const allowed = matches(path, allowedFiles);
	const inTests = path.startsWith(testFolder);
	const names = endings(path);
	const last = path.toLowerCase().split(".").at(-1);

	const start = Array.from(bytes.subarray(0, 8000), (byte) => String.fromCharCode(byte)).join("");
	const isMedia = picturesAndFonts.has(last) || (allowed && sounds.has(last));
	const isBinary = start.includes("\0") && !isMedia;
	if (
		(!allowed && names.some((name) => binaryData.has(name))) ||
		signatures.some((signature) => start.startsWith(signature)) ||
		isBinary
	) {
		return [`is a database, archive or other binary data. ${binaryAdvice}`];
	}
	if (!allowed && !inTests && names.some((name) => textData.has(name))) {
		return [`is a data file. ${dataAdvice}`];
	}
	if (isMedia) {
		return [];
	}

	const text = new TextDecoder().decode(bytes);
	if (!allowed && !inTests && !code.has(last) && last !== "svg" && looksLikeData(text)) {
		return [`holds data, although its name doesn't say so. ${dataAdvice}`];
	}

	const problems = [];
	if (path.startsWith("migrations/")) {
		const outline = sqlOutline(text);
		if (fillsSettings.test(outline) || changesSettings.test(outline)) {
			problems.push(`fills in the settings table. ${settingsAdvice}`);
		} else if (
			!matches(path, migrationsWithRows) &&
			withoutTriggers(outline).split(";").some(addsRows)
		) {
			problems.push(`adds rows of data. ${rowsAdvice}`);
		}
	}
	if (inTests || matches(path, madeUpFiles)) {
		const lines = linesWithRealAddresses(text);
		if (lines.length > 0) {
			const where = lines.slice(0, 5).join(", ") + (lines.length > 5 ? " and more" : "");
			problems.push(
				`has a web address on a real domain (line ${where}). Test communities are made up. ${addressAdvice}`,
			);
		}
	}
	return problems;
}
