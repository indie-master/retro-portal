# Dreamcast feasibility probe (RP-01 preparation)

This is a non-production technical spike, based on the verified RP-01 preparatory commit `6af0b91d619be23362993bca479a87a28a8580b6`. It does not enable Dreamcast cards, modify the stable runtime, close RP-00.1, or accept RP-01. The roadmap still places production runtime integration in RP-05/RP-11, with prior acceptance gates.

## Confirmed source contract

- Flycast WASM v1.0 is a non-threaded Emscripten module built against an EmulatorJS RetroArch tree, exports EJS_Runtime, uses WebGL2, initially allocates 256 MiB WASM memory, and allows memory growth (upstream build-prod.sh).
- Upstream ships separate JS and WASM assets, not an EmulatorJS 4.2.3 core package. EmulatorJS 4.2.3 downloads a report and a 7z .data package, extracts core.json/JS/WASM, runs EJS_Runtime with noInitialRun, constructs GameManager, mounts IDBFS, downloads content and then calls main. EJS_paths can override the exact report/package basenames. WebGL2 and thread defaults must select the non-legacy, non-thread package.
- Upstream core metadata says save: state; this is not proof of VMU or save-state compatibility. The production integration must identify actual VMU paths and save semantics. EJS supports explicit external files; Dreamcast needs two BIOS files, unlike the current portal's EJS_biosUrl single-file setup.
- Both sources: https://github.com/nasomers/flycast-wasm/tree/16e9c7b4b7065a4bd42e7490e8aab3e9283d5415 and https://github.com/EmulatorJS/EmulatorJS/tree/v4.2.3/data/src.

## Executable probe

scripts/prepare-flycast-probe.sh downloads the two pinned release assets, validates their published SHA-256, checks WASM validity and creates a temporary 7z package from upstream metadata/license. It refuses to overwrite an existing destination and does not change EmulatorJS's verified directory. It is not a production installer. The separate CI workflow runs the pinned EmulatorJS installer and confirms its integrity afterward.

tests/flycast-runtime-probe.cjs serves the pinned loader and the temporary Flycast package from a loopback-only server with the production-equivalent isolation and script policy. In headless Chromium with software WebGL2, the upstream loader performs real package download, decompression, JS load, and EJS_Runtime initialization. The probe intercepts downloadFiles only after initialization, constructs the real GameManager, mounts IDBFS, checks expected exports and exercises MEMFS ftruncate/write/read with boundary offsets. The test deliberately stops before guest execution and verifies no ROM fetch, no external browser request and no start event.

This tests a necessary compatibility layer, not actual Dreamcast game play, JIT operation, audio, VMU, input, framerate, real GPU, Safari or mobile memory. The test uses no commercial BIOS or ROM and is not part of standalone readiness. The test package is ephemeral and not distributed as a release artifact. Before distribution, verify corresponding source/build dependencies and GPL obligations; no commercial content may be bundled.

## Gates after this spike

1. Inspect actual CI results and diagnostics. Do not mark the probe PASS before execution.
2. Select a documented, redistribution-permitted Dreamcast homebrew fixture (or an original SH4 program) and determine lawful BIOS/HLE requirements. Prove actual frame production, input and sound on the real core. If initialization fails, fix the proven compatibility difference first.
3. Prototype a separate adapter and explicit BIOS paths; handle CHD safely, GDI/CUE multi-file manifests, runtime lifecycle, VMU saves, and feature gates. No public catalog entry until the playable path is verified and opt-in is approved.
4. Run desktop and mobile capability tests. No production enablement, changes to the main branch, or rollout on this branch.

## First CI attempt (36ae28b)

