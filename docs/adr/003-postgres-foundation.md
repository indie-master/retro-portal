# ADR-003: PostgreSQL schema foundation — RP02-02

Status: implementation candidate; development only.

## Scope and boundary

PostgreSQL 17 is supported through November 2029 ([version policy](https://www.postgresql.org/support/versioning/)). The official multi-platform image index for 17-bookworm and Node 22 Alpine are pinned by digest in the staging Compose and backend Dockerfile; the registry returned amd64 and arm64 manifests. The Node PostgreSQL driver is pinned with the full npm lockfile. Update pins deliberately, retest, and audit before deployment. No databases, credentials, or migrations are added to the deployed Compose or existing server startup.

The schema is a new, empty, isolated database. The JSON catalog and statistics remain the only writable runtime source. The database tools run separately from the legacy HTTP backend; they are modules in the same Node package, not another server or parallel API. Do not attach staging volumes to production. Accounts, sessions, MFA, saves, upload jobs, edge and other feature-specific schemas are deliberately deferred to the increments implementing those features.

## ER model

```mermaid
erDiagram
  PLATFORMS ||--o{ GAMES : contains
  GAMES ||--o{ GAME_VARIANTS : groups
  ROM_ASSETS o|--o{ GAME_VARIANTS : references
  GAME_VARIANTS ||--o{ VARIANT_BIOS : requires
  BIOS_ASSETS ||--o{ VARIANT_BIOS : references
  GAME_VARIANTS ||--o{ ARTWORK : displays
  GAME_VARIANTS ||--o{ DAILY_LAUNCH_COUNTS : aggregates
```

- Internal UUIDs for games and variants are independent of legacy string ID and numeric EJS save key. Both legacy identifiers are unique and paired; ambiguous or missing legacy values must be diagnosed by RP02-03 before import, never merged by title. A partial unique index permits at most one primary variant per game; choosing one when required is an importer/service invariant.
- Asset path is relative to its known root; the database rejects traversal, control characters, backslashes and malformed SHA-256. Missing assets can be represented without pretending bytes are available. File checksums, symlink containment, ownership, publication and deletion remain services' responsibilities. SHA-256 is not a unique key: identical bytes can legitimately have distinct paths.
- Raw legacy metadata and flags survive on each variant; normalized game fields enable later indexed catalog queries. Publication is only discovery, not direct asset authorization. Daily launch counts are anonymous aggregates with no session or user history.
- Constraints protect referential integrity, numeric bounds, stable keys, primary variants and nonnegative counters. Deletion is restrictive for ROM/BIOS and historical counters; join/artwork rows cascade only for explicitly deleted variants. RP02-03/04 will define the service-level deletion and missing asset semantics.

## Transactions and locking

All migrations run in one transaction on a single pool client, with a transaction-scoped advisory lock and a version/name/SHA-256 ledger. Strict contiguous ordering, missing/unknown versions and checksum drift fail closed. The ledger and DDL commit together. The runner never automatically changes or downgrades an applied migration. SQL is reviewed repository code, not arbitrary operator input. No nontransactional DDL or explicit transaction control in migration files. See [PostgreSQL locking](https://www.postgresql.org/docs/17/explicit-locking.html) and [node-postgres transactions](https://node-postgres.com/features/transactions).

Catalog writers should use a single transaction/client, lock shared rows in stable ID order and use revision compare-and-swap for stale edits. The integration test exercises two competing writes. Future service code must define retry policy for serialization/deadlock and a durable filesystem operation journal; a PostgreSQL rollback cannot roll back a filesystem change. No multi-writer catalog implementation exists yet.

## Isolation and recovery

The standalone staging Compose has a new internal network, no published ports, non-root PostgreSQL and migration containers, random CI-only password, a dedicated volume, and no access to ROMs, production JSON or Docker socket. Its bootstrap/migration role is intentionally a database administrator in this disposable foundation; least-privilege runtime role separation and validated production TLS configuration are required before cutover. The client otherwise requires verified TLS. The internal cleartext connection is restricted to the dedicated staging service name and opt-in setting.

The smoke script creates a fresh unique test project, tests migrations and concurrent access, creates a custom-format pg_dump, hashes it, restores transactionally into a separate fresh database, compares all data and migration ledger, and reruns migrations. It removes only the generated project's disposable volumes. This is a database-level restore proof, not a complete production backup or cutover/rollback drill. See [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) and [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html).
