import {
  analyzeProfile,
  buildUpsolveQueue,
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
import {
  LADDER_TIERS,
  PRACTICE_TOPICS,
  buildTopicLadder,
  generateMashupSet,
} from "./shared/practice.js";
import {
  exportExtensionBackup,
  importExtensionBackup,
  loadSettings,
  parseAndValidateBackup,
  resetSettings,
  saveSettings,
  updateSettings,
} from "./shared/storage.js";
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
  problemsetLoading: false,
  problemsetError: "",
  recommendations: [],
  recommendationsLoaded: false,
  recommendationsError: "",
  practiceSubTab: "upsolve",
  upsolveFilter: "all",
  upsolveQuery: "",
  upsolveMinRating: "",
  upsolveMaxRating: "",
  ladderTopic: "dp",
  ladderMin: 1200,
  ladderMax: 1600,
  ladderPerStep: 3,
  mashupCount: 4,
  mashupMin: 1200,
  mashupMax: 1800,
  mashupTags: "",
  mashupExcludeSolved: true,
  mashupSeed: 1001,
  mashupResult: null,
  virtualTimerSeconds: 0,
  virtualTimerRunning: false,
  virtualTimerInterval: null,
  compareHandle: "",
  compareLoading: false,
  compareError: "",
  compareReqSeq: 0,
  comparison: null,
  cacheSummary: null,
  settingsMessage: "",
  confirmingReset: false,
  pendingImport: null,
  profileReqSeq: 0,
  activeProfileLoad: null,
  activeProfileHandle: "",
  renderedCalendarSig: "",
};

