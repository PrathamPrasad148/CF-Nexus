import { analyzeProfile } from "../shared/analytics.js";
import { isValidHandleSyntax } from "../shared/api.js";
import { renderContestCalendar } from "../shared/calendar.js";
import { updateSettings } from "../shared/storage.js";
import {
  detectLoggedInHandle,
  escapeHtml,
  formatSigned,
  getSharedTooltip,
  sendBackground,
} from "./bridge.js";

const CONTEST_BAR_ID = "cfn-contest-bar";

function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function getRowHandles(tr) {
  return Array.from(tr.querySelectorAll('a[href^="/profile/"]')).map((a) =>
    a.textContent.trim().toLowerCase()
  );
}

async function enhanceContestsListPage({ settings, pageContent }) {
  const bar = document.createElement("section");
  bar.id = CONTEST_BAR_ID;
  bar.className = "cfn-card";
  pageContent.prepend(bar);

  bar.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading official contest schedule & countdowns...</span></div>`;

  try {
    const res = await sendBackground("CFN_GET_CONTEST_LIST", { gym: false });
    const allContests = res.data || [];
    const activeOrUpcoming = allContests
      .filter((c) => c.phase === "CODING" || c.phase === "BEFORE")
      .sort((a, b) => (a.startTimeSeconds || 0) - (b.startTimeSeconds || 0))
      .slice(0, 4);

    if (activeOrUpcoming.length === 0) {
      bar.innerHTML = `
        <div class="cfn-card-header" style="margin-bottom:0">
          <div>
            <div class="cfn-title">CF NEXUS · Contests</div>
            <div class="cfn-subtitle">No active or upcoming Codeforces rounds listed currently.</div>
          </div>
          <a class="cfn-btn cfn-btn-sm" href="https://codeforces.com/calendar">Open Calendar</a>
        </div>`;
      return;
    }

    let calendarExpanded = false;
    let userSubmissions = [];
    let calReqSeq = 0;
    const activeHandle = settings.handle || detectLoggedInHandle();

    async function toggleCalendarDrawer() {
      calendarExpanded = !calendarExpanded;
      const reqSeq = (calReqSeq += 1);
      renderCountdowns();
      if (calendarExpanded) {
        const calMount = bar.querySelector("#cfn-contests-calendar-mount");
        if (activeHandle && userSubmissions.length === 0) {
          if (calMount) {
            calMount.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading calendar &amp; user activity...</span></div>`;
          }
          try {
            const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: activeHandle });
            userSubmissions = bundle.submissions || [];
          } catch {
            userSubmissions = [];
          }
        }
        if (!calendarExpanded || reqSeq !== calReqSeq || !document.body.contains(bar)) return;
        const mountNow = bar.querySelector("#cfn-contests-calendar-mount");
        if (mountNow) {
          renderContestCalendar(mountNow, {
            contests: allContests,
            submissions: userSubmissions,
            tooltipEl: getSharedTooltip(),
          });
        }
      }
    }

    function tickCountdowns() {
      const currSec = Math.floor(Date.now() / 1000);
      for (const c of activeOrUpcoming) {
        const el = bar.querySelector(`[data-cfn-cd="${c.id}"]`);
        if (!el) continue;
        const start = c.startTimeSeconds || currSec;
        const end = start + (c.durationSeconds || 7200);
        const isCoding = c.phase === "CODING" || (currSec >= start && currSec < end);
        const remaining = isCoding ? end - currSec : start - currSec;
        el.textContent = formatCountdown(remaining);
      }
    }

    function renderCountdowns() {
      const currSec = Math.floor(Date.now() / 1000);
      bar.innerHTML = `
        <div class="cfn-card-header">
          <div>
            <h2 class="cfn-title">CF NEXUS · Live Contest Countdowns</h2>
            <p class="cfn-subtitle">Synced from official Codeforces contest.list</p>
          </div>
          <div class="cfn-toolbar">
            <button class="cfn-btn cfn-btn-sm ${calendarExpanded ? "cfn-btn-primary" : ""}" id="cfn-contests-cal-toggle" type="button">${calendarExpanded ? "Hide Calendar" : "Contest Calendar"}</button>
            <a class="cfn-btn cfn-btn-sm" href="https://codeforces.com/calendar">/calendar</a>
          </div>
        </div>
        <div class="cfn-kpi-grid" style="margin-bottom:${calendarExpanded ? "14px" : "0"}">
          ${activeOrUpcoming
            .map((c) => {
              const start = c.startTimeSeconds || currSec;
              const end = start + (c.durationSeconds || 7200);
              const isCoding = c.phase === "CODING" || (currSec >= start && currSec < end);
              const remaining = isCoding ? end - currSec : start - currSec;
              return `
                <div class="cfn-kpi">
                  <div class="cfn-kpi-label">${isCoding ? "Running · Ends In" : "Starts In"}</div>
                  <div class="cfn-kpi-value cfn-mono ${isCoding ? "cfn-pos" : ""}" data-cfn-cd="${c.id}">${formatCountdown(remaining)}</div>
                  <div class="cfn-kpi-sub"><a href="https://codeforces.com/contest/${c.id}">${escapeHtml(c.name)}</a></div>
                </div>
              `;
            })
            .join("")}
        </div>
        ${calendarExpanded ? `<div id="cfn-contests-calendar-mount" style="border-top:1px solid var(--cfn-border);padding-top:14px"></div>` : ""}
      `;
      bar.querySelector("#cfn-contests-cal-toggle")?.addEventListener("click", toggleCalendarDrawer);
    }

    renderCountdowns();
    const listTimer = setInterval(() => {
      if (document.body.contains(bar)) {
        tickCountdowns();
      } else {
        clearInterval(listTimer);
      }
    }, 1000);
  } catch (err) {
    bar.innerHTML = `<div class="cfn-subtitle" style="color:var(--cfn-danger)">CF NEXUS Contest Countdown error: ${escapeHtml(err.message)}</div>`;
  }
}

