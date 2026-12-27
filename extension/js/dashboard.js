import {
  analyzeProfile,
  compareProfiles,
  getRankTier,
  recommendProblems,
} from "./shared/analytics.js";
import { isValidHandleSyntax } from "./shared/api.js";
import { renderContestCalendar } from "./shared/calendar.js";
import {
  renderActivityHeatmap,
  renderDifficultyChart,
  renderMonthlyActivityChart,
  renderRatingHistoryChart,
} from "./shared/charts.js";
import { loadSettings, resetSettings, saveSettings } from "./shared/storage.js";
import { analyzeStreak } from "./shared/streak.js";
import { ACCENT_PRESETS, initThemeController } from "./shared/theme.js";

const dom = {
  main: document.getElementById("dash-main"),
  status: document.getElementById("dash-status"),
  handleBadge: document.getElementById("dash-handle-badge"),
  refreshBtn: document.getElementById("dash-refresh-btn"),
  tooltip: document.getElementById("dash-tooltip"),
  navBtns: document.querySelectorAll("[data-dash-tab]"),
  themeBtns: document.querySelectorAll("[data-dash-theme]"),
};

let themeController = null;
const state = {
  tab: "warroom",
  settings: null,
  loading: false,
  error: "",
  bundle: null,
  analysis: null,
  streak: null,
  contests: null,
  contestsLoading: false,
  contestsError: "",
  problemset: null,
  recommendations: [],
  compareHandle: "",
  compareLoading: false,
  compareError: "",
  comparison: null,
  cacheSummary: null,
  settingsMessage: "",
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSigned(num) {
  if (typeof num !== "number" || !Number.isFinite(num)) return "—";
  return num > 0 ? `+${num}` : String(num);
}

async function sendBg(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res || !res.ok) throw new Error(res?.error?.message || "Background request failed");
  return res.result;
}

function syncHeaderControls() {
  for (const btn of dom.navBtns) {
    btn.classList.toggle("is-active", btn.dataset.dashTab === state.tab);
  }
  const tState = themeController.getState();
  for (const btn of dom.themeBtns) {
    btn.classList.toggle("is-active", btn.dataset.dashTheme === tState.themeMode);
  }
  if (state.analysis) {
    const p = state.analysis.profile;
    dom.handleBadge.textContent = p.rating !== null ? `${p.handle} · ${p.rating}` : p.handle;
    dom.handleBadge.classList.remove("cfn-hidden");
  } else if (state.settings?.handle) {
    dom.handleBadge.textContent = state.settings.handle;
    dom.handleBadge.classList.remove("cfn-hidden");
  } else {
    dom.handleBadge.classList.add("cfn-hidden");
  }
  dom.refreshBtn.disabled = state.loading || !state.settings?.handle;
}

