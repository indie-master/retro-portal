# Evolution status

Baseline v0.11.3 at `81c75265d2692c4925e66df33727107a7bacb175`, verified against `origin/main`.

## RP-00

Branch `maintenance/v0.11.3-runtime-permissions`. See [acceptance](EVOLUTION_ACCEPTANCE.md) and the [operator procedure](ru/REPAIR_RUNTIME.md).

The owner reported that yacht-91 served ROMs with HTTP 206 while the EmulatorJS directory and version marker were absent. Liveness still passed and the API marked games ready. Root-owned nested SFTP imports also caused deletion failures. The previous installer could skip EmulatorJS and accepted a loader alone as proof of installation. Deployment checked backend liveness only.

Local validation covered a verified clean EmulatorJS install, missing and corrupt files, failed and invalid downloads, an idempotent install, and recovery. An isolated Compose install preserved configuration, catalog, generated token and uploaded ROM/BIOS through repair and update. A custom token worked for both backend and metadata. Chromium ran both published Mega Drive homebrew ROMs through Library Manager, with a successful emulator start event, working canvas, HTTP Range and cross-origin isolation.

Image regression coverage verifies that stale preset paths are omitted, a local placeholder renders in Chromium, approved gameplay and title assets can be restored through the worker, and manual files survive. The image provider response is controlled in the automated test. No production image permissions or source approvals were inferred.

Hosted CI and owner review are part of the maintenance acceptance checkpoint. Production rollout requires separate owner approval.

## Production pilot preparation

The deployment remains pinned to `aeae08c826491fca602685d4c3939936527c310e`. The maintenance branch carries a separate [operator procedure](ru/PRODUCTION_PILOT_RP00.md) and a root-run integration test. The pilot uses an independently verified checkout and image archive for rollback, preserves the existing library and configuration, and keeps external metadata processing disabled. Rollout remains an owner decision.


## RP-00.1

The owner confirmed the yacht-91 pilot on `aeae08c826491fca602685d4c3939936527c310e` and reported mobile PlayStation startup failures on a physical iPhone. The shipped 4.2.3 PCSX-ReARMed and Beetle PSX glue constructs `GameManager.FS` before `downloadRom()`. It exports `ftruncate(fd, size)` and omits `allocate`. The loader now writes validated Range streams into one pre-sized MEMFS file. A separate mobile audio prompt replaces the upstream blank popup title and untranslated resume instruction. The mobile bootstrap also omits upstream video recording settings when the browser lacks `MediaRecorder.isTypeSupported`, the startup error observed in Playwright WebKit after a successful disc transfer.

Chromium ran both original generated discs (CHD and PBP) with real PCSX-ReARMed WASM and its HLE BIOS, verifying Range requests and a frame rendered by the test program. Browser automation covers the audio prompt, touch pause/resume and fullscreen. Physical iPhone acceptance remains a release gate. See the [active pilot upgrade and rollback](ru/PRODUCTION_PILOT_RP001.md).


## Preparatory stable-player extraction (not stage acceptance)

The experimental Flycast work in draft PR #33 remains separate from the stable portal. At experimental commit `8f9f1d69786f1fbb1fef4d49c43fc02d3ffd2054`, the CI Validate, Security and Runtime Browser Smoke workflows passed (five jobs); Dreamcast Feasibility failed. [Runtime run 48317331888](https://github.com/indie-master/retro-portal/actions/runs/48317331888) confirms real PCSX-ReARMed CHD and PBP execution in Chromium and WebKit, Mega Drive audio suspension/resume, touch pause/unpause, entry into and exit from fullscreen, catalog and image checks, and standalone pilot integration. The earlier WebKit NotAllowedError did not recur; its root cause is not established.

Extract exactly the stable player HTML/JS/CSS, browser test, runtime workflow and syntax-check workflow from that tested commit onto the catalog-safety baseline in PR #32. No Flycast build code, binaries, or Dreamcast workflow is included. This extraction requires its own CI; the previous combined run is not an acceptance result for the new commit. Dreamcast remains experimental and excluded from public launch. The experimental PR is preserved with its failing guest acceptance test; do not make that test non-blocking or mark it passed. Dreamcast native video initialization and framebuffer blit now work, but the latest trace shows 1405 frontend iterations and one retro_run invocation, with no guest RAM marker. Further debugging should target the core/frontend handoff and shutdown state rather than new graphics/ROM changes.

RP-00.1 physical-device acceptance and subsequent stage dependencies remain open. No production deployment, merge, or release is authorized by this extraction.


### Independent stable-player CI (04c2d85)

