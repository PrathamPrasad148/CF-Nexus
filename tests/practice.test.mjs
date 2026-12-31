import test from "node:test";
import assert from "node:assert/strict";
import { analyzeProfile } from "../extension/js/shared/analytics.js";
import { buildTopicLadder, generateMashupSet } from "../extension/js/shared/practice.js";

const SAMPLE_PROBLEMSET = [
  { c: 100, i: "A", n: "DP Easy 1", r: 1200, tags: ["dp", "math"], s: 9000 },
  { c: 101, i: "B", n: "DP Easy 2", r: 1200, tags: ["dp"], s: 8000 },
  { c: 102, i: "B", n: "DP Mid 1", r: 1300, tags: ["dp", "greedy"], s: 7500 },
  { c: 103, i: "C", n: "DP Mid 2", r: 1400, tags: ["dp"], s: 6500 },
  { c: 104, i: "C", n: "DP Hard 1", r: 1500, tags: ["dp", "trees"], s: 4200 },
  { c: 105, i: "D", n: "DP Hard 2", r: 1600, tags: ["dp", "graphs"], s: 3100 },
  { c: 106, i: "A", n: "Greedy Only", r: 1200, tags: ["greedy"], s: 12000 },
  { c: 107, i: "D", n: "Graph High", r: 1800, tags: ["graphs", "dp"], s: 2200 },
];

test("builds progressive topic ladder with solved and attempted status tracking", () => {
  const analytics = analyzeProfile({
    userInfo: { handle: "Climber", rating: 1450 },
    submissions: [
      { id: 1, creationTimeSeconds: 1735000000, verdict: "OK", problem: { contestId: 100, index: "A", name: "DP Easy 1", rating: 1200, tags: ["dp"] } },
      { id: 2, creationTimeSeconds: 1735000100, verdict: "WRONG_ANSWER", problem: { contestId: 103, index: "C", name: "DP Mid 2", rating: 1400, tags: ["dp"] } },
    ],
  });

  const ladder = buildTopicLadder({
    problemset: SAMPLE_PROBLEMSET,
    analytics,
    topic: "dp",
    minRating: 1200,
    maxRating: 1600,
    perStep: 2,
  });

  assert.equal(ladder.topic, "dp");
  assert.equal(ladder.totalCount, 6);
  assert.equal(ladder.solvedCount, 1);
  assert.equal(ladder.progressPct, 17);
  assert.ok(ladder.items.every((p) => p.tags.includes("dp") && p.rating >= 1200 && p.rating <= 1600));
  assert.equal(ladder.items.find((p) => p.key === "100-A").status, "solved");
  assert.equal(ladder.items.find((p) => p.key === "103-C").status, "attempted");
  assert.equal(ladder.items.find((p) => p.key === "105-D").status, "unsolved");
});

test("generates deterministic ascending mashup excluding already solved problems", () => {
  const analytics = analyzeProfile({
    userInfo: { handle: "Climber", rating: 1500 },
    submissions: [
      { id: 1, creationTimeSeconds: 1735000000, verdict: "OK", problem: { contestId: 100, index: "A", name: "DP Easy 1", rating: 1200, tags: ["dp"] } },
    ],
  });

  const mashupA = generateMashupSet({
    problemset: SAMPLE_PROBLEMSET,
    analytics,
    count: 4,
    minRating: 1200,
    maxRating: 1800,
    tags: ["dp"],
    excludeSolved: true,
    seed: 42,
  });
  const mashupB = generateMashupSet({
    problemset: SAMPLE_PROBLEMSET,
    analytics,
    count: 4,
    minRating: 1200,
    maxRating: 1800,
    tags: ["dp"],
    excludeSolved: true,
    seed: 42,
  });

  assert.equal(mashupA.items.length, 4);
  assert.deepEqual(mashupA.items.map((x) => x.key), mashupB.items.map((x) => x.key));
  assert.ok(!mashupA.items.some((x) => x.key === "100-A"));
  assert.deepEqual(mashupA.items.map((x) => x.slotLabel), ["A", "B", "C", "D"]);
  for (let i = 1; i < mashupA.items.length; i += 1) {
    assert.ok(mashupA.items[i].rating >= mashupA.items[i - 1].rating);
  }
});
