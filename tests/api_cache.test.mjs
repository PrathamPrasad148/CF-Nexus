import test from "node:test";
import assert from "node:assert/strict";
import { CodeforcesApiError, createCodeforcesClient } from "../extension/js/shared/api.js";
import {
  CACHE_PREFIX,
  SETTINGS_KEY,
  getCachedEntry,
  makeCacheKey,
  saveSettings,
  setCachedEntry,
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
