-- What was decided in the review queue, and when. Rows are only ever added, because undoing a
-- decision puts its find or request back to waiting and leaves no trace of it there.
CREATE TABLE decisions (
	id INTEGER PRIMARY KEY,
	-- What it was about: a find, or a removal request by its cleaned-up address.
	candidate_id INTEGER REFERENCES candidates (id),
	removal_key TEXT REFERENCES removals (url_key),
	decision TEXT NOT NULL
		CHECK (decision IN ('approved', 'rejected', 'parked', 'adult', 'undone')),
	-- For a removal request that changed the listing: its status before, which undoing puts back.
	listing_was TEXT CHECK (listing_was IN ('listed', 'parked', 'hidden', 'removed')),
	decided_at INTEGER NOT NULL DEFAULT (unixepoch()),
	-- The code relies on this name. A decision that comes too late finds nothing to decide, fails
	-- here, and takes the rest of its batch with it.
	CONSTRAINT decides_something CHECK ((candidate_id IS NULL) <> (removal_key IS NULL)),
	CHECK (removal_key IS NULL OR decision IN ('approved', 'rejected', 'undone')),
	CHECK (removal_key IS NOT NULL OR listing_was IS NULL)
) STRICT;
