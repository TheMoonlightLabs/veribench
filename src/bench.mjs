/**
 * Deterministic HTTP/Worker benchmark & contract verifier.
 */
import { performance } from "node:perf_hooks";
import { computeStats, round4 } from "./stats.mjs";

export async function benchmarkEndpoint(url, opts = {}) {
  const runs = Math.max(1, Math.min(opts.runs ?? 20, 500));
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, runs));
  const method = (opts.method ?? "GET").toUpperCase();
  const headers = opts.headers ?? {};
  const body = opts.body !== undefined ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined;
  const expectedStatus = opts.expectedStatus ?? 200;
  const timeoutMs = opts.timeoutMs ?? 10000;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const latencies = [];
  const statusCounts = {};
  let errors = 0;
  let schemaFailures = 0;
  const bodyHashes = new Set();

  const tStart = performance.now();
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= runs) break;
      const reqStart = performance.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method,
          headers,
          body,
          signal: ctrl.signal,
        });
        const text = await res.text();
        const elapsed = performance.now() - reqStart;
        latencies.push(elapsed);
        const code = String(res.status);
        statusCounts[code] = (statusCounts[code] || 0) + 1;
        if (res.status !== expectedStatus) errors++;
        if (opts.schemaCheck) {
          let parsed = text;
          try { parsed = JSON.parse(text); } catch { /* leave as text */ }
          if (!opts.schemaCheck(parsed, res.status)) schemaFailures++;
        }
        // Track structural determinism (keys if JSON, else length bucket)
        try {
          const obj = JSON.parse(text);
          bodyHashes.add(Object.keys(obj).sort().join(","));
        } catch {
          bodyHashes.add(`text:${text.length}`);
        }
      } catch {
        const elapsed = performance.now() - reqStart;
        latencies.push(elapsed);
        statusCounts.ERR = (statusCounts.ERR || 0) + 1;
        errors++;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalDurationMs = performance.now() - tStart;
  const stats = computeStats(latencies, { totalDurationMs });

  return {
    url,
    method,
    runs,
    concurrency,
    expectedStatus,
    totalDurationMs: round4(totalDurationMs),
    statusCounts,
    errors,
    errorRate: round4(errors / runs),
    schemaFailures,
    deterministicSchema: bodyHashes.size <= 1,
    stats,
  };
}
