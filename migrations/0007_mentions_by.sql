-- Finds the groups that one community mentioned, for its page.
CREATE INDEX mentions_mentioned_by ON mentions (mentioned_by);
