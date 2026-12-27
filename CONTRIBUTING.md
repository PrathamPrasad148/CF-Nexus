# Contributing to CF NEXUS

Thank you for helping improve **CF NEXUS**.

## Engineering Guidelines

1. **Zero Build Dependencies in `extension/`**: Keep all extension files in plain HTML, CSS, and vanilla JavaScript compatible with Chrome Manifest V3 CSP (`script-src 'self'`).
2. **Theme Purity**:
   - All theming must use CSS variables in `extension/css/theme-tokens.css` and `extension/css/cf-redesign.css`.
   - Never use `filter: invert(...)` to simulate dark mode.
   - Keep injected `.cfn-*` styles isolated so they do not conflict with Codeforces layouts or forms.
3. **Analytical Integrity**:
   - Never fabricate statistics or counts.
   - Keep official Codeforces contribution, accepted submissions, unique solved problems, and daily activity strictly separate.
4. **Codeforces API Etiquette**:
   - All API requests must go through the centralized rate-limited client in `extension/js/background.js` and `extension/js/shared/api.js` (`>= 2100ms` spacing, request deduplication, TTL caching).

## Testing & Release Packaging

1. Load `extension/` via `chrome://extensions` -> **Load unpacked** to test live on `https://codeforces.com/*`.
2. Run unit tests:
   ```bash
   node --test tests/theme.test.mjs tests/analytics.test.mjs tests/streak.test.mjs tests/api_cache.test.mjs
   ```
3. Build and validate the clean release ZIP:
   ```bash
   python scripts/build_release.py
   ```
