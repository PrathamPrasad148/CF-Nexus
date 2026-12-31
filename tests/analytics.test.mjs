import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeProfile,
  buildContinuousRatingBuckets,
  buildUpsolveQueue,
  compareProfiles,
  findActiveLiveContests,
  getProblemKey,
  getProblemUrl,
  isContestLiveNow,
  recommendProblems,
} from "../extension/js/shared/analytics.js";
import { analyzeStreak } from "../extension/js/shared/streak.js";

function makeSub({
  id,
  time = 1735000000,
  verdict = "OK",
  lang = "GNU C++20 (64)",
  contestId = 1950,
  problemsetName = null,
  index = "A",
  name = "Stair, Peak, or Neither?",
  rating = 800,
  tags = ["implementation"],
}) {
  return {
    id,
    creationTimeSeconds: time,
    verdict,
    programmingLanguage: lang,
    problem: { contestId, problemsetName, index, name, rating, tags },
  };
}

test("deduplicates repeated OK submissions and preserves official contribution", () => {
  const userInfo = {
    handle: "AlphaCoder",
    rating: 1620,
    maxRating: 1680,
    rank: "expert",
    maxRank: "expert",
    contribution: -3,
  };

  const submissions = [
    // Problem 1950A solved 3 times + 1 WA
    makeSub({ id: 1, verdict: "WRONG_ANSWER", contestId: 1950, index: "A", rating: 800, tags: ["implementation"] }),
    makeSub({ id: 2, verdict: "OK", contestId: 1950, index: "A", rating: 800, tags: ["implementation"] }),
    makeSub({ id: 3, verdict: "OK", contestId: 1950, index: "A", rating: 800, tags: ["implementation"] }),
    makeSub({ id: 4, verdict: "OK", contestId: 1950, index: "A", rating: 800, tags: ["implementation"] }),
    // Problem 1951B solved once
    makeSub({ id: 5, verdict: "OK", contestId: 1951, index: "B", name: "Battle Cows", rating: 1200, tags: ["greedy", "math"] }),
    // Problem 1952C attempted but never solved (dp friction)
    makeSub({ id: 6, verdict: "WRONG_ANSWER", contestId: 1952, index: "C", name: "DP Trap", rating: 1500, tags: ["dp"] }),
    makeSub({ id: 7, verdict: "TIME_LIMIT_EXCEEDED", contestId: 1952, index: "C", name: "DP Trap", rating: 1500, tags: ["dp"] }),
  ];

  const ratingHistory = [
    { contestId: 1950, contestName: "CF Round 937", rank: 420, oldRating: 1500, newRating: 1620, ratingUpdateTimeSeconds: 1734000000 },
  ];

  const res = analyzeProfile({ userInfo, ratingHistory, submissions });

  assert.equal(res.profile.contribution, -3);
  assert.equal(res.submissionsSummary.totalSubmissions, 7);
  assert.equal(res.submissionsSummary.acceptedSubmissions, 4);
  assert.equal(res.submissionsSummary.uniqueSolvedCount, 2);
  assert.equal(res.submissionsSummary.uniqueAttemptedCount, 3);
  assert.equal(res.submissionsSummary.attemptedUnsolvedCount, 1);
  assert.equal(res.difficultyStats.averageSolvedRating, 1000);
  assert.equal(res.contestSummary.contestsCount, 1);
  assert.equal(res.contestSummary.bestRank, 420);
  assert.equal(res.contestSummary.bestDelta, 120);

  // Weakest tags should prioritize dp due to unsolved attempt
  assert.equal(res.tagStats.weakestTags[0].tag, "dp");
  assert.equal(res.tagStats.weakestTags[0].unsolvedAttempted, 1);
});

test("problem key and URL handle standard, gym, and acmsguru formats", () => {
  assert.equal(getProblemKey({ contestId: 1900, index: "C" }), "1900-C");
  assert.equal(getProblemUrl({ contestId: 1900, index: "C" }), "https://codeforces.com/problemset/problem/1900/C");
  assert.equal(getProblemUrl({ contestId: 104000, index: "A" }), "https://codeforces.com/gym/104000/problem/A");
  assert.equal(getProblemKey({ problemsetName: "acmsguru", index: "100" }), "acmsguru-100");
  assert.equal(
    getProblemUrl({ problemsetName: "acmsguru", index: "100" }),
    "https://codeforces.com/problemsets/acmsguru/problem/99999/100"
  );
});