async function enhanceCalendarPage({ settings, pageContent }) {
  const bar = document.createElement("section");
  bar.id = CONTEST_BAR_ID;
  bar.className = "cfn-card";
  pageContent.prepend(bar);

  const nativeCal = pageContent.querySelector(".CalendarPage_calendar");
  const activeHandle = settings.handle || detectLoggedInHandle();
  bar.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading Codeforces contest calendar...</span></div>`;

  let contests = [];
  let submissions = [];
  let showNative = false;

  const [contestRes, bundleRes] = await Promise.allSettled([
    sendBackground("CFN_GET_CONTEST_LIST", { gym: false }),
    activeHandle ? sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: activeHandle }) : Promise.resolve(null),
  ]);

  if (contestRes.status !== "fulfilled") {
    bar.innerHTML = `<div class="cfn-subtitle" style="color:var(--cfn-danger)">CF NEXUS Calendar error: ${escapeHtml(contestRes.reason?.message || "Failed to load contests.")}</div>`;
    return;
  }
  contests = contestRes.value.data || [];
  if (bundleRes.status === "fulfilled" && bundleRes.value) {
    submissions = bundleRes.value.submissions || [];
  }

  function renderCalShell() {
    if (nativeCal) {
      nativeCal.style.display = showNative ? "" : "none";
    }
    bar.innerHTML = `
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">CF NEXUS · Contest & Problem Activity Calendar</h2>
          <p class="cfn-subtitle">Official Codeforces schedule${activeHandle ? ` + solved activity for ${escapeHtml(activeHandle)}` : ""}</p>
        </div>
        ${
          nativeCal
            ? `<button class="cfn-btn cfn-btn-sm" id="cfn-cal-native-toggle" type="button">${showNative ? "Hide Embedded Google Calendar" : "Show Embedded Google Calendar"}</button>`
            : ""
        }
      </div>
      <div id="cfn-calendar-mount"></div>
    `;
    bar.querySelector("#cfn-cal-native-toggle")?.addEventListener("click", () => {
      showNative = !showNative;
      renderCalShell();
    });
    renderContestCalendar(bar.querySelector("#cfn-calendar-mount"), {
      contests,
      submissions,
      tooltipEl: getSharedTooltip(),
    });
  }

  renderCalShell();
}

async function enhanceStandingsPage({ route, settings, pageContent }) {
  const datatable = pageContent.querySelector(".datatable") || pageContent.querySelector("table.standings");
  if (!datatable) return;

  let currentSettings = { ...settings };
  const myHandle = (currentSettings.handle || detectLoggedInHandle()).toLowerCase();
  let showOnlyTracked = false;
  let friendError = "";

  const bar = document.createElement("section");
  bar.id = CONTEST_BAR_ID;
  bar.className = "cfn-card";
  datatable.parentNode.insertBefore(bar, datatable);

  const standingsTable = pageContent.querySelector("table.standings");
  const rows = standingsTable ? Array.from(standingsTable.querySelectorAll("tr")) : [];

  function applyRowHighlights() {
    const friendsSet = new Set((currentSettings.trackedFriends || []).map((h) => h.toLowerCase()));
    const trackedRows = [];

    for (const tr of rows) {
      if (tr.querySelector("th") || tr.classList.contains("standingsStatisticsRow")) continue;
      tr.classList.remove("cfn-standings-me", "cfn-standings-friend");
      const handles = getRowHandles(tr);
      const isMe = Boolean(myHandle) && handles.includes(myHandle);
      const isFriend = !isMe && handles.some((h) => friendsSet.has(h));

      if (isMe) tr.classList.add("cfn-standings-me");
      else if (isFriend) tr.classList.add("cfn-standings-friend");

      if (isMe || isFriend) {
        const rankCell = tr.cells[0]?.textContent?.trim() || "—";
        const nameCell = tr.cells[1]?.textContent?.trim() || handles[0] || "—";
        const scoreCell = tr.cells[2]?.textContent?.trim() || "—";
        trackedRows.push({ name: nameCell, rank: rankCell, score: scoreCell, isMe });
      }

      if (showOnlyTracked) {
        tr.style.display = isMe || isFriend ? "" : "none";
      } else {
        tr.style.display = "";
      }
    }
    return trackedRows;
  }

  function render() {
    const trackedRows = applyRowHighlights();
    const friendsChips = (currentSettings.trackedFriends || [])
      .map(
        (f) =>
          `<span class="cfn-pill">${escapeHtml(f)} <button type="button" class="cfn-btn-raw" data-cfn-rm-friend="${escapeHtml(f)}" style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px" title="Remove friend">×</button></span>`
      )
      .join(" ");

    const summaryHtml =
      trackedRows.length > 0
        ? `<div class="cfn-toolbar" style="margin-top:8px">${trackedRows
            .map(
              (r) =>
                `<span class="cfn-pill ${r.isMe ? "cfn-pill-ok" : ""} cfn-mono">#${escapeHtml(r.rank)} ${escapeHtml(r.name)} (${escapeHtml(r.score)})</span>`
            )
            .join("")}</div>`
        : `<div class="cfn-help" style="margin-top:6px">No tracked handles found on the visible standings page.</div>`;

    bar.innerHTML = `
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">CF NEXUS · Standings Tracker (Contest #${route.contestId})</h2>
          <p class="cfn-subtitle">${myHandle ? `Highlighting ${escapeHtml(myHandle)} and ${currentSettings.trackedFriends.length} tracked friend(s)` : "Set your handle or add friends to highlight standings rows"}</p>
        </div>
        <div class="cfn-toolbar">
          <button class="cfn-btn cfn-btn-sm ${showOnlyTracked ? "cfn-btn-primary" : ""}" id="cfn-st-toggle-only" type="button">${showOnlyTracked ? "Show All Rows" : "Tracked Only"}</button>
        </div>
      </div>

      <form id="cfn-st-friend-form" class="cfn-toolbar">
        <input class="cfn-input" id="cfn-st-friend-input" type="text" placeholder="Track friend handle..." style="width:185px" />
        <button class="cfn-btn cfn-btn-sm" type="submit">Add Friend</button>
        ${friendsChips}
      </form>
      ${friendError ? `<div id="cfn-st-friend-err" style="font-size:11.5px;color:var(--cfn-danger);margin-top:6px">${escapeHtml(friendError)}</div>` : ""}
      ${summaryHtml}
    `;

    bar.querySelector("#cfn-st-toggle-only")?.addEventListener("click", () => {
      showOnlyTracked = !showOnlyTracked;
      render();
    });

    bar.querySelector("#cfn-st-friend-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = bar.querySelector("#cfn-st-friend-input")?.value?.trim();
      if (!val) return;
      if (!isValidHandleSyntax(val)) {
        friendError = `Invalid Codeforces handle: "${val}".`;
        render();
        return;
      }
      friendError = "";
      currentSettings = await updateSettings((latest) => {
        const existing = latest.trackedFriends || [];
        const alreadyTracked = existing.some((f) => f.toLowerCase() === val.toLowerCase());
        const nextFriends = alreadyTracked ? existing : [...existing, val];
        return { ...latest, trackedFriends: nextFriends };
      });
      render();
    });

    for (const rm of bar.querySelectorAll("[data-cfn-rm-friend]")) {
      rm.addEventListener("click", async () => {
        const target = rm.dataset.cfnRmFriend.toLowerCase();
        friendError = "";
        currentSettings = await updateSettings((latest) => ({
          ...latest,
          trackedFriends: (latest.trackedFriends || []).filter((f) => f.toLowerCase() !== target),
        }));
        render();
      });
    }
  }

  render();
}

async function enhanceSingleContestPage({ route, settings, pageContent }) {
  const bar = document.createElement("section");
  bar.id = CONTEST_BAR_ID;
  bar.className = "cfn-card";
  pageContent.prepend(bar);

  const activeHandle = settings.handle || detectLoggedInHandle();
  bar.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:var(--cfn-text-muted)"><span class="cfn-spinner"></span><span>Loading contest analytics for #${route.contestId}...</span></div>`;

  let contestMeta = null;
  let perfHtml = `<div class="cfn-help">Configure your handle in CF NEXUS to view contest rating & submission performance.</div>`;

  try {
    const contestRes = await sendBackground("CFN_GET_CONTEST_LIST", {
      gym: route.source === "gym",
    });
    contestMeta = (contestRes.data || []).find((c) => c.id === route.contestId) || null;
  } catch {
    contestMeta = null;
  }

  if (activeHandle) {
    try {
      const bundle = await sendBackground("CFN_GET_PROFILE_BUNDLE", { handle: activeHandle });
      const analysis = analyzeProfile(bundle);
      const ratingEntry = analysis.contestSummary.history.find(
        (r) => r.contestId === route.contestId
      );
      const contestSubs = (bundle.submissions || []).filter((s) => {
        const cid = s.p ? s.p.c : s.problem?.contestId;
        return cid === route.contestId;
      });
      const okSubs = contestSubs.filter((s) => (s.v || s.verdict) === "OK");
      const solvedIndices = Array.from(
        new Set(okSubs.map((s) => (s.p ? s.p.i : s.problem?.index)).filter(Boolean))
      ).sort();

      const delta = ratingEntry ? ratingEntry.newRating - ratingEntry.oldRating : null;
      perfHtml = `
        <div class="cfn-kpi-grid" style="margin-bottom:0">
          <div class="cfn-kpi">
            <div class="cfn-kpi-label">Contest Rank</div>
            <div class="cfn-kpi-value">${ratingEntry ? `#${ratingEntry.rank}` : "—"}</div>
            <div class="cfn-kpi-sub">${ratingEntry ? `${ratingEntry.oldRating} → ${ratingEntry.newRating}` : "Unrated / Not participated"}</div>
          </div>
          <div class="cfn-kpi">
            <div class="cfn-kpi-label">Rating Delta</div>
            <div class="cfn-kpi-value ${delta !== null ? (delta >= 0 ? "cfn-pos" : "cfn-neg") : ""}">${delta !== null ? formatSigned(delta) : "—"}</div>
            <div class="cfn-kpi-sub">${escapeHtml(activeHandle)}</div>
          </div>
          <div class="cfn-kpi">
            <div class="cfn-kpi-label">Contest Submissions</div>
            <div class="cfn-kpi-value">${contestSubs.length}</div>
            <div class="cfn-kpi-sub">${okSubs.length} accepted submissions</div>
          </div>
          <div class="cfn-kpi">
            <div class="cfn-kpi-label">Solved Problems</div>
            <div class="cfn-kpi-value">${solvedIndices.length}</div>
            <div class="cfn-kpi-sub">${solvedIndices.join(", ") || "None recorded"}</div>
          </div>
        </div>
      `;
    } catch {
      perfHtml = `<div class="cfn-help">Could not load user submissions for this contest right now.</div>`;
    }
  }

  function getMetaCountdownText() {
    if (!contestMeta?.startTimeSeconds) return "";
    const nowSec = Math.floor(Date.now() / 1000);
    const endSec = contestMeta.startTimeSeconds + (contestMeta.durationSeconds || 7200);
    if (contestMeta.phase === "BEFORE" && contestMeta.startTimeSeconds > nowSec) {
      return `Starts in ${formatCountdown(contestMeta.startTimeSeconds - nowSec)}`;
    }
    if (contestMeta.phase === "CODING" && endSec > nowSec) {
      return `Ends in ${formatCountdown(endSec - nowSec)}`;
    }
    return contestMeta?.phase || "CONTEST";
  }

  function renderMeta() {
    const cdText = getMetaCountdownText();
    const isTimerPhase =
      contestMeta?.startTimeSeconds &&
      (contestMeta.phase === "BEFORE" || contestMeta.phase === "CODING");
    const countdownHtml = cdText
      ? `<span id="cfn-single-contest-cd" class="${isTimerPhase ? "cfn-badge" : "cfn-pill"} cfn-mono">${escapeHtml(cdText)}</span>`
      : "";

    bar.innerHTML = `
      <div class="cfn-card-header">
        <div>
          <h2 class="cfn-title">CF NEXUS · ${escapeHtml(contestMeta?.name || `Contest #${route.contestId}`)}</h2>
          <p class="cfn-subtitle">Performance analysis & live round status</p>
        </div>
        <div class="cfn-toolbar">
          ${countdownHtml}
          <a class="cfn-btn cfn-btn-sm" href="https://codeforces.com/${encodeURIComponent(route.source)}/${route.contestId}/standings">Standings</a>
        </div>
      </div>
      ${perfHtml}
    `;
  }

  renderMeta();
  if (contestMeta && (contestMeta.phase === "BEFORE" || contestMeta.phase === "CODING")) {
    const metaTimer = setInterval(() => {
      if (document.body.contains(bar)) {
        const cdEl = bar.querySelector("#cfn-single-contest-cd");
        if (cdEl) cdEl.textContent = getMetaCountdownText();
      } else {
        clearInterval(metaTimer);
      }
    }, 1000);
  }
}

export async function mountContestEnhancer({ route, settings }) {
  if (!settings.enhancements.contestEnhancements) return;
  if (document.getElementById(CONTEST_BAR_ID)) return;

  const pageContent = document.getElementById("pageContent");
  if (!pageContent) return;

  if (route.page === "contests") {
    await enhanceContestsListPage({ settings, pageContent });
  } else if (route.page === "calendar") {
    await enhanceCalendarPage({ settings, pageContent });
  } else if (route.page === "standings") {
    await enhanceStandingsPage({ route, settings, pageContent });
  } else if (route.page === "contest") {
    await enhanceSingleContestPage({ route, settings, pageContent });
  }
}
