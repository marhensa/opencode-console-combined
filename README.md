# OpenCode Console: Combined

A browser extension that adds a **Combined** tab to the OpenCode Console, putting quota, projection, usage, logs, and pricing context on one page.

Two targets, one shared source:

- `dist/chrome/` — Chrome / Edge (MV3, direct content-script fetch)
- `dist/firefox/` — Firefox / Zen (MV3, background-page fetch)

Both read the Console's own same-origin API with your existing login. No token, no separate account, no telemetry.

![Combined dashboard](assets/screenshot.jpg)

---

## Download (Firefox / Zen)

Signed builds are attached to [GitHub Releases](https://github.com/marhensa/opencode-console-combined/releases/latest).

1. Download `opencode-console-combined-<version>.xpi` from the latest release.
2. `about:addons` → gear → **Install Add-on From File…** → select the `.xpi`.
3. Restart the browser once to confirm it persists.

This is the permanent install. A temporary add-on loaded from `about:debugging` disappears every time Firefox/Zen restarts.

Each release also includes `SHA256SUMS`. On Linux/macOS:

```sh
sha256sum -c SHA256SUMS
```

On Windows (PowerShell), compare the hash manually:

```powershell
Get-FileHash .\opencode-console-combined-0.1.0.xpi -Algorithm SHA256
```

Chrome/Edge have no signed-file flow; use the unpacked folder instead (see below).

---

## Repo layout

```
src/                  shared content script and styles
  content.js
  combined.css
platform/
  chrome/manifest.json
  firefox/manifest.json
  firefox/background.js
scripts/build.mjs     copies src + platform, writes zips
dist/                 generated, gitignored
releases/             generated .zip
assets/screenshot.jpg README screenshot
```

The only platform differences live in `platform/` and in the runtime `api()` path: Firefox uses the background page, Chrome falls back to a direct same-origin fetch.

---

## Build

```
bun run build
```

Produces:

- `dist/chrome/` — load unpacked
- `dist/firefox/` — temporary add-on
- `releases/opencode-console-combined-firefox.zip` — AMO upload (AMO returns the signed `.xpi` after signing)
- `releases/opencode-console-combined-chrome.zip` — optional packaged copy

After editing `src/`, run the build and reload the extension.

---

## Features

- **One-page layout:** compact header, totals rail, Go card, logs, charts, and model table arranged to fit a desktop viewport without scrolling.
- **Go card:** 5-hour, weekly, and monthly rows with reset countdowns, a "Renews" date, and the `updated HH:MM:SS · auto 60s` stamp.
- **Totals rail:** On pace, API value, Requests, Tokens — a compact, centered vertical column beside the Go card, for the current cycle or the last 30 days.
- **Monthly projection:** current cycle only, anchored to the server's `startsAt`, scaled to the Go meter, with a linear forecast and "On pace for X%".
- **Projection hover:** guide line and tooltip with the date/time, cumulative Used %, that hour/day delta, and Requests.
- **Two-up charts:** projection and usage-by-time side by side on wide panels, stacked below 980px.
- **Chart:** API value or tokens; granularity Auto / Hourly / Daily / Weekly / Monthly; y-axis labels at max / half / zero.
- **Chart hover:** one custom tooltip style for the projection and the bars; bars show the bucket's API value or tokens plus Requests. No native browser tooltips anywhere.
- **On pace card:** colored green / yellow / orange / red at <70 / 70–84 / 85–99 / ≥100%.
- **Usage by model:** requests, input, cache read, cache write, output, API value, and estimated Go usage.
- **Logs:** last 20 requests in a scrollable card beside the Go card; API value per request, Go estimate on hover.
- **DeepSeek price badge:** appears only when DeepSeek is in your top 5 models by cost. Off-peak: `DeepSeek [Off-peak] 50% price off`; peak: `DeepSeek [Peak] normal 1x price`. Hover shows `Peak window time: 08–11 to 13–17 GMT+7` in your local timezone.
- **Auto-refresh:** every 60s while the panel is open and the tab is visible; the timestamp lives in the Go card.
- **24-hour times:** peak windows, chart axes, tooltips, and the refresh stamp.
- **Cycle / 30d switch.**
- **Exact cycle windows:** uses the server's `startsAt` with `since=`, chunked into 24h windows anchored at the reset, so pre-reset usage (including GLM) is excluded.
- **Bookmarkable view:** opening the panel adds `#combined` to the URL; visiting that URL later (while signed in) reopens it automatically. Closing removes the hash.
- **Close** restores the Console. In Firefox/Zen the panel is a fixed overlay so Console re-renders cannot remove it.

---

## Install — Chrome / Edge

Chrome has no signed-file distribution; the only off-store route is loading the folder in Developer mode (or publishing to the Chrome Web Store).

1. `bun run build`.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `dist/chrome/` (the folder with `manifest.json`).
5. Open <https://opencode.ai/console>, log in normally.
6. Click **Combined** next to Activity.

Load unpacked persists across restarts. After editing files, rebuild, click the reload icon on the extension card, then refresh the Console tab.

---

## Install — Firefox / Zen (temporary)

For daily use, install the signed `.xpi` from **Download** above — this section is for development only, and the add-on is lost on every browser restart.

1. `bun run build`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select `dist/firefox/manifest.json`.
5. Open <https://opencode.ai/console>, log in.
6. Click **Combined** next to Activity.

Temporary add-ons disappear when Firefox/Zen restarts. Load it again after a restart, or make it permanent with the unlisted AMO flow below.

---

## Publish unlisted (Firefox / Zen permanent)

AMO **unlisted** means “self-distributed”: Mozilla signs it, but it is not listed publicly.

1. Run `bun run build` so `releases/opencode-console-combined-firefox.zip` exists (contents at the zip root).
2. Sign in at <https://addons.mozilla.org/developers/>.
3. **Submit a New Add-on** → choose **On your own** (unlisted).
4. Upload the zip and wait for validation/signing, usually minutes for an unlisted add-on.
5. Download the signed `.xpi`.
6. In Zen: `about:addons` → gear → **Install Add-on From File…** → select the `.xpi`.
7. It now persists across restarts.

To update later: bump `version` in `platform/firefox/manifest.json`, rebuild, submit a new version on AMO, download the new signed `.xpi`, install it.

Notes:

- The add-on ID is `opencode-console-combined@marhensa`. It becomes permanent after the first signing, so decide before submitting.
- Alternative, if your Zen build still honors it: set `xpinstall.signatures.required = false` in `about:config`, then install the unsigned `.xpi` directly. Many release builds ignore this pref; AMO signing is the reliable route.

---

## OpenCode Rune

Not supported yet. In current Rune dev builds the install UI accepts the extension, but the CEF engine does not load content scripts: the engine starts without `--load-extension`, and its profile contains only the built-in PDF viewer. Use Chrome/Edge or Zen until Rune’s extension loader is wired.

---

## Data sources

All calls are same-origin to `https://opencode.ai` and send `x-org-id` from the console URL.

| Endpoint | Used for |
| --- | --- |
| `GET /console/api/go/status` | 5h/weekly/monthly meters, limits, `startsAt`, `resetsAt`, `subscriberUserId` |
| `GET /console/api/activity/go` | fallback daily series for the projection |
| `GET /console/api/usage/summary` | totals; `range=24h&since=…` for cycle, `range=30d&from=…&to=…` for 30d |
| `GET /console/api/usage/cost-by-day` | chart bars; `bucket=hour` for cycle windows, `bucket=day` for 30d |
| `GET /console/api/usage/models` | Usage by model, and the top-5 check for the DeepSeek badge |
| `GET /console/api/request-logs` | Logs |

The cycle path requests 24h windows starting at the exact `access.startsAt` and sums them. A window failure is marked with **“first day includes pre-reset hours”**. The 30d path is date-based and daily.

---

## Units

- Money is stored as **microCents**: `100,000,000 = $1`.
- **API value** = list-price equivalent from the Console.
- **Go usage** = billed/allowance usage. A different unit; the two dollar figures do not match by design.
- **Go usage (est.)** = API value ÷ the plan’s per-model ratio (DeepSeek `100/60`, GLM-5.3 `200/60`, GPT-6 Luna `15/60`, fallback `2`). Not billed data.
- **Logs** show API value; the Go estimate is on hover.

---

## Privacy and permissions

- Chrome: content script only on `https://opencode.ai/console/*`; no host permissions, no background worker.
- Firefox/Zen: content script plus a background page that only allows paths starting with `/console/api/`; `https://opencode.ai/*` host permission is required for those fetches.
- No data is sent anywhere except `opencode.ai`. No analytics, no hosted service, no remote storage.
- The Firefox manifest declares `data_collection_permissions.required: ["none"]` (AMO requirement for new extensions).

---

## Known limitations

- These are internal Console endpoints, not a public API; they can change.
- Per-request Go cost is not exposed; log Go values are estimates.
- 30d Hourly is disabled (that view fetches daily buckets); weekly/monthly are client-side aggregates.
- Cycle data is hourly, not minute-level; the window boundary is exact to the second.
- Layout is tuned for desktop widths; narrow windows stack sections and will scroll.
- A `/combined` path is not possible (the Console server would 404); the bookmark uses a client-side `#combined` hash instead.
- Peak badge is DeepSeek-only and appears only when DeepSeek is in your top 5 models by cost; display is localized (24-hour), rule is Mon–Fri UTC 01–04 and 06–10.
- Rune’s engine does not load extensions in current dev builds.

---

## Backlog

- [ ] Optional Hourly for 30d: fetch `bucket=hour` on demand, fall back to daily.
- [ ] Exact per-model Go usage if the Console ever exposes it.
- [ ] Cumulative chart toggle.
- [ ] Auto-refresh interval setting (30s / 60s / 5m).
- [ ] Inline log Go estimate instead of hover-only.
- [ ] Configurable pace thresholds (currently 70 / 85 / 100).
- [ ] Peak schedules for other models/providers.
- [ ] Rune native support when its extension loader lands.
- [ ] Signed AMO release/update flow.
- [ ] Tests for aggregation, cycle windows, and formatting.

---

## Version

`0.1.0` — local/unlisted builds.