test("recommends unsolved weak-tag problems and excludes already solved problems", () => {
  const userInfo = { handle: "Learner", rating: 1300, contribution: 5 };
  const submissions = [
    makeSub({ id: 1, verdict: "OK", contestId: 100, index: "A", rating: 1200, tags: ["dp"] }),
    makeSub({ id: 2, verdict: "WRONG_ANSWER", contestId: 200, index: "B", rating: 1400, tags: ["dp", "graphs"] }),
  ];
  const analytics = analyzeProfile({ userInfo, ratingHistory: [], submissions });

  const problemset = [
    { c: 100, i: "A", n: "Already Solved DP", r: 1200, tags: ["dp"], s: 5000 },
    { c: 200, i: "B", n: "Previously Failed DP", r: 1400, tags: ["dp", "graphs"], s: 3200 },
    { c: 300, i: "C", n: "Fresh Weak Tag Problem", r: 1300, tags: ["dp"], s: 4100 },
    { c: 400, i: "D", n: "Out Of Rating Range", r: 2400, tags: ["dp"], s: 200 },
    { c: 500, i: "A", n: "Unrelated Tag", r: 1200, tags: ["implementation"], s: 9000 },
  ];

  const recs = recommendProblems({
    problemset,
    analytics,
    targetTags: ["dp"],
    minRating: 1100,
    maxRating: 1600,
    limit: 10,
  });

  const keys = recs.map((r) => r.key);
  assert.ok(!keys.includes("100-A"), "Already solved problem must be excluded");
  assert.ok(!keys.includes("400-D"), "Out-of-range problem must be excluded");
  assert.ok(!keys.includes("500-A"), "Non-matching tag problem must be excluded");
  assert.equal(recs[0].key, "200-B", "Previously attempted unsolved problem should rank first");
  assert.equal(recs[0].previouslyAttempted, true);
  assert.equal(recs[1].key, "300-C");
});

test("compareProfiles produces accurate head-to-head metrics and aligned difficulty axis", () => {
  const today = new Date(2026, 11, 27, 12, 0, 0);
  const tsToday = Math.floor(today.getTime() / 1000);

  const pSubs = [makeSub({ id: 1, time: tsToday, contestId: 10, index: "A", rating: 1000, tags: ["math"] })];
  const sSubs = [makeSub({ id: 2, time: tsToday, contestId: 20, index: "B", rating: 1400, tags: ["dp"] })];

  const pAna = analyzeProfile({ userInfo: { handle: "A", rating: 1400, contribution: 12 }, ratingHistory: [], submissions: pSubs });
  const sAna = analyzeProfile({ userInfo: { handle: "B", rating: 1800, contribution: 25 }, ratingHistory: [], submissions: sSubs });
  const pStr = analyzeStreak(pSubs, { dailyGoal: 1, todayDate: today });
  const sStr = analyzeStreak(sSubs, { dailyGoal: 1, todayDate: today });

  const cmp = compareProfiles(pAna, pStr, sAna, sStr);
  assert.equal(cmp.primary.contribution, 12);
  assert.equal(cmp.secondary.contribution, 25);
  assert.deepEqual(
    cmp.difficultyComparison.map((d) => d.rating),
    [1000, 1400]
  );
  assert.equal(cmp.difficultyComparison[0].primaryCount, 1);
  assert.equal(cmp.difficultyComparison[0].secondaryCount, 0);
  assert.equal(cmp.difficultyComparison[1].secondaryCount, 1);
});

