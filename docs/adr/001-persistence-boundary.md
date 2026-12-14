# ADR-001: Preserve the maintenance baseline and introduce a single persistence boundary

Status: proposed engineering decision for RP-02, consistent with the accepted Evolution specification. No production change.

## Context

RP-00.2 is owner-accepted with CTR exception. The running application uses JSON and local assets. server.js serializes most catalog writes, but admin-library.js wraps http.createServer and writes the same file separately. Metadata is a worker using the admin API. Standalone, edge, static demo and local player have different capabilities.

## Decision

Carry the tested application SHA and controller SHA as independent operational pins. Build Evolution in a separate branch. Keep a modular Node backend, TypeScript/Vite client and shared contracts, PostgreSQL as the authoritative structured store, and ROM/BIOS/artwork outside the DB. Make a single repository/service boundary own catalog mutation, variant identity and transaction semantics. Use one authentication/authorization boundary; separate file serving and authorization policy. Introduce explicit legacy import with stable IDs, validation, retained originals, repeatability and rollback. New accounts and cloud saves remain their approved later stages; do not add them in RP-02 merely to demonstrate a DB.

## Alternatives

Keeping JSON as the long-term shared store does not solve concurrent mutation and durable job requirements. Independent microservices introduce operational and transaction complexity without an approved scale requirement. Rewriting all clients and changing production simultaneously makes regression and rollback evidence meaningless.

## Consequences

Old API and player behaviors become explicit contracts. Fixtures and baseline artifact precede architecture changes. Staging migration is mandatory before owner-approved cutover; production continues with pinned RP-00.2. Existing edge behavior stays supported; no edge-pool rollout. Source risks in RP01_ENGINEERING_AUDIT.md need owners and disposition before the corresponding release gates. CTR remains issue #36.
