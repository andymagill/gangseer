-- Which source each fact came from, and the rules that go with it.
--
-- The rules hold whatever writes or reads the data. While a source may not be displayed, its facts
-- are not in the tables that pages, filters and the search index read. So a query can't show one by
-- mistake, and a change of can_display takes effect at once, also when it is made in the console.

ALTER TABLE sources ADD COLUMN license_url TEXT
	CHECK (license_url GLOB 'http://?*' OR license_url GLOB 'https://?*');

-- Whether its facts can be part of something that people pay for. 0 also means that nobody checked.
ALTER TABLE sources ADD COLUMN can_resell INTEGER NOT NULL DEFAULT 0 CHECK (can_resell IN (0, 1));

-- Request limits and other terms to follow, in words. Private, so no page shows it.
ALTER TABLE sources ADD COLUMN terms TEXT;

-- One row per detail, written when the detail is set and never at a reading. No row means that
-- nobody recorded the source, as with everything from before this table. Such a detail is shown,
-- without a credit.
--
-- Some facts need no row here. Links and mentions have a source_id of their own. The crawler reads
-- the numbers from the community's own site.
CREATE TABLE detail_sources (
	community_id INTEGER NOT NULL REFERENCES communities (id),
	-- The names of detail_status, and a few more. A list of games or tags has one source as a whole.
	detail TEXT NOT NULL CHECK (detail IN (
		'address', 'name', 'type', 'language', 'region', 'summary', 'games', 'tags'
	)),
	source_id INTEGER NOT NULL REFERENCES sources (id),
	-- The triggers below set these two. 1 while the source may not be displayed.
	withheld INTEGER NOT NULL DEFAULT 0 CHECK (withheld IN (0, 1)),
	-- The withheld detail, to put back later. Games are a JSON list of numbers, tags one of labels.
	-- Empty for an address or name: a listing can't do without them, so it is left out as a whole.
	kept TEXT,
	PRIMARY KEY (community_id, detail)
) STRICT, WITHOUT ROWID;

-- Finds the listings to leave out. Queries must contain withheld = 1 as written here.
CREATE INDEX detail_sources_withheld ON detail_sources (detail) WHERE withheld = 1;

-- Empty when it was read on the pages of the community that mentions the group.
ALTER TABLE mentions ADD COLUMN source_id INTEGER REFERENCES sources (id);

CREATE TRIGGER detail_sources_insert AFTER INSERT ON detail_sources
BEGIN
	UPDATE detail_sources
		SET withheld = (SELECT 1 - can_display FROM sources WHERE id = new.source_id)
		WHERE community_id = new.community_id AND detail = new.detail
			AND withheld <> (SELECT 1 - can_display FROM sources WHERE id = new.source_id);
END;

CREATE TRIGGER detail_sources_update AFTER UPDATE OF source_id ON detail_sources
BEGIN
	UPDATE detail_sources
		SET withheld = (SELECT 1 - can_display FROM sources WHERE id = new.source_id)
		WHERE community_id = new.community_id AND detail = new.detail
			AND withheld <> (SELECT 1 - can_display FROM sources WHERE id = new.source_id);
END;

CREATE TRIGGER sources_can_display AFTER UPDATE OF can_display ON sources
WHEN old.can_display <> new.can_display
BEGIN
	UPDATE detail_sources SET withheld = 1 - new.can_display WHERE source_id = new.id;
END;

-- Moves a detail out of the public tables.
CREATE TRIGGER detail_sources_withhold AFTER UPDATE OF withheld ON detail_sources
WHEN old.withheld = 0 AND new.withheld = 1
BEGIN
	UPDATE detail_sources SET kept = CASE detail
			WHEN 'type' THEN (SELECT type FROM communities WHERE id = community_id)
			WHEN 'language' THEN (SELECT language FROM communities WHERE id = community_id)
			WHEN 'region' THEN (SELECT region FROM communities WHERE id = community_id)
			WHEN 'summary' THEN (SELECT summary FROM communities WHERE id = community_id)
			WHEN 'games' THEN (
				SELECT json_group_array(game_id) FROM community_games
				WHERE community_games.community_id = new.community_id
			)
			WHEN 'tags' THEN (
				SELECT json_group_array(tag) FROM community_tags
				WHERE community_tags.community_id = new.community_id
			)
		END
		WHERE community_id = new.community_id AND detail = new.detail;
	UPDATE communities SET type = NULL WHERE id = new.community_id AND new.detail = 'type';
	UPDATE communities SET language = NULL WHERE id = new.community_id AND new.detail = 'language';
	UPDATE communities SET region = NULL WHERE id = new.community_id AND new.detail = 'region';
	UPDATE communities SET summary = NULL WHERE id = new.community_id AND new.detail = 'summary';
	DELETE FROM community_games WHERE community_id = new.community_id AND new.detail = 'games';
	DELETE FROM community_tags WHERE community_id = new.community_id AND new.detail = 'tags';
END;

-- Puts it back.
CREATE TRIGGER detail_sources_release AFTER UPDATE OF withheld ON detail_sources
WHEN old.withheld = 1 AND new.withheld = 0
BEGIN
	UPDATE communities SET type = new.kept WHERE id = new.community_id AND new.detail = 'type';
	UPDATE communities SET language = new.kept WHERE id = new.community_id AND new.detail = 'language';
	UPDATE communities SET region = new.kept WHERE id = new.community_id AND new.detail = 'region';
	UPDATE communities SET summary = new.kept WHERE id = new.community_id AND new.detail = 'summary';
	INSERT INTO community_games (community_id, game_id)
		SELECT new.community_id, id FROM games
		WHERE new.detail = 'games' AND id IN (SELECT value FROM json_each(new.kept));
	INSERT INTO community_tags (community_id, tag)
		SELECT new.community_id, value FROM json_each(iif(new.detail = 'tags', new.kept, '[]'));
	UPDATE detail_sources SET kept = NULL
		WHERE community_id = new.community_id AND detail = new.detail;
END;

-- A new value for a withheld detail has a new source, or it may not be displayed either.
-- So its row in detail_sources has to change first.
CREATE TRIGGER communities_withheld BEFORE UPDATE OF type, language, region, summary ON communities
WHEN coalesce(new.type, new.language, new.region, new.summary) IS NOT NULL
BEGIN
	SELECT RAISE(ABORT, 'Record the new source of this detail before changing it')
	FROM detail_sources WHERE community_id = new.id AND withheld = 1 AND CASE detail
		WHEN 'type' THEN new.type
		WHEN 'language' THEN new.language
		WHEN 'region' THEN new.region
		WHEN 'summary' THEN new.summary
	END IS NOT NULL;
END;

CREATE TRIGGER community_games_withheld BEFORE INSERT ON community_games
BEGIN
	SELECT RAISE(ABORT, 'Record the new source of this detail before changing it')
	FROM detail_sources
	WHERE community_id = new.community_id AND detail = 'games' AND withheld = 1;
END;

CREATE TRIGGER community_tags_withheld BEFORE INSERT ON community_tags
BEGIN
	SELECT RAISE(ABORT, 'Record the new source of this detail before changing it')
	FROM detail_sources
	WHERE community_id = new.community_id AND detail = 'tags' AND withheld = 1;
END;
