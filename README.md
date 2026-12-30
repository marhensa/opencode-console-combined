# OpenCode Console: Combined

A browser extension that adds a **Combined** tab to the OpenCode Console: quota, projection, usage, logs, and pricing context on one page. One shared source builds both targets, and it uses your existing Console session — no token, no second account, no telemetry.

![Combined dashboard](assets/dashboard.jpg)

## Install

### Firefox / Zen (permanent)

Signed builds are attached to [GitHub Releases](https://github.com/marhensa/opencode-console-combined/releases/latest).

1. Download `opencode-console-combined-<version>.xpi` from the latest release.
2. `about:addons` → gear → **Install Add-on From File…** → select the `.xpi`.
3. Restart once to confirm it survives.

Installing this way persists across restarts. Only add-ons loaded through `about:debugging` are temporary and vanish when Firefox/Zen restarts.

Verify the download with `SHA256SUMS`:

```sh
sha256sum -c SHA256SUMS        # Linux / macOS
```

```powershell
Get-FileHash .\opencode-console-combined-0.1.15.xpi -Algorithm SHA256   # Windows
```

### Chrome / Edge

Chrome has no signed-file flow: load the folder in Developer mode, or publish to the Chrome Web Store.

1. `bun run build`.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. **Load unpacked** → select `dist/chrome/`.
5. Open <https://opencode.ai/console>, log in, and click **Combined** in the left sidebar, below **Usage**.

After editing, rebuild and click the reload icon on the extension card.

### Development (temporary add-on)

For quick iteration without signing: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → `dist/firefox/manifest.json`. It is lost when the browser restarts.

## Build

```
bun run build
```

Outputs:

- `dist/chrome/` — unpacked Chrome/Edge build
- `dist/firefox/` — temporary Firefox/Zen build
- `releases/opencode-console-combined-firefox.zip` — AMO upload
- `releases/opencode-console-combined-chrome.zip` — optional packaged copy

Go-estimate ratios come from <https://opencode.ai/console/go>. Run `bun run check:ratios` after pricing changes — it compares `MODEL_RATIOS` against that page and reports missing or mismatched models.

```
.
├── src/
│   ├── content.js
│   └── combined.css
├── platform/
│   ├── chrome/
│   │   └── manifest.json
│   └── firefox/
│       ├── manifest.json
│       └── background.js
├── scripts/
│   ├── build.mjs
│   └── check-ratios.mjs
├── assets/
│   └── dashboard.jpg
├── dist/                  generated, gitignored
├── releases/              generated, gitignored
├── package.json
├── README.md
└── .gitignore
```

Platform differences are limited to `platform/` and the runtime `api()` path: Firefox fetches through the background page, Chrome falls back to a direct same-origin fetch.

## Features

**Layout**
- Single-page dashboard: compact header, totals rail, Go card, logs, two charts, and the model table arranged to fit a desktop viewport.
- **Go card:** 5-hour, weekly, and monthly rows with reset countdowns, a local "Renews" date/time down to the second, and the `updated HH:MM:SS · auto 60s` stamp.
- **Totals rail:** On pace, API value, Requests, Tokens — a centered vertical column beside the Go card, for the current cycle or the last 30 days.
- **Logs:** last 20 requests in a scrollable card beside the Go card; API value per request, Go estimate on hover.

**Charts**
- **Monthly projection:** anchored to the server's `startsAt`, scaled to the Go meter, with a linear forecast and "On pace for X%".
- **Two-up:** projection and usage-by-time side by side on wide panels; stacked below 980px.
- **Usage chart:** API value or tokens; granularity Auto / Hourly / Daily / Weekly / Monthly; y-axis at max / half / zero.
- **Hourly axis:** the Hourly view covers the last 48 hours; ticks are 24-hour numbers at 3-hour marks, with full time/date in the hover tooltip.
- **Hover:** one custom tooltip style for both charts — projection shows Used %, that hour/day delta, and Requests; bars show the bucket's value and Requests. No native browser tooltips.

**Data and pricing**
- **Usage by model:** requests, input, cache read, cache write, output, and API value.
- **On pace colors:** green / yellow / orange / red at <70 / 70–84 / 85–99 / ≥100%.
- **DeepSeek badge:** only when DeepSeek is in your top 5 models by cost. Off-peak `DeepSeek [Off-peak] 50% price off`; peak `DeepSeek [Peak] normal 1x price`. Hover shows the peak window in your local timezone.
- **24-hour times** in the peak window, chart axes, tooltips, and refresh stamp.

**Behavior**
- **Cycle / 30d switch.**
- **Auto-refresh** every 60s while the panel is open and the tab is visible.
- **Bookmarkable:** opening the panel adds `#combined` to the URL; revisiting it (while signed in) reopens the panel. Closing removes the hash.
- **Close** restores the Console; the Firefox/Zen panel is a fixed overlay that survives Console re-renders.

## Data sources

All calls are same-origin to `https://opencode.ai` with `x-org-id` from the Console URL.

| Endpoint | Used for |
| --- | --- |
| `GET /console/api/go/status` | 5h/weekly/monthly meters, limits, `startsAt`, `resetsAt`, `subscriberUserId` |
| `GET /console/api/activity/go` | daily series for the monthly projection (scaled to the Go meter); also used to correct the first Cycle daily bar |
| `GET /console/api/usage/summary` | fallback totals; always `range=30d&from=…&to=…` (from `access.startsAt` for Cycle, last 30 days for 30d). Displayed totals are derived from the filtered model list, so the cards and the table agree |
| `GET /console/api/usage/cost-by-day` | chart bars; `bucket=day` full-range for Daily/Weekly/Monthly in both scopes, plus `bucket=hour` 24h windows for Cycle Hourly. Both Cycle datasets are loaded, so switching granularity is render-only |
| `GET /console/api/usage/models` | model table and the top-5 DeepSeek check |
| `GET /console/api/request-logs` | Logs |

Cycle Hourly requests 24h `bucket=hour` windows starting at the exact `access.startsAt` (via `loadCycle`) and merges them, so pre-reset usage is excluded; if a window fails, the chart subtitle is marked "first day includes pre-reset hours". Cycle Daily uses one full-range `bucket=day` query instead: because a date query includes the whole reset day, the first bar is corrected against `/activity/go`, and models used only before the exact reset (first-day totals exactly equal full-cycle totals, and absent from the exact post-reset window) are dropped from the model table and totals — a model used post-reset on day 1 but never since is kept. During the first 24.5 hours of a cycle (including the reset day, when the date range is a single day) the windowed cycle data anchored at the exact `startsAt` is used for the model table and totals instead. The 30d view is date-based with no correction.

## Units

- Money is **microCents**: `100,000,000 = $1`.
- **API value** — list-price equivalent from the Console.
- **Go usage** — billed/allowance usage; a different unit, so the two dollar figures do not match by design.

## Releasing (maintainers)

- **Firefox/Zen:** submit `releases/opencode-console-combined-firefox.zip` to [AMO](https://addons.mozilla.org/developers/) as **On your own** (unlisted) or **On this site** (listed). AMO returns the signed `.xpi`; attach it to a GitHub Release with `SHA256SUMS`.
- **Switch unlisted → listed:** existing add-on → **Manage Status & Versions** → **Upload a New Version** → **Change** → **On this site**. Do not use "Submit a New Add-on".
- **ID:** `opencode-console-combined@marhensa`, permanent after the first signing.
- **Updates:** bump `version` in `platform/firefox/manifest.json`, `platform/chrome/manifest.json`, and `package.json` (plus the README version/hash examples), rebuild, submit. AMO rejects duplicate versions.
- **Chrome:** optional Chrome Web Store listing ($5 developer account) from `releases/opencode-console-combined-chrome.zip`.

## Privacy and permissions

- **Chrome:** content script only on `https://opencode.ai/console/*`; no host permissions, no background worker.
- **Firefox/Zen:** content script plus a background page limited to `/console/api/` paths; `https://opencode.ai/*` host permission.
- No data leaves `opencode.ai`; no analytics, hosted service, or remote storage.
- The Firefox manifest declares `data_collection_permissions.required: ["none"]`.

## Known limitations

- Internal Console endpoints, not a public API; they can change.
- Per-request Go cost is not exposed; log Go values are estimates.
- 30d Hourly is disabled; weekly/monthly are client-side aggregates.
- Cycle Hourly comes from 24h windows anchored at the exact `access.startsAt`; Cycle Daily/Weekly/Monthly use day buckets with the first day corrected (see Data sources).
- Layout is tuned for desktop widths; narrow windows stack and scroll.
- No `/combined` path (the Console server would 404); the bookmark uses a client-side hash.
- Peak badge is DeepSeek-only, top-5 by cost, with a static Mon–Fri UTC 01–04 / 06–10 schedule.

## OpenCode Rune

Not supported in current dev builds: Rune accepts the install UI but its CEF engine does not load content scripts. Use Chrome/Edge or Zen.

## Backlog

- [ ] Optional Hourly for 30d (`bucket=hour` on demand, fall back to daily)
- [ ] Exact per-model Go usage if the Console exposes it
- [ ] Cumulative chart toggle
- [ ] Auto-refresh interval setting (30s / 60s / 5m)
- [ ] Inline log Go estimate
- [ ] Configurable pace thresholds
- [ ] Peak schedules for other providers
- [ ] Rune support when its extension loader lands
- [ ] Automated tests for aggregation, cycle windows, formatting

## Version

`0.1.15` — fix models used post-reset on day 1 being dropped from the table/totals in the first days of a cycle.

`0.1.1` — hourly chart window and axis cleanup; Go renewal timestamp.

`0.1.0` — first AMO signing.
