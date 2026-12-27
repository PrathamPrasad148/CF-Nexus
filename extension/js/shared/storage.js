export const SETTINGS_KEY = "cfn_settings";
export const CACHE_PREFIX = "cfn_cache_";
export const NOTES_PREFIX = "cfn_note_";
export const THEME_MIRROR_KEY = "cfn_theme_mirror_v1";

export const TTL_USER_INFO_MS = 15 * 60 * 1000;
export const TTL_USER_RATING_MS = 30 * 60 * 1000;
export const TTL_USER_STATUS_MS = 15 * 60 * 1000;
export const TTL_PROBLEMSET_MS = 24 * 60 * 60 * 1000;
export const TTL_CONTEST_LIST_MS = 30 * 60 * 1000;

export const DEFAULT_ENHANCEMENTS = Object.freeze({
  globalRedesign: true,
  floatingPanel: true,
  warroomProfile: true,
  streakProfile: true,
  problemsetEnhancements: true,
  problemPageEnhancements: true,
  contestEnhancements: true,
});

export const DEFAULT_SETTINGS = Object.freeze({
  handle: "",
  compareHandle: "",
  themeMode: "dark", // "dark" | "light" | "system"
  accentColor: "emerald", // "emerald" | "teal" | "cyan" | "amber"
  dailyGoal: 2,
  heatmapMetric: "unique", // "unique" | "accepted"
  floatingPanelCollapsed: true,
  floatingPanelPosition: { corner: "bottom-right", x: null, y: null },
  problemWidth: "920", // "760" | "920" | "full"
  problemFontSize: "15", // "14" | "15" | "16"
  showProblemTags: true,
  trackedFriends: [],
  bookmarks: {}, // { [problemKey]: { key, contestId, index, name, rating, tags, lists: string[], savedAt } }
  problemLists: ["To Upsolve", "Must Revisit"],
  enhancements: DEFAULT_ENHANCEMENTS,
});

export function getDefaultStorage() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    return {
      get: (keys) => chrome.storage.local.get(keys),
      set: (items) => chrome.storage.local.set(items),
      remove: (keys) => chrome.storage.local.remove(keys),
    };
  }
  const memory = new Map();
  return {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(memory.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (memory.has(k)) out[k] = memory.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        memory.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        memory.delete(k);
      }
    },
  };
}

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const goal = Number.parseInt(src.dailyGoal, 10);
  const validTheme = ["dark", "light", "system"].includes(src.themeMode)
    ? src.themeMode
    : DEFAULT_SETTINGS.themeMode;
  const validAccent = ["emerald", "teal", "cyan", "amber"].includes(src.accentColor)
    ? src.accentColor
    : DEFAULT_SETTINGS.accentColor;
  const validWidth = ["760", "920", "full"].includes(String(src.problemWidth))
    ? String(src.problemWidth)
    : DEFAULT_SETTINGS.problemWidth;
  const validFont = ["14", "15", "16"].includes(String(src.problemFontSize))
    ? String(src.problemFontSize)
    : DEFAULT_SETTINGS.problemFontSize;

  const rawPos = src.floatingPanelPosition && typeof src.floatingPanelPosition === "object"
    ? src.floatingPanelPosition
    : {};
  const corner = ["bottom-right", "bottom-left", "top-right", "top-left"].includes(rawPos.corner)
    ? rawPos.corner
    : "bottom-right";

  const enhancements = {
    ...DEFAULT_ENHANCEMENTS,
    ...(src.enhancements && typeof src.enhancements === "object" ? src.enhancements : {}),
  };
  for (const k of Object.keys(DEFAULT_ENHANCEMENTS)) {
    enhancements[k] = Boolean(enhancements[k]);
  }

  const trackedFriends = Array.isArray(src.trackedFriends)
    ? Array.from(
        new Set(
          src.trackedFriends
            .map((h) => (typeof h === "string" ? h.trim() : ""))
            .filter(Boolean)
        )
      ).slice(0, 50)
    : [];

  const bookmarks = src.bookmarks && typeof src.bookmarks === "object" ? { ...src.bookmarks } : {};
  const problemLists = Array.isArray(src.problemLists) && src.problemLists.length > 0
    ? Array.from(new Set(src.problemLists.map((x) => String(x).trim()).filter(Boolean))).slice(0, 20)
    : [...DEFAULT_SETTINGS.problemLists];

  return {
    handle: typeof src.handle === "string" ? src.handle.trim() : "",
    compareHandle: typeof src.compareHandle === "string" ? src.compareHandle.trim() : "",
    themeMode: validTheme,
    accentColor: validAccent,
    dailyGoal: Number.isFinite(goal) && goal >= 1 && goal <= 50 ? goal : DEFAULT_SETTINGS.dailyGoal,
    heatmapMetric: src.heatmapMetric === "accepted" ? "accepted" : "unique",
    floatingPanelCollapsed:
      typeof src.floatingPanelCollapsed === "boolean"
        ? src.floatingPanelCollapsed
        : DEFAULT_SETTINGS.floatingPanelCollapsed,
    floatingPanelPosition: {
      corner,
      x: typeof rawPos.x === "number" && Number.isFinite(rawPos.x) ? rawPos.x : null,
      y: typeof rawPos.y === "number" && Number.isFinite(rawPos.y) ? rawPos.y : null,
    },
    problemWidth: validWidth,
    problemFontSize: validFont,
    showProblemTags:
      typeof src.showProblemTags === "boolean"
        ? src.showProblemTags
        : DEFAULT_SETTINGS.showProblemTags,
    trackedFriends,
    bookmarks,
    problemLists,
    enhancements,
  };
}

