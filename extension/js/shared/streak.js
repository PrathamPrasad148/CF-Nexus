import { getProblemKey, normalizeSubmission } from "./analytics.js";

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * Format a Date object into local YYYY-MM-DD calendar string.
 */
export function formatLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parse YYYY-MM-DD into a local Date anchored at 12:00 PM to avoid DST boundary drift.
 */
export function parseDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map((n) => Number.parseInt(n, 10));
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDaysToKey(dateKey, deltaDays) {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateKey(dt);
}

export function toLocalDateKeyFromUnix(unixSeconds) {
  return formatLocalDateKey(new Date(unixSeconds * 1000));
}

function diffDaysInclusive(startKey, endKey) {
  const a = parseDateKey(startKey);
  const b = parseDateKey(endKey);
  return Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
}

export function computeIntensityLevel(count) {
  if (!count || count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

/**
 * Summarize a contiguous window [startKey, endKey] while keeping accepted
 * submission counts and deduplicated unique solved problem counts separate.
 */
function summarizeWindow(dailyMap, startKey, endKey, dailyGoal) {
  let acceptedSubmissions = 0;
  let totalSubmissions = 0;
  let activeDays = 0;
  let goalMetDays = 0;
  let firstTimeSolvedCount = 0;
  const uniqueWindowProblems = new Set();

  let cursor = startKey;
  let totalDays = 0;
  while (cursor <= endKey) {
    totalDays += 1;
    const day = dailyMap.get(cursor);
    if (day) {
      acceptedSubmissions += day.acceptedSubmissions;
      totalSubmissions += day.totalSubmissions;
      firstTimeSolvedCount += day.firstTimeSolvedCount;
      if (day.acceptedSubmissions > 0) {
        activeDays += 1;
      }
      if (day.uniqueSolvedCount >= dailyGoal) {
        goalMetDays += 1;
      }
      for (const key of day.uniqueProblemKeys) {
        uniqueWindowProblems.add(key);
      }
    }
    cursor = addDaysToKey(cursor, 1);
  }

  return {
    startKey,
    endKey,
    totalDays,
    acceptedSubmissions,
    totalSubmissions,
    uniqueProblemsSolved: uniqueWindowProblems.size,
    firstTimeSolvedCount,
    activeDays,
    goalMetDays,
    dailyAvgUnique: totalDays > 0 ? uniqueWindowProblems.size / totalDays : 0,
    dailyAvgAccepted: totalDays > 0 ? acceptedSubmissions / totalDays : 0,
  };
}

/**
 * Analyze daily problem-solving activity, 365-day heatmap, streaks, summaries, and goal tracking.
 *
 * Repeated accepted submissions of the same problem are tracked under `acceptedSubmissions`,
 * while `uniqueProblemsSolved` deduplicates problems by canonical problem key.
 */
export function analyzeStreak(submissions = [], { dailyGoal = 2, todayDate = new Date() } = {}) {
  const safeGoal =
    Number.isFinite(Number(dailyGoal)) && Number(dailyGoal) >= 1
      ? Math.floor(Number(dailyGoal))
      : 2;

  const todayKey = formatLocalDateKey(todayDate);
  const yesterdayKey = addDaysToKey(todayKey, -1);
  const windowStartKey = addDaysToKey(todayKey, -364);

  const normalizedSubs = submissions
    .map(normalizeSubmission)
    .filter((s) => s && typeof s.creationTimeSeconds === "number" && s.creationTimeSeconds > 0);

  // Sort chronologically so earliest OK submission date per problem is deterministic.
  normalizedSubs.sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds);

  const dailyMap = new Map();
  const allTimeUniqueSolved = new Set();
  let allTimeAcceptedSubmissions = 0;

  function ensureDay(dateKey) {
    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, {
        dateKey,
        acceptedSubmissions: 0,
        totalSubmissions: 0,
        uniqueProblemKeys: new Set(),
        uniqueSolvedCount: 0,
        firstTimeSolvedCount: 0,
      });
    }
    return dailyMap.get(dateKey);
  }

  for (const sub of normalizedSubs) {
    const dateKey = toLocalDateKeyFromUnix(sub.creationTimeSeconds);
    const day = ensureDay(dateKey);
    day.totalSubmissions += 1;

    if (sub.verdict === "OK") {
      allTimeAcceptedSubmissions += 1;
      day.acceptedSubmissions += 1;

      const pKey = getProblemKey(sub.problem);
      day.uniqueProblemKeys.add(pKey);
      day.uniqueSolvedCount = day.uniqueProblemKeys.size;

      if (!allTimeUniqueSolved.has(pKey)) {
        allTimeUniqueSolved.add(pKey);
        day.firstTimeSolvedCount += 1;
      }
    }
  }

  // Active calendar dates across all time
  const activeDatesAllTime = Array.from(dailyMap.values())
    .filter((d) => d.acceptedSubmissions > 0)
    .map((d) => d.dateKey)
    .sort();

  // Compute longest streak across all time
  let longestStreakAllTime = 0;
  let longestStreakRange = null;
  let runLen = 0;
  let runStart = null;
  let prevKey = null;

  for (const key of activeDatesAllTime) {
    if (prevKey !== null && diffDaysInclusive(prevKey, key) === 1) {
      runLen += 1;
    } else {
      runLen = 1;
      runStart = key;
    }
    if (runLen >= longestStreakAllTime) {
      longestStreakAllTime = runLen;
      longestStreakRange = { startKey: runStart, endKey: key };
    }
    prevKey = key;
  }

  // Compute longest streak inside the 365-day window
  const activeDates365 = activeDatesAllTime.filter(
    (k) => k >= windowStartKey && k <= todayKey
  );
  let longestStreak365 = 0;
  let run365 = 0;
  let prev365 = null;
  for (const key of activeDates365) {
    if (prev365 !== null && diffDaysInclusive(prev365, key) === 1) {
      run365 += 1;
    } else {
      run365 = 1;
    }
    longestStreak365 = Math.max(longestStreak365, run365);
    prev365 = key;
  }

  // Compute current active streak (ending today, or ending yesterday if today hasn't had a solve yet)
  const activeSet = new Set(activeDatesAllTime);
  const solvedToday = activeSet.has(todayKey);
  let currentStreak = 0;
  let currentStreakStatus = "inactive";

  if (solvedToday) {
    currentStreakStatus = "active_today";
    let cursor = todayKey;
    while (activeSet.has(cursor)) {
      currentStreak += 1;
      cursor = addDaysToKey(cursor, -1);
    }
  } else if (activeSet.has(yesterdayKey)) {
    currentStreakStatus = "at_risk";
    let cursor = yesterdayKey;
    while (activeSet.has(cursor)) {
      currentStreak += 1;
      cursor = addDaysToKey(cursor, -1);
    }
  }

  // Build 365-day flat cell list + 7-row week grid for GitHub-style heatmap
  let maxAcceptedInWindow = 0;
  let maxUniqueInWindow = 0;
  let goalMetDays365 = 0;
  const windowDays = [];

  for (let offset = 0; offset < 365; offset += 1) {
    const dateKey = addDaysToKey(windowStartKey, offset);
    const entry = dailyMap.get(dateKey);
    const accepted = entry ? entry.acceptedSubmissions : 0;
    const unique = entry ? entry.uniqueSolvedCount : 0;
    const firstTime = entry ? entry.firstTimeSolvedCount : 0;
    const totalSubs = entry ? entry.totalSubmissions : 0;
    maxAcceptedInWindow = Math.max(maxAcceptedInWindow, accepted);
    maxUniqueInWindow = Math.max(maxUniqueInWindow, unique);
    const goalMet = unique >= safeGoal;
    if (goalMet) goalMetDays365 += 1;

    windowDays.push({
      dateKey,
      weekday: parseDateKey(dateKey).getDay(),
      acceptedSubmissions: accepted,
      uniqueSolvedCount: unique,
      firstTimeSolvedCount: firstTime,
      totalSubmissions: totalSubs,
      goalMet,
      isToday: dateKey === todayKey,
      inWindow: true,
    });
  }

  for (const day of windowDays) {
    day.levelAccepted = computeIntensityLevel(day.acceptedSubmissions);
    day.levelUnique = computeIntensityLevel(day.uniqueSolvedCount);
  }

  // Pad front to Sunday (0) and back to Saturday (6) to form clean weekly columns
  const firstWeekday = windowDays[0].weekday;
  const paddedCells = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    paddedCells.push({ inWindow: false, dateKey: null });
  }
  paddedCells.push(...windowDays);
  while (paddedCells.length % 7 !== 0) {
    paddedCells.push({ inWindow: false, dateKey: null });
  }

  const weeks = [];
  const monthLabels = [];
  let lastLabeledMonth = null;

  for (let w = 0; w < paddedCells.length / 7; w += 1) {
    const col = paddedCells.slice(w * 7, w * 7 + 7);
    weeks.push(col);

    const firstValid = col.find((c) => c.inWindow && c.dateKey);
    if (firstValid) {
      const monthPart = firstValid.dateKey.slice(0, 7);
      const monthIndex = Number.parseInt(firstValid.dateKey.slice(5, 7), 10) - 1;
      if (monthPart !== lastLabeledMonth) {
        // Avoid crowded label on column 0 if only a couple days remain in that starting month
        const dayOfMonth = Number.parseInt(firstValid.dateKey.slice(8, 10), 10);
        if (w > 0 || dayOfMonth <= 15) {
          monthLabels.push({ weekIndex: w, label: MONTH_NAMES[monthIndex] });
        }
        lastLabeledMonth = monthPart;
      }
    }
  }

  // Summaries: Today, Last 7 Days, Previous 7 Days, Last 30 Days, Last 365 Days
  const todayEntry = dailyMap.get(todayKey);
  const todayAccepted = todayEntry ? todayEntry.acceptedSubmissions : 0;
  const todayUnique = todayEntry ? todayEntry.uniqueSolvedCount : 0;

  const last7Days = summarizeWindow(dailyMap, addDaysToKey(todayKey, -6), todayKey, safeGoal);
  const previous7Days = summarizeWindow(
    dailyMap,
    addDaysToKey(todayKey, -13),
    addDaysToKey(todayKey, -7),
    safeGoal
  );
  const last30Days = summarizeWindow(dailyMap, addDaysToKey(todayKey, -29), todayKey, safeGoal);
  const last365Days = summarizeWindow(dailyMap, windowStartKey, todayKey, safeGoal);

  // Calendar monthly breakdown for the trailing 12 months
  const monthlyBreakdown = [];
  const anchorMonth = new Date(todayDate.getFullYear(), todayDate.getMonth(), 1, 12, 0, 0);
  for (let mOffset = 11; mOffset >= 0; mOffset -= 1) {
    const startDt = new Date(anchorMonth.getFullYear(), anchorMonth.getMonth() - mOffset, 1, 12, 0, 0);
    const endDt = new Date(startDt.getFullYear(), startDt.getMonth() + 1, 0, 12, 0, 0);
    const effectiveEndDt = mOffset === 0 && endDt > todayDate ? parseDateKey(todayKey) : endDt;
    const summary = summarizeWindow(
      dailyMap,
      formatLocalDateKey(startDt),
      formatLocalDateKey(effectiveEndDt),
      safeGoal
    );
    monthlyBreakdown.push({
      monthKey: `${startDt.getFullYear()}-${String(startDt.getMonth() + 1).padStart(2, "0")}`,
      label: `${MONTH_NAMES[startDt.getMonth()]} ${startDt.getFullYear()}`,
      shortLabel: MONTH_NAMES[startDt.getMonth()],
      ...summary,
    });
  }

  return {
    todayKey,
    windowStartKey,
    dailyGoal: safeGoal,
    currentStreak,
    currentStreakStatus,
    solvedToday,
    longestStreakAllTime,
    longestStreak365,
    longestStreakRange,
    totalActiveDays365: activeDates365.length,
    totalActiveDaysAllTime: activeDatesAllTime.length,
    allTimeAcceptedSubmissions,
    allTimeUniqueSolved: allTimeUniqueSolved.size,
    goalMetDays365,
    todayStats: {
      dateKey: todayKey,
      acceptedSubmissions: todayAccepted,
      uniqueSolvedCount: todayUnique,
      firstTimeSolvedCount: todayEntry ? todayEntry.firstTimeSolvedCount : 0,
      goalMet: todayUnique >= safeGoal,
      progressPct: Math.min(100, Math.round((todayUnique / safeGoal) * 100)),
    },
    last7Days,
    previous7Days,
    last30Days,
    last365Days,
    monthlyBreakdown,
    heatmap: {
      days: windowDays,
      weeks,
      monthLabels,
      maxAcceptedInWindow,
      maxUniqueInWindow,
    },
  };
}
