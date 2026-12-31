export const CORE_ALGORITHMIC_TAGS = [
  "implementation",
  "math",
  "greedy",
  "dp",
  "data structures",
  "brute force",
  "constructive algorithms",
  "graphs",
  "sortings",
  "binary search",
  "dfs and similar",
  "trees",
  "strings",
  "number theory",
  "combinatorics",
  "two pointers",
  "bitmasks",
  "geometry",
  "shortest paths",
  "dsu",
];

export const RATING_TIERS = [
  { min: 3000, title: "Legendary Grandmaster", short: "LGM", color: "#ff5c5c" },
  { min: 2600, title: "International Grandmaster", short: "IGM", color: "#f87171" },
  { min: 2400, title: "Grandmaster", short: "GM", color: "#ef4444" },
  { min: 2300, title: "International Master", short: "IM", color: "#fb923c" },
  { min: 2100, title: "Master", short: "M", color: "#fbbf24" },
  { min: 1900, title: "Candidate Master", short: "CM", color: "#c084fc" },
  { min: 1600, title: "Expert", short: "EX", color: "#60a5fa" },
  { min: 1400, title: "Specialist", short: "SP", color: "#2dd4bf" },
  { min: 1200, title: "Pupil", short: "PU", color: "#34d399" },
  { min: 0, title: "Newbie", short: "NB", color: "#94a3b8" },
];

export function getRankTier(rating) {
  if (typeof rating !== "number" || !Number.isFinite(rating)) {
    return { title: "Unrated", short: "UR", color: "#7c9a89" };
  }
  for (const tier of RATING_TIERS) {
    if (rating >= tier.min) return tier;
  }
  return RATING_TIERS[RATING_TIERS.length - 1];
}

/**
 * Normalize either a raw Codeforces Submission object or a compacted cached submission.
 */
export function normalizeSubmission(sub) {
  if (!sub || typeof sub !== "object") return null;
  if (sub.p && typeof sub.t === "number") {
    return {
      id: sub.id,
      creationTimeSeconds: sub.t,
      verdict: sub.v || "UNKNOWN",
      programmingLanguage: sub.l || "Unknown",
      problem: {
        contestId: sub.p.c ?? null,
        problemsetName: sub.p.ps ?? null,
        index: sub.p.i ?? "",
        name: sub.p.n ?? "",
        rating: typeof sub.p.r === "number" ? sub.p.r : null,
        tags: Array.isArray(sub.p.tags) ? sub.p.tags : [],
      },
    };
  }
  const problem = sub.problem || {};
  return {
    id: sub.id,
    creationTimeSeconds: sub.creationTimeSeconds ?? 0,
    verdict: sub.verdict || "UNKNOWN",
    programmingLanguage: sub.programmingLanguage || "Unknown",
    problem: {
      contestId: problem.contestId ?? null,
      problemsetName: problem.problemsetName ?? null,
      index: problem.index ?? "",
      name: problem.name ?? "",
      rating: typeof problem.rating === "number" ? problem.rating : null,
      tags: Array.isArray(problem.tags) ? problem.tags : [],
    },
  };
}

/**
 * Normalize either a raw Codeforces Problem or compact cached problemset entry.
 */
export function normalizeProblem(problem) {
  if (!problem || typeof problem !== "object") return null;
  if ("i" in problem && !("index" in problem)) {
    return {
      contestId: problem.c ?? null,
      problemsetName: problem.ps ?? null,
      index: problem.i ?? "",
      name: problem.n ?? "",
      rating: typeof problem.r === "number" ? problem.r : null,
      tags: Array.isArray(problem.tags) ? problem.tags : [],
      solvedCount: typeof problem.s === "number" ? problem.s : 0,
    };
  }
  return {
    contestId: problem.contestId ?? null,
    problemsetName: problem.problemsetName ?? null,
    index: problem.index ?? "",
    name: problem.name ?? "",
    rating: typeof problem.rating === "number" ? problem.rating : null,
    tags: Array.isArray(problem.tags) ? problem.tags : [],
    solvedCount: typeof problem.solvedCount === "number" ? problem.solvedCount : 0,
  };
}

/**
 * Deterministic canonical key for a Codeforces problem so duplicate OK submissions
 * on the same problem never inflate unique solved counts.
 */
export function getProblemKey(problem) {
  const p = normalizeProblem(problem);
  if (!p) return "unknown";
  if (p.contestId !== null && p.contestId !== undefined) {
    return `${p.contestId}-${p.index}`;
  }
  if (p.problemsetName) {
    return `${p.problemsetName}-${p.index}`;
  }
  return `name:${p.name}:${p.index}`;
}

