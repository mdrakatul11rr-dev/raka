import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtPrice, fmtPct, fmtNum, fmtDate } from '../api';
import { useMarketStream, DataSourceBadge, Tabs, Badge, Notice, Spinner, useLoad, Stat } from '../components';

/* --------------------------------- shared --------------------------------- */
function HeroChart() {
  // Decorative, brand-original candlestick illustration built from deterministic data.
  const bars = [
    [42, 58, 38, 55], [55, 62, 48, 50], [50, 66, 49, 63], [63, 70, 58, 60], [60, 64, 52, 54],
    [54, 60, 47, 59], [59, 74, 57, 71], [71, 78, 66, 68], [68, 72, 61, 70], [70, 84, 68, 82],
    [82, 88, 76, 79], [79, 85, 72, 84], [84, 96, 82, 92], [92, 99, 86, 89], [89, 95, 83, 94],
    [94, 101, 90, 97], [97, 103, 91, 93], [93, 98, 87, 96],
  ];
  const W = 560, H = 250, pad = 14;
  const bw = (W - pad * 2) / bars.length;
  const y = (v) => H - pad - ((v - 25) / 85) * (H - pad * 2);
  return (
    <svg className="candle-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="TRADE RAKA market chart illustration">
      <defs>
        <linearGradient id="hg" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#10d68a" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#10d68a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.2, 0.4, 0.6, 0.8].map((f) => <line key={f} x1={pad} x2={W - pad} y1={pad + f * (H - pad * 2)} y2={pad + f * (H - pad * 2)} stroke="#1e2a25" strokeDasharray="3 5" />)}
      <path d={bars.map((b, i) => `${i ? 'L' : 'M'}${pad + i * bw + bw / 2},${y(b[3])}`).join(' ')} fill="none" stroke="#10d68a" strokeWidth="1.6" opacity="0.5" />
      <path d={`${bars.map((b, i) => `${i ? 'L' : 'M'}${pad + i * bw + bw / 2},${y(b[3])}`).join(' ')} L${pad + (bars.length - 1) * bw + bw / 2},${H - pad} L${pad + bw / 2},${H - pad} Z`} fill="url(#hg)" />
      {bars.map((b, i) => {
        const [o, h, l, c] = b;
        const x = pad + i * bw;
        const up = c >= o;
        const col = up ? '#10d68a' : '#f4545f';
        const top = y(Math.max(o, c));
        const bot = y(Math.min(o, c));
        return (
          <g key={i}>
            <line x1={x + bw / 2} x2={x + bw / 2} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.3" />
            <rect x={x + bw * 0.18} y={top} width={bw * 0.64} height={Math.max(1.5, bot - top)} fill={col} rx="1" opacity={up ? 0.95 : 0.85} />
          </g>
        );
      })}
    </svg>
  );
}

