-- Short lowercase labels, such as 'turn-based', for filtering the list.
CREATE TABLE community_tags (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	tag TEXT NOT NULL CHECK (tag = lower(trim(tag)) AND length(tag) BETWEEN 1 AND 40),
	PRIMARY KEY (community_id, tag)
) STRICT, WITHOUT ROWID;

CREATE INDEX community_tags_tag ON community_tags (tag);