function renderStatus() {
  if (state.loading) {
    dom.status.className = "cfn-card";
    dom.status.innerHTML = `<div style="display:flex;align-items:center;gap:10px"><span class="cfn-spinner"></span><span>Syncing official Codeforces data for ${escapeHtml(state.settings.handle)}...</span></div>`;
  } else if (state.error) {
    dom.status.className = "cfn-card";
    dom.status.style.borderColor = "var(--cfn-danger)";
    dom.status.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span style="color:var(--cfn-danger)">${escapeHtml(state.error)}</span><button class="cfn-btn cfn-btn-sm" id="dash-retry-btn" type="button">Retry</button></div>`;
    dom.status.querySelector("#dash-retry-btn")?.addEventListener("click", () => loadProfile(true));
  } else {
    dom.status.className = "cfn-hidden";
    dom.status.innerHTML = "";
    dom.status.style.borderColor = "";
  }
}

function renderEmptyHandlePrompt() {
  dom.main.innerHTML = `
    <section class="cfn-card" style="max-width:540px;margin:32px auto">
      <h2 class="cfn-title">Connect Codeforces Handle</h2>
      <p class="cfn-subtitle" style="margin-bottom:14px">Enter your Codeforces handle to unlock Warroom analytics, Streak heatmaps, and Problemset status indicators.</p>
      <form id="dash-onboard-form" class="cfn-toolbar">
        <input class="cfn-input" id="dash-onboard-input" type="text" placeholder="e.g. tourist" style="flex:1" required />
        <button class="cfn-btn cfn-btn-primary" type="submit">Save & Sync</button>
      </form>
    </section>
  `;
  dom.main.querySelector("#dash-onboard-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = dom.main.querySelector("#dash-onboard-input")?.value?.trim();
    if (!isValidHandleSyntax(val)) {
      state.error = "Invalid Codeforces handle syntax.";
      renderStatus();
      return;
    }
    state.error = "";
    state.settings = await saveSettings({ handle: val });
    await loadProfile(false);
  });
}

function renderWarroom() {
  if (!state.analysis) {
    renderEmptyHandlePrompt();
    return;
  }
  const { profile, submissionsSummary, difficultyStats, tagStats, contestSummary } = state.analysis;
  const tier = getRankTier(profile.rating);
  const maxTier = getRankTier(profile.maxRating);

  dom.main.innerHTML = `
    <div class="cfn-kpi-grid">
      <div class="cfn-kpi">
        <div class="cfn-kpi-label">Current Rating</div>
        <div class="cfn-kpi-value" style="color:${tier.color}">${profile.rating ?? "Unrated"}</div>
        <div class="cfn-kpi-sub" style="text-transform:capitalize">${escapeHtml(profile.rank)}</div>
      </div>
      <div class="cfn-kpi">
        <div class="cfn-kpi-label">Max Rating</div>
        <div class="cfn-kpi-value" style="color:${maxTier.color}">${profile.maxRating ?? "—"}</div>
        <div class="cfn-kpi-sub" style="text-transform:capitalize">${escapeHtml(profile.maxRank)}</div>
      </div>
      <div class="cfn-kpi">
        <div class="cfn-kpi-label">Official CF Contribution</div>
        <div class="cfn-kpi-value ${profile.contribution >= 0 ? "cfn-pos" : "cfn-neg"}">${formatSigned(profile.contribution)}</div>
        <div class="cfn-kpi-sub">Profile score · separate from heatmap</div>
      </div>
      <div class="cfn-kpi">
        <div class="cfn-kpi-label">Unique Accepted</div>
        <div class="cfn-kpi-value">${submissionsSummary.uniqueSolvedCount.toLocaleString()}</div>
        <div class="cfn-kpi-sub">From ${submissionsSummary.acceptedSubmissions.toLocaleString()} OK submissions</div>
      </div>
      <div class="cfn-kpi">
        <div class="cfn-kpi-label">Contests & Pass %</div>
        <div class="cfn-kpi-value">${contestSummary.contestsCount} <span style="font-size:13px;color:var(--cfn-text-muted)">(${submissionsSummary.acceptanceRate.toFixed(1)}%)</span></div>
        <div class="cfn-kpi-sub">${contestSummary.bestRank ? `Best rank #${contestSummary.bestRank}` : "No rated contests"}</div>
      </div>
    </div>

    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">Contest Rating History</h2>
          <p class="cfn-subtitle">Official progression across ${contestSummary.contestsCount} contests</p>
        </div>
        <a class="cfn-btn cfn-btn-sm" href="https://codeforces.com/profile/${encodeURIComponent(profile.handle)}" target="_blank" rel="noopener noreferrer">View Profile on Codeforces ↗</a>
      </div>
      <div id="dash-rating-chart"></div>
    </div>

    <div class="cfn-grid-2">
      <div class="cfn-card" style="margin:0">
        <div class="cfn-card-header">
          <div>
            <h2 class="cfn-title">Solved by Difficulty</h2>
            <p class="cfn-subtitle">Avg: ${difficultyStats.averageSolvedRating ?? "—"} · Max: ${difficultyStats.highestSolvedRating ?? "—"}</p>
          </div>
        </div>
        <div id="dash-diff-chart"></div>
      </div>

      <div class="cfn-card" style="margin:0">
        <div class="cfn-card-header">
          <div>
            <h2 class="cfn-title">Strongest & Weakest Tags</h2>
            <p class="cfn-subtitle">Top categories vs friction areas</p>
          </div>
        </div>
        <div class="cfn-grid-2">
          <div>
            <div class="cfn-kpi-label" style="color:var(--cfn-accent);margin-bottom:6px">Strongest</div>
            ${tagStats.strongestTags.slice(0, 5).map((t) => `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px"><span>${escapeHtml(t.tag)}</span><strong class="cfn-mono">${t.uniqueSolved}</strong></div>`).join("") || "—"}
          </div>
          <div>
            <div class="cfn-kpi-label" style="color:var(--cfn-warn);margin-bottom:6px">Weakest</div>
            ${tagStats.weakestTags.slice(0, 5).map((t) => `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px"><span>${escapeHtml(t.tag)}</span><strong class="cfn-mono">${t.uniqueSolved}</strong></div>`).join("") || "—"}
          </div>
        </div>
      </div>
    </div>

    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">Weak-Tag Recommendations</h2>
          <p class="cfn-subtitle">Unsolved problems targeting weak tags in your rating band</p>
        </div>
      </div>
      ${
        state.recommendations.length > 0
          ? `<table class="cfn-table">
              <thead><tr><th>Problem</th><th>Rating</th><th>Weak Tags</th><th>Status</th></tr></thead>
              <tbody>
                ${state.recommendations
                  .slice(0, 10)
                  .map(
                    (p) => `<tr>
                      <td><a href="${p.url}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${p.contestId}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                      <td class="cfn-mono">${p.rating ?? "—"}</td>
                      <td>${p.matchedWeakTags.map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ")}</td>
                      <td>${p.previouslyAttempted ? `<span class="cfn-pill cfn-pill-tried">Attempted</span>` : `<span class="cfn-pill cfn-pill-ok">Recommended</span>`}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
          : `<div class="cfn-empty">Loading recommendations...</div>`
      }
    </div>
  `;

  renderRatingHistoryChart(dom.main.querySelector("#dash-rating-chart"), contestSummary.history, {
    primaryLabel: profile.handle,
    tooltipEl: dom.tooltip,
    idPrefix: "dash",
  });
  renderDifficultyChart(dom.main.querySelector("#dash-diff-chart"), difficultyStats.buckets, {
    primaryLabel: profile.handle,
    tooltipEl: dom.tooltip,
  });
}

function renderCompare() {
  if (!state.analysis) {
    renderEmptyHandlePrompt();
    return;
  }

  let bodyHtml = `<div class="cfn-empty">Enter another Codeforces handle above to compare profiles side-by-side.</div>`;
  if (state.compareLoading) {
    bodyHtml = `<div class="cfn-card"><span class="cfn-spinner"></span> Comparing profiles...</div>`;
  } else if (state.compareError) {
    bodyHtml = `<div class="cfn-card" style="color:var(--cfn-danger)">${escapeHtml(state.compareError)}</div>`;
  } else if (state.comparison) {
    const { primary: p, secondary: s } = state.comparison;
    const rows = [
      ["Current Rating", p.rating ?? "Unrated", s.rating ?? "Unrated"],
      ["Max Rating", p.maxRating ?? "—", s.maxRating ?? "—"],
      ["Official CF Contribution", formatSigned(p.contribution), formatSigned(s.contribution)],
      ["Unique Solved", p.uniqueSolved, s.uniqueSolved],
      ["Accepted Submissions", p.acceptedSubmissions, s.acceptedSubmissions],
      ["Contests", p.contestsCount, s.contestsCount],
      ["Longest Streak", `${p.longestStreak}d`, `${s.longestStreak}d`],
    ];
    bodyHtml = `
      <div class="cfn-card">
        <table class="cfn-table">
          <thead><tr><th>Metric</th><th>${escapeHtml(p.handle)}</th><th>${escapeHtml(s.handle)}</th></tr></thead>
          <tbody>
            ${rows.map(([l, a, b]) => `<tr><td>${escapeHtml(l)}</td><td class="cfn-mono">${escapeHtml(a)}</td><td class="cfn-mono">${escapeHtml(b)}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div class="cfn-card">
        <h2 class="cfn-title" style="margin-bottom:10px">Rating History Overlay</h2>
        <div id="dash-cmp-rating"></div>
      </div>
      <div class="cfn-card">
        <h2 class="cfn-title" style="margin-bottom:10px">Solved by Difficulty Overlay</h2>
        <div id="dash-cmp-diff"></div>
      </div>
    `;
  }

  dom.main.innerHTML = `
    <div class="cfn-card">
      <form id="dash-cmp-form" class="cfn-toolbar">
        <input class="cfn-input" type="text" value="${escapeHtml(state.analysis.profile.handle)}" disabled style="width:170px" />
        <span style="color:var(--cfn-text-muted)">vs</span>
        <input class="cfn-input" id="dash-cmp-input" type="text" placeholder="Opponent handle..." value="${escapeHtml(state.compareHandle)}" style="width:210px" />
        <button class="cfn-btn cfn-btn-primary" type="submit">Compare</button>
      </form>
    </div>
    ${bodyHtml}
  `;

  dom.main.querySelector("#dash-cmp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const opp = dom.main.querySelector("#dash-cmp-input")?.value?.trim();
    if (!opp) return;
    state.compareHandle = opp;
    state.compareLoading = true;
    state.compareError = "";
    renderCompare();
    try {
      const oppBundle = await sendBg("CFN_GET_PROFILE_BUNDLE", { handle: opp });
      const oppAnalysis = analyzeProfile(oppBundle);
      const oppStreak = analyzeStreak(oppBundle.submissions, { dailyGoal: state.settings.dailyGoal });
      state.comparison = compareProfiles(state.analysis, state.streak, oppAnalysis, oppStreak);
      state.settings = await saveSettings({ compareHandle: oppAnalysis.profile.handle });
    } catch (err) {
      state.compareError = err.message;
      state.comparison = null;
    } finally {
      state.compareLoading = false;
      renderCompare();
    }
  });

  if (state.comparison) {
    renderRatingHistoryChart(
      dom.main.querySelector("#dash-cmp-rating"),
      state.comparison.primary.ratingHistory,
      {
        primaryLabel: state.comparison.primary.handle,
        secondaryHistory: state.comparison.secondary.ratingHistory,
        secondaryLabel: state.comparison.secondary.handle,
        tooltipEl: dom.tooltip,
        idPrefix: "dash-cmp",
      }
    );
    renderDifficultyChart(dom.main.querySelector("#dash-cmp-diff"), [], {
      compareBuckets: state.comparison.difficultyComparison,
      primaryLabel: state.comparison.primary.handle,
      secondaryLabel: state.comparison.secondary.handle,
      tooltipEl: dom.tooltip,
    });
  }
}

function renderStreak() {
  if (!state.streak) {
    renderEmptyHandlePrompt();
    return;
  }
  const st = state.streak;
  const metric = state.settings.heatmapMetric === "accepted" ? "accepted" : "unique";

  dom.main.innerHTML = `
    <div class="cfn-kpi-grid">
      <div class="cfn-kpi"><div class="cfn-kpi-label">Current Streak</div><div class="cfn-kpi-value">${st.currentStreak}d</div></div>
      <div class="cfn-kpi"><div class="cfn-kpi-label">Longest Streak</div><div class="cfn-kpi-value">${st.longestStreakAllTime}d</div></div>
      <div class="cfn-kpi"><div class="cfn-kpi-label">Active Days (365d)</div><div class="cfn-kpi-value">${st.totalActiveDays365}</div></div>
      <div class="cfn-kpi"><div class="cfn-kpi-label">Accepted Subs (365d)</div><div class="cfn-kpi-value">${st.last365Days.acceptedSubmissions}</div></div>
      <div class="cfn-kpi"><div class="cfn-kpi-label">Unique Solved</div><div class="cfn-kpi-value">${st.allTimeUniqueSolved}</div></div>
    </div>

    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">365-Day Activity Heatmap</h2>
          <p class="cfn-subtitle">${st.windowStartKey} to ${st.todayKey} · Daily goal: ${st.todayStats.uniqueSolvedCount}/${st.dailyGoal}</p>
        </div>
        <div class="cfn-segmented">
          <button type="button" class="cfn-seg-btn ${metric === "unique" ? "is-active" : ""}" data-dash-hm="unique">Unique / Day</button>
          <button type="button" class="cfn-seg-btn ${metric === "accepted" ? "is-active" : ""}" data-dash-hm="accepted">Accepted / Day</button>
        </div>
      </div>
      <div id="dash-heatmap-mount"></div>
    </div>

    <div class="cfn-card">
      <h2 class="cfn-title" style="margin-bottom:10px">12-Month Breakdown</h2>
      <div id="dash-monthly-chart"></div>
    </div>
  `;

  for (const b of dom.main.querySelectorAll("[data-dash-hm]")) {
    b.addEventListener("click", async () => {
      state.settings = await saveSettings({ heatmapMetric: b.dataset.dashHm });
      renderStreak();
    });
  }

  renderActivityHeatmap(dom.main.querySelector("#dash-heatmap-mount"), st, {
    gridId: "dash-hm-grid",
    metric,
    tooltipEl: dom.tooltip,
  });

  renderMonthlyActivityChart(dom.main.querySelector("#dash-monthly-chart"), st.monthlyBreakdown, {
    tooltipEl: dom.tooltip,
  });
}

async function ensureContestsLoaded() {
  if (state.contests || state.contestsLoading) return;
  state.contestsLoading = true;
  state.contestsError = "";
  if (state.tab === "calendar") renderCalendarTab();
  try {
    const res = await sendBg("CFN_GET_CONTEST_LIST", { gym: false });
    state.contests = res.data || [];
  } catch (err) {
    state.contestsError = err.message || "Failed to load Codeforces contest list.";
  } finally {
    state.contestsLoading = false;
    if (state.tab === "calendar") renderCalendarTab();
  }
}

function renderCalendarTab() {
  if (!state.contests && !state.contestsLoading && !state.contestsError) {
    ensureContestsLoaded();
  }
  if (state.contestsLoading && !state.contests) {
    dom.main.innerHTML = `<div class="cfn-card"><span class="cfn-spinner"></span> Loading Codeforces contest calendar...</div>`;
    return;
  }
  if (state.contestsError && !state.contests) {
    dom.main.innerHTML = `
      <div class="cfn-card" style="border-color:var(--cfn-danger)">
        <div class="cfn-card-header" style="margin-bottom:0">
          <span style="color:var(--cfn-danger)">${escapeHtml(state.contestsError)}</span>
          <button class="cfn-btn cfn-btn-sm" id="dash-cal-retry" type="button">Retry</button>
        </div>
      </div>`;
    dom.main.querySelector("#dash-cal-retry")?.addEventListener("click", () => {
      state.contestsError = "";
      ensureContestsLoaded();
    });
    return;
  }
  dom.main.innerHTML = `
    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">Contest & Problem Activity Calendar</h2>
          <p class="cfn-subtitle">Browse official Codeforces rounds${state.settings?.handle ? ` alongside solved days for ${escapeHtml(state.settings.handle)}` : ""}</p>
        </div>
        <a class="cfn-btn cfn-btn-sm" href="https://codeforces.com/calendar" target="_blank" rel="noopener noreferrer">Open on Codeforces ↗</a>
      </div>
      <div id="dash-calendar-mount"></div>
    </div>
  `;
  renderContestCalendar(dom.main.querySelector("#dash-calendar-mount"), {
    contests: state.contests || [],
    submissions: state.bundle?.submissions || [],
    tooltipEl: dom.tooltip,
  });
}

async function renderSettings() {
  const s = state.settings;
  const cacheSummary = await sendBg("CFN_GET_CACHE_SUMMARY").catch(() => null);
  state.cacheSummary = cacheSummary;
  const approxKb = cacheSummary ? `${(cacheSummary.approximateBytes / 1024).toFixed(1)} KB` : "0 KB";

  const accentChips = Object.entries(ACCENT_PRESETS)
    .map(
      ([id, info]) =>
        `<button type="button" class="cfn-accent-chip ${s.accentColor === id ? "is-active" : ""}" data-set-accent="${id}">
          <span class="cfn-swatch" style="background:${info.dark.primary}"></span>${escapeHtml(info.label)}
        </button>`
    )
    .join("");

  const toggles = [
    ["globalRedesign", "Global Codeforces Redesign (Dark / Light / System)"],
    ["floatingPanel", "Floating NEXUS Control Panel"],
    ["warroomProfile", "WARROOM Profile Intelligence"],
    ["streakProfile", "STREAK 365-Day Contribution Heatmap"],
    ["problemsetEnhancements", "Problemset Filters, Bookmarks & Lists"],
    ["problemPageEnhancements", "Problem Page Typography, Timer & Notes"],
    ["contestEnhancements", "Contest Countdowns & Standings Tracker"],
  ];

  dom.main.innerHTML = `
    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">CF NEXUS Settings</h2>
          <p class="cfn-subtitle">All preferences persist locally via chrome.storage.local and apply immediately across Codeforces tabs.</p>
        </div>
        ${state.settingsMessage ? `<span class="cfn-badge">${escapeHtml(state.settingsMessage)}</span>` : ""}
      </div>

      <form id="dash-settings-form">
        <div class="cfn-form-grid" style="margin-bottom:16px">
          <div class="cfn-field">
            <label class="cfn-label" for="set-handle">Codeforces Handle</label>
            <input class="cfn-input" id="set-handle" type="text" value="${escapeHtml(s.handle)}" placeholder="e.g. tourist" />
            <span class="cfn-help">Used for Warroom, Streak, Problemset indicators & Standings highlighting.</span>
          </div>

          <div class="cfn-field">
            <label class="cfn-label" for="set-friends">Tracked Friends (comma-separated handles)</label>
            <input class="cfn-input" id="set-friends" type="text" value="${escapeHtml((s.trackedFriends || []).join(", "))}" placeholder="e.g. Benq, tourist" />
            <span class="cfn-help">Highlighted in contest standings tables.</span>
          </div>

          <div class="cfn-field">
            <label class="cfn-label">Theme Mode</label>
            <div class="cfn-segmented">
              <button type="button" class="cfn-seg-btn ${s.themeMode === "dark" ? "is-active" : ""}" data-set-theme="dark">Dark Mode</button>
              <button type="button" class="cfn-seg-btn ${s.themeMode === "light" ? "is-active" : ""}" data-set-theme="light">Light Mode</button>
              <button type="button" class="cfn-seg-btn ${s.themeMode === "system" ? "is-active" : ""}" data-set-theme="system">System Theme</button>
            </div>
          </div>

          <div class="cfn-field">
            <label class="cfn-label">Accent Color</label>
            <div class="cfn-accent-row">${accentChips}</div>
          </div>

          <div class="cfn-field">
            <label class="cfn-label" for="set-goal">Daily Unique Problem Goal</label>
            <input class="cfn-input" id="set-goal" type="number" min="1" max="50" value="${s.dailyGoal}" />
          </div>

          <div class="cfn-field">
            <label class="cfn-label" for="set-hm-metric">Heatmap Metric</label>
            <select class="cfn-select" id="set-hm-metric">
              <option value="unique" ${s.heatmapMetric === "unique" ? "selected" : ""}>Unique Problems Solved / Day</option>
              <option value="accepted" ${s.heatmapMetric === "accepted" ? "selected" : ""}>Daily Accepted Submissions</option>
            </select>
          </div>

          <div class="cfn-field">
            <label class="cfn-label" for="set-panel-corner">Floating Panel Corner Position</label>
            <div class="cfn-toolbar">
              <select class="cfn-select" id="set-panel-corner" style="flex:1">
                <option value="bottom-right" ${s.floatingPanelPosition?.corner === "bottom-right" ? "selected" : ""}>Bottom Right</option>
                <option value="bottom-left" ${s.floatingPanelPosition?.corner === "bottom-left" ? "selected" : ""}>Bottom Left</option>
                <option value="top-right" ${s.floatingPanelPosition?.corner === "top-right" ? "selected" : ""}>Top Right</option>
                <option value="top-left" ${s.floatingPanelPosition?.corner === "top-left" ? "selected" : ""}>Top Left</option>
              </select>
              <button class="cfn-btn cfn-btn-sm" id="set-reset-pos" type="button">Reset Drag Position</button>
            </div>
          </div>
        </div>

        <div class="cfn-kpi-label" style="margin-bottom:8px">Enhancement Modules</div>
        <div class="cfn-form-grid" style="margin-bottom:18px">
          ${toggles
            .map(
              ([key, label]) => `
              <label class="cfn-toggle-row" style="cursor:pointer">
                <span>${escapeHtml(label)}</span>
                <input type="checkbox" data-set-enh="${key}" ${s.enhancements[key] ? "checked" : ""} />
              </label>`
            )
            .join("")}
        </div>

        <div class="cfn-card" style="background:var(--cfn-bg-secondary);margin:0 0 16px">
          <div class="cfn-card-header" style="margin-bottom:0">
            <div>
              <div class="cfn-title" style="font-size:13.5px">API Cache Management</div>
              <div class="cfn-subtitle">${cacheSummary ? `${cacheSummary.entryCount} cached entries (${approxKb})` : "Cache stats unavailable"}</div>
            </div>
            <div class="cfn-toolbar">
              <button class="cfn-btn cfn-btn-sm" id="set-refresh-cache" type="button">Refresh Profile Cache</button>
              <button class="cfn-btn cfn-btn-sm" id="set-clear-cache" type="button">Clear Cache</button>
            </div>
          </div>
        </div>

        <div class="cfn-toolbar" style="justify-content:space-between">
          <button class="cfn-btn" id="set-reset-all" type="button" style="color:var(--cfn-danger);border-color:var(--cfn-danger)">Reset All Settings</button>
          <button class="cfn-btn cfn-btn-primary" type="submit">Save Settings</button>
        </div>
      </form>
    </div>
  `;

  for (const btn of dom.main.querySelectorAll("[data-set-theme]")) {
    btn.addEventListener("click", async () => {
      await themeController.setThemeMode(btn.dataset.setTheme);
      state.settings = await loadSettings();
      state.settingsMessage = "Theme updated";
      syncHeaderControls();
      renderSettings();
    });
  }

  for (const chip of dom.main.querySelectorAll("[data-set-accent]")) {
    chip.addEventListener("click", async () => {
      state.settings = await saveSettings({ accentColor: chip.dataset.setAccent });
      state.settingsMessage = "Accent updated";
      syncHeaderControls();
      renderSettings();
    });
  }

  dom.main.querySelector("#set-reset-pos")?.addEventListener("click", async () => {
    const corner = dom.main.querySelector("#set-panel-corner")?.value || "bottom-right";
    state.settings = await saveSettings({
      floatingPanelPosition: { corner, x: null, y: null },
    });
    state.settingsMessage = "Floating panel position reset";
    renderSettings();
  });

  dom.main.querySelector("#set-clear-cache")?.addEventListener("click", async () => {
    await sendBg("CFN_CLEAR_CACHE");
    state.settingsMessage = "Cache cleared";
    renderSettings();
  });

  dom.main.querySelector("#set-refresh-cache")?.addEventListener("click", async () => {
    if (state.settings.handle) {
      await loadProfile(true);
      state.settingsMessage = "Profile cache refreshed";
    }
    renderSettings();
  });

  dom.main.querySelector("#set-reset-all")?.addEventListener("click", async () => {
    state.settings = await resetSettings();
    state.analysis = null;
    state.streak = null;
    state.comparison = null;
    state.settingsMessage = "Settings reset to defaults";
    syncHeaderControls();
    renderSettings();
  });

  dom.main.querySelector("#dash-settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nextHandle = dom.main.querySelector("#set-handle")?.value?.trim() || "";
    if (nextHandle && !isValidHandleSyntax(nextHandle)) {
      state.settingsMessage = "Invalid handle syntax";
      renderSettings();
      return;
    }
    const friendsRaw = dom.main.querySelector("#set-friends")?.value || "";
    const trackedFriends = friendsRaw
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const dailyGoal = Number.parseInt(dom.main.querySelector("#set-goal")?.value || "2", 10);
    const heatmapMetric = dom.main.querySelector("#set-hm-metric")?.value || "unique";
    const corner = dom.main.querySelector("#set-panel-corner")?.value || "bottom-right";

    const enhancements = {};
    for (const cb of dom.main.querySelectorAll("[data-set-enh]")) {
      enhancements[cb.dataset.setEnh] = cb.checked;
    }

    const handleChanged = nextHandle.toLowerCase() !== (state.settings.handle || "").toLowerCase();
    state.settings = await saveSettings({
      handle: nextHandle,
      trackedFriends,
      dailyGoal,
      heatmapMetric,
      floatingPanelPosition: {
        ...state.settings.floatingPanelPosition,
        corner,
      },
      enhancements,
    });
    state.settingsMessage = "Settings saved";
    syncHeaderControls();

    if (handleChanged && nextHandle) {
      await loadProfile(false);
    } else if (state.bundle) {
      state.streak = analyzeStreak(state.bundle.submissions, {
        dailyGoal: state.settings.dailyGoal,
      });
    }
    renderSettings();
  });
}

function renderActiveTab() {
  dom.tooltip.classList.add("cfn-hidden");
  syncHeaderControls();
  renderStatus();
  if (state.tab === "warroom") renderWarroom();
  else if (state.tab === "compare") renderCompare();
  else if (state.tab === "streak") renderStreak();
  else if (state.tab === "calendar") renderCalendarTab();
  else if (state.tab === "settings") renderSettings();
}

async function loadProfile(forceRefresh = false) {
  const handle = state.settings?.handle;
  if (!handle) {
    renderActiveTab();
    return;
  }
  state.loading = true;
  state.error = "";
  renderActiveTab();

  try {
    const bundle = await sendBg("CFN_GET_PROFILE_BUNDLE", { handle, forceRefresh });
    state.bundle = bundle;
    state.analysis = analyzeProfile(bundle);
    state.streak = analyzeStreak(bundle.submissions, { dailyGoal: state.settings.dailyGoal });
    state.loading = false;
    renderActiveTab();

    const ps = await sendBg("CFN_GET_PROBLEMSET", { forceRefresh: false });
    state.problemset = ps.data;
    state.recommendations = recommendProblems({
      problemset: state.problemset,
      analytics: state.analysis,
      limit: 12,
    });
    if (state.tab === "warroom") renderWarroom();
  } catch (err) {
    state.loading = false;
    state.error = err.message || "Failed to load Codeforces profile.";
    renderActiveTab();
  }
}

function parseInitialTabFromHash() {
  const h = window.location.hash.replace(/^#/, "").toLowerCase();
  if (["warroom", "compare", "streak", "calendar", "settings"].includes(h)) return h;
  return "warroom";
}

async function init() {
  themeController = initThemeController({
    onThemeApplied: () => syncHeaderControls(),
  });
  await themeController.readyPromise;
  state.settings = await loadSettings();
  state.compareHandle = state.settings.compareHandle || "";
  state.tab = parseInitialTabFromHash();

  for (const btn of dom.navBtns) {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.dashTab;
      window.location.hash = state.tab;
      state.settingsMessage = "";
      renderActiveTab();
    });
  }

  for (const btn of dom.themeBtns) {
    btn.addEventListener("click", async () => {
      await themeController.setThemeMode(btn.dataset.dashTheme);
      state.settings = await loadSettings();
      renderActiveTab();
    });
  }

  dom.refreshBtn.addEventListener("click", () => loadProfile(true));

  window.addEventListener("hashchange", () => {
    state.tab = parseInitialTabFromHash();
    renderActiveTab();
  });

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes.cfn_settings?.newValue) return;
      const next = changes.cfn_settings.newValue;
      const prevHandle = state.settings?.handle || "";
      state.settings = next;
      syncHeaderControls();
      if (next.handle && next.handle.toLowerCase() !== prevHandle.toLowerCase()) {
        loadProfile(false);
      } else if (state.tab === "settings") {
        renderSettings();
      }
    });
  }

  renderActiveTab();
  if (state.settings.handle) {
    await loadProfile(false);
  }
}

init();
