CREATE TABLE owners (
	id INTEGER PRIMARY KEY,
	email TEXT NOT NULL COLLATE NOCASE UNIQUE,
	created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- An owner proves control by placing the code on the community's site.
CREATE TABLE claims (
	id INTEGER PRIMARY KEY,
	owner_id INTEGER NOT NULL REFERENCES owners (id),
	community_id INTEGER NOT NULL REFERENCES communities (id),
	code TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
	created_at INTEGER NOT NULL DEFAULT (unixepoch()),
	decided_at INTEGER,
	UNIQUE (community_id, owner_id)
) STRICT;

-- One approved owner per community.
CREATE UNIQUE INDEX claims_approved ON claims (community_id) WHERE status = 'approved';

-- Opt-outs, kept by cleaned-up address so that discovery never adds the community again,
-- even after its listing is deleted.
CREATE TABLE removals (
	url_key TEXT PRIMARY KEY,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
	requested_at INTEGER NOT NULL DEFAULT (unixepoch()),
	decided_at INTEGER
) STRICT, WITHOUT ROWID;
