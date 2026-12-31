import { analyzeProfile, getRankTier } from "../shared/analytics.js";
import { isValidHandleSyntax } from "../shared/api.js";
import { loadSettings, saveSettings } from "../shared/storage.js";
import { analyzeStreak } from "../shared/streak.js";
import { THEME_MODES } from "../shared/theme.js";
import { detectLoggedInHandle, escapeHtml, formatSigned, sendBackground } from "./bridge.js";

const PANEL_ID = "cfn-floating-panel-root";

function getAnchorStyles(pos) {
  if (typeof pos?.x === "number" && typeof pos?.y === "number") {
    const maxX = Math.max(12, window.innerWidth - 332);
    const maxY = Math.max(12, window.innerHeight - 60);
    const x = Math.min(maxX, Math.max(12, pos.x));
    const y = Math.min(maxY, Math.max(12, pos.y));
    return `left:${x}px;top:${y}px;right:auto;bottom:auto;`;
  }
  switch (pos?.corner) {
    case "bottom-left":
      return "left:18px;bottom:18px;right:auto;top:auto;";
    case "top-right":
      return "right:18px;top:18px;left:auto;bottom:auto;";
    case "top-left":
      return "left:18px;top:18px;right:auto;bottom:auto;";
    default:
      return "right:18px;bottom:18px;left:auto;top:auto;";
  }
}

