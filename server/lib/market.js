'use strict';
/**
 * Market data service.
 *
 * Providers (in priority order, first configured wins):
 *  1. Twelve Data  — used when TWELVE_DATA_API_KEY is set (licensed plans support real-time FX/crypto/stocks/indices).
 *  2. Kraken public API — crypto spot bid/ask/last/OHLC, no key required.
 *  3. Yahoo Finance chart endpoint — delayed / indicative quotes for FX, commodities, stocks and indices.
 *
 * Every quote carries `source` and `dataLabel`. If no provider returns data the
 * service reports the symbol as unavailable; prices are NEVER fabricated.
 */
const db = require('../db');
const { round } = require('./util');

const quoteCache = new Map(); // symbol -> { quote, at }
const candleCache = new Map(); // `${symbol}:${tf}` -> { data, at }
let newsCache = { at: 0, data: null };

const QUOTE_TTL_MS = 8000;
const CANDLE_TTL_MS = 45000;
const NEWS_TTL_MS = 600000;

const status = {
  twelveData: !!process.env.TWELVE_DATA_API_KEY,
  kraken: true,
  yahoo: true,
  lastError: null,
  lastRefreshAt: null,
  lastRefreshCount: 0,
};

async function fetchJson(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function activeAssets() {
  return db.all('SELECT * FROM assets WHERE is_active = 1 ORDER BY sort, id');
}
function assetBySymbol(symbol) {
  return db.get('SELECT * FROM assets WHERE symbol = ? AND is_active = 1', [String(symbol || '').toUpperCase()]);
}
function providerMap(asset) {
  try { return JSON.parse(asset.provider_json || '{}'); } catch (_) { return {}; }
}
function spreadPct(asset) {
  const at = db.getSetting('default_spread_pct', 0.03);
  if (asset.category === 'crypto') return Number(db.getSetting('crypto_spread_pct', 0.05)) || 0.05;
  if (asset.category === 'forex') return Number(at) || 0.03;
  return Number(at) || 0.03;
}

function deriveBidAsk(last, asset) {
  const half = last * (spreadPct(asset) / 100) / 2;
  const dp = last >= 100 ? 2 : last >= 1 ? 4 : 5;
  return { bid: round(last - half, dp), ask: round(last + half, dp) };
}

/* ----------------------------- providers ----------------------------- */
async function quoteFromTwelve(asset, pm) {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key || !pm.twelve) return null;
  const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(pm.twelve)}&apikey=${encodeURIComponent(key)}`;
  const j = await fetchJson(url);
  if (!j || j.status === 'error' || !j.close) return null;
  const last = Number(j.close);
  if (!Number.isFinite(last) || last <= 0) return null;
  const { bid, ask } = deriveBidAsk(last, asset);
  return {
    symbol: asset.symbol, last, bid, ask,
    changePct: Number.isFinite(Number(j.percent_change)) ? round(Number(j.percent_change), 3) : null,
    source: 'twelve_data', dataLabel: 'Provider feed (Twelve Data) — real-time or delayed per provider plan',
    providerTime: j.timestamp ? new Date(Number(j.timestamp) * 1000).toISOString() : null,
  };
}

async function quoteFromKraken(asset, pm) {
  if (!pm.kraken) return null;
  const url = `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pm.kraken)}`;
  const j = await fetchJson(url);
  if (!j || !j.result) return null;
  const key = Object.keys(j.result)[0];
  const t = j.result[key];
  if (!t) return null;
  const last = Number(t.c[0]);
  const bid = Number(t.b[0]);
  const ask = Number(t.a[0]);
  const open = Number(t.o);
  if (!(last > 0)) return null;
  return {
    symbol: asset.symbol, last: round(last, 2), bid: round(bid, 2), ask: round(ask, 2),
    changePct: open > 0 ? round(((last - open) / open) * 100, 3) : null,
    source: 'kraken', dataLabel: 'Live feed (Kraken public API)',
    providerTime: null,
  };
}

async function quoteFromYahoo(asset, pm) {
  if (!pm.yahoo) return null;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pm.yahoo)}?range=1d&interval=5m`;
  const j = await fetchJson(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeRakaMarketData/1.0)' } });
  const meta = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
  if (!meta) return null;
  const last = Number(meta.regularMarketPrice);
  if (!Number.isFinite(last) || last <= 0) return null;
  const prevRaw = meta.chartPreviousClose ?? meta.previousClose;
  const prev = Number(prevRaw);
  const { bid, ask } = deriveBidAsk(last, asset);
  return {
    symbol: asset.symbol, last: round(last, last >= 100 ? 2 : 5), bid, ask,
    changePct: Number.isFinite(prev) && prev > 0 ? round(((last - prev) / prev) * 100, 3) : null,
    source: 'yahoo', dataLabel: 'Delayed / indicative (Yahoo Finance)',
    providerTime: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
  };
}

