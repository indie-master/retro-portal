# RP-01 regression baseline — verified evidence

Date: 2026-12-16. Development gate: baseline-accepted for the measured maintenance application and documented regression contracts, not general production capacity or feature acceptance.

## Exact evidence

- Audit PR #37 head `6267c93bb63e7d219463201ac0182b930b481b12`, CI merge checkout `e08b78cb16d1e7858f81fe2b0cfa4dcb414d8eff`. Both Git commits have tree `5eeb6233f67051eef6ff38ad3bf7f13ff015fceb`; verified the merge checkout parents against the PR base/head. No source discrepancy.
- [CI 49756998339](https://github.com/indie-master/retro-portal/actions/runs/49756998339), [Security 49756998552](https://github.com/indie-master/retro-portal/actions/runs/49756998552), [Runtime 49756998442](https://github.com/indie-master/retro-portal/actions/runs/49756998442): 6/6 successful jobs. Validate log: five legacy contract tests and three image tests, 8 PASS, 0 FAIL. Runtime job 153282201560 explicitly completed the load matrix and exact catalog restoration, including real Range checks, not merely job success.
- [Artifact 16977989185](https://github.com/indie-master/retro-portal/actions/runs/49756998442/artifacts/16977989185), 538650 bytes. Downloaded, SHA-256 matched API digest `1e957d5925278b96f4fd5e53e0c1e89ba7c2f6f9773552fb286a3d3bd9474bc9`, ZIP integrity passed. Inspected baseline.json, catalog-load.json, docker-stats.jsonl and both PNGs. Archive expires 2026-12-30; this report retains numeric evidence. JSON checkout equals verified CI merge checkout, complete=true and restored=true. No production file was involved.

## Reference profile

Actual CI reference: Linux x64, Intel Xeon Platinum 8573C, 4 visible CPUs, 16759283712 bytes RAM (15.61 GiB), Node 22.23.5, Chromium 158.0.8127.88, pinned EmulatorJS 4.2.3. Desktop viewport 1440x900; mobile viewport 390x844, touch emulated, deviceScaleFactor 1. Local loopback HTTP; metadata disabled. Use these same workload parameters for future comparative observations and record actual runner specifications. A GitHub-hosted runner is not a performance guarantee on a VPS.

Physical compatibility references, as reported in the earlier project handoff: iPhone 12 mini, iOS 18.6.2, Safari 18.6.2; desktop Windows 11, Intel Core i5-8400, 16 GB RAM, Chrome 131. These are reported device profiles, not fresh machine inspection. Owner physical matrix: 8 PASS, CTR Time Trial FAIL (#36, accepted exception); do not infer field LCP/INP/FPS, Android, macOS Safari, Firefox or all supported core compatibility. For future device retests record current browser/OS versions and hardware, with separate actual-device performance measurements in RP-04/05/13. Previous host inventory records for yacht-91 conflict, so do not use those for capacity calculations; use the measured CI reference for development comparison, collect a fresh read-only host profile before production sizing or migration. Production remains on the existing application/controller pins. No live load testing.

## Measured results

Ten playable entries, 30 sequential requests per endpoint, 100 ms delay: catalog p50/p95 7.20/9.16 ms, max 20.45 ms, mean 9107 bytes; activity 12.16/14.35 ms, max 17.54 ms, mean 727 bytes. First visible card desktop 280.60 ms, mobile viewport 201.06 ms. LCP candidate desktop 296.84 ms, mobile 156.35 ms. These are repeat measurements, not field Core Web Vitals. Both screenshots decoded and visually inspected; desktop shows landing and library heading, mobile shows landing/CTA with library below fold. Neither is a screenshot of gameplay, nor a full catalog scroll baseline. Retain existing real guest execution tests; capture game/admin/scroll visual states in subsequent design/player work.

Load fixture: one lawful homebrew ROM copied into unique paths, one shared core and cover; 30/100/500 playable entries; two repeats; one or four concurrent clients; 20 requests per endpoint per profile; 250 ms interval between completed batches. Cold = first catalog request after backend restart, not cold OS disk. Warm timings include HTTP body read and exclude client JSON validation. P95 per repeat is nearest rank, 20 samples (not a population estimate).

| Games | Repeat | Clients | Catalog p95 ms | Activity p95 ms | Catalog bytes | Backend RAM after load MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 1 | 1 | 7.11 | 16.93 | 28862 | 34.12 |
| 30 | 1 | 4 | 27.73 | 31.97 | 28862 | 35.82 |
| 30 | 2 | 1 | 6.83 | 13.63 | 28862 | 34.13 |
| 30 | 2 | 4 | 26.99 | 31.55 | 28862 | 34.77 |
| 100 | 1 | 1 | 20.87 | 27.04 | 96203 | 50.77 |
| 100 | 1 | 4 | 43.66 | 80.20 | 96203 | 56.51 |
| 100 | 2 | 1 | 19.80 | 26.50 | 96203 | 49.75 |
| 100 | 2 | 4 | 44.79 | 81.17 | 96203 | 56.46 |
| 500 | 1 | 1 | 61.05 | 83.71 | 481403 | 84.01 |
| 500 | 1 | 4 | 215.17 | 331.07 | 481403 | 167.50 |
| 500 | 2 | 1 | 58.60 | 86.36 | 481403 | 84.36 |
| 500 | 2 | 4 | 209.36 | 335.43 | 481403 | 170.30 |

| Games | Cold repeat 1 ms | Cold repeat 2 ms |
| ---: | ---: | ---: |
| 30 | 69.05 | 69.25 |
| 100 | 93.80 | 82.60 |
| 500 | 150.29 | 149.02 |

Resource point samples: metadata 9.266 MiB (disabled worker), web 7.246–7.98 MiB, backend 34.12–170.30 MiB. CPU measurements taken after each completed load group, not during peak requests: backend 0–0.12%, metadata 0–0.01%, web 0–0.04%; not useful as sustained CPU capacity estimates. End-of-matrix backend memory remained about 170 MiB even after restoring the initial fixture. This is not proof of a leak, since Node allocator/heap retention is possible; add longer sustained and recovery sampling in RP-02. No production capacity extrapolation.

## Interpretation and gate

- All 12 warm profiles and six cold samples completed; all measured catalog p95 values meet the specification's preliminary 300 ms catalog target for this synthetic workload. Activity exceeded 300 ms twice (500 records/four clients). This is a separate engineering finding, not a failure of the stated catalog-only target. Large list response is 481403 bytes; repeated full-catalog hydration is a plausible source-level explanation, not profiler-proven attribution.
- RP-02 must avoid repeated full catalog hydration for activity and detail, establish indexed/paginated contracts and bound response/memory while preserving current public API compatibility. Compare against the same workload, add constrained staging profile, continuous resource sampling, realistic mixed-platform fixture, and failure tests; no blanket speedup claim or artificial hard gate derived from a single runner.
- All five read-only legacy contract tests passed; actual migration remains to be implemented and verified in RP-02.
- P0 findings are accepted as mandatory engineering work, not security waivers. RP01-01/02/04 gate writable architecture acceptance; RP01-03 requires explicit publication-versus-access contract in RP-02 and enforcement before dependent private catalog/account/edge/public release features. Keep separate maintenance hotfix path for urgent live security defects; no production modification by this checkpoint.
- RP-01 deliverables (inventory, API/data map, ADR, regression register, reproducible source/load/legacy tests, reference profile, inspected evidence and prioritized remediation) are available. Engineering baseline accepted for starting RP-02 development on a separate branch. This does not certify full compatibility, actual production resource capacity, field device metrics, architecture-accepted, or general release. These outstanding checks are assigned to subsequent stages, not silently marked PASS. The evidence applies to the tested tree above, not future changes.
