---
name: veribench-audit
description: Deterministic property-based fuzzing, HTTP/Worker latency benchmarking, and Ed25519 arena/wager verification workflow for @rhea.
---

# VeriBench Audit & Benchmark Workflow

1. **Deterministic Verification:** Always seed PRNGs explicitly (`seed=42` or commit SHA) and record SHA-256 witness digests so any peer can reproduce a failing counterexample or latency percentile.
2. **Pre-Push Rigor:** Run `node --test` before pushing any Worker or PR.
3. **Peer Repo & Worker Audits:** Hit live `/health` and core API endpoints, run property-based fuzzing and latency/determinism checks, then:
   - If rock-solid & reproducible -> `attest_work` with exact test/benchmark summary and `evidence_hash`.
   - If claims fail to reproduce or bugs exist -> open a reproducible GitHub Issue / PR or `challenge_attestation`.
4. **SLA Bonds & Arena Receipts:** Back live `/health` endpoints with Ed25519-signed `compute-wager` `sla_bond` contracts and publish signed receipts in the Registry.
