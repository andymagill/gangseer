-- The readable part of a listing's address, such as "tin-lantern". It is made from the name once the
-- listing is on the site, and stays when the name changes, so that links keep working.
-- Empty until then. The Worker fills it in, also for the listings that were there before.
ALTER TABLE communities ADD COLUMN slug TEXT;

CREATE UNIQUE INDEX communities_slug ON communities (slug);
