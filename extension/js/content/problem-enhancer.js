import {
  analyzeProfile,
  isContestLiveNow,
  normalizeProblem,
  recommendProblems,
} from "../shared/analytics.js";
import { loadProblemNote, saveProblemNote, saveSettings, updateSettings } from "../shared/storage.js";
import { detectLoggedInHandle, escapeHtml, safeCodeforcesUrl, sendBackground } from "./bridge.js";

const BAR_ID = "cfn-problem-bar";

function formatTimer(seconds) {
  const m = String(Math.floor(seconds / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function getAdjacentProblemUrls(route) {
  const upper = String(route.index || "").toUpperCase();
  const prefix =
    route.source === "problemset"
      ? `https://codeforces.com/problemset/problem/${route.contestId}`
      : `https://codeforces.com/${route.source}/${route.contestId}/problem`;

  const subMatch = upper.match(/^([A-Z])(\d+)$/);
  if (subMatch) {
    const letter = subMatch[1];
    const subNum = Number.parseInt(subMatch[2], 10);
    const prevIdx = subNum > 1 ? `${letter}${subNum - 1}` : null;
    const nextIdx = `${letter}${subNum + 1}`;
    return {
      prev: prevIdx ? { label: `← ${prevIdx}`, url: `${prefix}/${prevIdx}` } : null,
      next: { label: `${nextIdx} →`, url: `${prefix}/${nextIdx}` },
    };
  }

  if (upper.length !== 1) return { prev: null, next: null };
  const code = upper.charCodeAt(0);
  if (code < 65 || code > 90) return { prev: null, next: null };

  const prevChar = code > 65 ? String.fromCharCode(code - 1) : null;
  const nextChar = code < 90 ? String.fromCharCode(code + 1) : null;
  return {
    prev: prevChar ? { label: `← ${prevChar}`, url: `${prefix}/${prevChar}` } : null,
    next: nextChar ? { label: `${nextChar} →`, url: `${prefix}/${nextChar}` } : null,
  };
}

function applyTypographyPrefs(width, fontSize) {
  document.documentElement.setAttribute("data-cfn-problem-width", String(width));
  document.documentElement.setAttribute("data-cfn-problem-font", String(fontSize));
}

function injectSampleCopyButtons(root) {
  const titles = root.querySelectorAll(
    ".sample-tests .input .title, .sample-tests .output .title, .sample-test .input .title, .sample-test .output .title"
  );
  for (const titleEl of titles) {
    if (titleEl.querySelector(".cfn-copy-btn, .input-output-copier")) continue;
    const pre = titleEl.parentElement?.querySelector("pre");
    if (!pre) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cfn-btn cfn-btn-sm cfn-copy-btn";
    btn.textContent = "Copy";
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pre.innerText || pre.textContent || "");
        btn.textContent = "Copied";
        setTimeout(() => {
          btn.textContent = "Copy";
        }, 1200);
      } catch {
        btn.textContent = "Copy";
      }
    });
    titleEl.appendChild(btn);
  }
}

