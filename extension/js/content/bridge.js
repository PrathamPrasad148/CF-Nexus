export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeCodeforcesUrl(url) {
  if (typeof url !== "string") return "https://codeforces.com";
  return url.startsWith("https://codeforces.com/") ? url : "https://codeforces.com";
}

export function formatSigned(num) {
  if (typeof num !== "number" || !Number.isFinite(num)) return "—";
  return num > 0 ? `+${num}` : String(num);
}

export function formatRelativeTime(timestampMs, nowMs = Date.now()) {
  if (!timestampMs) return "Not synced";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

/**
 * Send a structured request to the centralized MV3 background service worker.
 */
export async function sendBackground(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res || !res.ok) {
    throw new Error(res?.error?.message || "Extension background request failed.");
  }
  return res.result;
}

/**
 * Detect logged-in handle from Codeforces header (.lang-chooser + profile link).
 */
export function detectLoggedInHandle(doc = document) {
  const headerLinks = doc.querySelectorAll('#header .lang-chooser a[href^="/profile/"]');
  for (const a of headerLinks) {
    const text = a.textContent?.trim();
    if (text && !text.includes("Enter")) {
      return text;
    }
  }
  return "";
}

/**
 * Classify the current Codeforces URL path into a CF NEXUS enhancer route.
 */
export function parseCodeforcesRoute(pathname) {
  const path = String(pathname || "/");

  let m = path.match(/^\/profile\/([^/?#]+)/i);
  if (m) return { page: "profile", handle: decodeURIComponent(m[1]) };

  m = path.match(/^\/problemset\/problem\/(\d+)\/([^/?#]+)/i);
  if (m) return { page: "problem", source: "problemset", contestId: Number(m[1]), index: m[2] };

  m = path.match(/^\/(contest|gym)\/(\d+)\/problem\/([^/?#]+)/i);
  if (m) return { page: "problem", source: m[1].toLowerCase(), contestId: Number(m[2]), index: m[3] };

  m = path.match(/^\/(contest|gym)\/(\d+)\/standings/i);
  if (m) return { page: "standings", source: m[1].toLowerCase(), contestId: Number(m[2]) };

  m = path.match(/^\/(contest|gym)\/(\d+)(?:\/(problems|my|status|submissions))?\/?$/i);
  if (m) return { page: "contest", source: m[1].toLowerCase(), contestId: Number(m[2]) };

  if (/^\/problemset(?:\/page\/\d+)?\/?$/i.test(path)) {
    return { page: "problemset" };
  }

  if (/^\/contests\/?$/i.test(path)) {
    return { page: "contests" };
  }

  if (/^\/calendar\/?$/i.test(path)) {
    return { page: "calendar" };
  }

  return { page: "general" };
}

export function getSharedTooltip() {
  let el = document.getElementById("cfn-global-tooltip");
  if (!el) {
    el = document.createElement("div");
    el.id = "cfn-global-tooltip";
    el.className = "cfn-tooltip cfn-hidden";
    document.body.appendChild(el);
  }
  return el;
}
