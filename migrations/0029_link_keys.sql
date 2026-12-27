-- The cleaned-up address of each link, as `addressKey` in src/address.ts writes it, so that the
-- places of a community are found however an address is written.
ALTER TABLE community_links ADD COLUMN url_key TEXT;

CREATE INDEX community_links_url_key ON community_links (url_key);

-- The code writes the key itself. These do it for links that are added or changed in the console,
-- and leave out only the finer points, such as parameters that follow visitors around.
CREATE TRIGGER community_links_key_update AFTER UPDATE OF url ON community_links
BEGIN
	UPDATE community_links SET url_key = (
		WITH parts AS (
			SELECT substr(new.url, instr(new.url, '://') + iif(instr(new.url, '://') = 0, 1, 3)) AS rest
		), split AS (
			SELECT replace(rtrim(substr(rest, 1, instr(rest || '#', '#') - 1), '/'), '/?', '?') AS address
			FROM parts
		), hosts AS (
			SELECT address, lower(substr(address, 1, instr(replace(address, '?', '/') || '/', '/') - 1)) AS host
			FROM split
		)
		SELECT iif(host LIKE 'www.%.%', substr(host, 5), host) || substr(address, length(host) + 1)
		FROM hosts
	) WHERE community_id = new.community_id AND url = new.url;
END;

CREATE TRIGGER community_links_key_insert AFTER INSERT ON community_links WHEN new.url_key IS NULL
BEGIN
	UPDATE community_links SET url = url WHERE community_id = new.community_id AND url = new.url;
END;

UPDATE community_links SET url = url;
