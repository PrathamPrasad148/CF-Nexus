import { createCodeforcesClient } from "./shared/api.js";
import { clearAllCache, getCacheSummary } from "./shared/storage.js";

const client = createCodeforcesClient();
const DASHBOARD_PATH = "dashboard.html";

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
