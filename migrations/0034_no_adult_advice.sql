-- Adult content is no longer a reason to leave a community out, so a find can't be advised as such.
-- SQLite can't change a CHECK in place, so the table is made again. A find that was advised as adult
-- content loses its row and waits to be prepared again, because what it was advised no longer
-- holds. Decisions already made stay as they were.
CREATE TABLE prepared_finds_new (
	candidate_id INTEGER PRIMARY KEY REFERENCES candidates (id),
	advice TEXT NOT NULL CHECK (advice IN ('approved', 'parked', 'rejected')),
	-- Why, in a sentence or two. Private, so no public page shows it.
	reason TEXT NOT NULL CHECK (trim(reason) <> '' AND length(reason) <= 300),
	-- Empty where it couldn't be worked out. Without a name, the find's own is used.
	name TEXT,
	summary TEXT,
	type TEXT,
	language TEXT,
	region TEXT,
	-- Set this again with every change. Approving all at once leaves out what is newer than the page.
	prepared_at INTEGER NOT NULL DEFAULT (unixepoch()),
	-- The tags of a prepared find, as a JSON list such as '["retro","pc"]'.
	-- Empty where none could be worked out.
	tags TEXT CHECK (
		tags IS NULL OR CASE WHEN json_valid(tags) THEN json_type(tags) = 'array' ELSE 0 END
	)
) STRICT;

INSERT INTO prepared_finds_new (candidate_id, advice, reason, name, summary, type, language, region,
	prepared_at, tags)
SELECT candidate_id, advice, reason, name, summary, type, language, region, prepared_at, tags
FROM prepared_finds WHERE advice <> 'adult';

DROP TABLE prepared_finds;

ALTER TABLE prepared_finds_new RENAME TO prepared_finds;
