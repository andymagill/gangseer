-- What one find asks for, besides the rules of its source.

-- A credit or legal line to show wherever its listing is. Public. Links are written as in
-- sources.credit_text.
ALTER TABLE candidates ADD COLUMN notice TEXT
	CHECK (trim(notice) <> '' AND length(notice) <= 500);

-- Special terms to follow, in words. Private, so no public page shows them.
ALTER TABLE candidates ADD COLUMN terms TEXT CHECK (trim(terms) <> '' AND length(terms) <= 1000);

-- Finds the notices of the listings on a page. Queries must contain notice IS NOT NULL.
CREATE INDEX candidates_notice ON candidates (community_id) WHERE notice IS NOT NULL;