test("builds continuous 100-step rating buckets, keeps unrated separate, and backfills from problemset", () => {
  const submissions = [
    makeSub({ id: 1, verdict: "OK", contestId: 100, index: "A", rating: 800, tags: ["greedy", "math"] }),
    makeSub({ id: 2, verdict: "OK", contestId: 100, index: "A", rating: 800, tags: ["greedy", "math"] }),
    makeSub({ id: 3, verdict: "WRONG_ANSWER", contestId: 100, index: "B", rating: 900, tags: ["dp"] }),
    // Missing metadata on submission; 200-A exists in problemset (1100, ["dp", "greedy"]), 300-U stays unrated
    makeSub({ id: 4, verdict: "OK", contestId: 200, index: "A", rating: null, tags: [] }),
    makeSub({ id: 5, verdict: "OK", contestId: 300, index: "U", rating: null, tags: [] }),
  ];

  const problemset = [
    { c: 200, i: "A", n: "Recovered Meta", r: 1100, tags: ["dp", "greedy"] },
  ];

  const res = analyzeProfile({
    userInfo: { handle: "HybridUser", rating: 1150, contribution: 1 },
    ratingHistory: [],
    submissions,
    problemset,
  });

  assert.equal(res.submissionsSummary.uniqueSolvedCount, 3);
  assert.equal(res.difficultyStats.ratedSolvedCount, 2);
  assert.equal(res.difficultyStats.unratedSolvedCount, 1);
  assert.deepEqual(
    res.difficultyStats.continuousBuckets.map((b) => [b.rating, b.count]),
    [
      [800, 1],
      [900, 0],
      [1000, 0],
      [1100, 1],
    ]
  );

  // Tags sorted highest first, counting multi-tag unique solves cleanly (greedy=2, math=1, dp=1)
  assert.equal(res.tagStats.allTags[0].tag, "greedy");
  assert.equal(res.tagStats.allTags[0].uniqueSolved, 2);
  assert.ok(res.tagStats.allTags.every((t) => t.tag !== "dp" || t.uniqueSolved === 1));

  // Unrated-only edge case produces empty continuousBuckets while preserving unratedSolvedCount
  const unratedOnly = analyzeProfile({
    userInfo: { handle: "UnratedOnly", contribution: 0 },
    submissions: [makeSub({ id: 9, verdict: "OK", contestId: 999, index: "Z", rating: null, tags: [] })],
  });
  assert.deepEqual(unratedOnly.difficultyStats.continuousBuckets, []);
  assert.equal(unratedOnly.difficultyStats.unratedSolvedCount, 1);
  assert.deepEqual(buildContinuousRatingBuckets([]), []);
});

test("excludes mastered high-conversion strongest tags from weakest tags", () => {
  const subs = [];
  for (let i = 1; i <= 30; i += 1) {
    subs.push(makeSub({ id: i, verdict: "OK", contestId: 1000 + i, index: "A", rating: 1400, tags: ["math"] }));
  }
  // 1 unsolved attempt on math out of 31 problems (~97% conversion, clearly strongest)
  subs.push(makeSub({ id: 31, verdict: "WRONG_ANSWER", contestId: 1099, index: "F", rating: 2800, tags: ["math"] }));
  // True friction on dp
  subs.push(makeSub({ id: 32, verdict: "WRONG_ANSWER", contestId: 1100, index: "C", rating: 1600, tags: ["dp"] }));
  subs.push(makeSub({ id: 33, verdict: "WRONG_ANSWER", contestId: 1101, index: "C", rating: 1600, tags: ["dp"] }));

  const res = analyzeProfile({ userInfo: { handle: "MasterMath", rating: 1800, contribution: 10 }, submissions: subs });
  assert.equal(res.tagStats.strongestTags[0].tag, "math");
  assert.ok(!res.tagStats.weakestTags.slice(0, 4).some((t) => t.tag === "math"));
  assert.equal(res.tagStats.weakestTags[0].tag, "dp");
});

test("detects active live contests cleanly by phase or running time window", () => {
  const nowSec = 1_800_003_600;
  const contests = [
    { id: 10, name: "Running Explicit", phase: "CODING", startTimeSeconds: nowSec - 600, durationSeconds: 7200 },
    { id: 11, name: "Running Clock", phase: "BEFORE", startTimeSeconds: nowSec - 100, durationSeconds: 7200 },
    { id: 12, name: "Upcoming Future", phase: "BEFORE", startTimeSeconds: nowSec + 3600, durationSeconds: 7200 },
    { id: 13, name: "Old Round", phase: "FINISHED", startTimeSeconds: nowSec - 20000, durationSeconds: 7200 },
  ];

  const active = findActiveLiveContests(contests, nowSec);
  assert.deepEqual(active.map((c) => c.id), [10, 11]);
  assert.equal(isContestLiveNow(contests, 10, nowSec).id, 10);
  assert.equal(isContestLiveNow(contests, 12, nowSec), null);
});

