import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Logo, Field, Notice, useAuth, useToast, Spinner } from '../components';

function AuthShell({ title, sub, children, footer }) {
  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <Logo />
        <div>
          <div className="eyebrow">Secure account access</div>
          <h1 style={{ fontSize: 40 }}>Trade Smart.<br />Trade Global.</h1>
          <p style={{ maxWidth: 420 }}>
            Access 27+ instruments across forex, crypto, commodities, stocks and indices with an
            advanced terminal, transparent fees and institutional-grade account security.
          </p>
          <ul className="muted" style={{ paddingLeft: 18, fontSize: 13 }}>
            <li>Practice risk-free with a $100,000 demo account</li>
            <li>Two-factor authentication, device &amp; session control</li>
            <li>Real-money services activate only where legally permitted</li>
          </ul>
        </div>
        <div className="dim" style={{ fontSize: 12 }}>
          Trading involves significant risk of loss. Past performance is not indicative of future results.
        </div>
      </div>
      <div className="auth-main">
        <div className="auth-card">
          <div className="row between" style={{ marginBottom: 18 }}>
            <div>
              <h3 style={{ marginBottom: 4, fontSize: 22 }}>{title}</h3>
              <div className="muted" style={{ fontSize: 13 }}>{sub}</div>
            </div>
          </div>
          <div className="card pad-lg">
            {children}
            {footer ? <div className="center muted mt-4" style={{ fontSize: 13 }}>{footer}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

const COUNTRIES = ['Bangladesh', 'India', 'Pakistan', 'United States', 'United Kingdom', 'United Arab Emirates', 'Singapore', 'Malaysia', 'Nigeria', 'South Africa', 'Germany', 'France', 'Canada', 'Australia', 'Saudi Arabia', 'Turkey', 'Indonesia', 'Philippines', 'Kenya', 'Other'];

export function Login() {
  const { refresh } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [form, setForm] = useState({ identifier: '', password: '', totp: '' });
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [locked, setLocked] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const d = await api('/auth/login', { method: 'POST', body: form });
      await refresh();
      toast.ok(`Welcome back, ${d.user.username}`);
      nav(sp.get('next') || '/app');
    } catch (ex) {
      if (ex.data && ex.data.totpRequired) setNeedTotp(true);
      if (ex.data && (ex.data.code === 'account_locked' || /locked/i.test(ex.message))) { setLocked(true); setErr(ex.message); }
      else setErr(ex.message);
    } finally { setBusy(false); }
  };

  return (
    <AuthShell title="Sign in" sub="Access your TRADE RAKA dashboard" footer={<>New to TRADE RAKA? <Link to="/register">Create an account</Link></>}>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <form onSubmit={submit} className="mt-4">
        <Field label="Email, username or phone">
          <input value={form.identifier} onChange={set('identifier')} placeholder="you@example.com" autoComplete="username" required />
        </Field>
        <Field label="Password">
          <input type="password" value={form.password} onChange={set('password')} placeholder="••••••••" autoComplete="current-password" required />
        </Field>
        {needTotp ? (
          <Field label="Two-factor code (6 digits)" hint="Enter the code from your authenticator app.">
            <input value={form.totp} onChange={set('totp')} inputMode="numeric" maxLength={6} placeholder="123456" />
          </Field>
        ) : null}
        <div className="row between" style={{ marginBottom: 14 }}>
          <Link to="/forgot" style={{ fontSize: 12.5 }}>Forgot password?</Link>
          {locked ? <Link to="/forgot?recover=1" style={{ fontSize: 12.5 }}>Unlock account</Link> : null}
        </div>
        <button className="btn block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="center muted mt-4" style={{ fontSize: 12 }}>Protected by rate limiting, lockout and optional 2FA.</div>
    </AuthShell>
  );
}

