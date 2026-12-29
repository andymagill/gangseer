-- Why a find was rejected, as one of the fixed words in src/review/reject-reasons.ts, never free text.
-- Empty when the reviewer gave no reason, and for everything rejected before this was added.
ALTER TABLE decisions ADD COLUMN reason TEXT
	CHECK (reason IS NULL OR (decision = 'rejected' AND candidate_id IS NOT NULL));

-- Finds the earlier reason of a find that waits again, without reading every decision.
CREATE INDEX decisions_reason ON decisions (candidate_id) WHERE reason IS NOT NULL;
