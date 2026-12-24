# ADR-005: PostgreSQL staging writer and durable file intents

Status: development candidate, no production authorization. RP02-04 only.

## Authority and compatibility

The explicit `RP02_CATALOG_BACKEND=postgres` switch requires the isolated internal
PostgreSQL host and an `rp02_import_*` database. It refuses an unimported or
partially ordered catalog; no migration or JSON fallback at runtime. The default
JSON legacy runtime remains unchanged in storage. Deployment/cutover, role
hardening, TLS outside the internal disposable network and preservation of new
writes across a release rollback belong to RP02-06/07. No production server is
eligible for this overlay.

The writer uses existing normalized tables and the legacy record projection in
the same transaction. It retains imported UUIDs, legacy save keys, flags, raw
unknown fields and order, and never merges two distinct uploaded paths by preset
title. A new order table is populated by the verified importer (including repeat
of an unchanged pre-0004 import). Runtime activation permanently closes the
immutable import ledger to re-import into that database; its original digest is
evidence of the input, not the digest of later writes. New uploads use
collision-checked stable numeric keys. Edits update relational metadata and
revision with raw record; anonymous launch counts move to unmatched on deletion.

Read requests select indexed legacy IDs rather than hydrating the complete
catalog. The unversioned API, admin guard, filesystem readiness and ephemeral
WS presence are retained, including rank-before-visibility. The new v1
catalog page is bounded to 100 discovery candidates per request and may return a
short/empty page with a next cursor when runtime or assets fail. It is not
an authorization boundary for legacy GET/HEAD/Range assets. Daily UTC
anonymous counters (as agreed for RP02-03) cannot reconstruct precise
intra-day historical timestamps; the aggregate query includes the cutoff UTC
day, and deterministic legacy ID breaks ranking ties. This is an explicit
limitation of migrated activity rather than fabricated individual history.

## Durable forward recovery

Network/file downloads remain outside the DB commit where possible;
staged uploads have reserved hidden names on the destination filesystem.
Validate paths, refuse symlinks, compute byte count and SHA-256, sync the file
and parent directory. No public publication/deletion before the DB transaction
commits. The transaction updates relational records, asset metadata
and an ordered intent list together. A DB advisory session lock serializes
writers and recovery, including the import/migration lock. A separate exclusive
runtime lease prevents simultaneous servers using the same staging database;
lease loss exits the process.

After commit, atomically rename staged files into their destination or unlink
only the verified unreferenced file; sync each parent directory. Remove the
intent only after all operations complete. Crash before COMMIT leaves no
catalog change; reserved uncommitted staging files are discarded at exclusive
startup. Crash after COMMIT is completed forward, including the case where
rename/unlink completed but intent cleanup did not. Do not report success
until completion; pending intents prevent API readiness and new writes.
Unknown COMMIT outcome is not treated as rollback: preserve staging and replay
the durable DB intent on reconnect. Foreign bytes cause fail-closed recovery
rather than overwrite. Restore/reconcile those bytes under operator control
before restarting. External SFTP/file writers must be quiescent during
staging; directory validation is not a defense against hostile concurrent local
filesystem replacement. The reserved `.rp02-stage-<UUID>` namespace is not user
content. No irreversible purges occur without an explicit admin request.

This is not a fully consistent DB+filesystem backup/cutover proof. RP02-06
must rehearse a matched snapshot and post-cutover write-preserving rollback.
No user history/session identifiers are persisted. Legacy public asset access
policy remains explicitly unresolved until RP-06/12.

## Required verification

Real SQL writes, constraints, concurrency, process exit after commit, foreign
file conflict, idempotent recovery, purge/shared assets, original JSON bytes,
HTTP/WS, uploads and metadata. Isolated Docker runtime uses actual lawfully
bundled/generated guests (Mega Drive and PS1 Chromium/WebKit), Range and
readiness checks, with 1 CPU / 256 MiB per backend/DB on disposable fixtures.
Compare 30/100/500 catalog profiles and sustained resource samples; report
actual results and limits before advancing.
