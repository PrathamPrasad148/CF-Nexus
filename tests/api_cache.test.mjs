import test from "node:test";
import assert from "node:assert/strict";
import { CodeforcesApiError, createCodeforcesClient } from "../extension/js/shared/api.js";
import {
  CACHE_PREFIX,
  NOTES_PREFIX,
  SETTINGS_KEY,
  exportExtensionBackup,
  getCachedEntry,
  importExtensionBackup,
  loadNotifiedContests,
  loadProblemNote,
  loadSettings,
  makeCacheKey,
  markContestNotified,
  sanitizeSettings,
  saveProblemNote,
  saveSettings,
  setCachedEntry,
  updateSettings,
} from "../extension/js/shared/storage.js";

function createMemoryStorage({ maxSetBytes = Infinity } = {}) {
  const map = new Map();
  return {
    map,
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(map.entries());
      }
      const arr = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of arr) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return out;
    },
    async set(items) {
      const candidate = new Map(map);
      for (const [k, v] of Object.entries(items)) {
        candidate.set(k, v);
      }
      const size = JSON.stringify(Object.fromEntries(candidate.entries())).length;
      if (size > maxSetBytes) {
        throw new Error("QUOTA_BYTES quota exceeded");
      }
      for (const [k, v] of Object.entries(items)) {
        map.set(k, v);
      }
    },
    async remove(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) map.delete(k);
    },
  };
}

test("rate limiter enforces spacing and deduplicates concurrent identical requests", async () => {
  let clock = 10000;
  const callTimestamps = [];
  const urls = [];

  const fetchFn = async (url) => {
    urls.push(url);
    callTimestamps.push(clock);
    return {
      status: 200,
      async json() {
        return { status: "OK", result: [{ handle: "tourist", rating: 3800, contribution: 120 }] };
      },
    };
  };

  const client = createCodeforcesClient({
    fetchFn,
    storage: createMemoryStorage(),
    minIntervalMs: 2100,
    nowFn: () => clock,
    sleepFn: async (ms) => {
      clock += ms;
    },
  });

  // Two concurrent identical calls should deduplicate into 1 HTTP request
  const [a, b] = await Promise.all([
    client.requestEndpoint("user.info", { handles: "tourist" }),
    client.requestEndpoint("user.info", { handles: "tourist" }),
  ]);
  assert.equal(urls.length, 1);
  assert.equal(a[0].handle, "tourist");
  assert.equal(b[0].handle, "tourist");

  // Two sequential distinct requests must be spaced >= 2100ms
  await client.requestEndpoint("user.rating", { handle: "tourist" });
  await client.requestEndpoint("user.status", { handle: "tourist", from: 1, count: 10 });
  assert.equal(callTimestamps.length, 3);
  assert.ok(callTimestamps[1] - callTimestamps[0] >= 2100);
  assert.ok(callTimestamps[2] - callTimestamps[1] >= 2100);
});

test("caches responses within TTL, batches getUsersInfo, and supports forceRefresh", async () => {
  let clock = 100000;
  const requestedUrls = [];
  const storage = createMemoryStorage();

  const fetchFn = async (url) => {
    requestedUrls.push(url);
    if (url.includes("user.info")) {
      return {
        status: 200,
        async json() {
          return {
            status: "OK",
            result: [
              { handle: "tourist", rating: 3800, contribution: 100 },
              { handle: "Benq", rating: 3700, contribution: 50 },
            ],
          };
        },
      };
    }
    return {
      status: 200,
      async json() {
        return { status: "OK", result: [] };
      },
    };
  };

  const client = createCodeforcesClient({
    fetchFn,
    storage,
    minIntervalMs: 10,
    nowFn: () => clock,
    sleepFn: async (ms) => {
      clock += ms;
    },
  });

  // First call batches both handles in one HTTP request
  const first = await client.getUsersInfo(["tourist", "Benq"]);
  assert.equal(requestedUrls.length, 1);
  assert.equal(first.fromCache, false);
  assert.equal(first.usersByHandle.tourist.rating, 3800);

  // Second call hits cache with zero HTTP calls
  const second = await client.getUserInfo("TOURIST");
  assert.equal(requestedUrls.length, 1);
  assert.equal(second.fromCache, true);
  assert.equal(second.data.contribution, 100);

  // forceRefresh triggers live call
  const third = await client.getUserInfo("tourist", { forceRefresh: true });
  assert.equal(requestedUrls.length, 2);
  assert.equal(third.fromCache, false);
});

