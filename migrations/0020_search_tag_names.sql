-- Search finds tags by the name that people read, next to the word in addresses. Only the text for
-- tags changes here. migrations/0011_search.sql explains the rest of these two views.
DROP VIEW community_search_text;
DROP VIEW community_search_words;

CREATE VIEW community_search_words (community_id, words) AS
	SELECT community_id, CASE
		-- Going through the letters takes time, and plain English text doesn't need it.
		WHEN value GLOB '*[^ -~]*' THEN (
			WITH RECURSIVE letters (place, code, done) AS (
				SELECT 1, unicode(value), ''
				UNION ALL
				SELECT place + 1, unicode(substr(value, place + 1, 1)), done || CASE
					WHEN code < 0x80 THEN char(code)
					-- Letters that people often type without their accent or sign, and that the index
					-- doesn't simplify by itself.
					WHEN instr('ŁłĐđØøıЁёЙйΆάΈέΉήΊίΌόΎύΏώآأإ', char(code)) > 0 THEN substr(
						'LlDdOoiЕеИиΑαΕεΗηΙιΟοΥυΩωااا',
						instr('ŁłĐđØøıЁёЙйΆάΈέΉήΊίΌόΎύΏώآأإ', char(code)), 1
					)
					WHEN char(code) IN ('ẞ', 'ß') THEN 'ss'
					WHEN char(code) IN ('Æ', 'æ') THEN 'ae'
					WHEN char(code) IN ('Œ', 'œ') THEN 'oe'
					-- Arabic vowel marks and stretched letters are optional.
					WHEN code BETWEEN 0x064B AND 0x0652 OR code IN (0x0640, 0x0670) THEN ''
					WHEN code BETWEEN 0x0E00 AND 0x0EFF -- Thai and Lao
						OR code BETWEEN 0x1000 AND 0x109F -- Burmese
						OR code BETWEEN 0x1780 AND 0x17FF -- Khmer
						OR code BETWEEN 0x3005 AND 0x3007 -- Chinese and Japanese signs
						OR code BETWEEN 0x3040 AND 0x318F -- Kana, Bopomofo and Korean letters
						OR code BETWEEN 0x31F0 AND 0x31FF -- More kana
						OR code BETWEEN 0x3400 AND 0x4DBF -- Chinese characters
						OR code BETWEEN 0x4E00 AND 0x9FFF
						OR code BETWEEN 0xAC00 AND 0xD7A3 -- Korean
						OR code BETWEEN 0xF900 AND 0xFAFF -- Chinese characters
						OR code BETWEEN 0xFF66 AND 0xFF9F -- Narrow kana
						OR code BETWEEN 0x20000 AND 0x3FFFF -- Rare Chinese characters
						THEN ' ' || char(code) || ' '
					ELSE char(code)
				END
				FROM letters WHERE code IS NOT NULL
			)
			SELECT done FROM letters WHERE code IS NULL
		)
		ELSE value
	END
	FROM (
		SELECT id AS community_id, json_array(
			name,
			summary,
			(
				SELECT group_concat(games.name, ' ') FROM community_games
				JOIN games ON games.id = game_id WHERE community_id = communities.id
			),
			(
				SELECT group_concat(concat_ws(' ', tag, label), ' ')
				FROM community_tags LEFT JOIN tags USING (tag) WHERE community_id = communities.id
			)
		) AS value
		FROM communities
	);

-- One row of the index for each community. The name ends with a character for private use (U+E000),
-- which shows whether a name is exactly what was typed.
CREATE VIEW community_search_text (community_id, name, summary, games, tags) AS
	SELECT community_id, (words ->> 0) || ' ' || char(0xE000), words ->> 1, words ->> 2, words ->> 3
	FROM community_search_words;

CREATE TRIGGER tags_search_insert AFTER INSERT ON tags
BEGIN
	REPLACE INTO community_search (rowid, name, summary, games, tags)
		SELECT * FROM community_search_text
		WHERE community_id IN (SELECT community_id FROM community_tags WHERE tag = new.tag);
END;

CREATE TRIGGER tags_search_update AFTER UPDATE OF label ON tags
WHEN old.label <> new.label
BEGIN
	REPLACE INTO community_search (rowid, name, summary, games, tags)
		SELECT * FROM community_search_text
		WHERE community_id IN (SELECT community_id FROM community_tags WHERE tag = new.tag);
END;

-- Listings that had tags before this.
REPLACE INTO community_search (rowid, name, summary, games, tags)
	SELECT * FROM community_search_text
	WHERE community_id IN (SELECT community_id FROM community_tags);
