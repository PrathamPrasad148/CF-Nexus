import assert from "node:assert/strict";
import { analyzeProfile, compareProfiles, recommendProblems } from "../extension/js/shared/analytics.js";
import { createCodeforcesClient } from "../extension/js/shared/api.js";
import { analyzeStreak } from "../extension/js/shared/streak.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    async get(keys) {
      if (!keys) return Object.fromEntries(map.entries());
      const arr = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of arr) if (map.has(k)) out[k] = map.get(k);
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
    },
    async remove(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) map.delete(k);
    },
  };
}

async function main() {
  const requestTimes = [];
  const baseFetch = globalThis.fetch;
  const timedFetch = async (url, opts) => {
    requestTimes.push({ url, at: Date.now() });
    return baseFetch(url, opts);
  };

  const storage = createMemoryStorage();
  const client = createCodeforcesClient({
    fetchFn: timedFetch,
    storage,
    minIntervalMs: 2100,
  });

  console.log("1. Fetching live profile bundle for Benq...");
  const bundle = await client.loadProfileBundle("Benq");
  assert.equal(bundle.fromCache, false);
  assert.ok(bundle.userInfo.handle.toLowerCase() === "benq");
  assert.equal(typeof bundle.userInfo.contribution, "number");
  assert.ok(bundle.ratingHistory.length > 0, "Expected rated contests for Benq");
  assert.ok(bundle.submissions.length > 0, "Expected submissions for Benq");

  // Verify rate limit spacing across the live calls
  assert.ok(requestTimes.length >= 3, `Expected >= 3 API calls, got ${requestTimes.length}`);
  for (let i = 1; i < requestTimes.length; i += 1) {
    const gap = requestTimes[i].at - requestTimes[i - 1].at;
    assert.ok(gap >= 2000, `Rate limit spacing violated: gap=${gap}ms between call ${i - 1} and ${i}`);
  }
  console.log(`   Rate limit spacing verified across ${requestTimes.length} calls.`);

  console.log("2. Running Warroom analytics & Streak verification...");
  const analytics = analyzeProfile(bundle);
  const streak = analyzeStreak(bundle.submissions, { dailyGoal: 2 });

  assert.equal(analytics.profile.contribution, bundle.userInfo.contribution);
  assert.ok(
    analytics.submissionsSummary.uniqueSolvedCount <= analytics.submissionsSummary.acceptedSubmissions,
    "Unique solved must not exceed accepted submissions"
  );
  assert.equal(
    streak.allTimeUniqueSolved,
    analytics.submissionsSummary.uniqueSolvedCount,
    "Warroom and Streak must agree on all-time unique solved count"
  );
  assert.equal(streak.heatmap.days.length, 365);
  assert.ok(analytics.tagStats.strongestTags.length > 0);
  assert.ok(analytics.tagStats.weakestTags.length > 0);

  console.log(
    `   Benq: rating=${analytics.profile.rating}, maxRating=${analytics.profile.maxRating}, ` +
      `contribution=${analytics.profile.contribution}, accepted=${analytics.submissionsSummary.acceptedSubmissions}, ` +
      `uniqueSolved=${analytics.submissionsSummary.uniqueSolvedCount}, activeDays365=${streak.totalActiveDays365}, ` +
      `longestStreak=${streak.longestStreakAllTime}`
  );

  console.log("3. Testing live problemset fetch & weak-tag recommendations...");
  const psRes = await client.getProblemset();
  assert.ok(psRes.data.length > 5000, "Expected full Codeforces problemset");
  const recs = recommendProblems({
    problemset: psRes.data,
    analytics,
    limit: 10,
  });
  assert.ok(recs.length > 0, "Expected weak-tag recommendations");
  for (const r of recs) {
    assert.ok(!analytics.solvedKeySet.has(r.key), `Recommended problem ${r.key} was already solved`);
  }
  console.log(`   Generated ${recs.length} unsolved weak-tag recommendations (top: ${recs[0].contestId}${recs[0].index} ${recs[0].name}).`);

  console.log("4. Verifying cache hit on repeat bundle load...");
  const callsBeforeCacheCheck = requestTimes.length;
  const cachedBundle = await client.loadProfileBundle("Benq");
  assert.equal(cachedBundle.fromCache, true);
  assert.equal(requestTimes.length, callsBeforeCacheCheck, "Cached reload must make 0 HTTP calls");

  console.log("5. Verifying second handle fetch & Compare payload...");
  const oppBundle = await client.loadProfileBundle("tourist");
  const oppAnalytics = analyzeProfile(oppBundle);
  const oppStreak = analyzeStreak(oppBundle.submissions, { dailyGoal: 2 });
  const cmp = compareProfiles(analytics, streak, oppAnalytics, oppStreak);
  assert.equal(cmp.secondary.handle.toLowerCase(), "tourist");
  assert.ok(cmp.difficultyComparison.length > 0);
  console.log(`   Compare verified: ${cmp.primary.handle} (${cmp.primary.rating}) vs ${cmp.secondary.handle} (${cmp.secondary.rating})`);

  console.log("ALL LIVE CODEFORCES API CHECKS PASSED.");
}

main().catch((err) => {
  console.error("LIVE VERIFICATION FAILED:", err);
  process.exit(1);
});
