-- How discovery reads directories and repeated searches. All of it is private and changes only in
-- the live database, so a migration must never fill it in.

-- One row for each source that discovery may read. A source without a row is never opened.
CREATE TABLE discovery_sources (
	source_id INTEGER PRIMARY KEY REFERENCES sources (id),
	-- The switch. Even when it is on, nothing is opened until the rules in `sources` are filled in
	-- and the two columns about the terms say yes. src/discovery/sources.ts has the full condition.
	enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
	-- When a person read the terms, and whether those allow the results to be kept.
	terms_read_day INTEGER,
	can_keep INTEGER NOT NULL DEFAULT 0 CHECK (can_keep IN (0, 1)),
	-- A name in src/discovery/readers.ts, and what that reader has to know, as a JSON object.
	reader TEXT NOT NULL,
	options TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options) AND json_type(options) = 'object'),
	-- The first page of a lane. {phrase} and {language} stand for those of the lane.
	address TEXT NOT NULL CHECK (address GLOB 'http://?*' OR address GLOB 'https://?*'),
	-- For all lanes together. robots.txt and redirects count too, so 1 would never reach a page.
	requests_per_day INTEGER NOT NULL CHECK (requests_per_day >= 2),
	pages_per_lane INTEGER NOT NULL CHECK (pages_per_lane >= 1),
	-- Days before a lane that is finished starts again.
	repeat_days INTEGER NOT NULL CHECK (repeat_days >= 1),
	-- The rest is written by the crawler: the requests on the latest day (UTC) that had any, and
	-- what went wrong if the latest visit failed.
	request_day INTEGER,
	requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
	failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
	problem TEXT,
	retry_day INTEGER,
	CHECK ((failures = 0) = (problem IS NULL)),
	CHECK ((failures = 0) = (retry_day IS NULL))
) STRICT;

-- The latest day that a page was opened for the lane.
ALTER TABLE lanes ADD COLUMN tried_day INTEGER;
-- The page to go on with. Empty when the lane is finished or was never tried.
ALTER TABLE lanes ADD COLUMN next_url TEXT;
-- How many pages were opened before that one.
ALTER TABLE lanes ADD COLUMN pages INTEGER NOT NULL DEFAULT 0 CHECK (pages >= 0);