export async function loadSettings(storage = getDefaultStorage()) {
  const result = await storage.get([SETTINGS_KEY]);
  return sanitizeSettings(result[SETTINGS_KEY]);
}

let settingsWriteChain = Promise.resolve();

export async function saveSettings(partial, storage = getDefaultStorage()) {
  const run = settingsWriteChain.then(async () => {
    const current = await loadSettings(storage);
    const nextRaw = {
      ...current,
      ...partial,
      enhancements:
        partial && partial.enhancements
          ? { ...current.enhancements, ...partial.enhancements }
          : current.enhancements,
      floatingPanelPosition:
        partial && partial.floatingPanelPosition
          ? { ...current.floatingPanelPosition, ...partial.floatingPanelPosition }
          : current.floatingPanelPosition,
    };
    const merged = sanitizeSettings(nextRaw);
    await storage.set({ [SETTINGS_KEY]: merged });
    return merged;
  });
  settingsWriteChain = run.catch(() => {});
  return run;
}

export async function resetSettings(storage = getDefaultStorage()) {
  const run = settingsWriteChain.then(async () => {
    const fresh = sanitizeSettings(DEFAULT_SETTINGS);
    await storage.set({ [SETTINGS_KEY]: fresh });
    return fresh;
  });
  settingsWriteChain = run.catch(() => {});
  return run;
}

export async function loadProblemNote(problemKey, storage = getDefaultStorage()) {
  if (!problemKey) return "";
  const key = `${NOTES_PREFIX}${problemKey}`;
  const res = await storage.get([key]);
  return typeof res[key] === "string" ? res[key] : "";
}

export async function saveProblemNote(problemKey, text, storage = getDefaultStorage()) {
  if (!problemKey) return;
  const key = `${NOTES_PREFIX}${problemKey}`;
  const val = String(text ?? "");
  if (!val.trim()) {
    await storage.remove([key]);
  } else {
    await storage.set({ [key]: val });
  }
}

export function makeCacheKey(kind, identifier = "") {
  const suffix = identifier ? `_${String(identifier).trim().toLowerCase()}` : "";
  return `${CACHE_PREFIX}${kind}${suffix}`;
}

export function compactSubmission(sub) {
  const problem = sub.problem || {};
  return {
    id: sub.id,
    t: sub.creationTimeSeconds,
    v: sub.verdict || "UNKNOWN",
    l: sub.programmingLanguage || "Unknown",
    p: {
      c: problem.contestId ?? null,
      ps: problem.problemsetName ?? null,
      i: problem.index ?? "",
      n: problem.name ?? "",
      r: problem.rating ?? null,
      tags: Array.isArray(problem.tags) ? problem.tags : [],
    },
  };
}

