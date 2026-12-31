# Changelog

All notable changes to **CF Nexus** are documented in this file.

## [1.1.1] - 2026-12-31

Reliability, security, concurrency, and input-validation hardening across the extension.

### Fixed
- **Backup Validation & Confirmation Guards (`storage.js`, `dashboard.js`)**: Strictly requires `app === "CF-NEXUS"` and valid `settings` object on JSON restore, rejects reserved/malformed note and `upsolveIgnored` keys, validates bookmark fields (`contestId`, alphanumeric `index`, `rating`), and adds inline confirmation prompts before backup restore or **Reset All Settings**.
- **Cross-Tab Storage Atomicity (`storage.js`, `problem-enhancer.js`, `problemset-enhancer.js`, `contest-enhancer.js`, `dashboard.js`)**: Introduced serialized `updateSettings()` updates so concurrent bookmark, personal list, tracked-friend, and upsolve dismissal changes across open tabs no longer overwrite each other.
- **API & Mid-Load Race Guards (`api.js`, `background.js`, `dashboard.js`, `problem-enhancer.js`, `problemset-enhancer.js`, `profile-enhancer.js`, `floating-panel.js`, `contest-enhancer.js`)**: Preserves fetched submissions when storage quota rejects caching; serializes `syncContestReminders` via `reminderSyncChain`; enforces fail-closed Live-Contest Guard checks before revealing problem tags/related/recommended links; adds explicit loading/empty/error states and Retry/Change Handle controls; eliminates focus/scroll/input disruption during delayed API completions; and adds a loading spinner + sequence guard to the expandable `/contests` calendar drawer.
- **XSS, Handle Validation & Search (`charts.js`, `problemset-enhancer.js`, `contest-enhancer.js`, `dashboard.js`)**: Escapes legend/problem/URL metadata across all HTML templates, validates Codeforces handle syntax when adding tracked friends in Settings and Standings, and matches compact problem IDs (e.g. `1950F`) in Problemset and Upsolve search bars.
- **Mobile Layout & Dynamic Versioning (`nexus-ui.css`, `app-pages.css`, `popup.html`, `popup.js`)**: Fixes horizontal overflow at `390px` across all Dashboard tabs and populates the popup version badge dynamically from `manifest.json`.

## [1.1.0] - 2026-12-31

Contest-day safety, contest reminders, portable backups, and post-contest practice suite.

### Added
- **Automatic Per-Contest Upsolve Queue (`analytics.js`, `dashboard.js`)**:
  - Builds a post-contest queue from rounds you competed in (`user.rating` + `user.status` + `problemset.problems`), separating attempted-but-failed problems from unreached round problems, with filters, bookmarking, and dismissal/restore controls under Dashboard **PRACTICE**.
- **Topic Ladders & Mashup / Virtual Generator (`practice.js`, `dashboard.js`)**:
  - Curated topic progressions across dynamic `100`-point rating tiers (`800–1200`, `1200–1600`, `1600–2000`, `2000–2400`) tracking solved/attempted progress bars.
  - Seeded random **Mashup Generator** filtered by count, rating range, tags, and solved exclusion with built-in virtual practice timer.
- **Live-Contest Safety Guard (`analytics.js`, `problem-enhancer.js`, `problemset-enhancer.js`)**:
  - Automatically detects active `"CODING"` rounds from `contest.list` and pauses tag spoilers, `Related` recommendations, and Problemset weak-tag recommendations during active rounds.
- **Browser Contest Reminders (`manifest.json`, `reminders.js`, `background.js`, `dashboard.js`)**:
  - Uses Chrome `alarms` and `notifications` permissions to schedule browser notifications ahead of upcoming Codeforces contests (`15m`, `30m`, `60m`, or `120m` configurable lead time), opens the round page on click, and includes a Settings test trigger.
- **Backup & Restore (`storage.js`, `background.js`, `dashboard.js`)**:
  - Exports and restores settings, bookmarks, personal problem lists, upsolve dismissals, and all `cfn_note_*` local problem notes as a clean portable JSON file without transient API cache bloat.

## [1.0.0] - 2026-12-28

First complete public release of **CF Nexus** (`https://github.com/PrathamPrasad148/CF-Nexus`).

