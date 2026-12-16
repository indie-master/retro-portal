# RP-01: engineering audit and regression baseline

Status: source audit checkpoint, not `baseline-accepted`. Inspected maintenance checkpoint `9292d6c738df2e58e5685fff6eb70021a9b7fb6d`; deployed application `9c03a699c4623f4971f1434fc9a8d13bca819999` and tested pilot controller `d7afb388209a8b49d8d8b4504c71c02eeaeafc70` are distinct. Owner accepted maintenance with CTR exception on 2026-12-14. No server changes in RP-01. References below are repository paths at the inspected checkpoint, not claims about uninspected live configuration.

## Inventory and dependency map

| Existing area | Implementation and evidence | Preserve / target stage |
| --- | --- | --- |
| Public catalog | public/index.html, app.js, styles*.css: search, platform shelves, featured, demo, multiplayer filter, live badges, empty/error states | RP-04; preserve filtering, image fallback, stable DOM during presence events |
| Library Manager | public/admin.*, backend/server.js + admin-library.js: token login, status, scan, uploads, metadata proposals, edit, publish, delete/purge | RP-06/08; preserve validated uploads, publication flag, manual data, and explicit purge semantics |
| Player | public/game.*, controls.js, emulatorjs-mobile-loader.js, mobile-disc-stream.js, mobile-player.js: EJS config, gameId, keyboard profiles, gamepad detection, touch, fullscreen, wake-lock denial, audio | RP-05; preserve stable save identity, actual PS1 CHD/PBP guest execution and Range, iPhone fallback exit |
| Local file player | public/local.*: file input/drop, object URL, EJS, fullscreen | RP-05/09; preserve local playback, do not claim same mobile adapter or offline behavior |
| Static demo | pages/*.js, workflows/pages.yml: separate static catalog and player, public homebrew; CDN runtime instead of standalone pinned runtime | RP-02/04/05; separate distribution target, avoid divergent client implementations |
| Catalog/metadata | backend/server.js, library-images.js, screenshot-sources.js, metadata-worker.js: JSON, local artwork, manual field ownership, approved screenshot sources, retry/backoff, worker calls authenticated API | RP-02/08; retain raw source/provenance and managed/manual precedence |
| Presence/statistics | backend/server.js, public/presence.js: memory WS sessions, live counts, JSON launch events, 90-day/20k cap, seven-day popularity | RP-02/08; preserve aggregate behavior, minimize data; no personal history migration |
| Runtime | backend/emulator-runtime.js, scripts/install-emulatorjs.sh: EJS 4.2.3 archive and extracted file-list SHA256, HTTP probes and short-lived readiness cache | RP-05; archive verification, live vs ready distinction |
| Standalone | docker-compose.yml: backend/metadata Node 22, Nginx 1.29-alpine, loopback default, bind mounts, non-root app UID/GID, read-only rootfs and dropped capabilities for app processes | RP-02/08; no Docker socket; preserve external proxy and files |
| Existing edge | docker-compose.edge.yml, edge/default.conf.template, cluster-sync/update.sh: local static assets, proxied public API and WS, admin denied, TLS verification, SSH host checks | RP-12; maintain existing contract, no new pool |
| Deployment | scripts/install.sh, quick-install.sh, update.sh, repair-runtime-permissions.py, backup.sh, pilot-standalone.sh | RP-02/08/13; exact SHA, preflight, transactional migration and verified restore; ordinary updater is not pilot controller |
| Security/CI | ci.yml, runtime-smoke.yml, security.yml, pages.yml: syntax/permissions/integration, Chromium/WebKit, actual guests, dependency audit/CodeQL, pilot rollback | All stages; exact candidate CI, preserve tests |
| Not implemented | No PostgreSQL, TypeScript/Vite, account/RBAC/OAuth/MFA, server cloud saves, PWA/APK/TV, durable job queue or new edge pool in inspected tree | RP-02–12; do not mistake roadmap for existing implementation |

Standalone data flow: browser -> external proxy (site-specific) -> web -> backend -> JSON/files. Metadata worker -> backend admin API -> same storage; worker reads token from read-only catalog. ROM/BIOS and runtime are served by Nginx; WASM runs in browser. Edge distributes local copies of assets and forwards public control traffic. Demo has its own static build. Source inventory does not establish actual resource capacity of three hosts.

## API contract inventory

Current routes are unversioned. backend/server.js lines 767–905 handles HTTP and WS, except the DELETE wrapper in backend/admin-library.js. Preserve status/error semantics when introducing typed contracts; use explicit compatibility adapters rather than unannounced client changes.

| Method | Route | Auth / outcome |
| --- | --- | --- |
| any (current implementation) | /healthz | public, 204 |
| GET | /readyz | public, 200 or 503, ok/runtimeReady |
| GET | /api/status | public, aggregate presence |
| GET | /api/activity | public, current and popular7d |
| GET | /api/games | public, games array, only publicVisible |
| GET | /api/games/{id} | public, game or 404 |
| POST | /api/play/{id} | public, known public game, X-Session-Id dedup, ok or 404 |
| GET | /api/admin/status | bearer or X-Admin-Token, systems/BIOS/summary/security |
| GET | /api/admin/games | admin, enabled games including hidden/experimental |
| POST | /api/admin/scan | admin, imported and games |
| POST | /api/admin/upload/rom | admin, binary, X-File-Name/X-System, 201; optional metadata proposal |
| POST | /api/admin/upload/bios | admin, binary, X-File-Name/X-System/optional X-Bios-Name, 201 |
| POST | /api/admin/upload/cover/{id} | admin, binary, 201 |
| POST | /api/admin/upload/screenshot/{id}/{snap or title} | admin, binary, 201; invalid kind 400 |
| POST | /api/admin/metadata/propose/{id} | admin, proposal |
| POST | /api/admin/metadata/approve/{id} | admin, game |
| POST | /api/admin/metadata/reject/{id} | admin, game |
| PATCH | /api/admin/games/{id} | admin, selected fields, game |
| DELETE | /api/admin/library/{id}?purge=1 | separate token wrapper, ok/id/purge/removed or error |
| WS | /ws/presence | public; origin host check if supplied, hello/ping/playing/idle; presence/pong |
| GET/HEAD | /roms/*, /bios/*, /emulatorjs/* | static bytes, Range for ROM; not an account authorization mechanism |

HTTP error handling, body limits, and status codes are not uniform between the DELETE wrapper and main handler. Treat the current responses as migration input; RP-02 must define versioned DTOs, validation, error codes, idempotency and authorization contracts. No endpoint removed or changed in this audit.

## Durable data and migration contract

Bundled catalog/games.json contains 22 records (Mega Drive, PlayStation, Dreamcast; includes six demos); curated-classics.json has 16 preset records. These are templates, not the current production library. Existing catalog-check.py verifies core required fields, unique string IDs/numeric gameIds, relative paths and some arrays. It does not validate all runtime variants or database import.

| Input | Existing semantics | Required RP-02 migration behavior |
| --- | --- | --- |
| catalog/runtime-games.json | mutable games[], generated once from template; id, numeric gameId, rom/bios paths, core, flags, metadata, managed images, control overrides; missing fields allowed | Keep IDs and save namespace; preserve unknown fields in legacy record, validate and report conflicts, never silently merge variants or republish hidden/disabled records |
| catalog/games.json, presets | seed/preset defaults | separate seed import from existing runtime import; no overwrite |
| catalog/admin-token and .env | generated token or configured override; private | maintenance compatibility only; no plaintext token in DB dumps, telemetry or CI; explicit owner bootstrap in RP-06 |
| catalog/stats.json | launches with gameId and ts, capped to 20k/90 days | validate and aggregate without creating personal history; preserve original archive for recovery |
| catalog/image-sources.json | explicit rights/source approvals | preserve provenance, manual override and approved source contract |
| catalog/metadata-proposals.json, activity.json | optional historical paths in ignore/backup policy; current proposal held in game.pendingMetadata, live presence in memory | detect optional legacy files, retain in backup, do not invent schema/use or silently discard unknown data |
| games/roms, games/bios, public/covers/library, public/screenshots/library | external binary files relative to roots | keep paths, bytes, ownership and permission model; no binary DB storage; detect missing, duplicate and unsafe references |
| emulatorjs/data and VERSION | pinned runtime; installed separately | verify runtime, never migrate WASM into PostgreSQL |
| browser localStorage / sessionStorage / EJS storage | local control preferences/presence ID/admin token; EJS local save namespace | preserve local controls and game IDs; inspect exact EJS save format before RP-05/07; do not migrate browser admin token to server |

Import fixture matrix (RP-02 acceptance): default catalog; existing runtime with hidden/disabled/experimental rows, managed/manual artwork and metadata; same title with two ROM variants, duplicate IDs and gameIds, missing ROM or BIOS, corrupt JSON, unexpected extra fields, invalid paths/symlink parents, absent optional files, explicit custom token, large and nested files, partial interrupted migration. Test transactional failure, re-run, counts and mapping, exact rollback/restore, no changes to source until owner-approved cutover. No migration executed in RP-01.

## Source findings and priority register

P0 = must resolve or obtain explicit scoped disposition before new architecture/public security gate. P1 = important engineering debt; verify and resolve at assigned stage. These are source findings, not proof of exploitation or live incidents.

| ID | Priority | Evidence / risk | Required action |
| --- | --- | --- | --- |
| RP01-01 | P0 | admin-library.js independently loads/renames catalog and purges files outside server.js catalogWriteQueue. Parallel PATCH/scan/metadata/delete can lose updates; file removal precedes catalog commit. | Unified repository transaction boundary in RP-02; deterministic concurrent mutation and failure tests; no purge on live data for testing. |
| RP01-02 | P0 | server.js authBlocked deletes entries with until=0 before noteAuthFailure can accumulate them; DELETE wrapper does not call requireAdmin. Nginx still provides route rate limits. | One auth boundary; regression for failed-attempt accumulation, expiry, delete parity; trust proxy only from configured peers. Stage RP-02/06. |
| RP01-03 | P0 | nginx.conf and edge/default.conf.template serve /roms and /bios by static alias with no auth gate. publicVisible controls discovery, not access. | Decide public asset rights and implement authorization/edge contract before private catalogs/account launch; do not promise hidden-file privacy now. RP-06/12. |
| RP01-04 | P0 | server.js registerRom selects existing by path OR normalized preset ID; different dumps of the same title can replace previous variant reference. gameId uses 32-bit hash prefix when not preset; no explicit collision handling. | Separate game and variant IDs, retain save mapping, report ambiguous records/duplicate numeric IDs, test no silent overwrite in RP-02. |
| RP01-05 | P1 | server.js fileDetails and admin-library.js safeUnlink check lexical containment; final lstat does not rule out symlinked parent. Artwork checker walks directory components with lstat. | Establish no-follow/contained asset paths and SFTP import policy; isolated symlink tests; assess actual container mount exposure. |
| RP01-06 | P1 | Streaming upload uses temp file/hash and rename but file publish and catalog mutation are distinct; interrupted or failed registration can leave orphan files. No resumable transfer or disk quota. | Staged upload/transaction, idempotency, interruption/disk-full fixtures; RP-02/08. |
| RP01-07 | P1 | getGames hydrates entire catalog on each request; activityPayload calls getPublicGames, then popularGames calls it again; list/detail scans and per-file probes. | Measure current fixture; indexed typed read model/pagination in RP-02/04; no speculative performance claims. |
| RP01-08 | P1 | WS broadcasts to all clients on connect/message/close, client supplied game ID/session ID and no explicit connection/message budget beyond maxPayload; transient maps. | Validate message schema and IDs, bound rate/memory, test multi-client load; RP-02/08. |
| RP01-09 | P1 | public/controls.js builds HTML from control values without escaping in rows(); values may come from legacy catalog or local storage. Actual exploitability not demonstrated. | Treat data as untrusted; textContent/typed validation plus malicious fixture; RP-04/05. |
| RP01-10 | P1 | backend Dockerfile uses floating Node tag and npm install with exact ws but no committed lockfile; Nginx tag and actions are tag-pinned; security.yml resolves fresh audit graph. | Lockfiles, image digest/provenance, tested dependency update policy, SBOM and security scanning in RP-02/13. |
| RP01-11 | P1 | ordinary backup.sh archives mutable data without quiescing writes; ordinary update.sh resets Git on failure, not full verified data/image rollback. Tested pilot controller is stronger but has silent multi-GiB archive phase and restricted SHA transition. | Shared transaction/backup contract, phase and byte progress, restore drill in isolated environment; RP-02/08/13. |
| RP01-12 | P1 | pages/game.js uses CDN stable runtime and duplicated player; local player does not use all standalone patches. Edge header/runtime behavior differs from standalone. | Explicit client/runtime adapters; test demo/local/edge independently, preserve pinned runtime and isolation. RP-05/12. |
| RP01-13 | P1 | CTR #36 remains FAIL; Dreamcast #33 feasibility failed; other configured cores lack complete actual physical launch coverage. | Known exception, no Dreamcast publication; keep compatibility matrix. RP-05/11. |
| RP01-14 | P1 | Backend and metadata non-root configured; Nginx standalone lacks explicit non-root master setting. Broad private network real-IP trust, host proxy configuration unverified. | Verify actual boundary and non-root compatibility in staging; restrict trusted ingress based on deployment model. RP-02/06/12. |

Do not fix all findings in the deployed maintenance checkout. RP-01 documents and verifies baseline; security issues need scoped remediation before public feature/release gates. If a live exploitable critical condition is independently established, prepare a separate maintenance hotfix and obtain deployment approval.

## Regression register

| Evidence | Status at checkpoint |
| --- | --- |
| CI for exact deployed application PR #34 | 5/5 PASS; actual Chromium/WebKit PS1 CHD/PBP, Mega Drive, catalog and images |
| CI for exact operational controller PR #35 | 6/6 PASS; exact upgrade, preservation, wrong record/override refusal, pre-stop build failure, manual archive and automatic readiness rollback |
| Physical yacht-91 matrix | 8/9 PASS; CTR FAIL accepted for maintenance only |
| Catalog publication | Hidden playable fixture remains hidden after unrelated edit; admin flag normalized; direct asset URL is not access-controlled |
| Runtime readiness | Missing/corrupt core and missing runtime block readiness/public visibility, liveness stays up; recovery verified by existing test |
| Images and activity | Actual browser fallback/recovery with controlled external provider; manual image preserved, card/image identity/focus preserved |
| PS1 mobile | 4 MiB chunks with Range, stable response identity and MEMFS ftruncate; real generated guest marker and touch; WebKit denied wake lock, real handler; physical iPhone Tekken 3 |
| Installation | Existing root-owned paths, configured/generated token, updater remount, tested snapshot rollback |
| Edge | Compose config, edge container health/hardening and admin deny checks in CI; actual multi-host asset/API consistency not accepted |
| Save compatibility, Firefox, macOS Safari, Android, multi-gamepad, TV, full core/game matrix | not fully measured/tested; retain explicit gaps; do not infer from browser smoke |

## Baseline measurement

New `tests/rp01-baseline.cjs` runs only on the existing isolated loopback GitHub Actions fixture after real browser tests. It captures public catalog and activity request latency (warmup, fixed sequential samples, no production traffic), actual fixture count, browser version, runner CPU/RAM, navigation/card render timing, and desktop/mobile Chromium catalog screenshots. Workflow captures one Docker stats sample for the three fixture containers and uploads the evidence. No secrets, ROMs, BIOS, token or catalog data included in artifacts. A browser screenshot is evidence of this synthetic fixture, not a production screenshot. This first sample is observational, not a performance threshold or representative iPhone result.

Proposed comparison profile for RP-02 (not final capacity): small current fixture and deterministic 30/100/500-entry lawful synthetic catalogs; one client and 4 concurrent clients, warm and cold runtime/cache separated; actual server hardware, browser/OS versions and fixture size recorded. Compare p50/p95/response bytes and backend CPU/RAM across identical profiles; run repeat samples before applying the agreed p95 300 ms target. Browser mobile viewport 390x844, desktop 1440x900, fresh contexts; measured LCP candidate only, not field LCP or INP. Physical device FPS, INP and multi-client load remain separate tests. Avoid measuring a live production server without explicit load approval.

## Exit gate

- Source inventory/API/persistence/risk register and architecture boundary ADR: this checkpoint.
- CI: exact new audit branch results and published baseline artifact required.
- Remaining: inspect migration edge cases against synthetic fixtures; record actual baseline numbers and reference device/host profiles (read-only host inventory or isolated staging); review all P0 dispositions and regression coverage. Full RP-01 acceptance remains open. RP-02 implementation does not start until baseline gate.


## Verified initial observation (486797c)

All six jobs passed: [CI](https://github.com/indie-master/retro-portal/actions/runs/49263547085), [Security](https://github.com/indie-master/retro-portal/actions/runs/49263546438), [Runtime](https://github.com/indie-master/retro-portal/actions/runs/49263546445). [Baseline log](https://github.com/indie-master/retro-portal/actions/runs/49263546445/job/151563348692); [artifact 16739867147](https://github.com/indie-master/retro-portal/actions/runs/49263546445/artifacts/16739867147), upload verified, expires 2026-12-28; full ZIP not independently inspected.

10 playable entries, 30 sequential requests per endpoint, 100 ms delay, Chromium 158.0.8127.88. Catalog p50/p95 7.35/10.59 ms, activity p50/p95 13.07/14.62 ms. First visible card desktop/mobile 252.48/205.85 ms, LCP candidate 269.73/156.49 ms. These are synthetic loopback observations, not physical iPhone or production load capacity.

## Second checkpoint: controlled load and import contract

The existing browser workflow runs a second collector after its initial catalog screenshots and before updater mutation. It temporarily replaces only the disposable CI runtime catalog with 30, 100, and 500 records based on the bundled lawful homebrew game, each with a unique copied ROM path and gameId. Two repeats per size; backend restart before each cold catalog sample (process/runtime cache cold, OS cache not necessarily cold). Warm catalog/activity tests use 20 requests per endpoint per profile at concurrency 1 and 4 with a 250 ms inter-batch delay. Validate exact ID set, publication and playability on every catalog response. Record latency samples/bytes and Docker point samples in catalog-load.json, verify original catalog hash, mode and public ID set in finally, and remove only the generated fixture directory. No throughput or peak RAM claims. The synthetic single-core/shared-cover model is not a multi-platform or physical-device benchmark. New CI results are required.

The test-only legacy contract probe inspects raw JSON bytes, hashes original data, reports duplicate IDs/gameIds, invalid required fields and ambiguous flags, missing/shared files and path/symlink conflicts. Tests include both actual bundled templates, same-title variants, hidden/disabled/experimental entries, unknown data hash, repeatability, malformed input and containment. Missing files remain warnings rather than disappearing from the migration inventory. Strict noncanonical-path and nonnumeric-ID findings require explicit resolution, not silent coercion. This is NOT an importer: no PostgreSQL, writes to production data, transaction test or completed migration. File checks assume a quiescent source; runtime filesystem race protections and full metadata/image/stats/backup migration remain RP-02 responsibilities.

### P0 disposition proposals (not fixes)

| Finding | Disposition / gate | Verification required |
| --- | --- | --- |
| RP01-01 | RP-02 single persistence boundary before importing writable catalog; remove independent delete path; preserve purge semantics | Concurrent edit/delete and injected DB/file failure, no lost unrelated updates |
| RP01-02 | First RP-02 security increment: shared auth guard, correct failure accumulation/expiry, delete parity; RP-06 extends to RBAC/MFA | Exact lockout threshold, expiry, trusted proxy identity and route parity; isolated tests |
| RP01-03 | RP-02 contracts distinguish publication from access; RP-06/12 enforce asset authorization across direct URLs and edge before private accounts/catalog or public v1 release | Unauthorized Range/GET/HEAD denied where policy requires, public assets remain playable, no token in URL or logs |
| RP01-04 | RP-02 migration must preserve stable game/save IDs and explicit variant identities; ambiguous source rows fail closed pending resolution | Duplicate ID, same title/different image, hidden/disabled records, repeatable import and rollback |

No owner-approved risk waiver beyond the CTR exception. Existing production exposure is unchanged; the source findings are not resolved. Prioritize independently verified urgent maintenance fixes through separate approval if warranted. No RP-02 implementation starts until RP-01 exit gate. Physical FPS/INP and measured reference hardware remain outstanding; actual load CI and resource artifact must be reviewed before baseline acceptance.


## Verified load evidence and RP-01 gate

See [RP01_BASELINE_RESULTS.md](RP01_BASELINE_RESULTS.md) for the downloaded and inspected artifact, exact SHA/tree, measured 12-profile matrix, cold samples, resource points, reported reference devices and limitations. All six jobs passed for `6267c93bb63e7d219463201ac0182b930b481b12`; five new legacy tests passed and the disposable catalog was restored exactly. The baseline gate is accepted for engineering development only. Known P0 obligations, actual device performance, fresh production sizing and later-stage release tests remain explicitly open. [RP-02 implementation sequence](RP02_IMPLEMENTATION_PLAN.md) is a plan, not implemented architecture.
