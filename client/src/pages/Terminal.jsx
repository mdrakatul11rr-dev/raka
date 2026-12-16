import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, fmtMoney, fmtNum, fmtDate, timeAgo } from '../api';
import { Badge, Spinner, Empty, Field, Notice, useToast, useMarketStream } from '../components';
import '../terminal.css';

const TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const IND = [
  ['ma', 'MA 20/50'],
  ['bb', 'Bollinger'],
  ['rsi', 'RSI 14'],
  ['macd', 'MACD'],
];

const normCandle = (x) => ({
  t: x.t ?? x.time ?? x.ts ?? x.timestamp,
  o: Number(x.o ?? x.open),
  h: Number(x.h ?? x.high),
  l: Number(x.l ?? x.low),
  c: Number(x.c ?? x.close),
  v: Number(x.v ?? x.volume ?? 0),
});
const isOkCandle = (c) => [c.o, c.h, c.l, c.c].every(Number.isFinite) && c.h >= c.l;

function axisPrice(p) {
  const x = Number(p);
  if (!Number.isFinite(x)) return '';
  const a = Math.abs(x);
  if (a >= 1000) return x.toFixed(1);
  if (a >= 100) return x.toFixed(2);
  if (a >= 1) return x.toFixed(4);
  if (a >= 0.01) return x.toFixed(5);
  return x.toFixed(7);
}
const roundLevel = (p) => Number(Number(p).toPrecision(6));

/* ------------------------------- indicators ------------------------------- */
function sma(arr, n) {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= n) sum -= arr[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}
function ema(arr, n) {
  const out = new Array(arr.length).fill(null);
  let prev = null;
  let count = 0;
  let seed = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v == null || !Number.isFinite(v)) continue;
    count += 1;
    if (prev === null) {
      seed += v;
      if (count === n) { prev = seed / n; out[i] = prev; }
    } else {
      prev = prev + (2 / (n + 1)) * (v - prev);
      out[i] = prev;
    }
  }
  return out;
}
function rsiSeries(closes, n = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  let ag = g / n;
  let al = l / n;
  out[n] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}
function computeIndicators(candles) {
  const closes = candles.map((c) => c.c);
  const ma20 = sma(closes, 20);
  const ma50 = sma(closes, 50);
  const bbMid = ma20.slice();
  const bbUp = new Array(closes.length).fill(null);
  const bbLow = new Array(closes.length).fill(null);
  for (let i = 19; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += closes[j];
    const mean = sum / 20;
    let vsum = 0;
    for (let j = i - 19; j <= i; j++) vsum += (closes[j] - mean) ** 2;
    const sd = Math.sqrt(vsum / 20);
    bbUp[i] = mean + 2 * sd;
    bbLow[i] = mean - 2 * sd;
  }
  const rsi14 = rsiSeries(closes, 14);
  const e12 = ema(closes, 12);
  const e26 = ema(closes, 26);
  const macd = closes.map((_, i) => (e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null));
  const signal = ema(macd, 9);
  const hist = macd.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { ma20, ma50, bbMid, bbUp, bbLow, rsi14, macd, signal, hist };
}

