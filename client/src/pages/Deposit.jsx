import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtMoney, fmtDate, fmtNum } from '../api';
import { PageHead, Notice, Badge, Spinner, Empty, Field, useToast } from '../components';

const providersOf = (m) => (m && (m.providers || m.methods)) || [];

export default function Deposit() {
  const [m, setM] = useState(null);
  const [mErr, setMErr] = useState('');
  const [hist, setHist] = useState({ deposits: [] });
  const [method, setMethod] = useState('');
  const [amount, setAmount] = useState('100');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState(null);
  const [qErr, setQErr] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [proofFor, setProofFor] = useState(null);
  const [proofNote, setProofNote] = useState('');
  const toast = useToast();
  const quoteSeq = useRef(0);

  const loadHistory = useCallback(async () => {
    try { setHist(await api('/finance/history')); } catch (_) { /* keep */ }
  }, []);

  useEffect(() => {
    api('/finance/methods')
      .then((d) => {
        setM(d);
        const list = providersOf(d);
        if (list[0]) setMethod(list[0].code);
      })
      .catch((e) => setMErr(e.message));
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!method || !(Number(amount) > 0)) { setQuote(null); setQErr(''); return undefined; }
    const seq = ++quoteSeq.current;
    const t = setTimeout(async () => {
      try {
        const q = await api('/finance/deposit/quote', { method: 'POST', body: { method, amount: Number(amount) } });
        if (seq === quoteSeq.current) { setQuote(q); setQErr(''); }
      } catch (e) {
        if (seq === quoteSeq.current) { setQuote(null); setQErr(e.message); }
      }
    }, 300);
    return () => clearTimeout(t);
  }, [method, amount]);

  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await api('/finance/deposits', { method: 'POST', body: { method, amount: Number(amount), userNote: note } });
      setResult(r);
      toast.ok(`Deposit ${r.deposit.ref} created. Follow the payment instructions below.`);
      setNote('');
      await loadHistory();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  const sendProof = async (id) => {
    try {
      await api(`/finance/deposits/${id}/proof`, { method: 'POST', body: { note: proofNote } });
      toast.ok('Payment reference saved. Your deposit stays pending until it is independently verified.');
      setProofFor(null); setProofNote('');
      await loadHistory();
    } catch (e) { toast.err(e.message); }
  };

  if (!m && !mErr) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (mErr) return <Notice kind="bad">{mErr}</Notice>;

  const providers = providersOf(m);
  const mode = m.mode || 'sandbox';
  const deposits = hist.deposits || [];

  return (
    <div>
      <PageHead title="Deposit funds" sub="Add real funds to your account. Deposits are credited only after independent verification of the payment." />

      {mode !== 'live' ? (
        <Notice kind="warn"><b>Sandbox payment mode.</b> Payment provider live settlement is not active. Requests are recorded and reviewed manually by an operator; nothing is credited automatically. Submitted references are supporting evidence only and never credit an account on their own.</Notice>
      ) : (
        <Notice kind="info">Card payments are processed by the integrated payment provider (Stripe Checkout). Your balance is credited after the provider confirms settlement.</Notice>
      )}

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <form className="card" onSubmit={submit}>
          <div className="card-title">New deposit</div>
          <Field label="Payment method">
            <select value={method} onChange={(e) => setMethod(e.target.value)} required>
              {providers.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Amount (USD)" hint="The amount you send. Any deposit fee is deducted from this amount before crediting.">
            <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </Field>
          <Field label="Note / transaction reference (optional)" hint="You can add or update the transfer reference later from your deposit history.">
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. bank transfer ref 8451…" />
          </Field>

          {qErr ? <Notice kind="bad">{qErr}</Notice> : null}
          {quote ? (
            <div style={{ marginTop: 12 }}>
              <div className="kv"><span>Deposit amount</span><b>{fmtMoney(quote.amount)}</b></div>
              <div className="kv"><span>Deposit fee ({fmtNum(quote.feePct, 2)}%)</span><b>{fmtMoney(quote.feeAmount)}</b></div>
              <div className="kv"><span>Net amount credited</span><b className="ok">{fmtMoney(quote.netAmount)}</b></div>
            </div>
          ) : null}

          <button className="btn" style={{ marginTop: 14 }} disabled={busy || !method || !quote}>{busy ? 'Creating deposit…' : 'Create deposit request'}</button>
          <p className="sec-note">The fee is shown before you confirm. Fees collected are recorded separately in the fee ledger and shown on your receipt.</p>
        </form>

        <div className="card">
          <div className="card-title">Payment instructions</div>
          {result ? (
            <div>
              <Notice kind="ok">Deposit <b className="mono">{result.deposit.ref}</b> created — status <Badge tone="warn">pending</Badge></Notice>
              <div className="kv"><span>Amount</span><b>{fmtMoney(result.deposit.amount)}</b></div>
              <div className="kv"><span>Fee</span><b>{fmtMoney(result.deposit.fee_amount)}</b></div>
              <div className="kv"><span>Net credit after verification</span><b>{fmtMoney(result.deposit.net_amount)}</b></div>
              <div style={{ marginTop: 12 }}>
                <div className="card-title" style={{ fontSize: 14 }}>Send payment to</div>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{result.instructions || 'Instructions are provided by the operator for this method.'}</pre>
              </div>
              {result.stripeCheckoutUrl ? (
                <a className="btn" href={result.stripeCheckoutUrl} target="_blank" rel="noreferrer" style={{ marginTop: 10 }}>Continue to secure card checkout</a>
              ) : null}
              {result.userNote ? <p className="sec-note">{result.userNote}</p> : null}
            </div>
          ) : (
            <Empty>Select a method and amount, then create a deposit request to see payment instructions. Instructions are shown per request and come from the platform operator configuration{providers[0] && providers[0].instructions ? '' : ' once configured by an administrator'}.</Empty>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-title">Deposit history</div>
        {deposits.length === 0 ? (
          <Empty>No deposits yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Reference</th><th>Date</th><th>Method</th><th className="num">Amount</th><th className="num">Fee</th><th className="num">Net</th><th>Status</th><th>Note</th><th /></tr></thead>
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
                    <td className="dim" style={{ maxWidth: 220 }}>{d.user_note || '—'}{d.review_note ? <div className="dim">Admin: {d.review_note}</div> : null}</td>
                    <td>
                      {d.status === 'pending' ? (
                        <button className="btn ghost sm" onClick={() => { setProofFor(d.id); setProofNote(d.user_note || ''); }}>Add reference</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {proofFor ? (
          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-title" style={{ fontSize: 14 }}>Update payment reference for deposit #{proofFor}</div>
            <Field label="Transfer reference / details" hint="Stored as supporting evidence for the operator's independent verification. It does not credit your balance automatically.">
              <input value={proofNote} onChange={(e) => setProofNote(e.target.value)} maxLength={500} />
            </Field>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn sm" onClick={() => sendProof(proofFor)}>Save reference</button>
              <button className="btn ghost sm" onClick={() => setProofFor(null)}>Cancel</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
