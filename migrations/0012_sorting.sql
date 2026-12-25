-- Why the sorting suggested the value in candidates.scope: a fixed code with counts or the name of
-- a game from `games`, as JSON. Never text from the page. Empty for a find that was never sorted,
-- whose 'unclear' is only the default. src/sorting/scope.ts lists the codes.
ALTER TABLE candidates ADD COLUMN scope_reason TEXT
	CHECK (json_valid(scope_reason) AND length(scope_reason) <= 500);

-- What the sorting suggested when the decision was made, to measure how often it is right. It stays
-- when the decision is undone or the find is sorted again. Empty for a find that was never sorted.
ALTER TABLE decisions ADD COLUMN suggested TEXT CHECK (suggested IN ('multi', 'single', 'unclear'));
