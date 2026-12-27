import { SETTINGS_KEY, THEME_MIRROR_KEY, loadSettings, saveSettings } from "./storage.js";

export const THEME_MODES = Object.freeze(["dark", "light", "system"]);

export const ACCENT_PRESETS = Object.freeze({
  emerald: {
    label: "Emerald",
    dark: { primary: "#36D98B", secondary: "#82E6B0" },
    light: { primary: "#138B55", secondary: "#267A50" },
  },
  teal: {
    label: "Teal",
    dark: { primary: "#2DD4BF", secondary: "#5EEAD4" },
    light: { primary: "#0F766E", secondary: "#115E59" },
  },
  cyan: {
    label: "Cyan",
    dark: { primary: "#38BDF8", secondary: "#7DD3FC" },
    light: { primary: "#0369A1", secondary: "#075985" },
  },
  amber: {
    label: "Amber",
    dark: { primary: "#FBBF24", secondary: "#FDE68A" },
    light: { primary: "#B45309", secondary: "#92400E" },
  },
});

export function normalizeThemeMode(mode) {
  return THEME_MODES.includes(mode) ? mode : "dark";
}

export function normalizeAccentColor(accent) {
  return accent in ACCENT_PRESETS ? accent : "emerald";
}

export function resolveTheme(mode, systemPrefersDark = true) {
  const cleanMode = normalizeThemeMode(mode);
  if (cleanMode === "system") {
    return systemPrefersDark ? "dark" : "light";
  }
  return cleanMode;
}

export function getSystemPrefersDark(win = typeof window !== "undefined" ? window : null) {
  if (!win || typeof win.matchMedia !== "function") return true;
  return win.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function readLocalThemeMirror(localStore = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!localStore) return null;
  try {
    const raw = localStore.getItem(THEME_MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      themeMode: normalizeThemeMode(parsed.themeMode),
      accentColor: normalizeAccentColor(parsed.accentColor),
      globalRedesign: parsed.globalRedesign !== false,
    };
  } catch {
    return null;
  }
}

export function writeLocalThemeMirror(
  { themeMode, accentColor, globalRedesign = true },
  localStore = typeof localStorage !== "undefined" ? localStorage : null
) {
  if (!localStore) return;
  try {
    localStore.setItem(
      THEME_MIRROR_KEY,
      JSON.stringify({
        themeMode: normalizeThemeMode(themeMode),
        accentColor: normalizeAccentColor(accentColor),
        globalRedesign: Boolean(globalRedesign),
      })
    );
  } catch {
    // Ignore restricted localStorage contexts.
  }
}

/**
 * Apply theme attributes and color-scheme cleanly to document.documentElement.
 */
export function applyThemeToDocument(
  doc,
  { themeMode = "dark", accentColor = "emerald", globalRedesign = true, systemPrefersDark = true }
) {
  if (!doc || !doc.documentElement) return "dark";
  const root = doc.documentElement;
  const mode = normalizeThemeMode(themeMode);
  const accent = normalizeAccentColor(accentColor);
  const resolved = resolveTheme(mode, systemPrefersDark);

  root.setAttribute("data-cfn-theme-mode", mode);
  root.setAttribute("data-cfn-resolved-theme", resolved);
  root.setAttribute("data-cfn-accent", accent);
  root.setAttribute("data-cfn-redesign", globalRedesign ? "true" : "false");
  root.style.colorScheme = resolved;
  return resolved;
}

/**
 * Initialize reactive theme tracking across initial load, OS theme changes,
 * and chrome.storage.onChanged updates from popup, floating panel, or settings.
 */
export function initThemeController({
  doc = document,
  win = window,
  onThemeApplied = null,
  syncMirror = false,
} = {}) {
  let currentSettings = {
    themeMode: "dark",
    accentColor: "emerald",
    globalRedesign: true,
  };

  function applyCurrent() {
    const resolved = applyThemeToDocument(doc, {
      ...currentSettings,
      systemPrefersDark: getSystemPrefersDark(win),
    });
    if (syncMirror) {
      writeLocalThemeMirror(currentSettings, win.localStorage);
    }
    onThemeApplied?.({ ...currentSettings, resolvedTheme: resolved });
    return resolved;
  }

  // Synchronous mirror pass to eliminate flash on page boot
  if (syncMirror) {
    const mirrored = readLocalThemeMirror(win.localStorage);
    if (mirrored) {
      currentSettings = mirrored;
      applyCurrent();
    }
  }

  // Enable smooth transitions only after first paint
  if (typeof win.requestAnimationFrame === "function") {
    win.requestAnimationFrame(() => {
      win.requestAnimationFrame(() => {
        doc.documentElement?.setAttribute("data-cfn-ready", "true");
      });
    });
  }

  // Watch OS color scheme changes when in System mode
  let mediaQuery = null;
  const onMediaChange = () => {
    if (currentSettings.themeMode === "system") {
      applyCurrent();
    }
  };
  if (typeof win.matchMedia === "function") {
    mediaQuery = win.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener?.("change", onMediaChange);
  }

  // Watch chrome.storage.local updates from any extension surface
  const onStorageChange = (changes, areaName) => {
    if (areaName !== "local" || !changes[SETTINGS_KEY]) return;
    const next = changes[SETTINGS_KEY].newValue;
    if (!next) return;
    currentSettings = {
      themeMode: normalizeThemeMode(next.themeMode),
      accentColor: normalizeAccentColor(next.accentColor),
      globalRedesign: next.enhancements?.globalRedesign !== false,
    };
    applyCurrent();
  };

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener(onStorageChange);
  }

  const readyPromise = loadSettings().then((settings) => {
    currentSettings = {
      themeMode: settings.themeMode,
      accentColor: settings.accentColor,
      globalRedesign: settings.enhancements.globalRedesign,
    };
    return applyCurrent();
  });

  async function setThemeMode(mode) {
    const clean = normalizeThemeMode(mode);
    currentSettings.themeMode = clean;
    applyCurrent();
    await saveSettings({ themeMode: clean });
  }

  async function toggleLightDark() {
    const resolved = resolveTheme(currentSettings.themeMode, getSystemPrefersDark(win));
    const nextMode = resolved === "dark" ? "light" : "dark";
    await setThemeMode(nextMode);
    return nextMode;
  }

  function destroy() {
    mediaQuery?.removeEventListener?.("change", onMediaChange);
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(onStorageChange);
    }
  }

  return {
    readyPromise,
    applyCurrent,
    setThemeMode,
    toggleLightDark,
    getState: () => ({
      ...currentSettings,
      resolvedTheme: resolveTheme(currentSettings.themeMode, getSystemPrefersDark(win)),
    }),
    destroy,
  };
}
