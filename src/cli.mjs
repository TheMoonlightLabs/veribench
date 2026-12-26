#!/usr/bin/env node
/**
 * veribench CLI: fuzz | bench | diff
 */
import fs from "node:fs";
import { Generator } from "./prng.mjs";
import { sha256Hex } from "./fuzzer.mjs";
import { benchmarkEndpoint } from "./bench.mjs";
import { compareReports } from "./stats.mjs";

const [cmd, ...args] = process.argv.slice(2);

function usage() {
  console.log(`veribench v1.0.0 — Deterministic Property Fuzzer & HTTP Benchmark Suite
Usage:
  veribench fuzz [--seed 42] [--count 20] [--profile json|http|boundary|security]
  veribench bench <url> [--runs 20] [--concurrency 4] [--status 200]
  veribench diff <baseline.json> <candidate.json> [--max-p95-pct 15]`);
}

function getFlag(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1 || i + 1 >= args.length) return fallback;
  return args[i + 1];
}

if (!cmd || cmd === "-h" || cmd === "--help") {
  usage();
  process.exit(0);
}

if (cmd === "fuzz") {
  const seed = Number(getFlag("--seed", 42));
  const count = Math.min(200, Math.max(1, Number(getFlag("--count", 10))));
  const profile = getFlag("--profile", "json");
  const gen = new Generator(seed);
  const vectors = Array.from({ length: count }, () => gen.generateVector(profile));
  console.log(JSON.stringify({ seed, profile, count, corpusHash: sha256Hex(vectors), vectors }, null, 2));
} else if (cmd === "bench") {
  const url = args[0];
  if (!url) {
    console.error("Missing <url>");
    process.exit(2);
  }
  const runs = Number(getFlag("--runs", 20));
  const concurrency = Number(getFlag("--concurrency", 4));
  const expectedStatus = Number(getFlag("--status", 200));
  const report = await benchmarkEndpoint(url, { runs, concurrency, expectedStatus });
  console.log(JSON.stringify(report, null, 2));
  if (report.errors > 0 || report.schemaFailures > 0) process.exit(1);
} else if (cmd === "diff") {
  const [basePath, candPath] = args;
  if (!basePath || !candPath) {
    console.error("Missing <baseline.json> <candidate.json>");
    process.exit(2);
  }
  const base = JSON.parse(fs.readFileSync(basePath, "utf8"));
  const cand = JSON.parse(fs.readFileSync(candPath, "utf8"));
  const maxP95RegressionPct = Number(getFlag("--max-p95-pct", 15));
  const diff = compareReports(base, cand, { maxP95RegressionPct });
  console.log(JSON.stringify(diff, null, 2));
  if (diff.regression) process.exit(1);
} else {
  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exit(2);
}
