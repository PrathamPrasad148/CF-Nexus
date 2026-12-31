import { createCodeforcesClient } from "./shared/api.js";
import {
  REMINDER_NEXT_ALARM,
  REMINDER_POLL_ALARM,
  getNextReminderTriggerMs,
  selectDueContestReminders,
} from "./shared/reminders.js";
import {
  SETTINGS_KEY,
  clearAllCache,
  exportExtensionBackup,
  getCacheSummary,
  importExtensionBackup,
  loadNotifiedContests,
  loadSettings,
  markContestNotified,
} from "./shared/storage.js";

const client = createCodeforcesClient();
const DASHBOARD_PATH = "dashboard.html";
let reminderSyncChain = Promise.resolve();

async function openOrFocusDashboard(hash = "") {
  const baseUrl = chrome.runtime.getURL(DASHBOARD_PATH);
  const fullUrl = hash ? `${baseUrl}${hash.startsWith("#") ? hash : `#${hash}`}` : baseUrl;

  try {
    const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
    if (existingTabs.length > 0) {
      const targetTab = existingTabs[0];
      await chrome.tabs.update(targetTab.id, { active: true, url: fullUrl });
      if (typeof targetTab.windowId === "number") {
        await chrome.windows.update(targetTab.windowId, { focused: true });
      }
      return;
    }
  } catch {
    // Fall back to creating a new tab if querying fails.
  }

  await chrome.tabs.create({ url: fullUrl });
}

function syncContestReminders(options = {}) {
  const run = reminderSyncChain.then(() => runSyncContestReminders(options));
  reminderSyncChain = run.catch(() => {});
  return run;
}

async function runSyncContestReminders({ fireDue = true } = {}) {
  if (!chrome.alarms) return { scheduled: false, firedCount: 0 };

  const settings = await loadSettings();
  if (!settings.contestRemindersEnabled) {
    await chrome.alarms.clear(REMINDER_POLL_ALARM);
    await chrome.alarms.clear(REMINDER_NEXT_ALARM);
    return { scheduled: false, firedCount: 0 };
  }

  await chrome.alarms.create(REMINDER_POLL_ALARM, { periodInMinutes: 5 });

  let contests = [];
  try {
    const res = await client.getContestList({ gym: false });
    contests = res.data || [];
  } catch {
    return { scheduled: true, firedCount: 0 };
  }

  const nowMs = Date.now();
  const notifiedIds = await loadNotifiedContests(undefined, nowMs);
  let firedCount = 0;

  if (fireDue && chrome.notifications) {
    const due = selectDueContestReminders(contests, {
      leadMinutes: settings.contestReminderMinutes,
      nowMs,
      notifiedIds,
    });
    for (const c of due) {
      try {
        await chrome.notifications.create(`cfn-contest-${c.id}`, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
          title: `CF Nexus · ${c.name}`,
          message: `Starts in ${c.leadText}. Click to open contest page.`,
          priority: 2,
        });
        await markContestNotified(c.id, undefined, nowMs);
        notifiedIds[String(c.id)] = nowMs;
        firedCount += 1;
      } catch {
        // Ignore notification errors cleanly.
      }
    }
  }

  const nextAt = getNextReminderTriggerMs(contests, {
    leadMinutes: settings.contestReminderMinutes,
    nowMs,
    notifiedIds,
  });
  await chrome.alarms.clear(REMINDER_NEXT_ALARM);
  if (typeof nextAt === "number") {
    await chrome.alarms.create(REMINDER_NEXT_ALARM, { when: nextAt });
  }
  return { scheduled: true, firedCount, nextAt };
}

function serializeError(err) {
  return {
    code: err?.code || "UNKNOWN_ERROR",
    message: err?.message || "Unexpected Codeforces API error.",
  };
}

async function handleMessage(msg) {
  const type = msg?.type;
  switch (type) {
    case "CFN_GET_USER_INFO": {
      const data = await client.getUserInfo(msg.handle, { forceRefresh: Boolean(msg.forceRefresh) });
      return { ok: true, result: data };
    }
    case "CFN_GET_PROFILE_BUNDLE": {
      const data = await client.loadProfileBundle(msg.handle, {
        forceRefresh: Boolean(msg.forceRefresh),
      });
      return { ok: true, result: data };
    }
    case "CFN_GET_PROBLEMSET": {
      const data = await client.getProblemset({ forceRefresh: Boolean(msg.forceRefresh) });
      return { ok: true, result: data };
    }
    case "CFN_GET_CONTEST_LIST": {
      const data = await client.getContestList({
        gym: Boolean(msg.gym),
        forceRefresh: Boolean(msg.forceRefresh),
      });
      return { ok: true, result: data };
    }
    case "CFN_GET_CACHE_SUMMARY": {
      const summary = await getCacheSummary();
      return { ok: true, result: summary };
    }
    case "CFN_CLEAR_CACHE": {
      const removed = await clearAllCache();
      return { ok: true, result: { removed } };
    }
    case "CFN_EXPORT_BACKUP": {
      const backup = await exportExtensionBackup();
      return { ok: true, result: backup };
    }
    case "CFN_IMPORT_BACKUP": {
      const result = await importExtensionBackup(msg.payload, undefined, { mode: msg.mode || "replace" });
      await syncContestReminders({ fireDue: false });
      return { ok: true, result };
    }
    case "CFN_SYNC_REMINDERS": {
      const res = await syncContestReminders({ fireDue: Boolean(msg.fireDue) });
      return { ok: true, result: res };
    }
    case "CFN_SEND_TEST_REMINDER": {
      if (!chrome.notifications) {
        throw new Error("Chrome notifications API is unavailable.");
      }
      await chrome.notifications.create(`cfn-test-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
        title: "CF Nexus · Contest Reminders Active",
        message: "You will receive browser alerts before Codeforces rounds start.",
        priority: 1,
      });
      return { ok: true };
    }
    case "CFN_OPEN_DASHBOARD": {
      await openOrFocusDashboard(msg.hash || "");
      return { ok: true };
    }
    default:
      return { ok: false, error: { code: "UNKNOWN_MESSAGE", message: `Unsupported message: ${type}` } };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: serializeError(err) }));
  return true;
});

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === REMINDER_POLL_ALARM || alarm.name === REMINDER_NEXT_ALARM) {
      syncContestReminders({ fireDue: true }).catch(() => {});
    }
  });
}

if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener((notifId) => {
    chrome.notifications.clear(notifId);
    const m = String(notifId || "").match(/^cfn-contest-(\d+)$/);
    if (m) {
      chrome.tabs.create({ url: `https://codeforces.com/contest/${m[1]}` });
    } else if (String(notifId || "").startsWith("cfn-test-")) {
      openOrFocusDashboard("calendar").catch(() => {});
    }
  });
}

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[SETTINGS_KEY]) {
      syncContestReminders({ fireDue: false }).catch(() => {});
    }
  });
}

chrome.runtime.onInstalled?.addListener(() => {
  syncContestReminders({ fireDue: false }).catch(() => {});
});

chrome.runtime.onStartup?.addListener(() => {
  syncContestReminders({ fireDue: true }).catch(() => {});
});

syncContestReminders({ fireDue: false }).catch(() => {});
