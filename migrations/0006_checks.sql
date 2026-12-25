-- The communities that the crawler may visit. One without a row here is never visited.
-- A check that goes well doesn't write to this table, unless the community got busier or quieter.
CREATE TABLE checks (
	community_id INTEGER PRIMARY KEY REFERENCES communities (id),
	-- How many days to wait after a check that went well.
	every_days INTEGER NOT NULL DEFAULT 1 CHECK (every_days >= 1),
	-- The last three are set only while checks are failing.
	failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
	problem TEXT,
	retry_day INTEGER,
	-- Where the address now leads, when that is another site. A person decides what to do.
	moved_to TEXT,
	CHECK ((failures = 0) = (problem IS NULL)),
	CHECK ((failures = 0) = (retry_day IS NULL))
) STRICT;

-- What the crawler did each day (UTC).
CREATE TABLE crawl_days (
	day INTEGER PRIMARY KEY,
	-- Checks that were due, and how many of those were finished the same day, failed ones included.
	due INTEGER NOT NULL,
	finished INTEGER NOT NULL,
	failed INTEGER NOT NULL,
	-- Checks that never ended, most likely because Cloudflare stopped them for using too much time.
	crashed INTEGER NOT NULL,
	requests INTEGER NOT NULL,
	bytes INTEGER NOT NULL,
	-- Time spent with a request open, which is not the same as processing time.
	busy_ms INTEGER NOT NULL,
	-- Rows written to this database by checks.
	rows_written INTEGER NOT NULL
) STRICT;
