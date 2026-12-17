-- Number of saves of a diagram. An editor tab sends the revision it started from, so the server can tell
-- it that somebody else (another tab, an AI client over MCP) has changed the diagram in the meantime.
ALTER TABLE diagrams
    ADD COLUMN rev INT UNSIGNED NOT NULL DEFAULT 1 AFTER data;
