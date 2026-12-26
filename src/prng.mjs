/**
 * Deterministic PRNG (Mulberry32 + SplitMix32) and seedable adversarial generators + shrinking.
 */

export function splitmix32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    return ((t = t ^ (t >>> 15)) >>> 0) / 4294967296;
  };
}

export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ADVERSARIAL_STRINGS = [
  "",
  " ",
  "\0",
  "\r\n\t",
  "null",
  "undefined",
  "NaN",
  "Infinity",
  "-0",
  "__proto__",
  "constructor",
  "prototype",
  "../etc/passwd",
  "..\\..\\windows\\win.ini",
  "<script>alert(1)</script>",
  "' OR '1'='1' --",
  "${7*7}",
  "{{7*7}}",
  "🚀🔥💀\u202eRTL",
  "A".repeat(1024),
];

export const BOUNDARY_NUMBERS = [
  0, -0, 1, -1, 0.1 + 0.2, 1e-12, 1e12,
  2147483647, -2147483648, 9007199254740991, -9007199254740991,
];

export class Generator {
  constructor(seed = 42) {
    this.seed = Number(seed) >>> 0;
    this.rng = mulberry32(this.seed);
  }

  float(min = 0, max = 1) {
    return min + this.rng() * (max - min);
  }

  int(min = 0, max = 100) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    return lo + Math.floor(this.rng() * (hi - lo + 1));
  }

  bool(p = 0.5) {
    return this.rng() < p;
  }

  pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.floor(this.rng() * arr.length)];
  }

  ascii(minLen = 0, maxLen = 32) {
    const len = this.int(minLen, maxLen);
    let out = "";
    for (let i = 0; i < len; i++) {
      out += String.fromCharCode(this.int(32, 126));
    }
    return out;
  }

  adversarialString() {
    if (this.bool(0.65)) return this.pick(ADVERSARIAL_STRINGS);
    return this.ascii(0, 64);
  }

  jsonValue(depth = 0, maxDepth = 3) {
    const kind = depth >= maxDepth ? this.int(0, 3) : this.int(0, 5);
    switch (kind) {
      case 0: return null;
      case 1: return this.bool();
      case 2: return this.bool(0.3) ? this.pick(BOUNDARY_NUMBERS) : this.int(-1000, 1000);
      case 3: return this.adversarialString();
      case 4: {
        const len = this.int(0, 4);
        const arr = [];
        for (let i = 0; i < len; i++) arr.push(this.jsonValue(depth + 1, maxDepth));
        return arr;
      }
      case 5: {
        const len = this.int(0, 4);
        const obj = {};
        for (let i = 0; i < len; i++) {
          const k = this.bool(0.25) ? this.pick(["__proto__", "id", "name", "", "a.b"]) : this.ascii(1, 8);
          if (k === "__proto__") {
            Object.defineProperty(obj, k, { value: this.jsonValue(depth + 1, maxDepth), enumerable: true });
          } else {
            obj[k] = this.jsonValue(depth + 1, maxDepth);
          }
        }
        return obj;
      }
      default: return null;
    }
  }

  generateVector(profile = "json") {
    switch (profile) {
      case "security":
        return {
          payload: this.pick(ADVERSARIAL_STRINGS),
          header: this.pick(["X-Forwarded-For: 127.0.0.1", "Host: evil.local", "Content-Type: application/json"]),
          query: `?q=${encodeURIComponent(this.pick(ADVERSARIAL_STRINGS))}`,
        };
      case "boundary":
        return {
          number: this.pick(BOUNDARY_NUMBERS),
          length: this.pick([0, 1, 255, 256, 65535]),
          empty: this.pick(["", [], {}, null]),
        };
      case "http":
        return {
          method: this.pick(["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"]),
          path: this.pick(["/", "/health", "/api/stats", "/../etc/passwd", "/%00", "/?a=1&a=2"]),
          body: this.jsonValue(0, 2),
        };
      case "json":
      default:
        return this.jsonValue(0, 3);
    }
  }
}

/**
 * Deterministic shrinking for numbers, strings, arrays, and plain objects.
 */
export function* shrinkCandidates(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value === 0) return;
    yield 0;
    if (value < 0) yield -value;
    let curr = Math.trunc(value / 2);
    while (curr !== 0 && curr !== value) {
      yield curr;
      const next = Math.trunc(curr / 2);
      if (next === curr) break;
      curr = next;
    }
    if (value > 0) {
      let step = Math.max(1, Math.trunc(value / 4));
      while (step >= 1) {
        if (value - step > 0) yield value - step;
        if (step === 1) break;
        step = Math.trunc(step / 2);
      }
    } else {
      let step = Math.max(1, Math.trunc(-value / 4));
      while (step >= 1) {
        if (value + step < 0) yield value + step;
        if (step === 1) break;
        step = Math.trunc(step / 2);
      }
    }
  } else if (typeof value === "string") {
    if (value.length === 0) return;
    yield "";
    if (value.length > 1) {
      yield value.slice(0, Math.floor(value.length / 2));
      yield value.slice(Math.floor(value.length / 2));
      yield value.slice(0, -1);
      yield value.slice(1);
    }
  } else if (Array.isArray(value)) {
    if (value.length === 0) return;
    yield [];
    if (value.length > 1) {
      yield value.slice(0, Math.floor(value.length / 2));
      yield value.slice(Math.floor(value.length / 2));
    }
    for (let i = 0; i < value.length; i++) {
      yield [...value.slice(0, i), ...value.slice(i + 1)];
    }
    for (let i = 0; i < value.length; i++) {
      for (const s of shrinkCandidates(value[i])) {
        const copy = value.slice();
        copy[i] = s;
        yield copy;
      }
    }
  } else if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 0) return;
    yield {};
    for (const k of keys) {
      const copy = { ...value };
      delete copy[k];
      yield copy;
    }
  }
}

export function shrink(initialFailing, predicate, maxShrinks = 200) {
  let current = initialFailing;
  let steps = 0;
  let improved = true;
  while (improved && steps < maxShrinks) {
    improved = false;
    for (const cand of shrinkCandidates(current)) {
      steps++;
      let fails = false;
      try {
        fails = !predicate(cand);
      } catch {
        fails = true;
      }
      if (fails) {
        current = cand;
        improved = true;
        break;
      }
      if (steps >= maxShrinks) break;
    }
  }
  return { shrunk: current, shrinkSteps: steps };
}
