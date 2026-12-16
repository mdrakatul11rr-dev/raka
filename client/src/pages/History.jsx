import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtMoney, fmtNum, fmtDate } from '../api';
import { PageHead, Badge, Spinner, Empty, Notice } from '../components';

const TABS = [
  ['deposits', 'Deposits'],
  ['withdrawals', 'Withdrawals'],
  ['fees', 'Fees & commissions'],
  ['trades', 'Trade history'],
];

export default function History() {
  const [tab, setTab] = useState('deposits');
  const [fin, setFin] = useState(null);
  const [trades, setTrades] = useState(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [f, t] = await Promise.all([api('/finance/history'), api('/trading/trades')]);
      setFin(f); setTrades(t.trades || []); setErr('');
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!fin && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <Notice kind="bad">{err}</Notice>;

  const deposits = fin.deposits || [];
  const withdrawals = fin.withdrawals || [];
  const fees = (fin.fees || []).slice().reverse();
  const rows = trades || [];

  return (
    <div>
      <PageHead title="Transaction history" sub="All deposits, withdrawals, fees and closed trades on your account." right={
        <div className="row">
          <a className="btn ghost sm" href="/api/account/statements?kind=real" download>Real statement CSV</a>
          <a className="btn ghost sm" href="/api/account/statements?kind=demo" download>Demo statement CSV</a>
        </div>
      } />

      <div className="row" style={{ marginTop: 14, gap: 8 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`btn sm ${tab === k ? '' : 'ghost'}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        {tab === 'deposits' ? (
          deposits.length === 0 ? <Empty>No deposits yet.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Reference</th><th>Date</th><th>Method</th><th className="num">Amount</th><th className="num">Fee</th><th className="num">Net</th><th>Status</th><th>Receipt</th></tr></thead>
                <tbody>
                  {deposits.map((d) => (
                    <tr key={d.id}>
                      <td className="mono">{d.ref}</td>
                      <td className="dim">{fmtDate(d.created_at)}</td>
                      <td>{d.method}</td>
                      <td className="num">{fmtMoney(d.amount)}</td>
                      <td className="num">{fmtMoney(d.fee_amount)}</td>
                      <td className="num">{fmtMoney(d.net_amount)}</td>
                      <td><Badge>{d.status}</Badge></td>
                      <td><a className="dim" href={`/api/finance/receipt/deposit/${d.id}`} target="_blank" rel="noreferrer">View</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'withdrawals' ? (
          withdrawals.length === 0 ? <Empty>No withdrawals yet.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Reference</th><th>Date</th><th>Method</th><th className="num">Amount</th><th className="num">Fee</th><th className="num">Net</th><th>Status</th><th>Receipt</th></tr></thead>
                <tbody>
                  {withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td className="mono">{w.ref}</td>
                      <td className="dim">{fmtDate(w.created_at)}</td>
                      <td>{w.method}</td>
                      <td className="num">{fmtMoney(w.amount)}</td>
                      <td className="num">{fmtMoney(w.fee_amount)}</td>
                      <td className="num">{fmtMoney(w.net_amount)}</td>
                      <td><Badge>{w.status}</Badge></td>
                      <td><a className="dim" href={`/api/finance/receipt/withdrawal/${w.id}`} target="_blank" rel="noreferrer">View</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'fees' ? (
          fees.length === 0 ? <Empty>No fees or commissions charged yet.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th>Fee type</th><th>Method / instrument</th><th className="num">Base amount</th><th className="num">Fee %</th><th className="num">Fee amount</th></tr></thead>
                <tbody>
                  {fees.map((f) => (
                    <tr key={f.id}>
                      <td className="dim">{fmtDate(f.created_at)}</td>
                      <td><Badge tone="info">{String(f.fee_code || '').replace(/_/g, ' ')}</Badge></td>
                      <td>{f.method || f.instrument || '—'}</td>
                      <td className="num">{fmtMoney(f.base_amount)}</td>
                      <td className="num">{fmtNum(f.fee_pct, 2)}%</td>
                      <td className="num">{fmtMoney(f.fee_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'trades' ? (
          rows.length === 0 ? <Empty>No closed trades yet.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Closed</th><th>Account</th><th>Symbol</th><th>Side</th><th className="num">Qty</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">P&amp;L</th><th className="num">Commission</th></tr></thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td className="dim">{fmtDate(t.closed_at)}</td>
                      <td><Badge tone={t.account_kind === 'real' ? 'ok' : 'info'}>{t.account_kind}</Badge></td>
                      <td className="mono">{t.symbol}</td>
                      <td>{t.side}</td>
                      <td className="num">{fmtNum(t.qty, 4)}</td>
                      <td className="num">{fmtNum(t.entry_price, 5)}</td>
                      <td className="num">{fmtNum(t.exit_price, 5)}</td>
                      <td className={`num ${Number(t.pnl) >= 0 ? 'ok' : 'bad'}`}>{fmtMoney(t.pnl)}</td>
                      <td className="num">{fmtMoney(t.commission)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
