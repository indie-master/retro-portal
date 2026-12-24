# ADR-006 — Typed frontend build, stable static deployment

RP02-05 migrates authored portal and standalone demo entry points to strict TypeScript and Vite. Each entry emits a classic IIFE to its existing URL; HTML, API contracts, runtime asset paths, stable identifiers and save keys are preserved. Generated files remain tracked to retain existing static, container, installer and edge deployment contracts. CI verifies reproducibility from the pinned lockfile before runtime tests. No Node or Vite server is added to production runtime.

Shared typed helpers enforce existing ID hashing, escaping and DOM contracts. Low-level EmulatorJS mobile loader/player/disc adapters are retained as legacy interop boundaries; their vendor runtime ABI is not reimplemented. The existing public demo is separately built and tested without server API dependencies.

Design is a separate approval gate. RP02-05 does not overhaul the live interface; the review-only RP-03 proposal in docs/design is not a deployment artifact. An explicit owner decision and approval of the prototypes are needed before implementing the redesign. Existing requirements, roadmap, and acceptance documents are unchanged.