- Dreamcast asset hashes and temporary package preparation passed. The browser test timed out clicking the start button outside the viewport; it did not attempt actual initialization. The standalone harness now uses a positioned viewport and centered start button. A loopback subdomain avoids the upstream localhost-only CDN update check without relaxing CSP.
- Existing PS1 WebKit regression failed with a bare NotAllowedError after guest-frame/input assertions; Chromium passed. The exact browser API and initiating phase are not known. Add WebKit-only rejection call-site instrumentation with no error suppression and retain the original assertions. No stable runtime code was changed on this diagnostic attempt. Await actual CI before concluding compatibility or fixing a specific browser API.

## Second CI attempt (d3ad399)

- Dreamcast Feasibility run 48084011276 / job 147539431695: PASS. Actual Flycast v1.0 WASM initialized via EmulatorJS 4.2.3. Log reports core flycast, WebGL2 and cross-origin isolation true, 268435456 bytes initial WASM memory, real GameManager, successful IDBFS mount and MEMFS boundary read/write. Guest execution and Dreamcast game boot remain untested.
- CI Validate, Security and Standalone Pilot passed. Runtime Browser Smoke run 48084011113 / job 147539430288 timed out after five minutes while downloading Ubuntu dependencies for WebKit. Neither the PS1 permission diagnostics nor the browser regressions ran. Separate WebKit and fixture-tool installation steps, bounded to 15 and 10 minutes, respectively. Keep the existing browser assertions and security policy. Re-run before acceptance; the earlier WebKit NotAllowedError is still unresolved.

## Third CI attempt (e0aa670)

- Dreamcast Feasibility, CI Validate, Security and Standalone Pilot again passed. Runtime Browser Smoke run 48086470861 / job 147548209351 exhausted the 15-minute dependency-install limit while fetching Ubuntu packages from us-east-1.ec2.archive.ubuntu.com. The hosted runner image was ubuntu-26.04, selected by ubuntu-latest. The previous five-minute timeout increase did not eliminate the infrastructure failure; no browser regression test ran.
- Pin the browser job to ubuntu-24.04 and Playwright 1.62.1. Use the matching official mcr.microsoft.com/playwright:v1.62.1-noble image for WebKit with its bundled native dependencies. Verify the executable, record the pulled image digest, retain host Chrome and the existing Compose stack, run the exact same WebKit test using loopback host networking, and preserve runner UID/GID for the disposable catalog. The package installation and Docker image pull remain bounded. No production config, browser test assertions, or permission-error handling have changed. The actual container run and earlier NotAllowedError still require CI evidence.

## Fourth CI attempt (ca030f9)

All four workflows and six jobs passed. Dreamcast initialization run 48090207484 / job 147561471379 again confirms real Flycast module initialization, WebGL2, MEMFS, IDBFS and 256 MiB initial memory. Runtime Browser Smoke run 48090207543 / job 147561472308 confirms both original PS1 CHD/PBP fixtures on Chromium and the pinned WebKit container, Mega Drive audio overlay, touch pause/resume/fullscreen, hidden-game publication safety and experimental Dreamcast gating. The prior NotAllowedError did not recur; its root cause is not established.

## Next spike: original SH4 guest

Upstream Flycast at 2c48c01 (core/emulator.cpp, core/reios/reios.cpp, core/reios/reios_elf.cpp) explicitly supports ELF loading through the built-in Reios HLE BIOS, at guest entry 0x8c010000. tests/create-dreamcast-fixture.py generates a deterministic standalone SH4 ELF using original machine instructions, a single PT_LOAD and no commercial assets. It configures PVR2 scanout and writes a green/magenta RGB565 framebuffer continuously. Video register semantics are checked against core/hw/pvr/pvr_regs.h and Renderer_if.cpp. The guest mode of tests/flycast-runtime-probe.cjs uses the same verified release package and unmodified EmulatorJS game-loading lifecycle. It checks the complete ELF bytes in MEMFS, the two distinct screenshot colors, and advancing frame count. No guest-mode override of downloadFiles or startGame. The initialization probe remains independent and mandatory. This is not a disc/CHD or commercial game test, nor proof of JIT selection, VMU, sound, controls, mobile support, or production compatibility. New CI pending.

