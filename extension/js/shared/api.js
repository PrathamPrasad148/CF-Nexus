import {
  TTL_CONTEST_LIST_MS,
  TTL_PROBLEMSET_MS,
  TTL_USER_INFO_MS,
  TTL_USER_RATING_MS,
  TTL_USER_STATUS_MS,
  compactProblemset,
  compactSubmission,
  getCachedEntry,
  getDefaultStorage,
  makeCacheKey,
  setCachedEntry,
} from "./storage.js";

export const CODEFORCES_API_BASE = "https://codeforces.com/api";
export const DEFAULT_MIN_INTERVAL_MS = 2100;
const STATUS_PAGE_SIZE = 10000;
const MAX_SUBMISSIONS_CAP = 50000;

export class CodeforcesApiError extends Error {
  constructor(code, message, { comment = "", status = null, cause = null } = {}) {
    super(message);
    this.name = "CodeforcesApiError";
    this.code = code;
    this.comment = comment;
    this.status = status;
    this.cause = cause;
  }
}

export function normalizeHandle(handle) {
  return typeof handle === "string" ? handle.trim() : "";
}

export function isValidHandleSyntax(handle) {
  const clean = normalizeHandle(handle);
  return /^[a-zA-Z0-9_.-]{1,30}$/.test(clean);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Serialized rate limiter ensuring requests start at least minIntervalMs apart.
 */
export function createRateLimiter({
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
  sleepFn = defaultSleep,
  nowFn = () => Date.now(),
} = {}) {
  let queue = Promise.resolve();
  let lastRequestStart = 0;

  return function schedule(task) {
    const run = queue.then(async () => {
      const now = nowFn();
      const elapsed = lastRequestStart === 0 ? minIntervalMs : now - lastRequestStart;
      const waitMs = Math.max(0, minIntervalMs - elapsed);
      if (waitMs > 0) {
        await sleepFn(waitMs);
      }
      lastRequestStart = nowFn();
      return task();
    });
    queue = run.catch(() => {});
    return run;
  };
}

function classifyFailedComment(comment, status) {
  const lower = String(comment || "").toLowerCase();
  if (lower.includes("not found")) {
    return {
      code: "HANDLE_NOT_FOUND",
      message: comment || "Codeforces handle was not found.",
    };
  }
  if (lower.includes("call limit exceeded") || status === 429) {
    return {
      code: "RATE_LIMITED",
      message: "Codeforces API rate limit reached. Retrying shortly.",
    };
  }
  if (lower.includes("temporarily unavailable") || status >= 500) {
    return {
      code: "API_UNAVAILABLE",
      message: "Codeforces API is temporarily unavailable. Please try again shortly.",
    };
  }
  return {
    code: "BAD_RESPONSE",
    message: comment || `Codeforces API rejected the request (HTTP ${status || "error"}).`,
  };
}

export function createCodeforcesClient({
  fetchFn = (...args) => globalThis.fetch(...args),
  storage = getDefaultStorage(),
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
  sleepFn = defaultSleep,
  nowFn = () => Date.now(),
} = {}) {
  const schedule = createRateLimiter({ minIntervalMs, sleepFn, nowFn });
  const inFlight = new Map();

  async function safeSetCachedEntry(key, data, ttlMs, now) {
    try {
      return await setCachedEntry(key, data, ttlMs, storage, now);
    } catch {
      // Never discard already-fetched API data if storage quota rejects caching a large payload.
      return null;
    }
  }

  async function requestEndpoint(endpoint, params = {}) {
    const search = new URLSearchParams();
    const sortedKeys = Object.keys(params).sort();
    for (const k of sortedKeys) {
      if (params[k] !== undefined && params[k] !== null && params[k] !== "") {
        search.set(k, String(params[k]));
      }
    }
    const qs = search.toString();
    const requestKey = `${endpoint}?${qs}`;

    if (inFlight.has(requestKey)) {
      return inFlight.get(requestKey);
    }

    const promise = (async () => {
      const url = `${CODEFORCES_API_BASE}/${endpoint}${qs ? `?${qs}` : ""}`;
      const maxAttempts = 3;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        let response;
        try {
          response = await schedule(() =>
            fetchFn(url, {
              method: "GET",
              headers: { Accept: "application/json" },
            })
          );
        } catch (err) {
          if (attempt < maxAttempts) {
            await sleepFn(1200 * attempt);
            continue;
          }
          throw new CodeforcesApiError(
            "NETWORK_ERROR",
            "Unable to reach Codeforces. Check your internet connection and try again.",
            { cause: err }
          );
        }

        let payload = null;
        try {
          payload = await response.json();
        } catch (err) {
          if (response.status >= 500 || response.status === 429) {
            if (attempt < maxAttempts) {
              await sleepFn(2200 * attempt);
              continue;
            }
            throw new CodeforcesApiError(
              response.status === 429 ? "RATE_LIMITED" : "API_UNAVAILABLE",
              "Codeforces API returned a temporary server error. Please try again shortly.",
              { status: response.status, cause: err }
            );
          }
          throw new CodeforcesApiError(
            "BAD_RESPONSE",
            "Received an unexpected non-JSON response from Codeforces.",
            { status: response.status, cause: err }
          );
        }

        if (payload && payload.status === "OK") {
          return payload.result;
        }

        const comment = payload?.comment || "";
        const classified = classifyFailedComment(comment, response.status);
        const retryable =
          classified.code === "RATE_LIMITED" || classified.code === "API_UNAVAILABLE";

        if (retryable && attempt < maxAttempts) {
          await sleepFn(2500 * attempt);
          continue;
        }

        throw new CodeforcesApiError(classified.code, classified.message, {
          comment,
          status: response.status,
        });
      }

      throw new CodeforcesApiError("API_UNAVAILABLE", "Codeforces request failed after retries.");
    })();

    inFlight.set(requestKey, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(requestKey);
    }
  }

  async function getUsersInfo(handles, { forceRefresh = false } = {}) {
    const cleanList = Array.from(new Set(handles.map(normalizeHandle).filter(Boolean)));
    if (cleanList.length === 0) {
      throw new CodeforcesApiError("INVALID_HANDLE", "Please enter a Codeforces handle.");
    }
    for (const h of cleanList) {
      if (!isValidHandleSyntax(h)) {
        throw new CodeforcesApiError(
          "INVALID_HANDLE",
          `Handle "${h}" contains invalid characters.`
        );
      }
    }

    const usersByHandle = {};
    const toFetch = [];
    let latestSavedAt = null;
    let allCached = true;

    for (const h of cleanList) {
      const lower = h.toLowerCase();
      const cacheKey = makeCacheKey("user_info", lower);
      if (!forceRefresh) {
        const cached = await getCachedEntry(cacheKey, storage, nowFn());
        if (cached && !cached.isExpired && cached.data) {
          usersByHandle[lower] = cached.data;
          latestSavedAt = latestSavedAt ? Math.max(latestSavedAt, cached.savedAt) : cached.savedAt;
          continue;
        }
      }
      allCached = false;
      toFetch.push(h);
    }

    if (toFetch.length > 0) {
      const result = await requestEndpoint("user.info", {
        handles: toFetch.join(";"),
      });
      const now = nowFn();
      const returnedList = Array.isArray(result) ? result : [];
      for (const user of returnedList) {
        if (!user || !user.handle) continue;
        const lower = user.handle.toLowerCase();
        usersByHandle[lower] = user;
        await safeSetCachedEntry(
          makeCacheKey("user_info", lower),
          user,
          TTL_USER_INFO_MS,
          now
        );
      }
      for (const requested of toFetch) {
        if (!usersByHandle[requested.toLowerCase()]) {
          throw new CodeforcesApiError(
            "HANDLE_NOT_FOUND",
            `User with handle "${requested}" not found on Codeforces.`
          );
        }
      }
      latestSavedAt = now;
    }

    return {
      usersByHandle,
      fromCache: allCached,
      savedAt: latestSavedAt ?? nowFn(),
    };
  }

  async function getUserInfo(handle, options = {}) {
    const clean = normalizeHandle(handle);
    const { usersByHandle, fromCache, savedAt } = await getUsersInfo([clean], options);
    return {
      data: usersByHandle[clean.toLowerCase()],
      fromCache,
      savedAt,
    };
  }

  async function getUserRating(handle, { forceRefresh = false } = {}) {
    const clean = normalizeHandle(handle);
    if (!isValidHandleSyntax(clean)) {
      throw new CodeforcesApiError("INVALID_HANDLE", `Invalid handle "${clean}".`);
    }
    const cacheKey = makeCacheKey("user_rating", clean);
    if (!forceRefresh) {
      const cached = await getCachedEntry(cacheKey, storage, nowFn());
      if (cached && !cached.isExpired && Array.isArray(cached.data)) {
        return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
      }
    }

    const result = await requestEndpoint("user.rating", { handle: clean });
    const list = Array.isArray(result) ? result : [];
    const now = nowFn();
    await safeSetCachedEntry(cacheKey, list, TTL_USER_RATING_MS, now);
    return { data: list, fromCache: false, savedAt: now };
  }

  async function getUserStatus(handle, { forceRefresh = false } = {}) {
    const clean = normalizeHandle(handle);
    if (!isValidHandleSyntax(clean)) {
      throw new CodeforcesApiError("INVALID_HANDLE", `Invalid handle "${clean}".`);
    }
    const cacheKey = makeCacheKey("user_status", clean);
    if (!forceRefresh) {
      const cached = await getCachedEntry(cacheKey, storage, nowFn());
      if (cached && !cached.isExpired && Array.isArray(cached.data)) {
        return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
      }
    }

    const allCompact = [];
    let from = 1;
    while (from <= MAX_SUBMISSIONS_CAP) {
      const batch = await requestEndpoint("user.status", {
        handle: clean,
        from,
        count: STATUS_PAGE_SIZE,
      });
      const rows = Array.isArray(batch) ? batch : [];
      for (const sub of rows) {
        allCompact.push(compactSubmission(sub));
      }
      if (rows.length < STATUS_PAGE_SIZE) {
        break;
      }
      from += STATUS_PAGE_SIZE;
    }

    const now = nowFn();
    await safeSetCachedEntry(cacheKey, allCompact, TTL_USER_STATUS_MS, now);
    return { data: allCompact, fromCache: false, savedAt: now };
  }

  async function getProblemset({ forceRefresh = false } = {}) {
    const cacheKey = makeCacheKey("problemset");
    if (!forceRefresh) {
      const cached = await getCachedEntry(cacheKey, storage, nowFn());
      if (cached && !cached.isExpired && Array.isArray(cached.data)) {
        return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
      }
    }

    const result = await requestEndpoint("problemset.problems", {});
    const compact = compactProblemset(result);
    const now = nowFn();
    await safeSetCachedEntry(cacheKey, compact, TTL_PROBLEMSET_MS, now);
    return { data: compact, fromCache: false, savedAt: now };
  }

  async function getContestList({ gym = false, forceRefresh = false } = {}) {
    const cacheKey = makeCacheKey("contest_list", gym ? "gym" : "main");
    if (!forceRefresh) {
      const cached = await getCachedEntry(cacheKey, storage, nowFn());
      if (cached && !cached.isExpired && Array.isArray(cached.data)) {
        return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
      }
    }

    const result = await requestEndpoint("contest.list", { gym });
    const list = Array.isArray(result)
      ? result.map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          phase: c.phase,
          frozen: Boolean(c.frozen),
          durationSeconds: c.durationSeconds ?? 0,
          startTimeSeconds: c.startTimeSeconds ?? null,
          relativeTimeSeconds: c.relativeTimeSeconds ?? null,
        }))
      : [];
    const now = nowFn();
    await safeSetCachedEntry(cacheKey, list, TTL_CONTEST_LIST_MS, now);
    return { data: list, fromCache: false, savedAt: now };
  }

  async function loadProfileBundle(handle, { forceRefresh = false, onProgress } = {}) {
    const clean = normalizeHandle(handle);
    onProgress?.("Checking Codeforces profile...");
    const userInfoRes = await getUserInfo(clean, { forceRefresh });
    const canonicalHandle = userInfoRes.data.handle || clean;

    onProgress?.("Loading contest rating history...");
    const ratingRes = await getUserRating(canonicalHandle, { forceRefresh });

    onProgress?.("Loading submission history...");
    const statusRes = await getUserStatus(canonicalHandle, { forceRefresh });

    return {
      userInfo: userInfoRes.data,
      ratingHistory: ratingRes.data,
      submissions: statusRes.data,
      fromCache: userInfoRes.fromCache && ratingRes.fromCache && statusRes.fromCache,
      savedAt: Math.max(userInfoRes.savedAt, ratingRes.savedAt, statusRes.savedAt),
    };
  }

  return {
    requestEndpoint,
    getUsersInfo,
    getUserInfo,
    getUserRating,
    getUserStatus,
    getProblemset,
    getContestList,
    loadProfileBundle,
  };
}
