import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, timeAgo } from '../api';
import { PageHead, Notice, Badge, Spinner, Empty, Field, useToast } from '../components';

const CATEGORIES = ['general', 'account', 'verification', 'deposit', 'withdrawal', 'trading', 'technical', 'complaint'];

export default function Support() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ subject: '', category: 'general', message: '', priority: 'normal' });
  const [openId, setOpenId] = useState(null);
  const [thread, setThread] = useState(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setD(await api('/support/tickets')); setErr(''); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const loadThread = useCallback(async (id) => {
    try { setThread(await api(`/support/tickets/${id}`)); } catch (e) { toast.err(e.message); }
  }, [toast]);

  const open = async (id) => {
    setOpenId(id); setThread(null); setReply('');
    await loadThread(id);
  };

  const create = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    try {
      const r = await api('/support/tickets', { method: 'POST', body: form });
      toast.ok(`Ticket #${r.ticket.id} created. Our team will reply here.`);
      setForm({ subject: '', category: 'general', message: '', priority: 'normal' });
      await load();
      await open(r.ticket.id);
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  const sendReply = async (ev) => {
    ev.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      await api(`/support/tickets/${openId}/messages`, { method: 'POST', body: { body: reply } });
      setReply('');
      await loadThread(openId);
      await load();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  const closeTicket = async () => {
    try {
      await api(`/support/tickets/${openId}/close`, { method: 'POST', body: {} });
      toast.ok('Ticket closed.');
      await loadThread(openId);
      await load();
    } catch (e) { toast.err(e.message); }
  };

  if (!d && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <Notice kind="bad">{err}</Notice>;

  const tickets = d.tickets || [];
  const cats = d.categories || CATEGORIES;
  const active = tickets.find((t) => t.id === openId);

  return (
    <div>
      <PageHead title="Customer support" sub="Open a ticket and track the conversation. Our team replies in this thread and by email." right={
        <div className="row"><a className="btn ghost sm" href="/support">Help center</a></div>
      } />

      <div className="grid g2" style={{ marginTop: 16, alignItems: 'start' }}>
        <form className="card" onSubmit={create}>
          <div className="card-title">New support ticket</div>
          <Field label="Subject"><input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required minLength={4} maxLength={160} placeholder="Short summary of your issue" /></Field>
          <div className="grid g2">
            <Field label="Category">
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {cats.map((c) => <option key={c} value={c}>{String(c).replace(/_/g, ' ')}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                <option value="normal">Normal</option>
                <option value="high">High</option>
              </select>
            </Field>
          </div>
          <Field label="Message" hint="Include transaction references or error messages if relevant. Never send passwords or full card numbers.">
            <textarea rows={5} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required minLength={10} maxLength={4000} />
          </Field>
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Open ticket'}</button>
        </form>

        <div className="card">
          <div className="card-title">Your tickets {tickets.length ? <Badge tone="info">{tickets.length}</Badge> : null}</div>
          {tickets.length === 0 ? <Empty>You have not opened any support tickets yet.</Empty> : (
            <div className="col" style={{ gap: 8 }}>
              {tickets.map((t) => (
                <button key={t.id} className="row" onClick={() => open(t.id)} style={{ justifyContent: 'space-between', textAlign: 'left', background: t.id === openId ? 'rgba(16,214,138,.08)' : 'transparent', border: '1px solid var(--line)', borderRadius: 10, padding: 10, cursor: 'pointer', color: 'inherit' }}>
                  <div>
                    <div><b>#{t.id}</b> {t.subject}</div>
                    <div className="dim" style={{ fontSize: 12 }}>{t.category} · {t.messageCount} message{t.messageCount === 1 ? '' : 's'} · updated {timeAgo(t.updated_at || t.created_at)}</div>
                  </div>
                  <Badge>{t.status}</Badge>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {openId ? (
        <div className="card" style={{ marginTop: 18 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="card-title" style={{ margin: 0 }}>Ticket #{openId} {active ? `— ${active.subject}` : ''}</div>
            {active && active.status !== 'closed' ? <button className="btn ghost sm" onClick={closeTicket}>Close ticket</button> : null}
          </div>
          {!thread ? <div className="center" style={{ padding: 30 }}><Spinner /></div> : (
            <>
              <div className="col" style={{ gap: 10, marginTop: 12 }}>
                {(thread.messages || []).map((m) => (
                  <div key={m.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--line)', background: m.author_type === 'admin' ? 'rgba(16,214,138,.06)' : 'transparent' }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <b>{m.author_type === 'admin' ? 'TRADE RAKA Support' : 'You'}</b>
                      <span className="dim" style={{ fontSize: 12 }}>{fmtDate(m.created_at)}</span>
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', marginTop: 6, fontSize: 14 }}>{m.body}</div>
                  </div>
                ))}
              </div>
              {active && active.status !== 'closed' ? (
                <form onSubmit={sendReply} style={{ marginTop: 14 }}>
                  <Field label="Reply to support"><textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={4000} placeholder="Type your reply…" /></Field>
                  <button className="btn sm" disabled={busy || !reply.trim()}>{busy ? 'Sending…' : 'Send reply'}</button>
                </form>
              ) : <Notice kind="info">This ticket is closed. Open a new ticket if you need further help.</Notice>}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
