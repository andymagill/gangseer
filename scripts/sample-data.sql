-- 10,000 made-up communities, for local development and tests. Never put real ones here.
-- The first few are written by hand to cover several scripts and missing numbers.

DELETE FROM start_tags;
DELETE FROM group_icons;
DELETE FROM community_tags;
DELETE FROM old_tags;
DELETE FROM tags;
DELETE FROM community_games;
DELETE FROM games;
DELETE FROM board_numbers;
DELETE FROM board_holds;
DELETE FROM history;
DELETE FROM mentions;
DELETE FROM lead_mentions;
DELETE FROM link_looks;
DELETE FROM community_links;
DELETE FROM looks;
DELETE FROM decisions;
DELETE FROM prepared_finds;
DELETE FROM find_tags;
DELETE FROM candidates;
DELETE FROM detail_status;
DELETE FROM detail_sources;
DELETE FROM communities;

INSERT INTO communities
	(id, url, url_key, name, summary, type, scope, evidence, status, language, region, members, posts_total, last_post_day)
SELECT column1, 'https://sample-' || column1 || '.example', 'sample-' || column1 || '.example',
	column2, column3, column4, 'multi', 'measured', 'listed', column5, column6, column7, column8,
	unixepoch() / 86400 - column9
FROM (VALUES
	(10001, 'Cartucho Perdido', 'Lost cartridges, repairs and regional releases from South America.', 'retro', 'es', 'AR', 2140, 88000, 0),
	(10002, 'The Slow Quest Table', 'Long adventures played one careful turn at a time.', 'genre', 'en', NULL, 512, 40100, 0),
	(10003, '星屑ゲーム茶房', 'ブラウザゲームと小さな作品を語る喫茶店。', 'web-games', 'ja', 'JP', 860, 23050, 0),
	(10004, 'Клуб «Дискета»', 'Old computers, floppy disks and the games that came on them.', 'retro', 'uk', 'UA', NULL, 51200, 0),
	(10005, '골목 오락실', '동네 오락실의 추억과 기록을 나누는 곳.', 'regional', 'ko', 'KR', 3312, 97000, 0),
	(10006, 'مجلس اللاعبين', 'ملتقى للاعبين من كل مكان، لكل أنواع الألعاب.', 'regional', 'ar', 'EG', 1204, 30500, 0),
	(10007, 'Quiet Thumbs', 'For players who like short sessions and calm games.', 'audience', 'en', 'NZ', 77, 1900, 0),
	(10008, 'Fliperama do Bairro', 'Arcade cabinets, high scores and weekend meets.', 'lan', 'pt-BR', 'BR', NULL, NULL, 0),
	(10009, 'Tin Lantern Company', 'One crew, many games, no shouting.', 'clan', 'en', 'CA', 41, 6200, 0),
	(10010, 'Kabelsalat LAN', 'Cables, crisps and four days without sleep.', 'lan', 'de', 'DE', 640, 15800, 0)
);

UPDATE communities SET founded_year = 1988 + id % 100 * 2 WHERE id > 10000 AND id % 3 > 0;
-- What some sites count themselves: posts and people, or only one of them.
UPDATE communities SET last_checked_at = unixepoch(), lately_days = 30, lately_posts = 412, lately_people = 38
	WHERE id = 10007;
UPDATE communities SET last_checked_at = unixepoch(), lately_days = 30, lately_people = 67 WHERE id = 10008;

