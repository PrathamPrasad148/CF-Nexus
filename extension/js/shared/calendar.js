import { getProblemKey, normalizeSubmission } from "./analytics.js";
import { positionTooltip } from "./charts.js";
import {
  formatLocalDateKey,
  parseDateKey,
  toLocalDateKeyFromUnix,
} from "./streak.js";

export const CALENDAR_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export const CALENDAR_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatClockTime(unixSeconds) {
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(seconds) {
  const totalMin = Math.max(0, Math.round((seconds || 0) / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatCalendarFullDate(dateKey) {
  const d = parseDateKey(dateKey);
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatCompactSolveLabel(count) {
  if (!count || count <= 0) return "0 AC";
  return `${count} AC`;
}

/**
 * Pure calendar grid & event model builder for Codeforces contests and daily solving activity.
 */
export function buildCalendarModel({
  contests = [],
  submissions = [],
  year,
  month,
  filter = "all",
  todayDate = new Date(),
} = {}) {
  const todayKey = formatLocalDateKey(todayDate);
  const safeYear = Number.isInteger(year) ? year : todayDate.getFullYear();
  const safeMonth = Number.isInteger(month) && month >= 0 && month <= 11 ? month : todayDate.getMonth();

  const contestsByDate = new Map();
  const yearSet = new Set([todayDate.getFullYear() - 1, todayDate.getFullYear(), todayDate.getFullYear() + 1, safeYear]);

  for (const c of Array.isArray(contests) ? contests : []) {
    if (!c || typeof c.startTimeSeconds !== "number") continue;
    const d = new Date(c.startTimeSeconds * 1000);
    const dk = formatLocalDateKey(d);
    yearSet.add(d.getFullYear());
    if (!contestsByDate.has(dk)) contestsByDate.set(dk, []);
    contestsByDate.get(dk).push({
      id: c.id,
      name: c.name || `Contest #${c.id}`,
      phase: c.phase || "FINISHED",
      type: c.type || "CF",
      startTimeSeconds: c.startTimeSeconds,
      durationSeconds: c.durationSeconds || 7200,
      timeText: formatClockTime(c.startTimeSeconds),
      durationText: formatDuration(c.durationSeconds || 7200),
      url: `https://codeforces.com/contest/${c.id}`,
    });
  }
  for (const list of contestsByDate.values()) {
    list.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
  }

  const activityByDate = new Map();
  for (const raw of Array.isArray(submissions) ? submissions : []) {
    const sub = normalizeSubmission(raw);
    if (!sub || typeof sub.creationTimeSeconds !== "number") continue;
    const dk = toLocalDateKeyFromUnix(sub.creationTimeSeconds);
    yearSet.add(Number.parseInt(dk.slice(0, 4), 10));
    if (!activityByDate.has(dk)) {
      activityByDate.set(dk, { uniqueKeys: new Set(), acceptedSubmissions: 0, totalSubmissions: 0 });
    }
    const bucket = activityByDate.get(dk);
    bucket.totalSubmissions += 1;
    if (sub.verdict === "OK") {
      bucket.acceptedSubmissions += 1;
      bucket.uniqueKeys.add(getProblemKey(sub.problem));
    }
  }

  const firstOfMonth = new Date(safeYear, safeMonth, 1, 12, 0, 0, 0);
  const startWeekday = firstOfMonth.getDay();
  const gridStart = new Date(safeYear, safeMonth, 1 - startWeekday, 12, 0, 0, 0);

  const cells = [];
  let monthContestCount = 0;
  let monthActiveDays = 0;
  let monthSolvedCount = 0;

  for (let i = 0; i < 42; i += 1) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i, 12, 0, 0, 0);
    const dk = formatLocalDateKey(d);
    const isCurrentMonth = d.getMonth() === safeMonth && d.getFullYear() === safeYear;
    const prevMonthDt = new Date(safeYear, safeMonth - 1, 1, 12, 0, 0, 0);
    const isPrevMonth =
      d.getFullYear() === prevMonthDt.getFullYear() && d.getMonth() === prevMonthDt.getMonth();

    const dayContests = contestsByDate.get(dk) || [];
    const act = activityByDate.get(dk);
    const activity = {
      uniqueSolvedCount: act ? act.uniqueKeys.size : 0,
      acceptedSubmissions: act ? act.acceptedSubmissions : 0,
      totalSubmissions: act ? act.totalSubmissions : 0,
    };

    if (isCurrentMonth) {
      monthContestCount += dayContests.length;
      if (activity.uniqueSolvedCount > 0) {
        monthActiveDays += 1;
        monthSolvedCount += activity.uniqueSolvedCount;
      }
    }

    const hasRunning = dayContests.some((c) => c.phase === "CODING");
    const hasUpcoming = dayContests.some((c) => c.phase === "BEFORE");
    const hasFinished = dayContests.some((c) => c.phase !== "CODING" && c.phase !== "BEFORE");

    let matchesFilter = true;
    if (filter === "contests") {
      matchesFilter = dayContests.length > 0;
    } else if (filter === "solved") {
      matchesFilter = activity.uniqueSolvedCount > 0;
    } else if (filter === "upcoming") {
      matchesFilter = hasRunning || hasUpcoming;
    }

    cells.push({
      dateKey: dk,
      year: d.getFullYear(),
      month: d.getMonth(),
      dayOfMonth: d.getDate(),
      isCurrentMonth,
      isPrevMonth,
      isNextMonth: !isCurrentMonth && !isPrevMonth,
      isToday: dk === todayKey,
      contests: dayContests,
      activity,
      hasRunning,
      hasUpcoming,
      hasFinished,
      matchesFilter,
    });
  }

  const years = Array.from(yearSet).filter(Number.isFinite).sort((a, b) => b - a);
  return {
    year: safeYear,
    month: safeMonth,
    monthName: CALENDAR_MONTH_NAMES[safeMonth],
    todayKey,
    years,
    cells,
    summary: {
      monthContestCount,
      monthActiveDays,
      monthSolvedCount,
    },
  };
}

function phaseBadgeInfo(phase) {
  if (phase === "CODING") return { text: "Live", cls: "cfn-pill cfn-pill-ok" };
  if (phase === "BEFORE") return { text: "Upcoming", cls: "cfn-cal-pill-upcoming" };
  return { text: "Finished", cls: "cfn-pill" };
}

/**
 * Interactive CF NEXUS Contest & Problem Activity Calendar with navigation, dropdowns,
 * prev/next month dates, event indicators, tooltips, and day-detail popover.
 */
export function renderContestCalendar(
  container,
  {
    contests = [],
    submissions = [],
    tooltipEl = null,
    initialDate = new Date(),
    initialFilter = "all",
  } = {}
) {
  if (!container) return;

  const today = new Date();
  let viewYear = initialDate.getFullYear();
  let viewMonth = initialDate.getMonth();
  let selectedDateKey = formatLocalDateKey(initialDate);
  let popoverDateKey = null;
  let filter = initialFilter;

  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = "cfn-cal";
  container.appendChild(root);

  function closePopover({ rerender = true } = {}) {
    if (!popoverDateKey) return;
    popoverDateKey = null;
    if (rerender) render();
  }

  function shiftMonth(delta) {
    const shifted = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0, 0);
    viewYear = shifted.getFullYear();
    viewMonth = shifted.getMonth();
    popoverDateKey = null;
    render();
  }

  function handleDocKeyDown(e) {
    if (!document.body.contains(root)) {
      document.removeEventListener("keydown", handleDocKeyDown);
      return;
    }
    if (e.key === "Escape" && popoverDateKey) {
      e.preventDefault();
      closePopover();
    }
  }
  document.addEventListener("keydown", handleDocKeyDown);

  function handleDocPointerDown(e) {
    if (!document.body.contains(root)) {
      document.removeEventListener("pointerdown", handleDocPointerDown);
      return;
    }
    if (
      popoverDateKey &&
      !e.target.closest(".cfn-cal-popover") &&
      !e.target.closest(".cfn-cal-cell")
    ) {
      closePopover();
    }
  }
  document.addEventListener("pointerdown", handleDocPointerDown);

  function showCellTooltip(cellData, anchor) {
    if (!tooltipEl) return;
    tooltipEl.innerHTML = "";
    const dateEl = document.createElement("div");
    dateEl.className = "cfn-tooltip-date";
    dateEl.textContent = formatCalendarFullDate(cellData.dateKey);

    const focalEl = document.createElement("div");
    focalEl.className = "cfn-tooltip-focal";
    const parts = [];
    if (cellData.contests.length > 0) {
      parts.push(`${cellData.contests.length} contest${cellData.contests.length === 1 ? "" : "s"}`);
    }
    if (cellData.activity.uniqueSolvedCount > 0) {
      parts.push(`${cellData.activity.uniqueSolvedCount} solved`);
    }
    focalEl.textContent = parts.length > 0 ? parts.join(" · ") : "No contests or solves";

    tooltipEl.append(dateEl, focalEl);
    if (cellData.contests.length > 0) {
      const sub = document.createElement("div");
      sub.className = "cfn-tooltip-sub";
      sub.textContent = cellData.contests.slice(0, 2).map((c) => `${c.timeText} ${c.name}`).join(" · ");
      tooltipEl.appendChild(sub);
    }

    tooltipEl.classList.remove("cfn-hidden");
    positionTooltip(tooltipEl, anchor);
  }

  function hideTooltip() {
    tooltipEl?.classList.add("cfn-hidden");
  }

  function render() {
    hideTooltip();
    const model = buildCalendarModel({
      contests,
      submissions,
      year: viewYear,
      month: viewMonth,
      filter,
      todayDate: today,
    });

    root.innerHTML = "";

    // Header
    const header = document.createElement("div");
    header.className = "cfn-cal-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "cfn-cal-title-group";

    const monthTitle = document.createElement("h3");
    monthTitle.className = "cfn-cal-heading";
    monthTitle.textContent = `${model.monthName} ${model.year}`;

    const summaryBar = document.createElement("div");
    summaryBar.className = "cfn-cal-summary";
    const contestBadge = document.createElement("span");
    contestBadge.className = "cfn-pill";
    contestBadge.textContent = `${model.summary.monthContestCount} contest${model.summary.monthContestCount === 1 ? "" : "s"}`;
    const activeBadge = document.createElement("span");
    activeBadge.className = "cfn-pill cfn-pill-ok";
    activeBadge.textContent = `${model.summary.monthSolvedCount} solved · ${model.summary.monthActiveDays}d active`;
    summaryBar.append(contestBadge, activeBadge);
    titleGroup.append(monthTitle, summaryBar);

    const controls = document.createElement("div");
    controls.className = "cfn-cal-controls";

    const monthSelect = document.createElement("select");
    monthSelect.className = "cfn-select cfn-cal-select";
    monthSelect.setAttribute("aria-label", "Select calendar month");
    CALENDAR_MONTH_NAMES.forEach((mName, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = mName;
      if (idx === model.month) opt.selected = true;
      monthSelect.appendChild(opt);
    });
    monthSelect.addEventListener("change", () => {
      viewMonth = Number.parseInt(monthSelect.value, 10);
      popoverDateKey = null;
      render();
    });

    const yearSelect = document.createElement("select");
    yearSelect.className = "cfn-select cfn-cal-select";
    yearSelect.setAttribute("aria-label", "Select calendar year");
    model.years.forEach((yr) => {
      const opt = document.createElement("option");
      opt.value = String(yr);
      opt.textContent = String(yr);
      if (yr === model.year) opt.selected = true;
      yearSelect.appendChild(opt);
    });
    yearSelect.addEventListener("change", () => {
      viewYear = Number.parseInt(yearSelect.value, 10);
      popoverDateKey = null;
      render();
    });

    const filterSelect = document.createElement("select");
    filterSelect.className = "cfn-select cfn-cal-select";
    filterSelect.setAttribute("aria-label", "Filter calendar events");
    [
      ["all", "All Days"],
      ["contests", "Contests Only"],
      ["upcoming", "Upcoming / Live"],
      ["solved", "Solved Days"],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      if (filter === val) opt.selected = true;
      filterSelect.appendChild(opt);
    });
    filterSelect.addEventListener("change", () => {
      filter = filterSelect.value;
      render();
    });

    const navGroup = document.createElement("div");
    navGroup.className = "cfn-cal-nav";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "cfn-btn cfn-btn-sm";
    prevBtn.id = "cfn-cal-prev";
    prevBtn.setAttribute("aria-label", "Previous month");
    prevBtn.textContent = "‹";
    prevBtn.addEventListener("click", () => shiftMonth(-1));

    const todayBtn = document.createElement("button");
    todayBtn.type = "button";
    todayBtn.className = "cfn-btn cfn-btn-sm";
    todayBtn.id = "cfn-cal-today";
    todayBtn.textContent = "Today";
    todayBtn.addEventListener("click", () => {
      viewYear = today.getFullYear();
      viewMonth = today.getMonth();
      selectedDateKey = formatLocalDateKey(today);
      popoverDateKey = selectedDateKey;
      render();
    });

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "cfn-btn cfn-btn-sm";
    nextBtn.id = "cfn-cal-next";
    nextBtn.setAttribute("aria-label", "Next month");
    nextBtn.textContent = "›";
    nextBtn.addEventListener("click", () => shiftMonth(1));

    navGroup.append(prevBtn, todayBtn, nextBtn);
    controls.append(monthSelect, yearSelect, filterSelect, navGroup);
    header.append(titleGroup, controls);

    // Legend bar
    const legendBar = document.createElement("div");
    legendBar.className = "cfn-cal-legend";
    legendBar.innerHTML = `
      <span class="cfn-cal-legend-item"><span class="cfn-cal-dot cfn-cal-dot-upcoming"></span>Upcoming / Live Round</span>
      <span class="cfn-cal-legend-item"><span class="cfn-cal-dot cfn-cal-dot-finished"></span>Past Round</span>
      <span class="cfn-cal-legend-item"><span class="cfn-cal-dot cfn-cal-dot-solved"></span>Solved Activity</span>
    `;

    // Weekday labels row
    const weekdaysEl = document.createElement("div");
    weekdaysEl.className = "cfn-cal-weekdays";
    weekdaysEl.setAttribute("role", "row");
    for (const dayName of CALENDAR_WEEKDAYS) {
      const wd = document.createElement("div");
      wd.className = "cfn-cal-weekday";
      wd.textContent = dayName;
      weekdaysEl.appendChild(wd);
    }

    // 7x6 Date grid
    const gridEl = document.createElement("div");
    gridEl.className = "cfn-cal-grid";
    gridEl.setAttribute("role", "grid");
    gridEl.setAttribute("aria-label", `${model.monthName} ${model.year} calendar`);

    let popoverCellData = null;

    for (const cellData of model.cells) {
      const isSelected = cellData.dateKey === selectedDateKey;
      if (cellData.dateKey === popoverDateKey) {
        popoverCellData = cellData;
      }

      const cellBtn = document.createElement("button");
      cellBtn.type = "button";
      cellBtn.className = "cfn-cal-cell";
      if (!cellData.isCurrentMonth) cellBtn.classList.add("is-other-month");
      if (cellData.isToday) cellBtn.classList.add("is-today");
      if (isSelected) cellBtn.classList.add("is-selected");
      if (!cellData.matchesFilter) cellBtn.classList.add("is-dimmed");

      cellBtn.dataset.date = cellData.dateKey;
      cellBtn.setAttribute(
        "aria-label",
        `${formatCalendarFullDate(cellData.dateKey)}: ${cellData.contests.length} contests, ${cellData.activity.uniqueSolvedCount} solved`
      );
      cellBtn.setAttribute("aria-pressed", String(isSelected));

      const cellTop = document.createElement("div");
      cellTop.className = "cfn-cal-cell-top";

      const dayNum = document.createElement("span");
      dayNum.className = "cfn-cal-day-num";
      dayNum.textContent = String(cellData.dayOfMonth);
      cellTop.appendChild(dayNum);

      if (cellData.activity.uniqueSolvedCount > 0) {
        const solvePill = document.createElement("span");
        solvePill.className = "cfn-cal-solve-pill cfn-mono";
        solvePill.textContent = formatCompactSolveLabel(cellData.activity.uniqueSolvedCount);
        cellTop.appendChild(solvePill);
      }

      const eventsWrap = document.createElement("div");
      eventsWrap.className = "cfn-cal-events";
      for (const c of cellData.contests.slice(0, 2)) {
        const chip = document.createElement("div");
        chip.className = `cfn-cal-event ${
          c.phase === "CODING"
            ? "is-live"
            : c.phase === "BEFORE"
            ? "is-upcoming"
            : "is-finished"
        }`;
        chip.textContent = c.name;
        eventsWrap.appendChild(chip);
      }
      if (cellData.contests.length > 2) {
        const more = document.createElement("div");
        more.className = "cfn-cal-more cfn-mono";
        more.textContent = `+${cellData.contests.length - 2} more`;
        eventsWrap.appendChild(more);
      }

      // Compact indicator dots row (useful on narrow widths too)
      const dotsRow = document.createElement("div");
      dotsRow.className = "cfn-cal-dots";
      if (cellData.hasRunning || cellData.hasUpcoming) {
        const d = document.createElement("span");
        d.className = "cfn-cal-dot cfn-cal-dot-upcoming";
        dotsRow.appendChild(d);
      }
      if (cellData.hasFinished) {
        const d = document.createElement("span");
        d.className = "cfn-cal-dot cfn-cal-dot-finished";
        dotsRow.appendChild(d);
      }
      if (cellData.activity.uniqueSolvedCount > 0) {
        const d = document.createElement("span");
        d.className = "cfn-cal-dot cfn-cal-dot-solved";
        dotsRow.appendChild(d);
      }

      cellBtn.append(cellTop, eventsWrap, dotsRow);

      cellBtn.addEventListener("mouseenter", () => showCellTooltip(cellData, cellBtn));
      cellBtn.addEventListener("mouseleave", hideTooltip);
      cellBtn.addEventListener("focus", () => showCellTooltip(cellData, cellBtn));
      cellBtn.addEventListener("blur", hideTooltip);

      cellBtn.addEventListener("click", () => {
        selectedDateKey = cellData.dateKey;
        if (!cellData.isCurrentMonth) {
          viewYear = cellData.year;
          viewMonth = cellData.month;
        }
        popoverDateKey = cellData.dateKey;
        render();
      });

      gridEl.appendChild(cellBtn);
    }

    root.append(header, legendBar, weekdaysEl, gridEl);

    // Selected-day detail popover
    if (popoverCellData) {
      const pop = document.createElement("div");
      pop.className = "cfn-cal-popover";
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", `Schedule and activity for ${formatCalendarFullDate(popoverCellData.dateKey)}`);

      const popHeader = document.createElement("div");
      popHeader.className = "cfn-cal-popover-header";

      const popTitleWrap = document.createElement("div");
      const popTitle = document.createElement("div");
      popTitle.className = "cfn-cal-popover-title";
      popTitle.textContent = formatCalendarFullDate(popoverCellData.dateKey);
      const popSub = document.createElement("div");
      popSub.className = "cfn-cal-popover-sub";
      popSub.textContent = `${popoverCellData.contests.length} contest${popoverCellData.contests.length === 1 ? "" : "s"} · ${popoverCellData.activity.uniqueSolvedCount} unique solved · ${popoverCellData.activity.acceptedSubmissions} accepted`;
      popTitleWrap.append(popTitle, popSub);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "cfn-btn cfn-btn-sm cfn-btn-ghost";
      closeBtn.id = "cfn-cal-popover-close";
      closeBtn.setAttribute("aria-label", "Close date details");
      closeBtn.textContent = "Close";
      closeBtn.addEventListener("click", () => closePopover());

      popHeader.append(popTitleWrap, closeBtn);

      const popBody = document.createElement("div");
      popBody.className = "cfn-cal-popover-body";
      if (popoverCellData.contests.length > 0) {
        const list = document.createElement("div");
        list.className = "cfn-cal-popover-list";
        for (const c of popoverCellData.contests) {
          const item = document.createElement("a");
          item.className = "cfn-cal-popover-item";
          item.href = c.url;
          item.target = "_blank";
          item.rel = "noopener noreferrer";

          const left = document.createElement("div");
          left.className = "cfn-cal-popover-item-name";
          left.textContent = c.name;

          const right = document.createElement("div");
          right.className = "cfn-cal-popover-item-meta";
          const bInfo = phaseBadgeInfo(c.phase);
          const badge = document.createElement("span");
          badge.className = bInfo.cls;
          badge.textContent = bInfo.text;
          const timeSpan = document.createElement("span");
          timeSpan.className = "cfn-mono";
          timeSpan.textContent = `${c.timeText} (${c.durationText})`;
          right.append(timeSpan, badge);

          item.append(left, right);
          list.appendChild(item);
        }
        popBody.appendChild(list);
      } else {
        const empty = document.createElement("div");
        empty.className = "cfn-cal-popover-empty";
        empty.textContent =
          popoverCellData.activity.uniqueSolvedCount > 0
            ? `No scheduled Codeforces contests on this date. ${popoverCellData.activity.uniqueSolvedCount} unique problem(s) solved.`
            : "No Codeforces contests or accepted submissions recorded on this date.";
        popBody.appendChild(empty);
      }

      pop.append(popHeader, popBody);
      root.appendChild(pop);
    }
  }

  render();
}