async function fetchQuote(asset) {
  const pm = providerMap(asset);
  const attempts = [quoteFromTwelve, quoteFromKraken, quoteFromYahoo];
  for (const fn of attempts) {
    try {
      const q = await fn(asset, pm);
      if (q) return { ...q, ts: new Date().toISOString(), stale: false };
    } catch (err) {
      status.lastError = `${asset.symbol}:${fn.name}:${err.message}`;
    }
  }
  return null;
}

/** Cached quote for a symbol (never fabricated). Returns null when unavailable. */
async function getQuote(symbol) {
  const asset = assetBySymbol(symbol);
  if (!asset) return null;
  const cached = quoteCache.get(asset.symbol);
  if (cached && Date.now() - cached.at < QUOTE_TTL_MS) return cached.quote;
  let quote = await fetchQuote(asset);
  if (!quote && cached) quote = { ...cached.quote, stale: true };
  if (quote) quoteCache.set(asset.symbol, { quote, at: Date.now() });
  return quote;
}

function peekQuote(symbol) {
  const c = quoteCache.get(String(symbol).toUpperCase());
  return c ? c.quote : null;
}

function cachedQuotes() {
  const out = {};
  for (const [sym, c] of quoteCache.entries()) out[sym] = c.quote;
  return out;
}

