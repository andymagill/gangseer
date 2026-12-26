-- The leaderboards. Both tables stay empty until the private settings for them exist.

-- Unusual changes that keep a community off some boards until a person decides. One that nobody has
-- decided about is deleted once it no longer matters. One with a decision stays as a record.
CREATE TABLE board_holds (
	id INTEGER PRIMARY KEY,
	community_id INTEGER NOT NULL REFERENCES communities (id),
	-- Many more posts than usual, or an earlier founding year than before.
	change TEXT NOT NULL CHECK (change IN ('posts', 'founded')),
	-- The first day of the week with the posts, or the day that the year was noticed.
	day INTEGER NOT NULL,
	-- Posts in a usual week and in the busiest one since, or the two years.
	was INTEGER NOT NULL,
	became INTEGER NOT NULL,
	-- Empty while it waits.
	decision TEXT CHECK (decision IN ('real', 'not-real')),
	decided_at INTEGER,
	CHECK ((decision IS NULL) = (decided_at IS NULL))
) STRICT;

CREATE INDEX board_holds_community ON board_holds (community_id);

-- What the boards rank by, worked out from the readings once a day. One row per community.
CREATE TABLE board_numbers (
	community_id INTEGER PRIMARY KEY REFERENCES communities (id),
	-- The day it was worked out. Old rows are not shown.
	day INTEGER NOT NULL,
	-- The score on each board, and the founding year for the last one. Empty means not on that board,
	-- and never zero. They change daily, so they are not indexed.
	liveliness REAL,
	hidden_gems REAL,
	growing REAL,
	longest_running INTEGER,
	-- The numbers that the boards show beside a rank.
	posts_per_day REAL,
	intensity REAL,
	steady_weeks INTEGER,
	posts_recent REAL,
	posts_before REAL,
	-- The founding year when it was worked out, to notice when that changes.
	founded_year INTEGER,
	-- The changes that these numbers include, decided or not.
	posts_hold INTEGER REFERENCES board_holds (id),
	founded_hold INTEGER REFERENCES board_holds (id)
) STRICT;