CI Validate, Security and Standalone Pilot passed; Runtime Browser Smoke run [48319730847](https://github.com/indie-master/retro-portal/actions/runs/48319730847/job/148358645857) passed emulator-browser but failed library-images on `locator.scrollIntoViewIfNeeded: Element is not attached to the DOM`. The catalog's app.js rebuilt every card via innerHTML on HTTP activity refresh and arcade:presence events. This permits cards, images and keyboard focus to disappear during user interaction; the source establishes the race, although the exact event responsible for the recorded failure was not captured. Update only per-card playing badges on those paths, preserving normal full renders on catalog loading and filter/search changes. Use escaped game IDs and positive safe-integer counts. Add deterministic event/HTTP regression assertions for badge create/update/remove, card and image identity, and keyboard focus before the existing real image/scroll checks. Do not retry or relax the image acceptance test. Browser CI still required on the new commit. No Dreamcast or production changes.


### Wake Lock permission failure (89830d0)

[Runtime Browser Smoke run 48320785183](https://github.com/indie-master/retro-portal/actions/runs/48320785183/job/148362397338): catalog/image stability regression passed; Chromium real CHD/PBP and Mega Drive audio, pause, fullscreen entry/exit passed. WebKit CHD failed on the long-standing intermittent NotAllowedError. The captured call stack finally identifies navigator.wakeLock.request("screen") in PlatformEmscriptenDoSetWakeLock. The pinned RetroArch helper assigns the returned promise in a synchronous try/catch, which does not catch asynchronous denial. Apply a narrow mobile core-glue compatibility patch at EmulatorJS.initGameCore, before the pinned script is executed. Handle only NotAllowedError, clear the matching pending request so a later attempt can succeed, preserve successful sentinel lifecycle and unexpected rejection behavior. No archive edits, permission bypass, global native prototype changes or pageerror suppression. Unknown glue stays unchanged; real browser coverage must confirm the transformation matches the actual pinned binaries. Unit regression covers grant/denial/retry/release and unrelated errors. Real WebKit CHD forces denial of the actual core request and must still prove guest frames and input without page errors; other cases use the real browser API. Prior fullscreen fixes unchanged. No production changes; new CI pending.


### Deterministic Wake Lock test setup (0f38a95)

[Runtime Browser Smoke run 48323032535](https://github.com/indie-master/retro-portal/actions/runs/48323032535/job/148370488305): all four other jobs passed; Chromium real CHD/PBP and Mega Drive audio, pause, fullscreen passed, as did catalog/image checks. WebKit CHD reached the end of real guest-frame and touch checks but failed the added requirement that at least one forced Wake Lock denial occur. The previous injection returned early when navigator.wakeLock was absent and depended on the native getter returning a mutable object. The exact reason for the zero count was not captured. Install an explicit page-local navigator.wakeLock getter in the test regardless of native availability, log setup, reads and denial count, and require the actual production compatibility handler's console message in addition to guest execution, touch and zero page errors. Keep the unmodified browser API for PBP and Mega Drive. No production code change; no relaxed assertions. The injection function was checked against both absent and inherited/native-style API models; actual WebKit CI remains required.


## RP-00.2 transaction preparation

The exact application candidate is PR #34 head `9c03a699c4623f4971f1434fc9a8d13bca819999`. All 3 workflows / 5 jobs passed ([CI 48324645356](https://github.com/indie-master/retro-portal/actions/runs/48324645356), [Runtime 48324645292](https://github.com/indie-master/retro-portal/actions/runs/48324645292), [Security 48324645300](https://github.com/indie-master/retro-portal/actions/runs/48324645300)). Logs confirm WebKit real CHD executed after a forced Wake Lock denial, PBP, Mega Drive controls/fullscreen, and the card identity/focus regression. The owner previously reported physical Tekken 3 play on RP-00.1, not on this candidate. CTR Europe race-load hang remains unresolved. Dreamcast remains separate PR #33, no public launch. No production authorization or stage acceptance.

The controller supports a separate exact RP-00.1 -> RP-00.2 transaction. Candidate application and controller SHA are distinct. The only backend change is server.js exposing normalized publication state; the backend package, Dockerfile, Compose, Nginx, runtime and catalog templates are unchanged. Verify active image source against RP-00.1, derive a new local image by copying only the candidate server.js, verify complete backend source, image ancestry and configuration. No npm installation, runtime download or base-image update. Preserve active metadata policy and effective Compose configuration except image references. Snapshot checkout and image archive, compare complete durable data hashes/path ownership and permissions, public catalog projection, real admin routes with and without auth, served static bytes and readiness. Roll back to RP-00.1 on failure. New controller CI required, including real Docker success, pre-stop build failure, manual rollback with archived image reload, stale snapshot rejection and injected post-switch readiness failure. Physical device and owner acceptance remain required. See [operator procedure](ru/PRODUCTION_PILOT_RP002.md).


### RP-00.2 first controller CI (38dfa30)

CI Validate, Security, standalone-pilot and emulatorjs-browser passed (5/6 jobs). [rp002-pilot 149297045694](https://github.com/indie-master/retro-portal/actions/runs/48587241353/job/149297045694) installed RP-00 and upgraded to RP-00.1 successfully, then failed at the fixture's comparison with nonexistent RP-00.1 pilot-images.yml. RP-00.1 retained the original override and recorded its digest in user-data.sha256. Correct both the controller and fixture to use the real legacy snapshot contract, and use an ignored synthetic auxiliary catalog file so the clean checkout guard remains effective. Add refusal tests for an incorrect prior snapshot and altered override. No test assertions relaxed, no production changes; repeat CI required.


### RP-00.2 transaction CI (50cea51)

[Runtime job 149900289373](https://github.com/indie-master/retro-portal/actions/runs/48760910929/job/149900289373) passed wrong-record and override refusal, pre-stop build failure, actual upgrade to the pinned PR #34 application SHA, retained catalog/durable data and ownership, and manual rollback with archived image reload. The injected readiness failure restored the RP-00.1 checkout, images, data and API (independently verified by the fixture), but the controller reported ROLLBACK INCOMPLETE and left the snapshot state at snapshot-verified. Final state assertion correctly failed. The successful readiness branch used a bare Bash return; reproduced the EXIT-trap behavior locally with a minimal Bash script (nonzero inherited exit status despite successful pipeline; explicit return 0 fixes the reproduction). Return explicit success, log each final recovery check failure, compare a successfully fetched restored catalog file and require durable terminal state and successful automatic rollback log, while preserving the original nonzero deployment exit. Actual full Docker verification remains required. Other five jobs passed. No application or production changes.


### RP-00.2 verified controller and physical pilot acceptance

Controller `d7afb388209a8b49d8d8b4504c71c02eeaeafc70`: CI 48762180757, Security 48762180747 and [Runtime Browser Smoke 48762180814](https://github.com/indie-master/retro-portal/actions/runs/48762180814) all passed (6/6 jobs). [Actual transaction job 149904633210](https://github.com/indie-master/retro-portal/actions/runs/48762180814/job/149904633210) confirms exact target upgrade, wrong-record/override refusal, pre-stop build failure, manual archive rollback, automatic readiness-failure rollback and durable rolled-back state. Controller SHA remains the tested operational pin; this documentation-only checkpoint is not a new deployment candidate.

Owner approved and performed the yacht-91 pilot upgrade. Operator diagnostics showed transaction lock FREE, new snapshot state active, exact application HEAD `9c03a699c4623f4971f1434fc9a8d13bca819999`, all three containers running, readiness ok/runtimeReady true, and a verified 4.1 GiB checkout archive plus 85 MiB image archive. About 59 GiB free remained. The verified snapshot is retained privately on the host. The owner reported that the snapshot operation was silent during several minutes of maintenance: add phase/progress reporting in a future tested controller revision, not a gratuitous production redeploy.

| Physical scenario | Owner result |
| --- | --- |
| Catalog and artwork | PASS |
| Library Manager authorization | PASS |
| Mega Drive launch | PASS |
| Tekken 3 desktop | PASS |
| Tekken 3 iPhone | PASS |
| Touch controls | PASS |
| Sound, pause and resume | PASS |
| Fullscreen entry and exit | PASS |
| Crash Team Racing Time Trial | FAIL |

8/9 passed; CTR remains a known pre-existing compatibility defect tracked in #36. Root cause and exact failing disc identity remain unverified. RP-00.2 stable maintenance scenarios and controlled pilot are verified, but complete compatibility acceptance is not claimed. Recommend accepting the stable baseline with this explicit exception, pending owner decision on the maintenance gate; RP-01 read-only inventory and regression baseline preparation can continue, without enabling experimental runtimes or starting architecture migration before the dependency gate is resolved. No mass rollout, release, main merge or other production changes approved. Other two installations and Dreamcast remain HOLD.


### Owner maintenance gate decision (2026-12-14)

Owner explicitly accepted RP-00.2 with the known CTR Time Trial failure (#36) and authorized proceeding with RP-01. Gate `maintenance-accepted` is satisfied for Evolution development, not full emulator/game compatibility or general production rollout. Physical matrix remains 8/9 PASS, 1 FAIL; the exception stays open. Production application and controller pins stay unchanged. Do not update the other installations, merge main, publish releases, enable Dreamcast or migrate production data based on this decision.


## RP-01 engineering audit (first checkpoint)

Owner gate maintenance-accepted is recorded above. New feature branch follows the accepted maintenance checkpoint, without merge or production rollout. [Source inventory, API/persistence contract, priority findings, regression register and measurement protocol](RP01_ENGINEERING_AUDIT.md); [ADR-001](adr/001-persistence-boundary.md). Added an observational baseline collector to existing isolated Chromium/WebKit workflow, after real guest/browser checks and before updater mutation. CI and actual artifact/measurements not yet available. Full RP-01 gate remains open; no RP-02 code or database changes. CTR #36 remains open, Dreamcast #33 isolated, two other servers HOLD.


### RP-01 second checkpoint

Verified exact first audit HEAD `486797c872c2a3ef08a116ca44601aa641251e93`: 6/6 jobs PASS; initial 10-game baseline and artifact 16739867147 published. Added disposable 30/100/500-record load matrix (two repeats, one/four concurrent clients, process-cold/warm observations, restored fixture bytes/modes/IDs), read-only legacy JSON/asset contract tests, and P0 disposition proposals. New source/test/workflow commit requires its own CI. No real database migration, no production traffic, no deployment, no release. Full baseline gate remains open until actual load evidence and reference profiles are reviewed.


### RP-01 evidence review and engineering gate (2026-12-16)

`6267c93bb63e7d219463201ac0182b930b481b12`: exact CI 6/6 PASS; actual merge checkout tree identical to PR head. Downloaded and verified artifact 16977989185 (SHA-256 and ZIP integrity), reviewed JSON/resource points and both screenshots. 12/12 load profiles and six cold samples completed, original disposable catalog restored; five legacy contract tests passed. Full results and limitations: [baseline results](RP01_BASELINE_RESULTS.md). The initial 300 ms catalog p95 target was met in this isolated synthetic matrix; activity at 500 games/four clients reached 331.07–335.43 ms. Backend post-load memory reached 170.30 MiB. These are not peak resources or production capacity. Reference CI workload and reported physical-device profiles recorded; conflicting historical yacht-91 capacity data require fresh inspection before sizing. RP-01 engineering `baseline-accepted` for development only. Four P0 remediation obligations remain open; no risk waiver except previously accepted CTR. [RP-02 plan](RP02_IMPLEMENTATION_PLAN.md). No RP-02 implementation, production modification, merge or release in this documentation checkpoint. New documentation HEAD checks may run; the gate evidence is for the exact tested tree.


## RP-02 / RP02-01 development checkpoint

RP-01 documentation HEAD `979b1f48448371b833ef9dc2541eeb40cea45e05` verified on 2026-12-23: [CI 49762164749](https://github.com/indie-master/retro-portal/actions/runs/49762164749), [Security 49762164777](https://github.com/indie-master/retro-portal/actions/runs/49762164777), [Runtime 49762164782](https://github.com/indie-master/retro-portal/actions/runs/49762164782), 6/6 completed successfully. Development branch follows that exact head; no main merge.

RP02-01 adds [shared typed contracts](../shared/legacy-api.ts), [initial OpenAPI](api/legacy-openapi.json), the unified admin guard and catalog/statistics repository, and the explicit deletion service. [ADR-002](adr/002-legacy-api-boundary.md) records compatibility differences, trust boundaries, recovery guarantees and limitations. Local Node 24.24.0: 16/16 tests passed (8 new including isolated real HTTP backend, 8 existing), syntax checks and strict TypeScript compilation passed. Hosted Node 22/runtime/Compose CI remains required on this candidate. This is not architecture acceptance. RP01-04 variant/save identity, durable crash recovery, asset authorization, PostgreSQL, migration, performance and physical-device acceptance remain open. No production modification, release or main merge.


## RP02-02 PostgreSQL foundation candidate

Parent RP02-01 `ca0e6c50407e5409fdd2a2de8ebf3dcaa9cdcea7` verified against PR #38 and all three successful workflows (6/6 jobs). New branch only. [ADR-003](adr/003-postgres-foundation.md) describes the ER model, version pins, transaction and recovery strategy. Two ordered, checksummed SQL migrations, separate Node connection/transaction/migration modules, internal-only isolated Compose and a real PostgreSQL integration/backup-restore job are implemented. Legacy runtime startup remains JSON-only; no data import or dual writing. Local Node 24: targeted legacy tests 16/16 PASS; Node syntax and Bash syntax PASS. Docker unavailable locally; hosted PostgreSQL and Docker evidence required before RP02-02 gate. Full architecture acceptance, RP02-03/04, production role/TLS and cutover remain open. Production HOLD; no merge or release.

## RP02-03 legacy catalog import candidate

PR #39 parent `12d9c4636ae353c6883386524be022c9a662062a` verified with 7/7 hosted jobs passing. This stacked development branch adds an explicit offline, staging-only importer, deterministic game and variant identities, legacy save keys, asset inventory and hashes, atomic transaction and durable import ledger, and source/target drift detection. [ADR-004](adr/004-legacy-import.md) defines the operator contract and rollback limits. Local 20/20 regression and inventory tests passed; hosted PostgreSQL interruption, concurrency, bundled catalog, and backup/restore tests are required for acceptance. JSON remains the only live runtime backend. No production modification, main merge, or release.


### RP02-03 verified development gate (2026-12-24)

PR #40 exact HEAD `b93a9643884650c6ff6d440b9c9990fc2075ce23`: CI [51431571433](https://github.com/indie-master/retro-portal/actions/runs/51431571433), Security [51431571364](https://github.com/indie-master/retro-portal/actions/runs/51431571364), Runtime [51431571515](https://github.com/indie-master/retro-portal/actions/runs/51431571515) verified on GitHub; all 7 jobs concluded success. The PR records actual PostgreSQL/import and restore evidence and grants GO for RP02-04 development only. It is draft and unmerged. The owner reconfirmed the authority of the specification, roadmap, acceptance, status and AGENTS.md; no change to requirements, plan or criteria is authorized.

## RP02-04 — first read-path increment

Stacked branch from the verified RP02-03 HEAD, not main. Select only requested records for legacy detail/play and per-game admin responses, and hydrate only the union of the two top-six ranked ID sets for activity. Reuse the existing runtime/filesystem readiness checks, response projection, placeholder and order; retain the legacy rank-before-visibility behavior. Read the catalog once for activity even if the ranking is empty so corrupt/missing catalog data does not silently pass. The new internal imported-PostgreSQL reader provides parameterized exact legacy-ID lookup and bounded cursor pages; discovery candidates are not authorization or readiness. It does not activate PostgreSQL in the live HTTP runtime and performs no writes.

Local Node 24: 25 targeted source/contract tests PASS, syntax checks PASS. Hosted CI is required on this increment; actual PostgreSQL reader test is wired into the isolated database job. Full RP02-04 remains open: transactional write repository and recovery of cross-filesystem operations, live compatible PostgreSQL HTTP/WS integration, new versioned public pagination contract, identical 30/100/500 fixture measurements including constrained/sustained profile, and full compatibility evidence. No change to roadmap, acceptance criteria, production, main or release. JSON remains the only live writer; RP02-05 is not authorized by this checkpoint.

### RP02-04 first increment verified (2026-12-24)

Application candidate `f08d84402d6ebbca1836bca40c97b4d73b41b8f7` in draft PR #41: all 7/7 hosted jobs concluded success; PR merge checkout `7345625af73834296945b413ad85e52d3ddb46b9` and candidate have identical tree `43abe9c4e81d3274bb8e6b19391dc6224f70c467`. [CI](https://github.com/indie-master/retro-portal/actions/runs/51445399552), [Security](https://github.com/indie-master/retro-portal/actions/runs/51445399457), [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51445399422). Reviewed real [PostgreSQL log](https://github.com/indie-master/retro-portal/actions/runs/51445399552/job/158973143016): 5/5 schema and 9/9 import/inventory/read tests passed; exact logical restoration and repeat import passed. Reviewed [browser/load job](https://github.com/indie-master/retro-portal/actions/runs/51445399422/job/158973142319): real guest Chromium and WebKit checks, activity card/image/focus regression, 12 load profiles and exact fixture restoration passed. Both standalone pilot jobs passed; dependency audit and CodeQL passed.

Comparison against the documented RP-01 baseline, same synthetic fixture sizes and 4 concurrent clients, two repeats (p95 ranges, ms):

| Entries | Prior activity | Current activity | Prior catalog | Current catalog |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 31.55–31.97 | 4.26–5.00 | 26.99–27.73 | 37.23–38.15 |
| 100 | 80.20–81.17 | 5.30–5.71 | 43.66–44.79 | 54.93–58.39 |
| 500 | 331.07–335.43 | 9.67–9.92 | 209.36–215.17 | 206.49–214.42 |

All current catalog samples met the preliminary 300 ms target. Activity improved markedly; the 30/100-entry catalog timings increased on this different CI run, so no claim of universal performance improvement or production capacity. Catalog sizes unchanged at 28862/96203/481403 bytes. The new run produced artifact 17709608843; this checkpoint uses the directly reviewed job log, not a downloaded/independently verified artifact. Constrained and sustained resource profiles, mixed-platform runtime evidence, and integrated PostgreSQL read/write HTTP/WS and file recovery remain outstanding. First read-path increment verified; GO only for the remaining RP02-04 work, not RP02-05 or production. This checkpoint changes documentation only; the exact executable candidate is the SHA above.


### RP02-04 write/runtime candidate (2026-12-24)

Parent draft PR #41 HEAD `b3f616ac633be611d21a1760edbd5ca01fdc3b77`: verified repeat CI [51446676930](https://github.com/indie-master/retro-portal/actions/runs/51446676930), Security [51446676894](https://github.com/indie-master/retro-portal/actions/runs/51446676894), Runtime [51446676902](https://github.com/indie-master/retro-portal/actions/runs/51446676902); 7/7 jobs PASS. No change to specification, roadmap, acceptance or AGENTS.md.

This stacked candidate implements migration 0004, normalized PostgreSQL transactional write repository, durable committed file intents, exclusive staging runtime lease, legacy HTTP/WS backend selection without JSON fallback/dual writes, bounded public v1 catalog contract, and isolated root-restricted file publication/deletion/recovery. [ADR-005](adr/005-postgres-runtime-and-file-intents.md) describes the forward-recovery boundary and UTC-day aggregate activity limitation. JSON remains default; production cutover is explicitly not authorized.

Local Node 24: 21 targeted source/contract/inventory/file intent tests passed; changed Node and shell syntax checked. Real SQL, Docker, browser, constrained 30/100/500 and sustained load, dependency/code security checks are wired into hosted CI, not claimed passed locally. Candidate acceptance and RP02-05 gate remain pending exact hosted evidence. No production, main merge, release or change to approved requirements.

### RP02-04 first runtime verification (2026-12-24)

Application candidate `a56d20cc84ec3acad5599c536b55545a1e5a3e74`, draft PR #42; GitHub merge checkout `899bbc73e6dec22c939b2df874be422aaa9746fe` has the identical tree `30164f45f74f550b41a902d552fbd9aed0816f9b`. [CI](https://github.com/indie-master/retro-portal/actions/runs/51564292217): validation and real PostgreSQL passed (5/5 schema, 11/11 import/read/write/HTTP/WS/file-intent tests, actual post-write logical dump/restore). [Security](https://github.com/indie-master/retro-portal/actions/runs/51564292213): dependency audit and CodeQL passed. [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51564292169): both standalone pilots and the original JSON Chromium/WebKit/load and updater step passed. The new PostgreSQL container imported and started, but the readiness probe returned HTTP 503; the browser/load step failed before any PostgreSQL browser/load samples were produced. Six of seven jobs passed. The archive already contains an emulatorjs directory; copying the whole directory into it nested the runtime assets. Correct the isolated archive copy (verify loader/version files exist), print readiness/asset diagnostics on failure, and set the synthetic ROM directory to 0755 explicitly under umask 077 so Nginx can read it. These changes do not alter production files or relax assertions. Repeat CI is required. RP02-05 NO-GO until complete and reviewed evidence. Main `81c75265d2692c4925e66df33727107a7bacb175`; approved requirements, roadmap, acceptance and AGENTS.md blob hashes unchanged from PR #41.

### RP02-04 verified functional runtime, performance follow-up (2026-12-24)

Exact application candidate `d587590a519089951308f83ba139b97be9599391`, merge checkout `bc3ebea08f4ec404d073754ac21ece8acccf83f0`, identical tree `6a57a0eb3e017f577d3100bb6371c78ddc98c0f1`: [CI](https://github.com/indie-master/retro-portal/actions/runs/51565461633), [Security](https://github.com/indie-master/retro-portal/actions/runs/51565461578), [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51565461630), **7/7 PASS**. Reviewed actual [PostgreSQL job](https://github.com/indie-master/retro-portal/actions/runs/51565461633/job/159370859219) (5/5 schema, 11/11 additional, zero failures, post-write logical restore), [runtime job](https://github.com/indie-master/retro-portal/actions/runs/51565461630/job/159370858634) (both JSON and PostgreSQL Chromium/WebKit emulator runs, publication, Range, readiness, restart, 12 load profiles per backend; immutable JSON verified), both standalone pilots, CodeQL and npm audit (0 vulnerabilities reported). Downloaded and inspected [PG load artifact 17760720685](https://github.com/indie-master/retro-portal/actions/runs/51565461630/artifacts/17760720685).

Same synthetic homebrew catalog sizes, repeated at four concurrent clients; p95 in ms. JSON runs unconstrained, PostgreSQL backend and DB each limited to 1 CPU/256 MiB; the ROM subdirectory names and thus response bytes differ, not a byte-identical endpoint benchmark. No claim of production sizing.

| Entries | JSON catalog | PostgreSQL catalog | JSON activity | PostgreSQL activity |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 30.44–33.05 | 36.48–36.73 | 4.02–4.12 | 6.15–6.82 |
| 100 | 43.86–49.01 | 57.93–64.54 | 3.51–3.59 | 6.29–8.88 |
| 500 | 181.51–183.75 | 337.81–352.12 | 7.29–7.49 | 5.79–7.05 |

60 seconds, 612 mixed requests without errors: catalog p95 152.72 ms, activity p95 145.80 ms; 18 resource samples: peak observed backend CPU 53.61%, memory 18.30% of 256 MiB; DB CPU 7.56%, memory 30.88% of 256 MiB. Point samples are not absolute peaks. The constrained full-catalog 500-entry burst exceeded the 300 ms target in both repeats, despite successful CI. Functional RP02-04 runtime verified, performance acceptance held. Correct avoidable duplicate image filesystem checks within a single PG catalog projection only (no TTL, no cross-request or JSON runtime cache); preserve all readiness/publication checks and recheck files in every new request. Local targeted 17/17 tests passed, including deduplication and file permission change visibility. Repeat same full CI/load profile required on the optimization candidate. RP02-05 NO-GO pending exact evidence and review; no change to approved requirements or production/main/release.


### RP02-04 verified development gate (2026-12-24)

Exact optimized executable candidate `f543fa937055632c1f1f19d07351d4be46fe0e20`, PR #42, merge checkout `4a6d0fed79db2b951863109d620ae73f6a05aaac`, identical tree `794357b9a15c5b1fcbefe3ff9d501bc7dfd3d22e`. [CI](https://github.com/indie-master/retro-portal/actions/runs/51567236597), [Security](https://github.com/indie-master/retro-portal/actions/runs/51567236599), [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51567236613): **7/7 jobs PASS**. Reviewed [actual runtime log](https://github.com/indie-master/retro-portal/actions/runs/51567236613/job/159376815076): real Mega Drive and PS1 CHD/PBP guest execution on Chromium and WebKit in both JSON and isolated PostgreSQL runtimes; touch, fullscreen, audio, Wake Lock-denied WebKit, publication, Range, readiness and restart; source JSON SHA256 unchanged. Both standalone pilot jobs, validation, real PostgreSQL and security jobs passed. Transient 502 during explicit restart was followed by successful readiness; no load response failures. The source remains immutable, no fallback/dual write.

Four concurrent clients, two repeats, p95 in ms; same synthetic catalog sizes and resource profile as previous checkpoint:

| Entries | JSON catalog | PostgreSQL optimized catalog | JSON activity | PostgreSQL optimized activity |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 29.79–30.36 | 26.07–30.66 | 3.50–3.59 | 5.43–8.28 |
| 100 | 39.11–40.20 | 45.51–58.94 | 4.56–7.30 | 6.15–7.22 |
| 500 | 153.89–173.24 | 170.05–214.44 | 8.16–8.26 | 6.12–7.57 |

All 12 constrained PostgreSQL catalog p95 samples below 300 ms, including both 500-entry bursts. At 500 entries, previous 337.81–352.12 ms now 170.05–214.44 ms. Sustained 60 seconds: 752 checked requests, catalog p95 97.27 ms, activity p95 72.44 ms, 18 Docker resource samples. [Artifact 17760916080](https://github.com/indie-master/retro-portal/actions/runs/51567236613/artifacts/17760916080) produced; download reference obtained, but local extraction of the latest resource artifact could not complete after the executor disconnected. These latest numbers are from the directly reviewed job log; prior candidate resource artifact was independently inspected. Resource profile is CI-only, not production sizing.

**RP02-04 development gate PASS; GO for RP02-05 development only.** This is not RP02-07 architecture acceptance, production cutover, release or physical-device acceptance. Known legacy boundary: static asset access is not authorization (RP06/RP12); historical activity is aggregated by UTC day per ADR-004/005, not precise intra-day reconstruction; coordinated database/filesystem migration backup/cutover/rollback belongs to RP02-06. No requirement, roadmap, acceptance or AGENTS.md change. Main and production untouched; PR remains draft/unmerged. This checkpoint is documentation-only, executable evidence belongs to the exact SHA above; repeat CI on this documentation commit is independently pending.


### RP02-05 — typed frontend candidate and separate design review (2026-12-24)

Verified PR #42 HEAD `c15083db5acdbd2a530fbd11c1d359ca465d1a28`; final [CI](https://github.com/indie-master/retro-portal/actions/runs/51568834982), [Security](https://github.com/indie-master/retro-portal/actions/runs/51568834951), [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51568835078) completed successfully. Draft candidate is based on that exact head. Migrated ten authored portal/demo entry points to strict TypeScript and reproducible Vite classic bundles at unchanged URLs, shared typed API/DOM/ID/escaping helpers, standalone demo build, and frontend dependency audit. Existing EmulatorJS mobile ABI adapters remain unchanged. Local Node 24 typecheck, lint, 2 unit tests, build/reproducibility and npm audit (0 vulnerabilities) passed. CI includes existing real PostgreSQL, Docker, Chromium/WebKit, load/security gates plus catalog/search, guest local Blob runtime, admin, landscape and independent static Pages verification and screenshot capture. Hosted evidence not yet accepted. See ADR-006.

Scope conflict: the owner requested RP02-05 and redesign together; approved RP02 implementation plan explicitly says to preserve UI until RP-03, and the spec requires approval of six visual prototypes first. Owner clarification and design approval pending. `docs/design/rp03-preview.html` is a review-only six-screen prototype with three mark concepts; no live interface redesign. Existing protected requirements, roadmap, acceptance and AGENTS.md unchanged. No main merge, publication, release, production change or paid operation. **RP02-06 NO-GO pending exact candidate CI and acceptance review; design implementation gated by owner approval.**

First hosted CI exposed an optional fullscreen-exit DOM regression in the legacy mobile VM fixture. Restored nullable lookup behavior for optional controls and notices in portal/demo; unchanged mobile player/disc smoke tests and 8 image/legacy contracts now pass locally. Repeat all hosted workflows on the correction.

First hosted Chromium emulator smoke passed; library image/focus check exposed a legacy global `loadActivity()` removed by IIFE bundling. Restored that existing integration symbol explicitly, without changing browser assertions or API. Strict typecheck, lint and all ten bundle reproducibility checks pass locally. Repeat exact candidate runtime evidence required.

#### RP02-05 executable candidate acceptance

Exact executable candidate `1e72b4aa097c5ac6f171c1e35fde5c3a3dd6bae1`; GitHub merge checkout `f06827c2cc922bbee22efd970d27a4abc94d683c` has the identical tree `da6ac1a3a35a76d0e205f45cbc5b0bbcd43ea304`. Draft [PR #43](https://github.com/indie-master/retro-portal/pull/43), stacked on #42. [CI](https://github.com/indie-master/retro-portal/actions/runs/51590303990) 2/2 jobs PASS, including strict frontend typecheck/lint/tests/bundle verification on Node 22, real PostgreSQL schema 5/5, import/runtime/HTTP/WS tests 11/11 and actual post-write logical restoration. [Security](https://github.com/indie-master/retro-portal/actions/runs/51590303998) 3/3 PASS (backend, frontend audit: 0 vulnerabilities, CodeQL). [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51590303995) 3/3 PASS: both Docker deployment/rollback pilots, Chromium EmulatorJS, library image/focus preservation, PSX fixture/Chromium/WebKit, dedicated compiled frontend guest Blob local ROM, catalog/search/admin/landscape, separate static Pages without API calls, baseline and actual PostgreSQL/runtime/browser/load. 8/8 hosted jobs successful. [Frontend screenshot artifact](https://github.com/indie-master/retro-portal/actions/runs/51590303995/artifacts/17769108900), [baseline](https://github.com/indie-master/retro-portal/actions/runs/51590303995/artifacts/17769897317), [PostgreSQL](https://github.com/indie-master/retro-portal/actions/runs/51590303995/artifacts/17768879327). Run logs directly reviewed; artifact download not required for reported load metrics. Independent local headless Chromium rendered all six review screens plus mobile home without page errors; after visual inspection corrected player placeholder containment and TV poster cropping, re-rendered and inspected both. This final commit changes only prototype CSS in docs and this status, no executable runtime/build/test files. Hosted repeat CI triggered; evidence above belongs to the exact executable candidate, not an already completed repeat.

| Catalog entries | JSON p95 ms (4 concurrent) | PostgreSQL p95 ms (4 concurrent) |
| ---: | ---: | ---: |
| 30 | 25.09–25.24 | 25.43–29.52 |
| 100 | 34.69–37.17 | 44.09–45.64 |
| 500 | 128.32–131.54 | 159.26–162.70 |

All 12 PG catalog samples under 300 ms. Sustained 60 seconds: 772 requests, catalog p95 75.96 ms, activity p95 64.71 ms, 18 resource samples. Browser baseline synthetic 10 public games: first card desktop 191.95 ms, mobile 142.65 ms; not production or physical-device performance. No main/production/release action; main still `81c75265d2692c4925e66df33727107a7bacb175`. Approved spec, roadmap, acceptance and AGENTS unchanged. **Technical RP02-05 executable candidate PASS; conditional GO for RP02-06 development only after repeat CI of this documentation/prototype commit. NO-GO for full redesign implementation until explicit design approval and scope resolution.** Low-level EmulatorJS ABI adapters remain unchanged; physical device and future product gates remain outside this checkpoint.

### RP-03 — revised visual direction: BIT SHIFT (2026-12-25)

Final repeat of RP02-05 draft PR #43 at `212f7d799b20a08e2b359b3b0fe1693f6da19d90`: [CI](https://github.com/indie-master/retro-portal/actions/runs/51591844101), [Security](https://github.com/indie-master/retro-portal/actions/runs/51591844250) and [Runtime](https://github.com/indie-master/retro-portal/actions/runs/51591844253) concluded successfully. **GO for RP02-06 development** (not merge, production or release approval).

Owner rejected the previous charcoal/amber direction as too similar to production and requested a brighter geeky 8-bit style. Read-only inspection confirmed production already uses navy/teal, amber accents, rounded controls and a CRT hero. Separate review proposal `feature/rp03-bit-shift-design` introduces a distinctly violet/cyan/pink/yellow angular pixel interface, original pixel illustrations, one new RP badge concept, licensed embedded Press Start 2P with readable body text, four platform accents, responsive layouts and seven offline review screens: home/catalog, platform, game, player, admin, TV and local ROM. Only synthetic catalog rows and mock emulator artwork; no actual launches, writes, credentials or calls to portal/API.

Real local Chromium rendered 7 desktop + 7 mobile at 390px + 1 landscape player at 844×390, with no page overflow after correcting mobile admin table containment. Search, genre filter, empty state, detail navigation, platform themes, EN/RU, CRT, fit and TV arrows/Enter passed. No page errors or HTTP(S) requests. A reusable browser contract test is included in runtime CI; new hosted CI is pending. This is a review prototype, not full production frontend implementation; final logo/icons, any audio, real-device and complete RP-03 acceptance remain outstanding. **NO-GO for full redesign implementation until the owner explicitly approves the visual direction**; no change to approved spec/roadmap/acceptance/AGENTS.md, runtime assets, API, emulator, identifiers, save data, main or production.

### RP02-06 — coordinated migration rehearsal candidate (2026-12-26)

Owner approved BIT SHIFT visual direction in PR #44 (comment 8069402617).
Parent `726948d393029b30fcc3c1d5117c3cc368cc2862`, prior CI 8/8 PASS as
recorded in the approval. Preserve roadmap order: visual approval does not
replace RP02-07 architecture acceptance or authorize deployment.

Added an isolated JSON-to-PostgreSQL rehearsal to the existing runtime job:
custom token, non-world-readable nested synthetic assets and actual private legacy launch history, source inventory and independently
verified private archive, uninitialized DB readiness refusal and recovery
to JSON before activation, repeat import, API parity, post-activation launch
and BIOS write, refusal to import into active DB, coordinated stopped-writer
dump/archive and fresh DB/filesystem recovery. Original runtime guest and load
checks remain. See [ADR-006](adr/006-coordinated-migration-rehearsal.md).

Local: backup manifest tests 3/3, existing repository/inventory/auth/file tests 18/18, frontend TypeScript/lint/test 2/2 and
deterministic bundle verification PASS; shell syntax checked. Docker and
PostgreSQL executables unavailable locally; hosted end-to-end checks pending
on this candidate. This is a development rehearsal increment, not a complete
production-safe migration controller. RP02-06 acceptance and RP02-07 gate
remain open; BIT SHIFT runtime integration not started. No production, main,
release, credential or approved requirements change.