/** Refreshes all active symbols (limited concurrency) and snapshots prices every ~30s. */
async function refreshAll() {
  const assets = activeAssets();
  const queue = assets.slice();
  const results = {};
  const worker = async () => {
    while (queue.length) {
      const asset = queue.shift();
      try {
        const q = await fetchQuote(asset);
        if (q) {
          quoteCache.set(asset.symbol, { quote: q, at: Date.now() });
          results[asset.symbol] = q;
        }
      } catch (err) { status.lastError = err.message; }
    }
  };
  await Promise.all([worker(), worker()]);
  status.lastRefreshAt = new Date().toISOString();
  status.lastRefreshCount = Object.keys(results).length;

  const lastSnap = db.getSetting('_last_price_snapshot_ms', 0);
  if (Date.now() - lastSnap > 30000) {
    db.setSetting('_last_price_snapshot_ms', Date.now());
    for (const q of Object.values(results)) {
      db.run('INSERT INTO market_prices (symbol, bid, ask, last, change_pct, source, data_label, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [q.symbol, q.bid, q.ask, q.last, q.changePct, q.source, q.dataLabel, q.ts]);
    }
  }
  return results;
}

/* ------------------------------ candles ------------------------------ */
const TF_MAP = {
  '1m': { yahoo: ['1d', '1m'], kraken: 1, twelve: '1min' },
  '5m': { yahoo: ['5d', '5m'], kraken: 5, twelve: '5min' },
  '15m': { yahoo: ['5d', '15m'], kraken: 15, twelve: '15min' },
  '30m': { yahoo: ['1mo', '30m'], kraken: 30, twelve: '30min' },
  '1h': { yahoo: ['3mo', '60m'], kraken: 60, twelve: '1h' },
  '4h': { yahoo: ['6mo', '60m'], kraken: 240, twelve: '4h' },
  '1d': { yahoo: ['2y', '1d'], kraken: 1440, twelve: '1day' },
  '1w': { yahoo: ['5y', '1wk'], kraken: 10080, twelve: '1week' },
};
const TFS = Object.keys(TF_MAP);

function aggregate(candles, factor) {
  const out = [];
  for (let i = 0; i < candles.length; i += factor) {
    const chunk = candles.slice(i, i + factor);
    if (!chunk.length) break;
    out.push({
      t: chunk[0].t,
      o: chunk[0].o,
      h: Math.max(...chunk.map((c) => c.h)),
      l: Math.min(...chunk.map((c) => c.l)),
      c: chunk[chunk.length - 1].c,
      v: chunk.reduce((s, c) => s + (c.v || 0), 0),
    });
  }
  return out;
}

async function candlesFromYahoo(asset, tf, pm) {
  if (!pm.yahoo) return null;
  const [range, interval] = TF_MAP[tf].yahoo;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pm.yahoo)}?range=${range}&interval=${interval}`;
  const j = await fetchJson(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeRakaMarketData/1.0)' } }, 10000);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp || !r.indicators || !r.indicators.quote) return null;
  const q = r.indicators.quote[0];
  const candles = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if ([o, h, l, c].some((v) => v === null || v === undefined || !Number.isFinite(Number(v)))) continue;
    candles.push({ t: r.timestamp[i], o: Number(o), h: Number(h), l: Number(l), c: Number(c), v: q.volume ? Number(q.volume[i] || 0) : 0 });
  }
  if (!candles.length) return null;
  let data = candles;
  if (tf === '4h') data = aggregate(candles, 4);
  if (tf === '1w') data = candles;
  return { candles: data, source: 'yahoo', dataLabel: 'Delayed / indicative (Yahoo Finance)' };
}

async function candlesFromKraken(asset, tf, pm) {
  if (!pm.kraken) return null;
  const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(pm.kraken)}&interval=${TF_MAP[tf].kraken}`;
  const j = await fetchJson(url, {}, 10000);
  if (!j || !j.result) return null;
  const key = Object.keys(j.result).find((k) => k !== 'last');
  if (!key) return null;
  const rows = j.result[key] || [];
  const candles = rows.map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[6] || 0) }));
  if (!candles.length) return null;
  return { candles, source: 'kraken', dataLabel: 'Live feed (Kraken public API)' };
}

