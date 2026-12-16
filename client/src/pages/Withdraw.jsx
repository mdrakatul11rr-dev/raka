import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMoney, fmtDate, fmtNum } from '../api';
import { PageHead, Notice, Badge, Spinner, Empty, Field, useToast } from '../components';

const providersOf = (m) => (m && (m.providers || m.methods)) || [];
const emptyDest = () => ({ accountName: '', bankName: '', accountNumber: '', iban: '', swift: '', mobileNumber: '', walletAddress: '', network: 'TRC20', holder: '', details: '' });

export default function Withdraw() {
  const [m, setM] = useState(null);
  const [mErr, setMErr] = useState('');
  const [hist, setHist] = useState({ withdrawals: [] });
  const [avail, setAvail] = useState(null);
  const [kycStatus, setKycStatus] = useState(null);
  const [method, setMethod] = useState('');
  const [amount, setAmount] = useState('100');
  const [dest, setDest] = useState(emptyDest());
  const [quote, setQuote] = useState(null);
  const [qErr, setQErr] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const quoteSeq = useRef(0);

  const loadAll = useCallback(async () => {
    try {
      const [h, d] = await Promise.all([api('/finance/history'), api('/account/dashboard')]);
      setHist(h);
      setAvail(d.real ? d.real.available : 0);
      setKycStatus(d.kycStatus);
    } catch (_) { /* keep */ }
  }, []);

  useEffect(() => {
    api('/finance/methods')
      .then((d) => {
        setM(d);
        const list = providersOf(d);
        if (list[0]) setMethod(list[0].code);
      })
      .catch((e) => setMErr(e.message));
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!method || !(Number(amount) > 0)) { setQuote(null); setQErr(''); return undefined; }
    const seq = ++quoteSeq.current;
    const t = setTimeout(async () => {
      try {
        const q = await api('/finance/withdrawal/quote', { method: 'POST', body: { method, amount: Number(amount) } });
        if (seq === quoteSeq.current) { setQuote(q); setQErr(''); }
      } catch (e) {
        if (seq === quoteSeq.current) { setQuote(null); setQErr(e.message); }
      }
    }, 300);
    return () => clearTimeout(t);
  }, [method, amount]);

  const setD = (k) => (e) => setDest({ ...dest, [k]: e.target.value });

  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await api('/finance/withdrawals', { method: 'POST', body: { method, amount: Number(amount), destination: dest } });
      setResult(r.withdrawal);
      toast.ok(`Withdrawal ${r.withdrawal.ref} submitted for review.`);
      setDest(emptyDest());
      await loadAll();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  if (!m && !mErr) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (mErr) return <Notice kind="bad">{mErr}</Notice>;

  const providers = providersOf(m);
  const prov = providers.find((p) => p.code === method) || providers[0] || {};
  const kind = prov.kind || 'other';
  const withdrawals = hist.withdrawals || [];
  const kycBlocked = kycStatus !== null && kycStatus !== 'approved';

  return (
    <div>
      <PageHead title="Withdraw funds" sub="Request a payout from your real-money balance. Withdrawals are reviewed by compliance and finance before payout." right={
        <div className="row"><Link className="btn soft sm" to="/app/wallet">Wallet</Link></div>
      } />

      {kycBlocked ? (
        <Notice kind="warn"><b>Identity verification is required before withdrawing.</b> Your verification status is <Badge tone={kycStatus === 'pending' ? 'warn' : 'bad'}>{String(kycStatus || 'not submitted').replace(/_/g, ' ')}</Badge>. <Link to="/app/kyc">Complete verification</Link>.</Notice>
      ) : null}

      <div className="grid g4" style={{ marginTop: 18 }}>
        <div className="stat"><div className="label">Available real balance</div><div className="value">{avail == null ? '—' : fmtMoney(avail)}</div><div className="sub">Withdrawable after KYC approval</div></div>
        <div className="stat"><div className="label">Pending withdrawals</div><div className="value">{fmtMoney(withdrawals.filter((w) => ['pending', 'approved'].includes(w.status)).reduce((s, w) => s + Number(w.net_amount || 0), 0))}</div><div className="sub">Reserved until settled or rejected</div></div>
        <div className="stat"><div className="label">Total paid out</div><div className="value">{fmtMoney(withdrawals.filter((w) => w.status === 'paid').reduce((s, w) => s + Number(w.net_amount || 0), 0))}</div><div className="sub">Net amounts settled</div></div>
      </div>

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <form className="card" onSubmit={submit}>
          <div className="card-title">New withdrawal request</div>
          <Field label="Payout method">
            <select value={method} onChange={(e) => setMethod(e.target.value)} required>
              {providers.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Amount (USD)" hint="The gross amount debited from your available balance. The fee is deducted from it.">
            <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </Field>

          {kind === 'bank' ? (
            <>
              <Field label="Account holder name"><input value={dest.accountName} onChange={setD('accountName')} required maxLength={120} /></Field>
              <Field label="Bank name"><input value={dest.bankName} onChange={setD('bankName')} required maxLength={120} /></Field>
              <div className="grid g2">
                <Field label="Account number"><input value={dest.accountNumber} onChange={setD('accountNumber')} maxLength={40} /></Field>
                <Field label="IBAN (if applicable)"><input value={dest.iban} onChange={setD('iban')} maxLength={40} /></Field>
              </div>
              <Field label="SWIFT / BIC (if applicable)"><input value={dest.swift} onChange={setD('swift')} maxLength={20} /></Field>
            </>
          ) : null}
          {kind === 'mobile_wallet' || kind === 'mobile' ? (
            <>
              <Field label="Account holder name"><input value={dest.accountName} onChange={setD('accountName')} required maxLength={120} /></Field>
              <Field label="Mobile wallet number"><input value={dest.mobileNumber} onChange={setD('mobileNumber')} required placeholder="+8801…" maxLength={24} /></Field>
            </>
          ) : null}
          {kind === 'crypto' ? (
            <>
              <Field label="USDT wallet address"><input value={dest.walletAddress} onChange={setD('walletAddress')} required minLength={20} maxLength={120} className="mono" /></Field>
              <Field label="Network">
                <select value={dest.network} onChange={setD('network')} required>
                  <option value="TRC20">TRON (TRC20)</option>
                  <option value="ERC20">Ethereum (ERC20)</option>
                  <option value="BEP20">BNB Smart Chain (BEP20)</option>
                  <option value="SOL">Solana</option>
                </select>
              </Field>
            </>
          ) : null}
          {kind !== 'bank' && kind !== 'mobile_wallet' && kind !== 'mobile' && kind !== 'crypto' ? (
            <>
              <Field label="Account holder"><input value={dest.holder} onChange={setD('holder')} maxLength={120} /></Field>
              <Field label="Payout destination details"><input value={dest.details} onChange={setD('details')} required maxLength={300} /></Field>
            </>
          ) : null}

          {qErr ? <Notice kind="bad">{qErr}</Notice> : null}
          {quote ? (
            <div style={{ marginTop: 12 }}>
              <div className="kv"><span>Withdrawal amount</span><b>{fmtMoney(quote.amount)}</b></div>
              <div className="kv"><span>Withdrawal fee ({fmtNum(quote.feePct, 2)}%)</span><b>{fmtMoney(quote.feeAmount)}</b></div>
              <div className="kv"><span>Net amount you receive</span><b className="ok">{fmtMoney(quote.netAmount)}</b></div>
              {avail != null && Number(quote.amount) > Number(avail) ? <Notice kind="bad">Amount exceeds your available real balance ({fmtMoney(avail)}).</Notice> : null}
            </div>
          ) : null}

          <button className="btn" style={{ marginTop: 14 }} disabled={busy || !quote || kycBlocked}>{busy ? 'Submitting…' : 'Submit withdrawal request'}</button>
          <p className="sec-note">All fees are disclosed above before submission. Payouts are sent only through approved channels after compliance review. Processing time depends on the selected channel.</p>
        </form>

        <div>
          {result ? (
            <div className="card" style={{ marginBottom: 18 }}>
              <div className="card-title">Withdrawal submitted</div>
              <Notice kind="ok">Reference <b className="mono">{result.ref}</b> — status <Badge tone="warn">pending</Badge></Notice>
              <div className="kv"><span>Gross amount</span><b>{fmtMoney(result.amount)}</b></div>
              <div className="kv"><span>Fee ({fmtNum(result.fee_pct, 2)}%)</span><b>{fmtMoney(result.fee_amount)}</b></div>
              <div className="kv"><span>Net payout</span><b>{fmtMoney(result.net_amount)}</b></div>
              <p className="sec-note">The gross amount has been moved from available balance to pending-withdrawal reserve. If the request is rejected, the net amount is returned to your available balance.</p>
            </div>
          ) : null}

          <div className="card">
            <div className="card-title">Withdrawal rules</div>
            <ul className="sec-note" style={{ paddingLeft: 18, margin: 0 }}>
              <li>Identity verification must be <b>approved</b> before a withdrawal can be requested.</li>
              <li>Available balance excludes funds reserved as margin for open positions.</li>
              <li>Withdrawals are reviewed by an administrator; you will be notified of the decision.</li>
              <li>Withdrawal fees are a percentage of the gross amount and are disclosed in the quote above and on your receipt.</li>
              <li>See the public <Link to="/deposit-withdrawal">Deposit &amp; Withdrawal</Link> page for limits and processing times.</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-title">Withdrawal history</div>
        {withdrawals.length === 0 ? (
          <Empty>No withdrawal requests yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Reference</th><th>Date</th><th>Method</th><th className="num">Amount</th><th className="num">Fee</th><th className="num">Net</th><th>Status</th><th>Payout ref</th></tr></thead>
              <tbody>
                {withdrawals.map((w) => (
                  <tr key={w.id}>
                    <td className="mono">{w.ref}</td>
                    <td className="dim">{fmtDate(w.created_at)}</td>
                    <td>{w.method}</td>
                    <td className="num">{fmtMoney(w.amount)}</td>
                    <td className="num">{fmtMoney(w.fee_amount)}</td>
                    <td className="num">{fmtMoney(w.net_amount)}</td>
                    <td><Badge>{w.status}</Badge>{w.review_note ? <div className="dim" style={{ fontSize: 12 }}>{w.review_note}</div> : null}</td>
                    <td className="mono dim">{w.provider_ref || '—'}</td>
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
