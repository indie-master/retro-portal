# RP-01 preparatory baseline / catalog safety

Date: 2026-12-08. Inspected base: `d97dbe73e3505fab51605324712553f87ca65e86`, maintenance PR #31.
This is a preparatory audit, not acceptance of RP-01 or RP-00.1. Do not deploy this branch to the active pilot. Main and PR #31 must remain untouched. Existing approved specification and roadmap remain authoritative.

## Observed owner acceptance

- yacht-91 runs the base SHA. Mega Drive, homebrew, catalog, prior-token login, touch and fullscreen passed owner checks. Tekken 3 reached a playable fight on physical iPhone Safari.
- Crash Team Racing Europe Time Trial hangs on desktop and iPhone. The CHD's integrity and disc identity have not been independently verified; both SCPH-5501/5502 BIOS hashes reported by owner match known values. No SBI/SUB/CCD files were found. LibCrypt is a hypothesis, not a confirmed root cause. Keep the compatibility issue open.
- Dreamcast games are absent from the public catalog. Other two installations and general rollout remain HOLD. No production mutation or merge is authorized by this audit.
- Historical CI on base: 3 workflows / 5 jobs successful (47912142614, 47912142748, 47912142669). New commit requires its own CI. Physical iPhone evidence is distinct from Linux WebKit.

## Architecture inventory (source inspection, not complete audit)

| Area | Existing implementation | Evolution dependency / evidence gap |
|---|---|---|
| Client | public/*.js and HTML/CSS; separate pages/ demo | RP-02 typed modules; preserve local-ROM and demo behavior |
| Runtime | pinned EmulatorJS 4.2.3; backend/emulator-runtime.js probes common assets and core packages | RP-05 adapter; real startup tests versus readiness probes |
| PS1 | mobile-disc-stream.js pre-sizes MEMFS with ftruncate; 4 MiB Range stream, validates response and resource version | Large-disc memory budget on physical devices; disc sidecar handling and save compatibility |
| Catalog | backend/server.js runtime JSON and presets; scan, upload, patch | RP-02 transactional migration, stable IDs and variant model |
| Admin | bearer token, Library Manager, backend/admin-library.js HTTP wrapper | RP-06 secure sessions, RBAC, MFA and admin origin |
| Artwork | library-images.js + screenshot-sources.js + metadata-worker.js | Source approvals; external repair not yet tested on production |
| Presence/statistics | backend/server.js HTTP and WebSocket | RP-08 aggregate-only analytics and retention |
| Deployment | standalone Compose with backend, metadata, Nginx; scripts and isolated pilot controller | PostgreSQL backup/restore in RP-02; production approval gates |
| Edge | edge/ and docker-compose.edge.yml | Preserve existing contract; no actual new pool |
| CI | ci.yml, runtime-smoke.yml, security.yml; real Chromium/WebKit fixtures and root pilot rollback | Browser/device matrix incomplete; performance baseline not measured |

## Catalog publication safety

At the inspected base hydrateGame returns publicVisible but omits the operator's public flag. The editor uses publicVisible OR public !== false and defaults to checked. Saving an unrelated field can therefore republish a hidden game. Preserve the normalized public flag independently of playable and publicVisible. Add browser test: hide a playable fixture, reload admin, edit description, verify it remains hidden in detail and list endpoints, then restore fixture. A hidden catalog entry does NOT currently make its static ROM URL private; file authorization and licensing gates are separate future requirements.

## Dreamcast feasibility gate

Current SYSTEMS.dreamcast uses engine flycast-wasm, core flycast, experimental true. hydrateGame explicitly excludes experimental runtimes, getPublicGames filters publicVisible, game.js refuses experimental launch. No Flycast runtime mount or registration is present in standalone Compose. See docs/ru/DREAMCAST.md. Thus an imported ROM plus BIOS is not proof of playability. Keep experimental games admin-only until an opt-in runtime passes real acceptance. Add a synthetic catalog-only fixture to verify that ROM and BIOS presence cannot mark Dreamcast playable and cannot break stable /readyz.

Upstream research: https://github.com/nasomers/flycast-wasm/releases/tag/v1.0 (published 2026-08-01), upstream inspected main 16e9c7b4b7065a4bd42e7490e8aab3e9283d5415. Release metadata, not downloaded/verified binaries:
- flycast_libretro.js, 312644 bytes, SHA-256 1f2ae9afafa85c8ff577ca3961be0343c2ac394ddc79285981f0d55ad75dbd7b
- flycast_libretro.wasm, 10398725 bytes, SHA-256 db2b87d8d2742087a56c4eeed317da14e3549ee037e36de3d77c1e6e5291bead
- GPLv2, upstream build instructions and patches; review corresponding-source obligations before redistribution.
- Upstream README requires cross-origin isolation, BIOS and frontend core registration. WinCE/MMU compatibility remains limited. Claims of speed are upstream claims, not Retro Portal measurements.

Next isolated spike: review config/core.json and dreamcast-core-options.json against exact EmulatorJS 4.2.3 registration/package format; verify the pinned binary hashes, source provenance and license; test with an original or redistribution-permitted Dreamcast fixture, including rendering, input, audio, BIOS paths, memory and exit. Start desktop Chromium, then WebKit and physical mobile if feasible. No stable readiness dependency on experimental Flycast; no automatic enable, no production changes and no unsupported performance promises.

## Outstanding RP-01 acceptance

Full source audit, precise API inventory, dependency/security review, migration fixtures, baseline screenshots, measured device/server resource profiles, and owner decision on the outstanding maintenance acceptance are NOT COMPLETE. This branch is a small independently reviewable first change, not the Evolution architecture migration.
