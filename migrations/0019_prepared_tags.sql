-- The tags of a prepared find, as a JSON list such as '["retro","pc"]'. src/tags.ts has all of them.
-- Empty where none could be worked out.
ALTER TABLE prepared_finds ADD COLUMN tags TEXT CHECK (
	tags IS NULL OR CASE WHEN json_valid(tags) THEN json_type(tags) = 'array' ELSE 0 END
);
