# CF Nexus

> **Codeforces, evolved.** — Complete Dark/Light/System theme suite, analytics, streak heatmap, problemset tools, notification styling, and contest calendar directly inside Codeforces.

[![Version](https://img.shields.io/badge/version-1.0.0-138B55)](https://github.com/PrathamPrasad148/CF-Nexus/releases/tag/v1.0.0)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-36D98B)](#installation)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## Direct Download

- **Download ZIP (v1.0.0):** [`CF-Nexus-v1.0.0.zip`](https://github.com/PrathamPrasad148/CF-Nexus/releases/download/v1.0.0/CF-Nexus-v1.0.0.zip)
- **Latest Release ZIP:** [`CF-Nexus-v1.0.0.zip` (latest)](https://github.com/PrathamPrasad148/CF-Nexus/releases/latest/download/CF-Nexus-v1.0.0.zip)
- **All Releases:** [GitHub Releases](https://github.com/PrathamPrasad148/CF-Nexus/releases)

---

## 1. What Is CF Nexus?

**CF Nexus** is a free, open-source Chrome Manifest V3 extension for [Codeforces](https://codeforces.com/). It enhances the official Codeforces website in place using plain HTML, CSS, and vanilla JavaScript — with no backend server, no account creation, no build tools required to run, and only official Codeforces API endpoints.

## 2. What Problem Does It Solve?

Competitive programmers use Codeforces daily for contests, upsolving, and editorial reading, yet the native interface has practical gaps:

- No native Dark / Light / System theme support across pages, sample input/output blocks, MathJax/image formulas, Notification Chamber dropdowns, or calendars.
- Scattered profile insights: contest rating progression, rating distribution, tag coverage, weak topics, and daily streaks require switching across multiple external tools.
- Minimal client-side filtering, personal lists, notes, timers, or friend tracking inside Problemset, Problem, and Contest pages.

CF Nexus solves these directly on `https://codeforces.com/*` while keeping logins, submissions, judging, and original Codeforces branding intact.

## 3. Key Features

### Theme Engine (Dark, Light & System)
- **Dark Mode, Light Mode, and System Default**: Follows OS `prefers-color-scheme` live in System mode, with four accent presets (`Emerald`, `Teal`, `Cyan`, `Amber`).
- **Zero-Flash Page Load**: Synchronously restores theme attributes at `document_start` and syncs across tabs via `chrome.storage.local`.
- **Full Site Coverage**: Consistent CSS-token styling across Codeforces navigation, homepage, official logo contrast, Notification Chamber (`.header-bell`, `.bell-details`, `/notifications`), sample test blocks, MathJax & LaTeX image formulas, editorials, tables, pagination, and jQuery UI / FullCalendar widgets.

### WARROOM & Analytics
- **Contest Rating History Graph**: Interactive SVG timeline with rank-tier guidelines, summary stats (`Latest`, `Peak`, `Net`, `Contests`), keyboard focus support, and handle comparison overlay.
- **Problem Ratings & Difficulty Charts**: Dynamic `100`-step bar charts grouping uniquely solved problems by rating while keeping unrated problems separate.
- **Tags Solved & Weak-Tag Intelligence**: Scrollable tag breakdown doughnut chart sorted by solve count, strongest vs. friction tags, and unsolved weak-tag recommendations.

### STREAK & 365-Day Activity Grid
- **GitHub-Style 365-Day Heatmap**: Separates daily accepted submissions from deduplicated unique problems solved per day, and keeps official Codeforces contribution score distinct.
- **Accessible Tooltips & Summaries**: Hover and keyboard-focus tooltips showing exact full date and unique solve counts, plus current/longest streaks, daily goals, and 12-month bar trends.

### Interactive Contest & Activity Calendar
- **Dedicated Dashboard Tab & `/calendar` Integration**: 7×6 month grid with month/year/filter dropdowns, `Prev` / `Today` / `Next` controls, previous/next month date cells, today/selected highlights, contest phase badges, daily AC indicators, tooltips, and day-detail popovers.

### Problemset, Problem Statement & Contest Tools
- **Problemset Grid Explorer**: Search by ID/name, filter by rating range, tag, solved/attempted/bookmarked status, sort columns, organize personal lists (`To Upsolve`, `Must Revisit`, custom lists), and view difficulty spread.
- **Problem Pages**: Statement width (`760px`, `920px`, `Full`), font size (`14`–`16px`), spoiler tag toggle, sample copy buttons, bookmarks, local auto-saved notes, solving timer, related problems, and adjacent problem links.
- **Contests & Standings**: Live countdown cards via `contest.list`, logged-in user and tracked-friend row highlighting, and per-contest performance summary.

## 4. Workflow Benefits for Competitive Programmers

- **Track consistency honestly**: Separate unique solves from repeated accepted submissions and set an adjustable daily problem goal.
- **Diagnose rating & tag gaps**: Pair rating progression with per-rating solve counts and unsolved-attempt friction tags to pick targeted upsolve problems.
- **Organize contests & practice**: Browse upcoming/past rounds on the monthly calendar alongside active solve days, bookmark problems into personal lists, and keep per-problem solution notes locally in Chrome.

## 5. Screenshots

| Feature | Preview |
| :--- | :--- |
| **WARROOM Analytics & Rating Graph (Dark)** | ![WARROOM Analytics and Rating Graph](docs/screenshots/profile-warroom-dark.png) |
| **Problem Ratings & Tags Solved Charts** | ![Problem Ratings and Tags Solved](docs/screenshots/profile-ratings-tags-dark.png) |
| **365-Day Activity Heatmap & Tooltip** | ![365-Day Activity Heatmap](docs/screenshots/activity-heatmap-dark.png) |
| **Contest & Activity Calendar (Dark)** | ![Calendar Dark Mode](docs/screenshots/calendar-dark.png) |
| **Calendar & Floating Panel (Light)** | ![Calendar Light Mode](docs/screenshots/calendar-light.png) |
| **Notification Chamber (Dark Mode)** | ![Notification Chamber Dark Mode](docs/screenshots/notifications-dark.png) |
| **Problem Page, Formulas & Notes (Dark)** | ![Problem Statement Dark Mode](docs/screenshots/problem-dark.png) |
| **CF Nexus Settings Dashboard** | ![Settings Dashboard](docs/screenshots/settings-dark.png) |

## 6. Installation

### Requirements
- Google Chrome or a Chromium-based browser supporting Manifest V3 extensions.
- No Node.js, npm, or build step is required to install the distributed extension.

### Install via Developer Mode (Load Unpacked)
1. Download [`CF-Nexus-v1.0.0.zip`](https://github.com/PrathamPrasad148/CF-Nexus/releases/download/v1.0.0/CF-Nexus-v1.0.0.zip) from the [v1.0.0 Release](https://github.com/PrathamPrasad148/CF-Nexus/releases/tag/v1.0.0).
2. Extract the ZIP archive to a permanent folder on your computer (for example, `C:\Extensions\CF-Nexus` or `~/Extensions/CF-Nexus`). Make sure you keep this folder and verify that `manifest.json` sits directly inside the extracted `CF-Nexus` folder.
3. Open `chrome://extensions` in your browser address bar.
4. Enable **Developer mode** using the toggle in the top-right corner.
5. Click **Load unpacked**.
6. Select the extracted `CF-Nexus` folder (containing `manifest.json`).
7. Visit [codeforces.com](https://codeforces.com/), click the floating **NEXUS** pill or the browser toolbar icon, and enter your Codeforces handle.

### How to Update
1. Download the newer release ZIP from [GitHub Releases](https://github.com/PrathamPrasad148/CF-Nexus/releases).
2. Extract it and replace the contents of your existing unpacked `CF-Nexus` folder (keeping the same folder path preserves your Chrome extension ID and saved `chrome.storage.local` settings, bookmarks, and notes).
3. Open `chrome://extensions` and click the **Reload** icon on the **CF NEXUS** card.

## 7. Technology Stack

- **Chrome Extension Platform**: Manifest V3 (`storage` permission, host permission scoped strictly to `https://codeforces.com/*`, MV3 background service worker).
- **Frontend**: Plain HTML, CSS Custom Properties (`theme-tokens.css`, `cf-redesign.css`, `nexus-ui.css`, `app-pages.css`), and vanilla ES-module JavaScript.
- **Data Visualizations**: Custom accessible inline SVG charts & heatmap grids.
- **External API**: Official public Codeforces REST API (`user.info`, `user.rating`, `user.status`, `problemset.problems`, `contest.list`) with `2.1s` serialized rate limiting, deduplication, and quota-safe TTL caching.

## 8. Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting pull requests.

To run unit tests and build a release archive locally:

```bash
node --test tests/*.test.mjs
python scripts/build_release.py
```

## 9. License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) for full text.

## 10. Author & Repository

- **Author:** Pratham Prasad
- **GitHub Repository:** [PrathamPrasad148/CF-Nexus](https://github.com/PrathamPrasad148/CF-Nexus)
