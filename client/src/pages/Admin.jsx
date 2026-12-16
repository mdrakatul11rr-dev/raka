import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtMoney, fmtNum, fmtDate, timeAgo } from '../api';
import { Logo, Badge, Spinner, Empty, Notice, Field, useToast } from '../components';

/* ------------------------------- shared bits ------------------------------- */
const MONEY_KEY = /(amount|fee|revenue|volume|notional|balance|deposit|withdraw|net_|gross|_total|total_|pnl|equity|reserved|available|expense|staked|profit|cost|base_amount)/i;

function fmtVal(k, v) {
  if (v === null || v === undefined || v === '') return '\u2014';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return MONEY_KEY.test(k) ? fmtMoney(v) : fmtNum(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const toneOf = (s) => {
  const v = String(s || '').toLowerCase();
  if (/^(active|completed|approved|paid|ok|open|success|live|sent|triggered|filled|configured)$/.test(v)) return 'ok';
  if (/^(pending|processing|review|submitted|new|sandbox|partially_filled)$/.test(v)) return 'warn';
  if (/(reject|fail|suspend|closed|expired|cancel|revok|disabled|inactive|liquidat)/.test(v)) return 'bad';
  return 'info';
};

function Tbl({ cols, rows, empty }) {
  if (!rows || rows.length === 0) return <Empty>{empty || 'No records.'}</Empty>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead>
          <tr>{cols.map((c) => <th key={c.k}>{c.label || c.k}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i}>
              {cols.map((c) => <td key={c.k}>{c.render ? c.render(r) : fmtVal(c.k, r[c.k])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* renders an arbitrary aggregate array (revenue breakdowns etc.) with its own keys */
function Generic({ rows, empty }) {
  if (!rows || rows.length === 0) return <Empty>{empty || 'No data yet.'}</Empty>;
  const keys = [];
  rows.forEach((r) => Object.keys(r).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead>
          <tr>{keys.map((k) => <th key={k}>{k.replace(/_/g, ' ')}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{keys.map((k) => <td key={k}>{fmtVal(k, r[k])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function H({ children }) {
  return <h3 style={{ margin: '18px 0 8px', fontSize: 14, letterSpacing: '0.04em', textTransform: 'uppercase' }} className="dim">{children}</h3>;
}

function Center() {
  return <div style={{ padding: 44, textAlign: 'center' }}><Spinner /></div>;
}

const TABS = [
  ['overview', 'Overview', 'dashboard.view'],
  ['users', 'Users', 'users.view'],
  ['kyc', 'KYC review', 'users.view'],
  ['deposits', 'Deposits', 'deposits.review'],
  ['withdrawals', 'Withdrawals', 'withdrawals.review'],
  ['revenue', 'Revenue', 'reports.view'],
  ['fees', 'Fee schedule', 'fees.manage'],
  ['trading', 'Trading & providers', 'trading.manage'],
  ['support', 'Support', 'support.manage'],
  ['providers', 'Payment providers', 'settings.view'],
  ['settings', 'Settings', 'settings.manage'],
  ['logs', 'Audit & admins', 'logs.view'],
];

const can = (admin, perm) => !perm || ((admin && admin.permissions) || []).some((p) => p === perm || p === '*');

/* ---------------------------------- shell ---------------------------------- */
export default function AdminApp() {
  const [admin, setAdmin] = useState(undefined);
  const [tab, setTab] = useState('overview');
  const [cred, setCred] = useState({ email: '', password: '', totp: '' });
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();

  const loadMe = useCallback(async () => {
    try {
      const d = await api('/admin/me');
      setAdmin((d && d.admin) || null);
      return (d && d.admin) || null;
    } catch (e) {
      setAdmin(null);
      return null;
    }
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);

  const login = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await api('/admin/login', { method: 'POST', body: cred });
      const me = await loadMe();
      if (me) {
        toast.ok('Signed in to the admin console.');
        setCred({ email: '', password: '', totp: '' });
        setNeedTotp(false);
      }
    } catch (e2) {
      const m = e2.message || 'Sign-in failed.';
      if (/two-factor/i.test(m)) setNeedTotp(true);
      setErr(m);
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST', body: {} }); } catch (e) { /* ignore */ }
    setAdmin(null);
    setTab('overview');
  };

  if (admin === undefined) return <div style={{ minHeight: '100vh' }}><Center /></div>;

  if (!admin) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <form onSubmit={login} className="card" style={{ width: '100%', maxWidth: 380, padding: 24, display: 'grid', gap: 12 }}>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}><Logo small /><Badge tone="warn">Admin</Badge></div>
          <h2 style={{ margin: 0, fontSize: 20 }}>TRADE RAKA Admin Console</h2>
          <p className="dim" style={{ margin: 0, fontSize: 13 }}>Restricted area. All admin activity is logged. Multi-factor authentication is required for privileged roles.</p>
          {err && <Notice tone="bad">{err}</Notice>}
          <Field label="Admin email">
            <input type="email" value={cred.email} onChange={(e) => setCred((c) => ({ ...c, email: e.target.value }))} autoComplete="username" required />
          </Field>
          <Field label="Password">
            <input type="password" value={cred.password} onChange={(e) => setCred((c) => ({ ...c, password: e.target.value }))} autoComplete="current-password" required />
          </Field>
          {needTotp && (
            <Field label="Authenticator code">
              <input value={cred.totp} onChange={(e) => setCred((c) => ({ ...c, totp: e.target.value }))} inputMode="numeric" maxLength={6} placeholder="123456" required />
            </Field>
          )}
          <button type="submit" className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', padding: '18px 22px' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <Logo small />
          <Badge tone="warn">Admin console</Badge>
        </div>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <span className="dim" style={{ fontSize: 12 }}>{admin.email} · {admin.roleName || admin.role}{admin.twofaEnabled ? ' · 2FA on' : ''}</span>
          <button type="button" className="btn sm soft" onClick={logout}>Sign out</button>
        </div>
      </div>

      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {TABS.filter((t) => can(admin, t[2])).map(([k, label]) => (
          <button key={k} type="button" className={`btn sm ${tab === k ? '' : 'soft'}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'kyc' && <KycTab />}
      {tab === 'deposits' && <DepositsTab />}
      {tab === 'withdrawals' && <WithdrawalsTab />}
      {tab === 'revenue' && <RevenueTab />}
      {tab === 'fees' && <FeesTab />}
      {tab === 'trading' && <TradingTab />}
      {tab === 'support' && <SupportTab />}
      {tab === 'providers' && <ProvidersTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'logs' && <LogsTab admin={admin} />}
    </div>
  );
}

/* --------------------------------- overview -------------------------------- */
function kvList(o) {
  if (!o || typeof o !== 'object') return null;
  return Object.entries(o)
    .filter(([, v]) => v === null || typeof v !== 'object')
    .map(([k, v]) => (
      <div key={k} className="row" style={{ justifyContent: 'space-between', fontSize: 13, padding: '2px 0' }}>
        <span className="dim">{k.replace(/_/g, ' ')}</span>
        <b>{fmtVal(k, v)}</b>
      </div>
    ));
}

function OverviewTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    api('/admin/dashboard')
      .then((r) => { if (alive) { setD(r); setErr(''); } })
      .catch((e) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, []);
  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;
  const cards = [
    ['Users', d.users],
    ['Deposits', d.deposits],
    ['Withdrawals', d.withdrawals],
    ['Trading', d.trading],
    ['Revenue', d.revenue],
  ];
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
        {cards.map(([title, obj]) => (
          <div key={title} className="card" style={{ padding: 14 }}>
            <b style={{ display: 'block', marginBottom: 6 }}>{title}</b>
            {kvList(obj)}
          </div>
        ))}
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 6 }}>Customer funds vs platform revenue</b>
        {kvList(d.ledger)}
        {d.ledger && d.ledger.note && <p className="dim" style={{ fontSize: 12, marginTop: 6 }}>{d.ledger.note}</p>}
      </div>

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 6 }}>Support</b>
          {kvList(d.support)}
        </div>
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 6 }}>Feature gating</b>
          {kvList(d.gating)}
          {d.provider && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {(d.provider.providers || []).map((p) => (
                <Badge key={p.code} tone={p.configured ? 'ok' : 'bad'}>{p.code}: {p.configured ? 'configured' : 'not configured'}</Badge>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- users ---------------------------------- */
function UsersTab() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState(null);
  const [detErr, setDetErr] = useState('');
  const toast = useToast();

  const load = useCallback(async (qq, st) => {
    try {
      const r = await api(`/admin/users?q=${encodeURIComponent(qq)}&status=${encodeURIComponent(st)}&limit=100`);
      setData(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load('', ''); }, [load]);

  const openUser = async (id) => {
    setDetail(null);
    setDetErr('');
    try {
      const r = await api(`/admin/users/${id}`);
      setDetail(r);
    } catch (e) {
      setDetErr(e.message);
    }
  };

  const setUserStatus = async (id, next) => {
    let reason = '';
    if (next === 'suspended') {
      reason = window.prompt('Reason for suspension (recorded in the audit log):') || '';
      if (!reason.trim()) return;
    } else if (!window.confirm(`Set this account to "${next}"?`)) {
      return;
    }
    try {
      await api(`/admin/users/${id}/status`, { method: 'POST', body: { status: next, reason: reason || undefined } });
      toast.ok(`User status set to ${next}.`);
      load(q, status);
      if (detail && detail.user && detail.user.id === id) openUser(id);
    } catch (e) {
      toast.err(e.message);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <form
        className="card"
        style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}
        onSubmit={(e) => { e.preventDefault(); load(q, status); }}
      >
        <Field label="Search (email, username, name, phone, referral code)">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. raka" style={{ minWidth: 240 }} />
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="closed">Closed</option>
          </select>
        </Field>
        <button type="submit" className="btn">Search</button>
        {data && <span className="dim" style={{ fontSize: 12 }}>{data.count} result(s)</span>}
      </form>

      {err && <Notice tone="bad">{err}</Notice>}
      <div className="card" style={{ padding: 12 }}>
        {!data ? <Center /> : (
          <Tbl
            rows={data.users}
            empty="No users match the filter."
            cols={[
              { k: 'id' },
              { k: 'email' },
              { k: 'username' },
              { k: 'full_name', label: 'Full name' },
              { k: 'country' },
              { k: 'account_type_code', label: 'Account type' },
              { k: 'email_verified', label: 'Email verified' },
              { k: 'status', render: (u) => <Badge tone={toneOf(u.status)}>{u.status}</Badge> },
              { k: 'created_at', label: 'Registered', render: (u) => fmtDate(u.created_at) },
              { k: 'last_login_at', label: 'Last login', render: (u) => (u.last_login_at ? timeAgo(u.last_login_at) : '\u2014') },
              {
                k: 'act',
                label: '',
                render: (u) => (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button type="button" className="btn sm soft" onClick={() => openUser(u.id)}>View</button>
                    {u.status === 'active'
                      ? <button type="button" className="btn sm soft" onClick={() => setUserStatus(u.id, 'suspended')}>Suspend</button>
                      : <button type="button" className="btn sm soft" onClick={() => setUserStatus(u.id, 'active')}>Reactivate</button>}
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      {detErr && <Notice tone="bad">{detErr}</Notice>}
      {detail && (
        <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <b>User #{detail.user.id} · {detail.user.email} {detail.user.username ? `(@${detail.user.username})` : ''}</b>
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className="btn sm soft" onClick={() => setUserStatus(detail.user.id, 'active')}>Activate</button>
              <button type="button" className="btn sm soft" onClick={() => setUserStatus(detail.user.id, 'suspended')}>Suspend</button>
              <button type="button" className="btn sm soft" onClick={() => setUserStatus(detail.user.id, 'closed')}>Close account</button>
              <button type="button" className="btn sm soft" onClick={() => setDetail(null)}>Hide</button>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
            <div>
              <H>Profile & stats</H>
              <Tbl
                rows={[detail.user]}
                cols={[
                  { k: 'full_name', label: 'Full name' }, { k: 'country' }, { k: 'phone' }, { k: 'account_type_code', label: 'Account type' },
                  { k: 'kyc_status', label: 'KYC' }, { k: 'status', render: (u) => <Badge tone={toneOf(u.status)}>{u.status}</Badge> },
                  { k: 'email_verified', label: 'Email verified' }, { k: 'phone_verified', label: 'Phone verified' }, { k: 'twofa_enabled', label: '2FA' },
                  { k: 'vip_tier', label: 'VIP' }, { k: 'referral_code', label: 'Referral code' },
                ]}
              />
              {detail.stats && (<><H>Activity</H><div>{kvList(detail.stats)}</div></>)}
            </div>
            <div>
              <H>Wallets</H>
              <Generic rows={detail.wallets} empty="No wallets." />
            </div>
          </div>
          <H>KYC records</H>
          <Generic rows={detail.kyc} empty="No KYC submissions." />
          <H>Recent deposits</H>
          <Generic rows={(detail.deposits || []).slice(0, 8)} empty="No deposits." />
          <H>Recent withdrawals</H>
          <Generic rows={(detail.withdrawals || []).slice(0, 8)} empty="No withdrawals." />
          <H>Recent ledger entries</H>
          <Generic rows={(detail.recentLedger || detail.ledger || []).slice(0, 12)} empty="No ledger entries." />
          {detail.loginHistory && (<><H>Login history</H><Generic rows={detail.loginHistory.slice(0, 10)} empty="No logins recorded." /></>)}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------- KYC ----------------------------------- */
function KycTab() {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const toast = useToast();

  const load = useCallback(async (st) => {
    try {
      const r = await api(`/admin/kyc?status=${encodeURIComponent(st)}`);
      setRows(r.kyc || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(status); }, [load, status]);

  const act = async (id, next) => {
    let note = '';
    if (next === 'approved') {
      if (!window.confirm('Approve this identity verification?')) return;
    } else {
      note = window.prompt(`Note for marking this record as ${next} (required):`) || '';
      if (!note.trim()) return;
    }
    try {
      await api(`/admin/kyc/${id}/status`, { method: 'POST', body: { status: next, note: note || undefined } });
      toast.ok(`KYC record marked ${next}.`);
      load(status);
    } catch (e) {
      toast.err(e.message);
    }
  };

  const openDoc = (id, kind) => window.open(`/api/admin/kyc/${id}/document/${kind}`, '_blank', 'noopener');

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="card" style={{ padding: 12 }} className="row">
        <Field label="Queue filter">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="expired">Expired</option>
            <option value="">All</option>
          </select>
        </Field>
        <button type="button" className="btn sm soft" onClick={() => load(status)}>Refresh</button>
      </div>
      {err && <Notice tone="bad">{err}</Notice>}
      <div className="card" style={{ padding: 12 }}>
        {rows === null ? <Center /> : (
          <Tbl
            rows={rows}
            empty="No KYC records in this queue."
            cols={[
              { k: 'id' },
              { k: 'email' },
              { k: 'legal_name', label: 'Legal name' },
              { k: 'country' },
              { k: 'date_of_birth', label: 'DOB' },
              { k: 'doc_type', label: 'ID document' },
              { k: 'doc_expiry', label: 'ID expiry' },
              { k: 'status', render: (r) => <Badge tone={toneOf(r.status)}>{r.status}</Badge> },
              { k: 'submitted_at', label: 'Submitted', render: (r) => fmtDate(r.submitted_at) },
              { k: 'review_note', label: 'Review note' },
              {
                k: 'docs',
                label: 'Documents',
                render: (r) => (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    {['doc', 'selfie', 'poa'].map((k) => (
                      <button key={k} type="button" className="btn sm soft" onClick={() => openDoc(r.id, k)}>{k.toUpperCase()}</button>
                    ))}
                  </div>
                ),
              },
              {
                k: 'act',
                label: '',
                render: (r) => (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button type="button" className="btn sm" onClick={() => act(r.id, 'approved')}>Approve</button>
                    <button type="button" className="btn sm soft" onClick={() => act(r.id, 'rejected')}>Reject</button>
                    <button type="button" className="btn sm soft" onClick={() => act(r.id, 'expired')}>Expire</button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------- deposits tab ------------------------------ */
function DepositsTab() {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const toast = useToast();

  const load = useCallback(async (st) => {
    try {
      const r = await api(`/admin/deposits?status=${encodeURIComponent(st)}`);
      setRows(r.deposits || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(status); }, [load, status]);

  const approve = async (d) => {
    const providerRef = window.prompt('Provider / bank reference confirming the received funds (optional but recommended):', '');
    if (providerRef === null) return;
    try {
      await api(`/admin/deposits/${d.id}/approve`, { method: 'POST', body: { providerRef: providerRef || undefined, note: 'Verified against provider statement' } });
      toast.ok(`Deposit #${d.id} approved and credited.`);
      load(status);
    } catch (e) {
      toast.err(e.message);
    }
  };

  const reject = async (d) => {
    const reason = window.prompt('Reason for rejecting this deposit (required):') || '';
    if (!reason.trim()) return;
    try {
      await api(`/admin/deposits/${d.id}/reject`, { method: 'POST', body: { reason } });
      toast.ok(`Deposit #${d.id} rejected.`);
      load(status);
    } catch (e) {
      toast.err(e.message);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="card row" style={{ padding: 12 }}>
        <Field label="Status filter">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
            <option value="">All</option>
          </select>
        </Field>
        <button type="button" className="btn sm soft" onClick={() => load(status)}>Refresh</button>
      </div>
      <Notice tone="info">Only approve a deposit after the funds are confirmed on the payment provider / bank statement. Do not credit based on user-submitted references alone.</Notice>
      {err && <Notice tone="bad">{err}</Notice>}
      <div className="card" style={{ padding: 12 }}>
        {rows === null ? <Center /> : (
          <Tbl
            rows={rows}
            empty="No deposits in this queue."
            cols={[
              { k: 'id' },
              { k: 'ref', label: 'Reference' },
              { k: 'email' }, { k: 'username' },
              { k: 'method' },
              { k: 'amount', render: (r) => fmtMoney(r.amount) },
              { k: 'fee_amount', label: 'Fee', render: (r) => fmtMoney(r.fee_amount) },
              { k: 'net_amount', label: 'Net credited', render: (r) => fmtMoney(r.net_amount) },
              { k: 'provider_ref', label: 'Provider ref' },
              { k: 'user_ref', label: 'User reference' },
              { k: 'status', render: (r) => <Badge tone={toneOf(r.status)}>{r.status}</Badge> },
              { k: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
              { k: 'note' },
              {
                k: 'act',
                label: '',
                render: (r) => (r.status === 'pending' ? (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button type="button" className="btn sm" onClick={() => approve(r)}>Approve</button>
                    <button type="button" className="btn sm soft" onClick={() => reject(r)}>Reject</button>
                  </div>
                ) : null),
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------ withdrawals tab ----------------------------- */
function WithdrawalsTab() {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const toast = useToast();

  const load = useCallback(async (st) => {
    try {
      const r = await api(`/admin/withdrawals?status=${encodeURIComponent(st)}`);
      setRows(r.withdrawals || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(status); }, [load, status]);

  const approve = async (w) => {
    const paidRef = window.prompt('Payment / bank reference for the completed payout (required):') || '';
    if (!paidRef.trim()) return;
    try {
      await api(`/admin/withdrawals/${w.id}/approve`, { method: 'POST', body: { paidRef, note: 'Payout sent through approved channel' } });
      toast.ok(`Withdrawal #${w.id} approved and marked paid.`);
      load(status);
    } catch (e) {
      toast.err(e.message);
    }
  };

  const reject = async (w) => {
    const reason = window.prompt('Reason for rejecting this withdrawal (funds are returned to the user wallet):') || '';
    if (!reason.trim()) return;
    try {
      await api(`/admin/withdrawals/${w.id}/reject`, { method: 'POST', body: { reason } });
      toast.ok(`Withdrawal #${w.id} rejected and funds released.`);
      load(status);
    } catch (e) {
      toast.err(e.message);
    }
  };

  const dest = (w) => {
    const d = w.destination_json || w.destination;
    if (!d) return '\u2014';
    try {
      const o = typeof d === 'string' ? JSON.parse(d) : d;
      return Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(' · ');
    } catch (e) {
      return String(d);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="card row" style={{ padding: 12 }}>
        <Field label="Status filter">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="">All</option>
          </select>
        </Field>
        <button type="button" className="btn sm soft" onClick={() => load(status)}>Refresh</button>
      </div>
      {err && <Notice tone="bad">{err}</Notice>}
      <div className="card" style={{ padding: 12 }}>
        {rows === null ? <Center /> : (
          <Tbl
            rows={rows}
            empty="No withdrawals in this queue."
            cols={[
              { k: 'id' },
              { k: 'ref', label: 'Reference' },
              { k: 'email' }, { k: 'username' },
              { k: 'method' },
              { k: 'amount', render: (r) => fmtMoney(r.amount) },
              { k: 'fee_amount', label: 'Fee', render: (r) => fmtMoney(r.fee_amount) },
              { k: 'net_amount', label: 'Net payout', render: (r) => fmtMoney(r.net_amount) },
              { k: 'destination', label: 'Destination', render: dest },
              { k: 'status', render: (r) => <Badge tone={toneOf(r.status)}>{r.status}</Badge> },
              { k: 'paid_ref', label: 'Paid ref' },
              { k: 'created_at', label: 'Requested', render: (r) => fmtDate(r.created_at) },
              { k: 'note' },
              {
                k: 'act',
                label: '',
                render: (r) => (r.status === 'pending' ? (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button type="button" className="btn sm" onClick={() => approve(r)}>Approve &amp; mark paid</button>
                    <button type="button" className="btn sm soft" onClick={() => reject(r)}>Reject</button>
                  </div>
                ) : null),
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

/* --------------------------------- revenue --------------------------------- */
function RevenueTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [exp, setExp] = useState({ label: '', amount: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/revenue');
      setD(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const addExpense = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/revenue/expense', { method: 'POST', body: { label: exp.label, amount: Number(exp.amount) } });
      toast.ok('Operating expense recorded.');
      setExp({ label: '', amount: '' });
      load();
    } catch (e2) {
      toast.err(e2.message);
    } finally {
      setBusy(false);
    }
  };

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;

  const blocks = [
    ['Revenue by day', d.byDay],
    ['Revenue by month', d.byMonth],
    ['Revenue by year', d.byYear],
    ['Revenue by payment method', d.byMethod],
    ['Revenue by fee type', d.byType],
    ['Revenue by instrument', d.byInstrument],
    ['Revenue by country', d.byCountry],
    ['Trading P&L vs customers by day', d.tradingByDay],
  ];

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 6 }}>Totals</b>
          {kvList(d.totals)}
        </div>
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 6 }}>Record an operating expense</b>
          <form onSubmit={addExpense} style={{ display: 'grid', gap: 8 }}>
            <Field label="Label"><input value={exp.label} onChange={(e) => setExp((x) => ({ ...x, label: e.target.value }))} placeholder="e.g. hosting" required /></Field>
            <Field label="Amount (USD)"><input value={exp.amount} onChange={(e) => setExp((x) => ({ ...x, amount: e.target.value }))} type="number" step="any" min="0" required /></Field>
            <button type="submit" className="btn sm" disabled={busy}>{busy ? 'Saving…' : 'Add expense'}</button>
          </form>
          {d.expenses && d.expenses.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <H>Recorded expenses</H>
              <Generic rows={d.expenses.slice(0, 10)} />
            </div>
          )}
        </div>
      </div>
      {blocks.map(([title, rows]) => (
        <div key={title} className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 8 }}>{title}</b>
          <Generic rows={rows} />
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------- fees ---------------------------------- */
function FeesTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState({});
  const [form, setForm] = useState({ code: '', name: '', scope: '', method: 'any', pct: '0', fixed: '0' });
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/fees');
      setD(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rowEdit = (f) => edit[f.id] || { pct: f.pct, fixed: f.fixed, is_active: !!f.is_active };
  const patchEdit = (f, k, v) => setEdit((s) => ({ ...s, [f.id]: { ...rowEdit(f), [k]: v } }));

  const save = async (f) => {
    const e = rowEdit(f);
    try {
      await api(`/admin/fees/${f.id}`, { method: 'PUT', body: { pct: Number(e.pct), fixed: Number(e.fixed), is_active: !!e.is_active } });
      toast.ok(`Fee "${f.name}" updated.`);
      setEdit((s) => { const n = { ...s }; delete n[f.id]; return n; });
      load();
    } catch (e2) {
      toast.err(e2.message);
    }
  };

  const remove = async (f) => {
    if (!window.confirm(`Delete fee "${f.name}" (${f.code})? Only custom/unused fees should be removed.`)) return;
    try {
      await api(`/admin/fees/${f.id}`, { method: 'DELETE' });
      toast.ok('Fee deleted.');
      load();
    } catch (e2) {
      toast.err(e2.message);
    }
  };

  const create = async (e) => {
    e.preventDefault();
    try {
      await api('/admin/fees', {
        method: 'POST',
        body: {
          code: form.code,
          name: form.name,
          scope: form.scope,
          method: form.method || 'any',
          pct: Number(form.pct),
          fixed: Number(form.fixed),
        },
      });
      toast.ok('Fee created.');
      setForm({ code: '', name: '', scope: '', method: 'any', pct: '0', fixed: '0' });
      load();
    } catch (e2) {
      toast.err(e2.message);
    }
  };

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;
  const fees = d.fees || [];
  const scopes = [...new Set(fees.map((f) => f.scope).filter(Boolean))];
  const methods = [...new Set(fees.map((f) => f.method).filter(Boolean))];

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Notice tone="info">Fees are disclosed to users before each transaction. The server applies these values to deposit, withdrawal, trading and conversion calculations; every collected fee is recorded separately in the ledger.</Notice>
      <div className="card" style={{ padding: 12 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Fee schedule</b>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr><th>Code</th><th>Name</th><th>Scope</th><th>Method</th><th>%</th><th>Fixed</th><th>Active</th><th></th></tr>
            </thead>
            <tbody>
              {fees.map((f) => {
                const e = rowEdit(f);
                const dirty = !!edit[f.id];
                return (
                  <tr key={f.id}>
                    <td>{f.code}</td>
                    <td>{f.name}</td>
                    <td>{f.scope}</td>
                    <td>{f.method}</td>
                    <td><input value={e.pct} onChange={(ev) => patchEdit(f, 'pct', ev.target.value)} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input value={e.fixed} onChange={(ev) => patchEdit(f, 'fixed', ev.target.value)} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input type="checkbox" checked={!!e.is_active} onChange={(ev) => patchEdit(f, 'is_active', ev.target.checked)} /></td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <button type="button" className="btn sm" disabled={!dirty} style={{ opacity: dirty ? 1 : 0.5 }} onClick={() => save(f)}>Save</button>
                        <button type="button" className="btn sm soft" onClick={() => remove(f)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ padding: 12 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Add fee</b>
        <form onSubmit={create} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Code"><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="withdrawal_special" required /></Field>
          <Field label="Name"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required /></Field>
          <Field label="Scope">
            <input list="fee-scopes" value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))} placeholder="deposit / withdrawal / trading …" required />
            <datalist id="fee-scopes">{scopes.map((s) => <option key={s} value={s} />)}</datalist>
          </Field>
          <Field label="Payment method">
            <input list="fee-methods" value={form.method} onChange={(e) => setForm((f) => ({ ...f, method: e.target.value }))} />
            <datalist id="fee-methods">{[...new Set([...methods, 'any'])].map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
          <Field label="Percent %"><input value={form.pct} onChange={(e) => setForm((f) => ({ ...f, pct: e.target.value }))} type="number" step="any" style={{ width: 80 }} /></Field>
          <Field label="Fixed"><input value={form.fixed} onChange={(e) => setForm((f) => ({ ...f, fixed: e.target.value }))} type="number" step="any" style={{ width: 80 }} /></Field>
          <button type="submit" className="btn">Create fee</button>
        </form>
      </div>

      <div className="card" style={{ padding: 12 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Collected fees ledger</b>
        <Generic rows={d.ledger} empty="No fees collected yet." />
      </div>
    </div>
  );
}

/* --------------------------------- trading --------------------------------- */
function TradingTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    api('/admin/trading')
      .then((r) => { if (alive) { setD(r); setErr(''); } })
      .catch((e) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, []);
  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 6 }}>Market data provider</b>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {((d.provider && d.provider.providers) || []).map((p) => (
            <Badge key={p.code} tone={p.configured ? 'ok' : 'bad'}>{p.label || p.code}: {p.configured ? 'configured' : 'missing keys'}</Badge>
          ))}
          {d.provider && d.provider.active && <Badge tone="info">active: {d.provider.active}</Badge>}
        </div>
      </div>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Execution providers</b>
        <Generic rows={d.executionProviders} empty="No execution providers configured." />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Trading instruments</b>
        <Generic rows={d.assets} empty="No instruments." />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Open positions (all accounts)</b>
        <Generic rows={d.openPositions} empty="No open positions." />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Recent orders</b>
        <Generic rows={d.recentOrders} empty="No orders yet." />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Recent trades / settlements</b>
        <Generic rows={d.recentPositions || d.recentTrades} empty="No settled trades yet." />
      </div>
      {d.binaryTrades && (
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 8 }}>Binary options trades</b>
          <Generic rows={d.binaryTrades} empty="No binary trades." />
        </div>
      )}
    </div>
  );
}

/* --------------------------------- support --------------------------------- */
function SupportTab() {
  const [tickets, setTickets] = useState(null);
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState(null);
  const [detErr, setDetErr] = useState('');
  const [reply, setReply] = useState({ body: '', status: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/support');
      setTickets(r.tickets || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const open = async (id) => {
    setDetail(null);
    setDetErr('');
    setReply({ body: '', status: '' });
    try {
      const r = await api(`/admin/support/${id}`);
      setDetail(r);
      setReply({ body: '', status: (r.ticket && r.ticket.status) || 'open' });
    } catch (e) {
      setDetErr(e.message);
    }
  };

  const send = async (e) => {
    e.preventDefault();
    if (!reply.body.trim() || !detail) return;
    setBusy(true);
    try {
      await api(`/admin/support/${detail.ticket.id}/reply`, { method: 'POST', body: { body: reply.body, status: reply.status || undefined } });
      toast.ok('Reply sent.');
      await open(detail.ticket.id);
      load();
    } catch (e2) {
      toast.err(e2.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {err && <Notice tone="bad">{err}</Notice>}
      <div className="card" style={{ padding: 12 }}>
        {tickets === null ? <Center /> : (
          <Tbl
            rows={tickets}
            empty="No support tickets."
            cols={[
              { k: 'id' },
              { k: 'ref', label: 'Ref' },
              { k: 'email' }, { k: 'username' },
              { k: 'subject' },
              { k: 'category' },
              { k: 'status', render: (t) => <Badge tone={toneOf(t.status)}>{t.status}</Badge> },
              { k: 'updated_at', label: 'Updated', render: (t) => timeAgo(t.updated_at) },
              { k: 'act', label: '', render: (t) => <button type="button" className="btn sm soft" onClick={() => open(t.id)}>Open</button> },
            ]}
          />
        )}
      </div>

      {detErr && <Notice tone="bad">{detErr}</Notice>}
      {detail && (
        <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <b>Ticket #{detail.ticket.id} · {detail.ticket.subject} <Badge tone={toneOf(detail.ticket.status)}>{detail.ticket.status}</Badge></b>
            <button type="button" className="btn sm soft" onClick={() => setDetail(null)}>Hide</button>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {(detail.messages || []).map((m) => (
              <div key={m.id} className="card" style={{ padding: 10, background: m.author_type === 'admin' ? 'rgba(16,185,129,0.08)' : 'transparent' }}>
                <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }} className="dim">
                  <Badge tone={m.author_type === 'admin' ? 'ok' : 'info'}>{m.author_type}</Badge>
                  <span>{fmtDate(m.created_at)}</span>
                </div>
                <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{m.body}</p>
              </div>
            ))}
          </div>
          <form onSubmit={send} style={{ display: 'grid', gap: 8 }}>
            <Field label="Reply">
              <textarea rows={3} value={reply.body} onChange={(e) => setReply((r) => ({ ...r, body: e.target.value }))} required />
            </Field>
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Set status">
                <select value={reply.status} onChange={(e) => setReply((r) => ({ ...r, status: e.target.value }))}>
                  <option value="open">Open</option>
                  <option value="pending">Pending customer</option>
                  <option value="closed">Closed</option>
                </select>
              </Field>
              <button type="submit" className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send reply'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- providers -------------------------------- */
function ProvidersTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [payEdit, setPayEdit] = useState({});
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/providers');
      setD(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const savePay = async (p) => {
    const e = payEdit[p.id] || { is_active: !!p.is_active, fee_pct: p.fee_pct };
    try {
      await api(`/admin/payment-providers/${p.id}`, { method: 'PUT', body: { is_active: !!e.is_active, fee_pct: Number(e.fee_pct) } });
      toast.ok(`Payment provider "${p.name}" updated.`);
      setPayEdit((s) => { const n = { ...s }; delete n[p.id]; return n; });
      load();
    } catch (e2) {
      toast.err(e2.message);
    }
  };

  const toggleExec = async (ep) => {
    try {
      await api(`/admin/execution-providers/${ep.id}`, { method: 'PUT', body: { is_active: !ep.is_active } });
      toast.ok(`Execution provider "${ep.name}" ${ep.is_active ? 'disabled' : 'enabled'}.`);
      load();
    } catch (e) {
      toast.err(e.message);
    }
  };

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;
  const envRows = Object.entries(d.env || {}).map(([k, v]) => ({ key: k, configured: v === true || v === 'true' || (typeof v === 'string' && v.length > 0) }));

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Provider credentials detected in the environment</b>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {envRows.map((r) => <Badge key={r.key} tone={r.configured ? 'ok' : 'bad'}>{r.key}: {r.configured ? 'set' : 'missing'}</Badge>)}
        </div>
        <p className="dim" style={{ fontSize: 12, marginTop: 8 }}>Add credentials in Settings → Environment variables (or Connect Supabase), then restart/redeploy. Keys are never displayed here.</p>
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Payment providers</b>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr><th>Code</th><th>Name</th><th>Kind</th><th>Mode</th><th>Fee %</th><th>Active</th><th>Config</th><th></th></tr>
            </thead>
            <tbody>
              {(d.paymentProviders || []).map((p) => {
                const e = payEdit[p.id] || { is_active: !!p.is_active, fee_pct: p.fee_pct };
                const dirty = !!payEdit[p.id];
                return (
                  <tr key={p.id}>
                    <td>{p.code}</td>
                    <td>{p.name}</td>
                    <td>{p.kind}</td>
                    <td>{p.mode}</td>
                    <td><input value={e.fee_pct} onChange={(ev) => setPayEdit((s) => ({ ...s, [p.id]: { ...e, fee_pct: ev.target.value } }))} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input type="checkbox" checked={!!e.is_active} onChange={(ev) => setPayEdit((s) => ({ ...s, [p.id]: { ...e, is_active: ev.target.checked } }))} /></td>
                    <td style={{ fontSize: 12 }}>{p.config_summary || p.config_redacted || '\u2014'}</td>
                    <td><button type="button" className="btn sm" disabled={!dirty} style={{ opacity: dirty ? 1 : 0.5 }} onClick={() => savePay(p)}>Save</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="dim" style={{ fontSize: 12, marginTop: 8 }}>Automated (gateway) providers credit deposits only after server-side verification with the provider API. Manual providers require an admin to verify the payment and approve the deposit.</p>
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Execution providers</b>
        <Tbl
          rows={d.executionProviders}
          empty="No execution providers configured."
          cols={[
            { k: 'code' }, { k: 'name' }, { k: 'kind' },
            { k: 'status', render: (r) => <Badge tone={toneOf(r.status)}>{r.status}</Badge> },
            { k: 'is_active', label: 'Enabled' },
            { k: 'config_summary', label: 'Config' },
            { k: 'act', label: '', render: (r) => <button type="button" className="btn sm soft" onClick={() => toggleExec(r)}>{r.is_active ? 'Disable' : 'Enable'}</button> },
          ]}
        />
        <p className="dim" style={{ fontSize: 12, marginTop: 8 }}>Live status is controlled by the provider configuration; real-money trading can only be enabled in Settings once a live execution provider is active and licensing is confirmed.</p>
      </div>
    </div>
  );
}

/* --------------------------------- settings -------------------------------- */
const SETTING_NUM = [
  ['deposit_min', 'Minimum deposit (USD)'], ['deposit_max', 'Maximum deposit (USD)'],
  ['withdrawal_min', 'Minimum withdrawal (USD)'], ['withdrawal_max', 'Maximum withdrawal (USD)'],
  ['trading_max_leverage_cap', 'Max leverage cap (×)'], ['trading_min_qty', 'Minimum order quantity'],
  ['demo_starting_balance', 'Demo starting balance (USD)'],
  ['referral_l1_pct', 'Referral level-1 deposit share (%)'], ['referral_deposit_commission_pct', 'Referral deposit commission (%)'],
  ['binary_payout_pct', 'Binary payout percent (%)'],
];
const SETTING_BOOL = [
  ['real_trading_licensing_confirmed', 'Licensing / approvals confirmed for real-money trading'],
  ['real_trading_enabled', 'Enable real-money trading'],
  ['binary_licensing_confirmed', 'Licensing / approvals confirmed for binary options'],
  ['binary_options_enabled', 'Enable binary options'],
];

function SettingsTab() {
  const [d, setD] = useState(null);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [atEdit, setAtEdit] = useState({});
  const [ann, setAnn] = useState({ title: '', body: '' });
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/settings');
      setD(r);
      const map = {};
      (r.settings || []).forEach((s) => { map[s.key] = s.value; });
      const next = {
        site_name: map.site_name || '',
        support_email: map.support_email || '',
        payments_mode: map.payments_mode || 'sandbox',
        regulatory_notice: map.regulatory_notice || '',
      };
      SETTING_NUM.forEach(([k]) => { next[k] = map[k] === undefined ? '' : String(map[k]); });
      SETTING_BOOL.forEach(([k]) => { next[k] = map[k] === true || map[k] === 'true'; });
      setForm(next);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/settings', { method: 'PUT', body: form });
      toast.ok('Settings saved.');
      load();
    } catch (e2) {
      toast.err(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const rowAt = (a) => atEdit[a.id] || { ...a };
  const patchAt = (a, k, v) => setAtEdit((s) => ({ ...s, [a.id]: { ...rowAt(a), [k]: v } }));
  const saveAt = async (a) => {
    const x = rowAt(a);
    try {
      await api(`/admin/account-types/${a.id}`, {
        method: 'PUT',
        body: {
          name: x.name,
          description: x.description,
          min_deposit: Number(x.min_deposit),
          max_leverage: Number(x.max_leverage),
          commission_pct: Number(x.commission_pct),
          spread_markup_pct: Number(x.spread_markup_pct),
          is_active: !!x.is_active,
        },
      });
      toast.ok(`Account type "${x.name}" updated.`);
      setAtEdit((s) => { const n = { ...s }; delete n[a.id]; return n; });
      load();
    } catch (e) {
      toast.err(e.message);
    }
  };

  const sendAnn = async (e) => {
    e.preventDefault();
    try {
      await api('/admin/announcements', { method: 'POST', body: ann });
      toast.ok('Announcement published to all users.');
      setAnn({ title: '', body: '' });
      load();
      if (d && d.announcements) api('/admin/settings').then(setD).catch(() => {});
    } catch (e2) {
      toast.err(e2.message);
    }
  };

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d || !form) return <Center />;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <form className="card" style={{ padding: 14, display: 'grid', gap: 12 }} onSubmit={save}>
        <b>Platform settings</b>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <Field label="Site name"><input value={form.site_name} onChange={(e) => setForm((f) => ({ ...f, site_name: e.target.value }))} /></Field>
          <Field label="Support email"><input value={form.support_email} onChange={(e) => setForm((f) => ({ ...f, support_email: e.target.value }))} /></Field>
          <Field label="Payments mode">
            <select value={form.payments_mode} onChange={(e) => setForm((f) => ({ ...f, payments_mode: e.target.value }))}>
              <option value="sandbox">Sandbox</option>
              <option value="live">Live</option>
            </select>
          </Field>
          {SETTING_NUM.map(([k, label]) => (
            <Field key={k} label={label}>
              <input value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} type="number" step="any" />
            </Field>
          ))}
        </div>
        <Field label="Regulatory notice (shown on public pages)">
          <textarea rows={3} value={form.regulatory_notice} onChange={(e) => setForm((f) => ({ ...f, regulatory_notice: e.target.value }))} />
        </Field>
        <div style={{ display: 'grid', gap: 6 }}>
          <b style={{ fontSize: 13 }}>Licensing gates</b>
          <Notice tone="warn">Real-money trading and binary options stay disabled server-side unless the licensing confirmation is checked <i>and</i> a live execution/pricing provider is active. Do not confirm licensing you have not obtained.</Notice>
          {SETTING_BOOL.map(([k, label]) => (
            <label key={k} className="row" style={{ gap: 8, fontSize: 13, alignItems: 'center' }}>
              <input type="checkbox" checked={!!form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.checked }))} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div><button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>
      </form>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Account types</b>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr><th>Code</th><th>Name</th><th>Description</th><th>Min deposit</th><th>Max leverage</th><th>Commission %</th><th>Spread markup %</th><th>Active</th><th></th></tr>
            </thead>
            <tbody>
              {(d.accountTypes || []).map((a) => {
                const x = rowAt(a);
                const dirty = !!atEdit[a.id];
                return (
                  <tr key={a.id}>
                    <td>{a.code}</td>
                    <td><input value={x.name} onChange={(e) => patchAt(a, 'name', e.target.value)} style={{ width: 110 }} /></td>
                    <td><input value={x.description || ''} onChange={(e) => patchAt(a, 'description', e.target.value)} style={{ width: 180 }} /></td>
                    <td><input value={x.min_deposit} onChange={(e) => patchAt(a, 'min_deposit', e.target.value)} type="number" step="any" style={{ width: 80 }} /></td>
                    <td><input value={x.max_leverage} onChange={(e) => patchAt(a, 'max_leverage', e.target.value)} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input value={x.commission_pct} onChange={(e) => patchAt(a, 'commission_pct', e.target.value)} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input value={x.spread_markup_pct} onChange={(e) => patchAt(a, 'spread_markup_pct', e.target.value)} type="number" step="any" style={{ width: 70 }} /></td>
                    <td><input type="checkbox" checked={!!x.is_active} onChange={(e) => patchAt(a, 'is_active', e.target.checked)} /></td>
                    <td><button type="button" className="btn sm" disabled={!dirty} style={{ opacity: dirty ? 1 : 0.5 }} onClick={() => saveAt(a)}>Save</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {d.vipPlans && (
        <div className="card" style={{ padding: 14 }}>
          <b style={{ display: 'block', marginBottom: 8 }}>VIP membership plans</b>
          <Generic rows={d.vipPlans} />
        </div>
      )}

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Admin announcement</b>
        <form onSubmit={sendAnn} style={{ display: 'grid', gap: 8 }}>
          <Field label="Title"><input value={ann.title} onChange={(e) => setAnn((x) => ({ ...x, title: e.target.value }))} required /></Field>
          <Field label="Message"><textarea rows={3} value={ann.body} onChange={(e) => setAnn((x) => ({ ...x, body: e.target.value }))} required /></Field>
          <div><button type="submit" className="btn sm">Publish to all users</button></div>
        </form>
        {d.announcements && d.announcements.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <H>Recent announcements</H>
            <Generic rows={d.announcements.slice(0, 8)} />
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------- logs ----------------------------------- */
function LogsTab({ admin }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [add, setAdd] = useState({ email: '', role: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api('/admin/logs');
      setD(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const createAdmin = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/admins', { method: 'POST', body: add });
      toast.ok('Admin rights granted.');
      setAdd({ email: '', role: '' });
      load();
    } catch (e2) {
      toast.err(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (userId, email) => {
    if (!window.confirm(`Revoke admin access for ${email}?`)) return;
    try {
      await api(`/admin/admins/${userId}/revoke`, { method: 'POST', body: {} });
      toast.ok('Admin access revoked.');
      load();
    } catch (e) {
      toast.err(e.message);
    }
  };

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!d) return <Center />;
  const roles = d.roles || [];

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Administrators</b>
        <Tbl
          rows={d.adminUsers}
          empty="No admin users."
          cols={[
            { k: 'user_id', label: 'User ID' }, { k: 'email' }, { k: 'username' },
            { k: 'role_code', label: 'Role' }, { k: 'role_name', label: 'Role name' },
            { k: 'twofa_enabled', label: '2FA' },
            { k: 'created_at', label: 'Granted', render: (r) => fmtDate(r.created_at) },
            {
              k: 'act',
              label: '',
              render: (r) => (r.email !== (admin && admin.email) ? (
                <button type="button" className="btn sm soft" onClick={() => revoke(r.user_id, r.email)}>Revoke</button>
              ) : <span className="dim" style={{ fontSize: 12 }}>you</span>),
            },
          ]}
        />
        <H>Grant admin access to an existing user</H>
        <form onSubmit={createAdmin} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="User email"><input type="email" value={add.email} onChange={(e) => setAdd((x) => ({ ...x, email: e.target.value }))} required /></Field>
          <Field label="Role">
            <select value={add.role} onChange={(e) => setAdd((x) => ({ ...x, role: e.target.value }))} required>
              <option value="">Select role…</option>
              {roles.map((r) => <option key={r.code || r} value={r.code || r}>{r.name || r}</option>)}
            </select>
          </Field>
          <button type="submit" className="btn sm" disabled={busy}>{busy ? 'Granting…' : 'Grant role'}</button>
        </form>
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Admin action log</b>
        <Generic rows={d.adminLogs} empty="No admin actions recorded yet." />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Financial audit log</b>
        <Generic rows={d.auditLogs} empty="No financial audit entries." />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <b style={{ display: 'block', marginBottom: 8 }}>Login history</b>
        <Generic rows={d.loginHistory} empty="No login history." />
      </div>
    </div>
  );
}