export function compactProblemset(result) {
  const problems = Array.isArray(result?.problems) ? result.problems : [];
  const stats = Array.isArray(result?.problemStatistics) ? result.problemStatistics : [];

  const solvedMap = new Map();
  for (const st of stats) {
    const key = `${st.contestId ?? st.problemsetName ?? ""}-${st.index ?? ""}`;
    solvedMap.set(key, st.solvedCount ?? 0);
  }

  const compactList = [];
  for (const p of problems) {
    if (!p || !p.index) continue;
    const key = `${p.contestId ?? p.problemsetName ?? ""}-${p.index}`;
    compactList.push({
      c: p.contestId ?? null,
      ps: p.problemsetName ?? null,
      i: p.index,
      n: p.name ?? "",
      r: p.rating ?? null,
      tags: Array.isArray(p.tags) ? p.tags : [],
      s: solvedMap.get(key) ?? 0,
    });
  }
  return compactList;
}

export async function getCachedEntry(key, storage = getDefaultStorage(), now = Date.now()) {
  const result = await storage.get([key]);
  const entry = result[key];
  if (!entry || typeof entry !== "object" || typeof entry.savedAt !== "number") {
    return null;
  }
  const ageMs = Math.max(0, now - entry.savedAt);
  const ttlMs = typeof entry.ttlMs === "number" ? entry.ttlMs : 0;
  return {
    data: entry.data,
    savedAt: entry.savedAt,
    ttlMs,
    ageMs,
    isExpired: ageMs > ttlMs,
  };
}

async function evictOldestCacheEntries(storage, keepKey, fractionToEvict = 0.5) {
  const all = await storage.get(null);
  const entries = [];
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(CACHE_PREFIX) && k !== keepKey) {
      const savedAt = typeof v?.savedAt === "number" ? v.savedAt : 0;
      entries.push({ key: k, savedAt });
    }
  }
  if (entries.length === 0) return 0;
  entries.sort((a, b) => a.savedAt - b.savedAt);
  const removeCount = Math.max(1, Math.ceil(entries.length * fractionToEvict));
  const keysToRemove = entries.slice(0, removeCount).map((e) => e.key);
  await storage.remove(keysToRemove);
  return keysToRemove.length;
}

export async function setCachedEntry(
  key,
  data,
  ttlMs,
  storage = getDefaultStorage(),
  now = Date.now()
) {
  const payload = {
    savedAt: now,
    ttlMs,
    data,
  };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await storage.set({ [key]: payload });
      return payload;
    } catch (err) {
      const evicted = await evictOldestCacheEntries(storage, key, 0.5);
      if (evicted === 0) {
        throw err;
      }
    }
  }
  await storage.set({ [key]: payload });
  return payload;
}

export async function clearAllCache(storage = getDefaultStorage()) {
  const all = await storage.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX));
  if (keys.length > 0) {
    await storage.remove(keys);
  }
  return keys.length;
}

export async function getCacheSummary(storage = getDefaultStorage()) {
  const all = await storage.get(null);
  const cacheItems = Object.entries(all).filter(([k]) => k.startsWith(CACHE_PREFIX));
  let oldestSavedAt = null;
  let newestSavedAt = null;
  let approximateBytes = 0;

  for (const [k, v] of cacheItems) {
    const savedAt = typeof v?.savedAt === "number" ? v.savedAt : null;
    if (savedAt !== null) {
      oldestSavedAt = oldestSavedAt === null ? savedAt : Math.min(oldestSavedAt, savedAt);
      newestSavedAt = newestSavedAt === null ? savedAt : Math.max(newestSavedAt, savedAt);
    }
    try {
      approximateBytes += k.length + JSON.stringify(v).length;
    } catch {
      // Ignore size estimation error.
    }
  }

  return {
    entryCount: cacheItems.length,
    keys: cacheItems.map(([k]) => k),
    oldestSavedAt,
    newestSavedAt,
    approximateBytes,
  };
}