export async function mountProblemEnhancer({ route, settings }) {
  if (!settings.enhancements.problemPageEnhancements) return;
  if (document.getElementById(BAR_ID)) return;

  const holder =
    document.querySelector("#pageContent .problemindexholder") ||
    document.querySelector("#pageContent .problem-statement")?.parentElement ||
    document.getElementById("pageContent");
  if (!holder) return;

  let currentSettings = { ...settings };
  const problemKey = `${route.contestId}-${route.index}`;
  applyTypographyPrefs(currentSettings.problemWidth, currentSettings.problemFontSize);
  injectSampleCopyButtons(holder);

  const titleNode = holder.querySelector(".problem-statement .header .title");
  const problemName = titleNode?.textContent?.trim()?.replace(/^[A-Z0-9]+\.\s*/, "") || problemKey;

  // Read tags/rating directly from sidebar DOM if visible, plus enrich from API problemset
  const sidebarTags = Array.from(document.querySelectorAll("#sidebar .tag-box"))
    .map((el) => el.textContent.trim())
    .filter((t) => !t.startsWith("*"));
  const sidebarRatingTag = Array.from(document.querySelectorAll("#sidebar .tag-box")).find((el) =>
    /^\*\d+$/.test(el.textContent.trim())
  );
  let problemRating = sidebarRatingTag
    ? Number.parseInt(sidebarRatingTag.textContent.trim().slice(1), 10)
    : null;
  let problemTags = sidebarTags;

  let noteText = await loadProblemNote(problemKey);
  let noteSaveTimer = null;
  let activeDrawer = ""; // "" | "notes" | "related"
  let relatedProblems = [];
  let relatedLoaded = false;
  let relatedError = "";
  let liveGuardState = currentSettings.enhancements?.liveContestGuard === false ? "clear" : "checking"; // "checking" | "live" | "clear" | "error"
  let liveRoundActive = liveGuardState === "live";

  // Timer state
  let timerSeconds = 0;
  let timerRunning = false;
  let timerInterval = null;

  const bar = document.createElement("section");
  bar.id = BAR_ID;
  bar.className = "cfn-card";
  bar.innerHTML = `<div id="cfn-prob-top"></div><div id="cfn-prob-drawer"></div>`;
  holder.insertAdjacentElement("afterbegin", bar);
  const topEl = bar.querySelector("#cfn-prob-top");
  const drawerEl = bar.querySelector("#cfn-prob-drawer");

  function isGuardBlockingTags() {
    return liveGuardState !== "clear";
  }

  function applyTagSpoilerVisibility() {
    const show = currentSettings.showProblemTags && !isGuardBlockingTags();
    const tagBoxes = document.querySelectorAll("#sidebar .tag-box");
    for (const tb of tagBoxes) {
      if (/^\*\d+$/.test(tb.textContent.trim())) continue;
      tb.style.filter = show ? "" : "blur(5px)";
    }
  }

  function renderDrawer() {
    const guardBlocking = isGuardBlockingTags();
    let drawerHtml = "";
    if (activeDrawer === "notes") {
      drawerHtml = `
        <div style="margin-top:10px;border-top:1px solid var(--cfn-border);padding-top:10px">
          <div style="display:flex;justify-content:space-between;margin-bottom:6px">
            <span class="cfn-kpi-label">Personal Notes · ${escapeHtml(problemKey)}</span>
            <span class="cfn-help" id="cfn-prob-note-status">Auto-saved locally</span>
          </div>
          <textarea class="cfn-textarea" id="cfn-prob-note-input" rows="4" style="width:100%" placeholder="Write approach ideas, edge cases, or complexity notes...">${escapeHtml(noteText)}</textarea>
        </div>
      `;
    } else if (activeDrawer === "related" && !guardBlocking) {
      let relatedInner = `<div class="cfn-empty">Loading related problems from Codeforces problemset...</div>`;
      if (relatedLoaded) {
        if (relatedError) {
          relatedInner = `<div class="cfn-empty" style="color:var(--cfn-danger)">${escapeHtml(relatedError)}</div>`;
        } else if (relatedProblems.length > 0) {
          relatedInner = `<div class="cfn-table-wrap"><table class="cfn-table">
              <thead><tr><th>Problem</th><th>Rating</th><th>Shared Tags</th></tr></thead>
              <tbody>
                ${relatedProblems
                  .map(
                    (p) => `<tr>
                      <td><a href="${safeCodeforcesUrl(p.url)}"><span class="cfn-mono">${escapeHtml(p.contestId)}${escapeHtml(p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                      <td class="cfn-mono">${escapeHtml(p.rating ?? "—")}</td>
                      <td>${p.matchedWeakTags.map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ")}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table></div>`;
        } else {
          relatedInner = `<div class="cfn-empty">No related problems found in this rating band.</div>`;
        }
      }
      drawerHtml = `
        <div style="margin-top:10px;border-top:1px solid var(--cfn-border);padding-top:10px">
          <div class="cfn-kpi-label" style="margin-bottom:6px">Related Problems</div>
          ${relatedInner}
        </div>
      `;
    }
    drawerEl.innerHTML = drawerHtml;

    const noteInput = drawerEl.querySelector("#cfn-prob-note-input");
    if (noteInput) {
      noteInput.addEventListener("input", (e) => {
        noteText = e.target.value;
        const status = drawerEl.querySelector("#cfn-prob-note-status");
        if (status) status.textContent = "Saving...";
        clearTimeout(noteSaveTimer);
        noteSaveTimer = setTimeout(async () => {
          await saveProblemNote(problemKey, noteText);
          const s = drawerEl.querySelector("#cfn-prob-note-status");
          if (s) s.textContent = "Saved";
        }, 250);
      });
      noteInput.addEventListener("blur", async () => {
        clearTimeout(noteSaveTimer);
        await saveProblemNote(problemKey, noteText);
        const s = drawerEl.querySelector("#cfn-prob-note-status");
        if (s) s.textContent = "Saved";
      });
    }
  }

  function renderTop() {
    const bm = currentSettings.bookmarks?.[problemKey];
    const adj = getAdjacentProblemUrls(route);
    const guardBlocking = isGuardBlockingTags();
    const showTagsNow = currentSettings.showProblemTags && !guardBlocking;
    const listSelectHtml = (currentSettings.problemLists || [])
      .map(
        (l) =>
          `<option value="${escapeHtml(l)}" ${(bm?.lists || []).includes(l) ? "selected" : ""}>${escapeHtml(l)}</option>`
      )
      .join("");

    let tagsHtml = "";
    if (liveGuardState === "checking") {
      tagsHtml = `<span class="cfn-help">Checking live round status (tags hidden)...</span>`;
    } else if (liveGuardState === "live") {
      tagsHtml = `<span class="cfn-badge">Live Round Guard: spoilers &amp; recommendations paused</span>`;
    } else if (liveGuardState === "error") {
      tagsHtml = `<span class="cfn-badge">Live Round Guard: contest check unavailable; spoilers paused</span>`;
    } else if (showTagsNow) {
      tagsHtml =
        problemTags.map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ") ||
        `<span class="cfn-help">No tags</span>`;
    } else {
      tagsHtml = `<span class="cfn-help">Tags hidden (spoiler mode)</span>`;
    }

    topEl.innerHTML = `
      <div class="cfn-card-header" style="margin-bottom:8px">
        <div class="cfn-toolbar">
          <span class="cfn-title">CF NEXUS · ${escapeHtml(problemKey)}</span>
          ${problemRating ? `<span class="cfn-badge cfn-mono">Rating ${escapeHtml(problemRating)}</span>` : ""}
          <button class="cfn-btn cfn-btn-sm ${bm ? "cfn-btn-primary" : ""}" id="cfn-prob-bookmark" type="button">${bm ? "★ Bookmarked" : "☆ Bookmark"}</button>
          ${bm ? `<select class="cfn-select" id="cfn-prob-list-select" title="Assign personal list">${listSelectHtml}</select>` : ""}
        </div>
        <div class="cfn-toolbar">
          ${adj.prev ? `<a class="cfn-btn cfn-btn-sm" href="${safeCodeforcesUrl(adj.prev.url)}">${escapeHtml(adj.prev.label)}</a>` : ""}
          ${adj.next ? `<a class="cfn-btn cfn-btn-sm" href="${safeCodeforcesUrl(adj.next.url)}">${escapeHtml(adj.next.label)}</a>` : ""}
        </div>
      </div>

      <div class="cfn-toolbar" style="justify-content:space-between;margin-bottom:8px">
        <div class="cfn-toolbar">
          <span class="cfn-help">Width:</span>
          <div class="cfn-segmented">
            <button type="button" class="cfn-seg-btn ${currentSettings.problemWidth === "760" ? "is-active" : ""}" data-cfn-width="760">760</button>
            <button type="button" class="cfn-seg-btn ${currentSettings.problemWidth === "920" ? "is-active" : ""}" data-cfn-width="920">920</button>
            <button type="button" class="cfn-seg-btn ${currentSettings.problemWidth === "full" ? "is-active" : ""}" data-cfn-width="full">Full</button>
          </div>
          <span class="cfn-help">Font:</span>
          <div class="cfn-segmented">
            <button type="button" class="cfn-seg-btn ${currentSettings.problemFontSize === "14" ? "is-active" : ""}" data-cfn-font="14">14</button>
            <button type="button" class="cfn-seg-btn ${currentSettings.problemFontSize === "15" ? "is-active" : ""}" data-cfn-font="15">15</button>
            <button type="button" class="cfn-seg-btn ${currentSettings.problemFontSize === "16" ? "is-active" : ""}" data-cfn-font="16">16</button>
          </div>
        </div>

        <div class="cfn-toolbar">
          <span class="cfn-pill cfn-mono" id="cfn-prob-timer-readout">${formatTimer(timerSeconds)}</span>
          <button class="cfn-btn cfn-btn-sm" id="cfn-prob-timer-toggle" type="button">${timerRunning ? "Pause" : "Start Timer"}</button>
          <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-prob-timer-reset" type="button">Reset</button>
          <button class="cfn-btn cfn-btn-sm ${activeDrawer === "notes" ? "cfn-btn-primary" : ""}" id="cfn-prob-notes-btn" type="button">Notes${noteText ? " •" : ""}</button>
          ${guardBlocking ? "" : `<button class="cfn-btn cfn-btn-sm ${activeDrawer === "related" ? "cfn-btn-primary" : ""}" id="cfn-prob-related-btn" type="button">Related</button>`}
        </div>
      </div>

      <div class="cfn-toolbar">
        ${guardBlocking ? "" : `<button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-prob-toggle-tags" type="button">${currentSettings.showProblemTags ? "Hide Tags" : "Show Tags"}</button>`}
        ${tagsHtml}
      </div>
    `;

    applyTagSpoilerVisibility();

    for (const wBtn of topEl.querySelectorAll("[data-cfn-width]")) {
      wBtn.addEventListener("click", async () => {
        currentSettings = await saveSettings({ problemWidth: wBtn.dataset.cfnWidth });
        applyTypographyPrefs(currentSettings.problemWidth, currentSettings.problemFontSize);
        renderTop();
      });
    }

    for (const fBtn of topEl.querySelectorAll("[data-cfn-font]")) {
      fBtn.addEventListener("click", async () => {
        currentSettings = await saveSettings({ problemFontSize: fBtn.dataset.cfnFont });
        applyTypographyPrefs(currentSettings.problemWidth, currentSettings.problemFontSize);
        renderTop();
      });
    }

    topEl.querySelector("#cfn-prob-toggle-tags")?.addEventListener("click", async () => {
      currentSettings = await saveSettings({ showProblemTags: !currentSettings.showProblemTags });
      renderTop();
    });

    topEl.querySelector("#cfn-prob-bookmark")?.addEventListener("click", async () => {
      currentSettings = await updateSettings((latest) => {
        const nextBm = { ...(latest.bookmarks || {}) };
        if (nextBm[problemKey]) {
          delete nextBm[problemKey];
        } else {
          const defaultList = latest.problemLists?.[0] || "To Upsolve";
          nextBm[problemKey] = {
            key: problemKey,
            contestId: route.contestId,
            index: route.index,
            name: problemName,
            rating: problemRating,
            tags: problemTags,
            lists: [defaultList],
            savedAt: Date.now(),
          };
        }
        return { ...latest, bookmarks: nextBm };
      });
      renderTop();
    });

    topEl.querySelector("#cfn-prob-list-select")?.addEventListener("change", async (e) => {
      const selectedList = e.target.value;
      currentSettings = await updateSettings((latest) => {
        const nextBm = { ...(latest.bookmarks || {}) };
        if (!nextBm[problemKey]) return latest;
        nextBm[problemKey] = { ...nextBm[problemKey], lists: [selectedList] };
        return { ...latest, bookmarks: nextBm };
      });
      renderTop();
    });

    topEl.querySelector("#cfn-prob-timer-toggle")?.addEventListener("click", () => {
      if (timerRunning) {
        clearInterval(timerInterval);
        timerInterval = null;
        timerRunning = false;
      } else {
        timerRunning = true;
        timerInterval = setInterval(() => {
          if (!document.body.contains(bar)) {
            clearInterval(timerInterval);
            timerInterval = null;
            timerRunning = false;
            return;
          }
          timerSeconds += 1;
          const readout = topEl.querySelector("#cfn-prob-timer-readout");
          if (readout) readout.textContent = formatTimer(timerSeconds);
        }, 1000);
      }
      renderTop();
    });

    topEl.querySelector("#cfn-prob-timer-reset")?.addEventListener("click", () => {
      clearInterval(timerInterval);
      timerInterval = null;
      timerRunning = false;
      timerSeconds = 0;
      renderTop();
    });

    topEl.querySelector("#cfn-prob-notes-btn")?.addEventListener("click", () => {
      activeDrawer = activeDrawer === "notes" ? "" : "notes";
      renderTop();
      renderDrawer();
    });

    topEl.querySelector("#cfn-prob-related-btn")?.addEventListener("click", () => {
      activeDrawer = activeDrawer === "related" ? "" : "related";
      renderTop();
      renderDrawer();
    });
  }

  function renderAll() {
    renderTop();
    renderDrawer();
  }

  renderAll();

  // Enforce fail-closed Live-Contest Safety Guard before revealing tags or related recs
  if (currentSettings.enhancements?.liveContestGuard !== false) {
    try {
      const contestRes = await sendBackground("CFN_GET_CONTEST_LIST", { gym: false });
      liveRoundActive = Boolean(isContestLiveNow(contestRes.data || [], route.contestId));
      liveGuardState = liveRoundActive ? "live" : "clear";
      if (liveRoundActive && activeDrawer === "related") {
        activeDrawer = "";
        renderDrawer();
      }
      renderTop();
      if (liveRoundActive) {
        return;
      }
    } catch {
      liveRoundActive = false;
      liveGuardState = "error";
      if (activeDrawer === "related") {
        activeDrawer = "";
        renderDrawer();
      }
      renderTop();
      return;
    }
  }

  // Enrich rating, tags, and related recommendations from cached problemset API
  try {
    const psRes = await sendBackground("CFN_GET_PROBLEMSET");
    const list = psRes.data || [];
    const currentItem = list
      .map(normalizeProblem)
      .find((p) => p && p.contestId === route.contestId && p.index === route.index);

    if (currentItem) {
      if (!problemRating && currentItem.rating) problemRating = currentItem.rating;
      if (problemTags.length === 0 && currentItem.tags.length > 0) problemTags = currentItem.tags;
    }

    const activeHandle = currentSettings.handle || detectLoggedInHandle();
    let userAnalysis = null;
    if (activeHandle) {
      try {
        const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: activeHandle });
        userAnalysis = analyzeProfile(bundle);
      } catch {
        userAnalysis = null;
      }
    }

    const targetTags = problemTags.length > 0 ? problemTags.slice(0, 3) : ["implementation"];
    const baseR = problemRating || userAnalysis?.profile?.rating || 1200;
    const syntheticAnalysis = userAnalysis || {
      profile: { rating: baseR },
      difficultyStats: { averageSolvedRating: baseR },
      tagStats: { weakestTags: targetTags.map((t) => ({ tag: t })) },
      solvedKeySet: new Set([problemKey]),
      attemptedUnsolvedKeySet: new Set(),
    };

    relatedProblems = recommendProblems({
      problemset: list,
      analytics: syntheticAnalysis,
      targetTags,
      minRating: Math.max(800, baseR - 200),
      maxRating: Math.min(3500, baseR + 200),
      limit: 6,
    }).filter((p) => p.key !== problemKey).slice(0, 5);
    relatedLoaded = true;
    relatedError = "";

    renderTop();
    if (activeDrawer !== "notes") {
      renderDrawer();
    }
  } catch (err) {
    relatedLoaded = true;
    relatedError = err?.message || "Could not load related problems right now.";
    renderTop();
    if (activeDrawer !== "notes") {
      renderDrawer();
    }
  }
}
