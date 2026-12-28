-- The icon of each group of tags, as one of the kinds in src/kinds.ts. A group without one has the
-- icon for everything. Groups are only names in tags.group_name, so a row can outlive its group,
-- and then comes back with it.
CREATE TABLE group_icons (
	group_name TEXT PRIMARY KEY COLLATE NOCASE,
	icon TEXT NOT NULL
		CHECK (icon IN ('retro', 'genre', 'regional', 'web-games', 'audience', 'clan', 'lan'))
) STRICT, WITHOUT ROWID;

-- The tags with the most listings, which the home page shows. They are worked out once a day, so
-- that the home page, which is open to crawlers, never counts listings. One row at most.
CREATE TABLE start_tags (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	-- The day they were worked out.
	day INTEGER NOT NULL,
	-- The words of the tags as a JSON list, the biggest first.
	tags TEXT NOT NULL CHECK (
		CASE WHEN json_valid(tags) THEN json_type(tags) = 'array' ELSE 0 END
	)
) STRICT;
