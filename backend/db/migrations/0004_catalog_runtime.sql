-- Runtime state is separate from the immutable legacy import ledger.
CREATE TABLE retro.catalog_order (
  variant_id uuid PRIMARY KEY REFERENCES retro.game_variants(id) ON DELETE CASCADE,
  position bigint NOT NULL UNIQUE CHECK (position >= 0)
);
CREATE TABLE retro.catalog_runtime (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  activated_at timestamptz NOT NULL DEFAULT now()
);
-- A commit records the intended file changes before any public path is changed.
-- A pending row is a readiness failure until idempotent completion.
CREATE TABLE retro.file_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operations jsonb NOT NULL CHECK (jsonb_typeof(operations) = 'array' AND jsonb_array_length(operations) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
