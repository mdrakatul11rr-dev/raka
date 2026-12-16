import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, timeAgo } from '../api';
import { PageHead, Notice, Badge, Spinner, Empty, Field, useToast } from '../components';

const COUNTRIES = ['Bangladesh', 'India', 'Pakistan', 'United Arab Emirates', 'Saudi Arabia', 'Malaysia', 'Indonesia', 'Singapore', 'United Kingdom', 'United States', 'Canada', 'Australia', 'Germany', 'France', 'Italy', 'Spain', 'Netherlands', 'Turkey', 'South Africa', 'Nigeria', 'Kenya', 'Brazil', 'Mexico', 'Japan', 'South Korea', 'China', 'Thailand', 'Vietnam', 'Philippines', 'Egypt', 'Other'];

export default function Settings() {
  const [me, setMe] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ username: '', fullName: '', country: '', avatarUrl: '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [emailCode, setEmailCode] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [tfa, setTfa] = useState({ setup: null, code: '' });
  const [dis, setDis] = useState({ password: '', code: '' });
  const [busy, setBusy] = useState('');
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const [m, s, h] = await Promise.all([
        api('/auth/me'),
        api('/auth/sessions'),
        api('/auth/login-history'),
      ]);
      setMe(m);
      if (m && m.user) {
        setForm({
          username: m.user.username || '',
          fullName: m.user.full_name || '',
          country: m.user.country || '',
          avatarUrl: m.user.avatar_url || '',
        });
      }
      setSessions(s.sessions || []);
      setHistory(h.history || []);
      setErr('');
    } catch (e) { setErr(e.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveProfile = async (e) => {
    e.preventDefault();
    setBusy('profile');
    try {
      const body = {};
      if (form.username) body.username = form.username;
      body.fullName = form.fullName;
      body.country = form.country;
      body.avatarUrl = form.avatarUrl;
      await api('/auth/profile', { method: 'PATCH', body });
      toast.ok('Profile saved.');
      await load();
    } catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };

  const onAvatarFile = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast.err('Avatar must be a PNG, JPEG or WebP image.');
    if (f.size > 300 * 1024) return toast.err('Avatar image must be under 300 KB.');
    const r = new FileReader();
    r.onload = () => setForm((s) => ({ ...s, avatarUrl: String(r.result || '') }));
    r.readAsDataURL(f);
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setBusy('pw');
    try {
      await api('/auth/change-password', { method: 'POST', body: pw });
      toast.ok('Password changed. Other devices were signed out.');
      setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
      await load();
    } catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };

  const sendEmailCode = async () => {
    setBusy('emailSend');
    try { await api('/auth/verify/email/send', { method: 'POST', body: {} }); toast.ok('Verification code sent to your email.'); }
    catch (e) { toast.err(e.message); } finally { setBusy(''); }
  };
  const confirmEmail = async (e) => {
    e.preventDefault();
    setBusy('emailConfirm');
    try { await api('/auth/verify/email/confirm', { method: 'POST', body: { code: emailCode } }); toast.ok('Email verified.'); setEmailCode(''); await load(); }
    catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };
  const sendPhoneCode = async () => {
    setBusy('phoneSend');
    try { await api('/auth/verify/phone/send', { method: 'POST', body: {} }); toast.ok('OTP sent to your phone number.'); }
    catch (e) { toast.err(e.message); } finally { setBusy(''); }
  };
  const confirmPhone = async (e) => {
    e.preventDefault();
    setBusy('phoneConfirm');
    try { await api('/auth/verify/phone/confirm', { method: 'POST', body: { code: phoneCode } }); toast.ok('Phone verified.'); setPhoneCode(''); await load(); }
    catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };

  const start2fa = async () => {
    setBusy('tfaStart');
    try { const r = await api('/auth/2fa/setup', { method: 'POST', body: {} }); setTfa({ setup: r, code: '' }); }
    catch (e) { toast.err(e.message); } finally { setBusy(''); }
  };
  const enable2fa = async (e) => {
    e.preventDefault();
    setBusy('tfaEnable');
    try { await api('/auth/2fa/enable', { method: 'POST', body: { code: tfa.code } }); toast.ok('Two-factor authentication enabled.'); setTfa({ setup: null, code: '' }); await load(); }
    catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };
  const disable2fa = async (e) => {
    e.preventDefault();
    setBusy('tfaDisable');
    try { await api('/auth/2fa/disable', { method: 'POST', body: dis }); toast.ok('Two-factor authentication disabled.'); setDis({ password: '', code: '' }); await load(); }
    catch (e2) { toast.err(e2.message); } finally { setBusy(''); }
  };

  const revoke = async (id) => {
    try { await api(`/auth/sessions/${id}`, { method: 'DELETE' }); toast.ok('Session revoked.'); await load(); }
    catch (e) { toast.err(e.message); }
  };
  const logoutAll = async () => {
    if (!window.confirm('Sign out of all devices, including this one?')) return;
    try { await api('/auth/logout-all', { method: 'POST', body: {} }); window.location.href = '/login'; }
    catch (e) { toast.err(e.message); }
  };

  if (!me && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <div className="card"><Empty>{err}</Empty></div>;
  const u = me.user || {};

  return (
    <div>
      <PageHead title="Settings" sub="Profile, verification, password, two-factor authentication, devices and login history." />

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        {/* ---------------- profile ---------------- */}
        <form className="card" onSubmit={saveProfile}>
          <h3>Profile</h3>
          <div className="row" style={{ gap: 12, marginBottom: 10 }}>
            {form.avatarUrl
              ? <img src={form.avatarUrl} alt="avatar" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />
              : <div className="avatar" style={{ width: 56, height: 56 }}>{(u.username || 'U').slice(0, 1).toUpperCase()}</div>}
            <div>
              <label className="btn soft sm" style={{ cursor: 'pointer' }}>
                Upload avatar
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={onAvatarFile} style={{ display: 'none' }} />
              </label>
            </div>
          </div>
          <Field label="Username"><input value={form.username} onChange={(e) => setForm((s) => ({ ...s, username: e.target.value }))} /></Field>
          <Field label="Full name"><input value={form.fullName} onChange={(e) => setForm((s) => ({ ...s, fullName: e.target.value }))} /></Field>
          <Field label="Country">
            <input list="countries-settings" value={form.country} onChange={(e) => setForm((s) => ({ ...s, country: e.target.value }))} />
            <datalist id="countries-settings">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Avatar URL (https)"><input value={form.avatarUrl.startsWith('data:') ? '' : form.avatarUrl} placeholder="https://…" onChange={(e) => setForm((s) => ({ ...s, avatarUrl: e.target.value }))} /></Field>
          <div className="muted" style={{ fontSize: 12, margin: '8px 0' }}>Email: {u.email || '\u2014'} &middot; Phone: {u.phone || '\u2014'}</div>
          <button className="btn" disabled={busy === 'profile'}>{busy === 'profile' ? 'Saving…' : 'Save profile'}</button>
        </form>

        {/* ---------------- verification ---------------- */}
        <div className="card">
          <h3>Contact verification</h3>
          <div className="row" style={{ justifyContent: 'space-between', margin: '10px 0' }}>
            <span>Email</span>
            <Badge tone={u.email_verified ? 'ok' : 'warn'}>{u.email_verified ? 'Verified' : 'Not verified'}</Badge>
          </div>
          {!u.email_verified ? (
            <>
              <button className="btn soft sm" onClick={sendEmailCode} disabled={busy === 'emailSend'}>Send email code</button>
              <form className="row" style={{ gap: 8, marginTop: 8 }} onSubmit={confirmEmail}>
                <input value={emailCode} onChange={(e) => setEmailCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" maxLength={8} style={{ maxWidth: 150 }} />
                <button className="btn sm" disabled={busy === 'emailConfirm' || !emailCode}>Confirm</button>
              </form>
            </>
          ) : null}
          <div className="row" style={{ justifyContent: 'space-between', margin: '16px 0 10px' }}>
            <span>Phone</span>
            <Badge tone={u.phone_verified ? 'ok' : 'warn'}>{u.phone_verified ? 'Verified' : u.phone ? 'Not verified' : 'No phone on file'}</Badge>
          </div>
          {!u.phone_verified && u.phone ? (
            <>
              <button className="btn soft sm" onClick={sendPhoneCode} disabled={busy === 'phoneSend'}>Send phone OTP</button>
              <form className="row" style={{ gap: 8, marginTop: 8 }} onSubmit={confirmPhone}>
                <input value={phoneCode} onChange={(e) => setPhoneCode(e.target.value)} placeholder="OTP code" inputMode="numeric" maxLength="8" style={{ maxWidth: 150 }} />
                <button className="btn sm" disabled={busy === 'phoneConfirm' || !phoneCode}>Confirm</button>
              </form>
            </>
          ) : null}
          <Notice tone="info" style={{ marginTop: 12 }}>Add a phone number during registration or contact support to change it.</Notice>
        </div>

        {/* ---------------- password ---------------- */}
        <form className="card" onSubmit={changePassword}>
          <h3>Change password</h3>
          <Field label="Current password"><input type="password" value={pw.currentPassword} onChange={(e) => setPw((s) => ({ ...s, currentPassword: e.target.value }))} autoComplete="current-password" required /></Field>
          <Field label="New password"><input type="password" value={pw.newPassword} onChange={(e) => setPw((s) => ({ ...s, newPassword: e.target.value }))} autoComplete="new-password" required /></Field>
          <Field label="Confirm new password"><input type="password" value={pw.confirmPassword} onChange={(e) => setPw((s) => ({ ...s, confirmPassword: e.target.value }))} autoComplete="new-password" required /></Field>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>8–128 characters with at least one letter and one number. Other devices are signed out after a change.</div>
          <button className="btn" disabled={busy === 'pw'}>{busy === 'pw' ? 'Updating…' : 'Update password'}</button>
        </form>

        {/* ---------------- 2fa ---------------- */}
        <div className="card">
          <h3>Two-factor authentication</h3>
          <Badge tone={u.twofa_enabled ? 'ok' : 'warn'}>{u.twofa_enabled ? 'Enabled' : 'Disabled'}</Badge>
          {!u.twofa_enabled && !tfa.setup ? (
            <>
              <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>Protect your account with an authenticator app (TOTP).</p>
              <button className="btn" onClick={start2fa} disabled={busy === 'tfaStart'}>{busy === 'tfaStart' ? 'Preparing…' : 'Set up 2FA'}</button>
            </>
          ) : null}
          {!u.twofa_enabled && tfa.setup ? (
            <form onSubmit={enable2fa} style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 13 }}>Add this key to your authenticator app:</div>
              <div className="mono" style={{ background: '#050706', border: '1px solid var(--line)', padding: '8px 10px', borderRadius: 8, margin: '6px 0', wordBreak: 'break-all' }}>{tfa.setup.secret}</div>
              <div className="dim" style={{ fontSize: 11, wordBreak: 'break-all', marginBottom: 8 }}>{tfa.setup.otpauthUri}</div>
              <div className="row" style={{ gap: 8 }}>
                <input value={tfa.code} onChange={(e) => setTfa((s) => ({ ...s, code: e.target.value }))} placeholder="123456" inputMode="numeric" maxLength="6" style={{ maxWidth: 140 }} required />
                <button className="btn sm" disabled={busy === 'tfaEnable'}>Enable 2FA</button>
                <button type="button" className="btn soft sm" onClick={() => setTfa({ setup: null, code: '' })}>Cancel</button>
              </div>
            </form>
          ) : null}
          {u.twofa_enabled ? (
            <form onSubmit={disable2fa} style={{ marginTop: 10 }}>
              <Field label="Account password"><input type="password" value={dis.password} onChange={(e) => setDis((s) => ({ ...s, password: e.target.value }))} autoComplete="current-password" required /></Field>
              <Field label="Authenticator code"><input value={dis.code} onChange={(e) => setDis((s) => ({ ...s, code: e.target.value }))} inputMode="numeric" maxLength="6" required /></Field>
              <button className="btn soft" disabled={busy === 'tfaDisable'}>Disable 2FA</button>
            </form>
          ) : null}
        </div>
      </div>

      {/* ---------------- sessions ---------------- */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>Active sessions &amp; devices</h3>
          <button className="btn soft sm" onClick={logoutAll}>Sign out of all devices</button>
        </div>
        {sessions.filter((s) => !s.revoked_at).length === 0 ? <Empty>No active sessions recorded.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ marginTop: 8 }}>
              <thead><tr><th>Device</th><th>IP</th><th>Scope</th><th>Created</th><th>Last seen</th><th></th></tr></thead>
              <tbody>
                {sessions.filter((s) => !s.revoked_at).map((s) => (
                  <tr key={s.id}>
                    <td>{s.device || 'Unknown device'} {s.current ? <Badge tone="ok">this device</Badge> : null}</td>
                    <td className="dim">{s.ip || '\u2014'}</td>
                    <td className="dim">{s.scope || '\u2014'}</td>
                    <td className="dim">{fmtDate(s.created_at)}</td>
                    <td className="dim" title={fmtDate(s.last_seen_at)}>{timeAgo(s.last_seen_at)}</td>
                    <td>{!s.current ? <button className="btn soft sm" onClick={() => revoke(s.id)}>Revoke</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ---------------- login history ---------------- */}
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Login history</h3>
        {history.length === 0 ? <Empty>No login attempts recorded yet.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ marginTop: 8 }}>
              <thead><tr><th>When</th><th>Result</th><th>Reason</th><th>IP</th><th>Device</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="dim">{fmtDate(h.created_at)}</td>
                    <td><Badge tone={h.success ? 'ok' : 'bad'}>{h.success ? 'Success' : 'Failed'}</Badge></td>
                    <td className="dim">{h.reason || '\u2014'}</td>
                    <td className="dim">{h.ip || '\u2014'}</td>
                    <td className="dim">{h.device || '\u2014'}</td>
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