function invalidateActiveProfile({ clearData = true } = {}) {
  state.profileReqSeq += 1;
  state.compareReqSeq += 1;
  state.activeProfileLoad = null;
  state.activeProfileHandle = "";
  state.loading = false;
  state.compareLoading = false;
  if (clearData) {
    state.bundle = null;
    state.analysis = null;
    state.streak = null;
    state.comparison = null;
    state.recommendations = [];
    state.recommendationsLoaded = false;
    state.recommendationsError = "";
    state.error = "";
    state.compareError = "";
    state.renderedCalendarSig = "";
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeCodeforcesUrl(url) {
  if (typeof url !== "string") return "https://codeforces.com";
  return url.startsWith("https://codeforces.com/") ? url : "https://codeforces.com";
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

function renderProfileFallback(sectionName) {
  if (!state.settings?.handle) {
    renderEmptyHandlePrompt();
    return;
  }
  if (state.loading) {
    dom.main.innerHTML = `<div class="cfn-card"><div style="display:flex;align-items:center;gap:10px"><span class="cfn-spinner"></span><span>Loading ${escapeHtml(sectionName)} for ${escapeHtml(state.settings.handle)}...</span></div></div>`;
    return;
  }
  dom.main.innerHTML = `
    <div class="cfn-card">
      <div class="cfn-card-header" style="margin-bottom:0">
        <div>
          <h2 class="cfn-title">Unable to Load ${escapeHtml(sectionName)}</h2>
          <p class="cfn-subtitle">Saved handle: <strong>${escapeHtml(state.settings.handle)}</strong>. ${escapeHtml(state.error || "Check your connection or retry syncing.")}</p>
        </div>
        <div class="cfn-toolbar">
          <button class="cfn-btn cfn-btn-sm cfn-btn-primary" id="dash-fallback-retry" type="button">Retry</button>
          <button class="cfn-btn cfn-btn-sm" id="dash-fallback-settings" type="button">Settings</button>
        </div>
      </div>
    </div>
  `;
  dom.main.querySelector("#dash-fallback-retry")?.addEventListener("click", () => loadProfile(true));
  dom.main.querySelector("#dash-fallback-settings")?.addEventListener("click", () => {
    state.tab = "settings";
    window.location.hash = "settings";
    renderActiveTab();
  });
}

function renderWarroom() {
  if (state.tab !== "warroom") return;
  if (!state.analysis) {
    renderProfileFallback("Warroom Analytics");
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
          ? `<div class="cfn-table-wrap"><table class="cfn-table">
              <thead><tr><th>Problem</th><th>Rating</th><th>Weak Tags</th><th>Status</th></tr></thead>
              <tbody>
                ${state.recommendations
                  .slice(0, 10)
                  .map(
                    (p) => `<tr>
                      <td><a href="${escapeHtml(safeCodeforcesUrl(p.url))}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${escapeHtml(p.contestId)}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                      <td class="cfn-mono">${escapeHtml(p.rating ?? "—")}</td>
                      <td>${p.matchedWeakTags.map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ")}</td>
                      <td>${p.previouslyAttempted ? `<span class="cfn-pill cfn-pill-tried">Attempted</span>` : `<span class="cfn-pill cfn-pill-ok">Recommended</span>`}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table></div>`
          : state.recommendationsError
          ? `<div class="cfn-empty" style="color:var(--cfn-danger)">${escapeHtml(state.recommendationsError)}</div>`
          : state.recommendationsLoaded
          ? `<div class="cfn-empty">No unsolved weak-tag recommendations matched your current rating band.</div>`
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
  if (state.tab !== "compare") return;
  if (!state.analysis) {
    renderProfileFallback("Profile Comparison");
    return;
  }

  const prevInp = dom.main.querySelector("#dash-cmp-input");
  const hadCmpFocus = prevInp && document.activeElement === prevInp;
  const cmpSelStart = hadCmpFocus ? prevInp.selectionStart : null;
  const cmpSelEnd = hadCmpFocus ? prevInp.selectionEnd : null;
  if (prevInp && !state.compareLoading) {
    state.compareHandle = prevInp.value;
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
        <div class="cfn-table-wrap"><table class="cfn-table">
          <thead><tr><th>Metric</th><th>${escapeHtml(p.handle)}</th><th>${escapeHtml(s.handle)}</th></tr></thead>
          <tbody>
            ${rows.map(([l, a, b]) => `<tr><td>${escapeHtml(l)}</td><td class="cfn-mono">${escapeHtml(a)}</td><td class="cfn-mono">${escapeHtml(b)}</td></tr>`).join("")}
          </tbody>
        </table></div>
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
    if (!isValidHandleSyntax(opp)) {
      state.compareHandle = opp;
      state.compareError = "Invalid Codeforces handle syntax.";
      state.comparison = null;
      renderCompare();
      return;
    }
    const cmpSeq = (state.compareReqSeq += 1);
    state.compareHandle = opp;
    state.compareLoading = true;
    state.compareError = "";
    renderCompare();
    try {
      const oppBundle = await sendBg("CFN_GET_PROFILE_BUNDLE", { handle: opp });
      if (cmpSeq !== state.compareReqSeq) return;
      const oppAnalysis = analyzeProfile(oppBundle);
      const oppStreak = analyzeStreak(oppBundle.submissions, { dailyGoal: state.settings.dailyGoal });
      state.comparison = compareProfiles(state.analysis, state.streak, oppAnalysis, oppStreak);
      state.settings = await saveSettings({ compareHandle: oppAnalysis.profile.handle });
    } catch (err) {
      if (cmpSeq !== state.compareReqSeq) return;
      state.compareError = err.message;
      state.comparison = null;
    } finally {
      if (cmpSeq === state.compareReqSeq) {
        state.compareLoading = false;
        renderCompare();
      }
    }
  });

  if (hadCmpFocus) {
    const restored = dom.main.querySelector("#dash-cmp-input");
    restored?.focus();
    if (cmpSelStart !== null && cmpSelEnd !== null) {
      restored?.setSelectionRange?.(cmpSelStart, cmpSelEnd);
    }
  }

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
  if (state.tab !== "streak") return;
  if (!state.streak) {
    renderProfileFallback("Streak & Contribution Heatmap");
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

async function ensureContestsLoaded({ rerenderOnStart = true } = {}) {
  if (state.contests || state.contestsLoading) return;
  state.contestsLoading = true;
  state.contestsError = "";
  if (rerenderOnStart && state.tab === "calendar") renderCalendarTab();
  try {
    const res = await sendBg("CFN_GET_CONTEST_LIST", { gym: false });
    state.contests = res.data || [];
  } catch (err) {
    state.contestsError = err.message || "Failed to load Codeforces contest list.";
  } finally {
    state.contestsLoading = false;
    if (state.tab === "calendar") {
      renderCalendarTab();
    } else if (state.tab === "practice" && state.practiceSubTab === "upsolve") {
      refreshPracticePreservingFocus();
    }
  }
}

async function ensureProblemsetLoaded({ rerenderOnStart = true } = {}) {
  if (state.problemset || state.problemsetLoading) return;
  state.problemsetLoading = true;
  state.problemsetError = "";
  if (rerenderOnStart && state.tab === "practice") renderPracticeTab();
  try {
    const res = await sendBg("CFN_GET_PROBLEMSET", { forceRefresh: false });
    state.problemset = res.data || [];
  } catch (err) {
    state.problemsetError = err.message || "Failed to load Codeforces problemset.";
  } finally {
    state.problemsetLoading = false;
    if (state.tab === "practice") {
      refreshPracticePreservingFocus();
    }
  }
}

function refreshPracticePreservingFocus() {
  if (state.tab !== "practice") return;
  const active = document.activeElement;
  const activeId =
    active && dom.main.contains(active) && active.id && /^(cfn-up-|cfn-lad-|cfn-mash-)/.test(active.id)
      ? active.id
      : null;
  const selStart = activeId ? active.selectionStart : null;
  const selEnd = activeId ? active.selectionEnd : null;
  renderPracticeTab();
  if (activeId) {
    const nextEl = dom.main.querySelector(`#${activeId}`);
    if (nextEl) {
      nextEl.focus();
      if (typeof selStart === "number" && typeof selEnd === "number") {
        try {
          nextEl.setSelectionRange(selStart, selEnd);
        } catch {
          // Ignore non-text inputs (e.g. type="number").
        }
      }
    }
  }
}

function formatClockSeconds(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

async function toggleBookmarkItem(item, btnEl = null) {
  let isBookmarkedNow = false;
  state.settings = await updateSettings((latest) => {
    const nextBm = { ...(latest.bookmarks || {}) };
    if (nextBm[item.key]) {
      delete nextBm[item.key];
      isBookmarkedNow = false;
    } else {
      const defaultList = latest.problemLists?.[0] || "To Upsolve";
      nextBm[item.key] = {
        key: item.key,
        contestId: item.contestId,
        index: item.index,
        name: item.name,
        rating: item.rating ?? null,
        tags: item.tags || [],
        lists: [defaultList],
        savedAt: Date.now(),
      };
      isBookmarkedNow = true;
    }
    return { ...latest, bookmarks: nextBm };
  });
  if (btnEl && document.body.contains(btnEl)) {
    btnEl.textContent = isBookmarkedNow ? "★" : "☆";
  } else {
    renderPracticeTab();
  }
}

function filterUpsolveContests(queue) {
  const minR = state.upsolveMinRating ? Number.parseInt(state.upsolveMinRating, 10) : null;
  const maxR = state.upsolveMaxRating ? Number.parseInt(state.upsolveMaxRating, 10) : null;
  const qLower = state.upsolveQuery.trim().toLowerCase();

  return queue.contests
    .map((c) => {
      const probs = c.problems.filter((p) => {
        if (state.upsolveFilter !== "all" && p.status !== state.upsolveFilter) return false;
        if (minR !== null && !Number.isNaN(minR) && (typeof p.rating !== "number" || p.rating < minR)) return false;
        if (maxR !== null && !Number.isNaN(maxR) && (typeof p.rating !== "number" || p.rating > maxR)) return false;
        const compactId = `${p.contestId}${p.index}`.toLowerCase();
        if (
          qLower &&
          !p.name.toLowerCase().includes(qLower) &&
          !p.key.toLowerCase().includes(qLower) &&
          !compactId.includes(qLower) &&
          !c.contestName.toLowerCase().includes(qLower)
        ) {
          return false;
        }
        return true;
      });
      return { ...c, problems: probs };
    })
    .filter((c) => c.problems.length > 0);
}

function buildUpsolveResultsHtml(filteredContests, bookmarks) {
  if (filteredContests.length === 0) {
    return `<div class="cfn-empty">No matching upsolve items found. Great job clearing your contests!</div>`;
  }
  return filteredContests
    .slice(0, 15)
    .map(
      (c) => `
      <div class="cfn-card" style="background:var(--cfn-bg-secondary);margin:0 0 12px">
        <div class="cfn-card-header" style="margin-bottom:8px">
          <div>
            <div class="cfn-title" style="font-size:13.5px"><a href="https://codeforces.com/contest/${c.contestId}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.contestName)}</a></div>
            <div class="cfn-subtitle">${c.solvedInRound}/${c.totalInRound} solved · ${c.attemptedFailedCount} attempted failed · ${c.unreachedCount} unreached</div>
          </div>
        </div>
        <div class="cfn-table-wrap"><table class="cfn-table">
          <thead><tr><th>Problem</th><th>Rating</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${c.problems
              .map((p) => {
                const isBm = Boolean(bookmarks?.[p.key]);
                return `<tr>
                  <td><a href="${escapeHtml(safeCodeforcesUrl(p.url))}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${escapeHtml(p.contestId)}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                  <td class="cfn-mono">${escapeHtml(p.rating ?? "—")}</td>
                  <td>${
                    p.status === "attempted_failed"
                      ? `<span class="cfn-pill cfn-pill-tried">${p.wrongAttempts}× ${escapeHtml(p.lastVerdict)}</span>`
                      : `<span class="cfn-pill">Unreached</span>`
                  }</td>
                  <td style="text-align:right;white-space:nowrap">
                    <button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" data-prac-bm="${escapeHtml(p.key)}" title="Bookmark">${isBm ? "★" : "☆"}</button>
                    <button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" data-up-dismiss="${escapeHtml(p.key)}" title="Dismiss from upsolve queue">Dismiss</button>
                  </td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table></div>
      </div>`
    )
    .join("");
}

function renderPracticeTab() {
  if (state.tab !== "practice") return;
  if (!state.problemset && !state.problemsetLoading && !state.problemsetError) {
    ensureProblemsetLoaded({ rerenderOnStart: false });
  }
  if (!state.contests && !state.contestsLoading && !state.contestsError) {
    ensureContestsLoaded({ rerenderOnStart: false });
  }

  const subTabs = [
    ["upsolve", "Upsolve Queue"],
    ["ladders", "Topic Ladders"],
    ["mashup", "Mashup Generator"],
  ];
  const subNavHtml = subTabs
    .map(
      ([id, lbl]) =>
        `<button type="button" class="cfn-seg-btn ${state.practiceSubTab === id ? "is-active" : ""}" data-practice-sub="${id}">${lbl}</button>`
    )
    .join("");

  const practiceItemsByKey = new Map();
  let upsolveQueue = null;
  let bodyHtml = "";

  if (state.practiceSubTab === "upsolve") {
    if (!state.settings?.handle) {
      bodyHtml = `<div class="cfn-empty">Save a Codeforces handle in Settings (or above) to populate your automatic per-contest upsolve queue.</div>`;
    } else if ((state.problemsetLoading && !state.problemset) || (state.loading && !state.bundle)) {
      bodyHtml = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Building per-contest upsolve queue from your submissions...</span></div>`;
    } else if (state.problemsetError && !state.problemset) {
      bodyHtml = `<div class="cfn-empty" style="color:var(--cfn-danger)">${escapeHtml(state.problemsetError)}</div>`;
    } else {
      upsolveQueue = buildUpsolveQueue({
        ratingHistory: state.bundle?.ratingHistory || [],
        submissions: state.bundle?.submissions || [],
        problemset: state.problemset || [],
        contestList: state.contests || [],
        ignoredMap: state.settings.upsolveIgnored || {},
      });
      for (const p of upsolveQueue.items) {
        practiceItemsByKey.set(p.key, p);
      }
      const filteredContests = filterUpsolveContests(upsolveQueue);
      const dismissedCount = Object.keys(state.settings.upsolveIgnored || {}).length;

      bodyHtml = `
        <div class="cfn-kpi-grid">
          <div class="cfn-kpi"><div class="cfn-kpi-label">Upsolve Items</div><div class="cfn-kpi-value">${upsolveQueue.summary.totalItems}</div></div>
          <div class="cfn-kpi"><div class="cfn-kpi-label">Attempted &amp; Failed</div><div class="cfn-kpi-value cfn-neg">${upsolveQueue.summary.attemptedFailedCount}</div></div>
          <div class="cfn-kpi"><div class="cfn-kpi-label">Unreached</div><div class="cfn-kpi-value">${upsolveQueue.summary.unreachedCount}</div></div>
          <div class="cfn-kpi"><div class="cfn-kpi-label">Rounds With Pending</div><div class="cfn-kpi-value">${upsolveQueue.summary.totalContests}</div></div>
        </div>

        <div class="cfn-toolbar" style="margin-bottom:14px">
          <div class="cfn-segmented">
            <button type="button" class="cfn-seg-btn ${state.upsolveFilter === "all" ? "is-active" : ""}" data-up-filter="all">All</button>
            <button type="button" class="cfn-seg-btn ${state.upsolveFilter === "attempted_failed" ? "is-active" : ""}" data-up-filter="attempted_failed">Attempted Failed</button>
            <button type="button" class="cfn-seg-btn ${state.upsolveFilter === "unreached" ? "is-active" : ""}" data-up-filter="unreached">Unreached</button>
          </div>
          <input class="cfn-input" id="cfn-up-search" type="search" placeholder="Search contest or problem..." value="${escapeHtml(state.upsolveQuery)}" style="width:190px" />
          <input class="cfn-input cfn-mono" id="cfn-up-min" type="number" step="100" min="800" max="3500" placeholder="Min rating" value="${escapeHtml(state.upsolveMinRating)}" style="width:115px" />
          <input class="cfn-input cfn-mono" id="cfn-up-max" type="number" step="100" min="800" max="3500" placeholder="Max rating" value="${escapeHtml(state.upsolveMaxRating)}" style="width:115px" />
          ${dismissedCount > 0 ? `<button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-up-restore">Restore Dismissed (${dismissedCount})</button>` : ""}
        </div>

        <div id="cfn-up-results">${buildUpsolveResultsHtml(filteredContests, state.settings.bookmarks)}</div>
      `;
    }
  } else if (state.practiceSubTab === "ladders") {
    if (state.problemsetLoading && !state.problemset) {
      bodyHtml = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading Codeforces problemset for ladders...</span></div>`;
    } else if (state.problemsetError && !state.problemset) {
      bodyHtml = `<div class="cfn-empty" style="color:var(--cfn-danger)">${escapeHtml(state.problemsetError)}</div>`;
    } else {
      const ladder = buildTopicLadder({
        problemset: state.problemset || [],
        analytics: state.analysis,
        topic: state.ladderTopic,
        minRating: state.ladderMin,
        maxRating: state.ladderMax,
        perStep: state.ladderPerStep,
      });
      for (const p of ladder.items) {
        practiceItemsByKey.set(p.key, p);
      }

      const topicOptions = PRACTICE_TOPICS.map(
        (t) => `<option value="${escapeHtml(t.id)}" ${state.ladderTopic === t.id ? "selected" : ""}>${escapeHtml(t.label)}</option>`
      ).join("");
      const tierButtons = LADDER_TIERS.map(
        (tr) =>
          `<button type="button" class="cfn-btn cfn-btn-sm ${state.ladderMin === tr.min && state.ladderMax === tr.max ? "cfn-btn-primary" : ""}" data-lad-tier="${tr.min}-${tr.max}">${escapeHtml(tr.label)}</button>`
      ).join("");

      bodyHtml = `
        <div class="cfn-toolbar" style="margin-bottom:10px">
          <select class="cfn-select" id="cfn-lad-topic">${topicOptions}</select>
          <input class="cfn-input cfn-mono" id="cfn-lad-min" type="number" step="100" min="800" max="3500" value="${state.ladderMin}" style="width:95px" title="Min rating" />
          <span style="color:var(--cfn-text-muted)">to</span>
          <input class="cfn-input cfn-mono" id="cfn-lad-max" type="number" step="100" min="800" max="3500" value="${state.ladderMax}" style="width:95px" title="Max rating" />
          ${tierButtons}
        </div>

        <div class="cfn-card" style="background:var(--cfn-bg-secondary);margin:0 0 12px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <span class="cfn-title" style="font-size:13.5px;text-transform:capitalize">${escapeHtml(ladder.topic)} Ladder (${ladder.minRating}–${ladder.maxRating})</span>
            <span class="cfn-mono" style="font-size:12px;font-weight:700">${ladder.solvedCount} / ${ladder.totalCount} solved (${ladder.progressPct}%)</span>
          </div>
          <div style="height:8px;background:var(--cfn-bg-main);border:1px solid var(--cfn-border);border-radius:999px;overflow:hidden">
            <div style="height:100%;width:${ladder.progressPct}%;background:var(--cfn-accent)"></div>
          </div>
        </div>

        ${
          ladder.items.length > 0
            ? `<div class="cfn-table-wrap"><table class="cfn-table">
                <thead><tr><th>#</th><th>Problem</th><th>Rating</th><th>Solves</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  ${ladder.items
                    .map((p, idx) => {
                      const isBm = Boolean(state.settings.bookmarks?.[p.key]);
                      return `<tr>
                        <td class="cfn-mono">${idx + 1}</td>
                        <td><a href="${escapeHtml(safeCodeforcesUrl(p.url))}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${escapeHtml(p.contestId)}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                        <td class="cfn-mono">${escapeHtml(p.rating)}</td>
                        <td class="cfn-mono">${p.solvedCount.toLocaleString()}</td>
                        <td>${
                          p.status === "solved"
                            ? `<span class="cfn-pill cfn-pill-ok">Solved</span>`
                            : p.status === "attempted"
                            ? `<span class="cfn-pill cfn-pill-tried">Attempted</span>`
                            : `<span class="cfn-pill">Next</span>`
                        }</td>
                        <td><button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" data-prac-bm="${escapeHtml(p.key)}">${isBm ? "★" : "☆"}</button></td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table></div>`
            : `<div class="cfn-empty">No matching problems found for this topic and rating band.</div>`
        }
      `;
    }
  } else {
    // Mashup / Virtual Contest Generator
    if (state.problemsetLoading && !state.problemset) {
      bodyHtml = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading Codeforces problemset for mashup generation...</span></div>`;
    } else if (state.problemsetError && !state.problemset) {
      bodyHtml = `<div class="cfn-empty" style="color:var(--cfn-danger)">${escapeHtml(state.problemsetError)}</div>`;
    } else {
      if (!state.mashupResult && state.problemset) {
        state.mashupResult = generateMashupSet({
          problemset: state.problemset,
          analytics: state.analysis,
          count: state.mashupCount,
          minRating: state.mashupMin,
          maxRating: state.mashupMax,
          tags: state.mashupTags.split(",").map((t) => t.trim()).filter(Boolean),
          excludeSolved: state.mashupExcludeSolved,
          seed: state.mashupSeed,
        });
      }
      const res = state.mashupResult || { items: [] };
      for (const p of res.items || []) {
        practiceItemsByKey.set(p.key, p);
      }
      bodyHtml = `
        <form id="cfn-mashup-form" class="cfn-toolbar" style="margin-bottom:12px">
          <label class="cfn-help">Count:
            <input class="cfn-input cfn-mono" id="cfn-mash-count" type="number" min="1" max="10" value="${state.mashupCount}" style="width:65px" />
          </label>
          <label class="cfn-help">Min:
            <input class="cfn-input cfn-mono" id="cfn-mash-min" type="number" step="100" min="800" max="3500" value="${state.mashupMin}" style="width:88px" />
          </label>
          <label class="cfn-help">Max:
            <input class="cfn-input cfn-mono" id="cfn-mash-max" type="number" step="100" min="800" max="3500" value="${state.mashupMax}" style="width:88px" />
          </label>
          <input class="cfn-input" id="cfn-mash-tags" type="text" placeholder="Optional tags (e.g. dp, greedy)" value="${escapeHtml(state.mashupTags)}" style="width:205px" />
          <label class="cfn-help" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">
            <input type="checkbox" id="cfn-mash-excl" ${state.mashupExcludeSolved ? "checked" : ""} /> Exclude solved
          </label>
          <button class="cfn-btn cfn-btn-primary cfn-btn-sm" type="submit">Generate Mashup</button>
          <div class="cfn-toolbar" style="margin-left:auto">
            <span class="cfn-pill cfn-mono" id="cfn-vtimer-readout">${formatClockSeconds(state.virtualTimerSeconds)}</span>
            <button type="button" class="cfn-btn cfn-btn-sm" id="cfn-vtimer-toggle">${state.virtualTimerRunning ? "Pause" : "Start Timer"}</button>
            <button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-vtimer-reset">Reset</button>
          </div>
        </form>

        ${
          res.items.length > 0
            ? `<div class="cfn-table-wrap"><table class="cfn-table">
                <thead><tr><th>Slot</th><th>Problem</th><th>Rating</th><th>Tags</th><th></th></tr></thead>
                <tbody>
                  ${res.items
                    .map((p) => {
                      const isBm = Boolean(state.settings.bookmarks?.[p.key]);
                      return `<tr>
                        <td class="cfn-mono" style="font-weight:700">${escapeHtml(p.slotLabel)}</td>
                        <td><a href="${escapeHtml(safeCodeforcesUrl(p.url))}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${escapeHtml(p.contestId)}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                        <td class="cfn-mono">${escapeHtml(p.rating)}</td>
                        <td>${p.tags.slice(0, 3).map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ")}</td>
                        <td><button type="button" class="cfn-btn cfn-btn-sm cfn-btn-ghost" data-prac-bm="${escapeHtml(p.key)}">${isBm ? "★" : "☆"}</button></td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table></div>`
            : `<div class="cfn-empty">No unsolved problems matched those mashup filters. Try widening the rating band or clearing tags.</div>`
        }
      `;
    }
  }

  dom.main.innerHTML = `
    <div class="cfn-card">
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">Practice &amp; Post-Contest Upsolve</h2>
          <p class="cfn-subtitle">Clear missed round problems, climb topic ladders, or spin up a custom virtual mashup</p>
        </div>
        <div class="cfn-segmented">${subNavHtml}</div>
      </div>
      ${bodyHtml}
    </div>
  `;

  if (state.problemset) {
    for (const raw of state.problemset) {
      const c = raw.c ?? raw.contestId ?? null;
      const idx = raw.i ?? raw.index ?? "";
      const n = raw.n ?? raw.name ?? "";
      const r = raw.r ?? raw.rating ?? null;
      const tags = raw.tags || [];
      const key = `${c}-${idx}`;
      if (c !== null && idx && !practiceItemsByKey.has(key)) {
        practiceItemsByKey.set(key, { key, contestId: c, index: idx, name: n, rating: r, tags });
      }
    }
  }

  function bindPracticeRowActions(scope) {
    for (const dis of scope.querySelectorAll("[data-up-dismiss]")) {
      dis.addEventListener("click", async () => {
        const k = dis.dataset.upDismiss;
        state.settings = await updateSettings((latest) => ({
          ...latest,
          upsolveIgnored: { ...(latest.upsolveIgnored || {}), [k]: true },
        }));
        renderPracticeTab();
      });
    }
    for (const bmBtn of scope.querySelectorAll("[data-prac-bm]")) {
      bmBtn.addEventListener("click", () => {
        const item = practiceItemsByKey.get(bmBtn.dataset.pracBm);
        if (item) toggleBookmarkItem(item, bmBtn);
      });
    }
  }

  function refreshUpsolveResults() {
    const mount = dom.main.querySelector("#cfn-up-results");
    if (!mount || !upsolveQueue) return;
    mount.innerHTML = buildUpsolveResultsHtml(filterUpsolveContests(upsolveQueue), state.settings.bookmarks);
    bindPracticeRowActions(mount);
  }

  for (const btn of dom.main.querySelectorAll("[data-practice-sub]")) {
    btn.addEventListener("click", () => {
      state.practiceSubTab = btn.dataset.practiceSub;
      renderPracticeTab();
    });
  }

  for (const btn of dom.main.querySelectorAll("[data-up-filter]")) {
    btn.addEventListener("click", () => {
      state.upsolveFilter = btn.dataset.upFilter;
      for (const b of dom.main.querySelectorAll("[data-up-filter]")) {
        b.classList.toggle("is-active", b.dataset.upFilter === state.upsolveFilter);
      }
      refreshUpsolveResults();
    });
  }

  dom.main.querySelector("#cfn-up-search")?.addEventListener("input", (e) => {
    state.upsolveQuery = e.target.value;
    refreshUpsolveResults();
  });
  dom.main.querySelector("#cfn-up-min")?.addEventListener("input", (e) => {
    state.upsolveMinRating = e.target.value;
    refreshUpsolveResults();
  });
  dom.main.querySelector("#cfn-up-max")?.addEventListener("input", (e) => {
    state.upsolveMaxRating = e.target.value;
    refreshUpsolveResults();
  });
  dom.main.querySelector("#cfn-up-restore")?.addEventListener("click", async () => {
    state.settings = await saveSettings({ upsolveIgnored: {} });
    renderPracticeTab();
  });

  bindPracticeRowActions(dom.main);

  dom.main.querySelector("#cfn-lad-topic")?.addEventListener("change", (e) => {
    state.ladderTopic = e.target.value;
    renderPracticeTab();
  });
  dom.main.querySelector("#cfn-lad-min")?.addEventListener("change", (e) => {
    state.ladderMin = Number.parseInt(e.target.value || "1200", 10);
    if (state.ladderMax < state.ladderMin) state.ladderMax = state.ladderMin;
    renderPracticeTab();
  });
  dom.main.querySelector("#cfn-lad-max")?.addEventListener("change", (e) => {
    state.ladderMax = Math.max(state.ladderMin, Number.parseInt(e.target.value || "1600", 10));
    renderPracticeTab();
  });
  for (const tBtn of dom.main.querySelectorAll("[data-lad-tier]")) {
    tBtn.addEventListener("click", () => {
      const [lo, hi] = tBtn.dataset.ladTier.split("-").map((x) => Number.parseInt(x, 10));
      state.ladderMin = lo;
      state.ladderMax = hi;
      renderPracticeTab();
    });
  }

  dom.main.querySelector("#cfn-mash-count")?.addEventListener("input", (e) => {
    const val = Number.parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) state.mashupCount = val;
  });
  dom.main.querySelector("#cfn-mash-min")?.addEventListener("input", (e) => {
    const val = Number.parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) state.mashupMin = val;
  });
  dom.main.querySelector("#cfn-mash-max")?.addEventListener("input", (e) => {
    const val = Number.parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) state.mashupMax = val;
  });
  dom.main.querySelector("#cfn-mash-tags")?.addEventListener("input", (e) => {
    state.mashupTags = e.target.value;
  });
  dom.main.querySelector("#cfn-mash-excl")?.addEventListener("change", (e) => {
    state.mashupExcludeSolved = Boolean(e.target.checked);
  });

  dom.main.querySelector("#cfn-mashup-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    state.mashupCount = Number.parseInt(dom.main.querySelector("#cfn-mash-count")?.value || "4", 10);
    state.mashupMin = Number.parseInt(dom.main.querySelector("#cfn-mash-min")?.value || "1200", 10);
    state.mashupMax = Number.parseInt(dom.main.querySelector("#cfn-mash-max")?.value || "1800", 10);
    state.mashupTags = dom.main.querySelector("#cfn-mash-tags")?.value || "";
    state.mashupExcludeSolved = Boolean(dom.main.querySelector("#cfn-mash-excl")?.checked);
    state.mashupSeed = (state.mashupSeed + 7919) >>> 0;
    state.mashupResult = generateMashupSet({
      problemset: state.problemset || [],
      analytics: state.analysis,
      count: state.mashupCount,
      minRating: state.mashupMin,
      maxRating: state.mashupMax,
      tags: state.mashupTags.split(",").map((t) => t.trim()).filter(Boolean),
      excludeSolved: state.mashupExcludeSolved,
      seed: state.mashupSeed,
    });
    renderPracticeTab();
  });

  dom.main.querySelector("#cfn-vtimer-toggle")?.addEventListener("click", () => {
    if (state.virtualTimerRunning) {
      clearInterval(state.virtualTimerInterval);
      state.virtualTimerInterval = null;
      state.virtualTimerRunning = false;
    } else {
      state.virtualTimerRunning = true;
      state.virtualTimerInterval = setInterval(() => {
        state.virtualTimerSeconds += 1;
        const readout = dom.main.querySelector("#cfn-vtimer-readout");
        if (readout) readout.textContent = formatClockSeconds(state.virtualTimerSeconds);
      }, 1000);
    }
    renderPracticeTab();
  });

  dom.main.querySelector("#cfn-vtimer-reset")?.addEventListener("click", () => {
    clearInterval(state.virtualTimerInterval);
    state.virtualTimerInterval = null;
    state.virtualTimerRunning = false;
    state.virtualTimerSeconds = 0;
    renderPracticeTab();
  });
}

function renderCalendarTab() {
  if (state.tab !== "calendar") return;
  if (!state.contests && !state.contestsLoading && !state.contestsError) {
    ensureContestsLoaded({ rerenderOnStart: false });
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
  const calSig = `${state.settings?.handle || ""}:${state.bundle?.submissions?.length || 0}:${state.contests?.length || 0}`;
  if (state.renderedCalendarSig === calSig && dom.main.querySelector("#dash-calendar-mount .cfn-cal")) {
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
  state.renderedCalendarSig = calSig;
}

function formatCacheSummaryText(cacheSummary) {
  if (!cacheSummary) return "Checking cache stats...";
  const approxKb = `${(cacheSummary.approximateBytes / 1024).toFixed(1)} KB`;
  return `${cacheSummary.entryCount} cached entries (${approxKb})`;
}

function renderSettings() {
  if (state.tab !== "settings") return;
  const s = state.settings;
  if (!s) return;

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
    ["liveContestGuard", "Live-Contest Rule Guard (hide tags & recs during active rounds)"],
  ];

  const reminderMinuteOpts = [15, 30, 60, 120]
    .map(
      (m) =>
        `<option value="${m}" ${s.contestReminderMinutes === m ? "selected" : ""}>${m} minutes before start</option>`
    )
    .join("");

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

          <div class="cfn-field">
            <label class="cfn-label" for="set-reminder-mins">Contest Reminders</label>
            <div class="cfn-toolbar">
              <label class="cfn-help" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">
                <input type="checkbox" id="set-reminder-enabled" ${s.contestRemindersEnabled ? "checked" : ""} /> Notify before rounds
              </label>
              <select class="cfn-select" id="set-reminder-mins" style="flex:1">${reminderMinuteOpts}</select>
              <button class="cfn-btn cfn-btn-sm" id="set-test-reminder" type="button">Test Alert</button>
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

        <div class="cfn-card" style="background:var(--cfn-bg-secondary);margin:0 0 14px">
          <div class="cfn-card-header" style="margin-bottom:${state.pendingImport ? "10px" : "0"}">
            <div>
              <div class="cfn-title" style="font-size:13.5px">Backup &amp; Restore</div>
              <div class="cfn-subtitle">Export or restore settings, bookmarks, personal lists &amp; all saved problem notes as JSON</div>
            </div>
            <div class="cfn-toolbar">
              <button class="cfn-btn cfn-btn-sm" id="set-export-backup" type="button">Export Backup (.json)</button>
              <button class="cfn-btn cfn-btn-sm" id="set-import-btn" type="button">Restore Backup</button>
              <input type="file" id="set-import-file" accept=".json,application/json" class="cfn-hidden" />
            </div>
          </div>
          ${
            state.pendingImport
              ? `<div id="set-import-confirm-box" style="padding:10px 12px;border:1px solid var(--cfn-accent);border-radius:8px;background:var(--cfn-bg-main);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
                  <span style="font-size:12px">Replace current settings, bookmarks &amp; notes with <strong>${escapeHtml(state.pendingImport.fileName)}</strong> (${escapeHtml(state.pendingImport.summary)})?</span>
                  <div class="cfn-toolbar">
                    <button class="cfn-btn cfn-btn-sm cfn-btn-primary" id="set-confirm-import" type="button">Confirm Replace</button>
                    <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="set-cancel-import" type="button">Cancel</button>
                  </div>
                </div>`
              : ""
          }
        </div>

        <div class="cfn-card" style="background:var(--cfn-bg-secondary);margin:0 0 16px">
          <div class="cfn-card-header" style="margin-bottom:0">
            <div>
              <div class="cfn-title" style="font-size:13.5px">API Cache Management</div>
              <div class="cfn-subtitle" id="set-cache-summary">${escapeHtml(formatCacheSummaryText(state.cacheSummary))}</div>
            </div>
            <div class="cfn-toolbar">
              <button class="cfn-btn cfn-btn-sm" id="set-refresh-cache" type="button">Refresh Profile Cache</button>
              <button class="cfn-btn cfn-btn-sm" id="set-clear-cache" type="button">Clear Cache</button>
            </div>
          </div>
        </div>

        <div class="cfn-toolbar" style="justify-content:space-between">
          ${
            state.confirmingReset
              ? `<div id="set-reset-confirm-box" class="cfn-toolbar" style="padding:8px 10px;border:1px solid var(--cfn-danger);border-radius:8px;background:var(--cfn-danger-soft)">
                  <span style="font-size:12px;color:var(--cfn-danger);font-weight:600">Reset all settings, bookmarks &amp; handle?</span>
                  <button class="cfn-btn cfn-btn-sm" id="set-confirm-reset" type="button" style="background:var(--cfn-danger);border-color:var(--cfn-danger);color:#fff">Confirm Reset</button>
                  <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="set-cancel-reset" type="button">Cancel</button>
                </div>`
              : `<button class="cfn-btn" id="set-reset-all" type="button" style="color:var(--cfn-danger);border-color:var(--cfn-danger)">Reset All Settings</button>`
          }
          <button class="cfn-btn cfn-btn-primary" type="submit">Save Settings</button>
        </div>
      </form>
    </div>
  `;

  for (const btn of dom.main.querySelectorAll("[data-set-theme]")) {
    btn.addEventListener("click", async () => {
      const nextTheme = btn.dataset.setTheme;
      await themeController.setThemeMode(nextTheme);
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
    state.cacheSummary = null;
    state.settingsMessage = "Cache cleared";
    renderSettings();
  });

  dom.main.querySelector("#set-test-reminder")?.addEventListener("click", async () => {
    try {
      await sendBg("CFN_SEND_TEST_REMINDER");
      state.settingsMessage = "Test alert sent";
    } catch (err) {
      state.settingsMessage = err.message || "Notification failed";
    }
    renderSettings();
  });

  dom.main.querySelector("#set-export-backup")?.addEventListener("click", async () => {
    try {
      const backup = await sendBg("CFN_EXPORT_BACKUP").catch(() => exportExtensionBackup());
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cf-nexus-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      state.settingsMessage = `Exported settings + ${Object.keys(backup.notes || {}).length} notes`;
    } catch (err) {
      state.settingsMessage = err.message || "Export failed";
    }
    renderSettings();
  });

  dom.main.querySelector("#set-import-btn")?.addEventListener("click", () => {
    dom.main.querySelector("#set-import-file")?.click();
  });

  dom.main.querySelector("#set-import-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const validated = parseAndValidateBackup(rawText);
      const handleLabel = validated.settings.handle || "No handle";
      state.pendingImport = {
        fileName: file.name,
        rawText,
        summary: `${handleLabel} · ${validated.bookmarksCount} bookmarks · ${validated.validNotesCount} notes`,
      };
      state.confirmingReset = false;
      state.settingsMessage = "Confirm backup restore below";
    } catch (err) {
      state.pendingImport = null;
      state.settingsMessage = err.message || "Invalid backup file";
    }
    e.target.value = "";
    renderSettings();
  });

  dom.main.querySelector("#set-confirm-import")?.addEventListener("click", async () => {
    if (!state.pendingImport) return;
    const rawText = state.pendingImport.rawText;
    try {
      const prevHandle = state.settings?.handle || "";
      const res = await sendBg("CFN_IMPORT_BACKUP", { payload: rawText, mode: "replace" }).catch(
        () => importExtensionBackup(rawText, undefined, { mode: "replace" })
      );
      state.pendingImport = null;
      state.settings = res.settings;
      state.compareHandle = res.settings.compareHandle || "";
      state.renderedCalendarSig = "";
      await themeController.setThemeMode(res.settings.themeMode);
      state.settingsMessage = `Restored settings + ${res.importedNotesCount} notes`;
      syncHeaderControls();
      const handleChanged = (res.settings.handle || "").toLowerCase() !== prevHandle.toLowerCase();
      if (!res.settings.handle || handleChanged) {
        invalidateActiveProfile();
      } else if (state.bundle) {
        state.streak = analyzeStreak(state.bundle.submissions, {
          dailyGoal: state.settings.dailyGoal,
        });
      }
      if (res.settings.handle) {
        await loadProfile(false);
      }
    } catch (err) {
      state.pendingImport = null;
      state.settingsMessage = err.message || "Invalid backup file";
    }
    renderSettings();
  });

  dom.main.querySelector("#set-cancel-import")?.addEventListener("click", () => {
    state.pendingImport = null;
    state.settingsMessage = "Backup restore cancelled";
    renderSettings();
  });

  dom.main.querySelector("#set-refresh-cache")?.addEventListener("click", async () => {
    if (state.settings.handle) {
      await loadProfile(true);
      state.settingsMessage = "Profile cache refreshed";
      sendBg("CFN_GET_CACHE_SUMMARY")
        .then((summary) => {
          state.cacheSummary = summary;
          const el = dom.main.querySelector("#set-cache-summary");
          if (state.tab === "settings" && el) el.textContent = formatCacheSummaryText(summary);
        })
        .catch(() => {});
      const formFocused = dom.main.querySelector("#dash-settings-form")?.contains(document.activeElement);
      if (state.tab === "settings" && !formFocused) {
        renderSettings();
      }
    }
  });

  dom.main.querySelector("#set-reset-all")?.addEventListener("click", () => {
    state.confirmingReset = true;
    state.pendingImport = null;
    renderSettings();
  });

  dom.main.querySelector("#set-cancel-reset")?.addEventListener("click", () => {
    state.confirmingReset = false;
    state.settingsMessage = "Reset cancelled";
    renderSettings();
  });

  dom.main.querySelector("#set-confirm-reset")?.addEventListener("click", async () => {
    state.confirmingReset = false;
    invalidateActiveProfile();
    state.settings = await resetSettings();
    await themeController.setThemeMode(state.settings.themeMode);
    sendBg("CFN_SYNC_REMINDERS", { fireDue: false }).catch(() => {});
    state.mashupResult = null;
    state.compareHandle = "";
    state.cacheSummary = null;
    state.settingsMessage = "Settings reset to defaults";
    syncHeaderControls();
    renderStatus();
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
    const badFriend = trackedFriends.find((h) => !isValidHandleSyntax(h));
    if (badFriend) {
      state.settingsMessage = `Invalid friend handle syntax: ${badFriend}`;
      renderSettings();
      return;
    }
    const dailyGoal = Number.parseInt(dom.main.querySelector("#set-goal")?.value || "2", 10);
    const heatmapMetric = dom.main.querySelector("#set-hm-metric")?.value || "unique";
    const corner = dom.main.querySelector("#set-panel-corner")?.value || "bottom-right";
    const contestRemindersEnabled = Boolean(dom.main.querySelector("#set-reminder-enabled")?.checked);
    const contestReminderMinutes = Number.parseInt(
      dom.main.querySelector("#set-reminder-mins")?.value || "30",
      10
    );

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
      contestRemindersEnabled,
      contestReminderMinutes,
      floatingPanelPosition: {
        ...state.settings.floatingPanelPosition,
        corner,
      },
      enhancements,
    });
    sendBg("CFN_SYNC_REMINDERS", { fireDue: false }).catch(() => {});
    state.settingsMessage = "Settings saved";
    syncHeaderControls();

    if (handleChanged) {
      invalidateActiveProfile();
      if (nextHandle) {
        await loadProfile(false);
      } else {
        renderStatus();
      }
    } else if (state.bundle) {
      state.streak = analyzeStreak(state.bundle.submissions, {
        dailyGoal: state.settings.dailyGoal,
      });
    }
    renderSettings();
  });

  sendBg("CFN_GET_CACHE_SUMMARY")
    .then((summary) => {
      state.cacheSummary = summary;
      const el = dom.main.querySelector("#set-cache-summary");
      if (state.tab === "settings" && el) {
        el.textContent = formatCacheSummaryText(summary);
      }
    })
    .catch(() => {
      const el = dom.main.querySelector("#set-cache-summary");
      if (state.tab === "settings" && el && !state.cacheSummary) {
        el.textContent = "Cache stats unavailable";
      }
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
  else if (state.tab === "practice") renderPracticeTab();
  else if (state.tab === "settings") renderSettings();
}

function refreshVisibleTabNonDestructively() {
  syncHeaderControls();
  renderStatus();
  if (state.tab === "settings" && dom.main.querySelector("#dash-settings-form")) {
    return;
  }
  if (state.tab === "practice") {
    refreshPracticePreservingFocus();
    return;
  }
  renderActiveTab();
}

async function loadProfile(forceRefresh = false) {
  const handle = state.settings?.handle;
  if (!handle) {
    renderActiveTab();
    return;
  }
  if (
    !forceRefresh &&
    state.activeProfileLoad &&
    state.activeProfileHandle.toLowerCase() === handle.toLowerCase()
  ) {
    return state.activeProfileLoad;
  }

  const reqSeq = (state.profileReqSeq += 1);
  state.activeProfileHandle = handle;
  state.loading = true;
  state.error = "";
  state.recommendationsLoaded = false;
  state.recommendationsError = "";
  refreshVisibleTabNonDestructively();

  const run = (async () => {
    try {
      const bundle = await sendBg("CFN_GET_PROFILE_BUNDLE", { handle, forceRefresh });
      if (reqSeq !== state.profileReqSeq) return;
      state.bundle = bundle;
      state.analysis = analyzeProfile(bundle);
      state.streak = analyzeStreak(bundle.submissions, { dailyGoal: state.settings.dailyGoal });
      state.loading = false;
      refreshVisibleTabNonDestructively();

      try {
        const ps = await sendBg("CFN_GET_PROBLEMSET", { forceRefresh: false });
        if (reqSeq !== state.profileReqSeq) return;
        state.problemset = ps.data;
        state.recommendations = recommendProblems({
          problemset: state.problemset,
          analytics: state.analysis,
          limit: 12,
        });
        state.recommendationsLoaded = true;
        if (state.tab === "warroom") renderWarroom();
      } catch (recErr) {
        if (reqSeq !== state.profileReqSeq) return;
        state.recommendationsLoaded = true;
        state.recommendationsError = recErr?.message || "Could not load recommendations.";
        if (state.tab === "warroom") renderWarroom();
      }
    } catch (err) {
      if (reqSeq !== state.profileReqSeq) return;
      state.loading = false;
      state.error = err.message || "Failed to load Codeforces profile.";
      refreshVisibleTabNonDestructively();
    } finally {
      if (state.activeProfileLoad === run) {
        state.activeProfileLoad = null;
      }
    }
  })();

  state.activeProfileLoad = run;
  return run;
}

function parseInitialTabFromHash() {
  const h = window.location.hash.replace(/^#/, "").toLowerCase();
  if (["warroom", "compare", "streak", "calendar", "practice", "settings"].includes(h)) return h;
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
      state.confirmingReset = false;
      state.pendingImport = null;
      renderActiveTab();
    });
  }

  for (const btn of dom.themeBtns) {
    btn.addEventListener("click", async () => {
      await themeController.setThemeMode(btn.dataset.dashTheme);
      state.settings = await loadSettings();
      syncHeaderControls();
      for (const sBtn of dom.main.querySelectorAll("[data-set-theme]")) {
        sBtn.classList.toggle("is-active", sBtn.dataset.setTheme === state.settings.themeMode);
      }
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
      if ((next.handle || "").toLowerCase() !== prevHandle.toLowerCase()) {
        invalidateActiveProfile();
        if (next.handle) {
          loadProfile(false);
        } else {
          renderStatus();
          renderActiveTab();
        }
      } else if (state.tab === "settings" && !state.confirmingReset && !state.pendingImport) {
        const formFocused = dom.main.querySelector("#dash-settings-form")?.contains(document.activeElement);
        if (!formFocused) {
          renderSettings();
        }
      }
    });
  }

  renderActiveTab();
  if (state.settings.handle) {
    await loadProfile(false);
  }
}

init();
