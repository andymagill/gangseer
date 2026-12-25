-- What a first look at a find made of it, before a person reviews it. One row per find that was
-- looked at, or that a person has to judge without the filter. The find itself stays 'pending' in
-- `candidates` until someone decides, so a filtered one still counts as known.
CREATE TABLE looks (
	candidate_id INTEGER PRIMARY KEY REFERENCES candidates (id),
	-- Empty when the find went straight to a person.
	looked_at INTEGER,
	verdict TEXT CHECK (verdict IN ('keep', 'drop', 'unsure')),
	-- A fixed word from src/discovery/verdict.ts. Never text from the page.
	reason TEXT CHECK (length(reason) <= 40),
	-- Pages opened, robots.txt and redirects not counted.
	pages INTEGER NOT NULL DEFAULT 0 CHECK (pages BETWEEN 0 AND 3),
	-- The latest activity that the pages showed.
	latest_day INTEGER,
	-- The private thresholds it was judged by, as JSON, so that verdicts from before a change are not
	-- mixed with later ones.
	limits TEXT CHECK (json_valid(limits)),
	-- 1 when nothing was being filtered yet, so the verdict had no effect.
	is_trial INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1)),
	-- 1 when it would have been filtered, but was picked to go to a person as a check.
	is_check INTEGER NOT NULL DEFAULT 0 CHECK (is_check IN (0, 1)),
	-- When it left the queue, and when it came back. A date in restored_at also means that the filter
	-- never judges this find again.
	filtered_at INTEGER,
	restored_at INTEGER,
	CHECK ((looked_at IS NULL) = (verdict IS NULL)),
	CHECK ((verdict IS NULL) = (reason IS NULL)),
	CHECK (looked_at IS NOT NULL OR restored_at IS NOT NULL),
	CHECK (is_check = 0 OR verdict = 'drop'),
	CHECK (filtered_at IS NULL OR (verdict = 'drop' AND is_trial = 0 AND is_check = 0))
) STRICT;

-- What the filter keeps out of the queue. Queries must contain both conditions as written here.
CREATE INDEX looks_filtered ON looks (filtered_at)
	WHERE filtered_at IS NOT NULL AND restored_at IS NULL;
