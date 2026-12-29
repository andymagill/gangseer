-- Whether the link stood in a part of the page for partners or friends when it was last looked at.
-- Empty until the page is looked at again after this was added.
ALTER TABLE lead_mentions ADD COLUMN from_friends INTEGER CHECK (from_friends IN (0, 1));
-- 1 for a link on the page of an approved community that nothing backs yet. It is only kept as a
-- mention, and becomes a find once src/discovery/unbacked.ts says that it is backed.
ALTER TABLE candidates ADD COLUMN unbacked INTEGER NOT NULL DEFAULT 0 CHECK (unbacked IN (0, 1));