export function getProblemUrl(problem) {
  const p = normalizeProblem(problem);
  if (!p) return "https://codeforces.com/problemset";
  if (p.contestId !== null && p.contestId !== undefined) {
    if (p.contestId >= 100000) {
      return `https://codeforces.com/gym/${p.contestId}/problem/${encodeURIComponent(p.index)}`;
    }
    return `https://codeforces.com/problemset/problem/${p.contestId}/${encodeURIComponent(p.index)}`;
  }
  if (p.problemsetName === "acmsguru") {
    return `https://codeforces.com/problemsets/acmsguru/problem/99999/${encodeURIComponent(p.index)}`;
  }
  return "https://codeforces.com/problemset";
}

function classifyVerdict(verdict) {
  switch (verdict) {
    case "OK":
      return "OK";
    case "WRONG_ANSWER":
      return "WRONG_ANSWER";
    case "TIME_LIMIT_EXCEEDED":
      return "TIME_LIMIT_EXCEEDED";
    case "MEMORY_LIMIT_EXCEEDED":
      return "MEMORY_LIMIT_EXCEEDED";
    case "RUNTIME_ERROR":
      return "RUNTIME_ERROR";
    case "COMPILATION_ERROR":
      return "COMPILATION_ERROR";
    case "CHALLENGED":
      return "HACKED";
    default:
      return "OTHER";
  }
}

export function formatVerdictLabel(code) {
  const labels = {
    OK: "Accepted",
    WRONG_ANSWER: "Wrong Answer",
    TIME_LIMIT_EXCEEDED: "Time Limit",
    MEMORY_LIMIT_EXCEEDED: "Memory Limit",
    RUNTIME_ERROR: "Runtime Error",
    COMPILATION_ERROR: "Compile Error",
    HACKED: "Hacked",
    OTHER: "Other",
  };
  return labels[code] || code;
}

/**
 * Expand numeric rating buckets onto a clean continuous 100-point grid
 * between the user's min and max solved rating without inventing unrated scores.
 */
export function buildContinuousRatingBuckets(ratedBuckets = []) {
  const numeric = ratedBuckets
    .filter((b) => typeof b?.rating === "number" && Number.isFinite(b.rating))
    .sort((a, b) => a.rating - b.rating);
  if (numeric.length === 0) return [];

  const totalRated = numeric.reduce((acc, b) => acc + (b.count || 0), 0);
  const byRating = new Map(numeric.map((b) => [b.rating, b.count || 0]));
  const minR = numeric[0].rating;
  const maxR = numeric[numeric.length - 1].rating;

  if (maxR - minR <= 3500) {
    const start = Math.floor(minR / 100) * 100;
    const end = Math.ceil(maxR / 100) * 100;
    for (let r = start; r <= end; r += 100) {
      if (!byRating.has(r)) {
        byRating.set(r, 0);
      }
    }
  }

  return Array.from(byRating.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rating, count]) => ({
      rating,
      label: String(rating),
      count,
      percentage: totalRated > 0 ? (count / totalRated) * 100 : 0,
    }));
}

/**
 * Compute full Warroom profile intelligence from official Codeforces API payloads.
 */
