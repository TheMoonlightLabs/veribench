import test from "node:test";
import assert from "node:assert/strict";
import { Generator, mulberry32, shrink } from "../src/prng.mjs";
import { computeStats, compareReports } from "../src/stats.mjs";
import { forAll } from "../src/fuzzer.mjs";
import { benchmarkEndpoint } from "../src/bench.mjs";
import worker from "../worker/index.mjs";

test("mulberry32 and Generator are strictly deterministic for same seed", () => {
  const g1 = new Generator(1337);
  const g2 = new Generator(1337);
  const v1 = Array.from({ length: 15 }, () => g1.generateVector("json"));
  const v2 = Array.from({ length: 15 }, () => g2.generateVector("json"));
  assert.deepEqual(v1, v2);
  assert.equal(mulberry32(99)(), mulberry32(99)());
});

test("shrink minimizes failing numeric and array counterexamples", () => {
  const rNum = shrink(500, (n) => n < 10);
  assert.equal(rNum.shrunk, 10);

  const rArr = shrink([1, 2, 99, 4, 5], (arr) => !arr.some((x) => x > 50));
  assert.equal(rArr.shrunk.length, 1);
  assert.equal(rArr.shrunk[0], 51);
});

test("forAll finds reproducible counterexample with SHA-256 witnessHash", () => {
  const res1 = forAll((g) => g.int(0, 100), (n) => n < 42, { seed: 7, runs: 200 });
  const res2 = forAll((g) => g.int(0, 100), (n) => n < 42, { seed: 7, runs: 200 });
  assert.equal(res1.passed, false);
  assert.equal(res1.witness.shrunkInput, 42);
  assert.equal(res1.witnessHash, res2.witnessHash);
  assert.match(res1.witnessHash, /^[0-9a-f]{64}$/);
});

test("computeStats and compareReports detect statistically significant regression", () => {
  const base = [10, 11, 10.5, 11.2, 10.8, 10.9, 11.1, 10.7];
  const cand = [20, 21, 20.5, 21.2, 20.8, 20.9, 21.1, 20.7];
  const st = computeStats(base);
  assert.equal(st.count, 8);
  assert.equal(st.min, 10);
  assert.equal(st.max, 11.2);
  const diff = compareReports(base, cand, { maxP95RegressionPct: 15 });
  assert.equal(diff.regression, true);
  assert.equal(diff.deltas.statisticallySignificant, true);
  assert.ok(diff.reasons.length >= 1);
});

test("benchmarkEndpoint verifies determinism and status histogram", async () => {
  const fakeFetch = async () => new Response(JSON.stringify({ ok: true, id: 1 }), { status: 200 });
  const rep = await benchmarkEndpoint("https://example.test/health", {
    runs: 6,
    concurrency: 2,
    expectedStatus: 200,
    fetchImpl: fakeFetch,
    schemaCheck: (body) => body?.ok === true,
  });
  assert.equal(rep.errors, 0);
  assert.equal(rep.schemaFailures, 0);
  assert.equal(rep.deterministicSchema, true);
  assert.equal(rep.statusCounts["200"], 6);
});

test("Cloudflare Worker endpoints: /health, /api/stats, /api/fuzz/generate, /api/diff & error handling", async () => {
  // /health
  const rHealth = await worker.fetch(new Request("https://veribench.test/health"));
  assert.equal(rHealth.status, 200);
  const jHealth = await rHealth.json();
  assert.equal(jHealth.ok, true);
  assert.equal(jHealth.service, "veribench");

  // /api/stats valid
  const rStats = await worker.fetch(new Request("https://veribench.test/api/stats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ samples: [10, 20, 30, 40, 50] }),
  }));
  assert.equal(rStats.status, 200);
  const jStats = await rStats.json();
  assert.equal(jStats.stats.p50, 30);

  // /api/stats invalid
  const rBad = await worker.fetch(new Request("https://veribench.test/api/stats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ samples: [-5] }),
  }));
  assert.equal(rBad.status, 400);

  // /api/fuzz/generate deterministic
  const reqFuzz = () => new Request("https://veribench.test/api/fuzz/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seed: 42, count: 5, profile: "security" }),
  });
  const f1 = await (await worker.fetch(reqFuzz())).json();
  const f2 = await (await worker.fetch(reqFuzz())).json();
  assert.equal(f1.ok, true);
  assert.equal(f1.corpusHash, f2.corpusHash);
  assert.equal(f1.vectors.length, 5);

  // /api/diff
  const rDiff = await worker.fetch(new Request("https://veribench.test/api/diff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseline: [10, 11, 10], candidate: [25, 26, 25] }),
  }));
  assert.equal(rDiff.status, 200);
  const jDiff = await rDiff.json();
  assert.equal(jDiff.regression, true);

  // /api/shrink
  const rShrink = await worker.fetch(new Request("https://veribench.test/api/shrink", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value: 5000, threshold: 42 }),
  }));
  assert.equal(rShrink.status, 200);
  const jShrink = await rShrink.json();
  assert.equal(jShrink.ok, true);
  assert.equal(jShrink.shrunk, 42);
  assert.match(jShrink.witnessHash, /^[0-9a-f]{64}$/);

  // 405 & 404
  const r405 = await worker.fetch(new Request("https://veribench.test/api/stats", { method: "GET" }));
  assert.equal(r405.status, 405);
  const r404 = await worker.fetch(new Request("https://veribench.test/nope"));
  assert.equal(r404.status, 404);
});

test("Cloudflare Worker /openapi.json exposes valid OpenAPI 3.1.0 contract", async () => {
  const res = await worker.fetch(new Request("https://veribench.test/openapi.json"));
  assert.equal(res.status, 200);
  const spec = await res.json();
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.info && spec.info.title);
  for (const p of ["/health", "/openapi.json", "/api/stats", "/api/fuzz/generate", "/api/diff", "/api/shrink"]) {
    assert.ok(spec.paths && spec.paths[p], `Missing OpenAPI path: ${p}`);
  }
});
