# ADR-006 — Isolated coordinated migration rehearsal

Status: candidate; hosted runtime evidence pending.

RP02-06 deliberately separates the pre-activation and post-activation recovery
boundaries. The runtime rehearsal uses a unique disposable Compose project,
loopback web port, internal PostgreSQL network and original test fixtures.
A single writer is selected by stopping web, backend and metadata before
backup/import, then recreating the backend with the chosen explicit mode.
The old JSON source is never modified by PostgreSQL.

Before activation, an unimported database must fail readiness, and recreating
the JSON backend must restore the exact catalog and custom token access.
Import checks a quiescent, independently backed-up source and repeats before
activation. After successful activation and real writes, reverting Git or
selecting the original JSON catalog is prohibited: the DB owns those writes.
A verified dump and filesystem archive are taken in the same stopped-writer
window; the rehearsal restores to a fresh DB and replaces the disposable
assets from that matching archive before reopening traffic. Compare path,
size, SHA-256, mode, owner/group and directory inventory; compare ordered SQL
snapshot and authenticated/public API. The old database and pre-restore files
are kept until disposal. Never publish backup files or token hashes as artifacts.

This is a rehearsal, not a production migration controller. Production preflight
must additionally inventory actual disks, mount points, free space, backup
retention/off-host storage, UID/GID, open writers, external proxy/edge and
active clients. Operator approval and measured maintenance window are mandatory.
A crash-safe durable cutover journal, cross-host recovery and operator-controlled
rollback after arbitrary production writes require further validation; no
automatic reverse JSON export exists. Do not select JSON after PG activation
unless a separately verified lossless reverse migration is available.

Legacy static GET/HEAD/Range access is not role authorization; keep API token
semantics and custom tokens unchanged while RP-06/12 designs actual authenticated
asset access. No OAuth, new save IDs, EmulatorJS changes or UI rollout during
RP-02. BIT SHIFT visual direction approved by owner; integration follows
RP02-07 architecture gate and subsequent approved design/catalog steps.