export function analyzeProfile({
  userInfo,
  ratingHistory = [],
  submissions = [],
  problemset = null,
}) {
  const safeUser = userInfo || {};
  const problemsetLookup = new Map();
  if (Array.isArray(problemset) && problemset.length > 0) {
    for (const rawProb of problemset) {
      const np = normalizeProblem(rawProb);
      if (np) problemsetLookup.set(getProblemKey(np), np);
    }
  }

  const normalizedSubs = submissions
    .map((raw) => {
      const sub = normalizeSubmission(raw);
      if (!sub) return null;
      if (problemsetLookup.size > 0) {
        const pKey = getProblemKey(sub.problem);
        const ref = problemsetLookup.get(pKey);
        if (ref) {
          if (sub.problem.rating === null && typeof ref.rating === "number") {
            sub.problem.rating = ref.rating;
          }
          if (sub.problem.tags.length === 0 && ref.tags.length > 0) {
            sub.problem.tags = [...ref.tags];
          }
        }
      }
      return sub;
    })
    .filter(Boolean);

  const uniqueSolvedMap = new Map();
  const uniqueAttemptedMap = new Map();
  const verdictCounts = {
    OK: 0,
    WRONG_ANSWER: 0,
    TIME_LIMIT_EXCEEDED: 0,
    MEMORY_LIMIT_EXCEEDED: 0,
    RUNTIME_ERROR: 0,
    COMPILATION_ERROR: 0,
    HACKED: 0,
    OTHER: 0,
  };
  const languageCounts = new Map();
  const tagAgg = new Map();

  function ensureTag(tag) {
    if (!tagAgg.has(tag)) {
      tagAgg.set(tag, {
        tag,
        solvedKeys: new Set(),
        attemptedKeys: new Set(),
        acceptedSubmissions: 0,
        totalSubmissions: 0,
        ratingSum: 0,
        ratingCount: 0,
        maxSolvedRating: null,
      });
    }
    return tagAgg.get(tag);
  }

  let acceptedSubmissions = 0;

  for (const sub of normalizedSubs) {
    const verdictGroup = classifyVerdict(sub.verdict);
    verdictCounts[verdictGroup] = (verdictCounts[verdictGroup] || 0) + 1;
    const isAccepted = sub.verdict === "OK";
    if (isAccepted) {
      acceptedSubmissions += 1;
    }

    const lang = sub.programmingLanguage || "Unknown";
    if (!languageCounts.has(lang)) {
      languageCounts.set(lang, { language: lang, total: 0, accepted: 0 });
    }
    const langEntry = languageCounts.get(lang);
    langEntry.total += 1;
    if (isAccepted) langEntry.accepted += 1;

    const pKey = getProblemKey(sub.problem);
    if (!uniqueAttemptedMap.has(pKey)) {
      uniqueAttemptedMap.set(pKey, {
        key: pKey,
        ...sub.problem,
        attempts: 0,
        solved: false,
        url: getProblemUrl(sub.problem),
      });
    }
    const attemptedEntry = uniqueAttemptedMap.get(pKey);
    attemptedEntry.attempts += 1;
    if (isAccepted) attemptedEntry.solved = true;

    for (const tag of sub.problem.tags) {
      const t = ensureTag(tag);
      t.totalSubmissions += 1;
      t.attemptedKeys.add(pKey);
      if (isAccepted) {
        t.acceptedSubmissions += 1;
      }
    }

    if (isAccepted) {
      if (!uniqueSolvedMap.has(pKey)) {
        uniqueSolvedMap.set(pKey, {
          key: pKey,
          ...sub.problem,
          firstSolvedAt: sub.creationTimeSeconds,
          acceptedCount: 1,
          url: getProblemUrl(sub.problem),
        });
        for (const tag of sub.problem.tags) {
          const t = ensureTag(tag);
          t.solvedKeys.add(pKey);
          if (typeof sub.problem.rating === "number") {
            t.ratingSum += sub.problem.rating;
            t.ratingCount += 1;
            t.maxSolvedRating =
              t.maxSolvedRating === null
                ? sub.problem.rating
                : Math.max(t.maxSolvedRating, sub.problem.rating);
          }
        }
      } else {
        const existing = uniqueSolvedMap.get(pKey);
        existing.acceptedCount += 1;
        if (sub.creationTimeSeconds < existing.firstSolvedAt) {
          existing.firstSolvedAt = sub.creationTimeSeconds;
        }
      }
    }
  }

  // Difficulty breakdown across unique accepted problems
  const difficultyMap = new Map();
  let ratedSolvedSum = 0;
  let ratedSolvedCount = 0;
  let highestSolvedRating = null;
  const solvedRatingsList = [];
  let unratedSolvedCount = 0;

  for (const prob of uniqueSolvedMap.values()) {
    if (typeof prob.rating === "number" && Number.isFinite(prob.rating)) {
      difficultyMap.set(prob.rating, (difficultyMap.get(prob.rating) || 0) + 1);
      ratedSolvedSum += prob.rating;
      ratedSolvedCount += 1;
      solvedRatingsList.push(prob.rating);
      highestSolvedRating =
        highestSolvedRating === null ? prob.rating : Math.max(highestSolvedRating, prob.rating);
    } else {
      unratedSolvedCount += 1;
    }
  }

  const difficultyBuckets = Array.from(difficultyMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rating, count]) => ({
      rating,
      label: String(rating),
      count,
      percentage: uniqueSolvedMap.size > 0 ? (count / uniqueSolvedMap.size) * 100 : 0,
    }));

  if (unratedSolvedCount > 0) {
    difficultyBuckets.push({
      rating: null,
      label: "Unrated",
      count: unratedSolvedCount,
      percentage: uniqueSolvedMap.size > 0 ? (unratedSolvedCount / uniqueSolvedMap.size) * 100 : 0,
    });
  }

  solvedRatingsList.sort((a, b) => a - b);
  const medianSolvedRating =
    solvedRatingsList.length > 0
      ? solvedRatingsList[Math.floor(solvedRatingsList.length / 2)]
      : null;

  // Tag intelligence
  const allTagStats = Array.from(tagAgg.values())
    .map((t) => {
      const uniqueSolved = t.solvedKeys.size;
      const uniqueAttempted = t.attemptedKeys.size;
      const unsolvedAttempted = Math.max(0, uniqueAttempted - uniqueSolved);
      const acceptanceRate =
        t.totalSubmissions > 0 ? (t.acceptedSubmissions / t.totalSubmissions) * 100 : 0;
      const solveConversionRate =
        uniqueAttempted > 0 ? (uniqueSolved / uniqueAttempted) * 100 : 0;
      const avgSolvedRating = t.ratingCount > 0 ? Math.round(t.ratingSum / t.ratingCount) : null;
      return {
        tag: t.tag,
        uniqueSolved,
        uniqueAttempted,
        unsolvedAttempted,
        acceptedSubmissions: t.acceptedSubmissions,
        totalSubmissions: t.totalSubmissions,
        acceptanceRate,
        solveConversionRate,
        avgSolvedRating,
        maxSolvedRating: t.maxSolvedRating,
      };
    })
    .sort((a, b) => b.uniqueSolved - a.uniqueSolved || b.acceptanceRate - a.acceptanceRate);

  const strongestPool = allTagStats.filter((t) => t.uniqueSolved >= 3);
  const strongestSource = strongestPool.length >= 4 ? strongestPool : allTagStats.filter((t) => t.uniqueSolved > 0);
  const strongestTags = [...strongestSource]
    .sort((a, b) => {
      const scoreA =
        a.uniqueSolved *
        (0.6 + a.solveConversionRate / 250) *
        (0.75 + (a.avgSolvedRating || 800) / 3200);
      const scoreB =
        b.uniqueSolved *
        (0.6 + b.solveConversionRate / 250) *
        (0.75 + (b.avgSolvedRating || 800) / 3200);
      return scoreB - scoreA;
    })
    .slice(0, 8);

  const strongestSet = new Set(strongestTags.slice(0, 4).map((t) => t.tag));
  const totalSolved = uniqueSolvedMap.size;
  const tagByName = new Map(allTagStats.map((t) => [t.tag, t]));

  // Weakest tags: combine attempted-friction tags and core tags with low coverage.
  const weakCandidates = new Map();

  for (const t of allTagStats) {
    if (
      strongestSet.has(t.tag) &&
      ((t.unsolvedAttempted === 0 && t.solveConversionRate >= 85) ||
        (t.uniqueSolved >= 25 && t.solveConversionRate >= 95))
    ) {
      continue;
    }
    const hasFriction = t.unsolvedAttempted > 0 || t.solveConversionRate < 80 || t.acceptanceRate < 45;
    const isLowVolume = totalSolved >= 15 && CORE_ALGORITHMIC_TAGS.includes(t.tag) && t.uniqueSolved <= Math.max(2, Math.floor(totalSolved * 0.04));

    if (!hasFriction && !isLowVolume) continue;

    // Higher weaknessScore => weaker tag
    const frictionScore =
      t.unsolvedAttempted * 18 +
      (100 - t.solveConversionRate) * 0.75 +
      (100 - t.acceptanceRate) * 0.25 +
      (isLowVolume ? Math.max(0, 25 - t.uniqueSolved * 4) : 0);

    let reason = "";
    if (t.unsolvedAttempted >= 2) {
      reason = `${t.unsolvedAttempted} unsolved attempts (${Math.round(t.solveConversionRate)}% conversion)`;
    } else if (t.solveConversionRate < 75) {
      reason = `${t.uniqueSolved}/${t.uniqueAttempted} attempted problems solved`;
    } else if (isLowVolume) {
      reason = `Low coverage (${t.uniqueSolved} solved)`;
    } else {
      reason = `${Math.round(t.acceptanceRate)}% submission pass rate`;
    }

    weakCandidates.set(t.tag, {
      ...t,
      weaknessScore: frictionScore,
      reason,
    });
  }

  // Also include core CF tags with 0 attempts if user has solved >= 20 problems
  if (totalSolved >= 20) {
    for (const coreTag of CORE_ALGORITHMIC_TAGS) {
      if (!tagByName.has(coreTag) && !weakCandidates.has(coreTag)) {
        weakCandidates.set(coreTag, {
          tag: coreTag,
          uniqueSolved: 0,
          uniqueAttempted: 0,
          unsolvedAttempted: 0,
          acceptedSubmissions: 0,
          totalSubmissions: 0,
          acceptanceRate: 0,
          solveConversionRate: 0,
          avgSolvedRating: null,
          maxSolvedRating: null,
          weaknessScore: 32,
          reason: "0 solved in core category",
        });
      }
    }
  }

  const weakestTags = Array.from(weakCandidates.values())
    .sort((a, b) => b.weaknessScore - a.weaknessScore || a.uniqueSolved - b.uniqueSolved)
    .slice(0, 8);

  // Contest rating summary
  const sortedRatingHistory = [...ratingHistory].sort(
    (a, b) => (a.ratingUpdateTimeSeconds || 0) - (b.ratingUpdateTimeSeconds || 0)
  );
  let bestRank = null;
  let worstRank = null;
  let bestDelta = null;
  let worstDelta = null;
  for (const r of sortedRatingHistory) {
    if (typeof r.rank === "number") {
      bestRank = bestRank === null ? r.rank : Math.min(bestRank, r.rank);
      worstRank = worstRank === null ? r.rank : Math.max(worstRank, r.rank);
    }
    if (typeof r.newRating === "number" && typeof r.oldRating === "number") {
      const delta = r.newRating - r.oldRating;
      bestDelta = bestDelta === null ? delta : Math.max(bestDelta, delta);
      worstDelta = worstDelta === null ? delta : Math.min(worstDelta, delta);
    }
  }

  const totalSubmissions = normalizedSubs.length;
  const acceptanceRate = totalSubmissions > 0 ? (acceptedSubmissions / totalSubmissions) * 100 : 0;

  const languages = Array.from(languageCounts.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  const solvedKeySet = new Set(uniqueSolvedMap.keys());
  const attemptedUnsolvedKeySet = new Set();
  for (const [k, entry] of uniqueAttemptedMap.entries()) {
    if (!entry.solved) attemptedUnsolvedKeySet.add(k);
  }

  return {
    profile: {
      handle: safeUser.handle || "Unknown",
      rating: typeof safeUser.rating === "number" ? safeUser.rating : null,
      maxRating: typeof safeUser.maxRating === "number" ? safeUser.maxRating : null,
      rank: safeUser.rank || "unrated",
      maxRank: safeUser.maxRank || "unrated",
      // Official Codeforces community contribution count (distinct from daily submission heatmap)
      contribution: typeof safeUser.contribution === "number" ? safeUser.contribution : 0,
      friendOfCount: typeof safeUser.friendOfCount === "number" ? safeUser.friendOfCount : 0,
      avatar: safeUser.titlePhoto || safeUser.avatar || "",
      organization: safeUser.organization || "",
      country: safeUser.country || "",
      registrationTimeSeconds: safeUser.registrationTimeSeconds ?? null,
    },
    submissionsSummary: {
      totalSubmissions,
      acceptedSubmissions,
      acceptanceRate,
      uniqueSolvedCount: uniqueSolvedMap.size,
      uniqueAttemptedCount: uniqueAttemptedMap.size,
      attemptedUnsolvedCount: attemptedUnsolvedKeySet.size,
      verdictCounts,
      languages,
    },
    difficultyStats: {
      buckets: difficultyBuckets,
      ratedBuckets: difficultyBuckets.filter((b) => typeof b.rating === "number"),
      continuousBuckets: buildContinuousRatingBuckets(
        difficultyBuckets.filter((b) => typeof b.rating === "number")
      ),
      averageSolvedRating: ratedSolvedCount > 0 ? Math.round(ratedSolvedSum / ratedSolvedCount) : null,
      medianSolvedRating,
      highestSolvedRating,
      ratedSolvedCount,
      unratedSolvedCount,
    },
    tagStats: {
      allTags: allTagStats,
      strongestTags,
      weakestTags,
    },
    contestSummary: {
      contestsCount: sortedRatingHistory.length,
      bestRank,
      worstRank,
      bestDelta,
      worstDelta,
      latestContest:
        sortedRatingHistory.length > 0
          ? sortedRatingHistory[sortedRatingHistory.length - 1]
          : null,
      history: sortedRatingHistory,
    },
    solvedKeySet,
    attemptedUnsolvedKeySet,
  };
}

