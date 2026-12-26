/**
 * Deterministic latency statistics & Welch's t-test regression detector.
 */

export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  if (p <= 0) return sorted[0];
  if (p >= 100) return sorted[sorted.length - 1];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

export function round4(n) {
  return Math.round(n * 10000) / 10000;
}

export function computeStats(samples, opts = {}) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error("samples must be a non-empty array of finite numbers");
  }
  const clean = [];
  for (const v of samples) {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      throw new Error("all samples must be non-negative finite numbers");
    }
    clean.push(v);
  }
  const sorted = clean.slice().sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let sqDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    sqDiff += d * d;
  }
  const variance = n > 1 ? sqDiff / (n - 1) : 0;
  const stddev = Math.sqrt(variance);
  const p25 = percentile(sorted, 25);
  const p50 = percentile(sorted, 50);
  const p75 = percentile(sorted, 75);
  const p90 = percentile(sorted, 90);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  const totalDurationMs = typeof opts.totalDurationMs === "number" && opts.totalDurationMs > 0
    ? opts.totalDurationMs
    : sum;
  const rps = totalDurationMs > 0 ? (n / (totalDurationMs / 1000)) : 0;

  return {
    count: n,
    min: round4(sorted[0]),
    max: round4(sorted[n - 1]),
    mean: round4(mean),
    stddev: round4(stddev),
    variance: round4(variance),
    p50: round4(p50),
    p90: round4(p90),
    p95: round4(p95),
    p99: round4(p99),
    iqr: round4(p75 - p25),
    rps: round4(rps),
  };
}

/**
 * Compare baseline vs candidate stats and flag regressions.
 * Supports either raw sample arrays or precomputed stats objects.
 */
export function compareReports(baseline, candidate, thresholds = {}) {
  const maxP95RegressionPct = thresholds.maxP95RegressionPct ?? 15;
  const maxErrorRateIncrease = thresholds.maxErrorRateIncrease ?? 0.01;

  const baseStats = Array.isArray(baseline) ? computeStats(baseline) : (baseline.stats || baseline);
  const candStats = Array.isArray(candidate) ? computeStats(candidate) : (candidate.stats || candidate);

  const meanDeltaMs = round4(candStats.mean - baseStats.mean);
  const meanDeltaPct = baseStats.mean > 0 ? round4(((candStats.mean - baseStats.mean) / baseStats.mean) * 100) : 0;
  const p95DeltaMs = round4(candStats.p95 - baseStats.p95);
  const p95DeltaPct = baseStats.p95 > 0 ? round4(((candStats.p95 - baseStats.p95) / baseStats.p95) * 100) : 0;

  // Welch's t-statistic
  const n1 = baseStats.count || 1;
  const n2 = candStats.count || 1;
  const v1 = baseStats.variance ?? (baseStats.stddev * baseStats.stddev);
  const v2 = candStats.variance ?? (candStats.stddev * candStats.stddev);
  const se = Math.sqrt(v1 / n1 + v2 / n2);
  const welchT = se > 0 ? round4((candStats.mean - baseStats.mean) / se) : 0;
  const statisticallySignificant = Math.abs(welchT) >= 1.96;

  const baseErr = baseline.errorRate ?? 0;
  const candErr = candidate.errorRate ?? 0;
  const errorRateDelta = round4(candErr - baseErr);

  const reasons = [];
  if (p95DeltaPct > maxP95RegressionPct) {
    reasons.push(`p95 regressed by +${p95DeltaPct}% (threshold +${maxP95RegressionPct}%)`);
  }
  if (errorRateDelta > maxErrorRateIncrease) {
    reasons.push(`errorRate increased by +${errorRateDelta} (threshold +${maxErrorRateIncrease})`);
  }
  if (statisticallySignificant && meanDeltaMs > 0 && meanDeltaPct > maxP95RegressionPct) {
    reasons.push(`statistically significant mean slowdown (Welch t=${welchT}, +${meanDeltaPct}%)`);
  }

  return {
    regression: reasons.length > 0,
    reasons,
    deltas: {
      meanDeltaMs,
      meanDeltaPct,
      p95DeltaMs,
      p95DeltaPct,
      errorRateDelta,
      welchT,
      statisticallySignificant,
    },
    baseline: baseStats,
    candidate: candStats,
  };
}