export function Register() {
  const { refresh } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    fullName: '', username: '', email: '', phone: '', country: 'Bangladesh',
    password: '', confirmPassword: '', referralCode: sp.get('ref') || '', agree: false,
  });
  const [codes, setCodes] = useState(null);
  const [verify, setVerify] = useState({ email: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (form.password !== form.confirmPassword) { setErr('Passwords do not match.'); return; }
    if (!form.agree) { setErr('You must accept the Terms and Risk Disclosure to continue.'); return; }
    setBusy(true);
    try {
      const d = await api('/auth/register', {
        method: 'POST',
        body: {
          fullName: form.fullName.trim(), username: form.username.trim() || undefined,
          email: form.email.trim(), phone: form.phone.trim() || undefined, country: form.country,
          password: form.password, confirmPassword: form.confirmPassword,
          referralCode: form.referralCode.trim() || undefined, agree: true,
        },
      });
      await refresh();
      setCodes(d.devCodes || null);
      setStep(2);
      toast.ok('Account created. Your demo account is funded with virtual funds.');
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const sendEmail = async () => { try { const d = await api('/auth/verify/email/send', { method: 'POST', body: {} }); if (d.devCode) setCodes({ ...(codes || {}), email: d.devCode }); toast.info(d.devCode ? `Development code: ${d.devCode}` : 'Verification code sent to your email.'); } catch (ex) { toast.err(ex.message); } };
  const sendPhone = async () => { try { const d = await api('/auth/verify/phone/send', { method: 'POST', body: {} }); if (d.devCode) setCodes({ ...(codes || {}), phone: d.devCode }); toast.info(d.devCode ? `Development code: ${d.devCode}` : 'OTP sent to your phone.'); } catch (ex) { toast.err(ex.message); } };
  const confirmEmail = async () => { try { await api('/auth/verify/email/confirm', { method: 'POST', body: { code: verify.email } }); await refresh(); setCodes({ ...(codes || {}), emailDone: true }); toast.ok('Email verified.'); } catch (ex) { toast.err(ex.message); } };
  const confirmPhone = async () => { try { await api('/auth/verify/phone/confirm', { method: 'POST', body: { code: verify.phone } }); await refresh(); setCodes({ ...(codes || {}), phoneDone: true }); toast.ok('Phone verified.'); } catch (ex) { toast.err(ex.message); } };

  return (
    <AuthShell
      title={step === 1 ? 'Open your account' : 'Verify your contact details'}
      sub={step === 1 ? 'Demo account funded instantly — no card required' : 'Email and phone verification'}
      footer={<Link to="/login">Already have an account? Sign in</Link>}
    >
      {err ? <Notice kind="bad">{err}</Notice> : null}
      {step === 1 ? (
        <form onSubmit={submit} className="mt-4">
          <div className="grid g2">
            <Field label="Full name"><input value={form.fullName} onChange={set('fullName')} required placeholder="Jane Doe" autoComplete="name" /></Field>
            <Field label="Username"><input value={form.username} onChange={set('username')} placeholder="janedoe" pattern="[A-Za-z0-9_]{3,24}" /></Field>
          </div>
          <Field label="Email address"><input type="email" value={form.email} onChange={set('email')} required placeholder="you@example.com" autoComplete="email" /></Field>
          <div className="grid g2">
            <Field label="Phone (optional)"><input value={form.phone} onChange={set('phone')} placeholder="+8801XXXXXXXXX" /></Field>
            <Field label="Country of residence">
              <select value={form.country} onChange={set('country')}>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select>
            </Field>
          </div>
          <div className="grid g2">
            <Field label="Password" hint="8+ chars, letter and number"><input type="password" value={form.password} onChange={set('password')} required autoComplete="new-password" /></Field>
            <Field label="Confirm password"><input type="password" value={form.confirmPassword} onChange={set('confirmPassword')} required autoComplete="new-password" /></Field>
          </div>
          <Field label="Referral code (optional)"><input value={form.referralCode} onChange={set('referralCode')} placeholder="TR-XXXXXX" /></Field>
          <label className="row" style={{ alignItems: 'flex-start', fontSize: 12, color: 'var(--muted)', marginBottom: 14, fontWeight: 400 }}>
            <input type="checkbox" checked={form.agree} onChange={set('agree')} style={{ marginTop: 3 }} />
            <span>I am 18+ and accept the <Link to="/terms">Terms &amp; Conditions</Link>, <Link to="/privacy">Privacy Policy</Link> and <Link to="/risk-disclosure">Risk Disclosure</Link>. I understand demo trading is simulated and real-money services are currently disabled.</span>
          </label>
          <button className="btn block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        </form>
      ) : (
        <div className="mt-4 col" style={{ gap: 16 }}>
          {codes && (codes.email || codes.phone) ? (
            <Notice kind="info">
              <strong>Development delivery:</strong> email service is not configured in this sandbox, so verification codes are shown here instead:
              {codes.email ? <> Email code <span className="mono">{codes.email}</span>.</> : null}
              {codes.phone ? <> Phone code <span className="mono">{codes.phone}</span>.</> : null}
            </Notice>
          ) : null}
          <div className="card">
            <div className="row between"><strong>Email verification</strong><span className={`badge ${codes && codes.emailDone ? 'ok' : 'warn'}`}>{codes && codes.emailDone ? 'verified' : 'pending'}</span></div>
            <div className="row mt-2">
              <input placeholder="6-digit code" value={verify.email} onChange={(e) => setVerify({ ...verify, email: e.target.value })} maxLength={6} />
              <button className="btn soft sm" type="button" onClick={sendEmail}>Send</button>
              <button className="btn sm" type="button" onClick={confirmEmail}>Confirm</button>
            </div>
          </div>
          {form.phone ? (
            <div className="card">
              <div className="row between"><strong>Phone OTP</strong><span className={`badge ${codes && codes.phoneDone ? 'ok' : 'warn'}`}>{codes && codes.phoneDone ? 'verified' : 'pending'}</span></div>
              <div className="row mt-2">
                <input placeholder="6-digit code" value={verify.phone} onChange={(e) => setVerify({ ...verify, phone: e.target.value })} maxLength={6} />
                <button className="btn soft sm" type="button" onClick={sendPhone}>Send</button>
                <button className="btn sm" type="button" onClick={confirmPhone}>Confirm</button>
              </div>
            </div>
          ) : null}
          <div className="row">
            <button className="btn ghost" onClick={() => { setStep(1); }}>Back</button>
            <button className="btn grow" onClick={() => nav('/app')}>Continue to dashboard</button>
          </div>
          <div className="dim" style={{ fontSize: 12 }}>You can verify email and phone at any time from Profile &amp; Security.</div>
        </div>
      )}
    </AuthShell>
  );
}

export function Forgot() {
  const [sp] = useSearchParams();
  const recover = sp.get('recover') === '1';
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState('');
  const [unlock, setUnlock] = useState({ userId: '', code: '' });

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const d = await api(recover ? '/auth/recover/unlock' : '/auth/password/forgot', { method: 'POST', body: { email } });
      setDone(d);
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  const confirmUnlock = async () => {
    try {
      await api('/auth/recover/unlock/confirm', { method: 'POST', body: unlock });
      nav('/login');
    } catch (ex) { setErr(ex.message); }
  };

  return (
    <AuthShell title={recover ? 'Unlock your account' : 'Reset your password'} sub={recover ? 'Confirm a recovery code sent to your email' : 'We will email you a reset code'} footer={<Link to="/login">Back to sign in</Link>}>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      {done ? (
        <div className="mt-4 col">
          <Notice kind="ok">{done.message}</Notice>
          {done.devCode ? (
            <Notice kind="info">
              <strong>Development delivery:</strong> email is not configured here. Account ID <span className="mono">{done.devCode.userId}</span>, code <span className="mono">{done.devCode.code}</span>.
            </Notice>
          ) : null}
          {recover ? (
            <>
              <Field label="Account ID"><input value={unlock.userId} onChange={(e) => setUnlock({ ...unlock, userId: e.target.value })} /></Field>
              <Field label="Recovery code"><input value={unlock.code} onChange={(e) => setUnlock({ ...unlock, code: e.target.value })} maxLength={6} /></Field>
              <button className="btn block" onClick={confirmUnlock}>Unlock account</button>
            </>
          ) : (
            <Link className="btn" to={`/reset${done.devCode ? `?uid=${done.devCode.userId}&code=${done.devCode.code}` : ''}`}>Enter reset code</Link>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4">
          <Field label="Account email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" /></Field>
          <button className="btn block" disabled={busy}>{busy ? <Spinner /> : recover ? 'Send recovery code' : 'Send reset code'}</button>
        </form>
      )}
    </AuthShell>
  );
}

export function Reset() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState({ userId: sp.get('uid') || '', code: sp.get('code') || '', password: '', confirmPassword: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      await api('/auth/password/reset', { method: 'POST', body: form });
      toast.ok('Password reset. Sign in with your new password.');
      nav('/login');
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <AuthShell title="Choose a new password" sub="All other sessions will be signed out" footer={<Link to="/login">Back to sign in</Link>}>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <form onSubmit={submit} className="mt-4">
        <Field label="Account ID"><input value={form.userId} onChange={set('userId')} required /></Field>
        <Field label="Reset code"><input value={form.code} onChange={set('code')} maxLength={6} required className="mono" /></Field>
        <Field label="New password" hint="8–128 characters, with a letter and a number"><input type="password" value={form.password} onChange={set('password')} required /></Field>
        <Field label="Confirm new password"><input type="password" value={form.confirmPassword} onChange={set('confirmPassword')} required /></Field>
        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button>
      </form>
    </AuthShell>
  );
}
