import test from "node:test";
import assert from "node:assert/strict";
import {
  getNextReminderTriggerMs,
  selectDueContestReminders,
} from "../extension/js/shared/reminders.js";

test("selects due upcoming contests within reminder lead window without duplicates", () => {
  const nowMs = 1_800_000_000_000;
  const contests = [
    { id: 3001, name: "Starting Soon Div. 2", phase: "BEFORE", startTimeSeconds: Math.floor((nowMs + 15 * 60_000) / 1000), durationSeconds: 7200 },
    { id: 3002, name: "Already Notified", phase: "BEFORE", startTimeSeconds: Math.floor((nowMs + 20 * 60_000) / 1000), durationSeconds: 7200 },
    { id: 3003, name: "Far Future", phase: "BEFORE", startTimeSeconds: Math.floor((nowMs + 90 * 60_000) / 1000), durationSeconds: 7200 },
    { id: 3004, name: "Live Round", phase: "CODING", startTimeSeconds: Math.floor((nowMs - 600_000) / 1000), durationSeconds: 7200 },
  ];

  const due = selectDueContestReminders(contests, {
    leadMinutes: 30,
    nowMs,
    notifiedIds: { "3002": nowMs - 60_000 },
  });

  assert.equal(due.length, 1);
  assert.equal(due[0].id, 3001);
  assert.equal(due[0].leadText, "15m");

  const nextAt = getNextReminderTriggerMs(contests, {
    leadMinutes: 30,
    nowMs,
    notifiedIds: { "3001": nowMs, "3002": nowMs },
  });
  assert.equal(nextAt, (nowMs + 90 * 60_000) - 30 * 60_000);
});