test("classifies HANDLE_NOT_FOUND immediately and retries RATE_LIMITED", async () => {
  let clock = 0;
  let rateAttempts = 0;

  const client = createCodeforcesClient({
    fetchFn: async (url) => {
      if (url.includes("missing_user")) {
        return {
          status: 400,
          async json() {
            return { status: "FAILED", comment: "handles: User with handle missing_user not found" };
          },
        };
      }
      rateAttempts += 1;
      if (rateAttempts === 1) {
        return {
          status: 429,
          async json() {
            return { status: "FAILED", comment: "Call limit exceeded" };
          },
        };
      }
      return {
        status: 200,
        async json() {
          return { status: "OK", result: [] };
        },
      };
    },
    storage: createMemoryStorage(),
    minIntervalMs: 10,
    nowFn: () => clock,
    sleepFn: async (ms) => {
      clock += ms;
    },
  });

  await assert.rejects(
    () => client.getUserInfo("missing_user"),
    (err) => err instanceof CodeforcesApiError && err.code === "HANDLE_NOT_FOUND"
  );

  const ratingRes = await client.getUserRating("tourist");
  assert.equal(rateAttempts, 2);
  assert.deepEqual(ratingRes.data, []);
});

test("fetches and caches contest.list cleanly", async () => {
  let clock = 50000;
  let hits = 0;
  const storage = createMemoryStorage();
  const client = createCodeforcesClient({
    fetchFn: async (url) => {
      hits += 1;
      assert.ok(url.includes("contest.list"));
      return {
        status: 200,
        async json() {
          return {
            status: "OK",
            result: [
              { id: 2050, name: "CF Round 999", type: "CF", phase: "BEFORE", frozen: false, durationSeconds: 7200, startTimeSeconds: 1800000000 },
            ],
          };
        },
      };
    },
    storage,
    minIntervalMs: 10,
    nowFn: () => clock,
    sleepFn: async (ms) => {
      clock += ms;
    },
  });

  const first = await client.getContestList();
  assert.equal(hits, 1);
  assert.equal(first.fromCache, false);
  assert.equal(first.data[0].id, 2050);

  const second = await client.getContestList();
  assert.equal(hits, 1);
  assert.equal(second.fromCache, true);
});

test("evicts oldest cache entries on quota error while preserving settings", async () => {
  const storage = createMemoryStorage({ maxSetBytes: 980 });
  await saveSettings({ handle: "tourist", dailyGoal: 3 }, storage);

  await setCachedEntry(makeCacheKey("user_info", "old1"), { payload: "a".repeat(80) }, 60000, storage, 1000);
  await setCachedEntry(makeCacheKey("user_info", "old2"), { payload: "b".repeat(80) }, 60000, storage, 2000);

  // Inserting a larger entry triggers quota eviction of old1 and succeeds
  await setCachedEntry(makeCacheKey("user_info", "fresh"), { payload: "c".repeat(220) }, 60000, storage, 3000);

  assert.ok(storage.map.has(SETTINGS_KEY), "Settings must never be evicted");
  assert.equal(await getCachedEntry(makeCacheKey("user_info", "old1"), storage, 3000), null);
  const fresh = await getCachedEntry(makeCacheKey("user_info", "fresh"), storage, 3000);
  assert.equal(fresh.data.payload.length, 220);
  assert.ok(Array.from(storage.map.keys()).some((k) => k.startsWith(CACHE_PREFIX)));
});

test("exports and restores backup JSON including notes while preserving cache isolation", async () => {
  const srcStorage = createMemoryStorage();
  await saveSettings(
    {
      handle: "Benq",
      dailyGoal: 4,
      themeMode: "light",
      contestRemindersEnabled: false,
      contestReminderMinutes: 60,
      problemLists: ["To Upsolve", "Graphs Pack"],
      bookmarks: { "1950-A": { key: "1950-A", contestId: 1950, index: "A", name: "Test", lists: ["Graphs Pack"] } },
      upsolveIgnored: { "1950-B": true },
    },
    srcStorage
  );
  await saveProblemNote("1950-A", "Use greedy prefix scan.", srcStorage);
  await setCachedEntry(makeCacheKey("user_info", "benq"), { handle: "Benq" }, 60000, srcStorage, 5000);

  const backup = await exportExtensionBackup(srcStorage, new Date("2026-12-31T00:00:00Z"));
  assert.equal(backup.app, "CF-NEXUS");
  assert.equal(backup.notes["1950-A"], "Use greedy prefix scan.");
  assert.equal(backup.settings.handle, "Benq");
  assert.equal(backup.settings.contestReminderMinutes, 60);

  const destStorage = createMemoryStorage();
  await saveProblemNote("old-999", "Stale note to clear in replace mode", destStorage);
  const imported = await importExtensionBackup(JSON.stringify(backup), destStorage, { mode: "replace" });
  assert.equal(imported.importedNotesCount, 1);

  const restoredSettings = await loadSettings(destStorage);
  assert.equal(restoredSettings.handle, "Benq");
  assert.equal(restoredSettings.themeMode, "light");
  assert.equal(restoredSettings.contestRemindersEnabled, false);
  assert.equal(restoredSettings.upsolveIgnored["1950-B"], true);
  assert.equal(await loadProblemNote("1950-A", destStorage), "Use greedy prefix scan.");
  assert.equal(await loadProblemNote("old-999", destStorage), "");
  assert.equal(destStorage.map.has(NOTES_PREFIX + "old-999"), false);

  await assert.rejects(() => importExtensionBackup("{not valid json", destStorage), /Invalid JSON/);

  // Wrong JSON file (e.g. package.json) must be rejected without wiping existing user data or notes
  await assert.rejects(
    () =>
      importExtensionBackup(
        JSON.stringify({ name: "unrelated-project", version: "1.0.0", scripts: { test: "node" } }),
        destStorage,
        { mode: "replace" }
      ),
    /CF-NEXUS backup/
  );
  assert.equal((await loadSettings(destStorage)).handle, "Benq");
  assert.equal(await loadProblemNote("1950-A", destStorage), "Use greedy prefix scan.");
});

