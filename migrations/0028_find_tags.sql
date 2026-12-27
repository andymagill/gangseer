-- Tags that a find got by itself, from its name or from the pages that its first look opened. They
-- are ticked when a person reviews it, and count for nothing until then.
CREATE TABLE find_tags (
	candidate_id INTEGER NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
	tag TEXT NOT NULL,
	-- What it goes by, such as '{"name":true,"description":true,"sections":3}'. Never text from a page.
	basis TEXT NOT NULL CHECK (json_valid(basis)),
	-- Approving all at once leaves out what is newer than the page.
	added_at INTEGER NOT NULL DEFAULT (unixepoch()),
	PRIMARY KEY (candidate_id, tag)
) STRICT, WITHOUT ROWID;

-- 1 once its front page or forum was read for tags, so that a find without any can say why.
ALTER TABLE candidates ADD COLUMN read_for_tags INTEGER NOT NULL DEFAULT 0
	CHECK (read_for_tags IN (0, 1));
