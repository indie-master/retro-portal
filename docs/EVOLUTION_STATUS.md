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
