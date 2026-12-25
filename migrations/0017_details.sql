-- What filling in missing details needs besides detail_status (0010) and detail_sources (0013).

-- The year that a community says it began. Like links, it has the row in `sources` beside it, so
-- pages have to check can_display. An empty source means that nobody recorded one.
ALTER TABLE communities ADD COLUMN founded_year INTEGER CHECK (founded_year BETWEEN 1900 AND 2100);
ALTER TABLE communities ADD COLUMN founded_source_id INTEGER REFERENCES sources (id);

-- Summaries whose source is 'Gangseer' are made of the other details. When one of those is changed
-- or taken away, such a summary may state something that is wrong or may no longer be displayed.
-- It goes at once, whoever made the change, and is written again later.
CREATE TRIGGER communities_own_summary
AFTER UPDATE OF type, language, region, software, founded_year ON communities
WHEN new.summary IS NOT NULL AND (
	old.type <> coalesce(new.type, '')
	OR old.language <> coalesce(new.language, '')
	OR old.region <> coalesce(new.region, '')
	OR old.software <> coalesce(new.software, '')
	OR old.founded_year <> coalesce(new.founded_year, 0)
)
BEGIN
	UPDATE communities SET summary = NULL WHERE id = new.id AND EXISTS (
		SELECT 1 FROM detail_sources JOIN sources ON sources.id = source_id
		WHERE community_id = new.id AND detail = 'summary' AND sources.name = 'Gangseer'
	);
END;

CREATE TRIGGER community_games_own_summary AFTER DELETE ON community_games
BEGIN
	UPDATE communities SET summary = NULL
	WHERE id = old.community_id AND summary IS NOT NULL AND EXISTS (
		SELECT 1 FROM detail_sources JOIN sources ON sources.id = source_id
		WHERE community_id = old.community_id AND detail = 'summary' AND sources.name = 'Gangseer'
	);
END;
