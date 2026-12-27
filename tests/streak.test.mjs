import test from "node:test";
import assert from "node:assert/strict";
import { analyzeStreak, computeIntensityLevel } from "../extension/js/shared/streak.js";

function unixAtLocal(year, month1Based, day, hour = 14) {
  return Math.floor(new Date(year, month1Based - 1, day, hour, 0, 0).getTime() / 1000);
}

function okSub(id, unixTime, contestId, index) {
  return {
    id,
    creationTimeSeconds: unixTime,
    verdict: "OK",
    programmingLanguage: "GNU C++20",
    problem: { contestId, index, name: `Prob ${contestId}${index}`, rating: 1200, tags: ["math"] },
  };
}

test("separates daily accepted submissions from deduplicated unique solved problems", () => {
  const today = new Date(2026, 11, 27, 12, 0, 0); // Dec 27, 2026
  const tsToday = unixAtLocal(2026, 12, 27, 10);
  const tsYesterday = unixAtLocal(2026, 12, 26, 16);

  const submissions = [
    // Today: 3 OK submissions, only 2 unique problems (1900A submitted twice)
    okSub(1, tsToday, 1900, "A"),
    okSub(2, tsToday + 60, 1900, "A"),
    okSub(3, tsToday + 120, 1900, "B"),
    // Yesterday: re-solved 1900A on Dec 26 too (actually earlier chronologically -> first solve was Dec 26!)
    okSub(4, tsYesterday, 1900, "A"),
    // Plus one WA today (should not count as accepted or active if alone, here there are OKs)
    {
      id: 5,
      creationTimeSeconds: tsToday + 180,
      verdict: "WRONG_ANSWER",
      programmingLanguage: "GNU C++20",
      problem: { contestId: 1900, index: "C", name: "C", rating: 1400, tags: ["dp"] },
    },
  ];

  const streak = analyzeStreak(submissions, { dailyGoal: 2, todayDate: today });

  // Today has 3 accepted submissions, 2 unique problems solved today, 1 first-time solve (1900B)
  assert.equal(streak.todayStats.acceptedSubmissions, 3);
  assert.equal(streak.todayStats.uniqueSolvedCount, 2);
  assert.equal(streak.todayStats.firstTimeSolvedCount, 1);
  assert.equal(streak.todayStats.goalMet, true);

  // All-time totals: 4 accepted submissions, 2 unique problems overall (NOT 1 + 2 = 3!)
  assert.equal(streak.allTimeAcceptedSubmissions, 4);
  assert.equal(streak.allTimeUniqueSolved, 2);
  assert.equal(streak.last7Days.acceptedSubmissions, 4);
  assert.equal(streak.last7Days.uniqueProblemsSolved, 2);
  assert.equal(streak.last7Days.activeDays, 2);
});

test("computes current active, at-risk, and longest streaks accurately across 365 days", () => {
  const today = new Date(2026, 11, 27, 12, 0, 0);

  // 4-day historical streak in June 2026, and 2-day current streak ending yesterday (Dec 25, Dec 26)
  const submissions = [
    okSub(1, unixAtLocal(2026, 6, 10), 100, "A"),
    okSub(2, unixAtLocal(2026, 6, 11), 101, "A"),
    okSub(3, unixAtLocal(2026, 6, 12), 102, "A"),
    okSub(4, unixAtLocal(2026, 6, 13), 103, "A"),

    okSub(5, unixAtLocal(2026, 12, 25), 200, "A"),
    okSub(6, unixAtLocal(2026, 12, 26), 201, "A"),
  ];

  const atRisk = analyzeStreak(submissions, { dailyGoal: 2, todayDate: today });
  assert.equal(atRisk.currentStreak, 2);
  assert.equal(atRisk.currentStreakStatus, "at_risk");
  assert.equal(atRisk.solvedToday, false);
  assert.equal(atRisk.longestStreakAllTime, 4);
  assert.equal(atRisk.longestStreak365, 4);
  assert.equal(atRisk.totalActiveDays365, 6);
  assert.equal(atRisk.heatmap.days.length, 365);

  // Add a solve today -> currentStreak becomes 3 and active_today
  const activeToday = analyzeStreak(
    [...submissions, okSub(7, unixAtLocal(2026, 12, 27), 202, "A")],
    { dailyGoal: 2, todayDate: today }
  );
  assert.equal(activeToday.currentStreak, 3);
  assert.equal(activeToday.currentStreakStatus, "active_today");
  assert.equal(activeToday.solvedToday, true);
  assert.equal(activeToday.todayStats.goalMet, false);
  assert.equal(activeToday.todayStats.progressPct, 50);
});

test("handles empty submissions gracefully with 365 heatmap cells", () => {
  const today = new Date(2026, 11, 27, 12, 0, 0);
  const res = analyzeStreak([], { dailyGoal: 3, todayDate: today });
  assert.equal(res.currentStreak, 0);
  assert.equal(res.currentStreakStatus, "inactive");
  assert.equal(res.longestStreakAllTime, 0);
  assert.equal(res.totalActiveDays365, 0);
  assert.equal(res.heatmap.days.length, 365);
  assert.equal(res.monthlyBreakdown.length, 12);
});

test("maps intensity levels cleanly to 0, 1, 2-3, 4-6, and 7+ unique problems", () => {
  assert.equal(computeIntensityLevel(0), 0);
  assert.equal(computeIntensityLevel(1), 1);
  assert.equal(computeIntensityLevel(2), 2);
  assert.equal(computeIntensityLevel(3), 2);
  assert.equal(computeIntensityLevel(4), 3);
  assert.equal(computeIntensityLevel(6), 3);
  assert.equal(computeIntensityLevel(7), 4);
  assert.equal(computeIntensityLevel(18), 4);

  const today = new Date(2026, 11, 28, 12, 0, 0);
  const ts = unixAtLocal(2026, 12, 27, 15);
  const subs = [
    okSub(1, ts, 100, "A"),
    okSub(2, ts + 30, 100, "A"),
    okSub(3, ts + 60, 100, "A"),
    {
      id: 4,
      creationTimeSeconds: ts + 90,
      verdict: "WRONG_ANSWER",
      programmingLanguage: "GNU C++20",
      problem: { contestId: 100, index: "B", name: "B", rating: 1200, tags: ["math"] },
    },
  ];
  const st = analyzeStreak(subs, { dailyGoal: 2, todayDate: today });
  const dec27 = st.heatmap.days.find((d) => d.dateKey === "2026-12-27");
  const dec28 = st.heatmap.days.find((d) => d.dateKey === "2026-12-28");
  assert.equal(dec27.uniqueSolvedCount, 1);
  assert.equal(dec27.acceptedSubmissions, 3);
  assert.equal(dec27.levelUnique, 1);
  assert.equal(dec27.levelAccepted, 2);
  assert.equal(dec28.uniqueSolvedCount, 0);
  assert.equal(dec28.levelUnique, 0);
});