/* --------------------------------- chart ---------------------------------- */
function polyPath(values, from, xOf, yOf) {
  let d = '';
  let pen = false;
  for (let i = 0; i < values.length - from; i++) {
    const v = values[from + i];
    if (v == null || !Number.isFinite(v)) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)} `;
    pen = true;
  }
  return d;
}

function CandleChart({ candles, ind, zoom, levels, tool, onAddLevel, show }) {
  const H_MAIN = 330;
  const H_VOL = 42;
  const H_RSI = 80;
  const H_MACD = 92;
  const GAP = 12;
  const PR = 66;
  const W = 1000;

  const from = Math.max(0, candles.length - zoom);
  const slice = candles.slice(from);
  const n = slice.length;
  if (n < 2) return <Empty>Not enough candle data yet for this timeframe.</Empty>;

  const plotW = W - PR;
  const step = plotW / n;
  const xOf = (i) => (i + 0.5) * step;

  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = slice[i];
    if (c.l < lo) lo = c.l;
    if (c.h > hi) hi = c.h;
  }
  if (show.bb) {
    for (let i = 0; i < n; i++) {
      const gi = from + i;
      if (ind.bbUp[gi] != null) {
        lo = Math.min(lo, ind.bbLow[gi]);
        hi = Math.max(hi, ind.bbUp[gi]);
      }
    }
  }
  const span = (hi - lo) || (Math.abs(hi) * 0.01 || 1);
  const pMax = hi + span * 0.06;
  const pMin = lo - span * 0.06;
  const yP = (p) => ((pMax - p) / (pMax - pMin)) * H_MAIN;

  const rsiTop = H_MAIN + GAP;
  const macdTop = rsiTop + (show.rsi ? H_RSI + GAP : 0);
  const totalH = macdTop + (show.macd ? H_MACD : 0) + 4;

  let maxVol = 0;
  for (let i = 0; i < n; i++) if (slice[i].v > maxVol) maxVol = slice[i].v;

  // RSI scale fixed 0..100
  const yRsi = (v) => rsiTop + ((100 - v) / 100) * H_RSI;
  // MACD scale from visible values
  let mAbs = 0;
  for (let i = 0; i < n; i++) {
    const gi = from + i;
    [ind.macd[gi], ind.signal[gi], ind.hist[gi]].forEach((v) => {
      if (v != null && Math.abs(v) > mAbs) mAbs = Math.abs(v);
    });
  }
  if (mAbs === 0) mAbs = 1;
  const midM = macdTop + H_MACD / 2;
  const yMacd = (v) => midM - (v / mAbs) * (H_MACD / 2 - 4);

  const gridPrices = [];
  for (let k = 0; k <= 4; k++) gridPrices.push(pMax - k * ((pMax - pMin) / 4));

  const handleClick = (e) => {
    if (tool !== 'level' || !onAddLevel) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.height) return;
    const ratio = (e.clientY - r.top) / r.height;
    const price = pMax - Math.max(0, Math.min(1, ratio)) * (pMax - pMin);
    onAddLevel(roundLevel(price));
  };

  const bodyW = Math.max(1, step * 0.62);

  return (
    <svg className="term-chart" viewBox={`0 0 ${W} ${totalH}`} preserveAspectRatio="none" role="img" aria-label="Candlestick chart">
      {/* main grid + axis */}
      {gridPrices.map((p) => (
        <g key={p}>
          <line x1="0" x2={plotW} y1={yP(p)} y2={yP(p)} stroke="#1a2622" strokeWidth="1" />
          <text x={plotW + 6} y={yP(p) + 4} fill="#7c8b86" fontSize="11">{axisPrice(p)}</text>
        </g>
      ))}

      {/* bollinger */}
      {show.bb && (
        <g>
          <path d={polyPath(ind.bbUp, from, xOf, yP)} fill="none" stroke="#94a3b8" strokeWidth="1.1" strokeDasharray="4 3" />
          <path d={polyPath(ind.bbLow, from, xOf, yP)} fill="none" stroke="#94a3b8" strokeWidth="1.1" strokeDasharray="4 3" />
          <path d={polyPath(ind.bbMid, from, xOf, yP)} fill="none" stroke="#94a3b8" strokeWidth="1" opacity="0.55" />
        </g>
      )}

      {/* volume overlay */}
      {maxVol > 0 && slice.map((c, i) => {
        const h = (c.v / maxVol) * H_VOL;
        return <rect key={`v${i}`} x={xOf(i) - bodyW / 2} y={H_MAIN - h} width={bodyW} height={h} fill={c.c >= c.o ? '#10b981' : '#ef4444'} opacity="0.22" />;
      })}

      {/* candles */}
      {slice.map((c, i) => {
        const up = c.c >= c.o;
        const col = up ? '#10b981' : '#ef4444';
        const x = xOf(i);
        const yO = yP(c.o);
        const yC = yP(c.c);
        const top = Math.min(yO, yC);
        const bh = Math.max(1, Math.abs(yC - yO));
        return (
          <g key={`c${i}`}>
            <line x1={x} x2={x} y1={yP(c.h)} y2={yP(c.l)} stroke={col} strokeWidth="1.1" />
            <rect x={x - bodyW / 2} y={top} width={bodyW} height={bh} fill={col} />
          </g>
        );
      })}

      {/* moving averages */}
      {show.ma && <path d={polyPath(ind.ma20, from, xOf, yP)} fill="none" stroke="#f59e0b" strokeWidth="1.4" />}
      {show.ma && <path d={polyPath(ind.ma50, from, xOf, yP)} fill="none" stroke="#38bdf8" strokeWidth="1.4" />}

      {/* user levels */}
      {levels.map((lv) => {
        if (lv > pMax || lv < pMin) return null;
        return (
          <g key={lv}>
            <line x1="0" x2={plotW} y1={yP(lv)} y2={yP(lv)} stroke="#fbbf24" strokeWidth="1.1" strokeDasharray="6 4" />
            <text x="4" y={yP(lv) - 4} fill="#fbbf24" fontSize="11">{axisPrice(lv)}</text>
          </g>
        );
      })}

      {/* click layer */}
      <rect x="0" y="0" width={plotW} height={H_MAIN} fill="transparent" onClick={handleClick} style={{ cursor: tool === 'level' ? 'crosshair' : 'default' }} />

      {/* RSI panel */}
      {show.rsi && (
        <g>
          <line x1="0" x2={plotW} y1={yRsi(70)} y2={yRsi(70)} stroke="#1f2d29" strokeDasharray="3 3" />
          <line x1="0" x2={plotW} y1={yRsi(30)} y2={yRsi(30)} stroke="#1f2d29" strokeDasharray="3 3" />
          <path d={polyPath(ind.rsi14, from, xOf, yRsi)} fill="none" stroke="#a78bfa" strokeWidth="1.3" />
          <text x="4" y={rsiTop + 11} fill="#7c8b86" fontSize="10">RSI 14</text>
          <text x={plotW + 6} y={yRsi(70) + 4} fill="#7c8b86" fontSize="10">70</text>
          <text x={plotW + 6} y={yRsi(30) + 4} fill="#7c8b86" fontSize="10">30</text>
        </g>
      )}

      {/* MACD panel */}
      {show.macd && (
        <g>
          <line x1="0" x2={plotW} y1={midM} y2={midM} stroke="#1f2d29" />
          {slice.map((_, i) => {
            const gi = from + i;
            const h = ind.hist[gi];
            if (h == null) return null;
            const y = yMacd(h);
            const top = Math.min(midM, y);
            const bh = Math.max(1, Math.abs(y - midM));
            return <rect key={`h${i}`} x={xOf(i) - bodyW / 2} y={top} width={bodyW} height={bh} fill={h >= 0 ? '#10b981' : '#ef4444'} opacity="0.45" />;
          })}
          <path d={polyPath(ind.macd, from, xOf, yMacd)} fill="none" stroke="#38bdf8" strokeWidth="1.3" />
          <path d={polyPath(ind.signal, from, xOf, yMacd)} fill="none" stroke="#f59e0b" strokeWidth="1.3" />
          <text x="4" y={macdTop + 11} fill="#7c8b86" fontSize="10">MACD 12 26 9</text>
        </g>
      )}
    </svg>
  );
}

/* -------------------------------- terminal -------------------------------- */
export default function Terminal() {
  const [sp, setSp] = useSearchParams();
  const symbol = String(sp.get('symbol') || 'BTC/USD').toUpperCase();

  const [assets, setAssets] = useState([]);
  const [tf, setTf] = useState('1h');
  const [refreshKey, setRefreshKey] = useState(0);
  const [candles, setCandles] = useState([]);
  const [chartMeta, setChartMeta] = useState(null);
  const [chartBusy, setChartBusy] = useState(true);
  const [chartErr, setChartErr] = useState('');

  const [kind, setKind] = useState('demo');
  const [state, setState] = useState(null);
  const [stateErr, setStateErr] = useState('');

  const [watch, setWatch] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [alertDir, setAlertDir] = useState('above');
  const [alertPrice, setAlertPrice] = useState('');

  const [mode, setMode] = useState('spot');
  const [binary, setBinary] = useState(null);
  const [binErr, setBinErr] = useState('');
  const [binForm, setBinForm] = useState({ direction: 'up', amount: '10', expiryMinutes: 5 });
  const [binBusy, setBinBusy] = useState(false);

  const [tab, setTab] = useState('positions');
  const [show, setShow] = useState({ ma: true, bb: false, rsi: true, macd: true });
  const [zoom, setZoom] = useState(120);
  const [tool, setTool] = useState('none');
  const [levels, setLevels] = useState([]);
  const [fs, setFs] = useState(false);

  const [form, setForm] = useState({ side: 'buy', type: 'market', qty: '0.1', price: '', leverage: '', stopLoss: '', takeProfit: '' });
  const [submitting, setSubmitting] = useState(false);
  const [editingPos, setEditingPos] = useState(null);
  const [editForm, setEditForm] = useState({ stopLoss: '', takeProfit: '' });

  const toast = useToast();
  const { quotes } = useMarketStream([symbol], 1500);
  const quote = quotes[symbol] || null;

  const setField = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    api('/markets/assets').then((d) => setAssets(d.assets || [])).catch(() => {});
    api('/account/watchlist').then((d) => setWatch(d.watchlist || [])).catch(() => {});
  }, []);

  const loadAlerts = useCallback(() => {
    api('/account/alerts').then((d) => setAlerts(d.alerts || [])).catch(() => {});
  }, []);
  useEffect(() => { loadAlerts(); }, [loadAlerts]);

  useEffect(() => {
    let alive = true;
    setChartBusy(true);
    api(`/markets/candles/${encodeURIComponent(symbol)}?tf=${tf}`)
      .then((d) => {
        if (!alive) return;
        const raw = Array.isArray(d.candles) ? d.candles : [];
        setCandles(raw.map(normCandle).filter(isOkCandle));
        setChartMeta({ source: d.source, dataLabel: d.dataLabel, session: d.session, ts: d.ts, tf: d.tf });
        setChartErr('');
      })
      .catch((e) => {
        if (!alive) return;
        setCandles([]);
        setChartMeta(null);
        setChartErr(e.message);
      })
      .finally(() => { if (alive) setChartBusy(false); });
    return () => { alive = false; };
  }, [symbol, tf, refreshKey]);

  useEffect(() => {
    const t = setInterval(() => setRefreshKey((k) => k + 1), 60000);
    return () => clearInterval(t);
  }, []);

  const loadState = useCallback(async () => {
    try {
      const s = await api(`/trading/state?kind=${kind}`);
      setState(s);
      setStateErr('');
    } catch (e) {
      setStateErr(e.message);
    }
  }, [kind]);
  useEffect(() => {
    loadState();
    const t = setInterval(loadState, 3000);
    return () => clearInterval(t);
  }, [loadState]);

  const loadBinary = useCallback(async () => {
    try {
      const b = await api('/trading/binary');
      setBinary(b);
      setBinErr('');
    } catch (e) {
      setBinErr(e.message);
    }
  }, []);
  useEffect(() => { if (mode === 'binary') loadBinary(); }, [mode, loadBinary]);

  const ind = useMemo(() => computeIndicators(candles), [candles]);

  const caps = (state && state.capabilities) || {};
  const atType = caps.accountType || {};
  const capLev = Math.max(1, Number(atType.max_leverage) || 1);
  const realBlock = caps.realTradingBlockReason || '';
  const account = state && state.account;
  const positions = ((state && state.positions) || []).filter((p) => (p.account_kind || 'demo') === kind);
  const orders = ((state && state.orders) || []).filter((o) => (o.account_kind || 'demo') === kind);
  const closed = ((state && state.closedTrades) || []).filter((t) => (t.account_kind || 'demo') === kind);
  const inWatch = watch.includes(symbol);

  const refPrice = form.type === 'market'
    ? (form.side === 'buy' ? (quote && quote.ask) : (quote && quote.bid))
    : Number(form.price);
  const qtyNum = Number(form.qty);
  const levNum = Math.max(1, Math.min(capLev, Number(form.leverage) || capLev));
  const notional = refPrice > 0 && qtyNum > 0 ? refPrice * qtyNum : 0;
  const estMargin = notional > 0 ? notional / levNum : 0;
  const estCommission = notional * (Number(atType.commission_pct) || 0) / 100;
  const orderBlocked = kind === 'real' && !!realBlock;

  const pickSymbol = (s) => setSp({ symbol: s });

  const placeOrder = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const body = {
        accountKind: kind,
        symbol,
        side: form.side,
        type: form.type,
        qty: Number(form.qty),
        leverage: form.leverage === '' ? undefined : Number(form.leverage),
      };
      if (form.type !== 'market') body.price = Number(form.price);
      if (form.stopLoss !== '') body.stopLoss = Number(form.stopLoss);
      if (form.takeProfit !== '') body.takeProfit = Number(form.takeProfit);
      const r = await api('/trading/orders', { method: 'POST', body });
      const ord = r && r.order ? r.order : null;
      if (ord && ord.status === 'rejected') {
        toast.err(ord.reject_reason || 'Order rejected by the execution engine.');
      } else {
        toast.ok(`${form.type.toUpperCase()} ${form.side.toUpperCase()} ${symbol} submitted.`);
        setForm((f) => ({ ...f, price: '' }));
      }
      loadState();
    } catch (err) {
      toast.err(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const closePosition = async (p) => {
    if (!window.confirm(`Close ${p.side.toUpperCase()} ${p.symbol} (${p.qty}) at market?`)) return;
    try {
      await api(`/trading/positions/${p.id}/close`, { method: 'POST', body: {} });
      toast.ok(`Position closed: ${p.symbol}`);
      loadState();
    } catch (err) {
      toast.err(err.message);
    }
  };

  const startEdit = (p) => {
    setEditingPos(p.id);
    setEditForm({
      stopLoss: p.stopLoss == null ? '' : String(p.stopLoss),
      takeProfit: p.takeProfit == null ? '' : String(p.takeProfit),
    });
  };

  const saveEdit = async (p) => {
    try {
      await api(`/trading/positions/${p.id}/modify`, {
        method: 'POST',
        body: {
          stopLoss: editForm.stopLoss === '' ? null : Number(editForm.stopLoss),
          takeProfit: editForm.takeProfit === '' ? null : Number(editForm.takeProfit),
        },
      });
      toast.ok('Position SL/TP updated.');
      setEditingPos(null);
      loadState();
    } catch (err) {
      toast.err(err.message);
    }
  };

  const cancelOrder = async (o) => {
    try {
      await api(`/trading/orders/${o.id}/cancel`, { method: 'POST', body: {} });
      toast.ok('Order cancelled.');
      loadState();
    } catch (err) {
      toast.err(err.message);
    }
  };

  const addAlert = async (e) => {
    e.preventDefault();
    const price = Number(alertPrice);
    if (!Number.isFinite(price) || price <= 0) { toast.err('Enter a valid alert price.'); return; }
    try {
      await api('/account/alerts', { method: 'POST', body: { symbol, direction: alertDir, price } });
      toast.ok(`Price alert set for ${symbol} ${alertDir} ${price}.`);
      setAlertPrice('');
      loadAlerts();
    } catch (err) {
      toast.err(err.message);
    }
  };

  const removeAlert = async (id) => {
    try {
      await api(`/account/alerts/${id}`, { method: 'DELETE' });
      loadAlerts();
    } catch (err) {
      toast.err(err.message);
    }
  };

  const toggleWatch = async () => {
    try {
      const next = inWatch ? watch.filter((w) => w !== symbol) : [...watch, symbol];
      const d = await api('/account/watchlist', { method: 'PUT', body: { symbols: next } });
      setWatch(d.watchlist || next);
      toast.ok(inWatch ? 'Removed from watchlist.' : 'Added to watchlist.');
    } catch (err) {
      toast.err(err.message);
    }
  };

  const placeBinary = async (e) => {
    e.preventDefault();
    if (binBusy) return;
    setBinBusy(true);
    try {
      const r = await api('/trading/binary', {
        method: 'POST',
        body: {
          symbol,
          direction: binForm.direction,
          amount: Number(binForm.amount),
          expiryMinutes: Number(binForm.expiryMinutes),
        },
      });
      if (r && r.trade && r.trade.status === 'rejected') toast.err(r.trade.reject_reason || 'Binary trade rejected.');
      else toast.ok(`${binForm.direction.toUpperCase()} ${symbol} binary trade placed.`);
      loadBinary();
      loadState();
    } catch (err) {
      toast.err(err.message);
    } finally {
      setBinBusy(false);
    }
  };

  const livePnl = (p) => {
    if (quote) {
      const mark = p.side === 'buy' ? quote.bid : quote.ask;
      if (mark != null) return (mark - p.entryPrice) * p.qty * (p.side === 'buy' ? 1 : -1);
    }
    return Number(p.unrealizedPnl) || 0;
  };

  const lastCandle = candles[candles.length - 1] || null;
  const lastPrice = quote ? quote.last : (lastCandle ? lastCandle.c : null);
  const chg = quote && quote.changePct != null ? quote.changePct : null;

  return (
    <div className={`term-root ${fs ? 'term-fs' : ''}`}>
      {/* top bar */}
      <div className="card" style={{ padding: 12, marginBottom: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div className="term-sym-row">
            <select value={symbol} onChange={(e) => pickSymbol(e.target.value)} aria-label="Instrument">
              {['forex', 'crypto', 'commodities', 'stocks', 'indices'].map((cat) => {
                const list = assets.filter((a) => a.category === cat);
                if (!list.length) return null;
                return (
                  <optgroup key={cat} label={cat.toUpperCase()}>
                    {list.map((a) => <option key={a.symbol} value={a.symbol}>{a.symbol} · {a.name}</option>)}
                  </optgroup>
                );
              })}
              {!assets.some((a) => a.symbol === symbol) && <option value={symbol}>{symbol}</option>}
            </select>
            <span style={{ fontSize: 22, fontWeight: 700 }}>{lastPrice != null ? fmtNum(lastPrice) : '—'}</span>
            {quote && <Badge tone={quote.ask >= quote.bid ? 'ok' : 'warn'}>Bid {fmtNum(quote.bid)} / Ask {fmtNum(quote.ask)}</Badge>}
            {chg != null && <Badge tone={chg >= 0 ? 'ok' : 'bad'}>{chg >= 0 ? '+' : ''}{Number(chg).toFixed(2)}%</Badge>}
            {chartMeta && chartMeta.session && <Badge tone={chartMeta.session.open ? 'ok' : 'info'}>{chartMeta.session.open ? 'Market open' : 'Market closed'}</Badge>}
            <button type="button" className="btn sm soft" onClick={toggleWatch} title="Watchlist">{inWatch ? '★ Watching' : '☆ Watch'}</button>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {chartMeta && chartMeta.dataLabel && <Badge tone="info">{chartMeta.dataLabel}</Badge>}
            <Badge tone={kind === 'real' ? 'warn' : 'ok'}>{kind === 'real' ? 'REAL MONEY' : 'DEMO'}</Badge>
            <button type="button" className="btn sm soft" onClick={() => setFs((v) => !v)}>{fs ? 'Exit full screen' : 'Full screen'}</button>
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <div className="term-tf">
            {TFS.map((t) => (
              <button key={t} type="button" className={`btn sm ${tf === t ? '' : 'soft'}`} onClick={() => setTf(t)}>{t}</button>
            ))}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {IND.map(([k, label]) => (
              <button key={k} type="button" className={`btn sm ${show[k] ? '' : 'soft'}`} onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}>{label}</button>
            ))}
            <button type="button" className={`btn sm ${tool === 'level' ? '' : 'soft'}`} onClick={() => setTool(tool === 'level' ? 'none' : 'level')}>＋ Level</button>
          </div>
          <div className="row" style={{ gap: 4, alignItems: 'center' }}>
            <button type="button" className="btn sm soft" onClick={() => setZoom((z) => Math.min(300, Math.round(z * 1.4)))}>− Zoom</button>
            <span className="dim" style={{ fontSize: 12 }}>{Math.min(zoom, candles.length)} bars</span>
            <button type="button" className="btn sm soft" onClick={() => setZoom((z) => Math.max(20, Math.round(z / 1.4)))}>+ Zoom</button>
          </div>
        </div>
      </div>

      <div className="term-grid">
        {/* ----------------------------- main column ---------------------------- */}
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          <div className="card" style={{ padding: 10 }}>
            {chartErr && <Notice tone="bad">{chartErr}</Notice>}
            {chartBusy && candles.length === 0 && !chartErr && <div style={{ padding: 40, textAlign: 'center' }}><Spinner /></div>}
            {!chartErr && candles.length > 0 && (
              <CandleChart
                candles={candles}
                ind={ind}
                zoom={zoom}
                levels={levels}
                tool={tool}
                onAddLevel={(p) => setLevels((l) => (l.includes(p) ? l : [...l, p].slice(-12)))}
                show={show}
              />
            )}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8, justifyContent: 'space-between' }}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="dim" style={{ fontSize: 12 }}>Levels:</span>
                {levels.length === 0 && <span className="dim" style={{ fontSize: 12 }}>activate “＋ Level” and click the chart to place support/resistance</span>}
                {levels.map((lv) => (
                  <button key={lv} type="button" className="btn sm soft" onClick={() => setLevels((l) => l.filter((x) => x !== lv))} title="Remove level">{axisPrice(lv)} ✕</button>
                ))}
              </div>
              {lastCandle && (
                <span className="dim" style={{ fontSize: 12 }}>
                  O {axisPrice(lastCandle.o)} · H {axisPrice(lastCandle.h)} · L {axisPrice(lastCandle.l)} · C {axisPrice(lastCandle.c)}
                </span>
              )}
            </div>
          </div>

          {/* tabs: positions / orders / history / binary */}
          <div className="card" style={{ padding: 12 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {[['positions', `Positions (${positions.length})`], ['orders', `Open orders (${orders.length})`], ['history', 'Trade history'], ['trades', 'Filled / closed']].map(([k, label]) => (
                <button key={k} type="button" className={`btn sm ${tab === k ? '' : 'soft'}`} onClick={() => setTab(k)}>{label}</button>
              ))}
            </div>

            {tab === 'positions' && (
              positions.length === 0 ? <Empty>No open positions on this account.</Empty> : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Mark</th><th>Lev</th><th>Margin</th><th>SL / TP</th><th>Floating P&L</th><th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {positions.map((p) => {
                        const pnl = livePnl(p);
                        return (
                          <React.Fragment key={p.id}>
                            <tr>
                              <td>{p.symbol}</td>
                              <td><Badge tone={p.side === 'buy' ? 'ok' : 'bad'}>{p.side.toUpperCase()}</Badge></td>
                              <td>{fmtNum(p.qty)}</td>
                              <td>{fmtNum(p.entryPrice)}</td>
                              <td>{quote ? fmtNum(p.side === 'buy' ? quote.bid : quote.ask) : fmtNum(p.markPrice)}</td>
                              <td>{fmtNum(p.leverage)}×</td>
                              <td>{fmtMoney(p.margin)}</td>
                              <td>{p.stopLoss != null ? fmtNum(p.stopLoss) : '—'} / {p.takeProfit != null ? fmtNum(p.takeProfit) : '—'}</td>
                              <td style={{ color: pnl >= 0 ? '#10b981' : '#ef4444' }}>{pnl >= 0 ? '+' : ''}{fmtMoney(pnl)}</td>
                              <td>
                                <div className="row" style={{ gap: 4 }}>
                                  <button type="button" className="btn sm soft" onClick={() => closePosition(p)}>Close</button>
                                  <button type="button" className="btn sm soft" onClick={() => startEdit(p)}>SL/TP</button>
                                </div>
                              </td>
                            </tr>
                            {editingPos === p.id && (
                              <tr>
                                <td colSpan={10}>
                                  <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                                    <Field label="Stop loss"><input value={editForm.stopLoss} onChange={(e) => setEditForm((f) => ({ ...f, stopLoss: e.target.value }))} placeholder="empty = none" /></Field>
                                    <Field label="Take profit"><input value={editForm.takeProfit} onChange={(e) => setEditForm((f) => ({ ...f, takeProfit: e.target.value }))} placeholder="empty = none" /></Field>
                                    <button type="button" className="btn sm" onClick={() => saveEdit(p)}>Save</button>
                                    <button type="button" className="btn sm soft" onClick={() => setEditingPos(null)}>Cancel</button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {tab === 'orders' && (
              orders.length === 0 ? <Empty>No working orders.</Empty> : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="table">
                    <thead>
                      <tr><th>Symbol</th><th>Side</th><th>Type</th><th>Qty</th><th>Trigger</th><th>Status</th><th>Placed</th><th></th></tr>
                    </thead>
                    <tbody>
                      {orders.map((o) => (
                        <tr key={o.id}>
                          <td>{o.symbol}</td>
                          <td><Badge tone={o.side === 'buy' ? 'ok' : 'bad'}>{o.side.toUpperCase()}</Badge></td>
                          <td>{o.type}</td>
                          <td>{fmtNum(o.qty)}</td>
                          <td>{o.price != null ? fmtNum(o.price) : '—'}</td>
                          <td><Badge tone="warn">{o.status}</Badge></td>
                          <td>{timeAgo(o.created_at)}</td>
                          <td><button type="button" className="btn sm soft" onClick={() => cancelOrder(o)}>Cancel</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {tab === 'history' && (
              closed.length === 0 ? <Empty>No closed trades yet.</Empty> : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="table">
                    <thead>
                      <tr><th>Closed</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&L</th></tr>
                    </thead>
                    <tbody>
                      {closed.map((t) => {
                        const pnl = Number(t.pnl) || 0;
                        return (
                          <tr key={t.id}>
                            <td>{fmtDate(t.closed_at || t.created_at)}</td>
                            <td>{t.symbol}</td>
                            <td><Badge tone={t.side === 'buy' ? 'ok' : 'bad'}>{String(t.side || '').toUpperCase()}</Badge></td>
                            <td>{fmtNum(t.qty)}</td>
                            <td>{fmtNum(t.entryPrice ?? t.entry_price)}</td>
                            <td>{fmtNum(t.exitPrice ?? t.exit_price)}</td>
                            <td style={{ color: pnl >= 0 ? '#10b981' : '#ef4444' }}>{pnl >= 0 ? '+' : ''}{fmtMoney(pnl)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {tab === 'trades' && <TradeLog kind={kind} />}
          </div>
        </div>

        {/* ------------------------------ side column ---------------------------- */}
        <div className="term-side-card">
          {/* account summary */}
          <div className="card" style={{ padding: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <b>Account</b>
              <div className="row" style={{ gap: 4 }}>
                <button type="button" className={`btn sm ${kind === 'demo' ? '' : 'soft'}`} onClick={() => setKind('demo')}>Demo</button>
                <button type="button" className={`btn sm ${kind === 'real' ? '' : 'soft'}`} onClick={() => setKind('real')}>Real</button>
              </div>
            </div>
            {stateErr && <Notice tone="bad">{stateErr}</Notice>}
            {!account && !stateErr && <div style={{ padding: 14, textAlign: 'center' }}><Spinner /></div>}
            {account && (
              <div style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Balance</span><b>{fmtMoney(account.balance)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Equity</span><b>{fmtMoney(account.equity)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Available</span><b>{fmtMoney(account.available)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Used margin</span><b>{fmtMoney(account.usedMargin)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Free margin</span><b>{fmtMoney(account.freeMargin)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Floating P&amp;L</span><b style={{ color: account.floatingPnl >= 0 ? '#10b981' : '#ef4444' }}>{fmtMoney(account.floatingPnl)}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Margin level</span><b>{account.marginLevel != null ? `${Number(account.marginLevel).toFixed(1)}%` : '—'}</b></div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span className="dim">Pending withdrawals</span><b>{fmtMoney(account.pendingWithdrawal)}</b></div>
              </div>
            )}
            {kind === 'real' && realBlock && <div style={{ marginTop: 8 }}><Notice tone="warn">{realBlock}</Notice></div>}
          </div>

          {/* order mode + ticket */}
          <div className="card" style={{ padding: 12 }}>
            <div className="row" style={{ gap: 6, marginBottom: 10 }}>
              <button type="button" className={`btn sm ${mode === 'spot' ? '' : 'soft'}`} onClick={() => setMode('spot')}>Spot / Margin</button>
              <button type="button" className={`btn sm ${mode === 'binary' ? '' : 'soft'}`} onClick={() => setMode('binary')}>Binary options</button>
            </div>

            {mode === 'spot' && (
              <form onSubmit={placeOrder} style={{ display: 'grid', gap: 8 }}>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className={`btn ${form.side === 'buy' ? '' : 'soft'}`} style={{ flex: 1 }} onClick={() => setForm((f) => ({ ...f, side: 'buy' }))}>BUY</button>
                  <button type="button" className={`btn ${form.side === 'sell' ? 'danger' : 'soft'}`} style={{ flex: 1 }} onClick={() => setForm((f) => ({ ...f, side: 'sell' }))}>SELL</button>
                </div>
                <Field label="Order type">
                  <select value={form.type} onChange={setField('type')}>
                    <option value="market">Market</option>
                    <option value="limit">Limit</option>
                    <option value="stop">Stop</option>
                  </select>
                </Field>
                <Field label="Quantity (units)">
                  <input value={form.qty} onChange={setField('qty')} type="number" step="any" min="0" required />
                </Field>
                {form.type !== 'market' && (
                  <Field label="Trigger price">
                    <input value={form.price} onChange={setField('price')} type="number" step="any" min="0" required placeholder="limit / stop price" />
                  </Field>
                )}
                <Field label={`Leverage (max ${capLev}×)`}>
                  <input value={form.leverage} onChange={setField('leverage')} type="number" step="any" min="1" max={capLev} placeholder={`default ${capLev}×`} />
                </Field>
                <div className="row" style={{ gap: 8 }}>
                  <Field label="Stop loss"><input value={form.stopLoss} onChange={setField('stopLoss')} type="number" step="any" min="0" placeholder="optional" /></Field>
                  <Field label="Take profit"><input value={form.takeProfit} onChange={setField('takeProfit')} type="number" step="any" min="0" placeholder="optional" /></Field>
                </div>
                <div className="dim" style={{ fontSize: 12, display: 'grid', gap: 2 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><span>Reference price</span><span>{refPrice > 0 ? fmtNum(refPrice) : '—'}</span></div>
                  <div className="row" style={{ justifyContent: 'space-between' }}><span>Notional value</span><span>{notional > 0 ? fmtMoney(notional) : '—'}</span></div>
                  <div className="row" style={{ justifyContent: 'space-between' }}><span>Estimated margin</span><span>{estMargin > 0 ? fmtMoney(estMargin) : '—'}</span></div>
                  <div className="row" style={{ justifyContent: 'space-between' }}><span>Commission ({Number(atType.commission_pct) || 0}%)</span><span>{estCommission > 0 ? fmtMoney(estCommission) : '—'}</span></div>
                </div>
                {orderBlocked && <Notice tone="warn">Real-money orders are disabled: {realBlock}</Notice>}
                {!state && <Notice tone="info">Loading account…</Notice>}
                <button type="submit" className="btn" disabled={submitting || orderBlocked || !state} style={{ opacity: submitting || orderBlocked || !state ? 0.55 : 1 }}>
                  {submitting ? 'Submitting…' : `${form.side === 'buy' ? 'Buy' : 'Sell'} ${symbol}`}
                </button>
              </form>
            )}

            {mode === 'binary' && (
              <div style={{ display: 'grid', gap: 8 }}>
                {binErr && <Notice tone="bad">{binErr}</Notice>}
                {!binary && !binErr && <div style={{ padding: 14, textAlign: 'center' }}><Spinner /></div>}
                {binary && !binary.enabled && (
                  <Notice tone="warn">
                    Binary options are not enabled for this platform. {binary.blockReason || ''}
                  </Notice>
                )}
                {binary && binary.enabled && (
                  <form onSubmit={placeBinary} style={{ display: 'grid', gap: 8 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className={`btn ${binForm.direction === 'up' ? '' : 'soft'}`} style={{ flex: 1 }} onClick={() => setBinForm((f) => ({ ...f, direction: 'up' }))}>UP</button>
                      <button type="button" className={`btn ${binForm.direction === 'down' ? 'danger' : 'soft'}`} style={{ flex: 1 }} onClick={() => setBinForm((f) => ({ ...f, direction: 'down' }))}>DOWN</button>
                    </div>
                    <Field label="Investment amount"><input value={binForm.amount} onChange={(e) => setBinForm((f) => ({ ...f, amount: e.target.value }))} type="number" step="any" min="0" required /></Field>
                    <Field label="Expiry">
                      <select value={binForm.expiryMinutes} onChange={(e) => setBinForm((f) => ({ ...f, expiryMinutes: Number(e.target.value) }))}>
                        {(binary.expiries || [1, 5, 15]).map((m) => <option key={m} value={m}>{m} min</option>)}
                      </select>
                    </Field>
                    <div className="dim" style={{ fontSize: 12, display: 'grid', gap: 2 }}>
                      <div className="row" style={{ justifyContent: 'space-between' }}><span>Payout</span><span>{binary.payoutPct}%</span></div>
                      <div className="row" style={{ justifyContent: 'space-between' }}><span>Profit if in the money</span><span>{fmtMoney(Number(binForm.amount) * (Number(binary.payoutPct) / 100))}</span></div>
                      <div className="row" style={{ justifyContent: 'space-between' }}><span>Total payout</span><span>{fmtMoney(Number(binForm.amount) * (1 + Number(binary.payoutPct) / 100))}</span></div>
                      <div className="row" style={{ justifyContent: 'space-between' }}><span>Entry</span><span>{quote ? fmtNum(quote.last) : '—'}</span></div>
                    </div>
                    <button type="submit" className="btn" disabled={binBusy} style={{ opacity: binBusy ? 0.55 : 1 }}>{binBusy ? 'Placing…' : `Place ${binForm.direction.toUpperCase()} ${symbol}`}</button>
                    {binary.disclosure && <p className="dim" style={{ fontSize: 11, margin: 0 }}>{binary.disclosure}</p>}
                  </form>
                )}
              </div>
            )}
          </div>

          {/* alerts */}
          <div className="card" style={{ padding: 12 }}>
            <b style={{ display: 'block', marginBottom: 8 }}>Price alerts · {symbol}</b>
            <form onSubmit={addAlert} className="row" style={{ gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Direction">
                <select value={alertDir} onChange={(e) => setAlertDir(e.target.value)}>
                  <option value="above">Above</option>
                  <option value="below">Below</option>
                </select>
              </Field>
              <Field label="Price"><input value={alertPrice} onChange={(e) => setAlertPrice(e.target.value)} type="number" step="any" min="0" required style={{ width: 100 }} /></Field>
              <button type="submit" className="btn sm">Set alert</button>
            </form>
            <div style={{ marginTop: 8, display: 'grid', gap: 4 }}>
              {alerts.length === 0 && <span className="dim" style={{ fontSize: 12 }}>No alerts set.</span>}
              {alerts.map((a) => (
                <div key={a.id} className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span>{a.symbol} {a.direction} {fmtNum(a.price)} <Badge tone={a.status === 'triggered' ? 'ok' : 'info'}>{a.status}</Badge></span>
                  <button type="button" className="btn sm soft" onClick={() => removeAlert(a.id)}>✕</button>
                </div>
              ))}
            </div>
          </div>

          {/* watchlist */}
          <div className="card" style={{ padding: 12 }}>
            <b style={{ display: 'block', marginBottom: 8 }}>Watchlist</b>
            {watch.length === 0 && <span className="dim" style={{ fontSize: 12 }}>Empty — use “☆ Watch” to add instruments.</span>}
            <div style={{ display: 'grid', gap: 4 }}>
              {watch.map((s) => (
                <button key={s} type="button" className={`btn sm ${s === symbol ? '' : 'soft'}`} style={{ justifyContent: 'space-between' }} onClick={() => pickSymbol(s)}>
                  <span>{s}</span>
                  <span>{quotes[s] && quotes[s].last != null ? fmtNum(quotes[s].last) : ''}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* trade_log table rows for the selected account kind */
function TradeLog({ kind }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    api('/trading/trades')
      .then((r) => { if (alive) { setD(r); setErr(''); } })
      .catch((e) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, []);
  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <div style={{ padding: 20, textAlign: 'center' }}><Spinner /></div>;
  const rows = (d.trades || []).filter((t) => (t.account_kind || 'demo') === kind);
  if (rows.length === 0) return <Empty>No trade log records for this account.</Empty>;
  const keys = ['created_at', 'symbol', 'side', 'order_type', 'qty', 'price', 'fill_price', 'status', 'commission', 'slippage', 'account_kind'];
  const showKeys = keys.filter((k) => rows.some((r) => r[k] != null));
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead><tr>{showKeys.map((k) => <th key={k}>{k.replace(/_/g, ' ')}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {showKeys.map((k) => (
                <td key={k}>
                  {k === 'created_at' ? fmtDate(r[k])
                    : typeof r[k] === 'number' && /commission|price|slippage/.test(k) ? fmtNum(r[k])
                      : String(r[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
