-- Finds what has the same name as a waiting find, for the review queue. Without these, each page of
-- the queue reads every find once for each spelling of each name on it, and D1 allows only so many
-- rows a day. The queries compare names with COLLATE NOCASE, so the indexes have to as well.
CREATE INDEX candidates_name ON candidates (name COLLATE NOCASE);
CREATE INDEX communities_name ON communities (name COLLATE NOCASE);