-- 40 first words, 25 second words and 10 endings make 10,000 names.
WITH RECURSIVE
	numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 9990),
	words (first, second, ending, languages, regions) AS (SELECT
		'["Pixel","Dice","Moonlit","Copper","Velvet","Static","Paper","Hollow","Amber","Tidal","Rusty","Silent","Neon","Mossy","Crooked","Lucky","Frozen","Wandering","Gilded","Dusty","Cobalt","Restless","Tiny","Thunder","Marble","Foggy","Electric","Salted","Distant","Woolen","Broken","Clockwork","Scarlet","Sleepy","Bitter","Rolling","Hidden","Northern","Second","Plastic"]',
		'["Harbor","Lantern","Turnip","Cartridge","Badger","Teapot","Joystick","Meadow","Dungeon","Comet","Anvil","Parade","Ladder","Biscuit","Raven","Orchard","Signal","Compass","Kettle","Circuit","Mole","Bridge","Marble Run","Sandwich","Lighthouse"]',
		'["Club","Forum","Guild","Society","Den","Corner","League","Union","Lounge","Workshop"]',
		'["en","en","en-GB","de","fr","es","pt-BR","pl","it","ja","tr","nl"]',
		'["US","GB","DE","FR","MX","BR","PL","IT","JP","TR","NL","CA"]')
INSERT INTO communities
	(id, url, url_key, name, summary, type, scope, evidence, status, language, region, members, posts_total, last_post_day)
SELECT n, 'https://sample-' || n || '.example', 'sample-' || n || '.example',
	(first ->> (n % 40)) || ' ' || (second ->> (n / 40 % 25)) || ' ' || (ending ->> (n / 1000)),
	'A made-up community, number ' || n || ' in the sample data.',
	CASE WHEN n % 50 > 0 THEN
		'["retro","genre","regional","web-games","audience","clan","lan"]' ->> (n % 7)
	END,
	'multi', 'measured', 'listed',
	CASE WHEN n % 19 > 0 THEN languages ->> (n * 7 % 12) END,
	CASE WHEN n % 5 > 0 THEN regions ->> (n * 7 % 12) END,
	CASE WHEN n % 13 > 0 THEN 1 + n * 7919 % 97 * (n * 31 % 89) * (1 + n % 4) END,
	CASE WHEN n % 9 > 0 THEN 1000 + n * 7919 % 90000 END,
	CASE WHEN n % 23 > 0 THEN unixepoch() / 86400 - 1 - n * 7919 % 907 END
FROM numbers, words;

-- Two readings, thirty days apart. A few communities have only the latest one.
INSERT INTO history (community_id, day, posts_total, members)
SELECT id, unixepoch() / 86400, posts_total, members FROM communities;
INSERT INTO history (community_id, day, posts_total, members)
SELECT id, unixepoch() / 86400 - 30,
	posts_total - CASE
		WHEN id > 10000 THEN 20 + id * 7919 % 1800
		WHEN last_post_day > unixepoch() / 86400 - 30 THEN id * 7919 % 997
		ELSE 0
	END,
	members
FROM communities WHERE id % 11 > 0;

-- Weekly readings for some of the first few, so that their pages have a chart and a status.
-- These grow.
INSERT INTO history (community_id, day, posts_total, members)
SELECT communities.id, unixepoch() / 86400 - value,
	posts_total - (20 + communities.id * 7919 % 1800) * value * (150 - value) / 3600, members
FROM communities JOIN json_each('[7,14,21,28,35,42,49,56,63,70]')
WHERE communities.id IN (10001, 10003, 10005, 10006);

-- These keep an even pace, and the last one has a new post only now and then.
INSERT INTO history (community_id, day, posts_total, members)
SELECT communities.id, unixepoch() / 86400 - value,
	posts_total - (20 + communities.id * 7919 % 1800) * value / 30, members
FROM communities JOIN json_each('[7,14,21,28,35,42,49,56,63,70]')
WHERE communities.id IN (10002, 10004);
INSERT INTO history (community_id, day, posts_total, members)
SELECT id, unixepoch() / 86400 - 70, posts_total - 3, members
FROM communities WHERE id = 10010;
INSERT INTO history (community_id, day, posts_total, members)
SELECT id, unixepoch() / 86400 - 29, posts_total, members FROM communities WHERE id = 10010;

