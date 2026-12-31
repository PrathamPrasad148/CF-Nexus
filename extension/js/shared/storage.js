export const SETTINGS_KEY = "cfn_settings";
export const CACHE_PREFIX = "cfn_cache_";
export const NOTES_PREFIX = "cfn_note_";
export const THEME_MIRROR_KEY = "cfn_theme_mirror_v1";
export const NOTIFIED_CONTESTS_KEY = "cfn_notified_contests_v1";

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
  liveContestGuard: true,
});

export const DEFAULT_SETTINGS = Object.freeze({
  handle: "",
  compareHandle: "",
  themeMode: "dark", // "dark" | "light" | "system"
  accentColor: "emerald", // "emerald" | "teal" | "cyan" | "amber"
  dailyGoal: 2,
  heatmapMetric: "unique", // "unique" | "accepted"
  contestRemindersEnabled: true,
  contestReminderMinutes: 30,
  floatingPanelCollapsed: true,
  floatingPanelPosition: { corner: "bottom-right", x: null, y: null },
  problemWidth: "920", // "760" | "920" | "full"
  problemFontSize: "15", // "14" | "15" | "16"
  showProblemTags: true,
  trackedFriends: [],
  bookmarks: {}, // { [problemKey]: { key, contestId, index, name, rating, tags, lists: string[], savedAt } }
  upsolveIgnored: {}, // { [problemKey]: true }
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

function sanitizeBookmarkEntry(rawKey, rawEntry) {
  if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) return null;
  const key = typeof rawEntry.key === "string" && rawEntry.key.trim() ? rawEntry.key.trim() : String(rawKey || "").trim();
  if (!key) return null;

  const contestNum = Number(rawEntry.contestId);
  const contestId = Number.isInteger(contestNum) && contestNum > 0 ? contestNum : null;
  const rawIndex = typeof rawEntry.index === "string" ? rawEntry.index.trim() : "";
  const index = rawIndex && /^[a-zA-Z0-9_-]{1,12}$/.test(rawIndex) ? rawIndex : "";
  if (!contestId || !index) return null;

  const ratingNum = Number(rawEntry.rating);
  const rating = Number.isInteger(ratingNum) && ratingNum > 0 ? ratingNum : null;

  const tags = Array.isArray(rawEntry.tags)
    ? Array.from(new Set(rawEntry.tags.map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean))).slice(0, 20)
    : [];
  const lists = Array.isArray(rawEntry.lists)
    ? Array.from(new Set(rawEntry.lists.map((l) => (typeof l === "string" ? l.trim() : "")).filter(Boolean))).slice(0, 20)
    : [];

  return {
    key: `${contestId}-${index}`,
    contestId,
    index,
    name: typeof rawEntry.name === "string" ? rawEntry.name.trim() || `${contestId}${index}` : `${contestId}${index}`,
    rating,
    tags,
    lists: lists.length > 0 ? lists : ["To Upsolve"],
    savedAt: typeof rawEntry.savedAt === "number" && Number.isFinite(rawEntry.savedAt) ? rawEntry.savedAt : Date.now(),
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

  const HANDLE_SYNTAX_RE = /^[a-zA-Z0-9_.-]{1,30}$/;
  const SAFE_MAP_KEY_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
  const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  const trackedFriends = Array.isArray(src.trackedFriends)
    ? Array.from(
        new Set(
          src.trackedFriends
            .map((h) => (typeof h === "string" ? h.trim() : ""))
            .filter((h) => HANDLE_SYNTAX_RE.test(h))
        )
      ).slice(0, 50)
    : [];

  const bookmarks = {};
  if (src.bookmarks && typeof src.bookmarks === "object" && !Array.isArray(src.bookmarks)) {
    for (const [rawKey, rawEntry] of Object.entries(src.bookmarks)) {
      const cleanEntry = sanitizeBookmarkEntry(rawKey, rawEntry);
      if (cleanEntry && !RESERVED_KEYS.has(cleanEntry.key)) {
        bookmarks[cleanEntry.key] = cleanEntry;
      }
    }
  }
  const upsolveIgnored = {};
  if (src.upsolveIgnored && typeof src.upsolveIgnored === "object" && !Array.isArray(src.upsolveIgnored)) {
    for (const [k, v] of Object.entries(src.upsolveIgnored)) {
      const cleanK = typeof k === "string" ? k.trim() : "";
      if (v && SAFE_MAP_KEY_RE.test(cleanK) && !RESERVED_KEYS.has(cleanK)) {
        upsolveIgnored[cleanK] = true;
        if (Object.keys(upsolveIgnored).length >= 5000) break;
      }
    }
  }
  const problemLists = Array.isArray(src.problemLists) && src.problemLists.length > 0
    ? Array.from(new Set(src.problemLists.map((x) => String(x).trim()).filter(Boolean))).slice(0, 20)
    : [...DEFAULT_SETTINGS.problemLists];

  const reminderMinutesRaw = Number.parseInt(src.contestReminderMinutes, 10);
  const validReminderMinutes = [5, 10, 15, 30, 60, 120].includes(reminderMinutesRaw)
    ? reminderMinutesRaw
    : DEFAULT_SETTINGS.contestReminderMinutes;

  return {
    handle: typeof src.handle === "string" ? src.handle.trim() : "",
    compareHandle: typeof src.compareHandle === "string" ? src.compareHandle.trim() : "",
    themeMode: validTheme,
    accentColor: validAccent,
    dailyGoal: Number.isFinite(goal) && goal >= 1 && goal <= 50 ? goal : DEFAULT_SETTINGS.dailyGoal,
    heatmapMetric: src.heatmapMetric === "accepted" ? "accepted" : "unique",
    contestRemindersEnabled:
      typeof src.contestRemindersEnabled === "boolean"
        ? src.contestRemindersEnabled
        : DEFAULT_SETTINGS.contestRemindersEnabled,
    contestReminderMinutes: validReminderMinutes,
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
    upsolveIgnored,
    problemLists,
    enhancements,
  };
}

export async function loadSettings(storage = getDefaultStorage()) {
  const result = await storage.get([SETTINGS_KEY]);
  return sanitizeSettings(result[SETTINGS_KEY]);
}

let settingsWriteChain = Promise.resolve();

function commitSettingsChange(computeNext, storage = getDefaultStorage()) {
  const run = settingsWriteChain.then(async () => {
    const current = await loadSettings(storage);
    const nextRaw = await computeNext(current);
    const merged = sanitizeSettings(nextRaw);
    await storage.set({ [SETTINGS_KEY]: merged });
    return merged;
  });
  settingsWriteChain = run.catch(() => {});
  return run;
}

export async function updateSettings(updater, storage = getDefaultStorage()) {
  return commitSettingsChange(updater, storage);
}

export async function saveSettings(partial, storage = getDefaultStorage()) {
  return commitSettingsChange(
    (current) => ({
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
    }),
    storage
  );
}

export async function resetSettings(storage = getDefaultStorage()) {
  return commitSettingsChange(() => DEFAULT_SETTINGS, storage);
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

/**
 * Export user settings, bookmarks, lists, upsolve dismissals, and all local problem notes
 * (excluding transient API caches) into a portable JSON backup object.
 */
export async function exportExtensionBackup(storage = getDefaultStorage(), now = new Date()) {
  const all = await storage.get(null);
  const settings = sanitizeSettings(all[SETTINGS_KEY]);
  const notes = {};
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(NOTES_PREFIX) && typeof v === "string" && v.trim()) {
      const problemKey = k.slice(NOTES_PREFIX.length);
      if (problemKey) notes[problemKey] = v;
    }
  }
  return {
    app: "CF-NEXUS",
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    settings,
    notes,
  };
}

