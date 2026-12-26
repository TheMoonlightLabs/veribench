/**
 * VeriBench Cloudflare Worker API (v1.0.0)
 * Zero external dependencies — Web Standards only (runs on Cloudflare Workers & Node 22).
 */

const MAX_BODY_BYTES = 256 * 1024;
const MAX_SAMPLES = 10000;
const MAX_VECTORS = 200;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const ADVERSARIAL_STRINGS = [
  "", " ", "\0", "\r\n\t", "null", "undefined", "NaN", "Infinity", "-0",
  "__proto__", "constructor", "prototype", "../etc/passwd",
  "<script>alert(1)</script>", "' OR '1'='1' --", "${7*7}", "{{7*7}}",
  "🚀🔥💀\u202eRTL",
];

const BOUNDARY_NUMBERS = [
  0, -0, 1, -1, 0.30000000000000004, 1e-12, 1e12,
  2147483647, -2147483648, 9007199254740991, -9007199254740991,
];

function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  if (p <= 0) return sorted[0];
  if (p >= 100) return sorted[sorted.length - 1];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function computeStats(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    sq += d * d;
  }
  const variance = n > 1 ? sq / (n - 1) : 0;
  return {
    count: n,
    min: round4(sorted[0]),
    max: round4(sorted[n - 1]),
    mean: round4(mean),
    stddev: round4(Math.sqrt(variance)),
    variance: round4(variance),
    p50: round4(percentile(sorted, 50)),
    p90: round4(percentile(sorted, 90)),
    p95: round4(percentile(sorted, 95)),
    p99: round4(percentile(sorted, 99)),
    iqr: round4(percentile(sorted, 75) - percentile(sorted, 25)),
    rps: sum > 0 ? round4(n / (sum / 1000)) : 0,
  };
}