-- So do these, for the leaderboards. Some grow, and the last few had a sudden jump last week.
INSERT INTO history (community_id, day, posts_total, members)
SELECT communities.id, unixepoch() / 86400 - value,
	CAST(posts_total - (20 + communities.id * 7919 % 1800) * value
		* iif(communities.id % 3 = 0, (150 - value) / 3600.0, 1 / 30.0)
		- iif(communities.id > 240 AND value > 7, 4000, 0) AS INTEGER),
	members
FROM communities JOIN json_each('[7,14,21,28,35,42,49,56,63,70]')
WHERE communities.id BETWEEN 1 AND 243 AND posts_total > 5500;
DELETE FROM history WHERE day = unixepoch() / 86400 - 30
	AND community_id IN (SELECT id FROM communities WHERE id BETWEEN 1 AND 243 AND posts_total > 5500);
UPDATE communities SET last_post_day = unixepoch() / 86400 - id % 3
WHERE id BETWEEN 1 AND 243 AND posts_total > 5500;

-- The crawler would work out the leaderboards from that. It is off here, so this comes close enough.
INSERT INTO board_holds (id, community_id, change, day, was, became)
SELECT id, id, 'posts', unixepoch() / 86400 - 13, (20 + id * 7919 % 1800) * 7 / 30,
	4000 + (20 + id * 7919 % 1800) * 7 / 30
FROM communities WHERE id BETWEEN 241 AND 243 AND posts_total > 5500;
INSERT INTO board_numbers (community_id, day, liveliness, hidden_gems, growing, longest_running,
	posts_per_day, intensity, steady_weeks, posts_recent, posts_before, founded_year, posts_hold)
SELECT id, unixepoch() / 86400, rate / 30.0 + 1,
	iif(members < 1111, rate * 100.0 / members, NULL),
	iif(id % 3 = 0, 1.5 + rate / 9999.0, NULL), founded_year,
	rate / 30.0, rate * 100.0 / members, 8,
	CAST(rate * iif(id % 3 = 0, 0.95, 0.93) AS INTEGER),
	CAST(rate * iif(id % 3 = 0, 0.51, 0.93) AS INTEGER), founded_year,
	(SELECT board_holds.id FROM board_holds WHERE community_id = communities.id)
FROM (SELECT *, 20 + id * 7919 % 1800 AS rate FROM communities) AS communities
WHERE id BETWEEN 1 AND 243 AND posts_total > 5500;

UPDATE communities SET last_checked_at =
	max(unixepoch() - 7200 - id % 40 * 3600, coalesce(last_post_day, 0) * 86400);

-- Some of the first few link to each other.
INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
SELECT 10001 + value % 5, 10006 + value % 4, iif(value % 3 = 0, 'name', 'link'),
	unixepoch() / 86400 - value FROM json_each('[0,1,2,3,4,5,6,7,8]');

-- Second-hand groups, known only from mentions. The first few are written by hand.
INSERT INTO communities
	(id, url, url_key, name, summary, type, scope, evidence, status, language, region)
SELECT column1, 'https://' || column2, column2, column3, column4, column5, 'multi', 'second-hand',
	'listed', column6, column7
FROM (VALUES
	(20001, 'chat.midnight-browser.example', 'Midnight Browser Club', 'Weekly browser-game races.', 'web-games', 'en', NULL),
	(20002, NULL, 'Oficina do Fliperama', 'Arcade repairs, one cabinet at a time.', 'retro', 'pt-BR', 'BR'),
	(20003, 'paper-and-dice.example', '紙とサイコロ', '紙とペンで遊ぶ人たちの集まり。', 'genre', 'ja', 'JP'),
	(20004, NULL, 'The Extraordinarily Long-Winded Lantern Society', NULL, NULL, NULL, NULL)
);
WITH RECURSIVE numbers (n) AS (SELECT 5 UNION ALL SELECT n + 1 FROM numbers WHERE n < 60)
INSERT INTO communities (id, name, summary, type, scope, evidence, status, language, region)
SELECT 20000 + n, 'Rumored Crew ' || n, 'Someone said they play on weekends.', type, 'multi',
	'second-hand', 'listed', language, region
FROM numbers JOIN communities ON id = n;

