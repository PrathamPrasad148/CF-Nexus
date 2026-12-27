import test from "node:test";
import assert from "node:assert/strict";
import { buildCalendarModel } from "../extension/js/shared/calendar.js";

test("builds 42-cell month grid with today, prev/next overflow, contests, and deduplicated activity", () => {
  const today = new Date(2026, 11, 28, 12, 0, 0); // Dec 28, 2026
  const tsDec28 = Math.floor(new Date(2026, 11, 28, 19, 35, 0).getTime() / 1000);
  const tsJan02Next = Math.floor(new Date(2027, 0, 2, 14, 0, 0).getTime() / 1000);

  const contests = [
    {
      id: 2100,
      name: "Codeforces Round 999 (Div. 2)",
      type: "CF",
      phase: "BEFORE",
      durationSeconds: 7200,
      startTimeSeconds: tsDec28,
    },
    {
      id: 2101,
      name: "Hello 2027",
      type: "CF",
      phase: "BEFORE",
      durationSeconds: 9000,
      startTimeSeconds: tsJan02Next,
    },
  ];

  const submissions = [
    {
      id: 1,
      creationTimeSeconds: tsDec28,
      verdict: "OK",
      programmingLanguage: "GNU C++20",
      problem: { contestId: 2050, index: "A", name: "Alpha", rating: 800, tags: ["math"] },
    },
    // Repeat AC same problem same day should not double unique count
    {
      id: 2,
      creationTimeSeconds: tsDec28 + 120,
      verdict: "OK",
      programmingLanguage: "GNU C++20",
      problem: { contestId: 2050, index: "A", name: "Alpha", rating: 800, tags: ["math"] },
    },
  ];

  const model = buildCalendarModel({
    contests,
    submissions,
    year: 2026,
    month: 11,
    filter: "all",
    todayDate: today,
  });

  assert.equal(model.monthName, "December");
  assert.equal(model.cells.length, 42);
  assert.ok(model.years.includes(2026) && model.years.includes(2027));

  const dec28Cell = model.cells.find((c) => c.dateKey === "2026-12-28");
  assert.ok(dec28Cell);
  assert.equal(dec28Cell.isCurrentMonth, true);
  assert.equal(dec28Cell.isToday, true);
  assert.equal(dec28Cell.contests.length, 1);
  assert.equal(dec28Cell.hasUpcoming, true);
  assert.equal(dec28Cell.activity.uniqueSolvedCount, 1);
  assert.equal(dec28Cell.activity.acceptedSubmissions, 2);

  // Leading/trailing adjacent month dates included accurately
  const jan02Cell = model.cells.find((c) => c.dateKey === "2027-01-02");
  assert.ok(jan02Cell);
  assert.equal(jan02Cell.isCurrentMonth, false);
  assert.equal(jan02Cell.isNextMonth, true);
  assert.equal(jan02Cell.contests.length, 1);

  assert.equal(model.summary.monthContestCount, 1);
  assert.equal(model.summary.monthActiveDays, 1);
  assert.equal(model.summary.monthSolvedCount, 1);
});

test("applies calendar filters accurately across contests, upcoming rounds, and solved days", () => {
  const today = new Date(2026, 11, 28, 12, 0, 0);
  const tsDec10 = Math.floor(new Date(2026, 11, 10, 15, 0, 0).getTime() / 1000);
  const tsDec15 = Math.floor(new Date(2026, 11, 15, 15, 0, 0).getTime() / 1000);

  const contests = [
    { id: 10, name: "Past Round", phase: "FINISHED", startTimeSeconds: tsDec10, durationSeconds: 7200 },
  ];
  const submissions = [
    {
      id: 5,
      creationTimeSeconds: tsDec15,
      verdict: "OK",
      problem: { contestId: 10, index: "A", name: "X", rating: 900 },
    },
  ];

  const contestsOnly = buildCalendarModel({ contests, submissions, year: 2026, month: 11, filter: "contests", todayDate: today });
  assert.equal(contestsOnly.cells.find((c) => c.dateKey === "2026-12-10").matchesFilter, true);
  assert.equal(contestsOnly.cells.find((c) => c.dateKey === "2026-12-15").matchesFilter, false);

  const solvedOnly = buildCalendarModel({ contests, submissions, year: 2026, month: 11, filter: "solved", todayDate: today });
  assert.equal(solvedOnly.cells.find((c) => c.dateKey === "2026-12-10").matchesFilter, false);
  assert.equal(solvedOnly.cells.find((c) => c.dateKey === "2026-12-15").matchesFilter, true);
});
