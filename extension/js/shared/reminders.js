export const REMINDER_POLL_ALARM = "cfn-contest-reminder-poll";
export const REMINDER_NEXT_ALARM = "cfn-contest-next-reminder";

export function formatReminderLeadTime(startTimeSeconds, nowMs = Date.now()) {
  const diffMin = Math.max(1, Math.round((startTimeSeconds * 1000 - nowMs) / 60000));
  if (diffMin >= 60) {
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${diffMin}m`;
}

/**
 * Return upcoming ("BEFORE") contests whose reminder window is currently due and not yet notified.
 */
export function selectDueContestReminders(
  contests = [],
  { leadMinutes = 30, nowMs = Date.now(), notifiedIds = {} } = {}
) {
  const safeLeadMs = Math.max(5, Number(leadMinutes) || 30) * 60 * 1000;
  const due = [];

  for (const c of Array.isArray(contests) ? contests : []) {
    if (!c || c.phase !== "BEFORE" || typeof c.startTimeSeconds !== "number") continue;
    const idKey = String(c.id);
    if (notifiedIds && notifiedIds[idKey]) continue;

    const startMs = c.startTimeSeconds * 1000;
    if (startMs > nowMs && startMs <= nowMs + safeLeadMs) {
      due.push({
        id: c.id,
        name: c.name || `Contest #${c.id}`,
        startTimeSeconds: c.startTimeSeconds,
        durationSeconds: c.durationSeconds || 7200,
        leadText: formatReminderLeadTime(c.startTimeSeconds, nowMs),
        url: `https://codeforces.com/contest/${c.id}`,
      });
    }
  }

  due.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
  return due;
}

/**
 * Compute exact timestamp (ms) when the next contest reminder trigger should wake the service worker.
 */
export function getNextReminderTriggerMs(
  contests = [],
  { leadMinutes = 30, nowMs = Date.now(), notifiedIds = {} } = {}
) {
  const safeLeadMs = Math.max(5, Number(leadMinutes) || 30) * 60 * 1000;
  let earliest = null;

  for (const c of Array.isArray(contests) ? contests : []) {
    if (!c || c.phase !== "BEFORE" || typeof c.startTimeSeconds !== "number") continue;
    if (notifiedIds && notifiedIds[String(c.id)]) continue;

    const startMs = c.startTimeSeconds * 1000;
    if (startMs <= nowMs) continue;

    const triggerAt = Math.max(nowMs + 5000, startMs - safeLeadMs);
    if (earliest === null || triggerAt < earliest) {
      earliest = triggerAt;
    }
  }

  return earliest;
}
