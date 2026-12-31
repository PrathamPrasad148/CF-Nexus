import { analyzeProfile, getRankTier } from "./shared/analytics.js";
import { isValidHandleSyntax } from "./shared/api.js";
import { loadSettings, saveSettings } from "./shared/storage.js";
import { analyzeStreak } from "./shared/streak.js";
import { initThemeController } from "./shared/theme.js";

const themeBtns = document.querySelectorAll("[data-theme-mode]");
const sunMoonBtn = document.getElementById("popup-sunmoon");
const versionBadge = document.getElementById("popup-version-badge");
const profileCard = document.getElementById("popup-profile-card");
const openAnalyticsBtn = document.getElementById("popup-open-analytics");
const openPracticeBtn = document.getElementById("popup-open-practice");
const openSettingsBtn = document.getElementById("popup-open-settings");

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderThemeUI(state) {
  for (const btn of themeBtns) {
    btn.classList.toggle("is-active", btn.dataset.themeMode === state.themeMode);
  }
  sunMoonBtn.innerHTML =
    state.resolvedTheme === "light"
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
}

async function sendBg(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res || !res.ok) throw new Error(res?.error?.message || "Request failed");
  return res.result;
}

async function renderProfileSection(settings) {
  if (!settings.handle) {
    profileCard.innerHTML = `
      <div style="font-size:12px;color:var(--cfn-text-muted);margin-bottom:8px">
        Connect a Codeforces handle for in-page Warroom & Streak tracking:
      </div>
      <form id="popup-handle-form" style="display:flex;gap:6px">
        <input class="cfn-input" id="popup-handle-input" type="text" placeholder="e.g. tourist" style="flex:1;min-width:0" required />
        <button class="cfn-btn cfn-btn-primary cfn-btn-sm" type="submit">Save</button>
      </form>
      <div id="popup-handle-err" class="cfn-hidden" style="margin-top:6px;font-size:11.5px;color:var(--cfn-danger)"></div>
    `;
    profileCard.querySelector("#popup-handle-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = profileCard.querySelector("#popup-handle-input")?.value?.trim();
      const errEl = profileCard.querySelector("#popup-handle-err");
      if (!isValidHandleSyntax(val)) {
        errEl.textContent = "Invalid Codeforces handle.";
        errEl.classList.remove("cfn-hidden");
        return;
      }
      errEl.classList.add("cfn-hidden");
      const btn = profileCard.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "...";
      try {
        const info = await sendBg("CFN_GET_USER_INFO", { handle: val });
        const next = await saveSettings({ handle: info.data.handle || val });
        await renderProfileSection(next);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("cfn-hidden");
        btn.disabled = false;
        btn.textContent = "Save";
      }
    });
    return;
  }

  profileCard.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Syncing ${escapeHtml(settings.handle)}...</span></div>`;
  try {
    const bundle = await sendBg("CFN_GET_PROFILE_BUNDLE", { handle: settings.handle });
    const analysis = analyzeProfile(bundle);
    const streak = analyzeStreak(bundle.submissions, { dailyGoal: settings.dailyGoal });
    const p = analysis.profile;
    const tier = getRankTier(p.rating);
    const signedContrib = p.contribution > 0 ? `+${p.contribution}` : String(p.contribution);

    profileCard.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
        <a href="https://codeforces.com/profile/${encodeURIComponent(p.handle)}" target="_blank" rel="noopener noreferrer" style="font-weight:700;font-size:14px">${escapeHtml(p.handle)}</a>
        <span class="cfn-badge" style="color:${tier.color}">${escapeHtml(p.rank)}</span>
      </div>
      <div class="cfn-float-stat-row" style="margin-bottom:8px">
        <div class="cfn-float-stat">
          <div class="cfn-float-stat-val">${p.rating ?? "—"}</div>
          <div class="cfn-float-stat-lbl">Rating</div>
        </div>
        <div class="cfn-float-stat">
          <div class="cfn-float-stat-val">${analysis.submissionsSummary.uniqueSolvedCount}</div>
          <div class="cfn-float-stat-lbl">Unique AC</div>
        </div>
        <div class="cfn-float-stat">
          <div class="cfn-float-stat-val">${signedContrib}</div>
          <div class="cfn-float-stat-lbl">CF Contrib</div>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--cfn-text-muted)">
        <span>Streak: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${streak.currentStreak}d</strong></span>
        <span>Today: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${streak.todayStats.uniqueSolvedCount}/${streak.dailyGoal}</strong></span>
        <span>Longest: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${streak.longestStreakAllTime}d</strong></span>
      </div>
    `;
  } catch (err) {
    profileCard.innerHTML = `
      <div style="font-size:12px;color:var(--cfn-danger);margin-bottom:8px">${escapeHtml(err.message)}</div>
      <div style="display:flex;gap:6px">
        <button class="cfn-btn cfn-btn-sm" id="popup-retry-btn" type="button">Retry</button>
        <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="popup-change-handle" type="button">Change Handle</button>
      </div>
    `;
    profileCard.querySelector("#popup-retry-btn")?.addEventListener("click", () => renderProfileSection(settings));
    profileCard.querySelector("#popup-change-handle")?.addEventListener("click", async () => {
      const next = await saveSettings({ handle: "" });
      await renderProfileSection(next);
    });
  }
}

async function init() {
  if (versionBadge) {
    const manifestVersion = chrome.runtime?.getManifest?.()?.version;
    if (manifestVersion) versionBadge.textContent = `v${manifestVersion}`;
  }
  const themeController = initThemeController({
    onThemeApplied: (s) => renderThemeUI(s),
  });
  await themeController.readyPromise;
  renderThemeUI(themeController.getState());

  for (const btn of themeBtns) {
    btn.addEventListener("click", () => themeController.setThemeMode(btn.dataset.themeMode));
  }
  sunMoonBtn.addEventListener("click", () => themeController.toggleLightDark());

  openAnalyticsBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "CFN_OPEN_DASHBOARD", hash: "warroom" });
  });
  openPracticeBtn?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "CFN_OPEN_DASHBOARD", hash: "practice" });
  });
  openSettingsBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "CFN_OPEN_DASHBOARD", hash: "settings" });
  });

  const settings = await loadSettings();
  await renderProfileSection(settings);
}

init();
