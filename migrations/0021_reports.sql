-- What visitors say is wrong with a listing. A report changes nothing by itself and waits for a
-- person. It is deleted as soon as it is handled, because its note may hold personal details.
-- Requests to remove a listing used to wait in `removals`. Now that table only keeps what was taken
-- down, so that nothing adds it again.
CREATE TABLE reports (
	id INTEGER PRIMARY KEY,
	community_id INTEGER NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
	problem TEXT NOT NULL
		CHECK (problem IN ('wrong', 'gone', 'harmful', 'personal', 'copied', 'other')),
	note TEXT CHECK (length(note) BETWEEN 1 AND 500),
	reported_at INTEGER NOT NULL DEFAULT (unixepoch()),
	-- The same problem waits once, however often it is sent.
	UNIQUE (community_id, problem)
) STRICT;