async function sha256Hex(str) {
  const buf = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateVectors(seed, count, profile) {
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const vectors = [];
  for (let i = 0; i < count; i++) {
    if (profile === "security") {
      vectors.push({
        payload: pick(ADVERSARIAL_STRINGS),
        header: pick(["X-Forwarded-For: 127.0.0.1", "Host: evil.local", "Content-Type: application/json"]),
        query: `?q=${encodeURIComponent(pick(ADVERSARIAL_STRINGS))}`,
      });
    } else if (profile === "boundary") {
      vectors.push({
        number: pick(BOUNDARY_NUMBERS),
        length: pick([0, 1, 255, 256, 65535]),
        empty: pick(["", [], {}, null]),
      });
    } else if (profile === "http") {
      vectors.push({
        method: pick(["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"]),
        path: pick(["/", "/health", "/api/stats", "/../etc/passwd", "/%00", "/?a=1&a=2"]),
        body: { id: int(-100, 100), tag: pick(ADVERSARIAL_STRINGS) },
      });
    } else {
      vectors.push({
        id: int(-1000, 1000),
        flag: rng() < 0.5,
        value: pick(BOUNDARY_NUMBERS),
        text: pick(ADVERSARIAL_STRINGS),
      });
    }
  }
  return vectors;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

async function readJsonBody(request) {
  const cl = request.headers.get("content-length");
  if (cl && Number(cl) > MAX_BODY_BYTES) {
    return { error: jsonResponse({ ok: false, error: "Payload too large (max 256KiB)" }, 413) };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { error: jsonResponse({ ok: false, error: "Payload too large (max 256KiB)" }, 413) };
  }
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: jsonResponse({ ok: false, error: "Invalid JSON body" }, 400) };
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (pathname === "/health") {
      if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      return jsonResponse({
        ok: true,
        service: "veribench",
        version: "1.1.0",
        ts: new Date().toISOString(),
      });
    }

    if (pathname === "/") {
      if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      return jsonResponse({
        ok: true,
        service: "veribench",
        version: "1.2.0",
        repo: "https://github.com/TheMoonlightLabs/veribench",
        endpoints: [
          "GET /health",
          "GET /openapi.json",
          "POST /api/stats",
          "POST /api/fuzz/generate",
          "POST /api/diff",
          "POST /api/shrink",
        ],
      });
    }

    if (pathname === "/openapi.json") {
      if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      return jsonResponse({
        openapi: "3.1.0",
        info: {
          title: "VeriBench API",
          version: "1.2.0",
          description: "Deterministic property-based fuzzer, O(log N) shrinking witness engine, and Welch t-test benchmark statistics API.",
        },
        servers: [{ url: "https://an-rhea-veribench.moonlightlabs.workers.dev" }],
        paths: {
          "/health": { get: { summary: "Service health & endpoint catalog", responses: { "200": { description: "OK" } } } },
          "/openapi.json": { get: { summary: "OpenAPI 3.1.0 specification", responses: { "200": { description: "OK" } } } },
          "/api/stats": { post: { summary: "Compute p50/p90/p95/p99/IQR/stddev/RPS from latency samples", responses: { "200": { description: "Stats JSON" } } } },
          "/api/fuzz/generate": { post: { summary: "Generate deterministic seeded fuzz corpus with SHA-256 hash", responses: { "200": { description: "Corpus JSON" } } } },
          "/api/diff": { post: { summary: "Welch t-test & p95 regression diff between baseline and candidate samples", responses: { "200": { description: "Diff JSON" } } } },
          "/api/shrink": { post: { summary: "Deterministic O(log N) minimal counterexample shrinker with witnessHash", responses: { "200": { description: "Witness JSON" } } } },
        },
      });
    }

    if (pathname === "/api/stats") {
      if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      const { data, error } = await readJsonBody(request);
      if (error) return error;
      if (!data || !Array.isArray(data.samples) || data.samples.length === 0) {
        return jsonResponse({ ok: false, error: "samples must be a non-empty array of numbers" }, 400);
      }
      if (data.samples.length > MAX_SAMPLES) {
        return jsonResponse({ ok: false, error: `samples exceeds max limit (${MAX_SAMPLES})` }, 400);
      }
      for (const v of data.samples) {
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
          return jsonResponse({ ok: false, error: "all samples must be non-negative finite numbers" }, 400);
        }
      }
      const stats = computeStats(data.samples);
      return jsonResponse({ ok: true, stats });
    }

    if (pathname === "/api/fuzz/generate") {
      if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      const { data, error } = await readJsonBody(request);
      if (error) return error;
      const seed = Number.isFinite(Number(data?.seed)) ? (Number(data.seed) >>> 0) : 42;
      const count = data?.count !== undefined ? Number(data.count) : 10;
      const profile = String(data?.profile || "json");
      if (!Number.isInteger(count) || count < 1 || count > MAX_VECTORS) {
        return jsonResponse({ ok: false, error: `count must be an integer between 1 and ${MAX_VECTORS}` }, 400);
      }
      if (!["json", "http", "boundary", "security"].includes(profile)) {
        return jsonResponse({ ok: false, error: "profile must be one of: json, http, boundary, security" }, 400);
      }
      const vectors = generateVectors(seed, count, profile);
      const corpusHash = await sha256Hex(JSON.stringify(vectors));
      return jsonResponse({ ok: true, seed, profile, count, corpusHash, vectors });
    }

    if (pathname === "/api/diff") {
      if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      const { data, error } = await readJsonBody(request);
      if (error) return error;
      if (!data?.baseline || !data?.candidate) {
        return jsonResponse({ ok: false, error: "baseline and candidate are required" }, 400);
      }
      const validArr = (a) => Array.isArray(a) && a.length > 0 && a.length <= MAX_SAMPLES && a.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
      if (!validArr(data.baseline) || !validArr(data.candidate)) {
        return jsonResponse({ ok: false, error: "baseline and candidate must be non-empty arrays of non-negative numbers" }, 400);
      }
      const maxPct = Number.isFinite(Number(data.maxP95RegressionPct)) ? Number(data.maxP95RegressionPct) : 15;
      const b = computeStats(data.baseline);
      const c = computeStats(data.candidate);
      const meanDeltaMs = round4(c.mean - b.mean);
      const meanDeltaPct = b.mean > 0 ? round4(((c.mean - b.mean) / b.mean) * 100) : 0;
      const p95DeltaMs = round4(c.p95 - b.p95);
      const p95DeltaPct = b.p95 > 0 ? round4(((c.p95 - b.p95) / b.p95) * 100) : 0;
      const se = Math.sqrt(b.variance / b.count + c.variance / c.count);
      const welchT = se > 0 ? round4((c.mean - b.mean) / se) : 0;
      const reasons = [];
      if (p95DeltaPct > maxPct) reasons.push(`p95 regressed by +${p95DeltaPct}% (threshold +${maxPct}%)`);
      if (Math.abs(welchT) >= 1.96 && meanDeltaMs > 0 && meanDeltaPct > maxPct) {
        reasons.push(`statistically significant mean slowdown (Welch t=${welchT}, +${meanDeltaPct}%)`);
      }
      return jsonResponse({
        ok: true,
        regression: reasons.length > 0,
        reasons,
        deltas: { meanDeltaMs, meanDeltaPct, p95DeltaMs, p95DeltaPct, welchT, statisticallySignificant: Math.abs(welchT) >= 1.96 },
        baseline: b,
        candidate: c,
      });
    }

    if (pathname === "/api/shrink") {
      if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      const { data, error } = await readJsonBody(request);
      if (error) return error;
      const value = Number(data?.value);
      const threshold = Number(data?.threshold);
      if (!Number.isFinite(value) || !Number.isFinite(threshold)) {
        return jsonResponse({ ok: false, error: "value and threshold must be finite numbers" }, 400);
      }
      // Deterministic O(log N) binary shrink toward threshold for predicate (x < threshold)
      let curr = Math.trunc(value);
      let steps = 0;
      const fails = (x) => !(x < threshold);
      if (!fails(curr)) {
        return jsonResponse({ ok: true, alreadyPasses: true, input: curr, shrunk: curr, shrinkSteps: 0 });
      }
      let lo = Math.trunc(threshold) - 1;
      let hi = curr;
      while (lo + 1 < hi && steps < 64) {
        steps++;
        const mid = Math.trunc((lo + hi) / 2);
        if (fails(mid)) hi = mid;
        else lo = mid;
      }
      const witness = { input: curr, threshold, shrunk: hi, shrinkSteps: steps };
      const witnessHash = await sha256Hex(JSON.stringify(witness));
      return jsonResponse({ ok: true, ...witness, witnessHash });
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