-- The last one was mentioned too long ago to be shown.
INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
SELECT id, 10001 + id % 7, iif(url IS NULL, 'name', 'link'),
	unixepoch() / 86400 - iif(id = 20060, 5000, (id - 20000) * 3)
FROM communities WHERE evidence = 'second-hand';
INSERT INTO mentions (community_id, mentioned_by, how, last_seen_day)
SELECT id, 10009, 'name', unixepoch() / 86400 - 200 FROM communities
WHERE evidence = 'second-hand' AND id % 3 = 0 AND id < 20060;

-- Made up, like everything here. The live value is private.
INSERT INTO settings VALUES
	('second_hand_shown_for_days', 1000),
	('status_checked_within_days', 77),
	('status_dormant_after_days', 111),
	('status_archived_after_days', 555),
	('status_growing_percent', 33),
	('status_growing_posts', 22),
	('status_steady_weeks', 5),
	('board_places', 11),
	('board_min_ranked', 4),
	('board_min_posts', 22),
	('board_liveliness_posts_weight', 1),
	('board_liveliness_intensity_weight', 1),
	('board_liveliness_steadiness_weight', 1),
	('board_gems_intensity_weight', 1),
	('board_gems_steadiness_weight', 1),
	('board_gems_most_members', 1111),
	('board_gems_most_reach', 2),
	('board_growing_start_posts', 33),
	('board_jump_percent', 444),
	('board_jump_posts', 555)
ON CONFLICT DO UPDATE SET value = excluded.value;

INSERT INTO community_links (community_id, url, kind) VALUES
	(10001, 'https://sample-10001.example', 'forum'),
	(10001, 'https://wiki.sample-10001.example', 'wiki'),
	(10003, 'https://chat.sample-10003.example', 'chat'),
	(10008, 'https://meets.sample-10008.example', 'other');

INSERT INTO games (id, name) VALUES
	(1, 'Lantern Keep'), (2, 'Star Ferry'), (3, 'Goblin Bakery'), (4, 'Hex Harbor'),
	(5, 'Rocket Snails'), (6, 'The Ninth Elevator'), (7, 'Mudlark'), (8, 'Paper Kingdoms');
INSERT INTO community_games (community_id, game_id)
SELECT communities.id, games.id FROM communities JOIN games ON (communities.id + games.id) % 5 = 0;

INSERT INTO tags (tag, label, group_name) VALUES
	('role-playing', 'Role-playing (RPG)', 'Genre'), ('strategy', 'Strategy', 'Genre'),
	('pc', 'PC', 'Played on'), ('co-op', 'Co-op', 'Into'), ('in-person', 'In-person events', 'Into'),
	('indie', 'Indie games', 'Into'), ('modding', 'Modding', 'Into'), ('retro', 'Retro', 'Into');
INSERT INTO community_tags (community_id, tag)
SELECT communities.id, value FROM communities
JOIN json_each('["co-op","in-person","modding","indie","pc","retro","role-playing","strategy"]')
	ON (communities.id + key) % 5 = 0;

-- Two made-up sources with rules. What came from the second one must not be on any page.
INSERT INTO sources (name, license, license_url, credit_text, can_display) VALUES
	('Lamplight Directory', 'Lamplight License 1.0', 'https://lamplight.example/license',
		'Some listings are based on the Lamplight Directory.', 1),
	('Closed Ledger', NULL, NULL, 'This must not be on any page', 0)
ON CONFLICT DO UPDATE SET can_display = excluded.can_display;
INSERT INTO detail_sources (community_id, detail, source_id)
SELECT column1, column2, (SELECT id FROM sources WHERE name = column3) FROM (VALUES
	(10001, 'address', 'Lamplight Directory'), (10001, 'name', 'Lamplight Directory'),
	(20001, 'name', 'Lamplight Directory'), (20001, 'summary', 'Lamplight Directory'),
	(10002, 'summary', 'Closed Ledger'), (10002, 'tags', 'Closed Ledger')
);
