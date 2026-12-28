-- What a site itself counts for the last few weeks, as of the latest check. Most sites don't.
ALTER TABLE communities ADD COLUMN lately_days INTEGER CHECK (lately_days > 0);
-- New posts in those days.
ALTER TABLE communities ADD COLUMN lately_posts INTEGER CHECK (lately_posts >= 0);
-- The people who took part in those days.
ALTER TABLE communities ADD COLUMN lately_people INTEGER CHECK (lately_people >= 0);
