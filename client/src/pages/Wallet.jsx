import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtMoney, fmtNum, fmtDate, statusClass } from '../api';
import { PageHead, Stat, Notice, Badge, Spinner, Empty, useToast } from '../components';

export default function Wallet() {
  const [kind, setKind] = useState('demo');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setD(await api(`/account/wallets?kind=${kind}`)); setError(''); } catch (e) { setError(e.message); }
  }, [kind]);
  useEffect(() => { setD(null); load(); }, [load]);

  const resetDemo = async () => {
    setBusy(true);
    try {
      await api('/account/demo/reset', { method: 'POST', body: {} });
      toast.ok('Demo balance reset.');
      await load();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  if (!d && !error) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (error) return <Notice kind="bad">{error}</Notice>;

  const w = d.wallet || {};
  const txs = d.transactions || [];

  return (
    <div>
      <PageHead
        title="Wallet"
        sub="Separate demo and real-money wallets with an immutable double-entry ledger. Every balance change is recorded."
        right={
          <div className="row">
            <button className={`btn sm ${kind === 'demo' ? '' : 'ghost'}`} onClick={() => setKind('demo')}>Demo wallet</button>
            <button className={`btn sm ${kind === 'real' ? '' : 'ghost'}`} onClick={() => setKind('real')}>Real wallet</button>
          </div>
        }
      />

      {kind === 'demo' ? (
        <Notice kind="info">This is a <b>virtual demo wallet</b>. Funds here are not real money and cannot be withdrawn. Demo money is never mixed with real customer funds.</Notice>
      ) : (
        <Notice kind="warn">Real-money wallet holds customer funds that are segregated from company revenue. Withdrawals require approved identity verification and are reviewed by an administrator.</Notice>
      )}

      <div className="grid g4" style={{ marginTop: 18 }}>
        <Stat label="Available balance" value={fmtMoney(w.available)} sub="Free to trade or withdraw (real)" />
        <Stat label="Reserved in trades" value={fmtMoney(w.reserved)} sub="Margin held on open positions" />
        <Stat label="Pending withdrawals" value={fmtMoney(w.pending_withdrawal)} sub="Reserved for withdrawal requests" />
        <Stat label="Wallet total" value={fmtMoney(w.balance)} sub={`Currency ${w.currency || 'USD'}`} />
      </div>

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <div className="card">
          <div className="card-title">Wallet comparison</div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Bucket</th><th className="num">Available</th><th className="num">Reserved</th><th className="num">Pending withdrawal</th></tr></thead>
              <tbody>
                <tr>
                  <td><Badge tone="info">Demo (virtual)</Badge></td>
                  <td className="num">{fmtMoney(d.demo ? d.demo.available : 0)}</td>
                  <td className="num">{fmtMoney(d.demo ? d.demo.reserved : 0)}</td>
                  <td className="num">{fmtMoney(d.demo ? d.demo.pendingWithdrawal : 0)}</td>
                </tr>
                <tr>
                  <td><Badge tone="ok">Real (USD)</Badge></td>
                  <td className="num">{fmtMoney(d.real ? d.real.available : 0)}</td>
                  <td className="num">{fmtMoney(d.real ? d.real.reserved : 0)}</td>
                  <td className="num">{fmtMoney(d.real ? d.real.pendingWithdrawal : 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="sec-note">Reserved funds are margin locked by open positions; pending withdrawals are amounts reserved for withdrawal requests awaiting review or settlement.</p>
        </div>

        <div className="card">
          <div className="card-title">Actions</div>
          <div className="row">
            {kind === 'real' ? <a className="btn sm" href="/app/deposit">Deposit</a> : null}
            {kind === 'real' ? <a className="btn soft sm" href="/app/withdraw">Request withdrawal</a> : null}
            {kind === 'demo' ? <button className="btn soft sm" onClick={resetDemo} disabled={busy}>{busy ? 'Resetting…' : 'Reset demo balance'}</button> : null}
            <a className="btn ghost sm" href={`/api/account/statements?kind=${kind}`} download>Download statement (CSV)</a>
          </div>
          <p className="sec-note">The statement exports your ledger entries for the selected wallet. Ledger records are immutable — corrections are posted as new compensating entries by an administrator.</p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-title">Ledger transactions ({kind === 'real' ? 'real' : 'demo'})</div>
        {txs.length === 0 ? (
          <Empty>No transactions yet in this wallet.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Entries (double-entry)</th></tr></thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={t.id}>
                    <td className="dim">{fmtDate(t.created_at)}</td>
                    <td><Badge tone="info">{t.type}</Badge></td>
                    <td>{t.description}</td>
                    <td>
                      <div className="col" style={{ gap: 4 }}>
                        {(t.entries || []).map((e) => (
                          <span key={e.id} className="mono" style={{ fontSize: 12 }}>
                            {e.account_code} · {e.direction} · {fmtNum(e.amount, 2)}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