/**
 * Recommend problems targeting the user's weak tags, excluding already solved problems.
 */
export function recommendProblems({
  problemset = [],
  analytics,
  targetTags = null,
  minRating = null,
  maxRating = null,
  includeAttemptedUnsolved = true,
  limit = 15,
}) {
  if (!analytics) return [];

  const solvedSet = analytics.solvedKeySet || new Set();
  const unsolvedAttemptSet = analytics.attemptedUnsolvedKeySet || new Set();

  const weakList =
    Array.isArray(targetTags) && targetTags.length > 0
      ? targetTags
      : analytics.tagStats.weakestTags.slice(0, 4).map((t) => t.tag);

  const activeWeakTags =
    weakList.length > 0 ? weakList : ["implementation", "greedy", "math", "dp"];
  const weakTagSet = new Set(activeWeakTags);

  const baseRating =
    analytics.profile.rating ??
    analytics.difficultyStats.averageSolvedRating ??
    1200;

  const effectiveMin =
    typeof minRating === "number" && Number.isFinite(minRating)
      ? minRating
      : Math.max(800, Math.floor((baseRating - 200) / 100) * 100);
  const effectiveMax =
    typeof maxRating === "number" && Number.isFinite(maxRating)
      ? maxRating
      : Math.min(3500, Math.ceil((baseRating + 300) / 100) * 100);

  const midpoint = (effectiveMin + effectiveMax) / 2;
  const candidates = [];
  const seenKeys = new Set();

  for (const raw of problemset) {
    const p = normalizeProblem(raw);
    if (!p || !p.index) continue;
    if (typeof p.rating !== "number") continue;
    if (p.rating < effectiveMin || p.rating > effectiveMax) continue;

    const key = getProblemKey(p);
    if (solvedSet.has(key) || seenKeys.has(key)) continue;

    const matchedWeakTags = p.tags.filter((tag) => weakTagSet.has(tag));
    if (matchedWeakTags.length === 0) continue;

    seenKeys.add(key);
    const previouslyAttempted = unsolvedAttemptSet.has(key);
    if (!includeAttemptedUnsolved && previouslyAttempted) continue;

    const distancePenalty = Math.abs(p.rating - midpoint) * 0.15;
    const popularityBonus = Math.log10(Math.max(1, p.solvedCount) + 1) * 18;
    const attemptBonus = previouslyAttempted ? 400 : 0;
    const score =
      attemptBonus + matchedWeakTags.length * 110 + popularityBonus - distancePenalty;

    candidates.push({
      key,
      contestId: p.contestId,
      problemsetName: p.problemsetName,
      index: p.index,
      name: p.name,
      rating: p.rating,
      tags: p.tags,
      matchedWeakTags,
      solvedCount: p.solvedCount,
      previouslyAttempted,
      url: getProblemUrl(p),
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.solvedCount - a.solvedCount);
  return candidates.slice(0, limit);
}

/**
 * Build a structured comparison dataset between two analyzed Codeforces profiles.
 */
export function compareProfiles(primaryAnalysis, primaryStreak, secondaryAnalysis, secondaryStreak) {
  const ratingsSet = new Set();
  for (const b of primaryAnalysis.difficultyStats.buckets) {
    if (typeof b.rating === "number") ratingsSet.add(b.rating);
  }
  for (const b of secondaryAnalysis.difficultyStats.buckets) {
    if (typeof b.rating === "number") ratingsSet.add(b.rating);
  }
  const difficultyAxis = Array.from(ratingsSet).sort((a, b) => a - b);
  const pDiffMap = new Map(primaryAnalysis.difficultyStats.buckets.map((b) => [b.rating, b.count]));
  const sDiffMap = new Map(secondaryAnalysis.difficultyStats.buckets.map((b) => [b.rating, b.count]));

  const difficultyComparison = difficultyAxis.map((rating) => ({
    rating,
    primaryCount: pDiffMap.get(rating) || 0,
    secondaryCount: sDiffMap.get(rating) || 0,
  }));

  const pTags = new Map(primaryAnalysis.tagStats.allTags.map((t) => [t.tag, t]));
  const sTags = new Map(secondaryAnalysis.tagStats.allTags.map((t) => [t.tag, t]));
  const unionTagNames = Array.from(new Set([...pTags.keys(), ...sTags.keys()]));

  const tagComparison = unionTagNames
    .map((tag) => ({
      tag,
      primarySolved: pTags.get(tag)?.uniqueSolved || 0,
      secondarySolved: sTags.get(tag)?.uniqueSolved || 0,
      combined: (pTags.get(tag)?.uniqueSolved || 0) + (sTags.get(tag)?.uniqueSolved || 0),
    }))
    .sort((a, b) => b.combined - a.combined)
    .slice(0, 12);

  return {
    primary: {
      handle: primaryAnalysis.profile.handle,
      rating: primaryAnalysis.profile.rating,
      maxRating: primaryAnalysis.profile.maxRating,
      rank: primaryAnalysis.profile.rank,
      maxRank: primaryAnalysis.profile.maxRank,
      contribution: primaryAnalysis.profile.contribution,
      uniqueSolved: primaryAnalysis.submissionsSummary.uniqueSolvedCount,
      acceptedSubmissions: primaryAnalysis.submissionsSummary.acceptedSubmissions,
      totalSubmissions: primaryAnalysis.submissionsSummary.totalSubmissions,
      acceptanceRate: primaryAnalysis.submissionsSummary.acceptanceRate,
      contestsCount: primaryAnalysis.contestSummary.contestsCount,
      avgSolvedRating: primaryAnalysis.difficultyStats.averageSolvedRating,
      currentStreak: primaryStreak.currentStreak,
      longestStreak: primaryStreak.longestStreakAllTime,
      activeDays365: primaryStreak.totalActiveDays365,
      ratingHistory: primaryAnalysis.contestSummary.history,
    },
    secondary: {
      handle: secondaryAnalysis.profile.handle,
      rating: secondaryAnalysis.profile.rating,
      maxRating: secondaryAnalysis.profile.maxRating,
      rank: secondaryAnalysis.profile.rank,
      maxRank: secondaryAnalysis.profile.maxRank,
      contribution: secondaryAnalysis.profile.contribution,
      uniqueSolved: secondaryAnalysis.submissionsSummary.uniqueSolvedCount,
      acceptedSubmissions: secondaryAnalysis.submissionsSummary.acceptedSubmissions,
      totalSubmissions: secondaryAnalysis.submissionsSummary.totalSubmissions,
      acceptanceRate: secondaryAnalysis.submissionsSummary.acceptanceRate,
      contestsCount: secondaryAnalysis.contestSummary.contestsCount,
      avgSolvedRating: secondaryAnalysis.difficultyStats.averageSolvedRating,
      currentStreak: secondaryStreak.currentStreak,
      longestStreak: secondaryStreak.longestStreakAllTime,
      activeDays365: secondaryStreak.totalActiveDays365,
      ratingHistory: secondaryAnalysis.contestSummary.history,
    },
    difficultyComparison,
    tagComparison,
  };
}

/**
 * Identify live Codeforces rounds (`phase === "CODING"` or start <= now < end).
 */
export function findActiveLiveContests(
  contests = [],
  nowSec = Math.floor(Date.now() / 1000)
) {
  return (Array.isArray(contests) ? contests : []).filter((c) => {
    if (!c) return false;
    if (c.phase === "CODING") return true;
    if (typeof c.startTimeSeconds === "number" && c.startTimeSeconds > 0) {
      const endSec = c.startTimeSeconds + (c.durationSeconds || 7200);
      return nowSec >= c.startTimeSeconds && nowSec < endSec;
    }
    return false;
  });
}

export function isContestLiveNow(
  contests = [],
  contestId = null,
  nowSec = Math.floor(Date.now() / 1000)
) {
  const active = findActiveLiveContests(contests, nowSec);
  if (contestId === null || contestId === undefined) {
    return active[0] || null;
  }
  const cid = Number(contestId);
  return active.find((c) => Number(c.id) === cid) || null;
}

/**
 * Build an automatic per-contest upsolve queue from participated rounds, separating
 * attempted-but-failed problems from unreached problems in those rounds.
 */
export function buildUpsolveQueue({
  ratingHistory = [],
  submissions = [],
  problemset = [],
  contestList = [],
  ignoredMap = {},
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  const liveContestIds = new Set(
    findActiveLiveContests(contestList, nowSec).map((c) => Number(c.id))
  );
  const contestMetaMap = new Map();
  for (const c of Array.isArray(contestList) ? contestList : []) {
    if (c && typeof c.id === "number") contestMetaMap.set(c.id, c);
  }
  for (const r of Array.isArray(ratingHistory) ? ratingHistory : []) {
    if (r && typeof r.contestId === "number" && !contestMetaMap.has(r.contestId)) {
      contestMetaMap.set(r.contestId, {
        id: r.contestId,
        name: r.contestName || `Contest #${r.contestId}`,
        startTimeSeconds: r.ratingUpdateTimeSeconds || null,
        phase: "FINISHED",
      });
    }
  }

  const participatedContests = new Set();
  for (const r of Array.isArray(ratingHistory) ? ratingHistory : []) {
    if (typeof r?.contestId === "number" && !liveContestIds.has(r.contestId)) {
      participatedContests.add(r.contestId);
    }
  }

  const solvedKeys = new Set();
  const attemptsByKey = new Map();
  const subsByContestProblem = new Map();
  const practiceFailedContests = new Set();

  for (const raw of Array.isArray(submissions) ? submissions : []) {
    const sub = normalizeSubmission(raw);
    if (!sub) continue;
    const pKey = getProblemKey(sub.problem);
    const cid = sub.problem.contestId;

    if (typeof cid === "number" && cid > 0 && cid < 100000 && !liveContestIds.has(cid)) {
      const meta = contestMetaMap.get(cid);
      const startSec = meta?.startTimeSeconds;
      const durSec = meta?.durationSeconds || 7200;
      if (
        typeof startSec === "number" &&
        startSec > 0 &&
        sub.creationTimeSeconds >= startSec &&
        sub.creationTimeSeconds <= startSec + durSec
      ) {
        participatedContests.add(cid);
      } else if (sub.verdict !== "OK") {
        practiceFailedContests.add(cid);
      }
    }

    if (sub.verdict === "OK") {
      solvedKeys.add(pKey);
    } else {
      const prev = attemptsByKey.get(pKey) || { count: 0, lastVerdict: sub.verdict, lastTime: 0 };
      prev.count += 1;
      if (sub.creationTimeSeconds >= prev.lastTime) {
        prev.lastTime = sub.creationTimeSeconds;
        prev.lastVerdict = sub.verdict;
      }
      attemptsByKey.set(pKey, prev);
    }

    if (typeof cid === "number" && cid > 0 && cid < 100000 && !subsByContestProblem.has(pKey)) {
      subsByContestProblem.set(pKey, sub.problem);
    }
  }

  const targetContests = new Set([...participatedContests, ...practiceFailedContests]);
  const problemsByContest = new Map();
  const ensureContestProb = (p) => {
    if (!p || typeof p.contestId !== "number" || !targetContests.has(p.contestId)) return;
    if (!problemsByContest.has(p.contestId)) {
      problemsByContest.set(p.contestId, new Map());
    }
    const key = getProblemKey(p);
    if (!problemsByContest.get(p.contestId).has(key)) {
      problemsByContest.get(p.contestId).set(key, p);
    }
  };

  for (const rawP of Array.isArray(problemset) ? problemset : []) {
    const np = normalizeProblem(rawP);
    if (np) ensureContestProb(np);
  }
  for (const p of subsByContestProblem.values()) {
    ensureContestProb(p);
  }

  const contestCards = [];
  const allItems = [];

  for (const cid of targetContests) {
    const probMap = problemsByContest.get(cid);
    if (!probMap || probMap.size === 0) continue;

    const isCompetedRound = participatedContests.has(cid);
    const sortedProbs = Array.from(probMap.values()).sort((a, b) =>
      String(a.index || "").localeCompare(String(b.index || ""), undefined, { numeric: true })
    );

    const meta = contestMetaMap.get(cid);
    const contestName = meta?.name || `Contest #${cid}`;
    const startTimeSeconds = meta?.startTimeSeconds || null;

    let solvedInRound = 0;
    let attemptedFailedCount = 0;
    let unreachedCount = 0;
    const roundQueue = [];

    for (const p of sortedProbs) {
      const key = getProblemKey(p);
      if (solvedKeys.has(key)) {
        solvedInRound += 1;
        continue;
      }
      if (ignoredMap && ignoredMap[key]) {
        continue;
      }
      const attempt = attemptsByKey.get(key);
      if (!attempt && !isCompetedRound) {
        continue;
      }
      const status = attempt ? "attempted_failed" : "unreached";
      if (status === "attempted_failed") attemptedFailedCount += 1;
      else unreachedCount += 1;

      const item = {
        key,
        contestId: cid,
        contestName,
        contestTimeSeconds: startTimeSeconds,
        index: p.index,
        name: p.name,
        rating: p.rating,
        tags: p.tags || [],
        status,
        wrongAttempts: attempt ? attempt.count : 0,
        lastVerdict: attempt ? formatVerdictLabel(attempt.lastVerdict) : "Unreached",
        url: getProblemUrl(p),
      };
      roundQueue.push(item);
      allItems.push(item);
    }

    if (roundQueue.length > 0) {
      contestCards.push({
        contestId: cid,
        contestName,
        startTimeSeconds,
        solvedInRound,
        totalInRound: sortedProbs.length,
        attemptedFailedCount,
        unreachedCount,
        problems: roundQueue,
      });
    }
  }

  contestCards.sort(
    (a, b) => (b.startTimeSeconds || 0) - (a.startTimeSeconds || 0) || b.contestId - a.contestId
  );

  allItems.sort((a, b) => {
    if (a.status !== b.status) return a.status === "attempted_failed" ? -1 : 1;
    return (b.contestTimeSeconds || 0) - (a.contestTimeSeconds || 0) || b.contestId - a.contestId;
  });

  return {
    contests: contestCards,
    items: allItems,
    summary: {
      totalContests: contestCards.length,
      totalItems: allItems.length,
      attemptedFailedCount: allItems.filter((i) => i.status === "attempted_failed").length,
      unreachedCount: allItems.filter((i) => i.status === "unreached").length,
    },
  };
}
