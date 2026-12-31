# CF Nexus

**Codeforces, evolved.** — Complete Dark / Light / System theme engine, rating and problem analytics, 365-day streak tracking, notification chamber styling, problemset tools, and interactive contest calendar directly inside Codeforces.

[![Version](https://img.shields.io/badge/version-1.1.0-138B55)](https://github.com/PrathamPrasad148/CF-Nexus/releases/tag/v1.1.0)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-36D98B)](#installation)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Installation

### Download

| Channel | Link | Notes |
| :--- | :--- | :--- |
| **GitHub Release ZIP (v1.1.0)** | [`CF-Nexus-v1.1.0.zip`](https://github.com/PrathamPrasad148/CF-Nexus/releases/download/v1.1.0/CF-Nexus-v1.1.0.zip) | Ready-to-extract extension package |
| **Latest Release ZIP** | [`CF-Nexus-v1.1.0.zip` (latest)](https://github.com/PrathamPrasad148/CF-Nexus/releases/latest/download/CF-Nexus-v1.1.0.zip) | Always points to the newest stable ZIP |
| **GitHub Releases Page** | [All Releases](https://github.com/PrathamPrasad148/CF-Nexus/releases) | Release notes & source archives |
| **Chrome Web Store** | *Coming soon (not yet published)* | Pending Web Store submission; use the official Release ZIP above meanwhile |

> **Requirements:** Google Chrome or any Chromium-based browser supporting Manifest V3. No Node.js runtime, npm, or build step is required to install the release ZIP.

### Install via Chrome Developer Mode (Load Unpacked)

1. Download [`CF-Nexus-v1.1.0.zip`](https://github.com/PrathamPrasad148/CF-Nexus/releases/download/v1.1.0/CF-Nexus-v1.1.0.zip) (use this release ZIP — **not** GitHub's `Source code (zip)` or `Code -> Download ZIP`).
2. Extract `CF-Nexus-v1.1.0.zip` to a permanent folder (for example, `Extract All...` into `C:\Extensions\CF-Nexus-v1.1.0`). Make sure `manifest.json` sits directly inside the folder you extract. *(If you cloned this repository directly instead of downloading the release ZIP, select the `extension` subfolder inside the repo.)*
3. Open `chrome://extensions` in your browser.
4. Enable **Developer mode** using the toggle in the top-right corner.
5. Click **Load unpacked**.
6. Select that extracted folder (`CF-Nexus-v1.1.0`, or `extension` if loading from a Git clone) containing `manifest.json`.
7. Visit [codeforces.com](https://codeforces.com/), click the floating **NEXUS** badge (or the Chrome toolbar icon), and save your Codeforces handle.

> **Troubleshooting `"Manifest file is missing or unreadable"`:** Make sure you extracted the ZIP (Chrome cannot load `.zip` files directly), downloaded **`CF-Nexus-v1.1.0.zip`** instead of `Source code (zip)`, and selected the folder that directly contains `manifest.json`.

### How to Update

1. Download the newer release ZIP from [GitHub Releases](https://github.com/PrathamPrasad148/CF-Nexus/releases).
2. Extract and replace the files inside your existing extension folder (keeping the same folder path preserves your Chrome extension ID, handle, settings, bookmarks, and notes stored in `chrome.storage.local`).
3. Open `chrome://extensions` and click the **Reload** button on the **CF NEXUS** card.

---

## Project Overview

**CF Nexus** is an open-source Chrome Manifest V3 extension built cleanly with HTML, CSS custom properties, and vanilla JavaScript. Instead of moving competitive programmers to an external website, it enhances [codeforces.com](https://codeforces.com/) directly in place using only official public Codeforces REST API endpoints (`user.info`, `user.rating`, `user.status`, `problemset.problems`, `contest.list`) with serialized rate limiting (`2.1s`), request deduplication, and local caching.

Native Codeforces lacks a complete dark/light theme across pages, MathJax/image formulas, sample blocks, Notification Chamber drawers, and calendars, while rating charts, tag weaknesses, streak counts, problem lists, and contest schedules live in separate places. CF Nexus brings these tools together inside one lightweight, theme-consistent workflow without breaking logins, submissions, or judging.

---

## Key Features & Competitive Programming Workflow

- **Theme Engine (`Dark`, `Light`, `System`)**: Synchronous `document_start` boot eliminates white flashes, tracks OS `prefers-color-scheme` changes live, supports four accent presets (`Emerald`, `Teal`, `Cyan`, `Amber`), preserves the official Codeforces logo, and keeps MathJax, LaTeX images, and sample input/output blocks readable in both themes.
- **Notification Chamber Styling**: Unified Dark and Light design-token styling for Codeforces header notifications (`.header-bell`, `.bell-details`, unread indicators, hover/focus states, empty folder text, buttons, and `/notifications`).
- **WARROOM & Rating Analytics**: Contest **Rating History** timeline (`Latest`, `Peak`, `Net`, `Contests`, rank-tier lines, compare overlay), dynamic `100`-step **Problem Ratings** & **Solved by Rating** bar charts (keeping unrated solves separate), **Tags Solved** scrollable doughnut breakdown, and unsolved **Weak-Tag Recommendations**.
- **STREAK & 365-Day Activity Grid**: GitHub-style 365-day contribution heatmap separating accepted submissions from deduplicated unique problems solved (and keeping official Codeforces contribution distinct), with non-clipped hover/focus tooltips and configurable daily solving goals.
- **Contest & Problem Activity Calendar**: Interactive 7×6 monthly calendar inside `/calendar`, expandable in `/contests`, and integrated as the **CALENDAR** tab in the extension dashboard—complete with month/year/filter dropdowns, prev/next month dates, today/selected highlights, tooltips, day-detail popovers, and jQuery UI Datepicker / FullCalendar styling.
- **Post-Contest Upsolve, Topic Ladders & Mashup Practice**: Automatic per-contest Upsolve Queue separating failed attempts from unreached round problems; rating-ordered Topic Ladders with solved progress bars; and a custom Mashup / Virtual Generator with built-in solve timer.
- **Contest Reminders, Live-Contest Guard & Backups**: Chrome alarm/notification alerts ahead of upcoming Codeforces rounds (`15m`/`30m`/`60m`/`120m` configurable); automatic spoiler/tag/recommendation hiding while competing in active rounds; and full JSON **Backup & Restore** for settings, bookmarks, lists, and per-problem notes.
- **Problemset, Statement & Standings Tools**: Client-side Problemset rating/tag/status filtering, sorting, bookmarks & personal lists; adjustable statement typography width/font, spoiler tag toggle, sample copy buttons, per-problem auto-saved notes, solving timer; and live contest countdowns + friend tracking in standings.

---

## Screenshots

| Feature | Preview |
| :--- | :--- |
| **WARROOM Analytics & Rating Graph (Dark)** | ![WARROOM Analytics and Rating Graph](docs/screenshots/profile-warroom-dark.png) |
| **Problem Ratings & Tags Solved Charts** | ![Problem Ratings and Tags Solved](docs/screenshots/profile-ratings-tags-dark.png) |
| **365-Day Activity Heatmap & Tooltip** | ![365-Day Activity Heatmap](docs/screenshots/activity-heatmap-dark.png) |
| **Contest & Activity Calendar (Dark)** | ![Calendar Dark Mode](docs/screenshots/calendar-dark.png) |
| **Calendar & Floating Panel (Light)** | ![Calendar Light Mode](docs/screenshots/calendar-light.png) |
| **Practice: Upsolve, Ladders & Mashup** | ![Practice Workspace](docs/screenshots/practice-dark.png) |
| **Notification Chamber (Dark Mode)** | ![Notification Chamber Dark Mode](docs/screenshots/notifications-dark.png) |
| **Problem Page, Formulas & Notes (Dark)** | ![Problem Statement Dark Mode](docs/screenshots/problem-dark.png) |
| **CF Nexus Settings Dashboard** | ![Settings Dashboard](docs/screenshots/settings-dark.png) |

---

## Technology Stack

- **Platform**: Chrome Extension Manifest V3 (`storage`, `alarms`, and `notifications` permissions, host access scoped strictly to `https://codeforces.com/*`, MV3 module service worker).
- **UI & Charts**: Plain HTML, centralized CSS custom properties, vanilla ES modules, and custom SVG charts & calendar grids (zero external frontend frameworks or runtime bundlers).
- **Data Layer**: Centralized Codeforces REST API client with TTL caching and quota-safe cache eviction in `chrome.storage.local`.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for architecture and theme guidelines.

Run unit tests and build the release archive locally:

```bash
node --test tests/*.test.mjs
python scripts/build_release.py
```

## License

Released under the **MIT License** — see [LICENSE](LICENSE).

## Author & Repository

- **Author:** Pratham Prasad
- **GitHub Repository:** [PrathamPrasad148/CF-Nexus](https://github.com/PrathamPrasad148/CF-Nexus)
