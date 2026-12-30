// OpenCode Console: Combined
// Adds a "Combined" tab to the OpenCode Console (https://opencode.ai/console/org_...)
// showing Go limits, monthly projection, daily cost, totals and recent logs on one page.
//
// Data comes from the Console's own same-origin API, so the tab uses your existing
// session cookie. Endpoints are internal and may change with a Console update.
(() => {
  'use strict';
  if (window.__ocqCombinedLoaded) return;
  window.__ocqCombinedLoaded = true;

  const PANEL_ID = 'ocq-combined';
  const state = {
    orgId: null,
    active: false,
    panel: null,
    tab: null,
    hidden: [],
    data: null,
    metric: 'cost',
    granularity: 'auto',
    timer: null,
    hoverSvg: null,
    tip: null,
    textTip: null,
    scope: 'cycle',
    cycleCache: null,
    refreshing: false,
    indicator: null,
    openedHref: null,
    lastRoute: location.pathname + location.search,
  };

  // ---------- formatting ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  // Console money is in "microCents": 100,000,000 = $1.
  const mcToUsd = (v) => Number(v || 0) / 1e8;
  const pctOf = (used, limit) => (Number(limit) ? (Number(used) / Number(limit)) * 100 : 0);

  function fmtPct(p) {
    if (!isFinite(p)) return '0%';
    if (p > 0 && p < 0.1) return '<0.1%';
    return Math.floor(p) + '%';
  }
  function fmtDur(ms) {
    if (!ms) return '';
    if (ms < 1000) return Math.round(ms) + 'ms';
    const s = ms / 1000;
    if (s < 60) return s.toFixed(s < 10 ? 1 : 0) + 's';
    const m = Math.floor(s / 60);
    const r = Math.round(s % 60);
    return m + 'm' + (r ? ' ' + r + 's' : '');
  }
  function fmtUsd(d) {
    const n = Number(d) || 0;
    if (n === 0) return '$0.00';
    if (n >= 1000) return '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n >= 0.01) return '$' + n.toFixed(2);
    return '$' + n.toFixed(4);
  }
  function fmtInt(n) { return Number(n || 0).toLocaleString(); }
  function fmtTokens(n) {
    n = Number(n || 0);
    if (n >= 1e9) return (n / 1e9).toFixed(3) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(n);
  }
  function fmtCountdown(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    if (!isFinite(ms)) return '';
    if (ms <= 0) return 'now';
    const mins = Math.floor(ms / 60000);
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm';
  }
  function timeAgo(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return s + 's ago';
    const m = Math.round(s / 60);
    if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60);
    return h + 'h ' + (m % 60) + 'm ago';
  }
  function fmtDate(d) {
    return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  function fmtDateTime(d) {
    const dt = new Date(d);
    const date = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const time = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    return date + ' ' + time;
  }
  const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
  const dayStartUTC = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

  // ---------- api ----------
  function parseOrg() {
    const m = location.pathname.match(/\/console\/(org_[A-Za-z0-9]+)/);
    return m ? m[1] : null;
  }

  async function api(path) {
    // Firefox/Zen: fetch from the background page so the request carries the
    // extension's host permission and the Console session cookies.
    if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.sendMessage) {
      const res = await browser.runtime.sendMessage({ type: 'ocq-fetch', path: path, orgId: state.orgId });
      if (!res || !res.ok) throw new Error(path + ' -> HTTP ' + (res ? res.status : 'no response'));
      return JSON.parse(res.text);
    }
    const res = await fetch(location.origin + path, {
      credentials: 'include',
      headers: { accept: 'application/json', 'x-org-id': state.orgId },
    });
    if (!res.ok) throw new Error(path + ' -> HTTP ' + res.status);
    return res.json();
  }

  // ---------- theme ----------
  function detectTheme() {
    const bg = getComputedStyle(document.body).backgroundColor || '';
    const nums = bg.match(/\d+/g);
    if (!nums) return 'dark';
    const [r, g, b] = nums.map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 128 ? 'light' : 'dark';
  }

  function fmtHour(iso) {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }

  function peakNow() {
    // Rule is UTC (Mon-Fri 01:00-04:00 and 06:00-10:00), so this is correct in any timezone.
    const now = new Date();
    const day = now.getUTCDay();
    const h = now.getUTCHours() + now.getUTCMinutes() / 60;
    return day >= 1 && day <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
  }

  function tzLabel() {
    const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date());
    const p = parts.find((x) => x.type === 'timeZoneName');
    return p ? p.value : '';
  }

  function localHour(utcHour) {
    const now = new Date();
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0, 0));
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':00', '');
  }

  function peakRangesLocal() {
    return localHour(1) + '–' + localHour(4) + ' · ' + localHour(6) + '–' + localHour(10);
  }

  function peakWindowTip() {
    return 'Peak window time: ' + localHour(1) + '–' + localHour(4) + ' to ' +
      localHour(6) + '–' + localHour(10) + ' ' + tzLabel();
  }

  function deepSeekUsed() {
    const items = (state.data && state.data.usage && state.data.usage.models && state.data.usage.models.items) || [];
    return items.slice(0, 5).some((m) => /deepseek/i.test(String(m.model || '') + ' ' + String(m.provider || '')));
  }

  // API value per $60 of Go allowance, from https://opencode.ai/console/go
  // Verify with: bun run check:ratios
  const MODEL_RATIOS = {
    'deepseek-v4.1-flash': 100 / 60,
    'deepseek-v4-pro': 15 / 60,
    'glm-5.4': 15 / 60,
    'glm-5.3': 200 / 60,
    'glm-5.3-flash': 60 / 60,
    'hy4-flash': 100 / 60,
    'hy4': 60 / 60,
    'hy4-preview': 30 / 60,
    'hy3': 60 / 60,
    'gpt-6-luna': 15 / 60,
    'gpt-5.6-luna': 15 / 60,
    'kimi-k3': 15 / 60,
    'kimi-k3.1-pro': 60 / 60,
    'gemini-4-argon': 15 / 60,
    'qwen3.8-max': 15 / 60,
    'qwen4-max': 15 / 60,
    'qwen3.7-plus': 60 / 60,
    'qwen3.8-flash': 30 / 60,
    'grok-4.7': 15 / 60,
    'step-5': 15 / 60,
    'minimax-m4': 15 / 60,
    'minimax-m3': 60 / 60,
    'minimax-m3.1-flash': 20 / 60,
    'mimo-v2.6-pro': 15 / 60,
    'mimo-v2.6-flash': 60 / 60,
    'claude-haiku-5.5': 15 / 60,
    'claude-haiku-5-5': 15 / 60,
    'longcat-2.5': 60 / 60,
    'muse-spark-1.2-contributor': 60 / 60,
    'muse-spark-1.3-contributor': 60 / 60,
  };
  function goRatioFor(model) {
    return MODEL_RATIOS[model] || 2;
  }

  function bucketKey(dateStr, mode) {
    const s = String(dateStr);
    if (mode === 'month') return s.slice(0, 7);
    if (mode === 'week') {
      const d = new Date(s.length > 10 ? s : s + 'T00:00:00Z');
      const day = d.getUTCDay();
      const diff = (day + 6) % 7;
      return new Date(d.getTime() - diff * 86400000).toISOString().slice(0, 10);
    }
    return s.slice(0, 10);
  }

  function aggregate(days, mode) {
    const map = new Map();
    for (const x of days) {
      const k = bucketKey(x.date, mode);
      const cur = map.get(k) || { date: k, cost: 0, tokens: 0, requests: 0 };
      cur.cost += x.cost;
      cur.tokens += x.tokens;
      cur.requests += Number(x.requests || 0);
      map.set(k, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  // The hourly usage endpoint omits buckets with no activity. Drawing only the
  // returned buckets packs bars together and makes the x-axis skip those hours.
  function fillHourGaps(days) {
    if (!days.length) return days;
    const byHour = new Map();
    for (const d of days) {
      const t = Date.parse(String(d.date));
      if (!isFinite(t)) continue;
      const hour = Math.floor(t / 3600000) * 3600000;
      const cur = byHour.get(hour) || { date: new Date(hour).toISOString(), cost: 0, tokens: 0, requests: 0 };
      cur.cost += d.cost;
      cur.tokens += Number(d.tokens || 0);
      cur.requests += Number(d.requests || 0);
      byHour.set(hour, cur);
    }
    if (!byHour.size) return days;
    const hours = Array.from(byHour.keys()).sort((a, b) => a - b);
    const out = [];
    for (let t = hours[0]; t <= hours[hours.length - 1]; t += 3600000) {
      out.push(byHour.get(t) || { date: new Date(t).toISOString(), cost: 0, tokens: 0, requests: 0 });
    }
    return out;
  }

  function fmtBucket(dateStr, mode, short) {
    const s = String(dateStr);
    if (mode === 'hour') return fmtHour(s);
    if (mode === 'week') {
      const label = fmtDate(s.slice(0, 10) + 'T00:00:00Z');
      return short ? label : 'Week of ' + label;
    }
    if (mode === 'month') {
      const d = new Date(s.slice(0, 7) + '-01T00:00:00Z');
      return d.toLocaleDateString('en-US', { month: 'short', year: short ? '2-digit' : 'numeric', timeZone: 'UTC' });
    }
    return fmtDate(s.slice(0, 10) + 'T00:00:00Z');
  }

  // ---------- charts ----------
  function chartSvg(series, limit, start, end, forecastPct) {
    const W = 832, H = 245, L = 35, R = 8, T = 10, B = 18;
    const maxPct = Math.max(150, forecastPct + 5);
    const y = (p) => T + (1 - Math.min(p, maxPct) / maxPct) * (H - T - B);
    const span = Math.max(1, end.getTime() - start.getTime());
    const x = (t) => L + ((t - start.getTime()) / span) * (W - L - R);
    const pcts = series.map((s) => (limit ? (s.cum / limit) * 100 : 0));
    const pts = series.map((s, i) => [x(s.t), y(pcts[i])]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    const area = line + ' L' + last[0].toFixed(1) + ',' + (H - B) + ' L' + pts[0][0].toFixed(1) + ',' + (H - B) + ' Z';

    const grid = [0, 50, 100, 150].filter((v) => v <= maxPct).map((v) =>
      '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" class="ocq-grid"/>' +
      '<text x="0" y="' + (y(v) + 4).toFixed(1) + '" class="ocq-axis">' + v + '%</text>'
    ).join('');

    const mid = new Date((start.getTime() + end.getTime()) / 2);
    const axis = [
      { x: x(start.getTime()), t: fmtDate(start), a: 'start' },
      { x: x(mid.getTime()), t: fmtDate(mid), a: 'middle' },
      { x: x(end.getTime()), t: fmtDate(end), a: 'end' },
    ].map((p) => '<text x="' + p.x.toFixed(1) + '" y="' + (H - 2) + '" class="ocq-axis" text-anchor="' + p.a + '">' + esc(p.t) + '</text>').join('');

    const forecast = '<path d="M' + last[0].toFixed(1) + ',' + last[1].toFixed(1) +
      ' L' + x(end.getTime()).toFixed(1) + ',' + y(forecastPct).toFixed(1) + '" class="ocq-forecast"/>';

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ocq-chart" data-ocq-chart="projection" role="img" aria-label="Monthly Go allowance projection">' +
      '<defs><linearGradient id="ocq-fill" x1="0" y1="0" x2="0" y2="1">' +
      '<stop stop-color="currentColor" stop-opacity=".10"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      grid +
      '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(100).toFixed(1) + '" y2="' + y(100).toFixed(1) + '" class="ocq-limit"/>' +
      '<path d="' + area + '" class="ocq-area"/>' +
      '<path d="' + line + '" class="ocq-usage"/>' +
      forecast +
      '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="3.5" class="ocq-dot"/>' +
      '<g class="ocq-hover" style="display:none">' +
        '<line class="ocq-hover-line" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '"/>' +
        '<circle class="ocq-hover-dot" r="4" cx="0" cy="0"/>' +
      '</g>' +
      '<rect class="ocq-hover-layer" x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (H - T - B) + '" fill="transparent"/>' +
      axis +
      '</svg>';
  }

  function barsSvg(days, metric, granularity) {
    const W = 832, H = 245, L = 48, R = 8, T = 10, B = 22;
    if (!days.length) return '<div class="ocq-empty">No data yet.</div>';
    const val = (d) => (metric === 'tokens' ? d.tokens : d.cost);
    const fmt = metric === 'tokens' ? fmtTokens : fmtUsd;
    const vals = days.map(val);
    const max = Math.max(metric === 'tokens' ? 1 : 0.01, ...vals);
    const plotW = W - L - R;
    const step = plotW / days.length;
    const bw = Math.max(1, Math.min(22, step * 0.62));
    const y = (v) => T + (1 - v / max) * (H - T - B);
    const bars = days.map((d, i) => {
      const v = val(d);
      const h = Math.max(0, H - B - y(v));
      const xx = L + i * step + (step - bw) / 2;
      return '<rect x="' + xx.toFixed(1) + '" y="' + y(v).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" class="ocq-barrect" rx="1"/>';
    }).join('');
    // Hourly ticks are just 24-hour numbers at 3-hour marks (6-hour on very
    // long cycles): no dates, and no label for every bar. Other granularities
    // keep a handful of evenly spaced date labels, including first and last.
    let labelIdx;
    if (granularity === 'hour' && days.length > 1) {
      const everyHours = days.length > 60 ? 6 : 3;
      labelIdx = days.map((d, i) => [i, new Date(d.date).getHours()])
        .filter(([, h]) => h % everyHours === 0)
        .map(([i]) => i);
      if (labelIdx.length > 16) {
        const skip = Math.ceil(labelIdx.length / 16);
        labelIdx = labelIdx.filter((_, k) => k % skip === 0);
      }
      if (!labelIdx.length) labelIdx = [0];
    } else {
      const labelCount = Math.min(6, days.length);
      labelIdx = labelCount === 1 ? [0]
        : Array.from({ length: labelCount }, (_, k) => Math.round(k * (days.length - 1) / (labelCount - 1)));
    }
    const labeled = new Set(labelIdx);
    const firstIdx = labelIdx[0];
    const lastIdx = labelIdx[labelIdx.length - 1];
    const labels = days.map((d, i) => labeled.has(i)
      ? '<text x="' + (L + i * step + step / 2).toFixed(1) + '" y="' + (H - 4) + '" class="ocq-axis" text-anchor="' +
        (i === firstIdx && i !== lastIdx ? 'start' : i === lastIdx && i !== firstIdx ? 'end' : 'middle') + '">' +
        esc(granularity === 'hour' ? String(new Date(d.date).getHours()) : fmtBucket(d.date, granularity, true)) + '</text>'
      : '').join('');
    const maxLabel = '<text x="0" y="' + (y(max) + 4).toFixed(1) + '" class="ocq-axis">' + fmt(max) + '</text>';
    const midLabel = '<text x="0" y="' + (y(max / 2) + 4).toFixed(1) + '" class="ocq-axis">' + fmt(max / 2) + '</text>';
    const zeroLabel = '<text x="0" y="' + (H - B + 4).toFixed(1) + '" class="ocq-axis">0</text>';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ocq-chart" data-ocq-chart="bars" role="img" aria-label="' + (granularity === 'hour' ? 'Hourly' : 'Daily') + ' ' + metric + '">' +
      '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + (H - B).toFixed(1) + '" y2="' + (H - B).toFixed(1) + '" class="ocq-grid"/>' +
      '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(max / 2).toFixed(1) + '" y2="' + y(max / 2).toFixed(1) + '" class="ocq-grid"/>' +
      bars + maxLabel + midLabel + zeroLabel + labels + '</svg>';
  }

  // ---------- data ----------
  function mergeModels(list) {
    const map = new Map();
    for (const m of list) {
      const key = m.model || m.provider || 'unknown';
      const cur = map.get(key) || {
        model: m.model, provider: m.provider,
        totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0,
        totalCacheReadTokens: 0, totalCacheWrite5mTokens: 0, totalCacheWrite1hTokens: 0,
        totalCostMicroCents: 0,
      };
      for (const k of ['totalRequests', 'totalInputTokens', 'totalOutputTokens', 'totalCacheReadTokens', 'totalCacheWrite5mTokens', 'totalCacheWrite1hTokens', 'totalCostMicroCents']) {
        cur[k] += Number(m[k] || 0);
      }
      map.set(key, cur);
    }
    return { items: Array.from(map.values()).sort((a, b) => Number(b.totalCostMicroCents) - Number(a.totalCostMicroCents)) };
  }

  function mergeWindows(parts, partial) {
    const summary = { totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, totalCacheWrite5mTokens: 0, totalCacheWrite1hTokens: 0, totalCostMicroCents: 0, services: [] };
    const daily = [];
    const models = [];
    for (const p of parts) {
      if (p.summary) {
        for (const k of ['totalRequests', 'totalInputTokens', 'totalOutputTokens', 'totalCacheReadTokens', 'totalCacheWrite5mTokens', 'totalCacheWrite1hTokens', 'totalCostMicroCents']) {
          summary[k] += Number(p.summary[k] || 0);
        }
      }
      if (Array.isArray(p.daily)) daily.push(...p.daily);
      if (p.models && Array.isArray(p.models.items)) models.push(...p.models.items);
    }
    const byDate = new Map();
    for (const d of daily) byDate.set(d.date, d);
    return {
      summary,
      daily: Array.from(byDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date))),
      models: mergeModels(models),
      hourly: true,
      partial: !!partial,
    };
  }

  async function usageWindow(since, userId, bucket) {
    const base = 'range=24h&since=' + encodeURIComponent(since) +
      (userId ? '&userId=' + encodeURIComponent(userId) : '') + '&includeLegacyKeys=true';
    const [summary, daily, models] = await Promise.all([
      api('/console/api/usage/summary?' + base),
      api('/console/api/usage/cost-by-day?' + base + '&bucket=' + (bucket || 'hour')),
      api('/console/api/usage/models?' + base + '&page=1&pageSize=50&costOrder=desc'),
    ]);
    return { summary, daily, models, hourly: true, partial: false };
  }

  async function loadCycle(status, userId) {
    const start = new Date(status.access.startsAt);
    const now = Date.now();
    const cacheKey = status.access.startsAt + '|' + Math.floor(now / 60000);
    if (state.cycleCache && state.cycleCache.key === cacheKey) return state.cycleCache.data;

    let result;
    const hours = (now - start.getTime()) / 3600000;
    if (hours <= 24.5) {
      result = await usageWindow(start.toISOString(), userId, 'hour');
    } else {
      const windows = [];
      for (let t = start.getTime(); t < now; t += 24 * 3600000) {
        windows.push(new Date(t).toISOString());
        if (windows.length >= 31) break;
      }
      const parts = [];
      let partial = windows.length >= 31 &&
        (new Date(windows[windows.length - 1]).getTime() + 24 * 3600000) < now;
      for (let i = 0; i < windows.length; i += 4) {
        const batch = windows.slice(i, i + 4);
        const got = await Promise.all(batch.map((w) => usageWindow(w, userId, 'hour').catch(() => null)));
        for (const p of got) { if (p) parts.push(p); else partial = true; }
      }
      result = parts.length ? mergeWindows(parts, partial) : null;
      if (!result) throw new Error('cycle windows failed');
    }
    state.cycleCache = { key: cacheKey, data: result };
    return result;
  }

  async function load(quiet) {
    if (state.refreshing) return;
    state.refreshing = true;
    if (!quiet) renderLoading();
    const safe = (p) => p.catch(() => null);
    try {
      const status = await api('/console/api/go/status');
      const userId = status && status.subscriberUserId;
      const scope = state.scope || 'cycle';
      const now = new Date();
      const cycleStart = status && status.access && status.access.startsAt ? new Date(status.access.startsAt) : null;
      const cycleData = scope === 'cycle' && cycleStart ? await loadCycle(status, userId).catch(() => null) : null;
      const from = scope === 'cycle' && cycleStart ? cycleStart : new Date(Date.now() - 29 * 86400000);
      const fromStr = from.toISOString().slice(0, 10);
      const toStr = now.toISOString().slice(0, 10);
      // loadCycle uses a single exact window for the first 24.5h; its
      // models/summary are post-reset exact at any hour in that span,
      // including the UTC day after the reset date.
      const singleWindowCycle = scope === 'cycle' && !!cycleStart && (Date.now() - cycleStart.getTime()) <= 24.5 * 3600 * 1000;
      const q = 'range=30d&from=' + fromStr + '&to=' + toStr +
        (userId ? '&userId=' + encodeURIComponent(userId) : '') + '&includeLegacyKeys=true';
      let [activity, summary, daily, models, logs] = await Promise.all([
        safe(api('/console/api/activity/go')),
        // Keep totals on the same date-range query as usage/models so the
        // cards and the per-model table agree (the 24h windows undercount).
        safe(api('/console/api/usage/summary?' + q)),
        // Day buckets for Daily/Weekly/Monthly. The chunked 24h windows
        // silently dropped early days from the Cycle chart, so they are no
        // longer used for daily views. Hourly (see usage.hourlyDaily below)
        // still uses the windowed cycleData. Both datasets are loaded so
        // switching granularity in Cycle is a render-only change.
        safe(api('/console/api/usage/cost-by-day?' + q + '&bucket=day')),
        // usage/models ignores an ISO 24h "since" and drops early-cycle models
        // (e.g. GLM-5.4). Always query the full selected date range instead.
        safe(api('/console/api/usage/models?' + q + '&page=1&pageSize=50&costOrder=desc')),
        safe(api('/console/api/request-logs?since=' + (Date.now() - 7 * 86400000) + '&category=inference&limit=20')),
      ]);
      // The date-range query includes the whole reset day, so a model used
      // only BEFORE the exact reset time (e.g. GLM-5.3 on Nov 29) leaks in.
      // Drop models whose totals are entirely from that first day. Skipped
      // when the range is a single day (reset day): the two queries are
      // then identical and this would drop every model — see below. Also
      // skipped in the single-window phase, where cycleData replaces the
      // date-range models entirely.
      if (scope === 'cycle' && cycleStart && fromStr !== toStr && !singleWindowCycle && models && Array.isArray(models.items)) {
        const firstQ = 'range=30d&from=' + fromStr + '&to=' + fromStr +
          (userId ? '&userId=' + encodeURIComponent(userId) : '') + '&includeLegacyKeys=true';
        const firstModels = await safe(api('/console/api/usage/models?' + firstQ + '&page=1&pageSize=50&costOrder=desc'));
        if (firstModels && Array.isArray(firstModels.items)) {
          const firstByModel = new Map(firstModels.items.map((m) => [m.model, m]));
          // Models seen by the exact post-reset window (since=startsAt).
          // A model used post-reset on day 1 and never since also has
          // first-day totals equal to its full-cycle totals, so equality
          // alone would wrongly drop it (e.g. Muse on Dec 30).
          const windowModelSet = new Set(cycleData && cycleData.models && Array.isArray(cycleData.models.items) ? cycleData.models.items.map((m) => m.model) : []);
          models.items = models.items.filter((m) => {
            const f = firstByModel.get(m.model);
            const day1Only = f && String(f.totalCostMicroCents) === String(m.totalCostMicroCents) && String(f.totalRequests) === String(m.totalRequests);
            return !(day1Only && !windowModelSet.has(m.model));
          });
        }
      }
      // Reset day / single-window phase: the date-range queries cover the
      // whole reset day including pre-reset usage, and the equality filter
      // above cannot distinguish post-reset day-1 usage. The windowed
      // cycleData is anchored at the exact startsAt, so use its
      // models/summary for the table and totals.
      if (scope === 'cycle' && cycleStart && (fromStr === toStr || singleWindowCycle) && cycleData && cycleData.summary && cycleData.models && Array.isArray(cycleData.models.items)) {
        models = cycleData.models;
        summary = cycleData.summary;
      }

      state.data = {
        status,
        activity,
        usage: {
          summary,
          daily,
          models,
          hourly: !!(cycleData && cycleData.hourly),
          hourlyDaily: cycleData ? cycleData.daily : null,
          cycleStart: cycleStart ? cycleStart.toISOString() : null,
          partial: !!(cycleData && cycleData.partial),
        },
        logs,
        range: { from: fromStr, to: toStr },
        at: new Date(),
      };
      render();
    } catch (err) {
      renderError(err);
    } finally {
      state.refreshing = false;
    }
  }

  // ---------- render ----------
  function syncScope() {
    if (!state.panel) return;
    state.panel.querySelectorAll('[data-ocq-scope]').forEach((b) => {
      b.classList.toggle('on', b.getAttribute('data-ocq-scope') === (state.scope || 'cycle'));
    });
  }

  function renderShell() {
    const peak = peakNow();
    state.panel.innerHTML =
      '<div class="ocq-wrap">' +
        '<div class="ocq-head">' +
          '<div><h1 class="ocq-title">Combined</h1></div>' +
          '<div class="ocq-actions">' +
            '<div class="ocq-peakinfo" data-ocq-tip="' + esc(peakWindowTip()) + '" style="display:none">' +
              '<span class="ocq-peakname">DeepSeek</span>' +
              '<span class="ocq-pill ' + (peak ? 'warn' : 'ok') + '">' + (peak ? 'Peak' : 'Off-peak') + '</span>' +
              '<span class="ocq-peakcost">' + (peak ? 'normal 1x price' : '50% price off') + '</span>' +
            '</div>' +
            '<div class="ocq-seg" id="ocq-scope">' +
              '<button type="button" data-ocq-scope="cycle">Cycle</button>' +
              '<button type="button" data-ocq-scope="30d">30d</button>' +
            '</div>' +
            '<button type="button" class="ocq-btn" id="ocq-refresh">Refresh</button>' +
            '<button type="button" class="ocq-btn ocq-btn-ghost" id="ocq-close">Close</button>' +
          '</div>' +
        '</div>' +
        '<div id="ocq-body"></div>' +
      '</div>';
    state.panel.querySelector('#ocq-refresh').addEventListener('click', () => load());
    state.panel.querySelector('#ocq-close').addEventListener('click', closePanel);
    state.panel.querySelectorAll('[data-ocq-scope]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = b.getAttribute('data-ocq-scope');
        if (v && v !== state.scope) { state.scope = v; load(); }
      });
    });
    syncScope();
  }

  function renderLoading() {
    if (!state.panel) return;
    const body = state.panel.querySelector('#ocq-body');
    if (body) body.innerHTML = '<div class="ocq-empty">Loading usage...</div>';
  }

  function renderError(err) {
    const body = state.panel && state.panel.querySelector('#ocq-body');
    if (body) body.innerHTML = '<div class="ocq-empty ocq-error">Could not load usage: ' + esc(err && err.message ? err.message : err) + '</div>';
  }

  // ---------- projection hover ----------
  function hideChartHover() {
    if (state.hoverSvg) {
      const g = state.hoverSvg.querySelector('.ocq-hover');
      if (g) g.style.display = 'none';
      for (const b of state.hoverSvg.querySelectorAll('.ocq-barrect.on')) b.classList.remove('on');
    }
    if (state.tip) state.tip.style.display = 'none';
    if (state.textTip) state.textTip.style.display = 'none';
  }

  function createChartTip() {
    if (state.tip) {
      state.tip.remove();
      state.tip = null;
    }
    const tip = document.createElement('div');
    tip.className = 'ocq-tip';
    tip.style.display = 'none';
    const dateEl = document.createElement('div');
    dateEl.className = 'ocq-tip-date';
    tip.appendChild(dateEl);
    const rows = [0, 1, 2].map(() => {
      const row = document.createElement('div');
      row.className = 'ocq-tip-row';
      const key = document.createElement('span');
      const val = document.createElement('b');
      row.appendChild(key);
      row.appendChild(val);
      tip.appendChild(row);
      return { row, key, val };
    });
    if (state.panel) state.panel.appendChild(tip);
    state.tip = tip;
    return { tip, dateEl, rows };
  }

  function placeChartTip(tip, e) {
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x = e.clientX + 14;
    let y = e.clientY + 14;
    if (x + tw > window.innerWidth - 8) x = e.clientX - tw - 14;
    if (y + th > window.innerHeight - 8) y = e.clientY - th - 14;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }

  function bindProjectionHover(svg, parts) {
    const geo = svg.__ocq;
    if (!geo || !state.panel || !parts) return;
    const group = svg.querySelector('.ocq-hover');
    const line = svg.querySelector('.ocq-hover-line');
    const dot = svg.querySelector('.ocq-hover-dot');
    if (!group || !line || !dot) return;

    hideChartHover();

    const tip = parts.tip;
    const dateEl = parts.dateEl;
    const usedEl = parts.rows[0].val;
    const deltaEl = parts.rows[1].val;
    const reqEl = parts.rows[2].val;
    const nearest = (x) => {
      let lo = 0;
      let hi = geo.xs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (geo.xs[mid] < x) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && Math.abs(geo.xs[lo - 1] - x) <= Math.abs(geo.xs[lo] - x)) return lo - 1;
      return lo;
    };

    svg.addEventListener('pointermove', (e) => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const p = pt.matrixTransform(ctm.inverse());
      if (p.x < geo.left || p.x > geo.right || p.y < geo.top || p.y > geo.bottom) {
        group.style.display = 'none';
        tip.style.display = 'none';
        return;
      }
      const fc = geo.forecast;
      if (fc && p.x > fc.startX) {
        const f = Math.max(0, Math.min(1, (p.x - fc.startX) / Math.max(1, fc.endX - fc.startX)));
        const pct = fc.startPct + (fc.endPct - fc.startPct) * f;
        const px = fc.startX + (fc.endX - fc.startX) * f;
        const py = geo.top + (1 - Math.min(pct, geo.maxPct) / geo.maxPct) * (geo.bottom - geo.top);
        const t = new Date(fc.startT + (fc.endT - fc.startT) * f);
        state.hoverSvg = svg;
        parts.rows[0].row.style.display = '';
        parts.rows[1].row.style.display = '';
        parts.rows[2].row.style.display = 'none';
        parts.rows[0].key.textContent = 'Forecast';
        parts.rows[1].key.textContent = 'Daily average';
        dateEl.textContent = t.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ' · Forecast';
        usedEl.textContent = pct.toFixed(1) + '%';
        deltaEl.textContent = '+' + fc.daily.toFixed(1) + '%';
        group.style.display = '';
        line.setAttribute('x1', px.toFixed(1));
        line.setAttribute('x2', px.toFixed(1));
        dot.setAttribute('cx', px.toFixed(1));
        dot.setAttribute('cy', py.toFixed(1));
        dot.classList.add('forecast');
        tip.style.display = 'block';
        placeChartTip(tip, e);
        return;
      }
      const i = nearest(p.x);
      const s = geo.series[i];
      if (!s) return;
      state.hoverSvg = svg;
      for (const r of parts.rows) r.row.style.display = '';
      parts.rows[0].key.textContent = 'Used';
      parts.rows[1].key.textContent = geo.hourly ? 'That hour' : 'That day';
      parts.rows[2].key.textContent = 'Requests';
      const px = geo.xs[i];
      const py = geo.ys[i];
      dot.classList.remove('forecast');
      group.style.display = '';
      line.setAttribute('x1', px.toFixed(1));
      line.setAttribute('x2', px.toFixed(1));
      dot.setAttribute('cx', px.toFixed(1));
      dot.setAttribute('cy', py.toFixed(1));

      const pct = geo.limit ? (s.cum / geo.limit) * 100 : 0;
      const prev = i > 0 && geo.limit ? (geo.series[i - 1].cum / geo.limit) * 100 : 0;
      const delta = pct - prev;
      dateEl.textContent = geo.hourly
        ? new Date(s.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : fmtDate(s.t);
      usedEl.textContent = (pct > 0 && pct < 0.1 ? '<0.1' : pct.toFixed(1)) + '%';
      deltaEl.textContent = (delta > 0 ? '+' : '') + delta.toFixed(2) + '%';
      reqEl.textContent = fmtInt(s.requests);
      tip.style.display = 'block';
      placeChartTip(tip, e);
    });

    svg.addEventListener('pointerleave', () => {
      group.style.display = 'none';
      tip.style.display = 'none';
    });
  }

  function bindBarsHover(svg, parts) {
    const geo = svg.__ocq;
    if (!geo || !state.panel || !parts) return;
    const bars = Array.from(svg.querySelectorAll('.ocq-barrect'));
    if (!bars.length) return;

    hideChartHover();

    const tip = parts.tip;
    const dateEl = parts.dateEl;
    const valueEl = parts.rows[0].val;
    const reqEl = parts.rows[1].val;
    const clear = () => {
      for (const b of bars) b.classList.remove('on');
      tip.style.display = 'none';
    };

    svg.addEventListener('pointermove', (e) => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const p = pt.matrixTransform(ctm.inverse());
      if (p.x < geo.left || p.x > geo.right || p.y < geo.top || p.y > geo.bottom) {
        clear();
        return;
      }
      const i = Math.min(bars.length - 1, Math.max(0, Math.floor((p.x - geo.left) / geo.step)));
      const day = geo.days[i];
      if (!day) return;
      state.hoverSvg = svg;
      parts.rows[0].row.style.display = '';
      parts.rows[1].row.style.display = '';
      parts.rows[2].row.style.display = 'none';
      parts.rows[0].key.textContent = geo.metric === 'tokens' ? 'Tokens' : 'API value';
      parts.rows[1].key.textContent = 'Requests';
      bars.forEach((b, j) => b.classList.toggle('on', j === i));
      dateEl.textContent = geo.granularity === 'hour'
        ? new Date(day.date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : fmtBucket(day.date, geo.granularity, false);
      valueEl.textContent = geo.metric === 'tokens' ? fmtTokens(day.tokens) : fmtUsd(day.cost);
      reqEl.textContent = fmtInt(day.requests);
      tip.style.display = 'block';
      placeChartTip(tip, e);
    });

    svg.addEventListener('pointerleave', clear);
  }

  function render() {
    const d = state.data;
    if (!d || !state.panel) return;
    const body = state.panel.querySelector('#ocq-body');
    if (!body) return;

    const status = d.status || {};
    const access = status.access || {};
    const meters = access.meters || {};
    const month = meters.month || {};
    const limit = Number(month.limitMicroCents || 0);
    const limitUsd = mcToUsd(limit);
    const used = Number(month.usedMicroCents || 0);
    const usedPct = pctOf(used, limit);
    const start = access.startsAt ? new Date(access.startsAt) : new Date();
    const end = month.resetsAt ? new Date(month.resetsAt) : new Date(Date.now() + 30 * 86400000);

    const usage = d.usage || {};
    const summary = usage.summary || null;
    const dailyArr = Array.isArray(usage.daily) ? usage.daily : [];
    const modelItems = (usage.models && usage.models.items) || [];
    const scope = state.scope || 'cycle';

    // The native Console projection is built from /activity/go daily rows,
    // not from the hourly cost-by-day windows used by the bar chart.
    const dailyRows = (d.activity && d.activity.daily) || [];
    const byDay = new Map(dailyRows.map((x) => [x.date, x]));
    const startDay = dayStartUTC(start);
    const todayDay = dayStartUTC(new Date());
    const endDay = dayStartUTC(end);
    let series = [];
    let cum = 0;
    for (let t = startDay; t <= Math.min(todayDay, endDay); t += 86400000) {
      const row = byDay.get(dayKey(t));
      const cost = row ? mcToUsd(row.totalCostMicroCents) : 0;
      cum += cost;
      series.push({ t, cost, cum, tokens: row ? Number(row.totalTokens) : 0, requests: row ? Number(row.totalRequests) : 0 });
    }
    if (!series.length) series.push({ t: start.getTime(), cost: 0, cum: 0, tokens: 0, requests: 0 });
    const lastCum = series[series.length - 1].cum;
    const scale = used > 0 && lastCum > 0 ? mcToUsd(used) / lastCum : 1;
    for (const s of series) s.cum *= scale;

    const elapsedDays = Math.max(1, (Date.now() - start.getTime()) / 86400000);
    const avgPerDay = usedPct / elapsedDays;
    const remainingDays = Math.max(0, (end.getTime() - Date.now()) / 86400000);
    const forecastPct = usedPct + avgPerDay * remainingDays;
    const paceClass = forecastPct >= 100 ? 'ocq-danger' : forecastPct >= 85 ? 'ocq-orange' : forecastPct >= 70 ? 'ocq-warn' : 'ocq-ok';

    // Totals must come from the same filtered model list the table shows.
    // summary/date-range queries include pre-reset usage, so they disagree.
    const totalCost = modelItems.length
      ? modelItems.reduce((a, m) => a + mcToUsd(m.totalCostMicroCents), 0)
      : (summary ? mcToUsd(summary.totalCostMicroCents) : (used ? mcToUsd(used) : lastCum));
    const totalReq = modelItems.length
      ? modelItems.reduce((a, m) => a + Number(m.totalRequests || 0), 0)
      : (summary ? Number(summary.totalRequests) : series.reduce((a, s) => a + s.requests, 0));
    const totalTok = modelItems.length
      ? modelItems.reduce((a, m) => a + Number(m.totalInputTokens || 0) + Number(m.totalOutputTokens || 0) +
          Number(m.totalCacheReadTokens || 0) + Number(m.totalCacheWrite5mTokens || 0) + Number(m.totalCacheWrite1hTokens || 0), 0)
      : (dailyArr.length
        ? dailyArr.reduce((a, x) => a + Number(x.totalTokens || 0), 0)
        : (summary
          ? (Number(summary.totalInputTokens) + Number(summary.totalOutputTokens) + Number(summary.totalCacheReadTokens) + Number(summary.totalCacheWrite5mTokens) + Number(summary.totalCacheWrite1hTokens))
          : series.reduce((a, s) => a + s.tokens, 0)));

    // Auto picks Hourly only for a young cycle (<= 48 hourly points);
    // explicit Hourly shows the last 48 hours (sliced below).
    const hourlyArr = Array.isArray(usage.hourlyDaily) ? usage.hourlyDaily : [];
    const wantHourly = !!(usage.hourly && hourlyArr.length &&
      (state.granularity === 'hour' ||
        ((state.granularity || 'auto') === 'auto' && hourlyArr.length <= 48)));
    const chartSource = wantHourly ? hourlyArr : dailyArr;
    let chartDays = chartSource.map((x) => ({
      date: String(x.date),
      cost: mcToUsd(x.totalCostMicroCents),
      tokens: Number(x.totalTokens),
      requests: Number(x.totalRequests || 0),
    }));
    if (!chartDays.length) {
      const bill = d.billing || {};
      const billScope = (bill.workspace && bill.workspace.daily && bill.workspace.daily.length) ? bill.workspace : (bill.personal || {});
      chartDays = (billScope.daily || []).map((x) => ({ date: x.date, cost: mcToUsd(x.totalCostMicroCents), tokens: 0, requests: Number(x.totalRequests || 0) }));
    }

    // Option 2: day-bucket data includes the whole reset day. Subtract
    // pre-reset usage from the first bar using /activity/go, which mirrors
    // the native chart, so the cycle bar starts at the reset instant.
    if (scope === 'cycle' && usage.cycleStart && chartDays.length) {
      const firstKey = new Date(usage.cycleStart).toISOString().slice(0, 10);
      const dailyRows = (d.activity && d.activity.daily) || [];
      const dayRow = dailyRows.find((x) => x.date === firstKey);
      const postReset = dailyRows
        .filter((x) => x.date === firstKey)
        .reduce((a, x) => a + (mcToUsd(x.totalCostMicroCents) || 0), 0);
      const target = chartDays.find((x) => x.date === firstKey);
      const actTarget = dayRow ? mcToUsd(dayRow.totalCostMicroCents) || 0 : 0;
      if (target) {
        const pre = Math.max(0, target.cost - postReset);
        target.cost = Math.max(0, target.cost - pre);
        target.preReset = pre;
      }
    }

    if (state.granularity === 'hour' && !usage.hourly) state.granularity = 'auto';
    let granularity = state.granularity || 'auto';
    if (granularity === 'auto') {
      granularity = wantHourly ? 'hour' : 'day';
    }
    if (granularity === 'day') {
      chartDays = aggregate(chartDays, 'day');
    } else if (granularity === 'week' || granularity === 'month') {
      chartDays = aggregate(chartDays, granularity);
    }
    if (granularity === 'hour') {
      chartDays = fillHourGaps(chartDays);
      if (chartDays.length > 48) chartDays = chartDays.slice(-48);
    }

    const logs = (d.logs && d.logs.items) || [];
    const range = d.range || { from: '', to: '' };
    const metric = state.metric || 'cost';
    const scopeLabel = scope === 'cycle' ? 'cycle' : '30d';
    const scopeText = scope === 'cycle' ? 'This Go cycle' : 'Last 30 days';
    syncScope();

    const planRow = (label, m) => {
      if (!m) return '';
      const p = pctOf(m.usedMicroCents, m.limitMicroCents);
      const cls = p >= 90 ? 'danger' : p >= 70 ? 'warn' : '';
      return '<div class="ocq-plan-row">' +
        '<div class="ocq-plan-info">' +
          '<div class="ocq-plan-label">' + esc(label) + '</div>' +
          '<div class="ocq-plan-reset">Resets in ' + esc(fmtCountdown(m.resetsAt)) + '</div>' +
        '</div>' +
        '<div class="ocq-bar"><i class="' + cls + '" style="width:' + Math.min(100, p).toFixed(2) + '%"></i></div>' +
        '<div class="ocq-plan-pct">' + fmtPct(p) + ' used</div>' +
      '</div>';
    };

    const stripItem = (label, value, sub, cls) =>
      '<div class="ocq-strip-item"><div class="ocq-k">' + esc(label) +
      (sub ? '<span class="ocq-strip-sub">' + esc(sub) + '</span>' : '') + '</div>' +
      '<div class="ocq-v' + (cls ? ' ' + cls : '') + '">' + esc(value) + '</div>' +
      '</div>';

    const logRows = logs.length ? logs.map((r) => {
      const ok = Number(r.statusCode) >= 200 && Number(r.statusCode) < 400;
      const meta = [];
      if (r.durationMs) meta.push(fmtDur(r.durationMs));
      const api = Number(r.cost) || 0;
      if (api) meta.push('$' + api.toFixed(4));
      const go = api ? api / goRatioFor(r.model || r.requestedModel) : 0;
      const tip = go ? 'Go estimate: ~$' + go.toFixed(4) + ' (API value divided by the plan ratio)' : '';
      return '<div class="ocq-log">' +
        '<span class="ocq-code' + (ok ? '' : ' bad') + '">' + esc(r.statusCode || (ok ? 200 : 'ERR')) + '</span>' +
        '<span class="ocq-model">' + esc(r.model || r.requestedModel || 'unknown') + '</span>' +
        '<span class="ocq-logmeta"' + (tip ? ' data-ocq-tip="' + esc(tip) + '"' : '') + '>' + esc(meta.join(' · ')) + ' · ' + esc(timeAgo(r.startedAt)) + '</span>' +
      '</div>';
    }).join('') : '<div class="ocq-empty">No requests in the last 7 days.</div>';

    const logsCard = '<div class="ocq-card ocq-logs-card">' +
      '<div class="ocq-card-head"><div><h2 class="ocq-h2">Logs</h2><div class="ocq-sub">Last ' + logs.length + ' requests · $ = API value</div></div></div>' +
      '<div class="ocq-logs ocq-logs-scroll">' + logRows + '</div>' +
    '</div>';

    const modelRows = modelItems.map((m, i) => {
      const cw = Number(m.totalCacheWrite5mTokens) + Number(m.totalCacheWrite1hTokens);
      return '<tr>' +
        '<td class="ocq-td-model">' + esc(m.model || m.provider || 'unknown') + '</td>' +
        '<td class="num">' + fmtInt(m.totalRequests) + '</td>' +
        '<td class="num">' + fmtTokens(m.totalInputTokens) + '</td>' +
        '<td class="num">' + fmtTokens(m.totalCacheReadTokens) + '</td>' +
        '<td class="num">' + fmtTokens(cw) + '</td>' +
        '<td class="num">' + fmtTokens(m.totalOutputTokens) + '</td>' +
        '<td class="num">' + fmtUsd(mcToUsd(m.totalCostMicroCents)) + '</td>' +
      '</tr>';
    }).join('');

    const seg = '<div class="ocq-seg">' +
      '<button type="button" data-ocq-metric="cost" class="' + (metric === 'cost' ? 'on' : '') + '">Cost</button>' +
      '<button type="button" data-ocq-metric="tokens" class="' + (metric === 'tokens' ? 'on' : '') + '">Tokens</button>' +
    '</div>';

    const granSelect = '<span class="ocq-gran"><select id="ocq-gran" class="ocq-select" aria-label="Chart granularity" data-ocq-tip="Chart granularity">' +
      [['auto', 'Auto'], ['hour', 'Hourly'], ['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([v, l]) =>
        '<option value="' + v + '"' + ((state.granularity || 'auto') === v ? ' selected' : '') + (v === 'hour' && !usage.hourly ? ' disabled' : '') + '>' + l + '</option>'
      ).join('') +
    '</select></span>';

    const peak = peakNow();
    const chartLabel = granularity === 'hour' ? 'Hourly' : granularity === 'week' ? 'Weekly' : granularity === 'month' ? 'Monthly' : 'Daily';
    const chartSub = granularity === 'hour'
      ? 'Last 48 hours · local time'
      : scope === 'cycle'
        ? (usage.partial ? 'This Go cycle · first day includes pre-reset hours' : 'This Go cycle · since reset')
        : ('Last 30 days · ' + fmtDate(range.from + 'T00:00:00Z') + ' – ' + fmtDate(range.to + 'T00:00:00Z'));

    body.innerHTML =
      '<div class="ocq-split3">' +
        '<div class="ocq-strip">' +
          stripItem(scope === 'cycle' ? 'On pace' : 'On pace (cycle)', Math.round(forecastPct) + '%', '', paceClass) +
          stripItem('API value (' + scopeLabel + ')', fmtUsd(totalCost)) +
          stripItem('Requests (' + scopeLabel + ')', fmtInt(totalReq)) +
          stripItem('Tokens (' + scopeLabel + ')', fmtTokens(totalTok)) +
        '</div>' +
        '<div class="ocq-card ocq-go">' +
          '<div class="ocq-card-head ocq-go-head">' +
            '<div class="ocq-go-title"><span class="ocq-go-name">Go</span><span class="ocq-sub">Renews ' + esc(fmtDateTime(end)) + '</span></div>' +
            '<div class="ocq-go-meta" data-ocq-tip="Auto-refreshes every 60 seconds while open"><span id="ocq-updated">updated --</span> · auto 60s</div>' +
          '</div>' +
          '<div class="ocq-plan">' +
            planRow('5-hour window', meters.fiveHour) +
            planRow('Weekly', meters.week) +
            planRow('Monthly', meters.month) +
          '</div>' +
        '</div>' +
        logsCard +
      '</div>' +

      '<div class="ocq-cols">' +
        '<div class="ocq-card">' +
          '<div class="ocq-card-head">' +
            '<div>' +
              '<h2 class="ocq-h2">Monthly ' + fmtPct(usedPct) + ' used</h2>' +
              '<div class="ocq-sub">Go usage · ' + esc(fmtUsd(mcToUsd(used))) + ' of ' + esc(fmtUsd(mcToUsd(limit))) +
                (scope === 'cycle' ? ' · Real API value ' + esc(fmtUsd(totalCost)) : '') +
                ' · <span class="' + paceClass + '">On pace for ' + Math.round(forecastPct) + '%</span></div>' +
            '</div>' +
          '</div>' +
          chartSvg(series, limitUsd, start, end, forecastPct) +
          '<div class="ocq-foot"><span>Averaging ' + avgPerDay.toFixed(1) + '% a day</span>' +
            '<span class="ocq-legend"><i class="ocq-key ocq-key-usage"></i>Usage <i class="ocq-key ocq-key-forecast"></i>Forecast <i class="ocq-key ocq-key-limit"></i>Monthly limit</span>' +
          '</div>' +
        '</div>' +

        '<div class="ocq-card">' +
          '<div class="ocq-card-head"><div><h2 class="ocq-h2">' + chartLabel + ' ' + (metric === 'tokens' ? 'tokens' : 'API value') + '</h2>' +
            '<div class="ocq-sub">' + esc(chartSub) + '</div></div>' +
          '<div class="ocq-chart-controls">' + granSelect + seg + '</div></div>' +
          barsSvg(chartDays, metric, granularity) +
        '</div>' +
      '</div>' +

      '<div class="ocq-note">API value is the list-price equivalent. The Go allowance above is billed usage, a different unit — that is why the two dollar figures do not match.</div>' +

      '<div class="ocq-card">' +
        '<div class="ocq-card-head"><div><h2 class="ocq-h2">Usage by model</h2><div class="ocq-sub">' + esc(scopeText) + ' · by cost</div></div></div>' +
        '<div class="ocq-table-wrap"><table class="ocq-table">' +
          '<thead><tr><th>Model</th><th class="num">Requests</th><th class="num">Input</th><th class="num">Cache read</th><th class="num">Cache write</th><th class="num">Output</th><th class="num">API value</th></tr></thead>' +
          '<tbody>' + (modelRows || '<tr><td colspan="7" class="ocq-empty">No model data.</td></tr>') + '</tbody>' +
        '</table></div>' +
      '</div>' +

      '<div class="ocq-foot ocq-updated">Updated ' + esc(d.at.toLocaleTimeString([], { hourCycle: 'h23' })) + ' · internal Console API, estimates may differ from billing</div>';

    const upd = body.querySelector('#ocq-updated');
    if (upd) upd.textContent = 'updated ' + d.at.toLocaleTimeString([], { hourCycle: 'h23' });
    syncPeak();

    const tipParts = createChartTip();
    const proj = body.querySelector('svg[data-ocq-chart="projection"]');
    if (proj) {
      const CW = 832, CH = 245, CL = 35, CR = 8, CT = 10, CB = 18;
      const maxPct = Math.max(150, forecastPct + 5);
      const spanMs = Math.max(1, end.getTime() - start.getTime());
      const xs = series.map((s) => CL + ((s.t - start.getTime()) / spanMs) * (CW - CL - CR));
      const ys = series.map((s) => CT + (1 - Math.min(limitUsd ? (s.cum / limitUsd) * 100 : 0, maxPct) / maxPct) * (CH - CT - CB));
      proj.__ocq = {
        series: series,
        limit: limitUsd,
        hourly: false,
        left: CL,
        right: CW - CR,
        top: CT,
        bottom: CH - CB,
        maxPct: maxPct,
        xs: xs,
        ys: ys,
        forecast: {
          startX: xs[xs.length - 1],
          endX: CW - CR,
          startT: series[series.length - 1].t,
          endT: end.getTime(),
          startPct: usedPct,
          endPct: forecastPct,
          daily: avgPerDay,
        },
      };
      bindProjectionHover(proj, tipParts);
    }

    const barsEl = body.querySelector('svg[data-ocq-chart="bars"]');
    if (barsEl && chartDays.length) {
      barsEl.__ocq = {
        days: chartDays,
        metric: metric,
        granularity: granularity,
        left: 48,
        right: 832 - 8,
        top: 10,
        bottom: 245 - 22,
        step: (832 - 48 - 8) / chartDays.length,
      };
      bindBarsHover(barsEl, tipParts);
    }

    const gran = body.querySelector('#ocq-gran');
    if (gran) gran.addEventListener('change', () => { state.granularity = gran.value; render(); });

    body.querySelectorAll('[data-ocq-metric]').forEach((b) => {
      b.addEventListener('click', () => {
        const m = b.getAttribute('data-ocq-metric');
        if (m && m !== state.metric) { state.metric = m; render(); }
      });
    });
  }

  // ---------- panel ----------
  function mainEl() {
    return document.querySelector('main[data-page-shell]') || document.querySelector('main');
  }

  function syncPeak() {
    if (!state.panel) return;
    const info = state.panel.querySelector('.ocq-peakinfo');
    if (!info) return;
    const show = deepSeekUsed();
    info.style.display = show ? '' : 'none';
    if (!show) return;
    const peak = peakNow();
    const pill = info.querySelector('.ocq-pill');
    if (pill) {
      pill.textContent = peak ? 'Peak' : 'Off-peak';
      pill.className = 'ocq-pill ' + (peak ? 'warn' : 'ok');
    }
    info.setAttribute('data-ocq-tip', peakWindowTip());
    const text = info.querySelector('.ocq-peakcost');
    if (text) text.textContent = peak ? 'normal 1x price' : '50% price off';
  }

  function startAutoRefresh() {
    stopAutoRefresh();
    state.timer = setInterval(() => {
      if (!state.active || document.visibilityState !== 'visible') return;
      syncPeak();
      if (!state.refreshing) load(true);
    }, 60000);
  }

  function stopAutoRefresh() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  }

  function setDeepLink(on) {
    const base = location.pathname + location.search;
    const target = on ? base + '#combined' : base;
    if (location.pathname + location.search + location.hash === target) return;
    try {
      history.replaceState(history.state, '', target);
    } catch (e) { /* noop */ }
  }

  function openPanel() {
    if (!state.orgId) state.orgId = parseOrg();
    if (!state.orgId) return;

    state.active = true;
    setDeepLink(true);
    state.openedHref = location.pathname + location.search;
    state.scrollTop = window.scrollY;

    if (!state.panel) {
      state.panel = document.createElement('div');
      state.panel.id = PANEL_ID;
      state.panel.className = 'ocq-overlay';
      state.panel.setAttribute('data-ocq-theme', detectTheme());
    }
    // Fixed overlay on <body>: survives the Console's own re-renders.
    document.body.appendChild(state.panel);
    document.body.classList.add('ocq-lock');
    setTabActive(true);
    renderShell();
    load();
    startAutoRefresh();
  }

  function closePanel() {
    state.active = false;
    setDeepLink(false);
    hideChartHover();
    stopAutoRefresh();
    setTabActive(false);
    if (state.panel) state.panel.remove();
    document.body.classList.remove('ocq-lock');
    window.scrollTo(0, state.scrollTop || 0);
    state.hidden = [];
  }

  function keepPanel() {
    if (!state.active) return;
    if (state.panel && state.panel.parentElement !== document.body) {
      document.body.appendChild(state.panel);
    }
    if (state.tab) setTabActive(true);
  }

  // ---------- tab ----------
  function tabBar() {
    const anchors = Array.from(document.querySelectorAll('a'));
    const activity = anchors.find((a) => (a.textContent || '').trim() === 'Activity' && /\/console\/org_[^/]+\/activity/.test(a.getAttribute('href') || ''));
    if (activity) return activity.parentElement;
    // New Console UI: left sidebar nav (Home / Go subscription / Usage / ...)
    // instead of the old top tab bar with Activity. Sidebar items are each
    // wrapped in a row DIV inside the NAV; return the NAV itself, not the
    // wrapper, or the tab ends up beside Usage instead of below it.
    const usage = anchors.find((a) => (a.textContent || '').trim() === 'Usage' && /\/console\/org_[^/]+\/usage\/me/.test(a.getAttribute('href') || ''));
    return usage ? (usage.closest('nav') || usage.parentElement) : null;
  }

  function deactivateSiblings() {
    const bar = tabBar();
    if (!bar) return;
    for (const a of Array.from(bar.querySelectorAll('a[aria-current="page"]'))) {
      if (a === state.tab) continue;
      a.setAttribute('data-ocq-was-current', '1');
      // New sidebar marks the active link with classes, not aria-current
      // alone, so tag it for the CSS override that un-highlights it.
      if (bar.tagName === 'NAV') a.setAttribute('data-ocq-was-current-nav', '1');
      a.removeAttribute('aria-current');
      a.setAttribute('data-variant', 'ghost-muted');
    }
  }

  function restoreSiblings() {
    const sameRoute = state.openedHref === (location.pathname + location.search);
    for (const a of Array.from(document.querySelectorAll('a[data-ocq-was-current]'))) {
      a.removeAttribute('data-ocq-was-current');
      a.removeAttribute('data-ocq-was-current-nav');
      if (sameRoute) {
        a.setAttribute('aria-current', 'page');
        a.setAttribute('data-variant', 'ghost');
      }
    }
  }

  function moveIndicator() {
    const bar = tabBar();
    if (!bar || !state.tab) return;
    const ind = bar.querySelector(':scope > span[aria-hidden="true"]');
    if (!ind) return;
    if (!state.indicator || !state.indicator.el || !state.indicator.el.isConnected) {
      state.indicator = { el: ind, transform: ind.style.transform };
    }
    const br = bar.getBoundingClientRect();
    const tr = state.tab.getBoundingClientRect();
    const x = tr.left - br.left + 10;
    ind.style.transform = 'translateX(' + x.toFixed(2) + 'px) scaleX(' + Math.max(1, tr.width - 20).toFixed(2) + ')';
  }

  function restoreIndicator() {
    if (state.indicator && state.indicator.el && state.indicator.el.isConnected) {
      state.indicator.el.style.transform = state.indicator.transform;
    }
    state.indicator = null;
  }

  function setTabActive(on) {
    if (!state.tab) return;
    if (on) {
      state.tab.setAttribute('data-variant', 'ghost');
      state.tab.setAttribute('aria-current', 'page');
      deactivateSiblings();
      moveIndicator();
    } else {
      state.tab.setAttribute('data-variant', 'ghost-muted');
      state.tab.removeAttribute('aria-current');
      restoreSiblings();
      restoreIndicator();
    }
  }

  function ensureTab() {
    const bar = tabBar();
    if (!bar) return;
    let tab = bar.querySelector('[data-ocq-tab]');
    if (!tab) {
      const barLinks = Array.from(bar.querySelectorAll('a'));
      const template =
        barLinks.find((a) => (a.textContent || '').trim() === 'Go') ||
        barLinks.find((a) => (a.textContent || '').trim() === 'Usage') ||
        barLinks.find((a) => (a.textContent || '').trim() === 'Go subscription') ||
        bar.querySelector('a');
      if (!template) return;
      const templateText = (template.textContent || '').trim();
      tab = template.cloneNode(true);
      tab.setAttribute('data-ocq-tab', '');
      if (bar.tagName === 'NAV') tab.setAttribute('data-ocq-nav', 'sidebar');
      tab.removeAttribute('href');
      tab.removeAttribute('link');
      tab.removeAttribute('data-funnel');
      tab.removeAttribute('aria-current');
      tab.setAttribute('data-variant', 'ghost-muted');
      tab.style.cursor = 'pointer';
      // Sidebar links are [icon span][label span]; the old top tabs had a
      // single label span. Replace the span holding the template label,
      // not simply the first span (that would erase the icon).
      const spans = Array.from(tab.querySelectorAll('span'));
      const labelSpan =
        spans.find((s) => (s.textContent || '').trim() === templateText) ||
        spans.find((s) => (s.textContent || '').trim()) ||
        spans[spans.length - 1];
      if (labelSpan) labelSpan.textContent = 'Combined';
      else tab.textContent = 'Combined';
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.active) closePanel();
        else openPanel();
      }, true);
      const activity = Array.from(bar.querySelectorAll('a')).find((a) => (a.textContent || '').trim() === 'Activity');
      const usage = Array.from(bar.querySelectorAll('a')).find((a) => (a.textContent || '').trim() === 'Usage');
      if (activity) activity.after(tab);
      else if (usage) {
        // Insert after Usage's wrapper row in the NAV, not inside it.
        const wrap = usage.parentElement;
        (wrap && wrap !== bar && bar.contains(wrap) ? wrap : usage).after(tab);
      }
      else bar.append(tab);
    }
    state.tab = tab;
    if (state.active) setTabActive(true);
  }

  let scheduled = false;
  let lastEnsure = 0;
  function scheduleEnsure() {
    if (scheduled) return;
    const now = Date.now();
    if (now - lastEnsure < 300) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      lastEnsure = Date.now();
      try { ensureTab(); } catch (e) { /* noop */ }
    });
  }

  // ---------- boot ----------
  function boot() {
    state.orgId = parseOrg();
    ensureTab();
    window.addEventListener('scroll', hideChartHover, true);
    document.addEventListener('pointermove', (e) => {
      if (!state.active || !state.panel) return;
      const el = e.target && e.target.closest ? e.target.closest('[data-ocq-tip]') : null;
      if (!el || !state.panel.contains(el)) {
        if (state.textTip) state.textTip.style.display = 'none';
        return;
      }
      let tip = state.textTip;
      if (!tip || !tip.isConnected) {
        tip = document.createElement('div');
        tip.className = 'ocq-tip ocq-tip-text';
        tip.style.display = 'none';
        state.panel.appendChild(tip);
        state.textTip = tip;
      }
      const text = el.getAttribute('data-ocq-tip') || '';
      if (tip.textContent !== text) tip.textContent = text;
      tip.style.display = 'block';
      placeChartTip(tip, e);
    }, true);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.active) {
        syncPeak();
        if (!state.refreshing) load(true);
      }
    });
    const mo = new MutationObserver(() => scheduleEnsure());
    mo.observe(document.body, { childList: true, subtree: true });
    setInterval(() => {
      const route = location.pathname + location.search;
      if (route !== state.lastRoute) {
        state.lastRoute = route;
        if (state.active) closePanel();
        state.orgId = parseOrg();
        ensureTab();
      }
      if (state.active) {
        keepPanel();
        if (location.hash !== '#combined') closePanel();
      } else if (location.hash === '#combined' && state.orgId) {
        openPanel();
      } else {
        scheduleEnsure();
      }
    }, 600);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  // expose for manual testing
  window.__ocq = { openPanel, closePanel, load, state };
})();
