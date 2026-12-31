import { getProblemKey, getProblemUrl, normalizeProblem } from "./analytics.js";

export const PRACTICE_TOPICS = Object.freeze([
  { id: "dp", label: "Dynamic Programming (DP)" },
  { id: "graphs", label: "Graphs" },
  { id: "trees", label: "Trees" },
  { id: "binary search", label: "Binary Search" },
  { id: "greedy", label: "Greedy" },
  { id: "data structures", label: "Data Structures" },
  { id: "constructive algorithms", label: "Constructive Algorithms" },
  { id: "number theory", label: "Number Theory" },
  { id: "strings", label: "Strings" },
  { id: "two pointers", label: "Two Pointers" },
  { id: "bitmasks", label: "Bitmasks" },
  { id: "math", label: "Math" },
]);

export const LADDER_TIERS = Object.freeze([
  { id: "800-1200", label: "Foundation (800–1200)", min: 800, max: 1200 },
  { id: "1200-1600", label: "Intermediate (1200–1600)", min: 1200, max: 1600 },
  { id: "1600-2000", label: "Advanced (1600–2000)", min: 1600, max: 2000 },
  { id: "2000-2400", label: "Master (2000–2400)", min: 2000, max: 2400 },
]);

function createSeededRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a progressive rating-bucketed topic ladder (e.g. DP 1200 -> 1600)
 * tracking user solved/attempted state on every problem.
 */
export function buildTopicLadder({
  problemset = [],
  analytics = null,
  topic = "dp",
  minRating = 1200,
  maxRating = 1600,
  perStep = 3,
} = {}) {
  const cleanTopic = String(topic || "dp").trim().toLowerCase();
  const lo = Math.max(800, Math.min(3500, Math.floor(Number(minRating) / 100) * 100));
  const hi = Math.max(lo, Math.min(3500, Math.ceil(Number(maxRating) / 100) * 100));
  const stepCap = Math.max(1, Math.min(6, Number(perStep) || 3));

  const solvedSet = analytics?.solvedKeySet || new Set();
  const attemptedSet = analytics?.attemptedUnsolvedKeySet || new Set();

  const buckets = new Map();
  for (let r = lo; r <= hi; r += 100) {
    buckets.set(r, []);
  }

  const seen = new Set();
  for (const raw of Array.isArray(problemset) ? problemset : []) {
    const p = normalizeProblem(raw);
    if (!p || typeof p.rating !== "number") continue;
    if (p.rating < lo || p.rating > hi || p.rating % 100 !== 0) continue;
    if (!p.tags.some((t) => t.toLowerCase() === cleanTopic)) continue;

    const key = getProblemKey(p);
    if (seen.has(key)) continue;
    seen.add(key);

    buckets.get(p.rating)?.push(p);
  }

  const items = [];
  let solvedCount = 0;

  for (let r = lo; r <= hi; r += 100) {
    const pool = (buckets.get(r) || []).sort((a, b) => (b.solvedCount || 0) - (a.solvedCount || 0));
    for (const p of pool.slice(0, stepCap)) {
      const key = getProblemKey(p);
      const isSolved = solvedSet.has(key);
      const isAttempted = !isSolved && attemptedSet.has(key);
      if (isSolved) solvedCount += 1;

      items.push({
        key,
        contestId: p.contestId,
        index: p.index,
        name: p.name,
        rating: p.rating,
        tags: p.tags,
        solvedCount: p.solvedCount || 0,
        status: isSolved ? "solved" : isAttempted ? "attempted" : "unsolved",
        url: getProblemUrl(p),
      });
    }
  }

  const totalCount = items.length;
  return {
    topic: cleanTopic,
    minRating: lo,
    maxRating: hi,
    solvedCount,
    totalCount,
    progressPct: totalCount > 0 ? Math.round((solvedCount / totalCount) * 100) : 0,
    items,
  };
}

/**
 * Generate a balanced mashup / virtual problem set across ascending difficulty slots
 * filtered by rating range, optional tags, and solved exclusion.
 */
export function generateMashupSet({
  problemset = [],
  analytics = null,
  count = 4,
  minRating = 1200,
  maxRating = 1800,
  tags = [],
  excludeSolved = true,
  seed = Date.now(),
} = {}) {
  const safeCount = Math.max(1, Math.min(10, Number(count) || 4));
  const lo = Math.max(800, Math.min(3500, Math.floor(Number(minRating) / 100) * 100));
  const hi = Math.max(lo, Math.min(3500, Math.ceil(Number(maxRating) / 100) * 100));
  const requiredTags = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t).trim().toLowerCase())
    .filter(Boolean);

  const solvedSet = analytics?.solvedKeySet || new Set();
  const attemptedSet = analytics?.attemptedUnsolvedKeySet || new Set();
  const rng = createSeededRng(seed);

  const candidates = [];
  const seen = new Set();
  for (const raw of Array.isArray(problemset) ? problemset : []) {
    const p = normalizeProblem(raw);
    if (!p || typeof p.rating !== "number") continue;
    if (p.rating < lo || p.rating > hi) continue;

    const key = getProblemKey(p);
    if (seen.has(key)) continue;
    if (excludeSolved && solvedSet.has(key)) continue;

    if (requiredTags.length > 0) {
      const lowerTags = new Set(p.tags.map((t) => t.toLowerCase()));
      if (!requiredTags.some((tg) => lowerTags.has(tg))) continue;
    }

    seen.add(key);
    candidates.push({
      key,
      contestId: p.contestId,
      index: p.index,
      name: p.name,
      rating: p.rating,
      tags: p.tags,
      solvedCount: p.solvedCount || 0,
      solved: solvedSet.has(key),
      attempted: attemptedSet.has(key),
      url: getProblemUrl(p),
    });
  }

  if (candidates.length === 0) {
    return { items: [], minRating: lo, maxRating: hi, tags: requiredTags };
  }

  const chosen = [];
  const usedKeys = new Set();
  const usedNames = new Set();

  for (let idx = 0; idx < safeCount; idx += 1) {
    const frac = safeCount === 1 ? 0.5 : idx / (safeCount - 1);
    const targetRating = Math.round((lo + frac * (hi - lo)) / 100) * 100;

    let pool = candidates.filter(
      (c) => !usedKeys.has(c.key) && !usedNames.has(c.name) && Math.abs(c.rating - targetRating) <= 100
    );
    if (pool.length === 0) {
      pool = candidates.filter((c) => !usedKeys.has(c.key) && !usedNames.has(c.name));
    }
    if (pool.length === 0) break;

    pool.sort(
      (a, b) =>
        Math.abs(a.rating - targetRating) - Math.abs(b.rating - targetRating) ||
        (b.solvedCount || 0) - (a.solvedCount || 0)
    );
    const topWindow = pool.slice(0, Math.min(25, pool.length));
    const pick = topWindow[Math.floor(rng() * topWindow.length)];

    usedKeys.add(pick.key);
    usedNames.add(pick.name);
    chosen.push({
      slotLabel: String.fromCharCode(65 + idx),
      ...pick,
    });
  }

  chosen.sort((a, b) => a.rating - b.rating);
  chosen.forEach((item, i) => {
    item.slotLabel = String.fromCharCode(65 + i);
  });

  return {
    items: chosen,
    minRating: lo,
    maxRating: hi,
    tags: requiredTags,
  };
}
