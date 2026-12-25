-- Column names show the unit: *_at is Unix seconds, *_day is whole days since 1970-01-01 (UTC).
--
-- Foreign keys don't cascade, so delete the rows that refer to a community before the community.
-- D1 always enforces foreign keys, and with cascades, rebuilding a table would delete those rows.
-- To rebuild one: PRAGMA defer_foreign_keys = on, copy the rows to a spare table, drop and
-- recreate the original under the same name, then copy the rows back.

-- License and credit rules for each source of data.
CREATE TABLE sources (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE,
	license TEXT,
	credit_text TEXT,
	can_display INTEGER NOT NULL DEFAULT 0 CHECK (can_display IN (0, 1))
) STRICT;

CREATE TABLE communities (
	id INTEGER PRIMARY KEY,
	-- The address to open, and its cleaned-up form for finding duplicates.
	-- Both are empty for a second-hand group that is known only by name.
	url TEXT,
	url_key TEXT,
	name TEXT NOT NULL,
	summary TEXT CHECK (length(summary) <= 300),
	type TEXT CHECK (type IN ('retro', 'genre', 'regional', 'web-games', 'audience', 'clan', 'lan')),
	scope TEXT NOT NULL DEFAULT 'unclear' CHECK (scope IN ('multi', 'single', 'unclear')),
	evidence TEXT NOT NULL CHECK (evidence IN ('measured', 'second-hand')),
	-- Whether it is shown, not how active it is. Only 'listed' appears on the site.
	status TEXT NOT NULL DEFAULT 'hidden' CHECK (status IN ('listed', 'parked', 'hidden', 'removed')),
	language TEXT, -- BCP 47 tag, such as 'pt-BR'
	region TEXT, -- ISO 3166 code, such as 'BR'
	software TEXT,
	created_at INTEGER NOT NULL DEFAULT (unixepoch()),
	-- Current numbers. These change at each reading, so never index them.
	members INTEGER CHECK (members >= 0),
	posts_total INTEGER CHECK (posts_total >= 0),
	online INTEGER CHECK (online >= 0),
	last_post_day INTEGER,
	last_checked_at INTEGER,
	CHECK ((url IS NULL) = (url_key IS NULL)),
	CHECK (evidence = 'second-hand' OR url IS NOT NULL),
	CHECK (evidence = 'measured' OR coalesce(members, posts_total, online, last_post_day) IS NULL)
) STRICT;

CREATE UNIQUE INDEX communities_url_key ON communities (url_key);
CREATE INDEX communities_type ON communities (type);
CREATE INDEX communities_language ON communities (language);

-- Forum, wiki, chat and other addresses for a community.
CREATE TABLE community_links (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	url TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('site', 'forum', 'wiki', 'chat', 'other')),
	source_id INTEGER REFERENCES sources (id),
	PRIMARY KEY (community_id, url)
) STRICT, WITHOUT ROWID;

-- Which community mentioned a group. The only evidence for a second-hand listing.
CREATE TABLE mentions (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	mentioned_by INTEGER NOT NULL REFERENCES communities (id),
	how TEXT NOT NULL CHECK (how IN ('link', 'name')),
	last_seen_day INTEGER NOT NULL,
	PRIMARY KEY (community_id, mentioned_by),
	CHECK (community_id <> mentioned_by)
) STRICT, WITHOUT ROWID;

CREATE TABLE games (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	wikidata_id TEXT UNIQUE
) STRICT;

CREATE TABLE community_games (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	game_id INTEGER NOT NULL REFERENCES games (id),
	PRIMARY KEY (community_id, game_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX community_games_game ON community_games (game_id);

-- One small row per reading. The primary key is the whole table, so a reading writes one row.
CREATE TABLE history (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	day INTEGER NOT NULL,
	posts_total INTEGER CHECK (posts_total >= 0),
	members INTEGER CHECK (members >= 0),
	online INTEGER CHECK (online >= 0),
	-- Topics started since the previous reading, for sites that show no totals.
	new_topics INTEGER CHECK (new_topics >= 0),
	PRIMARY KEY (community_id, day)
) STRICT, WITHOUT ROWID;
