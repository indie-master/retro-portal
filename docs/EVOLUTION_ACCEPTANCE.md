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
