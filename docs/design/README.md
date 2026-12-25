# RP-03 design review — BIT SHIFT

Standalone redesign proposal for owner review, not production code. Open `rp03-preview.html` locally in a browser; no server or network is required. Review navigation exposes home/catalog, platform, game detail, player, admin, TV and local ROM. Search/filter and details operate on synthetic homebrew fixture data only. Player and admin visuals are explicitly mock screens, not functional emulation or administration. Platform themes do not invent entries for empty platforms.

## Design direction

- Violet/ink backgrounds, electric cyan, hot pink, pale yellow and pixel borders; no rounded dashboard cards.
- Original in-house raster pixel illustrations; editable generator in `pixel-art.py` (Python with Pillow, emits JSON to stdout), no copied game art. Press Start 2P 400, Fontsource package 5.2.7, embedded under SIL OFL 1.1; license notice embedded in HTML. System body font for readability.
- Four platform-specific accent palettes, responsive grid and landscape player; EN/RU switch, optional CRT scanlines, controller-inspired TV focus navigation.
- The new mark is a concept, not a final approved logo or app icon. No music/UI sounds or real emulator actions. Final design, accessibility and device acceptance remain gated by the approved requirements.

## Verify

Use the repository's existing Playwright setup (same version as runtime CI). Run `node tests/rp03-design-preview.cjs` with `NODE_PATH` pointing to Playwright where applicable, optional `CHROMIUM_EXECUTABLE` and `RP03_SCREENSHOTS_DIR`. The test renders all seven screens at desktop and mobile widths and the landscape player, verifies navigation/interactions, and rejects page overflow, page errors and external HTTP(S) requests. Screenshots are optional and included in runtime CI artifacts.

This proposal supersedes the earlier charcoal/amber concept for review. Owner approval is still required by the RP-03 design gate before any live redesign implementation. No production modification or deployment.
