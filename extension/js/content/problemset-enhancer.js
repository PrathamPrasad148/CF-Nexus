import { analyzeProfile, isContestLiveNow, recommendProblems } from "../shared/analytics.js";
import { updateSettings } from "../shared/storage.js";
import { detectLoggedInHandle, escapeHtml, safeCodeforcesUrl, sendBackground } from "./bridge.js";

const BAR_ID = "cfn-problemset-bar";

function parseRowKey(tr) {
  const idLink = tr.querySelector('td.id a[href*="/problem/"]');
  if (!idLink) return null;
  const href = idLink.getAttribute("href") || "";
  let m = href.match(/\/problemset\/problem\/(\d+)\/([^/?#]+)/i);
  if (!m) m = href.match(/\/(?:contest|gym)\/(\d+)\/problem\/([^/?#]+)/i);
  if (!m) return null;
  const contestId = Number(m[1]);
  const index = m[2];
  return {
    key: `${contestId}-${index}`,
    contestId,
    index,
    href: idLink.href,
  };
}

export async function mountProblemsetEnhancer({ settings }) {
  if (!settings.enhancements.problemsetEnhancements) return;
  if (document.getElementById(BAR_ID)) return;

  const table = document.querySelector("table.problems");
  const datatable = table?.closest(".datatable") || table;
  if (!table || !datatable) return;

  const activeHandle = settings.handle || detectLoggedInHandle();
  let currentSettings = { ...settings };
  let userAnalysis = null;
  let solvedSet = new Set();
  let attemptedSet = new Set();
  let recommendations = [];
  let recsStatus = activeHandle ? "loading" : "idle"; // "idle" | "loading" | "ready" | "error"
  let recsError = "";
  let liveGuardState = currentSettings.enhancements?.liveContestGuard === false ? "clear" : "checking";
  let liveRoundActive = false;
  let drawerOpen = ""; // "" | "recommended" | "lists" | "distribution"

  const tbody = table.querySelector("tbody") || table;
  const rowMeta = [];

  // Parse existing Codeforces table rows once
  const rawRows = Array.from(tbody.querySelectorAll("tr"));
  rawRows.forEach((tr, originalIndex) => {
    if (tr.querySelector("th")) return;
    const parsed = parseRowKey(tr);
    if (!parsed) return;
    const cells = tr.querySelectorAll("td");
    const nameCell = cells[1];
    const titleLink = nameCell?.querySelector('a[href*="/problem/"]');
    const name = titleLink?.textContent?.trim() || parsed.key;
    const tags = Array.from(nameCell?.querySelectorAll("a.notice") || []).map((a) =>
      a.textContent.trim().toLowerCase()
    );
    const ratingText = tr.querySelector(".ProblemRating")?.textContent?.trim() || "";
    const rating = /^\d+$/.test(ratingText) ? Number.parseInt(ratingText, 10) : null;
    const solvedLink = tr.querySelector('a[title*="Participants"]');
    const solvedCount = solvedLink
      ? Number.parseInt(solvedLink.textContent.replace(/[^\d]/g, ""), 10) || 0
      : 0;

    tr.dataset.cfnKey = parsed.key;

    // Add bookmark + status cell cleanly inside nameCell right side
    const actionWrap = document.createElement("span");
    actionWrap.className = "cfn-ps-row-actions";
    const statusBadge = document.createElement("span");
    statusBadge.className = "cfn-ps-status-slot";
    const bmBtn = document.createElement("button");
    bmBtn.type = "button";
    bmBtn.className = "cfn-btn cfn-btn-sm cfn-btn-ghost cfn-ps-bm-btn";
    bmBtn.title = "Bookmark problem";
    actionWrap.append(statusBadge, bmBtn);

    if (nameCell) {
      const firstDiv = nameCell.querySelector("div");
      const targetRow = firstDiv || nameCell;
      if (firstDiv) firstDiv.classList.add("cfn-ps-name-row");
      targetRow.appendChild(actionWrap);
    }

    rowMeta.push({
      tr,
      originalIndex,
      ...parsed,
      name,
      tags,
      rating,
      solvedCount,
      statusBadge,
      bmBtn,
    });
  });

  const bar = document.createElement("section");
  bar.id = BAR_ID;
  bar.className = "cfn-card";
  datatable.parentNode.insertBefore(bar, datatable);

  const filterState = {
    minRating: "",
    maxRating: "",
    tag: "",
    search: "",
    status: "all", // "all" | "solved" | "unsolved" | "attempted" | "bookmarked" | "list:<name>"
    sort: "default",
  };

  function refreshRowMarkers() {
    for (const r of rowMeta) {
      const isSolved = solvedSet.has(r.key) || r.tr.classList.contains("accepted-problem");
      const isAttempted =
        !isSolved && (attemptedSet.has(r.key) || r.tr.classList.contains("rejected-problem"));

      r.isSolved = isSolved;
      r.isAttempted = isAttempted;

      if (isSolved && !r.tr.classList.contains("accepted-problem")) {
        r.tr.classList.add("accepted-problem");
      } else if (isAttempted && !r.tr.classList.contains("rejected-problem")) {
        r.tr.classList.add("rejected-problem");
      }

      if (isSolved) {
        r.statusBadge.innerHTML = `<span class="cfn-pill cfn-pill-ok">AC</span>`;
      } else if (isAttempted) {
        r.statusBadge.innerHTML = `<span class="cfn-pill cfn-pill-tried">Tried</span>`;
      } else {
        r.statusBadge.innerHTML = "";
      }

      const bm = currentSettings.bookmarks[r.key];
      r.bmBtn.textContent = bm ? "★" : "☆";
      r.bmBtn.style.color = bm ? "var(--cfn-accent)" : "var(--cfn-text-muted)";
      r.bmBtn.title = bm
        ? `Bookmarked (${(bm.lists || []).join(", ") || "Saved"})`
        : "Bookmark problem";
    }
  }

  let appliedSort = "default";

  function applyFilterAndSort() {
    const minR = filterState.minRating ? Number.parseInt(filterState.minRating, 10) : null;
    const maxR = filterState.maxRating ? Number.parseInt(filterState.maxRating, 10) : null;
    const tagQ = filterState.tag.trim().toLowerCase();
    const textQ = filterState.search.trim().toLowerCase();

    let visibleCount = 0;
    const sorted = [...rowMeta];

    if (filterState.sort === "rating_asc") {
      sorted.sort((a, b) => (a.rating ?? 99999) - (b.rating ?? 99999));
    } else if (filterState.sort === "rating_desc") {
      sorted.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    } else if (filterState.sort === "solved_desc") {
      sorted.sort((a, b) => b.solvedCount - a.solvedCount);
    } else {
      sorted.sort((a, b) => a.originalIndex - b.originalIndex);
    }

    const needsReorder = filterState.sort !== "default" || appliedSort !== "default";
    for (const r of sorted) {
      if (needsReorder) {
        tbody.appendChild(r.tr);
      }
      let show = true;
      if (minR !== null && (r.rating === null || r.rating < minR)) show = false;
      if (maxR !== null && (r.rating === null || r.rating > maxR)) show = false;
      if (tagQ && !r.tags.some((t) => t.includes(tagQ))) show = false;
      const compactId = `${r.contestId}${r.index}`.toLowerCase();
      if (
        textQ &&
        !r.name.toLowerCase().includes(textQ) &&
        !r.key.toLowerCase().includes(textQ) &&
        !compactId.includes(textQ)
      ) {
        show = false;
      }

      if (filterState.status === "solved" && !r.isSolved) show = false;
      else if (filterState.status === "unsolved" && r.isSolved) show = false;
      else if (filterState.status === "attempted" && !r.isAttempted) show = false;
      else if (filterState.status === "bookmarked" && !currentSettings.bookmarks[r.key]) show = false;
      else if (filterState.status.startsWith("list:")) {
        const listName = filterState.status.slice(5);
        const bm = currentSettings.bookmarks[r.key];
        if (!bm || !(bm.lists || []).includes(listName)) show = false;
      }

      r.tr.style.display = show ? "" : "none";
      if (show) visibleCount += 1;
    }
    appliedSort = filterState.sort;

    const countEl = bar.querySelector("#cfn-ps-visible-count");
    if (countEl) {
      countEl.textContent = `${visibleCount} / ${rowMeta.length} visible${activeHandle ? ` · Status synced for ${activeHandle}` : ""}`;
    }
  }

  function renderDrawer() {
    if (!drawerOpen) return "";
    if (drawerOpen === "recommended") {
      if (liveGuardState === "checking") {
        return `<div class="cfn-empty" style="margin-top:12px">Checking live round status...</div>`;
      }
      if (liveRoundActive) {
        return `<div class="cfn-empty" style="margin-top:12px">Live-Contest Guard is active: weak-tag recommendations are paused while a Codeforces round is running.</div>`;
      }
      if (liveGuardState === "error") {
        return `<div class="cfn-empty" style="margin-top:12px">Live-Contest Guard: unable to verify active contests; weak-tag recommendations paused.</div>`;
      }
      if (!activeHandle) {
        return `<div class="cfn-empty" style="margin-top:12px">Set your Codeforces handle in the floating NEXUS panel or Settings to generate weak-tag recommendations.</div>`;
      }
      if (recsStatus === "loading") {
        return `<div class="cfn-empty" style="margin-top:12px">Syncing problemset &amp; weak-tag recommendations...</div>`;
      }
      if (recsStatus === "error") {
        return `<div class="cfn-empty" style="margin-top:12px;color:var(--cfn-danger)">${escapeHtml(recsError || "Could not load recommendations right now.")}</div>`;
      }
      if (recommendations.length === 0) {
        return `<div class="cfn-empty" style="margin-top:12px">No unsolved weak-tag recommendations matched your rating range.</div>`;
      }
      return `
        <div style="margin-top:12px;border-top:1px solid var(--cfn-border);padding-top:12px;overflow-x:auto">
          <div class="cfn-kpi-label" style="margin-bottom:8px">Weak-Tag Recommendations for ${escapeHtml(activeHandle)}</div>
          <table class="cfn-table">
            <thead><tr><th>Problem</th><th>Rating</th><th>Weak Tags</th><th>Status</th></tr></thead>
            <tbody>
              ${recommendations
                .slice(0, 8)
                .map(
                  (p) => `
                  <tr>
                    <td><a href="${safeCodeforcesUrl(p.url)}"><span class="cfn-mono">${escapeHtml(p.contestId ? `${p.contestId}${p.index}` : p.index)}</span> · ${escapeHtml(p.name)}</a></td>
                    <td class="cfn-mono">${p.rating ?? "—"}</td>
                    <td>${p.matchedWeakTags.map((t) => `<span class="cfn-pill">${escapeHtml(t)}</span>`).join(" ")}</td>
                    <td>${p.previouslyAttempted ? `<span class="cfn-pill cfn-pill-tried">Attempted</span>` : `<span class="cfn-pill cfn-pill-ok">Target</span>`}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    if (drawerOpen === "lists") {
      const bmEntries = Object.values(currentSettings.bookmarks || {});
      return `
        <div style="margin-top:12px;border-top:1px solid var(--cfn-border);padding-top:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <div class="cfn-kpi-label">Personal Problem Lists & Bookmarks (${bmEntries.length} saved)</div>
            <form id="cfn-ps-new-list-form" class="cfn-toolbar">
              <input class="cfn-input" id="cfn-ps-new-list-input" type="text" placeholder="New list name..." style="width:160px" />
              <button class="cfn-btn cfn-btn-sm" type="submit">Add List</button>
            </form>
          </div>
          ${
            bmEntries.length > 0
              ? `<table class="cfn-table">
                  <thead><tr><th>Problem</th><th>Rating</th><th>Lists</th><th></th></tr></thead>
                  <tbody>
                    ${bmEntries
                      .slice(0, 20)
                      .map(
                        (bm) => {
                          const cid = Number.isInteger(Number(bm.contestId)) ? Number(bm.contestId) : null;
                          const idx = typeof bm.index === "string" ? bm.index : "";
                          const href = cid && idx ? `https://codeforces.com/problemset/problem/${cid}/${encodeURIComponent(idx)}` : "https://codeforces.com/problemset";
                          return `
                        <tr>
                          <td><a href="${safeCodeforcesUrl(href)}"><span class="cfn-mono">${escapeHtml(bm.contestId)}${escapeHtml(bm.index)}</span> · ${escapeHtml(bm.name)}</a></td>
                          <td class="cfn-mono">${escapeHtml(bm.rating ?? "—")}</td>
                          <td>${(bm.lists || []).map((l) => `<span class="cfn-pill">${escapeHtml(l)}</span>`).join(" ") || "Saved"}</td>
                          <td><button class="cfn-btn cfn-btn-sm cfn-btn-ghost" data-cfn-rm-bm="${escapeHtml(bm.key)}" type="button">Remove</button></td>
                        </tr>`;
                        }
                      )
                      .join("")}
                  </tbody>
                </table>`
              : `<div class="cfn-empty">Click ☆ on any problem row to bookmark it into a personal list.</div>`
          }
        </div>
      `;
    }

    if (drawerOpen === "distribution") {
      const pageBuckets = new Map();
      for (const r of rowMeta) {
        const label = r.rating ? String(r.rating) : "Unrated";
        pageBuckets.set(label, (pageBuckets.get(label) || 0) + 1);
      }
      const userBuckets = userAnalysis?.difficultyStats?.buckets || [];
      return `
        <div style="margin-top:12px;border-top:1px solid var(--cfn-border);padding-top:12px">
          <div class="cfn-kpi-label" style="margin-bottom:6px">Current Page Difficulty Spread</div>
          <div class="cfn-toolbar" style="margin-bottom:10px">
            ${Array.from(pageBuckets.entries())
              .sort((a, b) => Number(a[0]) - Number(b[0]))
              .map(([r, c]) => `<span class="cfn-pill cfn-mono">${escapeHtml(r)}: <strong>${c}</strong></span>`)
              .join("")}
          </div>
          ${
            userBuckets.length > 0
              ? `<div class="cfn-kpi-label" style="margin-bottom:6px">${escapeHtml(activeHandle)} Solved Distribution (${userAnalysis.submissionsSummary.uniqueSolvedCount} unique)</div>
                 <div class="cfn-toolbar">${userBuckets.map((b) => `<span class="cfn-pill cfn-pill-ok cfn-mono">${escapeHtml(b.label)}: <strong>${b.count}</strong></span>`).join("")}</div>`
              : ""
          }
        </div>
      `;
    }
    return "";
  }

  bar.innerHTML = `
    <div id="cfn-ps-header"></div>
    <div class="cfn-toolbar">
      <input class="cfn-input" id="cfn-ps-search" type="search" placeholder="Search ID or name..." style="width:165px" />
      <input class="cfn-input cfn-mono" id="cfn-ps-min" type="number" step="100" min="800" max="3500" placeholder="Min rating" style="width:120px" />
      <input class="cfn-input cfn-mono" id="cfn-ps-max" type="number" step="100" min="800" max="3500" placeholder="Max rating" style="width:120px" />
      <input class="cfn-input" id="cfn-ps-tag" type="text" placeholder="Filter tag (e.g. dp)..." style="width:155px" />
      <select class="cfn-select" id="cfn-ps-status"></select>
      <select class="cfn-select" id="cfn-ps-sort">
        <option value="default">Default Order</option>
        <option value="rating_asc">Rating ↑</option>
        <option value="rating_desc">Rating ↓</option>
        <option value="solved_desc">Most Solved ↓</option>
      </select>
      <button class="cfn-btn cfn-btn-sm cfn-btn-ghost" id="cfn-ps-reset" type="button">Reset</button>
    </div>
    <div id="cfn-ps-drawer"></div>
  `;

  const headerMount = bar.querySelector("#cfn-ps-header");
  const drawerMount = bar.querySelector("#cfn-ps-drawer");

  function syncStatusOptions() {
    const listOptions = (currentSettings.problemLists || [])
      .map(
        (l) =>
          `<option value="list:${escapeHtml(l)}" ${filterState.status === `list:${l}` ? "selected" : ""}>List: ${escapeHtml(l)}</option>`
      )
      .join("");
    const statusSel = bar.querySelector("#cfn-ps-status");
    if (!statusSel) return;
    statusSel.innerHTML = `
      <option value="all" ${filterState.status === "all" ? "selected" : ""}>All Problems</option>
      <option value="unsolved" ${filterState.status === "unsolved" ? "selected" : ""}>Unsolved Only</option>
      <option value="solved" ${filterState.status === "solved" ? "selected" : ""}>Solved Only</option>
      <option value="attempted" ${filterState.status === "attempted" ? "selected" : ""}>Attempted Unsolved</option>
      <option value="bookmarked" ${filterState.status === "bookmarked" ? "selected" : ""}>Bookmarked</option>
      ${listOptions}
    `;
  }

  function renderHeader() {
    const visibleNow = rowMeta.filter((r) => r.tr.style.display !== "none").length;
    headerMount.innerHTML = `
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">CF NEXUS · Problemset Explorer</h2>
          <p class="cfn-subtitle" id="cfn-ps-visible-count">${visibleNow} / ${rowMeta.length} visible${activeHandle ? ` · Status synced for ${escapeHtml(activeHandle)}` : ""}</p>
        </div>
        <div class="cfn-toolbar">
          <button class="cfn-btn cfn-btn-sm ${drawerOpen === "recommended" ? "cfn-btn-primary" : ""}" data-cfn-drawer="recommended" type="button">Recommended</button>
          <button class="cfn-btn cfn-btn-sm ${drawerOpen === "lists" ? "cfn-btn-primary" : ""}" data-cfn-drawer="lists" type="button">Lists (${Object.keys(currentSettings.bookmarks || {}).length})</button>
          <button class="cfn-btn cfn-btn-sm ${drawerOpen === "distribution" ? "cfn-btn-primary" : ""}" data-cfn-drawer="distribution" type="button">Difficulty Stats</button>
        </div>
      </div>
    `;
    for (const btn of headerMount.querySelectorAll("[data-cfn-drawer]")) {
      btn.addEventListener("click", () => {
        const target = btn.dataset.cfnDrawer;
        drawerOpen = drawerOpen === target ? "" : target;
        renderHeader();
        renderDrawerSection({ preserveListInput: false });
      });
    }
  }

  function renderDrawerSection({ preserveListInput = true } = {}) {
    const listInp = drawerMount.querySelector("#cfn-ps-new-list-input");
    if (preserveListInput && listInp && document.activeElement === listInp) {
      return;
    }
    drawerMount.innerHTML = renderDrawer();

    drawerMount.querySelector("#cfn-ps-new-list-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = drawerMount.querySelector("#cfn-ps-new-list-input")?.value?.trim();
      if (!val) return;
      currentSettings = await updateSettings((latest) => ({
        ...latest,
        problemLists: Array.from(new Set([...(latest.problemLists || []), val])),
      }));
      syncStatusOptions();
      renderDrawerSection({ preserveListInput: false });
    });

    for (const rm of drawerMount.querySelectorAll("[data-cfn-rm-bm]")) {
      rm.addEventListener("click", async () => {
        const k = rm.dataset.cfnRmBm;
        currentSettings = await updateSettings((latest) => {
          const nextBm = { ...(latest.bookmarks || {}) };
          delete nextBm[k];
          return { ...latest, bookmarks: nextBm };
        });
        refreshRowMarkers();
        renderHeader();
        renderDrawerSection({ preserveListInput: false });
        applyFilterAndSort();
      });
    }
  }

  function renderBar() {
    syncStatusOptions();
    renderHeader();
    renderDrawerSection({ preserveListInput: true });
  }

  syncStatusOptions();

  bar.querySelector("#cfn-ps-search")?.addEventListener("input", (e) => {
    filterState.search = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-min")?.addEventListener("input", (e) => {
    filterState.minRating = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-max")?.addEventListener("input", (e) => {
    filterState.maxRating = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-tag")?.addEventListener("input", (e) => {
    filterState.tag = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-status")?.addEventListener("change", (e) => {
    filterState.status = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-sort")?.addEventListener("change", (e) => {
    filterState.sort = e.target.value;
    applyFilterAndSort();
  });
  bar.querySelector("#cfn-ps-reset")?.addEventListener("click", () => {
    filterState.minRating = "";
    filterState.maxRating = "";
    filterState.tag = "";
    filterState.search = "";
    filterState.status = "all";
    filterState.sort = "default";
    bar.querySelector("#cfn-ps-search").value = "";
    bar.querySelector("#cfn-ps-min").value = "";
    bar.querySelector("#cfn-ps-max").value = "";
    bar.querySelector("#cfn-ps-tag").value = "";
    bar.querySelector("#cfn-ps-status").value = "all";
    bar.querySelector("#cfn-ps-sort").value = "default";
    applyFilterAndSort();
  });

  // Row bookmark click handlers
  for (const r of rowMeta) {
    r.bmBtn.addEventListener("click", async () => {
      currentSettings = await updateSettings((latest) => {
        const nextBm = { ...(latest.bookmarks || {}) };
        if (nextBm[r.key]) {
          delete nextBm[r.key];
        } else {
          const defaultList = latest.problemLists?.[0] || "To Upsolve";
          nextBm[r.key] = {
            key: r.key,
            contestId: r.contestId,
            index: r.index,
            name: r.name,
            rating: r.rating,
            tags: r.tags,
            lists: [defaultList],
            savedAt: Date.now(),
          };
        }
        return { ...latest, bookmarks: nextBm };
      });
      refreshRowMarkers();
      renderHeader();
      if (drawerOpen === "lists") renderDrawerSection({ preserveListInput: true });
    });
  }

  refreshRowMarkers();
  renderBar();
  applyFilterAndSort();

  // Fetch live contest guard status + user solved/attempted status asynchronously without blocking table
  if (currentSettings.enhancements?.liveContestGuard !== false) {
    try {
      const contestRes = await sendBackground("CFN_GET_CONTEST_LIST", { gym: false });
      liveRoundActive = Boolean(isContestLiveNow(contestRes.data || []));
      liveGuardState = liveRoundActive ? "live" : "clear";
    } catch {
      liveRoundActive = false;
      liveGuardState = "error";
    }
    if (drawerOpen === "recommended") renderDrawerSection();
  }

  if (activeHandle) {
    try {
      const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: activeHandle });
      userAnalysis = analyzeProfile(bundle);
      solvedSet = userAnalysis.solvedKeySet;
      attemptedSet = userAnalysis.attemptedUnsolvedKeySet;
      refreshRowMarkers();
      applyFilterAndSort();

      if (liveGuardState === "clear") {
        const ps = await sendBackground("CFN_GET_PROBLEMSET");
        recommendations = recommendProblems({
          problemset: ps.data,
          analytics: userAnalysis,
          limit: 10,
        });
      }
      recsStatus = "ready";
      if (drawerOpen) renderDrawerSection();
    } catch (err) {
      recsStatus = "error";
      recsError = err?.message || "Failed to load recommendations.";
      if (drawerOpen) renderDrawerSection();
    }
  }
}
