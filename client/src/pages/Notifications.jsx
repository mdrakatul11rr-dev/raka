import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, timeAgo } from '../api';
import { PageHead, Badge, Spinner, Empty, useToast } from '../components';

const toneFor = (t) => ({ deposit: 'ok', withdrawal: 'warn', kyc: 'info', security: 'bad', trading: 'info', announcement: 'info' }[t] || 'info');

export default function Notifications() {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const d = await api('/account/notifications');
      setItems(d.notifications || []);
      setErr('');
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const markAll = async () => {
    try {
      await api('/account/notifications/read-all', { method: 'POST', body: {} });
      toast.ok('All notifications marked as read.');
      await load();
    } catch (e) { toast.err(e.message); }
  };

  const markOne = async (n) => {
    if (n.is_read) return;
    try {
      await api(`/account/notifications/${n.id}/read`, { method: 'POST', body: {} });
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
    } catch (e) { toast.err(e.message); }
  };

  if (!items && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <div className="card"><Empty>{err}</Empty></div>;

  const unread = items.filter((n) => !n.is_read).length;

  return (
    <div>
      <PageHead title="Notifications" sub="Deposit, withdrawal, verification, security and trading alerts." right={
        unread > 0 ? <button className="btn soft sm" onClick={markAll}>Mark all as read</button> : null
      } />

      <div className="row" style={{ marginTop: 14, gap: 8 }}>
        <Badge tone={unread > 0 ? 'warn' : 'ok'}>{unread} unread</Badge>
        <Badge tone="info">{items.length} total</Badge>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        {items.length === 0 ? <Empty>No notifications yet. Account activity alerts will appear here.</Empty> : (
          <div className="col" style={{ gap: 0 }}>
            {items.map((n) => (
              <div key={n.id} onClick={() => markOne(n)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') markOne(n); }}
                style={{ padding: '12px 4px', borderBottom: '1px solid var(--line)', cursor: n.is_read ? 'default' : 'pointer', opacity: n.is_read ? 0.75 : 1 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <Badge tone={toneFor(n.type)}>{n.type}</Badge>{' '}
                    <b>{n.title}</b>{!n.is_read ? <span className="badge warn" style={{ marginLeft: 8 }}>new</span> : null}
                  </div>
                  <span className="dim" style={{ fontSize: 12, whiteSpace: 'nowrap' }} title={fmtDate(n.created_at)}>{timeAgo(n.created_at)}</span>
                </div>
                <div className="muted" style={{ fontSize: 13, marginTop: 5 }}>{n.body}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