function Ticker() {
  const { quotes } = useMarketStream(null, 4000);
  const list = Object.values(quotes);
  if (!list.length) return <div className="ticker"><div className="wrap-x dim" style={{ fontSize: 12 }}>Market data loading…</div></div>;
  const doubled = [...list, ...list];
  return (
    <div className="ticker">
      <div className="ticker-track">
        {doubled.map((q, i) => (
          <span key={i} className="ticker-item">
            <strong style={{ color: 'var(--muted)', fontWeight: 600 }}>{q.symbol}</strong>
            <span>{fmtPrice(q.last, q.last > 500 ? 2 : 4)}</span>
            <span className={Number(q.changePct) >= 0 ? 'ok' : 'bad'}>{q.changePct === null || q.changePct === undefined ? '' : fmtPct(q.changePct)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function usePublicInfo() {
  return useLoad(() => api('/public/info'), []);
}

function MarketTable({ limit, compact }) {
  const { quotes } = useMarketStream(null, 2500);
  const { data } = useLoad(() => api('/markets/assets'), []);
  const assets = data ? data.assets : [];
  const rows = limit ? assets.slice(0, limit) : assets;
  if (!data) return <Spinner />;
  return (
    <>
      <div className="row between mb-4 wrap">
        <div className="row wrap"><DataSourceBadge provider={data.provider} /></div>
        <div className="dim" style={{ fontSize: 11.5 }}>Timestamps shown in your local time · bid/ask derived from provider quotes</div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Instrument</th><th>Category</th><th className="num">Bid</th><th className="num">Ask</th><th className="num">Last</th><th className="num">24h change</th><th className="num">Spread</th>{!compact && <th>Session</th>}<th>Updated</th></tr>
          </thead>
          <tbody>
            {rows.map((a) => {
              const q = quotes[a.symbol] || a.quote || {};
              const up = Number(q.changePct) >= 0;
              return (
                <tr key={a.symbol}>
                  <td><strong>{a.name}</strong><div className="dim mono" style={{ fontSize: 11 }}>{a.symbol}</div></td>
                  <td style={{ textTransform: 'capitalize' }}>{a.category}</td>
                  <td className="num">{q.bid !== undefined ? fmtPrice(q.bid, q.bid > 500 ? 2 : 4) : '—'}</td>
                  <td className="num">{q.ask !== undefined ? fmtPrice(q.ask, q.ask > 500 ? 2 : 4) : '—'}</td>
                  <td className="num"><strong>{q.last !== undefined ? fmtPrice(q.last, q.last > 500 ? 2 : 4) : '—'}</strong></td>
                  <td className={`num ${q.changePct === null || q.changePct === undefined ? 'dim' : up ? 'ok' : 'bad'}`}>{q.changePct === null || q.changePct === undefined ? '—' : fmtPct(q.changePct)}</td>
                  <td className="num dim">{a.spreadPct !== undefined ? `${fmtNum(a.spreadPct * 100, 3)}%` : '—'}</td>
                  {!compact && <td className="dim" style={{ fontSize: 12 }}>{data.sessions && data.sessions[a.category] ? (data.sessions[a.category].isOpen ? 'Open' : 'Closed') : '—'}</td>}
                  <td className="dim" style={{ fontSize: 11.5 }}>{q.ts ? new Date(q.ts).toLocaleTimeString() : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.provider && data.provider.mode !== 'live' ? (
        <Notice kind="warn" >
          Market data source: <strong>{data.provider.source || 'reference data'}</strong> — {data.provider.mode === 'delayed' ? 'prices are delayed, not real-time' : 'prices may be derived from reference/simulated feeds for demo purposes'}. Data labels are shown next to every quote inside the terminal.
        </Notice>
      ) : null}
    </>
  );
}

/* ---------------------------------- home ---------------------------------- */
export function Home() {
  const { data: info } = usePublicInfo();
  const { queries, quotes } = useMarketStreamQuotes();
  const featured = ['EURUSD', 'BTCUSD', 'XAUUSD', 'NAS100', 'AAPL', 'TSLA'].filter((s) => quotes[s]).slice(0, 6);
  const reg = info && info.settings ? info.settings : {};
  return (
    <>
      <section className="hero">
        <div className="wrap-x hero-grid">
          <div>
            <div className="eyebrow">International multi-asset broker platform</div>
            <h1>Trade Smart.<br /><span style={{ color: 'var(--em)' }}>Trade Global.</span></h1>
            <p className="lead">
              TRADE RAKA gives you a professional terminal for forex, crypto, commodities, stocks and indices —
              live or clearly-labelled market data, transparent fee schedules and a full demo environment before any real money is at risk.
            </p>
            <div className="hero-cta">
              <Link className="btn" to="/register">Create free demo account</Link>
              <Link className="btn ghost" to="/markets">Explore markets</Link>
            </div>
            <div className="trust-row">
              <span>✓ 27+ instruments · 5 asset classes</span>
              <span>✓ $100,000 virtual demo balance</span>
              <span>✓ Transparent fees shown before every transaction</span>
            </div>
          </div>
          <div className="card accent" style={{ padding: 16 }}>
            <div className="row between" style={{ marginBottom: 8 }}>
              <strong>Market overview</strong>
              <Badge tone="info">Illustrative chart</Badge>
            </div>
            <HeroChart />
            <div className="grid g3 mt-2" style={{ gap: 8 }}>
              {featured.slice(0, 3).map((s) => {
                const q = quotes[s];
                return (
                  <div key={s} className="stat" style={{ padding: 10 }}>
                    <div className="label">{s}</div>
                    <div className="value" style={{ fontSize: 15 }}>{fmtPrice(q.last, q.last > 500 ? 2 : 4)}</div>
                    <div className={`sub ${Number(q.changePct) >= 0 ? 'ok' : 'bad'}`}>{q.changePct === null ? '' : fmtPct(q.changePct)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
      <Ticker />

      <section className="section">
        <div className="wrap-x">
          <div className="section-head">
            <div className="eyebrow">Why TRADE RAKA</div>
            <h2>Everything a serious trader expects — built transparently</h2>
          </div>
          <div className="grid g4">
            {[
              ['📈', 'Professional terminal', 'Candlestick & line charts, 7 timeframes, RSI, MACD, moving averages, Bollinger Bands, drawing tools, alerts and fullscreen mode.'],
              ['🌍', 'Global markets', 'Forex majors, crypto, commodities, US equities and index CFDs with bid/ask, session status and data-source labels on every quote.'],
              ['🛡️', 'Segregated ledger', 'A double-entry, immutable ledger separates demo and real balances, reserved margin, fees and company revenue — nothing is edited directly.'],
              ['🧾', 'Transparent fees', 'Every deposit, withdrawal and commission fee is disclosed before you confirm, itemised on receipts and recorded in your fee history.'],
            ].map(([icon, title, body]) => (
              <div key={title} className="card">
                <div className="feature-icon">{icon}</div>
                <h3>{title}</h3>
                <p style={{ fontSize: 13 }}>{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap-x">
          <div className="row between wrap mb-4">
            <div>
              <div className="eyebrow">Live market snapshot</div>
              <h2 style={{ marginBottom: 4 }}>Markets at a glance</h2>
            </div>
            <Link className="btn ghost sm" to="/markets">View all markets →</Link>
          </div>
          <MarketTable compact />
        </div>
      </section>

      <section className="section">
        <div className="wrap-x">
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <div className="card accent">
              <div className="row between mb-4"><h3 style={{ margin: 0 }}>What you get at TRADE RAKA</h3><Badge>Demo available now</Badge></div>
              <ul className="muted" style={{ paddingLeft: 18, fontSize: 13.5 }}>
                <li>Instant demo account funded with virtual money — practice without risk</li>
                <li>Real-time or delayed market data with explicit source labels</li>
                <li>Market orders, limit orders, stop orders, stop-loss and take-profit</li>
                <li>Leverage, margin, equity, free-margin and margin-level monitoring</li>
                <li>KYC identity verification workflow and full account security centre</li>
                <li>Referral &amp; affiliate programme, VIP membership tiers and leaderboards</li>
              </ul>
              <Link className="btn mt-2" to="/register">Open your account</Link>
            </div>
            <div className="card">
              <div className="row between mb-4"><h3 style={{ margin: 0 }}>Account types</h3><Badge tone="warn">Real money inactive</Badge></div>
              <div className="col" style={{ gap: 8 }}>
                {(info ? info.accountTypes : []).map((t) => (
                  <div key={t.code} className="row between" style={{ padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--panel-2)' }}>
                    <div>
                      <strong>{t.name}</strong>
                      <div className="dim" style={{ fontSize: 12 }}>{t.description}</div>
                    </div>
                    <div className="num mono" style={{ fontSize: 12.5 }}>${fmtNum(t.min_deposit, 0)} min</div>
                  </div>
                ))}
              </div>
              <div className="mt-4 notice warn">
                {reg.regulatoryNotice || 'Real-money functionality is disabled until the operator has obtained all required licences, payment agreements and execution-provider agreements.'}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap-x">
          <div className="card pad-lg" style={{ textAlign: 'center', background: 'radial-gradient(700px 260px at 50% 0%, rgba(16,214,138,.16), transparent 70%), linear-gradient(180deg, var(--panel), #0c1210)' }}>
            <div className="eyebrow" style={{ justifyContent: 'center' }}>Start in under a minute</div>
            <h2>Open your TRADE RAKA demo account today</h2>
            <p style={{ maxWidth: 560, margin: '0 auto 18px' }}>
              Practice with virtual funds on real market pricing. Real-money accounts become available only once licensing,
              KYC and payment channels are approved by the operator.
            </p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <Link className="btn" to="/register">Create account</Link>
              <Link className="btn ghost" to="/account-types">Compare account types</Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function useMarketStreamQuotes() {
  const { quotes } = useMarketStream(null, 4000);
  return { queries: null, quotes };
}

/* --------------------------------- about --------------------------------- */
export function About() {
  const { data: info } = usePublicInfo();
  const reg = info && info.settings ? info.settings : {};
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">About TRADE RAKA</div>
        <h2>An original, transparent multi-asset trading platform</h2>
        <p>TRADE RAKA is an independent trading technology platform built around a single principle: traders deserve honest pricing, transparent fees and clear disclosure of what is real and what is simulation.</p>
      </div>
      <div className="grid g3">
        {[
          ['What we are building', 'A complete trading ecosystem: professional terminal, segregated double-entry ledger, KYC, payments, affiliate programme and an institutional admin suite.'],
          ['How we handle real money', 'Real-money trading stays switched off until the operator holds the required licences in each jurisdiction, an execution agreement with a licensed broker/liquidity provider, and approved payment channels.'],
          ['What is available today', 'Registration, the demo trading terminal with real or clearly-labelled market data, wallet & fee transparency, KYC submission, support tickets and the admin panel.'],
        ].map(([t, b]) => <div key={t} className="card"><h3>{t}</h3><p style={{ fontSize: 13 }}>{b}</p></div>)}
      </div>
      <div className="card pad-lg mt-8">
        <h3>Our commitments</h3>
        <div className="grid g2">
          <ul className="muted" style={{ paddingLeft: 18, fontSize: 13.5 }}>
            <li>Never fabricate live prices — delayed or reference data is always labelled</li>
            <li>Never simulate real-money execution</li>
            <li>Never show fake licences, certificates or regulators</li>
            <li>Never hide fees — every charge is disclosed before confirmation</li>
          </ul>
          <ul className="muted" style={{ paddingLeft: 18, fontSize: 13.5 }}>
            <li>Never promise profits or misrepresent account benefits</li>
            <li>Never mix demo balances with real customer funds</li>
            <li>Never credit a deposit based on a screenshot alone</li>
            <li>Never expose customer identity documents to unauthorised staff</li>
          </ul>
        </div>
      </div>
      <Notice kind="warn" >
        {reg.regulatoryNotice || 'TRADE RAKA is not yet licensed in any jurisdiction to operate a real-money brokerage. Real-money services remain disabled.'}
      </Notice>
    </div>
  );
}

/* --------------------------------- markets --------------------------------- */
export function MarketsPublic() {
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Global markets</div>
        <h2>Five asset classes. One professional terminal.</h2>
        <p>Forex majors, major crypto pairs, commodities, leading US equities and global indices. Every quote shows its source and whether it is live or delayed.</p>
      </div>
      <div className="grid g5 mb-4">
        {[
          ['Forex', 'EUR/USD · GBP/USD · USD/JPY · AUD/USD · USD/CAD · EUR/GBP · USD/CHF · NZD/USD'],
          ['Crypto', 'BTC/USD · ETH/USD · XRP/USD · LTC/USD · SOL/USD — 24/7 markets'],
          ['Commodities', 'Gold (XAU/USD) · Silver (XAG/USD) · Crude Oil (WTI) · Natural Gas'],
          ['Stocks', 'Apple · Tesla · Microsoft · Amazon · NVIDIA — CFD price exposure'],
          ['Indices', 'NASDAQ 100 · S&P 500 · Dow Jones 30 · FTSE 100 · DAX 40'],
        ].map(([t, b]) => <div key={t} className="card"><h3 style={{ fontSize: 15 }}>{t}</h3><p className="dim" style={{ fontSize: 12 }}>{b}</p></div>)}
      </div>
      <MarketTable />
    </div>
  );
}

/* ---------------------------- trading conditions ---------------------------- */
export function TradingConditions() {
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Trading conditions</div>
        <h2>Clear rules for every order you place</h2>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Instrument class</th><th>Order types</th><th>Typical leverage</th><th>Minimum size</th><th>Session</th><th>Execution</th></tr></thead>
          <tbody>
            <tr><td>Forex majors</td><td>Market, Limit, Stop; SL/TP</td><td>Up to 50:1 (Standard) – 200:1 (eligible tiers)</td><td>0.01 lot</td><td>Sun 21:00 – Fri 21:00 UTC</td><td>Market execution</td></tr>
            <tr><td>Crypto</td><td>Market, Limit, Stop; SL/TP</td><td>Up to 50:1</td><td>0.01</td><td>24/7</td><td>Market execution</td></tr>
            <tr><td>Commodities</td><td>Market, Limit, Stop; SL/TP</td><td>Up to 50:1</td><td>0.01</td><td>Session-based</td><td>Market execution</td></tr>
            <tr><td>US Stocks (CFD)</td><td>Market, Limit, Stop; SL/TP</td><td>Up to 20:1</td><td>0.1</td><td>US cash hours</td><td>Market execution</td></tr>
            <tr><td>Indices</td><td>Market, Limit, Stop; SL/TP</td><td>Up to 50:1</td><td>0.01</td><td>Underlying exchange hours</td><td>Market execution</td></tr>
          </tbody>
        </table>
      </div>
      <div className="grid g2 mt-8">
        <div className="card">
          <h3>Margin &amp; execution model</h3>
          <p style={{ fontSize: 13 }}>Positions are margined using the instrument's leverage. Margin, floating P&amp;L, equity, free margin and margin level are calculated continuously. Stop-loss and take-profit levels are monitored on every market tick. Market orders are filled at the current ask (buy) or bid (sell) with the spread applied.</p>
        </div>
        <div className="card">
          <h3>Where execution happens</h3>
          <p style={{ fontSize: 13 }}>Demo orders are simulated against the platform's reference price engine and use virtual funds only. Real-money orders require an execution agreement with a licensed broker or liquidity provider; until the operator configures that provider and enables real trading, real-money orders are blocked server-side.</p>
        </div>
      </div>
      <Notice kind="warn">
        Leverage magnifies both profits and losses. Trading on margin can result in losses exceeding your initial margin. Ensure you fully understand the risks.
      </Notice>
    </div>
  );
}

/* ----------------------------------- fees ----------------------------------- */
const FEE_LABEL = { deposit: 'Deposit fee', withdrawal: 'Withdrawal fee', conversion: 'Currency conversion fee', trading: 'Trading commission' };
export function FeesPublic() {
  const { data, loading, error } = usePublicInfo();
  if (loading) return <div className="wrap-x section"><Spinner /></div>;
  if (error) return <div className="wrap-x section"><Notice kind="bad">{error.message}</Notice></div>;
  const fees = (data.fees || []).filter((f) => f.is_active);
  const byScope = {};
  for (const f of fees) { (byScope[f.scope] = byScope[f.scope] || []).push(f); }
  const exFee = (pct, amt) => amt * pct / 100;
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Fees &amp; commissions</div>
        <h2>Transparent pricing. Shown before you confirm.</h2>
        <p>Every fee is calculated server-side, displayed live in the deposit, withdrawal and order forms, recorded individually in the fee ledger and included in your receipts.</p>
      </div>
      {['deposit', 'withdrawal', 'trading', 'conversion'].map((scope) => (
        <div key={scope} className="mb-4">
          <h3 className="card-title">{FEE_LABEL[scope] || scope}</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fee</th><th>Payment method</th><th className="num">Percentage</th><th className="num">Fixed</th></tr></thead>
              <tbody>
                {(byScope[scope] || []).map((f) => (
                  <tr key={f.id}>
                    <td>{f.name}</td>
                    <td style={{ textTransform: 'capitalize' }}>{f.method ? f.method.replace(/_/g, ' ') : 'All instruments'}</td>
                    <td className="num">{fmtNum(f.pct, 3)}%</td>
                    <td className="num">{f.fixed ? `$${fmtNum(f.fixed, 2)}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <div className="grid g2 mt-4">
        <div className="card accent">
          <div className="card-title">Deposit example</div>
          <dl className="kv">
            <dt>Deposit amount</dt><dd>$100.00</dd>
            <dt>Deposit fee (1%)</dt><dd>$1.00</dd>
            <dt>Net credited</dt><dd className="ok">$99.00</dd>
          </dl>
        </div>
        <div className="card accent">
          <div className="card-title">Withdrawal example</div>
          <dl className="kv">
            <dt>Withdrawal amount</dt><dd>$100.00</dd>
            <dt>Withdrawal fee (2%)</dt><dd>$2.00</dd>
            <dt>Net payout</dt><dd className="ok">$98.00</dd>
          </dl>
        </div>
      </div>
      <Notice>
        Fees are configurable by payment method and account type from the administration panel. We never charge hidden fees or fees that are prohibited by applicable law. Trading commission is charged on opening a position and shown in the order ticket before you submit.
      </Notice>
    </div>
  );
}

/* --------------------------- deposit & withdrawal --------------------------- */
export function DepositWithdrawal() {
  const { data } = usePublicInfo();
  const providers = data ? data.providers || [] : [];
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Deposits &amp; withdrawals</div>
        <h2>Fund your account — only through approved channels</h2>
        <p>Choose an approved payment method, get exact instructions with a unique reference, and track every deposit and payout from your dashboard.</p>
      </div>
      <div className="table-wrap mb-4">
        <table>
          <thead><tr><th>Method</th><th>Type</th><th className="num">Deposit fee</th><th>Status</th><th>Notes</th></tr></thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.code}>
                <td><strong>{p.name}</strong></td>
                <td style={{ textTransform: 'capitalize' }}>{String(p.kind).replace(/_/g, ' ')}</td>
                <td className="num">{fmtNum(p.feePct, 2)}%</td>
                <td><Badge tone={p.live ? 'ok' : p.status === 'sandbox' ? 'warn' : 'info'}>{p.live ? 'live' : p.status}</Badge></td>
                <td className="dim" style={{ fontSize: 12.5 }}>{p.instructions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid g3">
        {[
          ['1 · Request', 'Enter the amount and select a payment method. We calculate and display the exact fee and net amount before you confirm.'],
          ['2 · Pay & reference', 'Follow the payment instructions and include the unique reference. You can attach your payment reference or transaction ID as supporting evidence.'],
          ['3 · Independent verification', 'Deposits are credited only after the operator or the payment provider independently confirms settlement. A screenshot alone never credits your account.'],
        ].map(([t, b]) => <div key={t} className="card"><h3 style={{ fontSize: 15 }}>{t}</h3><p style={{ fontSize: 13 }}>{b}</p></div>)}
      </div>
      <div className="grid g2 mt-4">
        <div className="card">
          <h3>Withdrawals</h3>
          <p style={{ fontSize: 13 }}>Withdrawal requests require identity verification and are reviewed by the finance team. Funds are reserved from available balance while pending, showed as a pending withdrawal, and paid out only through approved channels after approval. Limits and verification requirements are configured by the operator.</p>
        </div>
        <div className="card">
          <h3>Sandbox status</h3>
          <Notice kind="warn">Payments currently run in sandbox mode: no real funds are collected, credited or paid out. The operator must configure approved payment providers (and their API credentials) before live deposits or withdrawals can be enabled.</Notice>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ account types ------------------------------ */
export function AccountTypes() {
  const { data, loading, error } = usePublicInfo();
  if (loading) return <div className="wrap-x section"><Spinner /></div>;
  if (error) return <div className="wrap-x section"><Notice kind="bad">{error.message}</Notice></div>;
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Account types</div>
        <h2>Choose the account that matches your experience</h2>
        <p>Eligibility thresholds and features are configured by the operator. Real-money account types are shown for information only while real-money services are disabled.</p>
      </div>
      <div className="grid g3">
        {(data.accountTypes || []).map((t) => {
          const features = (() => { try { return JSON.parse(t.features_json || '[]'); } catch (_) { return []; } })();
          return (
            <div key={t.code} className={`card ${t.code === 'standard' ? 'accent' : ''}`}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{t.name}</h3>
                <Badge tone={t.code === 'demo' ? 'info' : 'warn'}>{t.code === 'demo' ? 'active' : 'real money'}</Badge>
              </div>
              <p style={{ fontSize: 12.5, marginTop: 8 }}>{t.description}</p>
              <dl className="kv" style={{ gridTemplateColumns: '1fr auto' }}>
                <dt>Minimum deposit</dt><dd className="mono">${fmtNum(t.min_deposit, 0)}</dd>
                <dt>Max leverage</dt><dd className="mono">{t.max_leverage}:1</dd>
                <dt>Commission</dt><dd className="mono">{fmtNum(t.commission_pct, 3)}%</dd>
                <dt>Spread markup</dt><dd className="mono">{fmtNum(t.spread_markup_pct, 3)}%</dd>
              </dl>
              <ul className="muted" style={{ paddingLeft: 18, fontSize: 12.5, marginTop: 8 }}>
                {features.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          );
        })}
      </div>
      <Notice kind="warn" style={{ marginTop: 16 }}>
        Account benefits describe platform features only. They are not a promise of profit. Trading involves substantial risk of loss.
      </Notice>
    </div>
  );
}

/* ----------------------------------- faq ----------------------------------- */
const FAQS = [
  ['Is TRADE RAKA licensed to offer real-money trading?', 'Not yet. TRADE RAKA has not obtained broker licensing in any jurisdiction. Real-money trading, real-money deposits/withdrawals and binary options remain disabled until the operator holds the required licences, execution agreements with a licensed provider and approved payment agreements.'],
  ['Can I trade right now?', 'Yes — your demo account is funded with virtual money and gives you full access to the terminal, market data and order engine. Demo results have no monetary value and cannot be withdrawn.'],
  ['Are prices real-time?', 'Each quote shows its data source and a label: live, delayed or reference/simulated. The platform never pretends delayed data is real-time.'],
  ['What is the difference between demo and real money?', 'Demo uses virtual funds only and is completely separate from real wallets. Real-money wallet functions are isolated in their own ledger accounts and are blocked while real trading is disabled.'],
  ['How do deposits get credited?', 'You create a deposit request, pay using the approved method and include the reference. Credit happens only after independent verification by the operator or the payment provider — never from a screenshot alone.'],
  ['What fees do you charge?', 'Deposit, withdrawal, trading and currency conversion fees are listed on the Fees page, calculated before you confirm any transaction, itemised on receipts and recorded in your fee history.'],
  ['Why is my withdrawal pending?', 'Withdrawals are reviewed by the finance team. Your funds are reserved as pending while under review. You must have an approved identity verification before payouts are released.'],
  ['How do you protect my account?', 'Passwords are hashed with bcrypt, sessions are short-lived and device-tracked, sensitive data is encrypted, rate limiting and lockout protection are enabled, and optional two-factor authentication is available.'],
  ['What documents do I need for KYC?', 'Legal full name, date of birth, country, residential address, an identity document (passport, national ID or driving licence) with expiry date and last 4 characters of the document number, and a selfie for identity matching.'],
  ['Which countries are restricted?', 'Eligibility depends on the operator\'s licensing and applicable law. Real-money products are never activated in jurisdictions where they are prohibited. Restricted jurisdictions are configured in the admin panel.'],
];

export function Faq() {
  const [open, setOpen] = useState(-1);
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Frequently asked questions</div>
        <h2>Answers, without fine print</h2>
      </div>
      <div className="col">
        {FAQS.map(([q, a], i) => (
          <div key={q} className="card" style={{ cursor: 'pointer' }} onClick={() => setOpen(open === i ? -1 : i)}>
            <div className="row between">
              <strong style={{ fontSize: 14.5 }}>{q}</strong>
              <span className="muted">{open === i ? '−' : '+'}</span>
            </div>
            {open === i ? <p className="mt-2" style={{ fontSize: 13.5, marginBottom: 0 }}>{a}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------- contact ---------------------------------- */
export function Contact() {
  const { data } = usePublicInfo();
  const email = data && data.settings && data.settings.supportEmail ? data.settings.supportEmail : 'support@traderaka.example';
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Contact us</div>
        <h2>We are here to help</h2>
      </div>
      <div className="grid g3">
        <div className="card">
          <h3>Support center</h3>
          <p style={{ fontSize: 13 }}>Registered users can open support tickets, attach and track conversations from the dashboard.</p>
          <Link className="btn sm" to="/support">Go to support</Link>
        </div>
        <div className="card">
          <h3>Email</h3>
          <p style={{ fontSize: 13 }}>For general enquiries, compliance questions or complaints write to:</p>
          <div className="mono" style={{ color: 'var(--em)' }}>{email}</div>
        </div>
        <div className="card">
          <h3>Registered office</h3>
          <p style={{ fontSize: 13 }}>Operator details and registered address will be published here once licensing and company incorporation are complete. We do not display fake addresses or fictitious licences.</p>
        </div>
      </div>
      <Notice kind="warn">
        Never share your password, one-time codes or payment credentials with anyone claiming to be from TRADE RAKA. Our staff will never ask for them.
      </Notice>
    </div>
  );
}

export function SupportPublic() {
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">Support</div>
        <h2>Customer support center</h2>
        <p>Open a ticket from your dashboard once signed in. Ticket statuses, conversation history and admin replies are visible in your support centre.</p>
      </div>
      <div className="grid g2">
        <div className="card"><h3>Ticketing</h3><p style={{ fontSize: 13 }}>Create tickets by category (account, deposit, withdrawal, KYC, technical, complaint). Every ticket has a status and full message history.</p></div>
        <div className="card"><h3>Response times</h3><p style={{ fontSize: 13 }}>Deposit and withdrawal reviews are processed by the finance team during business hours. Complaints are handled through a documented procedure and recorded for audit.</p></div>
      </div>
      <div className="mt-4"><Link className="btn" to="/app/support">Open support centre</Link></div>
    </div>
  );
}

/* ----------------------------------- legal ----------------------------------- */
function LegalShell({ title, kicker, children }) {
  return (
    <div className="wrap-x section">
      <div className="section-head">
        <div className="eyebrow">{kicker}</div>
        <h2>{title}</h2>
        <div className="sec-note">Last updated: {new Date().toISOString().slice(0, 10)}</div>
      </div>
      <div className="card pad-lg legal">{children}</div>
    </div>
  );
}

export function Privacy() {
  return (
    <LegalShell kicker="Privacy policy" title="How we collect and protect your information">
      <p>TRADE RAKA respects your privacy. This policy explains what data we collect, why, how we store it and the rights you have.</p>
      <h3>Information we collect</h3>
      <ul>
        <li>Account data: name, username, email, phone, country, account preferences and account type.</li>
        <li>Verification data: legal name, date of birth, address and identity document data submitted for KYC.</li>
        <li>Financial records: ledger entries, deposits, withdrawals, fees, trades and positions.</li>
        <li>Technical data: IP address, device and browser information, login history and session records.</li>
      </ul>
      <h3>How we use it</h3>
      <ul>
        <li>To operate your account, execute your instructions and maintain accurate financial records.</li>
        <li>To perform identity verification, AML and sanctions screening and prevent fraud.</li>
        <li>To meet legal, regulatory, tax and audit obligations.</li>
        <li>To send security alerts and service notifications.</li>
      </ul>
      <h3>Storage and security</h3>
      <p>Passwords are hashed, sensitive fields are encrypted at rest, access is role-based and restricted to authorised staff, and all administrative activity is audited. Identity documents are accessible only to authorised administrators.</p>
      <h3>Retention and sharing</h3>
      <p>Financial and verification records are kept as long as required by applicable law. We do not sell your personal data. Information is disclosed only to regulators, law enforcement, auditors or licensed providers where required or where you have consented.</p>
      <h3>Your rights</h3>
      <p>Subject to applicable law, you may request access, rectification, erasure, restriction or portability of your personal data, and you may lodge a complaint with your local data protection authority. Contact us through the support centre or the email on the Contact page.</p>
    </LegalShell>
  );
}

export function Terms() {
  return (
    <LegalShell kicker="Terms & conditions" title="Terms governing your use of TRADE RAKA">
      <p>By registering an account you agree to these Terms, the Risk Disclosure and the Privacy Policy.</p>
      <h3>Eligibility</h3>
      <p>You must be at least 18 years old (or the age of majority in your jurisdiction), legally competent and not resident in a restricted jurisdiction. You may maintain one account only.</p>
      <h3>Demo accounts</h3>
      <p>Demo accounts use virtual money provided for practice. Virtual balances have no monetary value, are not refundable and are not transferable. Simulated results do not guarantee or predict real trading results.</p>
      <h3>Real-money services</h3>
      <p>Real-money trading, deposits and withdrawals are currently disabled. They may be enabled only after the operator obtains all required licences, enters execution and payment agreements and makes jurisdiction-specific disclosures. No provision of these Terms obliges the operator to activate real-money services.</p>
      <h3>Your obligations</h3>
      <ul>
        <li>Provide accurate registration and KYC information and keep it up to date.</li>
        <li>Keep your credentials, one-time codes and devices secure; notify us immediately of unauthorised access.</li>
        <li>Do not use the platform for fraud, market manipulation, money laundering, prohibited trading strategies or unlawful transactions.</li>
      </ul>
      <h3>Fees and payments</h3>
      <p>Fees are disclosed on the Fees page and before every transaction. Deposits are credited only after independent verification and withdrawals are paid only after review and approval. Withdrawals require approved identity verification.</p>
      <h3>Account restrictions</h3>
      <p>We may suspend or restrict an account where required by law, for security reasons, suspected fraud or breach of these Terms. Suspension decisions are recorded and auditable.</p>
      <h3>Limitation of liability</h3>
      <p>To the maximum extent permitted by law, the platform is provided "as is" and the operator is not liable for indirect or consequential loss. Nothing in these Terms excludes liability that cannot be excluded by law.</p>
      <h3>Changes and termination</h3>
      <p>We may amend these Terms with notice posted on the website. You may close your account at any time once all obligations are settled.</p>
    </LegalShell>
  );
}

export function RiskDisclosure() {
  return (
    <LegalShell kicker="Risk disclosure" title="You must understand these risks before trading">
      <p>Trading leveraged financial instruments carries a high level of risk and is not suitable for every investor. You may lose more than your initial deposit where losses exceed available margin.</p>
      <h3>Leverage</h3>
      <p>Leverage magnifies both profits and losses. A small market movement can trigger margin calls and automatic closure of your positions.</p>
      <h3>Market risk</h3>
      <p>Prices of currencies, crypto assets, commodities, shares and indices fluctuate rapidly and may be affected by news, economic data, geopolitics and liquidity. Slippage may occur in fast markets.</p>
      <h3>Execution and technology risk</h3>
      <p>Orders may be delayed or rejected due to network latency, outages or market conditions. Stop orders are not guaranteed to execute at the requested price.</p>
      <h3>Demo performance</h3>
      <p>Demo trading is simulated using virtual funds. Simulated results are hypothetical and materially differ from actual results because real trading involves margin, liquidity and behavioural factors.</p>
      <h3>Binary options</h3>
      <p>Binary options carry the risk of losing the entire invested amount on a single event. They are prohibited in many jurisdictions and are disabled on this platform until a licensed provider is engaged.</p>
      <h3>No advice</h3>
      <p>Nothing on TRADE RAKA constitutes investment advice. Seek independent advice if required.</p>
    </LegalShell>
  );
}

export function Regulatory() {
  const { data } = usePublicInfo();
  const reg = data && data.settings ? data.settings : {};
  return (
    <LegalShell kicker="Regulatory information" title="Licensing, jurisdiction and client protection">
      <Notice kind="warn">
        {reg.regulatoryNotice || 'TRADE RAKA is not yet licensed in any jurisdiction to operate a real-money brokerage. Real-money trading, real-money deposits/withdrawals and binary options remain disabled.'}
      </Notice>
      <h3>Licensing status</h3>
      <p>TRADE RAKA does not currently hold a broker licence, payment licence or binary-options licence in any jurisdiction. We do not display any unreal or fabricated licence numbers or regulator names. Once a licence is granted, its regulator, number and jurisdiction will be published on this page.</p>
      <h3>What this means in the meantime</h3>
      <ul>
        <li>Only demo trading with virtual funds is available to end users.</li>
        <li>Real-money wallet credits, withdrawals and payouts are disabled in sandbox payment mode.</li>
        <li>Binary options are disabled and blocked server-side for all accounts.</li>
      </ul>
      <h3>Client fund protection</h3>
      <p>Financial records are maintained in a double-entry, append-only ledger that separates customer funds from company revenue and fees. Before real money can be enabled, the operator must establish segregated client-money accounts at regulated financial institutions with regular reconciliation — the platform is designed to support that process and records every balance movement immutably.</p>
      <h3>AML / CTF and sanctions</h3>
      <p>Identity verification, fraud and sanctions checks, transaction monitoring and suspicious activity processes are built into the platform. Restricted jurisdictions and prohibited products cannot be activated by any user.</p>
      <h3>Complaints</h3>
      <p>Complaints may be submitted via the support centre and are recorded for audit and regulatory review.</p>
    </LegalShell>
  );
}

/* ------------------------------ leaderboard ------------------------------ */
export function LeaderboardPublic({ inApp }) {
  const [period, setPeriod] = useState('weekly');
  const [kind, setKind] = useState('demo');
  const { data, loading } = useLoad(() => api(`/leaderboard?period=${period}&kind=${kind}`), [period, kind]);
  const body = (
    <>
      <div className={`page-head ${inApp ? '' : 'section'}`}>
        <div>
          {!inApp && <div className="eyebrow">Leaderboard</div>}
          {inApp ? <h2>Leaderboard</h2> : <h2>Top traders</h2>}
          <div className="sub">Demo and real-money rankings are always separate. Only verified performance is shown.</div>
        </div>
        <Tabs tabs={[{ value: 'demo', label: 'Demo' }, { value: 'real', label: 'Real-money' }]} value={kind} onChange={setKind} />
      </div>
      <div className={inApp ? '' : 'wrap-x'}>
        <div className="row between mb-4 wrap">
          <Tabs tabs={['daily', 'weekly', 'monthly', 'yearly', 'all'].map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))} value={period} onChange={setPeriod} />
        </div>
        {loading ? <Spinner /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>Trader</th><th>Country</th><th className="num">Trades</th><th className="num">Volume</th><th className="num">Win rate</th><th className="num">Profit / loss</th></tr></thead>
                <tbody>
                  {(data ? data.rows : []).map((r) => (
                    <tr key={r.rank}>
                      <td className="mono">{r.rank}</td>
                      <td><div className="row"><div className="avatar" style={{ width: 28, height: 28, fontSize: 12 }}>{String(r.username).slice(0, 1).toUpperCase()}</div><strong>{r.username}</strong></div></td>
                      <td className="dim">{r.country || '—'}</td>
                      <td className="num">{r.trades}</td>
                      <td className="num">${fmtNum(r.volume, 0)}</td>
                      <td className="num">{r.winRate === null || r.winRate === undefined ? '—' : `${fmtNum(r.winRate, 1)}%`}</td>
                      <td className={`num ${Number(r.pnl) >= 0 ? 'ok' : 'bad'}`}>${fmtNum(r.pnl, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data && (!data.rows || !data.rows.length) ? <div className="dim center" style={{ padding: 20 }}>{data.note || 'No ranked trading activity for this period yet.'}</div> : null}
            </div>
            {data && data.note ? <Notice style={{ marginTop: 12 }}>{data.note}</Notice> : null}
          </>
        )}
      </div>
    </>
  );
  return inApp ? body : <div>{body}</div>;
}
