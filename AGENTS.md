# Retro Portal

## Mandatory documentation

Read these files at the verified working HEAD before starting or resuming a stage:

- [EVOLUTION_SPEC.md](docs/EVOLUTION_SPEC.md): approved requirements. Do not silently reduce or reinterpret the approved scope.
- [EVOLUTION_ROADMAP.md](docs/EVOLUTION_ROADMAP.md): approved stage sequence; changes require explicit owner approval.
- [EVOLUTION_ACCEPTANCE.md](docs/EVOLUTION_ACCEPTANCE.md): acceptance criteria. Do not weaken or bypass gates to claim acceptance.
- [EVOLUTION_STATUS.md](docs/EVOLUTION_STATUS.md): factual checkpoint, exact tested SHA, evidence, outstanding work and blockers. Update it after each increment; do not treat progress as approval of changed requirements.
- AGENTS.md: mandatory working rules for all agents. If the authorities conflict, record the conflict and obtain owner clarification before changing scope or acceptance.

## Engineering rules
- Keep RP-00 on its maintenance branch. Start later stages only after their dependencies are accepted. Document substantial architectural decisions in `docs/adr/`.
- Use isolated staging, preserve existing data and authentication settings, and keep application containers non-root. Keep TLS verification enabled.
- Obtain owner approval before changing production, external Nginx, DNS or firewall, migrating production data, deleting user data, merging into main, or publishing releases.
- Record the actual checks and outstanding acceptance items in the status document. Keep automated and physical-device results distinct.
