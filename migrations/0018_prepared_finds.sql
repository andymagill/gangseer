-- What was worked out about a find before a person sees it: the details of its listing and what to
-- decide, so that nobody has to look anything up. A find without a row wasn't prepared yet.
-- Nothing here is on the site until a person approves the find.
CREATE TABLE prepared_finds (
	candidate_id INTEGER PRIMARY KEY REFERENCES candidates (id),
	advice TEXT NOT NULL CHECK (advice IN ('approved', 'parked', 'rejected', 'adult')),
	-- Why, in a sentence or two. Private, so no public page shows it.
	reason TEXT NOT NULL CHECK (trim(reason) <> '' AND length(reason) <= 300),
	-- Empty where it couldn't be worked out. Without a name, the find's own is used.
	name TEXT,
	summary TEXT,
	type TEXT,
	language TEXT,
	region TEXT,
	-- Set this again with every change. Approving all at once leaves out what is newer than the page.
	prepared_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
