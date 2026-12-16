import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMoney, fmtDate } from '../api';
import { PageHead, Notice, Badge, Spinner, Empty, useToast } from '../components';

export default function Vip() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmPlan, setConfirmPlan] = useState(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setD(await api('/account/vip')); setErr(''); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const subscribe = async (plan) => {
    setBusy(plan.tier);
    try {
      await api('/account/vip/subscribe', { method: 'POST', body: { tier: plan.tier } });
      toast.ok(`${plan.name} membership activated for 30 days.`);
      setConfirmPlan(null);
      await load();
    } catch (e) { toast.err(e.message); } finally { setBusy(''); }
  };

  if (!d && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <Notice kind="bad">{err}</Notice>;

  const plans = d.plans || [];
  const history = d.history || [];
  const current = d.current;

  return (
    <div>
      <PageHead title="VIP membership" sub="Membership tiers with optional add-on benefits. Membership is a service subscription and does not guarantee trading profits." />

      <div className="grid g4" style={{ marginTop: 16 }}>
        <div className="stat"><div className="label">Current tier</div><div className="value">{d.tier || 'free'}</div><div className="sub">{current ? `Active until ${fmtDate(current.expires_at)}` : 'No paid membership'}</div></div>
        <div className="stat"><div className="label">Active membership</div><div className="value">{current ? current.tier : '—'}</div><div className="sub">{current ? `Started ${fmtDate(current.started_at)}` : 'Free tier'}</div></div>
      </div>

      <Notice kind="info" style={{ marginTop: 16 }}>Paid memberships are purchased from your <b>real account balance</b> and last 30 days. Purchases are recorded in your ledger and are not refunded automatically. No membership tier guarantees returns or performance.</Notice>

      <div className="grid g3" style={{ marginTop: 16 }}>
        {plans.map((p) => {
          const active = current && current.tier === p.tier;
          return (
            <div key={p.tier} className="card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div className="card-title" style={{ margin: 0 }}>{p.name}</div>
                {active ? <Badge tone="ok">active</Badge> : null}
              </div>
              <div style={{ fontSize: 26, fontWeight: 800, margin: '10px 0' }}>
                {Number(p.price_monthly) > 0 ? fmtMoney(p.price_monthly) : 'Free'}
                {Number(p.price_monthly) > 0 ? <span className="dim" style={{ fontSize: 13, fontWeight: 500 }}> / month</span> : null}
              </div>
              {p.description ? <p className="muted" style={{ fontSize: 13 }}>{p.description}</p> : null}
              <ul className="sec-note" style={{ paddingLeft: 18, margin: '8px 0 14px' }}>
                {(Array.isArray(p.benefits) ? p.benefits : []).map((b, i) => <li key={i}>{typeof b === 'string' ? b : JSON.stringify(b)}</li>)}
              </ul>
              {Number(p.price_monthly) > 0 ? (
                active ? <Badge tone="ok">Active</Badge> : <button className="btn sm" onClick={() => setConfirmPlan(p)} disabled={!!busy}>{busy === p.tier ? 'Activating…' : `Subscribe for ${fmtMoney(p.price_monthly)}`}</button>
              ) : (
                <Badge tone="info">Included for all users</Badge>
              )}
            </div>
          );
        })}
        {plans.length === 0 ? <Empty>No membership plans are configured yet.</Empty> : null}
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-title">Membership history</div>
        {history.length === 0 ? <Empty>No membership purchases yet.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Tier</th><th>Status</th><th>Started</th><th>Expires</th><th className="num">Price paid</th></tr></thead>
              <tbody>
                {history.map((m) => (
                  <tr key={m.id}>
                    <td>{m.tier}</td>
                    <td><Badge>{m.status}</Badge></td>
                    <td className="dim">{fmtDate(m.started_at)}</td>
                    <td className="dim">{fmtDate(m.expires_at)}</td>
                    <td className="num">{fmtMoney(m.price_paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="sec-note">Manage your subscription from your real wallet. Need funds first? <Link to="/app/deposit">Make a deposit</Link>.</p>
      </div>

      {confirmPlan ? (
        <div className="card" style={{ marginTop: 18, borderColor: 'var(--em)' }}>
          <div className="card-title">Confirm {confirmPlan.name} subscription</div>
          <p>You will be charged <b>{fmtMoney(confirmPlan.price_monthly)}</b> from your real account available balance for 30 days of {confirmPlan.name}.</p>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn" onClick={() => subscribe(confirmPlan)} disabled={!!busy}>{busy ? 'Processing…' : 'Confirm and activate'}</button>
            <button className="btn ghost" onClick={() => setConfirmPlan(null)} disabled={!!busy}>Cancel</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
