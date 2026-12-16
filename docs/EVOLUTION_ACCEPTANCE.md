# Acceptance

Use [the full specification](EVOLUTION_SPEC.md) for product-wide acceptance and the manual device matrix. Record commands, target commit and results in [status](EVOLUTION_STATUS.md).

## RP-00

| Check | Expected result |
| --- | --- |
| Clean standalone install | Non-root services start. Runtime catalog and token are generated. |
| Existing root-owned installation | Repair follows effective Compose UID/GID and keeps existing files and token bytes. |
| Custom token | Backend and metadata use the configured token. |
| Authorization | Unauthorized admin request returns 401. The correct token returns 200. |
| ROM and BIOS | Admin upload succeeds. Nginx serves the assets its configuration exposes. |
| Re-run and update | Catalog, custom settings, token and uploads survive. |
| Production | Three installations remain untouched until the owner authorizes rollout. |
| Runtime availability | `/healthz` stays live during runtime loss. `/readyz` returns 503 and affected games are withheld. |
| Runtime integrity | The pinned archive and extracted files are verified. Failed downloads preserve prior data. A second install reuses a verified runtime. |
| Browser playback | Upload and publish the bundled Mega Drive homebrew ROMs through Library Manager, verify HTTP Range and isolation headers, and wait for the real emulator start event in Chromium. |
| Catalog images | Missing or unreadable local images are omitted from the public API. The catalog renders fallback artwork without requesting missing URLs. Approved screenshots are recovered without replacing existing manual images. |
| Standalone pilot | A controller on the maintenance branch deploys the approved SHA with locally pinned Docker images. It verifies the backup before switching and tests preservation, a successful deployment, and forced-failure rollback in isolation. |


## RP-00.2 (preparation; no production authorization)

| Check | Expected result |
| --- | --- |
| Exact source and target | RP-00.1 SHA d97dbe73e3505fab51605324712553f87ca65e86 to verified PR #34 SHA 9c03a699c4623f4971f1434fc9a8d13bca819999; active snapshot and image IDs match. |
| Local image build | Only server.js is replaced; image source hashes, prior layers, configuration and Node syntax verified; no dependency download or base upgrade. |
| Configuration and data | Effective Compose unchanged except image references; durable files, paths, ownership and permissions preserved; old runtime unchanged and verified; original public catalog projection unchanged. |
| Application checks | Backend/Nginx authorization, unauthorized 401, normalized public flags, readiness, Nginx configuration and static assets checked. |
| Failure before stopping | Build failure leaves RP-00.1 running with original image IDs and data. |
| Rollback | Verified full checkout and image archive; manual rollback with image reload, automatic readiness-failure rollback and rejection of already rolled-back snapshot in real Docker. |
| Physical acceptance | Actual iPhone Safari and desktop: catalog, login, Tekken 3, Mega Drive, sound, touch, fullscreen in/out. CTR Europe issue explicitly tracked; do not infer fix from homebrew fixtures. |
| Release gate | Exact controller CI, operator approval and physical acceptance; other servers and Dreamcast remain HOLD. |


Owner decision 2026-12-14: `maintenance-accepted` for RP-01 development with the explicit CTR exception (#36); 6/6 controller CI and 8/9 physical scenarios passed. This does not waive general release or emulator compatibility gates. Keep deployed application SHA 9c03a699c4623f4971f1434fc9a8d13bca819999 and tested controller SHA d7afb388209a8b49d8d8b4504c71c02eeaeafc70 pinned.


## RP-01

| Check | Evidence required |
| --- | --- |
| Source inventory | Pinned current app/controller/checkpoint, standalone/edge/demo/player/admin dependency map and unversioned API inventory |
| Regression register | CI and physical device evidence separated; CTR exception kept open; actual runtime/Range/input/fullscreen and rollback tests retained |
| Persistence contract | Legacy inputs, IDs/save namespace, provenance, flags, paths and failure/rollback fixtures defined before migration |
| Security and debt | Prioritized source findings, scoped remediation/disposition; no unsupported claim of exploit or completed fix |
| Measurements | Isolated fixture count, runner/browser profile, latency and resource artifact, desktop/mobile screenshots; subsequent representative workload and physical profile evidence |
| Gate | Exact audit SHA CI and baseline review; outstanding P0 dispositions and measurements resolved before baseline-accepted; no production modification |


Second checkpoint adds mandatory legacy contract tests and the disposable CI catalog-load profile. Report actual counts, both repeats and concurrency levels, cold-process and warm latency, resource point samples, and restoration. A passing collector is not itself proof that every latency target or future migration gate is met. Review actual measurements, P0 disposition and remaining physical reference profiles before baseline-accepted.


### RP-01 disposition, 2026-12-16

Engineering baseline accepted against exact tested audit head `6267c93bb63e7d219463201ac0182b930b481b12` (6/6 jobs; identical PR merge tree). Reviewed artifact and observed load, legacy contract, source inventory, regression evidence and reference profiles in [RP01_BASELINE_RESULTS.md](RP01_BASELINE_RESULTS.md). Open P0 findings are mandatory later-stage acceptance conditions rather than fixed defects or approved production risks. Actual physical performance and fresh production sizing are required before dependent feature/rollout acceptance; no production capacity claim. [RP-02 sequence](RP02_IMPLEMENTATION_PLAN.md) defines next development increments and checks; architecture-accepted not granted.
