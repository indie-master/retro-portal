# ADR-002: one legacy HTTP administration and JSON mutation boundary

Status: implemented in RP02-01 development; architecture acceptance remains pending.

## Decision

Keep the unversioned public routes and WebSocket protocol. The shared TypeScript
consumer contracts and initial OpenAPI 3.1 document describe the existing wire
format, not a new v1 API or strict input validator. Publication flags control
discovery, not authorization of GET/HEAD/Range static assets.

Route all admin requests through one token guard, including DELETE. The eighth
invalid attempt in ten minutes still receives 401; subsequent attempts get 429
for fifteen minutes, including requests with a valid token. Successful
authentication does not reset accumulated failures. Unconfigured admin returns
503 on every route instead of the wrapper's historical 401. Only the resolved
configured reverse-proxy peer may supply X-Real-IP. Standalone Compose configures
the web service; direct requests and failed resolution use the socket peer.
Nginx's separate rate controls remain unchanged. This is not RBAC/MFA.

The JSON repository serializes mutation and atomically renames a uniquely named
temporary within the same filesystem. All catalog writes including deletion use
the same in-process queue; statistics use a separate queue. Missing statistics
initialize empty; corrupt statistics are not overwritten. The queue is not a
distributed lock: operate a single writable backend, and do not edit runtime JSON
externally while it writes.

DELETE stages eligible files by same-directory rename, commits the catalog,
then removes the staged files, all inside the same queue. Ordinary staging or
catalog write/rename failure restores staged files; no shared referenced ROM or
cover is removed, and symlinked parent components are refused. Demo and
non-purge semantics retained. An unexpected post-commit cleanup failure returns
the existing delete error (the catalog HAS committed); recoverable hidden file
names include the original basename. Do not retry blindly. This is not a durable
cross-filesystem transaction: process death between phases, rollback failure,
concurrent external filesystem changes and upload publication races require a
durable staged-operation journal/recovery in RP02-04/06. No production purge or
migration is approved.

## Verification

Module fixtures inject file permission and catalog rename faults, exercise queue
recovery and shared assets, verify auth thresholds, expiry and proxy identity.
The isolated HTTP test boots the real Node backend with disposable catalog data
and tests actual responses, PATCH, DELETE, and cross-route lockout. Existing
runtime and legacy tests remain mandatory. PostgreSQL, variant/save identity,
asset authorization, multi-process locking and performance work remain pending.
