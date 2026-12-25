-- What the removal form adds to a request.

-- How a person can check the request. It may hold personal details, so it can't outlive the decision.
ALTER TABLE removals ADD COLUMN note TEXT
	CHECK (note IS NULL OR (length(note) <= 300 AND status = 'pending'));

-- 1 when the request itself hid the listing, which is then shown again if the request is rejected.
ALTER TABLE removals ADD COLUMN hid_listing INTEGER NOT NULL DEFAULT 0 CHECK (hid_listing IN (0, 1));