export async function mountFloatingPanel({ themeController }) {
  if (document.getElementById(PANEL_ID)) return;

  let settings = await loadSettings();
  if (!settings.enhancements.floatingPanel) return;

  // Auto-detect logged-in CF handle if none configured yet
  if (!settings.handle) {
    const detected = detectLoggedInHandle();
    if (detected) {
      settings = await saveSettings({ handle: detected });
    }
  }

  const root = document.createElement("div");
  root.id = PANEL_ID;
  root.className = "cfn-float-root";
  root.setAttribute("style", getAnchorStyles(settings.floatingPanelPosition));
  document.body.appendChild(root);

  let collapsed = settings.floatingPanelCollapsed;
  let quickSummary = null;
  let loadingStats = false;
  let statsError = "";
  let draftHandle = "";
  let statsReqSeq = 0;

  async function refreshQuickStats() {
    if (!settings.handle || loadingStats) return;
    const reqSeq = (statsReqSeq += 1);
    const reqHandle = settings.handle;
    loadingStats = true;
    statsError = "";
    render();
    try {
      const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: reqHandle });
      if (reqSeq !== statsReqSeq || (settings.handle || "").toLowerCase() !== reqHandle.toLowerCase()) return;
      const analysis = analyzeProfile(bundle);
      const streak = analyzeStreak(bundle.submissions, { dailyGoal: settings.dailyGoal });
      quickSummary = { analysis, streak };
    } catch (err) {
      if (reqSeq !== statsReqSeq) return;
      statsError = err.message || "Failed to load profile stats.";
    } finally {
      if (reqSeq === statsReqSeq) {
        loadingStats = false;
        render();
      }
    }
  }

  function themeIconSvg(resolvedTheme) {
    if (resolvedTheme === "light") {
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`;
    }
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  }

  function attachDrag(handleEl, { onTap = null } = {}) {
    if (!handleEl) return;
    let dragging = false;
    let moved = false;
    let justDragged = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handleEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (!collapsed && e.target.closest("button, input, a")) return;
      const rect = root.getBoundingClientRect();
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      try {
        handleEl.setPointerCapture?.(e.pointerId);
      } catch {
        // Synthetic or non-active pointerId; document pointermove/up still handles clicks.
      }
    });

    handleEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      const rect = root.getBoundingClientRect();
      const nextX = Math.max(8, Math.min(window.innerWidth - rect.width - 8, origLeft + dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - rect.height - 8, origTop + dy));
      root.style.left = `${nextX}px`;
      root.style.top = `${nextY}px`;
      root.style.right = "auto";
      root.style.bottom = "auto";
    });

    handleEl.addEventListener("pointerup", async (e) => {
      if (!dragging) return;
      dragging = false;
      try {
        handleEl.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if capture was not set.
      }
      if (moved) {
        justDragged = true;
        setTimeout(() => { justDragged = false; }, 120);
        const rect = root.getBoundingClientRect();
        settings = await saveSettings({
          floatingPanelPosition: { corner: "bottom-right", x: Math.round(rect.left), y: Math.round(rect.top) },
        });
      }
    });

    if (onTap) {
      handleEl.addEventListener("click", () => {
        if (!justDragged) {
          onTap();
        }
      });
    }
  }

  function render() {
    const iconUrl = chrome.runtime.getURL("icons/icon-32.png");
    const themeState = themeController.getState();

    if (collapsed) {
      root.innerHTML = `
        <button class="cfn-float-launcher cfn-btn-raw" id="cfn-float-launcher" type="button" title="Drag or click to open CF NEXUS panel">
          <img src="${escapeHtml(iconUrl)}" alt="CF NEXUS" />
          <span>NEXUS</span>
          <span class="cfn-badge">${escapeHtml(themeState.resolvedTheme)}</span>
        </button>
      `;
      attachDrag(root.querySelector("#cfn-float-launcher"), {
        onTap: async () => {
          collapsed = false;
          await saveSettings({ floatingPanelCollapsed: false });
          render();
          if (settings.handle && !quickSummary && !loadingStats) {
            refreshQuickStats();
          }
        },
      });
      return;
    }

    const modeButtons = THEME_MODES.map((m) => {
      const label = m === "dark" ? "Dark" : m === "light" ? "Light" : "System";
      return `<button type="button" class="cfn-seg-btn ${themeState.themeMode === m ? "is-active" : ""}" data-cfn-theme="${m}">${label}</button>`;
    }).join("");

    const prevHandleInput = root.querySelector("#cfn-float-handle-input");
    const hadHandleFocus = prevHandleInput && document.activeElement === prevHandleInput;
    const hSelStart = hadHandleFocus ? prevHandleInput.selectionStart : null;
    const hSelEnd = hadHandleFocus ? prevHandleInput.selectionEnd : null;
    if (prevHandleInput) {
      draftHandle = prevHandleInput.value;
    }

    let profileBlock = "";
    if (!settings.handle) {
      profileBlock = `
        <div>
          <form id="cfn-float-handle-form" style="display:flex;gap:6px">
            <input class="cfn-input" id="cfn-float-handle-input" type="text" placeholder="Enter CF handle..." value="${escapeHtml(draftHandle)}" style="flex:1;min-width:0" required />
            <button class="cfn-btn cfn-btn-primary cfn-btn-sm" type="submit">Save</button>
          </form>
          ${statsError ? `<div id="cfn-float-handle-err" style="font-size:11.5px;color:var(--cfn-danger);margin-top:6px">${escapeHtml(statsError)}</div>` : ""}
        </div>
      `;
    } else if (loadingStats) {
      profileBlock = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading ${escapeHtml(settings.handle)}...</span></div>`;
    } else if (statsError) {
      profileBlock = `
        <div style="display:flex;flex-direction:column;gap:8px">
          <div style="font-size:11.5px;color:var(--cfn-danger)">${escapeHtml(statsError)}</div>
          <div style="display:flex;gap:6px">
            <button class="cfn-btn cfn-btn-sm" id="cfn-float-retry-btn" type="button">Retry</button>
            <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-float-clear-handle" type="button">Change Handle</button>
          </div>
        </div>
      `;
    } else if (quickSummary) {
      const p = quickSummary.analysis.profile;
      const s = quickSummary.analysis.submissionsSummary;
      const st = quickSummary.streak;
      const tier = getRankTier(p.rating);
      profileBlock = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <a href="https://codeforces.com/profile/${encodeURIComponent(p.handle)}" style="font-weight:700;font-size:13px">${escapeHtml(p.handle)}</a>
          <span class="cfn-badge" style="color:${tier.color}">${escapeHtml(p.rank)}</span>
        </div>
        <div class="cfn-float-stat-row">
          <div class="cfn-float-stat">
            <div class="cfn-float-stat-val">${p.rating ?? "—"}</div>
            <div class="cfn-float-stat-lbl">Rating</div>
          </div>
          <div class="cfn-float-stat">
            <div class="cfn-float-stat-val">${s.uniqueSolvedCount}</div>
            <div class="cfn-float-stat-lbl">Unique AC</div>
          </div>
          <div class="cfn-float-stat">
            <div class="cfn-float-stat-val">${formatSigned(p.contribution)}</div>
            <div class="cfn-float-stat-lbl">CF Contrib</div>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--cfn-text-muted);background:var(--cfn-bg-secondary);padding:7px 9px;border-radius:8px;border:1px solid var(--cfn-border)">
          <span>Streak: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${st.currentStreak}d</strong></span>
          <span>Today: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${st.todayStats.uniqueSolvedCount}/${st.dailyGoal}</strong></span>
          <span>7d: <strong class="cfn-mono" style="color:var(--cfn-text-main)">${st.last7Days.uniqueProblemsSolved}</strong></span>
        </div>
      `;
    } else {
      profileBlock = `<div style="display:flex;align-items:center;justify-content:space-between"><span style="color:var(--cfn-text-muted)">Handle: <strong>${escapeHtml(settings.handle)}</strong></span><button class="cfn-btn cfn-btn-sm" id="cfn-float-load-btn" type="button">Load Stats</button></div>`;
    }

    const extVersion = chrome.runtime?.getManifest?.()?.version || "1.0.0";
    root.innerHTML = `
      <div class="cfn-float-panel">
        <div class="cfn-float-header" id="cfn-float-drag-header">
          <div style="display:flex;align-items:center;gap:8px">
            <img src="${escapeHtml(iconUrl)}" width="20" height="20" style="border-radius:5px" alt="CF NEXUS" />
            <div>
              <div style="font-weight:700;font-size:12.5px;line-height:1.1">CF NEXUS <span style="font-weight:500;color:var(--cfn-text-muted)">v${escapeHtml(extVersion)}</span></div>
              <div style="font-size:10.5px;color:var(--cfn-text-muted)">Codeforces, evolved.</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:5px">
            <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-float-sunmoon" type="button" title="Toggle Dark/Light">${themeIconSvg(themeState.resolvedTheme)}</button>
            <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-float-collapse" type="button" title="Collapse">_</button>
          </div>
        </div>
        <div class="cfn-float-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span style="font-size:11.5px;font-weight:600;color:var(--cfn-text-muted)">Theme</span>
            <div class="cfn-segmented" role="group" aria-label="Theme mode">${modeButtons}</div>
          </div>
          ${profileBlock}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            <button class="cfn-btn cfn-btn-sm" id="cfn-float-analytics" type="button">Analytics</button>
            <button class="cfn-btn cfn-btn-sm" id="cfn-float-practice" type="button">Practice</button>
            <button class="cfn-btn cfn-btn-sm" id="cfn-float-calendar" type="button">Calendar</button>
            <button class="cfn-btn cfn-btn-sm" id="cfn-float-settings" type="button">Settings</button>
          </div>
        </div>
      </div>
    `;

    attachDrag(root.querySelector("#cfn-float-drag-header"));

    root.querySelector("#cfn-float-collapse")?.addEventListener("click", async () => {
      collapsed = true;
      await saveSettings({ floatingPanelCollapsed: true });
      render();
    });

    root.querySelector("#cfn-float-sunmoon")?.addEventListener("click", async () => {
      await themeController.toggleLightDark();
      render();
    });

    for (const btn of root.querySelectorAll("[data-cfn-theme]")) {
      btn.addEventListener("click", async () => {
        await themeController.setThemeMode(btn.dataset.cfnTheme);
        render();
      });
    }

    root.querySelector("#cfn-float-load-btn")?.addEventListener("click", refreshQuickStats);
    root.querySelector("#cfn-float-retry-btn")?.addEventListener("click", refreshQuickStats);
    root.querySelector("#cfn-float-clear-handle")?.addEventListener("click", async () => {
      statsReqSeq += 1;
      statsError = "";
      draftHandle = "";
      quickSummary = null;
      loadingStats = false;
      settings = await saveSettings({ handle: "" });
      render();
    });

    root.querySelector("#cfn-float-handle-input")?.addEventListener("input", (e) => {
      draftHandle = e.target.value;
    });

    if (hadHandleFocus) {
      const nextInp = root.querySelector("#cfn-float-handle-input");
      nextInp?.focus();
      if (typeof hSelStart === "number" && typeof hSelEnd === "number") {
        nextInp?.setSelectionRange?.(hSelStart, hSelEnd);
      }
    }

    root.querySelector("#cfn-float-handle-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = root.querySelector("#cfn-float-handle-input")?.value?.trim();
      draftHandle = val || "";
      if (!val || !isValidHandleSyntax(val)) {
        statsError = "Please enter a valid Codeforces handle.";
        render();
        return;
      }
      statsError = "";
      const reqSeq = (statsReqSeq += 1);
      const submitBtn = root.querySelector("#cfn-float-handle-form button[type=submit]");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "...";
      }
      try {
        const info = await sendBackground("CFN_GET_USER_INFO", { handle: val });
        if (reqSeq !== statsReqSeq) return;
        draftHandle = "";
        settings = await saveSettings({ handle: info.data.handle || val });
        quickSummary = null;
        refreshQuickStats();
      } catch (err) {
        if (reqSeq !== statsReqSeq) return;
        statsError = err.message || "Handle lookup failed.";
        render();
      }
    });

    root.querySelector("#cfn-float-analytics")?.addEventListener("click", () => {
      sendBackground("CFN_OPEN_DASHBOARD", { hash: "warroom" }).catch(() => {});
    });

    root.querySelector("#cfn-float-practice")?.addEventListener("click", () => {
      sendBackground("CFN_OPEN_DASHBOARD", { hash: "practice" }).catch(() => {});
    });

    root.querySelector("#cfn-float-calendar")?.addEventListener("click", () => {
      sendBackground("CFN_OPEN_DASHBOARD", { hash: "calendar" }).catch(() => {});
    });

    root.querySelector("#cfn-float-settings")?.addEventListener("click", () => {
      sendBackground("CFN_OPEN_DASHBOARD", { hash: "settings" }).catch(() => {});
    });
  }

  window.addEventListener("resize", () => {
    if (document.body.contains(root)) {
      root.setAttribute("style", getAnchorStyles(settings.floatingPanelPosition));
    }
  });

  render();
  if (!collapsed && settings.handle) {
    refreshQuickStats();
  }

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes.cfn_settings) return;
      const next = changes.cfn_settings.newValue;
      if (!next) return;
      const prevHandle = settings.handle;
      const prevGoal = settings.dailyGoal;
      settings = { ...settings, ...next };
      collapsed = Boolean(next.floatingPanelCollapsed);
      root.setAttribute("style", getAnchorStyles(settings.floatingPanelPosition));

      if (next.handle !== prevHandle || next.dailyGoal !== prevGoal) {
        statsReqSeq += 1;
        quickSummary = null;
        statsError = "";
        loadingStats = false;
      }
      if (!next.enhancements?.floatingPanel) {
        root.classList.add("cfn-hidden");
      } else {
        root.classList.remove("cfn-hidden");
        render();
        if (!collapsed && settings.handle && !quickSummary && !loadingStats) {
          refreshQuickStats();
        }
      }
    });
  }
}
