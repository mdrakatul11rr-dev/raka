import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { api } from './api';

/* ------------------------------- auth ------------------------------- */
const AuthCtx = createContext(null);
export function AuthProvider({ children }) {
  const [state, setState] = useState({ user: null, isAdmin: false, flags: {}, loading: true });
  const refresh = useCallback(async () => {
    try {
      const me = await api('/auth/me');
      setState({ user: me.user || null, isAdmin: !!me.isAdmin, flags: me, loading: false });
      return me;
    } catch (_) {
      setState({ user: null, isAdmin: false, flags: {}, loading: false });
      return null;
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return <AuthCtx.Provider value={{ ...state, refresh, setState }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

/* ------------------------------- toast ------------------------------ */
const ToastCtx = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, kind = '') => {
    const id = Math.random().toString(36).slice(2);
    setItems((s) => [...s, { id, msg, kind }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4800);
  }, []);
  const value = {
    ok: (m) => push(m, 'ok'),
    err: (m) => push(String(m || 'Something went wrong'), 'err'),
    info: (m) => push(m, ''),
  };
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toast-wrap">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ------------------------------- bits ------------------------------- */
export function Logo({ small }) {
  return (
    <Link to="/" className="brand">
      <span className="brand-mark">TR</span>
      {!small && (
        <span>
          TRADE RAKA
          <small>TRADE SMART · TRADE GLOBAL</small>
        </span>
      )}
    </Link>
  );
}

export function Spinner() { return <div className="spinner" />; }
export function LoadingPage() { return <div className="loading-page"><Spinner /></div>; }

export function Modal({ title, children, onClose, wide }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" style={wide ? { maxWidth: 780 } : undefined} onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button className="btn ghost xs" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Badge({ children, tone }) {
  const t = tone || (['completed', 'approved', 'paid', 'active', 'win'].includes(String(children)) ? 'ok'
    : ['rejected', 'failed', 'loss', 'suspended', 'expired'].includes(String(children)) ? 'bad' : 'warn');
  return <span className={`badge ${t}`}>{String(children).replace(/_/g, ' ')}</span>;
}

export function Stat({ label, value, sub, tone }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value ${tone || ''}`}>{value}</div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <div className="field">
      {label ? <label>{label}</label> : null}
      {children}
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Notice({ kind = '', children }) {
  return <div className={`notice ${kind}`}>{children}</div>;
}

export function Empty({ children }) {
  return <div className="dim center" style={{ padding: '26px 10px', fontSize: 13 }}>{children}</div>;
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {tabs.map((t) => {
        const v = typeof t === 'string' ? t : t.value;
        const l = typeof t === 'string' ? t : t.label;
        return (
          <button key={v} type="button" className={`pill ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>{l}</button>
        );
      })}
    </div>
  );
}

/* ------------------------- market data helper ------------------------ */
export function useMarketStream(symbols, ms = 2500) {
  const [quotes, setQuotes] = useState({});
  const [provider, setProvider] = useState(null);
  const key = Array.isArray(symbols) ? symbols.join(',') : '';
  useEffect(() => {
    let alive = true;
    let timer = null;
    const load = async () => {
      try {
        const qs = key ? `?symbols=${encodeURIComponent(key)}` : '';
        const d = await api('/markets/quotes' + qs);
        if (!alive) return;
        const map = {};
        for (const q of d.quotes || []) map[q.symbol] = q;
        setQuotes(map);
        setProvider(d.provider || null);
      } catch (_) { /* keep previous */ }
    };
    load();
    timer = setInterval(load, ms);
    return () => { alive = false; clearInterval(timer); };
  }, [key, ms]);
  return { quotes, provider };
}

/* ---------------------- market data label helper ---------------------- */
export function DataSourceBadge({ provider }) {
  if (!provider) return null;
  const live = provider.mode === 'live';
  return (
    <span className={`badge ${live ? 'ok' : 'info'}`} title={provider.source || ''}>
      {live ? 'Live market data' : provider.delayed ? 'Delayed / simulator data' : 'Reference data'}
      {provider.source ? ` · ${provider.source}` : ''}
    </span>
  );
}

/* ------------------------------ public shell ------------------------------ */
const PUBLIC_LINKS = [
  ['/', 'Home'], ['/markets', 'Markets'], ['/account-types', 'Accounts'], ['/trading-conditions', 'Conditions'],
  ['/fees', 'Fees'], ['/deposit-withdrawal', 'Payments'], ['/about', 'About'],
];

export function NavItem({ to, children }) {
  return <NavLink to={to} className={({ isActive }) => (isActive ? 'active' : '')} end={to === '/'}>{children}</NavLink>;
}

