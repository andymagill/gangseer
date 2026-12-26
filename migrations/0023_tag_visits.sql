-- How often the list of each tag was opened, by day. It says nothing about who opened it. Days older
-- than the setting highlight_days are deleted.
CREATE TABLE tag_visits (
	day INTEGER NOT NULL,
	tag TEXT NOT NULL REFERENCES tags (tag) ON DELETE CASCADE,
	visits INTEGER NOT NULL CHECK (visits > 0),
	PRIMARY KEY (day, tag)
) STRICT, WITHOUT ROWID;
