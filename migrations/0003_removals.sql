-- Opt-outs, kept by cleaned-up address so that discovery never adds the community again,
-- even after its listing is deleted.
CREATE TABLE removals (
	url_key TEXT PRIMARY KEY,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
	requested_at INTEGER NOT NULL DEFAULT (unixepoch()),
	decided_at INTEGER
) STRICT, WITHOUT ROWID;