async function candlesFromTwelve(asset, tf, pm) {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key || !pm.twelve) return null;
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pm.twelve)}&interval=${TF_MAP[tf].twelve}&outputsize=300&apikey=${encodeURIComponent(key)}`;
  const j = await fetchJson(url, {}, 10000);
  if (!j || j.status === 'error' || !Array.isArray(j.values)) return null;
  const candles = j.values.map((v) => ({
    t: Math.floor(new Date(v.datetime.replace(' ', 'T') + 'Z').getTime() / 1000),
    o: Number(v.open), h: Number(v.high), l: Number(v.low), c: Number(v.close), v: Number(v.volume || 0),
  })).filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c)).reverse();
  if (!candles.length) return null;
  return { candles, source: 'twelve_data', dataLabel: 'Provider feed (Twelve Data)' };
}

async function getCandles(symbol, tf = '1h') {
  if (!TF_MAP[tf]) throw new Error('unsupported timeframe');
  const asset = assetBySymbol(symbol);
  if (!asset) return null;
  const key = `${asset.symbol}:${tf}`;
  const cached = candleCache.get(key);
  if (cached && Date.now() - cached.at < CANDLE_TTL_MS) return cached.data;
  const pm = providerMap(asset);
  for (const fn of [candlesFromTwelve, candlesFromKraken, candlesFromYahoo]) {
    try {
      const res = await fn(asset, tf, pm);
      if (res) {
        const data = { symbol: asset.symbol, name: asset.name, category: asset.category, timeframe: tf, ...res, ts: new Date().toISOString() };
        candleCache.set(key, { data, at: Date.now() });
        return data;
      }
    } catch (_) { /* try next provider */ }
  }
  if (cached) return { ...cached.data, stale: true };
  return { symbol: asset.symbol, name: asset.name, category: asset.category, timeframe: tf, candles: [], source: null, dataLabel: 'Data unavailable', ts: new Date().toISOString() };
}

/* -------------------------- sessions & status -------------------------- */
function marketSession(category) {
  const now = new Date();
  const day = now.getUTCDay(); // 0 Sun .. 6 Sat
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const weekday = day >= 1 && day <= 5;
  switch (category) {
    case 'crypto':
      return { open: true, session: '24/7 (crypto trades continuously)' };
    case 'forex':
      return {
        open: (day === 0 && mins >= 21 * 60) || weekday || (day === 6 && mins < 0),
        session: 'Sun 21:00 UTC – Fri 21:00 UTC',
      };
    case 'stocks':
      return { open: weekday && mins >= 13 * 60 + 30 && mins < 20 * 60, session: 'US session Mon–Fri 13:30–20:00 UTC (indicative)' };
    case 'indices': {
      const usOpen = weekday && mins >= 13 * 60 + 30 && mins < 20 * 60;
      return { open: usOpen, session: 'Cash session Mon–Fri 13:30–20:00 UTC (indicative)' };
    }
    case 'commodities':
      return { open: weekday || (day === 0 && mins >= 22 * 60), session: 'Sun 22:00 – Fri 21:00 UTC (indicative)' };
    default:
      return { open: false, session: 'Unknown' };
  }
}

async function getNews(limit = 8) {
  if (newsCache.data && Date.now() - newsCache.at < NEWS_TTL_MS) return newsCache.data;
  let items = [];
  try {
    const resp = await fetch('https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC,BTC-USD,EURUSD=X&region=US&lang=en-US', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeRakaMarketData/1.0)' },
    });
    if (resp.ok) {
      const xml = await resp.text();
      const blocks = xml.split('<item>').slice(1, limit + 1);
      items = blocks.map((b) => {
        const title = (b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
        const link = (b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
        const date = (b.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
        return {
          title: title.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').trim(),
          link: link.replace(/<!\[CDATA\[|\]\]>/g, '').trim(),
          publishedAt: date ? new Date(date).toISOString() : null,
        };
      }).filter((i) => i.title);
    }
  } catch (_) { /* unavailable */ }
  const data = {
    items,
    source: items.length ? 'Yahoo Finance headlines (RSS)' : null,
    message: items.length ? null : 'Market news feed is not available right now.',
    ts: new Date().toISOString(),
  };
  newsCache = { at: Date.now(), data };
  return data;
}

function providerInfo() {
  return {
    active: status.twelveData ? 'twelvedata+kraken+yahoo' : 'kraken+yahoo',
    providers: [
      { code: 'twelve_data', configured: status.twelveData, label: 'Twelve Data', note: 'Set TWELVE_DATA_API_KEY for licensed real-time coverage across all asset classes.' },
      { code: 'kraken', configured: true, label: 'Kraken public API', note: 'Live crypto spot quotes and OHLC, no key required.' },
      { code: 'yahoo', configured: true, label: 'Yahoo Finance (delayed / indicative)', note: 'Delayed or indicative quotes for FX, commodities, stocks and indices.' },
    ],
    lastRefreshAt: status.lastRefreshAt,
    lastRefreshCount: status.lastRefreshCount,
    lastError: status.lastError,
    quoteCached: quoteCache.size,
  };
}

module.exports = {
  TFS, activeAssets, assetBySymbol, getQuote, peekQuote, cachedQuotes, refreshAll, getCandles,
  marketSession, getNews, providerInfo, deriveBidAsk, spreadPct, quoteCache, candleCache,
};
