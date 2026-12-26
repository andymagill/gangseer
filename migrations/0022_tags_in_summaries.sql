-- Summaries whose source is 'Gangseer' are now made of tags too. When the tags of a listing change,
-- such a summary goes at once and is written again later, as for the other details in
-- migrations/0017_details.sql.
CREATE TRIGGER community_tags_own_summary_insert AFTER INSERT ON community_tags
BEGIN
	UPDATE communities SET summary = NULL
	WHERE id = new.community_id AND summary IS NOT NULL AND EXISTS (
		SELECT 1 FROM detail_sources JOIN sources ON sources.id = source_id
		WHERE community_id = new.community_id AND detail = 'summary' AND sources.name = 'Gangseer'
	);
END;

CREATE TRIGGER community_tags_own_summary_delete AFTER DELETE ON community_tags
BEGIN
	UPDATE communities SET summary = NULL
	WHERE id = old.community_id AND summary IS NOT NULL AND EXISTS (
		SELECT 1 FROM detail_sources JOIN sources ON sources.id = source_id
		WHERE community_id = old.community_id AND detail = 'summary' AND sources.name = 'Gangseer'
	);
END;