### Features & Architecture
- **Theme Engine & Global Redesign (`theme-tokens.css`, `cf-redesign.css`, `theme.js`, `boot.js`)**:
  - Three-state theme mode (`Dark`, `Light`, `System`) with instant cross-tab sync via `chrome.storage.local` and zero-flash `document_start` boot mirroring.
  - Pure CSS-variable design system with curated accent presets (`Emerald`, `Teal`, `Cyan`, `Amber`).
  - Preserves the official Codeforces logo colors and aspect ratio across Dark and Light modes without distortive `invert()` filters.
  - Dark-mode readability fixes for sample input/output blocks, `Copy` controls, MathJax equations, targeted TeX formula/diagram image classification via `MutationObserver`, code blocks, tables, alerts, and user rank badges.
- **Notification Chamber Styling (`cf-redesign.css`)**:
  - Complete CSS-token styling across Dark and Light modes for `.header-bell`, `.bell-details` dropdown drawer, unread vs. read rows, hover/focus-within states, timestamps, empty-folder state, action buttons, footer link, and `/notifications` page items, while keeping `.bell-details__proto` hidden and clamping drawer bounds inside the viewport.
- **Rating Graphs (`charts.js`, `analytics.js`, `nexus-ui.css`)**:
  - Contest **Rating History** graph featuring summary strip (`Latest`, `Peak`, `Net`, `Contests`), left/bottom axes, dashed rank-tier guidelines with tier labels, vertical hover scrub guide, accessible `tabindex="0"` focus tooltips, and multi-user compare legend.
  - **Problem Ratings** bar chart with summary strip (`Range`, `Median`, `Average`, `Peak`, `Unrated`), top-capped tier bars, baseline rank-tier track, focus tooltips, sibling dimming, and **Solved by Rating** scaling that excludes unrated overflow skew from rated bars.
  - **Tags Solved** interactive SVG doughnut chart with sorted scrollable legend and weak-tag mastery filtering.
- **Problem Grids (`charts.js`, `streak.js`, `problemset-enhancer.js`, `cf-redesign.css`)**:
  - GitHub-style **365-Day Activity Heatmap** with high-contrast 5-tier Dark/Light emerald progression, bounded compact calendar proportions, aligned month/weekday labels, `Less ... More` legend, non-clipped focal hover/keyboard tooltips, and native Codeforces SVG heatmap Dark Mode styling.
  - Codeforces **Problemset Grid Explorer** with flex row actions (`AC` / `Tried` / bookmarks), wider `Min rating` / `Max rating` inputs, comfortable cell padding, rating/tag/status filters, sorting, personal lists, weak-tag recommendations, and responsive table scrolling.
- **Interactive Contest & Activity Calendar (`calendar.js`, `contest-enhancer.js`, `dashboard.js`, `cf-redesign.css`)**:
  - Full monthly 7×6 Calendar mounted on `https://codeforces.com/calendar`, expandable inside `/contests`, and integrated as the `CALENDAR` tab in the extension Dashboard.
  - Supports month/year/filter dropdowns, `<` / `Today` / `>` navigation, clickable adjacent prev/next month dates, today & selected date states, contest phase badges & daily solved indicators, tooltips, and accessible Day Detail popovers (`Escape` / Close / outside click).
  - Tokenized Dark & Light CSS coverage for jQuery UI Datepicker (`.ui-datepicker`), FullCalendar (`.fc`), and `.CalendarPage_calendar`.
- **Popup, Floating Panel, Problem Pages & Background Engine**:
  - Draggable, collapsible Floating Panel with resize viewport clamping, upfront handle validation, and Retry / Change Handle recovery.
  - Problem statement enhancer with width/font controls, sample copy buttons, spoiler tag toggle, auto-saved local notes, timer, related problems, and `Prev / Next` navigation (including split indices like `G1`/`G2`).
  - Rate-limited Codeforces API background service worker (`user.info`, `user.rating`, `user.status`, `problemset.problems`, `contest.list`) with request deduplication and quota-safe TTL caching.
- **Packaging**:
  - Clean installable release ZIP `CF-Nexus-v1.0.0.zip` with `manifest.json` directly at the archive root so Windows/macOS/Linux extractors create a ready-to-load extension folder.