export function parseAndValidateBackup(rawInput) {
  let payload = rawInput;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      throw new Error("Invalid JSON backup file.");
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Backup file must contain a JSON object.");
  }
  if (payload.app !== "CF-NEXUS") {
    throw new Error("Invalid backup file: expected a CF-NEXUS backup JSON.");
  }
  if (!payload.settings || typeof payload.settings !== "object" || Array.isArray(payload.settings)) {
    throw new Error("Backup settings field is missing or malformed.");
  }

  const sanitizedPreview = sanitizeSettings(payload.settings);
  const rawNotes =
    payload.notes && typeof payload.notes === "object" && !Array.isArray(payload.notes)
      ? payload.notes
      : {};

  const VALID_NOTE_KEY_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
  const FORBIDDEN_NOTE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  let validNotesCount = 0;
  for (const [k, v] of Object.entries(rawNotes)) {
    const cleanKey = String(k || "").trim();
    if (
      VALID_NOTE_KEY_RE.test(cleanKey) &&
      !FORBIDDEN_NOTE_KEYS.has(cleanKey) &&
      typeof v === "string" &&
      v.trim()
    ) {
      validNotesCount += 1;
    }
  }

  return {
    payload,
    settings: sanitizedPreview,
    rawNotes,
    validNotesCount,
    bookmarksCount: Object.keys(sanitizedPreview.bookmarks || {}).length,
  };
}

