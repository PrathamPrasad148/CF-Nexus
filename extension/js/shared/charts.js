import { getRankTier } from "./analytics.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  if (text !== null) {
    node.textContent = text;
  }
  return node;
}

function formatRatingDate(unixSeconds, spanSeconds = 0) {
  const d = new Date(unixSeconds * 1000);
  if (spanSeconds > 0 && spanSeconds < 120 * 86400) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
}

function formatFullDate(unixSeconds) {
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function positionTooltip(tooltipEl, eventOrAnchor) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = tooltipEl.getBoundingClientRect();

  // Support Element/FocusEvent anchoring cleanly so keyboard focus tooltips also never clip.
  const anchorEl =
    eventOrAnchor && typeof eventOrAnchor.getBoundingClientRect === "function"
      ? eventOrAnchor
      : eventOrAnchor?.target && typeof eventOrAnchor.target.getBoundingClientRect === "function" && typeof eventOrAnchor.clientX !== "number"
      ? eventOrAnchor.target
      : null;

  let left;
  let top;
  if (anchorEl) {
    const ar = anchorEl.getBoundingClientRect();
    left = ar.left + ar.width / 2 - rect.width / 2;
    top = ar.top - rect.height - 8;
    if (top < 8) {
      top = ar.bottom + 8;
    }
  } else {
    const offset = 14;
    const cx = typeof eventOrAnchor?.clientX === "number" ? eventOrAnchor.clientX : 12;
    const cy = typeof eventOrAnchor?.clientY === "number" ? eventOrAnchor.clientY : 12;
    left = cx + offset;
    top = cy + offset;
    if (left + rect.width > vw - 12) {
      left = cx - rect.width - offset;
    }
    if (top + rect.height > vh - 12) {
      top = cy - rect.height - offset;
    }
  }

  left = Math.min(Math.max(8, left), Math.max(8, vw - rect.width - 8));
  top = Math.min(Math.max(8, top), Math.max(8, vh - rect.height - 8));
  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

export function renderRatingHistoryChart(
  container,
  primaryHistory = [],
  {
    primaryLabel = "Primary",
    secondaryHistory = null,
    secondaryLabel = "Secondary",
    tooltipEl = null,
    idPrefix = "cfn",
  } = {}
) {
  container.innerHTML = "";
  const hasSecondary = Array.isArray(secondaryHistory) && secondaryHistory.length > 0;
  const allPoints = [...primaryHistory, ...(hasSecondary ? secondaryHistory : [])];

  if (allPoints.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cfn-empty";
    empty.textContent = "No rated Codeforces contests recorded yet.";
    container.appendChild(empty);
    return;
  }

  const sortedPrimary = [...primaryHistory].sort(
    (a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds
  );
  const sortedSecondary = hasSecondary
    ? [...secondaryHistory].sort((a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds)
    : [];

  let peakRating = -Infinity;
  let peakRank = null;
  for (const pt of sortedPrimary) {
    if (pt.newRating > peakRating) {
      peakRating = pt.newRating;
      peakRank = pt.rank ?? null;
    }
  }
  const latestPt = sortedPrimary[sortedPrimary.length - 1] || null;
  const firstPt = sortedPrimary[0] || null;
  const firstBaseline = firstPt ? (firstPt.oldRating > 0 ? firstPt.oldRating : firstPt.newRating) : null;
  const netDelta = latestPt && firstBaseline !== null ? latestPt.newRating - firstBaseline : null;

  const summaryEl = document.createElement("div");
  summaryEl.className = "cfn-pr-summary";
  const summaryParts = [];
  if (latestPt) {
    summaryParts.push(`<span>Latest:<span class="cfn-pr-stat-val">${latestPt.newRating}</span></span>`);
  }
  if (Number.isFinite(peakRating)) {
    summaryParts.push(`<span>Peak:<span class="cfn-pr-stat-val">${peakRating}${peakRank ? ` (#${peakRank})` : ""}</span></span>`);
  }
  if (netDelta !== null) {
    const sign = netDelta >= 0 ? `+${netDelta}` : String(netDelta);
    summaryParts.push(`<span>Net:<span class="cfn-pr-stat-val">${sign}</span></span>`);
  }
  summaryParts.push(`<span>Contests:<span class="cfn-pr-stat-val">${sortedPrimary.length}</span></span>`);
  if (hasSecondary) {
    summaryParts.push(
      `<span class="cfn-ratings-legend-item" style="margin-left:auto"><span class="cfn-tags-swatch" style="background:var(--cfn-accent)"></span><span>${escapeHtml(primaryLabel)}</span></span>` +
        `<span class="cfn-ratings-legend-item"><span class="cfn-tags-swatch" style="background:var(--cfn-info)"></span><span>${escapeHtml(secondaryLabel)}</span></span>`
    );
  }
  summaryEl.innerHTML = summaryParts.join("");

  const width = 760;
  const height = 264;
  const pad = { top: 18, right: 44, bottom: 34, left: 50 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;

  let minTime = Infinity;
  let maxTime = -Infinity;
  let minRating = Infinity;
  let maxRating = -Infinity;

  for (const pt of allPoints) {
    minTime = Math.min(minTime, pt.ratingUpdateTimeSeconds);
    maxTime = Math.max(maxTime, pt.ratingUpdateTimeSeconds);
    minRating = Math.min(minRating, pt.newRating);
    maxRating = Math.max(maxRating, pt.newRating);
  }

  if (minTime === maxTime) {
    minTime -= 86400 * 15;
    maxTime += 86400 * 15;
  }
  const timeSpan = maxTime - minTime;
  const ratingPad = 140;
  const yMin = Math.max(0, Math.floor((minRating - ratingPad) / 100) * 100);
  const yMax = Math.ceil((maxRating + ratingPad) / 100) * 100;
  const yRange = Math.max(200, yMax - yMin);

  const mapX = (t) => pad.left + ((t - minTime) / timeSpan) * plotW;
  const mapY = (r) => pad.top + plotH - ((r - yMin) / yRange) * plotH;

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "cfn-chart-svg",
    role: "img",
    "aria-label": "Contest rating history chart",
  });

  const gradId = `${idPrefix}-rating-area`;
  const defs = el("defs");
  const grad = el("linearGradient", { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" });
  grad.appendChild(el("stop", { offset: "0%", "stop-color": "var(--cfn-accent)", "stop-opacity": "0.26" }));
  grad.appendChild(el("stop", { offset: "100%", "stop-color": "var(--cfn-accent)", "stop-opacity": "0.01" }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Axis spines (Y left & X baseline)
  svg.appendChild(
    el("line", {
      x1: pad.left,
      x2: pad.left,
      y1: pad.top,
      y2: baselineY,
      stroke: "var(--cfn-border)",
      "stroke-width": "1.2",
    })
  );
  svg.appendChild(
    el("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: baselineY,
      y2: baselineY,
      stroke: "var(--cfn-border)",
      "stroke-width": "1.2",
    })
  );

  // Rank threshold lines & right-edge tier labels (skip tightly packed labels < 16px apart)
  const rankThresholds = [1200, 1400, 1600, 1900, 2100, 2300, 2400, 2600, 3000];
  let lastTierLabelY = Infinity;
  for (const t of rankThresholds) {
    if (t > yMin && t < yMax) {
      const y = mapY(t);
      const tier = getRankTier(t);
      svg.appendChild(
        el("line", {
          x1: pad.left,
          x2: width - pad.right,
          y1: y,
          y2: y,
          stroke: tier.color,
          "stroke-opacity": "0.26",
          "stroke-dasharray": "3 4",
          "stroke-width": "1",
        })
      );
      if (Math.abs(lastTierLabelY - y) >= 15) {
        svg.appendChild(
          el(
            "text",
            {
              x: width - pad.right + 6,
              y: y + 3.5,
              fill: tier.color,
              "fill-opacity": "0.85",
              "font-size": "9.5",
              "font-weight": "600",
              "font-family": "var(--cfn-font-mono)",
            },
            tier.short
          )
        );
        lastTierLabelY = y;
      }
    }
  }

  const yStep = yRange > 1600 ? 400 : 200;
  const firstTick = Math.ceil(yMin / yStep) * yStep;
  for (let tick = firstTick; tick <= yMax; tick += yStep) {
    const y = mapY(tick);
    svg.appendChild(
      el("line", {
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y,
        stroke: "var(--cfn-border-subtle)",
        "stroke-width": "1",
      })
    );
    svg.appendChild(
      el("line", {
        x1: pad.left - 4,
        x2: pad.left,
        y1: y,
        y2: y,
        stroke: "var(--cfn-border)",
        "stroke-width": "1",
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: pad.left - 8,
          y: y + 4,
          "text-anchor": "end",
          fill: "var(--cfn-text-muted)",
          "font-size": "10.5",
          "font-family": "var(--cfn-font-mono)",
        },
        String(tick)
      )
    );
  }

  const xTickCount = Math.min(6, Math.max(2, allPoints.length));
  let prevXTick = -Infinity;
  let prevLabelText = "";
  for (let i = 0; i < xTickCount; i += 1) {
    const frac = xTickCount === 1 ? 0 : i / (xTickCount - 1);
    const t = minTime + frac * timeSpan;
    const x = mapX(t);
    const txt = formatRatingDate(t, timeSpan);
    if (x - prevXTick < 58 || txt === prevLabelText) continue;
    prevXTick = x;
    prevLabelText = txt;
    svg.appendChild(
      el("line", {
        x1: x,
        x2: x,
        y1: baselineY,
        y2: baselineY + 4,
        stroke: "var(--cfn-border)",
        "stroke-width": "1",
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x,
          y: height - 9,
          "text-anchor": i === 0 ? "start" : i === xTickCount - 1 ? "end" : "middle",
          fill: "var(--cfn-text-muted)",
          "font-size": "10.5",
          "font-family": "var(--cfn-font-mono)",
        },
        txt
      )
    );
  }

  // Hover vertical scrub guide
  const scrubLine = el("line", {
    x1: pad.left,
    x2: pad.left,
    y1: pad.top,
    y2: baselineY,
    stroke: "var(--cfn-text-muted)",
    "stroke-opacity": "0",
    "stroke-dasharray": "3 3",
    "stroke-width": "1",
    style: "pointer-events: none",
  });
  svg.appendChild(scrubLine);

  function drawSeries(sorted, color, seriesLabel, fillArea = false) {
    if (!sorted || sorted.length === 0) return;
    const coords = sorted.map((pt) => ({
      x: mapX(pt.ratingUpdateTimeSeconds),
      y: mapY(pt.newRating),
      pt,
    }));

    if (fillArea && coords.length > 1) {
      const areaPath =
        `M ${coords[0].x} ${baselineY} ` +
        coords.map((c) => `L ${c.x} ${c.y}`).join(" ") +
        ` L ${coords[coords.length - 1].x} ${baselineY} Z`;
      svg.appendChild(el("path", { d: areaPath, fill: `url(#${gradId})` }));
    }

    if (coords.length > 1) {
      const linePath = coords.map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
      svg.appendChild(
        el("path", {
          d: linePath,
          fill: "none",
          stroke: color,
          "stroke-width": "2.2",
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        })
      );
    }

    const radius = coords.length > 60 ? 2.5 : 3.8;
    for (const c of coords) {
      const tier = getRankTier(c.pt.newRating);
      const dot = el("circle", {
        cx: c.x,
        cy: c.y,
        r: radius,
        fill: tier.color,
        stroke: "var(--cfn-bg-card)",
        "stroke-width": coords.length > 60 ? "1.1" : "1.5",
        style: "pointer-events: none; transition: r 100ms ease",
      });

      const delta = c.pt.newRating - c.pt.oldRating;
      const deltaSign = delta >= 0 ? `+${delta}` : String(delta);
      const hitTarget = el("circle", {
        cx: c.x,
        cy: c.y,
        r: coords.length > 80 ? 6 : 9,
        fill: "transparent",
        tabindex: "0",
        role: "button",
        "aria-label": `${seriesLabel}: ${c.pt.contestName || "Contest"}, rating ${c.pt.newRating} (${deltaSign})`,
        style: "cursor: pointer",
      });

      const activate = (ev) => {
        dot.setAttribute("r", String(radius + 2.4));
        scrubLine.setAttribute("x1", String(c.x));
        scrubLine.setAttribute("x2", String(c.x));
        scrubLine.setAttribute("stroke-opacity", "0.55");
        if (tooltipEl) {
          tooltipEl.innerHTML = "";
          const title = document.createElement("div");
          title.className = "cfn-tooltip-title";
          title.textContent = `${seriesLabel} · ${c.pt.contestName || "Contest"}`;
          const meta = document.createElement("div");
          meta.className = "cfn-tooltip-date";
          meta.textContent = `${formatFullDate(c.pt.ratingUpdateTimeSeconds)} · Rank #${c.pt.rank ?? "-"}`;
          const ratingLine = document.createElement("div");
          ratingLine.className = "cfn-tooltip-focal cfn-mono";
          ratingLine.textContent = `${c.pt.oldRating} → ${c.pt.newRating} (${deltaSign})`;
          tooltipEl.append(title, meta, ratingLine);
          tooltipEl.classList.remove("cfn-hidden");
          positionTooltip(tooltipEl, ev);
        }
      };

      const deactivate = () => {
        dot.setAttribute("r", String(radius));
        scrubLine.setAttribute("stroke-opacity", "0");
        tooltipEl?.classList.add("cfn-hidden");
      };

      hitTarget.addEventListener("mouseenter", activate);
      hitTarget.addEventListener("mousemove", (e) => {
        if (tooltipEl && !tooltipEl.classList.contains("cfn-hidden")) positionTooltip(tooltipEl, e);
      });
      hitTarget.addEventListener("mouseleave", deactivate);
      hitTarget.addEventListener("focus", () => activate(hitTarget));
      hitTarget.addEventListener("blur", deactivate);

      svg.append(dot, hitTarget);
    }
  }

  if (hasSecondary) {
    drawSeries(sortedSecondary, "var(--cfn-info)", secondaryLabel, false);
  }
  drawSeries(sortedPrimary, "var(--cfn-accent)", primaryLabel, !hasSecondary);

  container.append(summaryEl, svg);
}

export function renderDifficultyChart(
  container,
  buckets = [],
  {
    compareBuckets = null,
    primaryLabel = "Primary",
    secondaryLabel = "Secondary",
    tooltipEl = null,
  } = {}
) {
  container.innerHTML = "";
  const isCompare = Array.isArray(compareBuckets) && compareBuckets.length > 0;
  const unratedRow = !isCompare ? buckets.find((b) => typeof b.rating !== "number") : null;
  const ratedRows = isCompare ? compareBuckets : buckets.filter((b) => typeof b.rating === "number");
  const rows = ratedRows.length > 0 ? ratedRows : buckets;

  if (!rows || rows.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cfn-empty";
    empty.textContent = "No rated accepted problems found yet.";
    container.appendChild(empty);
    return;
  }

  const width = 660;
  const height = 228;
  const pad = { top: 18, right: 14, bottom: 38, left: 42 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;

  let maxCount = 1;
  for (const r of rows) {
    if (isCompare) {
      maxCount = Math.max(maxCount, r.primaryCount || 0, r.secondaryCount || 0);
    } else {
      maxCount = Math.max(maxCount, r.count || 0);
    }
  }

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "cfn-chart-svg",
    role: "img",
    "aria-label": "Problem difficulty distribution chart",
  });

  svg.appendChild(
    el("line", {
      x1: pad.left,
      x2: pad.left,
      y1: pad.top,
      y2: baselineY,
      stroke: "var(--cfn-border)",
      "stroke-width": "1.2",
    })
  );

  for (let i = 0; i <= 4; i += 1) {
    const frac = i / 4;
    const y = baselineY - frac * plotH;
    svg.appendChild(
      el("line", {
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y,
        stroke: i === 0 ? "var(--cfn-border)" : "var(--cfn-border-subtle)",
        "stroke-width": i === 0 ? "1.2" : "1",
        ...(i > 0 ? { "stroke-dasharray": "3 3" } : {}),
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: pad.left - 7,
          y: y + 4,
          "text-anchor": "end",
          fill: "var(--cfn-text-muted)",
          "font-size": "10.5",
          "font-family": "var(--cfn-font-mono)",
        },
        String(Math.round(frac * maxCount))
      )
    );
  }

  const slotW = plotW / rows.length;
  rows.forEach((row, idx) => {
    const labelText = isCompare ? String(row.rating) : row.label;
    const labelEvery = rows.length > 22 ? 3 : rows.length > 13 ? 2 : 1;
    const showLabel = idx % labelEvery === 0;

    if (isCompare) {
      const barW = Math.max(4, Math.min(18, slotW * 0.36));
      const cx = pad.left + idx * slotW + slotW / 2;

      const h1 = ((row.primaryCount || 0) / maxCount) * plotH;
      const b1 = el("rect", {
        x: cx - barW - 1,
        y: baselineY - h1,
        width: barW,
        height: Math.max(0, h1),
        rx: 2,
        fill: "var(--cfn-accent)",
        tabindex: "0",
      });
      const h2 = ((row.secondaryCount || 0) / maxCount) * plotH;
      const b2 = el("rect", {
        x: cx + 1,
        y: baselineY - h2,
        width: barW,
        height: Math.max(0, h2),
        rx: 2,
        fill: "var(--cfn-info)",
        tabindex: "0",
      });

      const attachHover = (rect) => {
        if (!tooltipEl) return;
        const onEnter = (ev) => {
          tooltipEl.innerHTML = "";
          const t = document.createElement("div");
          t.className = "cfn-tooltip-title";
          t.textContent = `Rating ${row.rating}`;
          const l1 = document.createElement("div");
          l1.textContent = `${primaryLabel}: ${row.primaryCount} solved`;
          const l2 = document.createElement("div");
          l2.textContent = `${secondaryLabel}: ${row.secondaryCount} solved`;
          tooltipEl.append(t, l1, l2);
          tooltipEl.classList.remove("cfn-hidden");
          positionTooltip(tooltipEl, ev);
        };
        const onLeave = () => tooltipEl.classList.add("cfn-hidden");
        rect.addEventListener("mouseenter", onEnter);
        rect.addEventListener("mousemove", (e) => positionTooltip(tooltipEl, e));
        rect.addEventListener("mouseleave", onLeave);
        rect.addEventListener("focus", () => onEnter(rect));
        rect.addEventListener("blur", onLeave);
      };
      attachHover(b1);
      attachHover(b2);
      svg.append(b1, b2);
    } else {
      const barW = Math.max(6, Math.min(34, slotW * 0.66));
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const barH = row.count > 0 ? Math.max(3, (row.count / maxCount) * plotH) : 0;
      const y = baselineY - barH;
      const barColor = typeof row.rating === "number" ? getRatingBandColor(row.rating) : "var(--cfn-text-muted)";

      const rect = el("rect", {
        x,
        y,
        width: barW,
        height: barH,
        rx: 2,
        fill: barColor,
        "fill-opacity": "0.9",
        style: "cursor: pointer",
        tabindex: "0",
        role: "button",
        "aria-label": `${typeof row.rating === "number" ? `Difficulty ${row.rating}` : "Unrated"}: ${row.count} unique solved`,
      });

      if (tooltipEl) {
        const onEnter = (ev) => {
          rect.setAttribute("fill-opacity", "1");
          tooltipEl.innerHTML = "";
          const t = document.createElement("div");
          t.className = "cfn-tooltip-date";
          t.textContent =
            typeof row.rating === "number" ? `Difficulty ${row.rating}` : "Unrated Problems";
          const line = document.createElement("div");
          line.className = "cfn-tooltip-focal cfn-mono";
          line.textContent = `${row.count} solved (${row.percentage.toFixed(1)}%)`;
          tooltipEl.append(t, line);
          tooltipEl.classList.remove("cfn-hidden");
          positionTooltip(tooltipEl, ev);
        };
        const onLeave = () => {
          rect.setAttribute("fill-opacity", "0.9");
          tooltipEl.classList.add("cfn-hidden");
        };
        rect.addEventListener("mouseenter", onEnter);
        rect.addEventListener("mousemove", (e) => positionTooltip(tooltipEl, e));
        rect.addEventListener("mouseleave", onLeave);
        rect.addEventListener("focus", () => onEnter(rect));
        rect.addEventListener("blur", onLeave);
      }
      svg.appendChild(rect);
    }

    if (showLabel) {
      svg.appendChild(
        el(
          "text",
          {
            x: pad.left + idx * slotW + slotW / 2,
            y: height - 11,
            "text-anchor": "middle",
            fill: "var(--cfn-text-muted)",
            "font-size": "10",
            "font-family": "var(--cfn-font-mono)",
          },
          labelText
        )
      );
    }
  });

  container.appendChild(svg);
  if (unratedRow && ratedRows.length > 0) {
    const note = document.createElement("div");
    note.className = "cfn-help";
    note.style.marginTop = "6px";
    note.textContent = `Unrated unique solved excluded from bar scale: ${unratedRow.count}`;
    container.appendChild(note);
  }
}

export function renderMonthlyActivityChart(container, monthlyBreakdown = [], { tooltipEl = null } = {}) {
  container.innerHTML = "";
  if (!monthlyBreakdown || monthlyBreakdown.length === 0) return;

  const width = 680;
  const height = 200;
  const pad = { top: 18, right: 16, bottom: 30, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  let maxVal = 1;
  for (const m of monthlyBreakdown) {
    maxVal = Math.max(maxVal, m.acceptedSubmissions, m.uniqueProblemsSolved);
  }

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "cfn-chart-svg",
    role: "img",
    "aria-label": "12-month problem solving activity chart",
  });

  for (let i = 0; i <= 4; i += 1) {
    const frac = i / 4;
    const y = pad.top + plotH - frac * plotH;
    svg.appendChild(
      el("line", {
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y,
        stroke: "var(--cfn-border-subtle)",
        "stroke-width": "1",
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: pad.left - 6,
          y: y + 4,
          "text-anchor": "end",
          fill: "var(--cfn-text-muted)",
          "font-size": "10",
          "font-family": "var(--cfn-font-mono)",
        },
        String(Math.round(frac * maxVal))
      )
    );
  }

  const slotW = plotW / monthlyBreakdown.length;
  const barW = Math.max(6, Math.min(18, slotW * 0.34));

  monthlyBreakdown.forEach((m, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;

    const hUnique = (m.uniqueProblemsSolved / maxVal) * plotH;
    const bUnique = el("rect", {
      x: cx - barW - 1,
      y: pad.top + plotH - hUnique,
      width: barW,
      height: Math.max(0, hUnique),
      rx: 3,
      fill: "var(--cfn-accent)",
    });

    const hAcc = (m.acceptedSubmissions / maxVal) * plotH;
    const bAcc = el("rect", {
      x: cx + 1,
      y: pad.top + plotH - hAcc,
      width: barW,
      height: Math.max(0, hAcc),
      rx: 3,
      fill: "var(--cfn-accent-secondary)",
      "fill-opacity": "0.55",
    });

    if (tooltipEl) {
      const bindHover = (node) => {
        node.addEventListener("mouseenter", (e) => {
          tooltipEl.innerHTML = "";
          const title = document.createElement("div");
          title.className = "cfn-tooltip-title";
          title.textContent = m.label;
          const l1 = document.createElement("div");
          l1.textContent = `Unique problems solved: ${m.uniqueProblemsSolved}`;
          const l2 = document.createElement("div");
          l2.textContent = `Accepted submissions: ${m.acceptedSubmissions}`;
          const l3 = document.createElement("div");
          l3.textContent = `Active days: ${m.activeDays} · Goal met: ${m.goalMetDays}d`;
          tooltipEl.append(title, l1, l2, l3);
          tooltipEl.classList.remove("cfn-hidden");
          positionTooltip(tooltipEl, e);
        });
        node.addEventListener("mousemove", (e) => positionTooltip(tooltipEl, e));
        node.addEventListener("mouseleave", () => tooltipEl.classList.add("cfn-hidden"));
      };
      bindHover(bUnique);
      bindHover(bAcc);
    }

    svg.append(bUnique, bAcc);
    svg.appendChild(
      el(
        "text",
        {
          x: cx,
          y: height - 10,
          "text-anchor": "middle",
          fill: "var(--cfn-text-muted)",
          "font-size": "10.5",
          "font-family": "var(--cfn-font-mono)",
        },
        m.shortLabel
      )
    );
  });

  container.appendChild(svg);
}

const UPPERCASE_TAG_TOKENS = new Set(["dp", "dfs", "bfs", "dsu", "fft", "2-sat", "sat"]);

export function formatTagLabel(tag) {
  if (!tag) return "";
  return String(tag)
    .split(/\s+/)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (UPPERCASE_TAG_TOKENS.has(lower)) {
        return lower.toUpperCase();
      }
      if (idx > 0 && (lower === "and" || lower === "in" || lower === "the" || lower === "to")) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function computeNiceIntegerStep(maxVal, targetTicks = 5) {
  if (maxVal <= targetTicks) return 1;
  const raw = maxVal / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  if (norm <= 1) return mag;
  if (norm <= 2) return 2 * mag;
  if (norm <= 5) return 5 * mag;
  return 10 * mag;
}

function getRatingBandColor(rating) {
  if (rating >= 2400) return "#E56E6E";
  if (rating >= 2100) return "#E6A94D";
  if (rating >= 1900) return "#B68CF2";
  if (rating >= 1600) return "#7E93EA";
  if (rating >= 1400) return "#5CC9AE";
  if (rating >= 1200) return "#5EC775";
  return "#A1AAB3";
}

function getRatingTierTitle(rating) {
  if (rating >= 2400) return "Grandmaster+ (2400+)";
  if (rating >= 2100) return "Master / IM (2100–2399)";
  if (rating >= 1900) return "Candidate Master (1900–2099)";
  if (rating >= 1600) return "Expert (1600–1899)";
  if (rating >= 1400) return "Specialist (1400–1599)";
  if (rating >= 1200) return "Pupil (1200–1399)";
  return "Newbie (<1200)";
}

export function renderProblemRatingsBarChart(
  container,
  difficultyStats = {},
  { tooltipEl = null } = {}
) {
  container.innerHTML = "";
  const bins =
    difficultyStats.continuousBuckets && difficultyStats.continuousBuckets.length > 0
      ? difficultyStats.continuousBuckets
      : (difficultyStats.buckets || []).filter((b) => typeof b.rating === "number");
  const unratedCount = difficultyStats.unratedSolvedCount || 0;
  const ratedCount = difficultyStats.ratedSolvedCount || 0;

  if (!bins || bins.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cfn-empty";
    empty.textContent =
      unratedCount > 0
        ? `${unratedCount} unique unrated problem${unratedCount === 1 ? "" : "s"} solved (no rated problems solved yet).`
        : "No accepted problems found yet.";
    container.appendChild(empty);
    return;
  }

  let maxRaw = 0;
  let peakBin = null;
  for (const b of bins) {
    const c = b.count || 0;
    if (c >= maxRaw) {
      maxRaw = c;
      if (c > 0) peakBin = b;
    }
  }
  const yStep = computeNiceIntegerStep(Math.max(1, maxRaw), 5);
  const yMax = Math.max(yStep, Math.ceil(Math.max(1, maxRaw) / yStep) * yStep);

  // Analytical summary bar above the graph
  const summaryEl = document.createElement("div");
  summaryEl.className = "cfn-pr-summary";
  const summaryItems = [
    ["Range", `${bins[0].rating} – ${bins[bins.length - 1].rating}`],
    ...(difficultyStats.medianSolvedRating ? [["Median", String(difficultyStats.medianSolvedRating)]] : []),
    ...(difficultyStats.averageSolvedRating ? [["Average", String(difficultyStats.averageSolvedRating)]] : []),
    ...(peakBin ? [["Peak", `${peakBin.rating} (${peakBin.count})`]] : []),
    ...(unratedCount > 0 ? [["Unrated", `${unratedCount}`]] : []),
  ];
  summaryEl.innerHTML = summaryItems
    .map(([k, v]) => `<span>${k}:<span class="cfn-pr-stat-val">${v}</span></span>`)
    .join("");

  const rotateX = bins.length > 14;
  const width = 920;
  const height = rotateX ? 316 : 292;
  const pad = { top: 28, right: 20, bottom: rotateX ? 66 : 48, left: 66 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "cfn-chart-svg",
    role: "img",
    "aria-label": "Problem ratings bar chart",
  });

  // Left Y-axis spine + subtle dashed gridlines & crisp integer ticks
  svg.appendChild(
    el("line", {
      x1: pad.left,
      x2: pad.left,
      y1: pad.top,
      y2: baselineY,
      stroke: "var(--cfn-border)",
      "stroke-width": "1.2",
    })
  );

  for (let val = 0; val <= yMax; val += yStep) {
    const y = baselineY - (val / yMax) * plotH;
    svg.appendChild(
      el("line", {
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y,
        stroke: val === 0 ? "var(--cfn-border)" : "var(--cfn-border-subtle)",
        "stroke-width": val === 0 ? "1.4" : "1",
        ...(val > 0 ? { "stroke-dasharray": "4 3" } : {}),
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: pad.left - 10,
          y: y + 4,
          "text-anchor": "end",
          fill: "var(--cfn-text-muted)",
          "font-size": "11",
          "font-family": "var(--cfn-font-mono)",
        },
        String(val)
      )
    );
  }

  // Y-axis title
  svg.appendChild(
    el(
      "text",
      {
        x: 15,
        y: pad.top + plotH / 2,
        "text-anchor": "middle",
        fill: "var(--cfn-text-muted)",
        "font-size": "11.5",
        "font-weight": "500",
        transform: `rotate(-90 15 ${pad.top + plotH / 2})`,
      },
      "Problems Solved"
    )
  );

  const slotW = plotW / bins.length;
  const barW = Math.max(10, Math.min(36, slotW * 0.62));
  const barNodes = [];

  function dimSiblings(activeIdx) {
    barNodes.forEach((node, idx) => {
      if (!node) return;
      node.setAttribute("fill-opacity", activeIdx === null ? "0.92" : idx === activeIdx ? "1" : "0.42");
    });
  }

  // Rating tier track strip right below X-axis baseline + grouped column visual guide
  const tierSegments = [];
  bins.forEach((b, idx) => {
    const col = getRatingBandColor(b.rating);
    const last = tierSegments[tierSegments.length - 1];
    if (last && last.color === col) {
      last.endIdx = idx;
    } else {
      tierSegments.push({ color: col, startIdx: idx, endIdx: idx });
    }
  });
  for (const seg of tierSegments) {
    const x1 = pad.left + seg.startIdx * slotW + 2;
    const x2 = pad.left + (seg.endIdx + 1) * slotW - 2;
    svg.appendChild(
      el("line", {
        x1,
        x2,
        y1: baselineY + 3,
        y2: baselineY + 3,
        stroke: seg.color,
        "stroke-width": "2.5",
        "stroke-opacity": "0.85",
      })
    );
  }

  bins.forEach((b, idx) => {
    const slotX = pad.left + idx * slotW;
    const cx = slotX + slotW / 2;
    const x = cx - barW / 2;
    const barH = b.count > 0 ? Math.max(4, (b.count / yMax) * plotH) : 0;
    const y = baselineY - barH;
    const barColor = getRatingBandColor(b.rating);

    // Column hover backdrop (uses <path> so `svg rect` strictly counts non-zero solved bars)
    const bandPathD = `M ${slotX.toFixed(2)} ${pad.top} H ${(slotX + slotW).toFixed(2)} V ${baselineY} H ${slotX.toFixed(2)} Z`;
    const colBand = el("path", {
      d: bandPathD,
      fill: "var(--cfn-accent)",
      "fill-opacity": "0",
      style: "cursor: pointer; transition: fill-opacity 110ms ease",
      tabindex: "0",
      role: "button",
      "aria-label": `Rating ${b.rating}: ${b.count} unique problems solved`,
    });
    svg.appendChild(colBand);

    // Crisp X-axis tick mark
    svg.appendChild(
      el("line", {
        x1: cx,
        x2: cx,
        y1: baselineY,
        y2: baselineY + 5,
        stroke: "var(--cfn-border)",
        "stroke-width": "1",
      })
    );

    let barRect = null;
    if (b.count > 0) {
      barRect = el("rect", {
        x,
        y,
        width: barW,
        height: barH,
        rx: 2,
        fill: barColor,
        "fill-opacity": "0.92",
        style: "pointer-events: none; transition: fill-opacity 110ms ease",
      });
      svg.appendChild(barRect);

      // Clean bright top highlight cap on every active bar for architectural crispness
      svg.appendChild(
        el("line", {
          x1: x + 1,
          x2: x + barW - 1,
          y1: y + 1,
          y2: y + 1,
          stroke: "#ffffff",
          "stroke-opacity": "0.28",
          "stroke-width": "1.5",
          style: "pointer-events: none",
        })
      );

      // Exact count directly above each solved rating bar
      if (slotW >= 18) {
        svg.appendChild(
          el(
            "text",
            {
              x: cx,
              y: Math.max(13, y - 6),
              "text-anchor": "middle",
              fill: "var(--cfn-text-main)",
              "font-size": bins.length > 22 ? "9.5" : "10.5",
              "font-weight": "700",
              "font-family": "var(--cfn-font-mono)",
              style: "pointer-events: none",
            },
            String(b.count)
          )
        );
      }
    }
    barNodes.push(barRect);

    const activateBin = (ev) => {
      colBand.setAttribute("fill-opacity", "0.08");
      dimSiblings(idx);
      if (barRect) {
        barRect.setAttribute("stroke", "var(--cfn-text-main)");
        barRect.setAttribute("stroke-width", "1.2");
      }
      if (tooltipEl) {
        tooltipEl.innerHTML = "";
        const dateHeader = document.createElement("div");
        dateHeader.className = "cfn-tooltip-date";
        dateHeader.textContent = `Rating ${b.rating} · ${getRatingTierTitle(b.rating)}`;

        const focal = document.createElement("div");
        focal.className = "cfn-tooltip-focal";
        if (b.count <= 0) {
          focal.textContent = "No problems solved";
        } else {
          const numSpan = document.createElement("span");
          numSpan.className = "cfn-tooltip-num";
          numSpan.textContent = String(b.count);
          focal.append(numSpan, document.createTextNode(b.count === 1 ? " problem solved" : " problems solved"));
        }

        const sub = document.createElement("div");
        sub.className = "cfn-tooltip-sub cfn-mono";
        const pct = ratedCount > 0 ? ((b.count / ratedCount) * 100).toFixed(1) : "0.0";
        sub.textContent = `${pct}% of rated unique solves`;

        tooltipEl.append(dateHeader, focal, sub);
        tooltipEl.classList.remove("cfn-hidden");
        positionTooltip(tooltipEl, ev);
      }
    };

    const deactivateBin = () => {
      colBand.setAttribute("fill-opacity", "0");
      dimSiblings(null);
      if (barRect) {
        barRect.removeAttribute("stroke");
        barRect.removeAttribute("stroke-width");
      }
      tooltipEl?.classList.add("cfn-hidden");
    };

    colBand.addEventListener("mouseenter", activateBin);
    colBand.addEventListener("mousemove", (e) => {
      if (tooltipEl && !tooltipEl.classList.contains("cfn-hidden")) positionTooltip(tooltipEl, e);
    });
    colBand.addEventListener("mouseleave", deactivateBin);
    colBand.addEventListener("focus", () => activateBin(barRect || colBand));
    colBand.addEventListener("blur", deactivateBin);

    const labelY = baselineY + (rotateX ? 19 : 21);
    const labelX = rotateX ? cx + 3 : cx;
    const labelAttrs = {
      x: labelX,
      y: labelY,
      "text-anchor": rotateX ? "end" : "middle",
      fill: "var(--cfn-text-muted)",
      "font-size": bins.length > 24 ? "10" : "11",
      "font-family": "var(--cfn-font-mono)",
      style: "pointer-events: none",
    };
    if (rotateX) {
      labelAttrs.transform = `rotate(-34 ${labelX} ${labelY})`;
    }
    svg.appendChild(el("text", labelAttrs, String(b.rating)));
  });

  // Compact tier legend (cohesive Codeforces rank palette)
  const legendBands = [
    ["<1200", "#A1AAB3"],
    ["1200+", "#5EC775"],
    ["1400+", "#5CC9AE"],
    ["1600+", "#7E93EA"],
    ["1900+", "#B68CF2"],
    ["2100+", "#E6A94D"],
    ["2400+", "#E56E6E"],
  ];
  const legendEl = document.createElement("div");
  legendEl.className = "cfn-ratings-legend";
  legendEl.innerHTML =
    legendBands
      .map(
        ([lbl, col]) =>
          `<span class="cfn-ratings-legend-item"><span class="cfn-tags-swatch" style="background:${col}"></span><span>${lbl}</span></span>`
      )
      .join("") +
    (unratedCount > 0
      ? `<span class="cfn-ratings-legend-sep">· Unrated solved (shown separately): <strong class="cfn-mono">${unratedCount}</strong></span>`
      : "");

  container.append(summaryEl, svg, legendEl);
}

const DOUGHNUT_PALETTE = [
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#14b8a6",
  "#ec4899",
  "#06b6d4",
  "#84cc16",
  "#f97316",
  "#6366f1",
  "#10b981",
  "#eab308",
  "#e11d48",
  "#0ea5e9",
  "#a855f7",
];
const OTHER_TAG_COLOR = "#64748b";

function buildDonutArcPath(cx, cy, rOuter, rInner, startAngle, endAngle) {
  const rad = (deg) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + rOuter * Math.cos(rad(startAngle));
  const y1 = cy + rOuter * Math.sin(rad(startAngle));
  const x2 = cx + rOuter * Math.cos(rad(endAngle));
  const y2 = cy + rOuter * Math.sin(rad(endAngle));
  const x3 = cx + rInner * Math.cos(rad(endAngle));
  const y3 = cy + rInner * Math.sin(rad(endAngle));
  const x4 = cx + rInner * Math.cos(rad(startAngle));
  const y4 = cy + rInner * Math.sin(rad(startAngle));
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;

  return (
    `M ${x1.toFixed(2)} ${y1.toFixed(2)} ` +
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} ` +
    `L ${x3.toFixed(2)} ${y3.toFixed(2)} ` +
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
  );
}

export function renderTagsSolvedChart(
  container,
  tagStats = {},
  { tooltipEl = null, totalUniqueSolved = 0 } = {}
) {
  container.innerHTML = "";
  const sortedTags = (tagStats.allTags || [])
    .filter((t) => (t.uniqueSolved || 0) > 0)
    .sort((a, b) => b.uniqueSolved - a.uniqueSolved || a.tag.localeCompare(b.tag));

  if (sortedTags.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cfn-empty";
    empty.textContent = "No solved problems with Codeforces tags found yet.";
    container.appendChild(empty);
    return;
  }

  const totalTagHits = sortedTags.reduce((sum, t) => sum + t.uniqueSolved, 0);

  // Keep doughnut crisp when many small categories exist by grouping tail slivers beyond 16 slices
  const maxRingSlices = DOUGHNUT_PALETTE.length;
  const ringSlices = [];
  let tailSum = 0;
  let tailCount = 0;

  sortedTags.forEach((t, idx) => {
    const share = t.uniqueSolved / totalTagHits;
    const keepSlice = idx < maxRingSlices && (idx < 10 || share >= 0.012);
    if (keepSlice) {
      ringSlices.push({
        key: t.tag,
        label: formatTagLabel(t.tag),
        count: t.uniqueSolved,
        color: DOUGHNUT_PALETTE[idx % DOUGHNUT_PALETTE.length],
        share,
      });
    } else {
      tailSum += t.uniqueSolved;
      tailCount += 1;
    }
  });

  if (tailSum > 0) {
    ringSlices.push({
      key: "__other__",
      label: `Other (${tailCount} tags)`,
      count: tailSum,
      color: OTHER_TAG_COLOR,
      share: tailSum / totalTagHits,
    });
  }

  const layout = document.createElement("div");
  layout.className = "cfn-tags-layout";

  // Left: SVG Doughnut
  const chartWrap = document.createElement("div");
  chartWrap.className = "cfn-tags-donut-wrap";

  const size = 280;
  const cx = 140;
  const cy = 140;
  const rOuter = 122;
  const rInner = 64;

  const svg = el("svg", {
    viewBox: `0 0 ${size} ${size}`,
    class: "cfn-chart-svg cfn-tags-donut-svg",
    role: "img",
    "aria-label": "Tags solved doughnut chart",
  });

  const sliceNodes = new Map();

  function highlightTagKey(key) {
    for (const [k, node] of sliceNodes.entries()) {
      node.setAttribute("fill-opacity", k === key ? "1" : "0.55");
    }
  }
  function clearHighlight() {
    for (const node of sliceNodes.values()) {
      node.setAttribute("fill-opacity", "0.9");
    }
  }

  if (ringSlices.length === 1) {
    const only = ringSlices[0];
    const ring = el("circle", {
      cx,
      cy,
      r: (rOuter + rInner) / 2,
      fill: "none",
      stroke: only.color,
      "stroke-width": rOuter - rInner,
      style: "cursor: pointer",
    });
    if (tooltipEl) {
      ring.addEventListener("mouseenter", (e) => {
        tooltipEl.innerHTML = "";
        const t = document.createElement("div");
        t.className = "cfn-tooltip-title";
        t.textContent = only.label;
        const v = document.createElement("div");
        v.className = "cfn-mono";
        v.textContent = `${only.count} solved (100.0%)`;
        tooltipEl.append(t, v);
        tooltipEl.classList.remove("cfn-hidden");
        positionTooltip(tooltipEl, e);
      });
      ring.addEventListener("mousemove", (e) => positionTooltip(tooltipEl, e));
      ring.addEventListener("mouseleave", () => tooltipEl.classList.add("cfn-hidden"));
    }
    sliceNodes.set(only.key, ring);
    svg.appendChild(ring);
  } else {
    let angle = 0;
    for (let i = 0; i < ringSlices.length; i += 1) {
      const s = ringSlices[i];
      const span = (s.count / totalTagHits) * 360;
      const endAngle = i === ringSlices.length - 1 ? 360 : angle + span;
      if (endAngle - angle < 0.05) continue;
      const path = el("path", {
        d: buildDonutArcPath(cx, cy, rOuter, rInner, angle, endAngle),
        fill: s.color,
        "fill-opacity": "0.9",
        stroke: "var(--cfn-bg-card)",
        "stroke-width": "1.5",
        style: "cursor: pointer; transition: fill-opacity 120ms ease",
      });
      if (tooltipEl) {
        path.addEventListener("mouseenter", (e) => {
          highlightTagKey(s.key);
          tooltipEl.innerHTML = "";
          const t = document.createElement("div");
          t.className = "cfn-tooltip-title";
          t.textContent = s.label;
          const v = document.createElement("div");
          v.className = "cfn-mono";
          v.textContent = `${s.count} solved (${(s.share * 100).toFixed(1)}%)`;
          tooltipEl.append(t, v);
          tooltipEl.classList.remove("cfn-hidden");
          positionTooltip(tooltipEl, e);
        });
        path.addEventListener("mousemove", (e) => positionTooltip(tooltipEl, e));
        path.addEventListener("mouseleave", () => {
          clearHighlight();
          tooltipEl.classList.add("cfn-hidden");
        });
      }
      sliceNodes.set(s.key, path);
      svg.appendChild(path);
      angle = endAngle;
    }
  }

  // Center summary inside doughnut hole
  svg.appendChild(
    el(
      "text",
      {
        x: cx,
        y: cy - 3,
        "text-anchor": "middle",
        fill: "var(--cfn-text-main)",
        "font-size": "22",
        "font-weight": "700",
        "font-family": "var(--cfn-font-mono)",
      },
      String(totalUniqueSolved || totalTagHits)
    )
  );
  svg.appendChild(
    el(
      "text",
      {
        x: cx,
        y: cy + 16,
        "text-anchor": "middle",
        fill: "var(--cfn-text-muted)",
        "font-size": "11",
      },
      totalUniqueSolved ? "Unique Solved" : "Tag Mentions"
    )
  );

  chartWrap.appendChild(svg);

  // Right: Scrollable sorted legend with all Codeforces tags and exact counts
  const legend = document.createElement("div");
  legend.className = "cfn-tags-legend";
  legend.setAttribute("aria-label", "Tags solved legend");

  const ringSliceLookup = new Map(ringSlices.map((s) => [s.key, s]));

  sortedTags.forEach((t) => {
    const slice = ringSliceLookup.get(t.tag);
    const swatchColor = slice ? slice.color : OTHER_TAG_COLOR;
    const targetSliceKey = slice ? t.tag : "__other__";
    const pct = ((t.uniqueSolved / totalTagHits) * 100).toFixed(1);

    const row = document.createElement("div");
    row.className = "cfn-tags-legend-row";
    row.innerHTML = `
      <span class="cfn-tags-legend-left">
        <span class="cfn-tags-swatch" style="background:${swatchColor}"></span>
        <span class="cfn-tags-legend-name"></span>
      </span>
      <span class="cfn-tags-legend-right cfn-mono"></span>
    `;
    row.querySelector(".cfn-tags-legend-name").textContent = formatTagLabel(t.tag);
    row.querySelector(".cfn-tags-legend-right").textContent = `${t.uniqueSolved} (${pct}%)`;

    row.addEventListener("mouseenter", () => highlightTagKey(targetSliceKey));
    row.addEventListener("mouseleave", clearHighlight);
    legend.appendChild(row);
  });

  layout.append(chartWrap, legend);
  container.appendChild(layout);
}

export function formatHeatmapFullDate(dateKey) {
  const [y, m, d] = String(dateKey || "").split("-").map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return String(dateKey || "");
  return new Date(y, m - 1, d, 12, 0, 0).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatHeatmapProblemSummary(uniqueSolvedCount) {
  if (!uniqueSolvedCount || uniqueSolvedCount <= 0) return "No problems solved";
  if (uniqueSolvedCount === 1) return "1 problem solved";
  return `${uniqueSolvedCount} problems solved`;
}

/**
 * Shared 365-day contribution heatmap grid with dark/light theme support,
 * month/weekday labels, tier legend, and accessible hover + keyboard focus tooltips.
 */
export function renderActivityHeatmap(
  container,
  streak,
  { gridId = "cfn-heatmap-grid", metric = "unique", tooltipEl = null } = {}
) {
  if (!container || !streak?.heatmap) return;
  container.innerHTML = "";

  const totalWeeks = Math.max(1, streak.heatmap.weeks.length);
  const outer = document.createElement("div");
  outer.className = "cfn-heatmap-outer";

  const cal = document.createElement("div");
  cal.className = "cfn-heatmap-container";

  const monthsRow = document.createElement("div");
  monthsRow.className = "cfn-heatmap-months";
  const spacer = document.createElement("div");
  const track = document.createElement("div");
  track.className = "cfn-heatmap-month-track";
  for (const m of streak.heatmap.monthLabels) {
    const lbl = document.createElement("span");
    lbl.className = "cfn-heatmap-month-label";
    const pct = Math.min(93, (m.weekIndex / totalWeeks) * 100);
    lbl.style.left = `${pct.toFixed(2)}%`;
    lbl.textContent = m.label;
    track.appendChild(lbl);
  }
  monthsRow.append(spacer, track);

  const bodyRow = document.createElement("div");
  bodyRow.className = "cfn-heatmap-body";

  const weekdays = document.createElement("div");
  weekdays.className = "cfn-heatmap-weekdays";
  for (const w of ["", "Mon", "", "Wed", "", "Fri", ""]) {
    const s = document.createElement("span");
    s.textContent = w;
    weekdays.appendChild(s);
  }

  const grid = document.createElement("div");
  grid.className = "cfn-heatmap-grid";
  grid.id = gridId;
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", "365-day problem-solving activity heatmap");
  grid.style.setProperty("--heatmap-weeks", String(totalWeeks));

  const dayLookup = new Map();
  for (const col of streak.heatmap.weeks) {
    const weekEl = document.createElement("div");
    weekEl.className = "cfn-heatmap-week";
    weekEl.setAttribute("role", "row");
    for (const day of col) {
      const cell = document.createElement("div");
      if (day.inWindow) {
        dayLookup.set(day.dateKey, day);
        const level = metric === "accepted" ? day.levelAccepted : day.levelUnique;
        const fullDate = formatHeatmapFullDate(day.dateKey);
        const summary = formatHeatmapProblemSummary(day.uniqueSolvedCount);
        cell.className = `cfn-heatmap-cell${day.isToday ? " is-today" : ""}`;
        cell.setAttribute("data-level", String(level));
        cell.setAttribute("data-date", day.dateKey);
        cell.setAttribute("tabindex", "0");
        cell.setAttribute("role", "gridcell");
        cell.setAttribute("aria-label", `${fullDate} — ${summary}`);
      } else {
        cell.className = "cfn-heatmap-cell is-pad";
      }
      weekEl.appendChild(cell);
    }
    grid.appendChild(weekEl);
  }

  bodyRow.append(weekdays, grid);
  cal.append(monthsRow, bodyRow);

  const footer = document.createElement("div");
  footer.className = "cfn-heatmap-footer";

  const tierHint = document.createElement("span");
  tierHint.textContent = "0, 1, 2–3, 4–6, 7+ problems";

  const legend = document.createElement("span");
  legend.className = "cfn-heatmap-legend";
  const lessTxt = document.createElement("span");
  lessTxt.textContent = "Less";
  legend.appendChild(lessTxt);
  for (const lvl of [0, 1, 2, 3, 4]) {
    const sw = document.createElement("span");
    sw.className = "cfn-heatmap-legend-swatch";
    sw.setAttribute("data-level", String(lvl));
    sw.setAttribute("title", lvl === 0 ? "0 problems" : lvl === 1 ? "1 problem" : lvl === 2 ? "2–3 problems" : lvl === 3 ? "4–6 problems" : "7+ problems");
    legend.appendChild(sw);
  }
  const moreTxt = document.createElement("span");
  moreTxt.textContent = "More";
  legend.appendChild(moreTxt);

  footer.append(tierHint, legend);
  outer.append(cal, footer);
  container.appendChild(outer);

  if (tooltipEl) {
    const showCellTooltip = (cell) => {
      const d = dayLookup.get(cell.dataset.date);
      if (!d) return;
      tooltipEl.innerHTML = "";

      const dateEl = document.createElement("div");
      dateEl.className = "cfn-tooltip-date";
      dateEl.textContent = formatHeatmapFullDate(d.dateKey);

      // Make the daily unique problem count the unmistakable visual focal point
      const countEl = document.createElement("div");
      countEl.className = "cfn-tooltip-focal";
      if (!d.uniqueSolvedCount || d.uniqueSolvedCount <= 0) {
        countEl.textContent = "No problems solved";
      } else {
        const numSpan = document.createElement("span");
        numSpan.className = "cfn-tooltip-num";
        numSpan.textContent = String(d.uniqueSolvedCount);
        const unit = d.uniqueSolvedCount === 1 ? " problem solved" : " problems solved";
        countEl.append(numSpan, document.createTextNode(unit));
      }

      tooltipEl.append(dateEl, countEl);

      if (d.acceptedSubmissions > d.uniqueSolvedCount || (metric === "accepted" && d.acceptedSubmissions > 0)) {
        const subLine = document.createElement("div");
        subLine.className = "cfn-tooltip-sub";
        subLine.textContent = `${d.acceptedSubmissions} accepted submission${d.acceptedSubmissions === 1 ? "" : "s"}`;
        tooltipEl.appendChild(subLine);
      }

      tooltipEl.classList.remove("cfn-hidden");
      positionTooltip(tooltipEl, cell);
    };

    const hideTooltip = () => tooltipEl.classList.add("cfn-hidden");

    grid.addEventListener("mouseover", (e) => {
      const cell = e.target.closest(".cfn-heatmap-cell[data-date]");
      if (cell) showCellTooltip(cell);
    });
    grid.addEventListener("mouseleave", hideTooltip);
    grid.addEventListener("focusin", (e) => {
      const cell = e.target.closest(".cfn-heatmap-cell[data-date]");
      if (cell) showCellTooltip(cell);
    });
    grid.addEventListener("focusout", (e) => {
      if (!e.relatedTarget || !grid.contains(e.relatedTarget)) {
        hideTooltip();
      }
    });
  }
}