test("sanitizeSettings drops null or malformed XSS bookmark entries cleanly", () => {
  const cleaned = sanitizeSettings({
    bookmarks: {
      nullEntry: null,
      xssContestId: {
        key: "bad-A",
        contestId: '1950"><img src=x onerror=alert(1)>',
        index: "A",
        name: "Evil",
      },
      xssIndex: {
        key: "1950-bad",
        contestId: 1950,
        index: 'A" onclick="alert(1)',
        name: "Evil2",
      },
      validItem: {
        key: "1950-A",
        contestId: 1950,
        index: "A",
        name: "Safe Problem",
        rating: 800,
        tags: ["math"],
        lists: ["To Upsolve"],
      },
    },
  });

  assert.deepEqual(Object.keys(cleaned.bookmarks), ["1950-A"]);
  assert.equal(cleaned.bookmarks["1950-A"].contestId, 1950);
  assert.equal(cleaned.bookmarks["1950-A"].index, "A");
});

test("returns fetched submissions cleanly even when storage quota rejects caching", async () => {
  const tinyQuotaStorage = createMemoryStorage({ maxSetBytes: 80 });
  const client = createCodeforcesClient({
    fetchFn: async () => ({
      status: 200,
      async json() {
        return {
          status: "OK",
          result: [
            {
              id: 777,
              creationTimeSeconds: 1735000000,
              verdict: "OK",
              programmingLanguage: "GNU C++20",
              problem: { contestId: 1950, index: "A", name: "Large Account Prob", rating: 800, tags: ["math"] },
            },
          ],
        };
      },
    }),
    storage: tinyQuotaStorage,
    minIntervalMs: 1,
  });

  const res = await client.getUserStatus("tourist");
  assert.equal(res.fromCache, false);
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].id, 777);
});

test("tracks notified contest IDs and prunes expired notification markers", async () => {
  const storage = createMemoryStorage();
  const nowMs = 1_800_000_000_000;
  await storage.set({ cfn_notified_contests_v1: { "100": nowMs - 20 * 86400_000 } });
  const map = await markContestNotified(2100, storage, nowMs);
  assert.equal(map["100"], undefined);
  assert.equal(map["2100"], nowMs);
  const reloaded = await loadNotifiedContests(storage, nowMs);
  assert.equal(reloaded["2100"], nowMs);
});

test("updateSettings preserves concurrent collection updates across simulated tabs", async () => {
  const storage = createMemoryStorage();
  await saveSettings({ handle: "Benq", problemLists: ["To Upsolve"] }, storage);

  await Promise.all([
    updateSettings(
      (latest) => ({
        ...latest,
        bookmarks: {
          ...latest.bookmarks,
          "1950-A": { key: "1950-A", contestId: 1950, index: "A", name: "First", lists: ["To Upsolve"] },
        },
      }),
      storage
    ),
    updateSettings(
      (latest) => ({
        ...latest,
        bookmarks: {
          ...latest.bookmarks,
          "1950-B": { key: "1950-B", contestId: 1950, index: "B", name: "Second", lists: ["To Upsolve"] },
        },
        trackedFriends: [...(latest.trackedFriends || []), "tourist"],
      }),
      storage
    ),
  ]);

  const finalSettings = await loadSettings(storage);
  assert.deepEqual(Object.keys(finalSettings.bookmarks).sort(), ["1950-A", "1950-B"]);
  assert.deepEqual(finalSettings.trackedFriends, ["tourist"]);
});

test("sanitizeSettings and backup import filter invalid trackedFriends and reserved keys", async () => {
  const cleaned = sanitizeSettings({
    trackedFriends: ["Benq", "bad handle!", "tourist", "<script>alert(1)</script>"],
    upsolveIgnored: { "1950-A": true, "__proto__": true, "bad key with spaces": true },
  });
  assert.deepEqual(cleaned.trackedFriends, ["Benq", "tourist"]);
  assert.deepEqual(Object.keys(cleaned.upsolveIgnored), ["1950-A"]);

  const dest = createMemoryStorage();
  const payload = {
    app: "CF-NEXUS",
    settings: { handle: "Benq" },
    notes: {
      "1950-A": "Valid note",
      "__proto__": "Poison attempt",
      "../escape": "Invalid path key",
    },
  };
  const imported = await importExtensionBackup(JSON.stringify(payload), dest);
  assert.equal(imported.importedNotesCount, 1);
  assert.equal(await loadProblemNote("1950-A", dest), "Valid note");
  assert.equal(await loadProblemNote("../escape", dest), "");
});
