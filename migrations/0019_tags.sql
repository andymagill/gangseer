-- The tags that a listing can have. They are edited at /review/tags, and community_tags holds which
-- listing has which.
CREATE TABLE tags (
	-- The word in addresses and in community_tags. It never changes, so that links keep working.
	tag TEXT PRIMARY KEY CHECK (tag NOT GLOB '*[^a-z0-9-]*' AND length(tag) BETWEEN 1 AND 40),
	-- What people read.
	label TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (label = trim(label) AND length(label) BETWEEN 1 AND 40),
	-- A group is there as long as a tag is in it.
	group_name TEXT NOT NULL COLLATE NOCASE
		CHECK (group_name = trim(group_name) AND length(group_name) BETWEEN 1 AND 40)
) STRICT, WITHOUT ROWID;

-- Tags that were merged into another. Links to them find the listings of that one.
CREATE TABLE old_tags (
	tag TEXT PRIMARY KEY,
	merged_into TEXT NOT NULL REFERENCES tags (tag)
) STRICT, WITHOUT ROWID;

-- The tags of a prepared find, as a JSON list such as '["retro","pc"]'.
-- Empty where none could be worked out.
ALTER TABLE prepared_finds ADD COLUMN tags TEXT CHECK (
	tags IS NULL OR CASE WHEN json_valid(tags) THEN json_type(tags) = 'array' ELSE 0 END
);
