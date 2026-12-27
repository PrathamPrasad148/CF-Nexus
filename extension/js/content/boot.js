/**
 * Synchronous zero-flash theme bootstrap executed at document_start.
 * Uses localStorage mirror for immediate first-frame paint, then syncs with chrome.storage.local.
 */
(() => {
  const MIRROR_KEY = "cfn_theme_mirror_v1";
  const SETTINGS_KEY = "cfn_settings";
  const VALID_MODES = new Set(["dark", "light", "system"]);
  const VALID_ACCENTS = new Set(["emerald", "teal", "cyan", "amber"]);

  function resolve(mode) {
    if (mode === "system") {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }
    return VALID_MODES.has(mode) ? mode : "dark";
  }

  function isChallengePage() {
    return Boolean(
      document.getElementById("cf-wrapper") ||
        document.getElementById("challenge-form") ||
        document.title === "Just a moment..."
    );
  }

  function applyAttrs({ themeMode = "dark", accentColor = "emerald", globalRedesign = true }) {
    const mode = VALID_MODES.has(themeMode) ? themeMode : "dark";
    const accent = VALID_ACCENTS.has(accentColor) ? accentColor : "emerald";
    const resolved = resolve(mode);
    const root = document.documentElement;
    if (!root) return;
    const redesignActive = globalRedesign && !isChallengePage();
    root.setAttribute("data-cfn-theme-mode", mode);
    root.setAttribute("data-cfn-resolved-theme", resolved);
    root.setAttribute("data-cfn-accent", accent);
    root.setAttribute("data-cfn-redesign", redesignActive ? "true" : "false");
    root.style.colorScheme = resolved;
  }

  function writeMirror(data) {
    try {
      window.localStorage.setItem(MIRROR_KEY, JSON.stringify(data));
    } catch {
      // Ignore restricted storage.
    }
  }

  let current = { themeMode: "dark", accentColor: "emerald", globalRedesign: true };

  // 1. Synchronous read from localStorage mirror before first paint
  try {
    const raw = window.localStorage.getItem(MIRROR_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      current = {
        themeMode: VALID_MODES.has(parsed.themeMode) ? parsed.themeMode : "dark",
        accentColor: VALID_ACCENTS.has(parsed.accentColor) ? parsed.accentColor : "emerald",
        globalRedesign: parsed.globalRedesign !== false,
      };
    }
  } catch {
    // Fallback to dark default.
  }

  applyAttrs(current);

  // Enable CSS transitions only after initial frame renders to prevent flash
  const onDomReady = () => {
    // Do not apply Codeforces site redesign on Cloudflare challenge interstitials
    if (
      document.getElementById("cf-wrapper") ||
      document.getElementById("challenge-form") ||
      document.title === "Just a moment..."
    ) {
      document.documentElement?.setAttribute("data-cfn-redesign", "false");
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement?.setAttribute("data-cfn-ready", "true");
      });
    });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onDomReady, { once: true });
  } else {
    onDomReady();
  }

  // 2. Listen for OS theme changes when in System mode
  if (window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener?.("change", () => {
      if (current.themeMode === "system") {
        applyAttrs(current);
      }
    });
  }

  // 3. Reconcile with authoritative chrome.storage.local
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    chrome.storage.local.get([SETTINGS_KEY]).then((res) => {
      const s = res[SETTINGS_KEY];
      if (!s) return;
      current = {
        themeMode: VALID_MODES.has(s.themeMode) ? s.themeMode : "dark",
        accentColor: VALID_ACCENTS.has(s.accentColor) ? s.accentColor : "emerald",
        globalRedesign: s.enhancements?.globalRedesign !== false,
      };
      applyAttrs(current);
      writeMirror(current);
    }).catch(() => {});

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes[SETTINGS_KEY]) return;
      const next = changes[SETTINGS_KEY].newValue;
      if (!next) return;
      current = {
        themeMode: VALID_MODES.has(next.themeMode) ? next.themeMode : "dark",
        accentColor: VALID_ACCENTS.has(next.accentColor) ? next.accentColor : "emerald",
        globalRedesign: next.enhancements?.globalRedesign !== false,
      };
      applyAttrs(current);
      writeMirror(current);
    });
  }
})();
