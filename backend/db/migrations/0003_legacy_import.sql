CREATE TABLE retro.legacy_import (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  source_kind text NOT NULL CHECK (source_kind IN ('runtime','template','preset')),
  source_digest retro.sha256 NOT NULL,
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  catalog_metadata jsonb NOT NULL CHECK (jsonb_typeof(catalog_metadata) = 'object'),
  image_sources jsonb,
  target_digest retro.sha256 NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);
-- Legacy counters may refer to deleted games. Preserve anonymous aggregates
-- without fabricating a catalog entry or storing individual launch events.
CREATE TABLE retro.unmatched_launch_counts (
  legacy_id text NOT NULL CHECK (btrim(legacy_id) <> ''),
  day date NOT NULL,
  launches bigint NOT NULL CHECK (launches > 0),
  PRIMARY KEY (legacy_id,day)
);
