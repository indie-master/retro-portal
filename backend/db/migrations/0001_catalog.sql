CREATE SCHEMA retro;
CREATE DOMAIN retro.asset_path AS text CHECK (
  VALUE <> '' AND VALUE !~ '(^/|/$|//|(^|/)\.[.]?(/|$)|[[:cntrl:]])'
  AND position(chr(92) IN VALUE) = 0
);
CREATE DOMAIN retro.sha256 AS text CHECK (VALUE ~ '^[0-9a-f]{64}$');

CREATE TABLE retro.platforms (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]*$'),
  name text NOT NULL CHECK (btrim(name) <> '')
);
CREATE TABLE retro.games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id text NOT NULL REFERENCES retro.platforms(id),
  title text NOT NULL CHECK (btrim(title) <> ''),
  sort_order integer NOT NULL DEFAULT 9999,
  featured boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX games_platform_order ON retro.games(platform_id, sort_order, id);
CREATE TABLE retro.rom_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path retro.asset_path NOT NULL UNIQUE,
  byte_size bigint CHECK (byte_size >= 0),
  sha256 retro.sha256,
  CHECK (sha256 IS NULL OR byte_size IS NOT NULL)
);
CREATE INDEX rom_assets_hash ON retro.rom_assets(sha256) WHERE sha256 IS NOT NULL;
CREATE TABLE retro.bios_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path retro.asset_path NOT NULL UNIQUE,
  byte_size bigint CHECK (byte_size >= 0),
  sha256 retro.sha256,
  CHECK (sha256 IS NULL OR byte_size IS NOT NULL)
);
CREATE TABLE retro.game_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES retro.games(id) ON DELETE RESTRICT,
  rom_asset_id uuid REFERENCES retro.rom_assets(id) ON DELETE RESTRICT,
  legacy_id text UNIQUE CHECK (btrim(legacy_id) <> ''),
  legacy_save_key bigint UNIQUE CHECK (legacy_save_key BETWEEN 0 AND 9007199254740991),
  engine text NOT NULL CHECK (btrim(engine) <> ''),
  core text,
  region text,
  version text,
  enabled boolean NOT NULL DEFAULT true,
  public boolean NOT NULL DEFAULT true,
  demo boolean NOT NULL DEFAULT false,
  experimental boolean NOT NULL DEFAULT false,
  is_primary boolean NOT NULL DEFAULT false,
  legacy_record jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(legacy_record) = 'object'),
  CHECK ((legacy_id IS NULL) = (legacy_save_key IS NULL))
);
CREATE UNIQUE INDEX variant_primary ON retro.game_variants(game_id) WHERE is_primary;
CREATE INDEX variants_game ON retro.game_variants(game_id, id);
CREATE INDEX variants_rom ON retro.game_variants(rom_asset_id);
CREATE INDEX variants_discovery ON retro.game_variants(game_id, id) WHERE public AND enabled AND NOT experimental;
CREATE TABLE retro.variant_bios (
  variant_id uuid NOT NULL REFERENCES retro.game_variants(id) ON DELETE CASCADE,
  bios_asset_id uuid NOT NULL REFERENCES retro.bios_assets(id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (variant_id, bios_asset_id),
  UNIQUE (variant_id, position)
);
CREATE INDEX variant_bios_asset ON retro.variant_bios(bios_asset_id);
CREATE TABLE retro.artwork (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL REFERENCES retro.game_variants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('cover', 'snap', 'title', 'screenshot')),
  path retro.asset_path NOT NULL,
  managed boolean NOT NULL DEFAULT false,
  provenance jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(provenance) = 'object'),
  UNIQUE (variant_id, kind, path)
);
CREATE TABLE retro.daily_launch_counts (
  variant_id uuid NOT NULL REFERENCES retro.game_variants(id) ON DELETE RESTRICT,
  day date NOT NULL,
  launches bigint NOT NULL CHECK (launches >= 0),
  PRIMARY KEY (variant_id, day)
);
CREATE INDEX daily_launch_counts_day ON retro.daily_launch_counts(day, variant_id);
