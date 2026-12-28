-- What the reviewer joined to a listing by hand, because it is the same community: a waiting find,
-- whose address became one of the listing's places, or another listing, which left the site.
CREATE TABLE joins (
	id INTEGER PRIMARY KEY,
	-- The listing that stays.
	into_id INTEGER NOT NULL REFERENCES communities (id),
	-- What was joined to it: one of these two.
	candidate_id INTEGER REFERENCES candidates (id),
	community_id INTEGER REFERENCES communities (id),
	-- The status that a joined listing had, which undoing puts back.
	status_was TEXT CHECK (status_was IN ('listed', 'parked')),
	-- The rows that the listing got from this, as JSON, so that undoing takes out only those.
	added TEXT NOT NULL CHECK (json_valid(added)),
	joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
	-- Empty while the two are joined.
	undone_at INTEGER,
	-- The code relies on this name. A join that comes too late finds nothing to join, fails here, and
	-- takes the rest of its batch with it.
	CONSTRAINT joins_something CHECK ((candidate_id IS NULL) <> (community_id IS NULL)),
	CHECK ((community_id IS NULL) = (status_was IS NULL)),
	CHECK (into_id IS NOT community_id)
) STRICT;

-- Each can be joined to one listing at a time.
CREATE UNIQUE INDEX joins_candidate ON joins (candidate_id) WHERE undone_at IS NULL;
CREATE UNIQUE INDEX joins_community ON joins (community_id) WHERE undone_at IS NULL;
CREATE INDEX joins_into ON joins (into_id);
