import {
  analyzeProfile,
  compareProfiles,
  formatVerdictLabel,
  getRankTier,
  recommendProblems,
} from "../shared/analytics.js";
import {
  renderActivityHeatmap,
  renderDifficultyChart,
  renderMonthlyActivityChart,
  renderProblemRatingsBarChart,
  renderRatingHistoryChart,
  renderTagsSolvedChart,
} from "../shared/charts.js";
import { saveSettings } from "../shared/storage.js";
import { analyzeStreak } from "../shared/streak.js";
import {
  escapeHtml,
  formatRelativeTime,
  formatSigned,
  getSharedTooltip,
  safeCodeforcesUrl,
  sendBackground,
} from "./bridge.js";

const SUITE_ID = "cfn-profile-suite";

export async function mountProfileEnhancer({ handle, settings }) {
  if (!handle) return;
  if (!settings.enhancements.warroomProfile && !settings.enhancements.streakProfile) return;
  if (document.getElementById(SUITE_ID)) return;

  const pageContent = document.getElementById("pageContent");
  if (!pageContent) return;

  const anchor =
    pageContent.querySelector(".userbox")?.closest(".roundbox") ||
    pageContent.querySelector(".userbox") ||
    pageContent.firstElementChild;

  const container = document.createElement("div");
  container.id = SUITE_ID;

  if (anchor && anchor.parentNode === pageContent) {
    anchor.insertAdjacentElement("afterend", container);
  } else {
    pageContent.prepend(container);
  }

  const tooltipEl = getSharedTooltip();
  let activeSubTab = settings.enhancements.warroomProfile ? "warroom" : "streak";
  let currentSettings = { ...settings };
  let state = {
    loading: true,
    refreshing: false,
    error: "",
    bundle: null,
    analysis: null,
    streak: null,
    problemset: null,
    recommendations: [],
    compareHandle: currentSettings.compareHandle || "",
    compareLoading: false,
    compareError: "",
    compareReqSeq: 0,
    loadReqSeq: 0,
    comparison: null,
    showAllTags: false,
  };

  function renderLoading() {
    container.innerHTML = `
      <div class="cfn-card">
        <div class="cfn-card-header" style="margin-bottom:0">
          <div style="display:flex;align-items:center;gap:10px">
            <span class="cfn-spinner"></span>
            <div>
              <div class="cfn-title">CF NEXUS — Loading Profile Intelligence</div>
              <div class="cfn-subtitle">Fetching official Codeforces API data for ${escapeHtml(handle)}...</div>
            </div>
          </div>
          <span class="cfn-badge">WARROOM + STREAK</span>
        </div>
      </div>
    `;
  }

  function renderError() {
    container.innerHTML = `
      <div class="cfn-card" style="border-color:var(--cfn-danger)">
        <div class="cfn-card-header" style="margin-bottom:0">
          <div>
            <div class="cfn-title" style="color:var(--cfn-danger)">CF NEXUS — Unable to Load Profile Analytics</div>
            <div class="cfn-subtitle">${escapeHtml(state.error)}</div>
          </div>
          <button class="cfn-btn cfn-btn-sm" id="cfn-prof-retry" type="button">Retry</button>
        </div>
      </div>
    `;
    container.querySelector("#cfn-prof-retry")?.addEventListener("click", () => load(true));
  }

  function renderWarroomBody() {
    const { analysis, recommendations, showAllTags } = state;
    const { profile, submissionsSummary, difficultyStats, tagStats, contestSummary } = analysis;
    const tier = getRankTier(profile.rating);
    const maxTier = getRankTier(profile.maxRating);
    const latest = contestSummary.latestContest;
    const latestDelta = latest ? latest.newRating - latest.oldRating : null;

    const strongHtml =
      tagStats.strongestTags.length > 0
        ? tagStats.strongestTags
            .slice(0, 6)
            .map(
              (t) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 9px;background:var(--cfn-bg-secondary);border:1px solid var(--cfn-border);border-radius:8px">
                <div>
                  <div style="font-weight:600;text-transform:capitalize">${escapeHtml(t.tag)}</div>
                  <div style="font-size:11px;color:var(--cfn-text-muted)">${Math.round(t.solveConversionRate)}% conversion${t.avgSolvedRating ? ` · avg ${t.avgSolvedRating}` : ""}</div>
                </div>
                <span class="cfn-pill cfn-pill-ok cfn-mono">${t.uniqueSolved} AC</span>
              </div>`
            )
            .join("")
        : `<div class="cfn-empty">No solved tag data available yet.</div>`;

    const weakHtml =
      tagStats.weakestTags.length > 0
        ? tagStats.weakestTags
            .slice(0, 6)
            .map(
              (t) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 9px;background:var(--cfn-bg-secondary);border:1px solid var(--cfn-border);border-radius:8px">
                <div>
                  <div style="font-weight:600;text-transform:capitalize">${escapeHtml(t.tag)}</div>
                  <div style="font-size:11px;color:var(--cfn-text-muted)">${escapeHtml(t.reason)}</div>
                </div>
                <span class="cfn-pill cfn-pill-tried cfn-mono">${t.uniqueSolved} AC</span>
              </div>`
            )
            .join("")
        : `<div class="cfn-empty">No weak-tag friction detected yet.</div>`;

    const recsHtml =
      recommendations.length > 0
        ? `
        <table class="cfn-table">
          <thead>
            <tr><th>Problem</th><th>Rating</th><th>Weak Tags</th><th>Status</th></tr>
          </thead>
          <tbody>
            ${recommendations
              .slice(0, 8)
              .map(
                (p) => `
                <tr>
                  <td><a href="${safeCodeforcesUrl(p.url)}" target="_blank" rel="noopener noreferrer"><span class="cfn-mono">${escapeHtml(p.contestId ? `${p.contestId}${p.index}` : p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                  <td class="cfn-mono">${p.rating ?? "—"}</td>
                  <td>${p.matchedWeakTags.map((tg) => `<span class="cfn-pill">${escapeHtml(tg)}</span>`).join(" ")}</td>
                  <td>${p.previouslyAttempted ? `<span class="cfn-pill cfn-pill-tried">Attempted</span>` : `<span class="cfn-pill cfn-pill-ok">Recommended</span>`}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>`
        : `<div class="cfn-empty">${state.problemset ? "No matching unsolved recommendations in rating range." : "Syncing Codeforces problemset for recommendations..."}</div>`;

    const allTagsHtml = showAllTags
      ? `
        <div style="margin-top:12px;overflow-x:auto">
          <table class="cfn-table">
            <thead><tr><th>Tag</th><th>Unique Solved</th><th>Attempted</th><th>Conv.</th><th>Avg Rating</th></tr></thead>
            <tbody>
              ${tagStats.allTags
                .map(
                  (t) => `<tr><td style="text-transform:capitalize;font-weight:600">${escapeHtml(t.tag)}</td><td class="cfn-mono">${t.uniqueSolved}</td><td class="cfn-mono">${t.uniqueAttempted}</td><td class="cfn-mono">${t.solveConversionRate.toFixed(0)}%</td><td class="cfn-mono">${t.avgSolvedRating ?? "—"}</td></tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : "";

    let compareHtml = "";
    if (state.compareLoading) {
      compareHtml = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted);margin-top:10px"><span class="cfn-spinner"></span><span>Fetching comparison profile...</span></div>`;
    } else if (state.compareError) {
      compareHtml = `<div style="margin-top:10px;color:var(--cfn-danger);font-size:12px">${escapeHtml(state.compareError)}</div>`;
    } else if (state.comparison) {
      const { primary: p, secondary: s } = state.comparison;
      const rows = [
        ["Current Rating", p.rating ?? "Unrated", s.rating ?? "Unrated"],
        ["Max Rating", p.maxRating ?? "—", s.maxRating ?? "—"],
        ["Official CF Contribution", formatSigned(p.contribution), formatSigned(s.contribution)],
        ["Unique Solved Problems", p.uniqueSolved, s.uniqueSolved],
        ["Accepted Submissions", p.acceptedSubmissions, s.acceptedSubmissions],
        ["Contests Participated", p.contestsCount, s.contestsCount],
        ["Longest Streak", `${p.longestStreak}d`, `${s.longestStreak}d`],
      ];
      compareHtml = `
        <div style="margin-top:12px">
          <table class="cfn-table" style="margin-bottom:12px">
            <thead><tr><th>Metric</th><th>${escapeHtml(p.handle)}</th><th>${escapeHtml(s.handle)}</th></tr></thead>
            <tbody>
              ${rows.map(([lbl, a, b]) => `<tr><td>${escapeHtml(lbl)}</td><td class="cfn-mono">${escapeHtml(a)}</td><td class="cfn-mono">${escapeHtml(b)}</td></tr>`).join("")}
            </tbody>
          </table>
          <div id="cfn-prof-compare-chart"></div>
        </div>
      `;
    }

    const baseRating = profile.rating ?? difficultyStats.averageSolvedRating ?? 1200;
    const recMin = Math.max(800, Math.floor((baseRating - 200) / 100) * 100);
    const recMax = Math.min(3500, Math.ceil((baseRating + 300) / 100) * 100);

    return `
      <div class="cfn-kpi-grid">
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Current Rating</div>
          <div class="cfn-kpi-value" style="color:${tier.color}">${profile.rating ?? "Unrated"}</div>
          <div class="cfn-kpi-sub" style="text-transform:capitalize">${escapeHtml(profile.rank)}${latestDelta !== null ? ` · <span class="cfn-mono ${latestDelta >= 0 ? "cfn-pos" : "cfn-neg"}">${formatSigned(latestDelta)}</span>` : ""}</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Max Rating</div>
          <div class="cfn-kpi-value" style="color:${maxTier.color}">${profile.maxRating ?? "—"}</div>
          <div class="cfn-kpi-sub" style="text-transform:capitalize">${escapeHtml(profile.maxRank)}</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Official CF Contribution</div>
          <div class="cfn-kpi-value ${profile.contribution >= 0 ? "cfn-pos" : "cfn-neg"}">${formatSigned(profile.contribution)}</div>
          <div class="cfn-kpi-sub">Profile score · separate from daily heatmap</div>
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

      <div class="cfn-grid-2" style="margin-bottom:14px">
        <div class="cfn-card" style="margin:0">
          <div class="cfn-card-header">
            <div>
              <div class="cfn-title">Rating History</div>
              <div class="cfn-subtitle">${contestSummary.contestsCount} contests · Recommended rating band ${recMin}–${recMax}</div>
            </div>
          </div>
          <div id="cfn-prof-rating-chart"></div>
        </div>
        <div class="cfn-card" style="margin:0">
          <div class="cfn-card-header">
            <div>
              <div class="cfn-title">Solved by Rating</div>
              <div class="cfn-subtitle">Avg: ${difficultyStats.averageSolvedRating ?? "—"} · Max: ${difficultyStats.highestSolvedRating ?? "—"}</div>
            </div>
            <div style="font-size:11.5px;color:var(--cfn-text-muted)">
              OK: <strong class="cfn-mono">${submissionsSummary.verdictCounts.OK}</strong> · WA: <strong class="cfn-mono">${submissionsSummary.verdictCounts.WRONG_ANSWER}</strong> · TLE: <strong class="cfn-mono">${submissionsSummary.verdictCounts.TIME_LIMIT_EXCEEDED}</strong>
            </div>
          </div>
          <div id="cfn-prof-diff-chart"></div>
        </div>
      </div>

      <div class="cfn-card" style="margin:0 0 14px">
        <div class="cfn-card-header">
          <div>
            <div class="cfn-title">Tag Intelligence</div>
            <div class="cfn-subtitle">Strongest categories and friction / low-coverage weak tags</div>
          </div>
          <button class="cfn-btn cfn-btn-sm" id="cfn-prof-toggle-tags" type="button">${showAllTags ? "Hide All Tags" : `All Tags (${tagStats.allTags.length})`}</button>
        </div>
        <div class="cfn-grid-2">
          <div>
            <div class="cfn-kpi-label" style="margin-bottom:6px;color:var(--cfn-accent)">Strongest Tags</div>
            <div style="display:flex;flex-direction:column;gap:6px">${strongHtml}</div>
          </div>
          <div>
            <div class="cfn-kpi-label" style="margin-bottom:6px;color:var(--cfn-warn)">Weakest Tags</div>
            <div style="display:flex;flex-direction:column;gap:6px">${weakHtml}</div>
          </div>
        </div>
        ${allTagsHtml}
      </div>

      <div class="cfn-grid-2">
        <div class="cfn-card" style="margin:0">
          <div class="cfn-card-header">
            <div>
              <div class="cfn-title">Weak-Tag Recommendations (${recMin}–${recMax})</div>
              <div class="cfn-subtitle">Unsolved problems matched to weak categories</div>
            </div>
            <button class="cfn-btn cfn-btn-sm" id="cfn-prof-open-upsolve" type="button">Upsolve Queue ↗</button>
          </div>
          <div style="overflow-x:auto">${recsHtml}</div>
        </div>

        <div class="cfn-card" style="margin:0">
          <div class="cfn-card-header">
            <div>
              <div class="cfn-title">Compare With Another Handle</div>
              <div class="cfn-subtitle">Head-to-head rating, solved count, contribution & streak</div>
            </div>
          </div>
          <form id="cfn-prof-compare-form" class="cfn-toolbar">
            <input class="cfn-input" id="cfn-prof-compare-input" type="text" placeholder="Enter handle (e.g. tourist)" value="${escapeHtml(state.compareHandle)}" style="flex:1;min-width:140px" />
            <button class="cfn-btn cfn-btn-primary cfn-btn-sm" type="submit">Compare</button>
          </form>
          ${compareHtml}
        </div>
      </div>
    `;
  }

  function renderStreakBody() {
    const { streak, analysis } = state;
    const metric = currentSettings.heatmapMetric === "accepted" ? "accepted" : "unique";

    const streakStatus =
      streak.currentStreakStatus === "active_today"
        ? "Solved today"
        : streak.currentStreakStatus === "at_risk"
        ? "Solve 1 today to extend"
        : "No solve today or yesterday";

    return `
      <div class="cfn-kpi-grid">
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Current Streak</div>
          <div class="cfn-kpi-value">${streak.currentStreak}d</div>
          <div class="cfn-kpi-sub">${escapeHtml(streakStatus)}</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Longest Streak</div>
          <div class="cfn-kpi-value">${streak.longestStreakAllTime}d</div>
          <div class="cfn-kpi-sub">365d best: ${streak.longestStreak365}d</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Active Days (365d)</div>
          <div class="cfn-kpi-value">${streak.totalActiveDays365}</div>
          <div class="cfn-kpi-sub">All-time active: ${streak.totalActiveDaysAllTime}d</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Accepted Submissions</div>
          <div class="cfn-kpi-value">${streak.last365Days.acceptedSubmissions.toLocaleString()}</div>
          <div class="cfn-kpi-sub">365d · Today: ${streak.todayStats.acceptedSubmissions} · Includes repeats</div>
        </div>
        <div class="cfn-kpi">
          <div class="cfn-kpi-label">Unique Problems Solved</div>
          <div class="cfn-kpi-value">${streak.allTimeUniqueSolved.toLocaleString()}</div>
          <div class="cfn-kpi-sub">Today: ${streak.todayStats.uniqueSolvedCount} · Official CF Contrib: ${formatSigned(analysis.profile.contribution)}</div>
        </div>
      </div>

      <div class="cfn-card" style="margin:0 0 14px">
        <div class="cfn-card-header">
          <div>
            <div class="cfn-title">Daily Solving Goal</div>
            <div class="cfn-subtitle">${streak.todayStats.uniqueSolvedCount} / ${streak.dailyGoal} unique problems solved today · 7d goal met: ${streak.last7Days.goalMetDays}/7 · 30d: ${streak.last30Days.goalMetDays}/30</div>
          </div>
          <div class="cfn-toolbar">
            <button class="cfn-btn cfn-btn-sm" id="cfn-prof-goal-dec" type="button">-</button>
            <span class="cfn-mono" style="font-weight:700">${streak.dailyGoal}/day</span>
            <button class="cfn-btn cfn-btn-sm" id="cfn-prof-goal-inc" type="button">+</button>
          </div>
        </div>
        <div style="height:9px;background:var(--cfn-bg-main);border:1px solid var(--cfn-border);border-radius:999px;overflow:hidden">
          <div style="height:100%;width:${streak.todayStats.progressPct}%;background:var(--cfn-accent)"></div>
        </div>
      </div>

      <div class="cfn-card" style="margin:0 0 14px">
        <div class="cfn-card-header">
          <div>
            <div class="cfn-title">365-Day Activity Heatmap</div>
            <div class="cfn-subtitle">Local calendar (${streak.windowStartKey} to ${streak.todayKey}) · Repeated OK submissions are counted separately from unique solves</div>
          </div>
          <div class="cfn-segmented">
            <button type="button" class="cfn-seg-btn ${metric === "unique" ? "is-active" : ""}" data-cfn-hm-metric="unique">Unique / Day</button>
            <button type="button" class="cfn-seg-btn ${metric === "accepted" ? "is-active" : ""}" data-cfn-hm-metric="accepted">Accepted / Day</button>
          </div>
        </div>
        <div id="cfn-prof-heatmap-mount"></div>
      </div>

      <div class="cfn-grid-2">
        <div class="cfn-card" style="margin:0">
          <div class="cfn-title" style="margin-bottom:8px">Weekly & Monthly Summary</div>
          <table class="cfn-table">
            <thead><tr><th>Window</th><th>Unique Problems</th><th>Accepted Subs</th><th>Active Days</th><th>Goal Met</th></tr></thead>
            <tbody>
              <tr><td>Last 7 Days</td><td class="cfn-mono">${streak.last7Days.uniqueProblemsSolved}</td><td class="cfn-mono">${streak.last7Days.acceptedSubmissions}</td><td class="cfn-mono">${streak.last7Days.activeDays}/7</td><td class="cfn-mono">${streak.last7Days.goalMetDays}d</td></tr>
              <tr><td>Last 30 Days</td><td class="cfn-mono">${streak.last30Days.uniqueProblemsSolved}</td><td class="cfn-mono">${streak.last30Days.acceptedSubmissions}</td><td class="cfn-mono">${streak.last30Days.activeDays}/30</td><td class="cfn-mono">${streak.last30Days.goalMetDays}d</td></tr>
              <tr><td>Last 365 Days</td><td class="cfn-mono">${streak.last365Days.uniqueProblemsSolved}</td><td class="cfn-mono">${streak.last365Days.acceptedSubmissions}</td><td class="cfn-mono">${streak.last365Days.activeDays}/365</td><td class="cfn-mono">${streak.last365Days.goalMetDays}d</td></tr>
            </tbody>
          </table>
          <div style="margin-top:8px;font-size:11px;color:var(--cfn-text-muted)">
            Note: Based on public Codeforces API submission timestamps (<span class="cfn-mono">user.status</span>, up to 50,000 submissions) in local calendar time.
          </div>
        </div>

        <div class="cfn-card" style="margin:0">
          <div class="cfn-title" style="margin-bottom:8px">12-Month Activity Trend</div>
          <div id="cfn-prof-monthly-chart"></div>
        </div>
      </div>
    `;
  }

  function renderProblemChartsSections() {
    const { analysis } = state;
    const { difficultyStats, tagStats, submissionsSummary } = analysis;
    const ratedCount = difficultyStats.ratedSolvedCount || 0;
    const unratedCount = difficultyStats.unratedSolvedCount || 0;
    const totalTagCount = tagStats.allTags.filter((t) => t.uniqueSolved > 0).length;

    const ratingsMeta = `${ratedCount.toLocaleString()} rated unique solved` +
      (unratedCount > 0 ? ` · ${unratedCount.toLocaleString()} unrated` : "");
    const tagsMeta = `${totalTagCount} tags · sorted by solved count (multi-tag problems counted per tag)`;

    return `
      <section class="cfn-cf-section" id="cfn-section-problem-ratings">
        <div class="cfn-cf-section-header">
          <h3 class="cfn-cf-section-title">Problem Ratings</h3>
          <span class="cfn-cf-section-meta">${escapeHtml(ratingsMeta)}</span>
        </div>
        <div class="cfn-cf-section-body">
          <div id="cfn-prof-problem-ratings-chart"></div>
        </div>
      </section>

      <section class="cfn-cf-section" id="cfn-section-tags-solved">
        <div class="cfn-cf-section-header">
          <h3 class="cfn-cf-section-title">Tags Solved</h3>
          <span class="cfn-cf-section-meta">${escapeHtml(tagsMeta)} (${submissionsSummary.uniqueSolvedCount.toLocaleString()} unique problems)</span>
        </div>
        <div class="cfn-cf-section-body">
          <div id="cfn-prof-tags-solved-chart"></div>
        </div>
      </section>
    `;
  }

  function render() {
    tooltipEl.classList.add("cfn-hidden");
    if (state.loading && !state.analysis) {
      renderLoading();
      return;
    }
    if (state.error && !state.analysis) {
      renderError();
      return;
    }
    if (!state.analysis) return;

    const cmpPrev = container.querySelector("#cfn-prof-compare-input");
    const cmpHadFocus = cmpPrev && document.activeElement === cmpPrev;
    const cmpSelStart = cmpHadFocus ? cmpPrev.selectionStart : null;
    const cmpSelEnd = cmpHadFocus ? cmpPrev.selectionEnd : null;
    if (cmpPrev && !state.compareLoading) {
      state.compareHandle = cmpPrev.value;
    }

    const showWarroom = currentSettings.enhancements.warroomProfile;
    const showStreak = currentSettings.enhancements.streakProfile;
    if (!showWarroom && !showStreak) {
      container.innerHTML = "";
      return;
    }
    if (activeSubTab === "warroom" && !showWarroom) activeSubTab = "streak";
    if (activeSubTab === "streak" && !showStreak) activeSubTab = "warroom";

    const tabButtons = [
      showWarroom ? `<button type="button" class="cfn-seg-btn ${activeSubTab === "warroom" ? "is-active" : ""}" data-cfn-prof-tab="warroom">WARROOM</button>` : "",
      showStreak ? `<button type="button" class="cfn-seg-btn ${activeSubTab === "streak" ? "is-active" : ""}" data-cfn-prof-tab="streak">STREAK</button>` : "",
    ].join("");

    container.innerHTML = `
      <section class="cfn-card">
        <div class="cfn-card-header">
          <div>
            <h2 class="cfn-title">CF NEXUS · ${escapeHtml(state.analysis.profile.handle)}</h2>
            <p class="cfn-subtitle">
              ${state.refreshing ? "Refreshing..." : state.bundle.fromCache ? "Cached" : "Synced"} · ${formatRelativeTime(state.bundle.savedAt)} · Official CF Contribution: <strong class="cfn-mono">${formatSigned(state.analysis.profile.contribution)}</strong>${state.error ? ` · <span style="color:var(--cfn-danger)">${escapeHtml(state.error)}</span>` : ""}
            </p>
          </div>
          <div class="cfn-toolbar">
            <div class="cfn-segmented">${tabButtons}</div>
            <button class="cfn-btn cfn-btn-sm" id="cfn-prof-refresh" type="button" ${state.refreshing || state.loading ? "disabled" : ""}>${state.refreshing ? "Refreshing..." : "Refresh"}</button>
          </div>
        </div>
        ${activeSubTab === "warroom" ? renderWarroomBody() : renderStreakBody()}
      </section>
      ${renderProblemChartsSections()}
    `;

    // Bind events & render SVG charts
    for (const btn of container.querySelectorAll("[data-cfn-prof-tab]")) {
      btn.addEventListener("click", () => {
        activeSubTab = btn.dataset.cfnProfTab;
        render();
      });
    }
    container.querySelector("#cfn-prof-refresh")?.addEventListener("click", () => load(true));

    if (activeSubTab === "warroom") {
      const ratingEl = container.querySelector("#cfn-prof-rating-chart");
      if (ratingEl) {
        renderRatingHistoryChart(ratingEl, state.analysis.contestSummary.history, {
          primaryLabel: state.analysis.profile.handle,
          tooltipEl,
          idPrefix: "cfn-prof",
        });
      }
      const diffEl = container.querySelector("#cfn-prof-diff-chart");
      if (diffEl) {
        renderDifficultyChart(diffEl, state.analysis.difficultyStats.buckets, {
          primaryLabel: state.analysis.profile.handle,
          tooltipEl,
        });
      }
      const cmpEl = container.querySelector("#cfn-prof-compare-chart");
      if (cmpEl && state.comparison) {
        renderRatingHistoryChart(cmpEl, state.comparison.primary.ratingHistory, {
          primaryLabel: state.comparison.primary.handle,
          secondaryHistory: state.comparison.secondary.ratingHistory,
          secondaryLabel: state.comparison.secondary.handle,
          tooltipEl,
          idPrefix: "cfn-prof-cmp",
        });
      }
      container.querySelector("#cfn-prof-toggle-tags")?.addEventListener("click", () => {
        state.showAllTags = !state.showAllTags;
        render();
      });
      container.querySelector("#cfn-prof-open-upsolve")?.addEventListener("click", () => {
        sendBackground("CFN_OPEN_DASHBOARD", { hash: "practice" }).catch(() => {});
      });
      container.querySelector("#cfn-prof-compare-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const opp = container.querySelector("#cfn-prof-compare-input")?.value?.trim();
        if (!opp) return;
        state.compareHandle = opp;
        await runCompare(opp);
      });
    } else {
      const heatmapMount = container.querySelector("#cfn-prof-heatmap-mount");
      const metric = currentSettings.heatmapMetric === "accepted" ? "accepted" : "unique";
      if (heatmapMount) {
        renderActivityHeatmap(heatmapMount, state.streak, {
          gridId: "cfn-prof-heatmap-grid",
          metric,
          tooltipEl,
        });
      }

      for (const btn of container.querySelectorAll("[data-cfn-hm-metric]")) {
        btn.addEventListener("click", async () => {
          const metric = btn.dataset.cfnHmMetric === "accepted" ? "accepted" : "unique";
          currentSettings = await saveSettings({ heatmapMetric: metric });
          render();
        });
      }

      const updateGoal = async (delta) => {
        const nextGoal = Math.min(50, Math.max(1, (currentSettings.dailyGoal || 2) + delta));
        currentSettings = await saveSettings({ dailyGoal: nextGoal });
        state.streak = analyzeStreak(state.bundle.submissions, { dailyGoal: nextGoal });
        render();
      };
      container.querySelector("#cfn-prof-goal-dec")?.addEventListener("click", () => updateGoal(-1));
      container.querySelector("#cfn-prof-goal-inc")?.addEventListener("click", () => updateGoal(1));

      const monthlyEl = container.querySelector("#cfn-prof-monthly-chart");
      if (monthlyEl) {
        renderMonthlyActivityChart(monthlyEl, state.streak.monthlyBreakdown, { tooltipEl });
      }
    }

    const ratingsBarEl = container.querySelector("#cfn-prof-problem-ratings-chart");
    if (ratingsBarEl) {
      renderProblemRatingsBarChart(ratingsBarEl, state.analysis.difficultyStats, { tooltipEl });
    }
    const tagsDonutEl = container.querySelector("#cfn-prof-tags-solved-chart");
    if (tagsDonutEl) {
      renderTagsSolvedChart(tagsDonutEl, state.analysis.tagStats, {
        tooltipEl,
        totalUniqueSolved: state.analysis.submissionsSummary.uniqueSolvedCount,
      });
    }

    if (cmpHadFocus) {
      const restored = container.querySelector("#cfn-prof-compare-input");
      restored?.focus();
      if (cmpSelStart !== null && cmpSelEnd !== null) {
        restored?.setSelectionRange?.(cmpSelStart, cmpSelEnd);
      }
    }
  }

  async function runCompare(opponentHandle) {
    const seq = (state.compareReqSeq += 1);
    state.compareLoading = true;
    state.compareError = "";
    render();
    try {
      const oppBundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: opponentHandle });
      if (seq !== state.compareReqSeq) return;
      const oppAnalysis = analyzeProfile(oppBundle);
      const oppStreak = analyzeStreak(oppBundle.submissions, { dailyGoal: currentSettings.dailyGoal });
      state.comparison = compareProfiles(state.analysis, state.streak, oppAnalysis, oppStreak);
      currentSettings = await saveSettings({ compareHandle: oppAnalysis.profile.handle });
    } catch (err) {
      if (seq !== state.compareReqSeq) return;
      state.compareError = err.message || "Could not load comparison handle.";
      state.comparison = null;
    } finally {
      if (seq === state.compareReqSeq) {
        state.compareLoading = false;
        render();
      }
    }
  }

  async function load(forceRefresh = false) {
    const reqSeq = (state.loadReqSeq += 1);
    const hasExisting = Boolean(state.analysis);
    state.loading = !hasExisting;
    state.refreshing = hasExisting;
    state.error = "";
    render();
    try {
      const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle, forceRefresh });
      if (reqSeq !== state.loadReqSeq) return;
      state.bundle = bundle;
      state.analysis = analyzeProfile(bundle);
      state.streak = analyzeStreak(bundle.submissions, { dailyGoal: currentSettings.dailyGoal });
      state.loading = false;
      state.refreshing = false;
      render();

      // Load problemset for weak-tag recommendations & fill any missing submission ratings/tags
      try {
        const ps = await sendBackground("CFN_GET_PROBLEMSET", { forceRefresh: false });
        if (reqSeq !== state.loadReqSeq) return;
        state.problemset = ps.data;
        state.analysis = analyzeProfile({ ...bundle, problemset: state.problemset });
        state.recommendations = recommendProblems({
          problemset: state.problemset,
          analytics: state.analysis,
          limit: 10,
        });
        render();
      } catch {
        // Non-fatal: keep profile stats & charts computed from user.status intact.
      }
    } catch (err) {
      if (reqSeq !== state.loadReqSeq) return;
      state.loading = false;
      state.refreshing = false;
      state.error = err.message || "Failed to load Codeforces profile data.";
      render();
    }
  }

  await load(false);
}
