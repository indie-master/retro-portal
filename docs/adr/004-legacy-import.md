# ADR-004: one-shot verified legacy catalog import (RP02-03)

Status: development candidate. No production cutover.

## Contract

The source is a quiescent, immutable, read-only snapshot of the legacy checkout,
with its original catalog, games/roms, games/bios, public/covers and
public/screenshots paths. This stage never writes to or deletes legacy data,
imports admin credentials, alters legacy startup, or changes deployed Compose.
The importer is deliberately not an ongoing synchronization tool. A new
snapshot requires an independently provisioned empty staging database; do not
reset a database containing user data.

Explicit source kinds choose only runtime-games.json, games.json, or
presets/curated-classics.json. There is no fallback from missing runtime data to
templates. Runtime statistics and optional image-source approvals are read
only for runtime mode. Historical activity/proposal files are inventoried,
not loaded as personal data. The original source must remain retained.
Admin-token and .env are never opened or inventoried.

Each legacy row maps to a stable, deterministic, namespaced UUIDv8 game and
separate variant UUID, with its original string ID and numeric EJS save key.
Do not infer groups from titles, paths, or hashes: two legacy records are
two games/variants until an explicit future grouping decision. Shared ROM
and BIOS paths share asset rows, not identities. Duplicate legacy IDs/save
keys, non-boolean publication flags, unsafe paths, malformed inputs,
unrecognized platform labels and ambiguous BIOS lists fail closed. The
normalizer follows legacy discovery/default/experimental and homebrew demo
semantics. It preserves the full raw legacy record including unknown fields,
controls, pending metadata and manual approvals. Catalog top-level metadata
and image-source configuration are retained in the import ledger. Remote
artwork is not fetched; unsupported remote references stay in the raw record
and are reported. Local artwork paths are decoded and stored relative to
public, with management flags and per-file evidence.

## Inventory and integrity

Stream SHA-256 of referenced and unreferenced files beneath ROM/BIOS/cover/
screenshot roots. Record bytes, mode, UID, GID and missing references;
read-only input and symlink/path rejection are mandatory. A missing asset
does not manufacture a playable record or a hash. Compare pre/post inode,
size, timestamps, owner and mode; recheck inspected paths and directories
before returning inventory. These checks are not a filesystem snapshot or
protection against a hostile concurrent writer: the operator must provide
an immutable/quiesced snapshot (production procedure belongs to RP02-06).
No actual user ROM bytes go into PostgreSQL. No personal launch event is
inserted; UTC day and legacy ID counters are aggregated, including orphaned
launches of deleted games, without creating ghost games.

The new singleton ledger pins source kind, source/manifest digest, metadata
and target digest. An import into a nonempty unmarked target is rejected.
All inserts and ledger commit in one PostgreSQL transaction on the same
client, protected by the migration advisory lock and table write locks.
Compare every inserted row to the normalized projection before committing.
Identical rerun checks the entire table projection, target digest and source
manifest, then returns unchanged. Changed source, modified target and
inconsistent ledger fail closed; no update, truncate, delete or overwrite.
A process exit before commit rolls back on connection loss. A commit whose
acknowledgment is lost can be retried against the same immutable snapshot.

## Staging commands

Only the independent RP02 database Compose is supported. The CLI import
refuses non-staging connection settings and a database name not beginning
with rp02_import_. Provision a new dedicated database, apply schema using
db/cli.js, and mount the snapshot read-only. Example inside the migration
container, with its explicit staging connection settings:

```sh
node db/import-cli.js inventory runtime /snapshot
node db/import-cli.js import runtime /snapshot
```

Output is JSON manifest and result, suitable for protected report storage
(source paths are sensitive). Errors do not print PostgreSQL row details.
The existing CI smoke script provisions only disposable databases, tests
the real bundled templates independently and synthetic legacy snapshots,
forces a process exit during writes, tests refusal and rerun, then pg_dump /
pg_restore of an imported database and exact comparison plus repeat import.
This is not cutover, full filesystem backup, actual legacy save-format
inspection, actual production data, or production recovery acceptance.
