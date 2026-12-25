-- Tunable numbers, such as traffic limits. They are private, so a migration must never fill them in.
-- docs/setup.md lists the names.
CREATE TABLE settings (
	name TEXT PRIMARY KEY,
	value REAL NOT NULL
) STRICT, WITHOUT ROWID;
