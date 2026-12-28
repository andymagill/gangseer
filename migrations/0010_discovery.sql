-- What discovery remembers: what each way of searching has produced, and which details are missing.

-- One combination of source, search phrase and language.
-- Phrases are private, so a migration must never fill them in.
CREATE TABLE lanes (
	id INTEGER PRIMARY KEY,
	source_id INTEGER NOT NULL REFERENCES sources (id),
	-- '' when the lane has none, such as a directory that is read from start to end.
	-- Not NULL, because a unique index treats every NULL as different.
	phrase TEXT NOT NULL DEFAULT '' CHECK (phrase = trim(phrase)),
	language TEXT NOT NULL DEFAULT '', -- BCP 47 tag, such as 'pt-BR'
	UNIQUE (source_id, phrase, language)
) STRICT;

-- One row per lane per week. A lane without a row here has never been tried,
-- so a search that finds nothing is saved too.
CREATE TABLE lane_weeks (
	lane_id INTEGER NOT NULL REFERENCES lanes (id),
	-- Whole weeks since 1970-01-01 (UTC), which is the day divided by 7 and rounded down.
	week INTEGER NOT NULL,
	-- Requests sent for the lane and for a look at its leads. This is the effort spent.
	requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
	-- New leads. One that was already known doesn't count.
	found INTEGER NOT NULL DEFAULT 0 CHECK (found >= 0),
	-- How many of those leads were approved, as a full listing or as a second-hand one.
	-- They count in the week of candidates.found_at, however late the decision was.
	approved INTEGER NOT NULL DEFAULT 0 CHECK (approved >= 0),
	second_hand INTEGER NOT NULL DEFAULT 0 CHECK (second_hand >= 0),
	PRIMARY KEY (lane_id, week),
	CHECK (approved + second_hand <= found)
) STRICT, WITHOUT ROWID;

-- The lane that found it first. Empty for submissions by the reviewer and for finds from before lanes.
ALTER TABLE candidates ADD COLUMN lane_id INTEGER REFERENCES lanes (id);

-- How complete each community's details are, in one row per detail that has been looked for.
-- Written only when details are checked or corrected, never at an activity reading. The time of
-- the latest reading is in communities.last_checked_at.
CREATE TABLE detail_status (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	-- A second-hand listing may lack some of these for good, such as activity. Whoever calculates
	-- a score has to leave those out, going by communities.evidence.
	detail TEXT NOT NULL CHECK (detail IN (
		'address', 'type', 'language', 'region', 'activity', 'summary', 'games', 'links', 'founded'
	)),
	-- When the detail was last known to be right. Empty while it is missing.
	confirmed_day INTEGER,
	tried_day INTEGER NOT NULL,
	-- Tries in a row that didn't find it. After several, it is left alone for a while.
	failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
	-- 1 when a person set the detail, or decided that there is none. Never overwrite it.
	corrected INTEGER NOT NULL DEFAULT 0 CHECK (corrected IN (0, 1)),
	PRIMARY KEY (community_id, detail),
	CHECK (confirmed_day <= tried_day),
	CHECK (failures > 0 OR confirmed_day IS tried_day),
	CHECK (corrected = 0 OR failures = 0)
) STRICT, WITHOUT ROWID;
