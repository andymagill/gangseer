-- What the loop that looks for new groups needs to know about a lane.

-- The tag that its finds should mostly get, if any. The loop favors tags with few listings.
ALTER TABLE lanes ADD COLUMN tag TEXT REFERENCES tags (tag);
-- The successful lane that this one is a variation of. Empty for a lane that a person added.
ALTER TABLE lanes ADD COLUMN varied_from INTEGER REFERENCES lanes (id);
