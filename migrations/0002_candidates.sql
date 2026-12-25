-- Finds waiting for review, where each came from, and the decision.
-- Decided rows stay, so that a rejected address isn't reviewed again.
CREATE TABLE candidates (
	id INTEGER PRIMARY KEY,
	-- Empty for a group that is known only by name.
	url TEXT,
	url_key TEXT,
	name TEXT,
	source_id INTEGER NOT NULL REFERENCES sources (id),
	-- The community that mentioned it, if that is how it was found.
	found_from INTEGER REFERENCES communities (id),
	found_at INTEGER NOT NULL DEFAULT (unixepoch()),
	scope TEXT NOT NULL DEFAULT 'unclear' CHECK (scope IN ('multi', 'single', 'unclear')),
	decision TEXT NOT NULL DEFAULT 'pending'
		CHECK (decision IN ('pending', 'approved', 'rejected', 'parked', 'adult')),
	decided_at INTEGER,
	-- The listing it became, once approved or parked.
	community_id INTEGER REFERENCES communities (id),
	CHECK ((url IS NULL) = (url_key IS NULL)),
	CHECK (url IS NOT NULL OR name IS NOT NULL),
	CHECK ((decision = 'pending') = (decided_at IS NULL))
) STRICT;

CREATE UNIQUE INDEX candidates_url_key ON candidates (url_key);

-- The review queue, oldest first. Queries must contain decision = 'pending' as written here.
CREATE INDEX candidates_pending ON candidates (found_at) WHERE decision = 'pending';