test("builds per-contest upsolve queue prioritizing failed attempts over unreached problems", () => {
  const ratingHistory = [
    { contestId: 500, contestName: "CF Round 500", ratingUpdateTimeSeconds: 1735000000 },
  ];
  const problemset = [
    { c: 500, i: "A", n: "Solved A", r: 800, tags: ["implementation"] },
    { c: 500, i: "B", n: "Failed B", r: 1200, tags: ["greedy"] },
    { c: 500, i: "C", n: "Unreached C", r: 1500, tags: ["dp"] },
    { c: 500, i: "D", n: "Ignored D", r: 1900, tags: ["graphs"] },
    { c: 501, i: "A", n: "Live Round Prob", r: 900, tags: ["math"] },
  ];
  const submissions = [
    makeSub({ id: 1, verdict: "OK", contestId: 500, index: "A", rating: 800, tags: ["implementation"] }),
    makeSub({ id: 2, verdict: "WRONG_ANSWER", contestId: 500, index: "B", rating: 1200, tags: ["greedy"] }),
    makeSub({ id: 3, verdict: "TIME_LIMIT_EXCEEDED", contestId: 500, index: "B", rating: 1200, tags: ["greedy"] }),
    makeSub({ id: 4, verdict: "OK", contestId: 501, index: "A", rating: 900, tags: ["math"] }),
  ];
  const contestList = [
    { id: 500, name: "CF Round 500", phase: "FINISHED", startTimeSeconds: 1734990000 },
    { id: 501, name: "Live Round 501", phase: "CODING", startTimeSeconds: 1735005000 },
  ];

  const queue = buildUpsolveQueue({
    ratingHistory,
    submissions,
    problemset,
    contestList,
    ignoredMap: { "500-D": true },
    nowSec: 1735006000,
  });

  assert.equal(queue.contests.length, 1);
  assert.equal(queue.contests[0].contestId, 500);
  assert.equal(queue.contests[0].solvedInRound, 1);
  assert.equal(queue.summary.totalItems, 2);
  assert.equal(queue.summary.attemptedFailedCount, 1);
  assert.equal(queue.summary.unreachedCount, 1);
  assert.equal(queue.items[0].key, "500-B");
  assert.equal(queue.items[0].status, "attempted_failed");
  assert.equal(queue.items[0].wrongAttempts, 2);
  assert.equal(queue.items[1].key, "500-C");
  assert.equal(queue.items[1].status, "unreached");
});

test("excludes unattempted siblings from non-competed practice rounds while keeping unrated contest rounds", () => {
  const contestList = [
    { id: 600, name: "Practice Only Contest", phase: "FINISHED", startTimeSeconds: 1700000000, durationSeconds: 7200 },
    { id: 601, name: "Unrated Competed Round", phase: "FINISHED", startTimeSeconds: 1730000000, durationSeconds: 7200 },
  ];
  const problemset = [
    { c: 600, i: "B", n: "Practice Fail B", r: 1200, tags: ["greedy"] },
    { c: 600, i: "C", n: "Practice Unrelated C", r: 1400, tags: ["dp"] },
    { c: 601, i: "A", n: "Unrated Contest A", r: 800, tags: ["math"] },
    { c: 601, i: "C", n: "Unrated Contest C", r: 1500, tags: ["graphs"] },
  ];
  const submissions = [
    // Submitted long after contest 600 finished -> pure practice failure
    makeSub({ id: 10, time: 1735000000, verdict: "WRONG_ANSWER", contestId: 600, index: "B", rating: 1200 }),
    // Submitted inside contest 601 clock window -> genuinely competed (unrated)
    makeSub({ id: 11, time: 1730001800, verdict: "OK", contestId: 601, index: "A", rating: 800 }),
  ];

  const queue = buildUpsolveQueue({
    ratingHistory: [],
    submissions,
    problemset,
    contestList,
    nowSec: 1735006000,
  });

  const keys = queue.items.map((i) => i.key).sort();
  assert.deepEqual(keys, ["600-B", "601-C"]);
});
