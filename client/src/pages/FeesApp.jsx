import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMoney, fmtNum, fmtDate } from '../api';
import { PageHead, Stat, Notice, Badge, Spinner, Empty } from '../components';
import { FeesPublic } from './Public';

export default function FeesApp() {
  const [d, setD] = useState(null);
  const [fin, setFin] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    Promise.all([api('/account/dashboard'), api('/finance/history')])
      .then(([dash, h]) => { setD(dash); setFin(h); })
      .catch((e) => setErr(e.message));
  }, []);

  if (!d && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <Notice kind="bad">{err}</Notice>;

  const stats = d.stats || {};
  const fees = (fin && fin.fees ? fin.fees : []).slice().reverse();
  const byCode = {};
  for (const f of fees) {
    const k = f.fee_code || 'other';
    byCode[k] = (byCode[k] || 0) + Number(f.fee_amount || 0);
  }

  return (
    <div>
      <PageHead title="Fees & commissions" sub="Every fee charged to your account is disclosed before the transaction and recorded separately." />

      <div className="grid g4" style={{ marginTop: 16 }}>
        <Stat label="Total fees & commissions paid" value={fmtMoney(stats.totalFeesPaid)} sub="All time" />
        <Stat label="Trading commission" value={fmtMoney(stats.totalCommission)} sub="Charged per closed trade" />
        <Stat label="Deposit & withdrawal fees" value={fmtMoney((byCode.deposit_fee || 0) + (byCode.withdrawal_fee || 0))} sub="From payment channels" />
        <Stat label="Other service fees" value={fmtMoney(fees.reduce((s, f) => s + Number(f.fee_amount || 0), 0) - Number(stats.totalCommission || 0) - (byCode.deposit_fee || 0) - (byCode.withdrawal_fee || 0))} sub="Conversions, services" />
      </div>

      <Notice kind="info" style={{ marginTop: 16 }}>
        You are charged only the fees listed in the public fee schedule and shown in the quote before each transaction. No hidden fees are applied. Fee configuration is managed by the platform operator; <Link to="/fees">view the public fee schedule</Link>.
      </Notice>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title">Your fee ledger</div>
        {fees.length === 0 ? <Empty>No fees have been charged to your account yet.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Fee type</th><th>Method / instrument</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Fee charged</th><th>Reference</th></tr></thead>
              <tbody>
                {fees.map((f) => (
                  <tr key={f.id}>
                    <td className="dim">{fmtDate(f.created_at)}</td>
                    <td><Badge tone="info">{String(f.fee_code || '').replace(/_/g, ' ')}</Badge></td>
                    <td>{f.method || f.instrument || '—'}</td>
                    <td className="num">{fmtMoney(f.base_amount)}</td>
                    <td className="num">{fmtNum(f.fee_pct, 2)}%</td>
                    <td className="num">{fmtMoney(f.fee_amount)}</td>
                    <td className="mono dim">{f.ref_type ? `${f.ref_type} #${f.ref_id}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div style={{ marginTop: 26 }}>
        <FeesPublic />
      </div>
    </div>
  );
}
