-- The other sources whose directories or searches turned up a find after it was known, whether it
-- waits, is listed, parked or rejected. A JSON object from the number of each source to the latest
-- day, such as {"3": 20815}. The source that found it first is in source_id, not here. How well a
-- find is backed is worked out from this and lead_mentions when needed, never stored.
ALTER TABLE candidates ADD COLUMN found_by TEXT CHECK (json_valid(found_by) AND json_type(found_by) = 'object');
