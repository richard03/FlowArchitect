-- Who created a diagram (the first user to save it), so everyone can list and delete their own diagrams.
-- Diagrams created before this migration have no creator (NULL).
-- A deleted diagram keeps only its row (slug, creator, deleted_at; name and data are emptied), so a tab
-- still open somewhere cannot bring it back by saving under the same address.
-- One ALTER statement: it either applies whole or not at all.
ALTER TABLE diagrams
    ADD COLUMN created_by INT UNSIGNED NULL DEFAULT NULL AFTER data,
    ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL AFTER last_viewed_at,
    ADD KEY idx_created_by (created_by, deleted_at),
    ADD CONSTRAINT fk_diagrams_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL;
