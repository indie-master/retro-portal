ALTER TABLE retro.games ADD COLUMN revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0);
ALTER TABLE retro.game_variants ADD COLUMN revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0);
