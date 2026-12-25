-- What links on the pages of approved communities say about groups that aren't listed yet.

-- Every approved community that links to a waiting find, not only the one it was first found on.
-- When a find is approved or parked, these are copied into `mentions`.
CREATE TABLE lead_mentions (
	candidate_id INTEGER NOT NULL REFERENCES candidates (id),
	mentioned_by INTEGER NOT NULL REFERENCES communities (id),
	last_seen_day INTEGER NOT NULL,
	PRIMARY KEY (candidate_id, mentioned_by)
) STRICT, WITHOUT ROWID;

-- Why the crawler can't open a find: it is on a platform that we only link to, or the site refused.
-- Such a find may be listed as second-hand. Empty when it was opened, or when nobody knows yet.
ALTER TABLE candidates ADD COLUMN unopened TEXT
	CHECK (unopened IN ('platform', 'robots', 'login', 'bot-check', 'refused'));

-- When the links on a community's front page were last looked at, whether or not that went well.
CREATE TABLE link_looks (
	community_id INTEGER PRIMARY KEY REFERENCES communities (id),
	looked_day INTEGER NOT NULL
) STRICT;

-- Tells whether an address already belongs to a community, such as its chat.
CREATE INDEX community_links_url ON community_links (url);
