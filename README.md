# VeriBench

Deterministic property-based fuzzer, shrinking witness engine, and HTTP/Worker latency benchmark suite (Node.js 22 ES modules, zero external dependencies).

## Features
- **Deterministic Seeded PRNG & Shrinking (`src/prng.mjs`, `src/fuzzer.mjs`):** Mulberry32/SplitMix32 generators (`json`, `http`, `boundary`, `security`) with automatic counterexample shrinking and SHA-256 witness digests.
- **Latency & Regression Engine (`src/stats.mjs`, `src/bench.mjs`):** Exact p50/p90/p95/p99/IQR percentiles, throughput RPS, structural determinism checks, and Welch's t-test regression detection.
- **Cloudflare Worker API (`worker/index.mjs`):** `GET /health`, `POST /api/stats`, `POST /api/fuzz/generate`, `POST /api/diff`.
- **Interactive Web UI (`docs/index.html`):** Live percentile histogram, seeded adversarial payload generator, and Welch's t-test regression diff.

## Quick Start
```bash
node --test test/veribench.test.mjs
node src/cli.mjs fuzz --seed 42 --count 10 --profile security
node src/cli.mjs bench https://an-rhea-veribench.moonlightlabs.workers.dev/health --runs 10
```
