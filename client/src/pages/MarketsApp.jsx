import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtNum, fmtPct, timeAgo } from '../api';
import { PageHead, Badge, Spinner, Empty, useMarketStream, useToast } from '../components';

const CATS = [['all', 'All'], ['forex', 'Forex'], ['crypto', 'Crypto'], ['commodities', 'Commodities'], ['stocks', 'Stocks'], ['indices', 'Indices']];

function sessionLabel(s) {
  if (!s) return null;
  return s.open ? 'Open' : 'Closed';
}

// Provider info from /api/markets/assets: { active, providers: [{ code, configured, label, note }] }
function SourceBadges({ provider }) {
  const list = (provider && provider.providers || []).filter((p) => p.configured);
  if (list.length === 0) return null;
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {list.map((p) => (
        <Badge key={p.code} tone={p.code === 'yahoo' ? 'warn' : 'ok'}>{p.label}</Badge>
      ))}
    </div>
  );
}

export default function MarketsApp() {
  const [data, setData] = useState(null);
  const [watch, setWatch] = useState([]);
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [onlyWatch, setOnlyWatch] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const { quotes } = useMarketStream((data && data.assets || []).map((a) => a.symbol), 2500);

  const load = useCallback(async () => {
    try {
      const d = await api('/markets/assets');
      setData(d);
      setErr('');
    } catch (e) { setErr(e.message); }
  }, []);

  const loadWatch = useCallback(async () => {
    try {
      const w = await api('/account/watchlist');
      setWatch(w.watchlist || []);
    } catch { /* watchlist is optional */ }
  }, []);

  useEffect(() => { load(); loadWatch(); }, [load, loadWatch]);

  const toggleWatch = async (symbol) => {
    const inList = watch.includes(symbol);
    setWatch((w) => (inList ? w.filter((s) => s !== symbol) : [...w, symbol]));
    try {
      if (inList) await api(`/account/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' });
      else await api('/account/watchlist', { method: 'POST', body: { symbol } });
    } catch (e) {
      toast.err(e.message);
      loadWatch();
    }
  };

  const rows = useMemo(() => {
    if (!data) return [];
    const qq = q.trim().toLowerCase();
    return (data.assets || [])
      .map((a) => {
        const live = quotes[a.symbol] || a.quote || null;
        return { ...a, live };
      })
      .filter((a) => cat === 'all' || a.category === cat)
      .filter((a) => !onlyWatch || watch.includes(a.symbol))
      .filter((a) => !qq || a.symbol.toLowerCase().includes(qq) || (a.name || '').toLowerCase().includes(qq));
  }, [data, quotes, cat, q, onlyWatch, watch]);

  const status = Object.keys(quotes || {}).length > 0 ? 'live' : 'connecting';
  const assetCount = data ? (data.assets || []).length : 0;

  return (
    <div>
      <PageHead
        title="Markets"
        sub="Live quotes across forex, crypto, commodities, stocks and indices."
        right={data ? <SourceBadges provider={data.provider} /> : null}
      />

      {err ? <div className="card" style={{ marginTop: 14 }}><Empty>{err}</Empty></div> : null}
      {!data && !err ? <div className="center" style={{ padding: 60 }}><Spinner /></div> : null}

      {data ? (
        <>
          <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            {CATS.map(([k, label]) => (
              <button key={k} className={`btn sm ${cat === k ? '' : 'soft'}`} onClick={() => setCat(k)}>{label}</button>
            ))}
            <button className={`btn sm ${onlyWatch ? '' : 'soft'}`} onClick={() => setOnlyWatch((v) => !v)}>
              {'\u2605'} Watchlist ({watch.length})
            </button>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search symbol or name"
              style={{ maxWidth: 220 }}
            />
            <Badge tone={status === 'live' ? 'ok' : status === 'reconnecting' ? 'warn' : 'info'}>
              stream: {status}
            </Badge>
          </div>

          <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
            {assetCount} instruments &middot; quotes update about every 2s &middot; spread markup shown per asset.
          </div>

          <div className="card" style={{ marginTop: 14, overflowX: 'auto' }}>
            {rows.length === 0 ? <Empty>No instruments match your filters.</Empty> : (
              <table className="table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Instrument</th>
                    <th>Category</th>
                    <th>Bid / Ask</th>
                    <th>Change</th>
                    <th>Spread</th>
                    <th>Session</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const l = a.live;
                    const chg = l && l.changePct != null ? Number(l.changePct) : null;
                    const sess = data.sessions && data.sessions[a.category];
                    const inW = watch.includes(a.symbol);
                    return (
                      <tr key={a.symbol}>
                        <td>
                          <button
                            className="btn soft sm"
                            title={inW ? 'Remove from watchlist' : 'Add to watchlist'}
                            onClick={() => toggleWatch(a.symbol)}
                          >
                            {inW ? '\u2605' : '\u2606'}
                          </button>
                        </td>
                        <td>
                          <b>{a.symbol}</b>
                          <div className="dim" style={{ fontSize: 12 }}>{a.name}</div>
                        </td>
                        <td><Badge tone="info">{a.category}</Badge></td>
                        <td>
                          <div className="num">{l ? fmtNum(l.bid) : '\u2014'} / {l ? fmtNum(l.ask) : '\u2014'}</div>
                          {l && l.ts ? <div className="dim" style={{ fontSize: 11 }}>{timeAgo(l.ts)}</div> : null}
                        </td>
                        <td>
                          {chg != null
                            ? <Badge tone={chg >= 0 ? 'ok' : 'bad'}>{fmtPct(chg)}</Badge>
                            : <span className="dim">{'\u2014'}</span>}
                        </td>
                        <td className="dim">{a.spreadPct != null ? `${Number(a.spreadPct).toFixed(3)}%` : '\u2014'}</td>
                        <td>
                          {sess ? <Badge tone={sess.open ? 'ok' : 'warn'}>{sessionLabel(sess)}</Badge> : <span className="dim">{'\u2014'}</span>}
                        </td>
                        <td>
                          <Link className="btn sm" to={`/app/trade?symbol=${encodeURIComponent(a.symbol)}`}>Trade</Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
