# Retro Portal

- Read [the Evolution specification](docs/EVOLUTION_SPEC.md), [roadmap](docs/EVOLUTION_ROADMAP.md), [status](docs/EVOLUTION_STATUS.md), and [acceptance criteria](docs/EVOLUTION_ACCEPTANCE.md) before starting a stage.
- Keep RP-00 on its maintenance branch. Start later stages only after their dependencies are accepted. Document substantial architectural decisions in `docs/adr/`.
- Use isolated staging, preserve existing data and authentication settings, and keep application containers non-root. Keep TLS verification enabled.
- Obtain owner approval before changing production, external Nginx, DNS or firewall, migrating production data, deleting user data, merging into main, or publishing releases.
- Record the actual checks and outstanding acceptance items in the status document. Keep automated and physical-device results distinct.