export function PublicLayout({ children }) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  return (
    <>
      <header className="topbar">
        <div className="wrap-x topbar-inner">
          <Logo />
          <nav className={`nav-links ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
            {PUBLIC_LINKS.map(([to, label]) => <NavItem key={to} to={to}>{label}</NavItem>)}
          </nav>
          <div className="nav-cta">
            {user ? (
              <>
                <span className="muted hide-mob">Hi, {user.username}</span>
                <Link className="btn sm" to="/app">Dashboard</Link>
              </>
            ) : (
              <>
                <Link className="btn ghost sm hide-xs" to="/login">Sign in</Link>
                <Link className="btn sm" to="/register">Open account</Link>
              </>
            )}
            <button className="burger" onClick={() => setOpen((v) => !v)} aria-label="Menu">☰</button>
          </div>
        </div>
      </header>
      <main>{children}</main>
      <Footer />
    </>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap-x">
        <div className="footer-grid">
          <div>
            <Logo />
            <p style={{ marginTop: 14, maxWidth: 330 }}>
              TRADE RAKA is an international multi-asset trading platform. Demo trading is simulated practice;
              real-money services are enabled only where licensed and approved by the operator.
            </p>
            <span className="badge warn">Demo environment · Real money disabled</span>
          </div>
          <div>
            <h4>Platform</h4>
            <Link to="/markets">Markets</Link>
            <Link to="/trading-conditions">Trading conditions</Link>
            <Link to="/fees">Fees &amp; commissions</Link>
            <Link to="/account-types">Account types</Link>
            <Link to="/deposit-withdrawal">Deposit &amp; withdrawal</Link>
            <Link to="/leaderboard">Leaderboard</Link>
          </div>
          <div>
            <h4>Company</h4>
            <Link to="/about">About us</Link>
            <Link to="/regulatory">Regulatory information</Link>
            <Link to="/contact">Contact us</Link>
            <Link to="/support">Support center</Link>
            <Link to="/admin">Admin portal</Link>
          </div>
          <div>
            <h4>Legal</h4>
            <Link to="/faq">FAQ</Link>
            <Link to="/privacy">Privacy policy</Link>
            <Link to="/terms">Terms &amp; conditions</Link>
            <Link to="/risk-disclosure">Risk disclosure</Link>
          </div>
        </div>
        <div className="footer-bottom">
          <p style={{ marginBottom: 6 }}>
            <strong style={{ color: 'var(--muted)' }}>Risk warning:</strong> Trading leveraged financial instruments carries a high level of risk
            and may not be suitable for all investors. Prices may move against you and you could lose all of your deposited capital.
            Past performance is not an indication of future results. Nothing on this website constitutes investment advice.
          </p>
          <p style={{ marginBottom: 0 }}>
            TRADE RAKA has not yet obtained broker licensing in any jurisdiction. Real-money trading, deposits and withdrawals are
            disabled until the operator has completed all required licences, payment agreements and execution-provider agreements.
            © {new Date().getFullYear()} TRADE RAKA. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}

/* ------------------------------ app shell ------------------------------ */
const NAV_MAIN = [
  ['/app', 'Overview'], ['/app/trade', 'Trading terminal'], ['/app/markets', 'Markets & news'],
];
const NAV_FINANCE = [
  ['/app/wallet', 'Wallets & ledger'], ['/app/deposit', 'Deposit'], ['/app/withdraw', 'Withdraw'],
  ['/app/history', 'Transactions & statements'], ['/app/fees', 'Fees'],
];
const NAV_ACCOUNT = [
  ['/app/kyc', 'Identity verification'], ['/app/vip', 'VIP membership'], ['/app/referral', 'Referrals & affiliate'],
  ['/app/leaderboard', 'Leaderboard'], ['/app/support', 'Support tickets'], ['/app/notifications', 'Notifications'],
  ['/app/settings', 'Profile & security'],
];

export function AppShell({ children }) {
  const { user, isAdmin, refresh } = useAuth();
  const [unread, setUnread] = useState(0);
  const nav = useNavigate();
  useEffect(() => {
    if (!user) return;
    api('/account/notifications').then((d) => setUnread((d.notifications || []).filter((n) => !n.is_read).length)).catch(() => {});
  }, [user]);
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch (_) {}
    await refresh();
    nav('/');
  };
  if (!user) return <LoadingPage />;
  const link = ([to, label]) => (
    <NavLink key={to} to={to} end={to === '/app'} className={({ isActive }) => `nav ${isActive ? 'active' : ''}`}>
      {label}{to === '/app/notifications' && unread > 0 ? <span className="badge warn" style={{ marginLeft: 4 }}>{unread}</span> : null}
    </NavLink>
  );
  return (
    <div className="shell">
      <aside className="side">
        <Logo />
        <div className="sec">Trading</div>
        {NAV_MAIN.map(link)}
        <div className="sec">Finance</div>
        {NAV_FINANCE.map(link)}
        <div className="sec">Account</div>
        {NAV_ACCOUNT.map(link)}
        {isAdmin ? (
          <>
            <div className="sec">Administration</div>
            <NavLink to="/admin" className="nav">Admin panel</NavLink>
          </>
        ) : null}
        <div className="spacer" />
        <div className="side-foot" style={{ padding: '10px 4px 0', borderTop: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: 8 }}>
            <div className="avatar">{(user.username || 'U').slice(0, 1).toUpperCase()}</div>
            <div className="grow" style={{ overflow: 'hidden' }}>
              <div style={{ fontWeight: 650, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.username}</div>
              <div className="dim" style={{ fontSize: 11 }}>{user.accountTypeName}</div>
            </div>
          </div>
          <button className="btn ghost sm block mt-2" onClick={logout}>Sign out</button>
        </div>
      </aside>
      <div className="main">{children}</div>
    </div>
  );
}

export function PageHead({ title, sub, right }) {
  return (
    <div className="page-head">
      <div>
        <h2>{title}</h2>
        {sub ? <div className="sub">{sub}</div> : null}
      </div>
      {right ? <div className="row wrap">{right}</div> : null}
    </div>
  );
}

export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const d = await fn();
      setState({ data: d, error: null, loading: false });
      return d;
    } catch (e) {
      setState({ data: null, error: e, loading: false });
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, run, setData: (d) => setState((s) => ({ ...s, data: d })) };
}
