/**
 * Property-based fuzzer with deterministic replay and SHA-256 witness digests.
 */
import crypto from "node:crypto";
import { Generator, shrink } from "./prng.mjs";

export function sha256Hex(obj) {
  const canonical = JSON.stringify(obj);
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function forAll(arbFn, propertyFn, opts = {}) {
  const seed = (opts.seed ?? 42) >>> 0;
  const runs = Math.max(1, Math.min(opts.runs ?? 100, 100000));
  const maxShrinks = opts.maxShrinks ?? 200;
  const gen = new Generator(seed);

  for (let i = 0; i < runs; i++) {
    const input = arbFn(gen, i);
    let passed = false;
    let error = null;
    try {
      passed = Boolean(propertyFn(input));
    } catch (err) {
      passed = false;
      error = err instanceof Error ? err.message : String(err);
    }
    if (!passed) {
      const { shrunk, shrinkSteps } = shrink(input, propertyFn, maxShrinks);
      const witness = {
        seed,
        failingRun: i,
        originalInput: input,
        shrunkInput: shrunk,
        shrinkSteps,
        error,
      };
      return {
        passed: false,
        runsExecuted: i + 1,
        seed,
        witness,
        witnessHash: sha256Hex(witness),
      };
    }
  }

  return {
    passed: true,
    runsExecuted: runs,
    seed,
    witness: null,
    witnessHash: sha256Hex({ passed: true, runs, seed }),
  };
}