## Guest execution CI attempt (866bc4d)

Five of six jobs passed (Runtime Browser Smoke, CI Validate and Security). Dreamcast Feasibility run 48247847539 / job 148110656258 failed during `node --check tests/flycast-runtime-probe.cjs` with `SyntaxError: Invalid regular expression: missing /` at line 172, before runtime installation or guest execution. Replace the malformed regular expression with an explicit startsWith('/') path check. Extend general CI syntax validation to JS/CJS/MJS files under tests and scripts so test source syntax is covered, not just application code. Keep initialization and guest acceptance assertions unchanged. Guest execution remains unverified.

## Guest execution failure (f1e74c9)

Dreamcast Feasibility run 48253438051 / job 148129214445: release binary hashes and real initialization passed; the original ELF was generated (4328 bytes, ELF32 little-endian SH4, one PT_LOAD). Actual start failed in the released v1.0 WASM with `Aborted(missing function: zip_source_buffer_create)`. No guest frame was verified. The other five jobs passed. The published build-prod.sh manually links a CMake static Flycast archive but omits CMake's transitive libzip and libelf archives, and deliberately permits undefined symbols. The failure is consistent with that link recipe. See upstream Flycast CMakeLists.txt at 2c48c0188a2afc158b02b6d1865d898756a03071 and the port build-prod.sh at 16e9c7b4b7065a4bd42e7490e8aab3e9283d5415. Only v1.0 is published by that upstream. The open community build-recipe PR https://github.com/nasomers/flycast-wasm/pull/4 identifies the RetroArch v1.22.2 object-build prerequisites; it has not been merged and does not resolve the missing libzip archive in the final link.

## Strict-link source candidate

The new scripts/build-flycast-probe.sh checks out exact commit IDs for the port, Flycast, EmulatorJS RetroArch and emsdk 3.1.74, applies the pinned JIT patches (ignoring dirty-submodule markers, not changing gitlinks), builds the real complete RetroArch object target, and modifies the pinned link recipe with exact-match guards. CMake is directed to use its bundled libzip. Real libzip and libelf archives are required and linked before their dependencies; the native linker and Emscripten must reject unresolved symbols. The correct EmulatorJS JS library is included per its pinned Makefile. No substitute functions or reduced guest assertions. The release initialization remains a mandatory reference test, but guest execution uses the rebuilt candidate only after its own successful initialization. Output is temporary, not a released runtime; CI logs its SHA-256. The upstream opaque flycast_stubs.o remains a source-provenance blocker for any distribution; its symbols are printed, not treated as an approved production dependency. The source build, compiler compatibility, strict-link result, and guest rendering remain unverified until CI. A strict-link failure is actionable evidence of further missing dependencies, not grounds for restoring permissive linkage. No stable runtime or production changes.

## Strict source-build attempt (c790ae6)

Dreamcast Feasibility run 48266105073 / job 148171842576 compiled the complete Flycast static target to 100%, including the real libzip and libelf archives. Final strict LTO linkage failed with undefined aica::g_fly_rp and four miniupnpc functions (upnpDiscover, UPNP_GetValidIGD, freeUPNPDevlist, UPNP_AddPortMapping). No unresolved libzip or libelf symbols were reported. CI Validate, Runtime Browser Smoke and Security passed. The pinned port patch declares the global renderer timing counter inside namespace aica in two local scopes, so C++ resolves it to a nonexistent namespaced symbol. Declare the actual global counter at file scope and qualify both updates with ::, preserving the original instrumentation. Add the bundled miniupnpc archive already present in the CI log to the explicit final link and assert its presence. These are source/link fixes only; no new dummy symbols or weakened undefined-symbol policy. Rebuilt initialization and original ELF framebuffer acceptance remain unverified. The opaque upstream support object is still a distribution blocker. No production changes.