/**
 * Import a JSON backup, strictly requiring app === "CF-NEXUS", validating and
 * sanitizing fields, and restoring per-problem notes cleanly while leaving cache keys intact.
 */
export async function importExtensionBackup(
  rawInput,
  storage = getDefaultStorage(),
  { mode = "replace" } = {}
) {
  const validated = parseAndValidateBackup(rawInput);
  const rawSettings = validated.payload.settings;
  const rawNotes = validated.rawNotes;

  const run = settingsWriteChain.then(async () => {
    const all = await storage.get(null);
    const currentSettings = sanitizeSettings(all[SETTINGS_KEY]);

    let nextRawSettings = rawSettings || {};
    if (mode === "merge" && rawSettings) {
      nextRawSettings = {
        ...currentSettings,
        ...rawSettings,
        bookmarks: { ...currentSettings.bookmarks, ...(rawSettings.bookmarks || {}) },
        upsolveIgnored: { ...currentSettings.upsolveIgnored, ...(rawSettings.upsolveIgnored || {}) },
        problemLists: Array.from(new Set([...(currentSettings.problemLists || []), ...(rawSettings.problemLists || [])])),
        enhancements: { ...currentSettings.enhancements, ...(rawSettings.enhancements || {}) },
      };
    }

    const sanitized = sanitizeSettings(nextRawSettings);
    const toSet = { [SETTINGS_KEY]: sanitized };
    let importedNotesCount = 0;

    const validNoteEntries = new Map();
    const VALID_NOTE_KEY_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
    const FORBIDDEN_NOTE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
    for (const [problemKey, text] of Object.entries(rawNotes)) {
      const cleanKey = String(problemKey || "").trim();
      if (
        !VALID_NOTE_KEY_RE.test(cleanKey) ||
        FORBIDDEN_NOTE_KEYS.has(cleanKey) ||
        typeof text !== "string" ||
        !text.trim()
      ) {
        continue;
      }
      const fullKey = `${NOTES_PREFIX}${cleanKey}`;
      validNoteEntries.set(fullKey, text);
      toSet[fullKey] = text;
      importedNotesCount += 1;
    }

    if (mode === "replace") {
      const staleNoteKeys = Object.keys(all).filter(
        (k) => k.startsWith(NOTES_PREFIX) && !validNoteEntries.has(k)
      );
      if (staleNoteKeys.length > 0) {
        await storage.remove(staleNoteKeys);
      }
    }

    await storage.set(toSet);
    return { settings: sanitized, importedNotesCount };
  });

  settingsWriteChain = run.catch(() => {});
  return run;
}

export async function loadNotifiedContests(storage = getDefaultStorage(), nowMs = Date.now()) {
  const res = await storage.get([NOTIFIED_CONTESTS_KEY]);
  const raw = res[NOTIFIED_CONTESTS_KEY];
  if (!raw || typeof raw !== "object") return {};
  const cutoff = nowMs - 14 * 24 * 60 * 60 * 1000;
  const clean = {};
  for (const [id, ts] of Object.entries(raw)) {
    if (typeof ts === "number" && ts >= cutoff) clean[id] = ts;
  }
  return clean;
}

export async function markContestNotified(contestId, storage = getDefaultStorage(), nowMs = Date.now()) {
  const clean = await loadNotifiedContests(storage, nowMs);
  clean[String(contestId)] = nowMs;
  await storage.set({ [NOTIFIED_CONTESTS_KEY]: clean });
  return clean;
}
