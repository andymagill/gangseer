-- Indexes for what would otherwise read a whole table, and some of it once for every find. D1 allows
-- only so many rows to be read a day.

-- The decisions about a find. It replaces an index of only those with a reason.
DROP INDEX decisions_reason;
CREATE INDEX decisions_candidate ON decisions (candidate_id);

-- The review queue, oldest first, without the links that nothing backs. It replaces an index that
-- had those too. Queries must contain decision = 'pending' as written here, and unbacked = 0.
DROP INDEX candidates_pending;
CREATE INDEX candidates_waiting ON candidates (unbacked, found_at) WHERE decision = 'pending';

-- The waiting finds of one source, such as the links of communities.
CREATE INDEX candidates_waiting_source ON candidates (source_id) WHERE decision = 'pending';

-- What a search found, by time, and the finds of a listing.
CREATE INDEX candidates_lane ON candidates (lane_id, found_at) WHERE lane_id IS NOT NULL;
CREATE INDEX candidates_community ON candidates (community_id) WHERE community_id IS NOT NULL;

-- What was decided about the finds of each source and each search.
CREATE INDEX candidates_decided ON candidates (source_id, lane_id, decision)
	WHERE decision <> 'pending';

-- What was found and looked at on one day, for the page about the crawler.
CREATE INDEX candidates_found ON candidates (found_at, source_id) WHERE unbacked = 0;
CREATE INDEX looks_looked ON looks (looked_at, reason) WHERE looked_at IS NOT NULL;

-- The sites that turned the crawler away.
CREATE INDEX looks_refused ON looks (candidate_id) WHERE reason = 'refused';

-- Finds the same group on a platform, where addresses can differ in case, without reading every
-- other group there.
CREATE INDEX candidates_url_key_nocase ON candidates (url_key COLLATE NOCASE);
CREATE INDEX communities_url_key_nocase ON communities (url_key COLLATE NOCASE);

-- The finds with one tag, for its page in the review area.
CREATE INDEX find_tags_tag ON find_tags (tag);
