-- Gives listings their ending back, such as "Lantern Forums" for "Lantern". Names were shortened to
-- one word before, and now keep at least two. The find that a listing came from still has the name
-- from before. A name that the reviewer typed stays.
UPDATE communities SET name = find.name
FROM candidates AS find
WHERE find.url_key = communities.url_key AND find.decision = 'approved'
	AND instr(communities.name, ' ') = 0
	AND lower(find.name) IN (lower(communities.name) || ' forum', lower(communities.name) || ' forums')
	AND NOT EXISTS (
		SELECT 1 FROM detail_sources JOIN sources ON sources.id = source_id
		WHERE community_id = communities.id AND detail = 'name' AND sources.name = 'Reviewer'
	);
