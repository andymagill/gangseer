-- Some sources say how many people were lately active in a group. That is as good as a visit to its
-- page, and often the only thing to go by, because many of those pages turn crawlers away.
ALTER TABLE candidates ADD COLUMN active_people INTEGER CHECK (active_people >= 0);
-- How many days that number covers, such as 7 for a week. Never empty beside a number.
ALTER TABLE candidates ADD COLUMN active_days INTEGER
	CHECK (active_days >= 1 AND (active_people IS NULL) = (active_days IS NULL));
