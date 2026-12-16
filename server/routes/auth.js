'use strict';
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const trading = require('../lib/trading');
const { clean, isEmail, isPhone, rateLimit, ApiError, sha256, randHex } = require('../lib/util');

const router = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const DEV = () => !process.env.RESEND_API_KEY && !process.env.TWILIO_ACCOUNT_SID && db.getSetting('auth_dev_mode', true) !== false;

function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
}

function uniqueUsername(base) {
  let root = clean(base || 'trader', 20).replace(/[^a-zA-Z0-9_]/g, '') || 'trader';
  let name = root;
  let i = 0;
  while (db.get('SELECT id FROM users WHERE lower(username) = lower(?)', [name])) {
    i += 1;
    name = `${root}${crypto.randomInt(1000, 9999)}${i > 1 ? i : ''}`;
  }
  return name;
}

function seedWalletForNewUser(user) {
  ledger.ensureWallet(user.id, 'demo');
  ledger.ensureWallet(user.id, 'real');
  const start = Number(db.getSetting('demo_starting_balance', 10000)) || 0;
  if (start > 0) ledger.grantDemoFunds(user.id, start);
  db.run('INSERT OR IGNORE INTO user_profiles (user_id, legal_name, country) VALUES (?, ?, ?)', [user.id, user.full_name || null, user.country || null]);
}

function linkReferral(newUser, code) {
  const c = clean(code || '', 32).toUpperCase();
  if (!c) return;
  const referrer = db.get('SELECT id FROM users WHERE UPPER(referral_code) = ? AND id <> ?', [c, newUser.id]);
  if (!referrer) return;
  db.run('UPDATE users SET referred_by = ? WHERE id = ?', [referrer.id, newUser.id]);
  db.run('INSERT OR IGNORE INTO referrals (referrer_id, referee_id, code) VALUES (?, ?, ?)', [referrer.id, newUser.id, c]);
}

function loginHistory(userId, email, req, success, reason) {
  db.run('INSERT INTO login_history (user_id, email, ip, user_agent, device, success, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId || null, email || null, require('../lib/util').clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300),
      require('../lib/util').deviceLabel(req.headers['user-agent']), success ? 1 : 0, reason || null]);
}

/* ------------------------------- register ------------------------------- */
router.post('/register', h(async (req, res) => {
  if (!rateLimit(`reg:${req.ip}`, 20, 10 * 60 * 1000)) throw new ApiError(429, 'Too many registration attempts. Please try again later.');
  const b = req.body || {};
  const email = b.email ? clean(b.email, 120).toLowerCase() : null;
  const phone = b.phone ? clean(b.phone, 24) : null;
  if (!email && !phone) throw new ApiError(400, 'An email address or phone number is required.');
  if (email && !isEmail(email)) throw new ApiError(400, 'Please enter a valid email address.');
  if (phone && !isPhone(phone)) throw new ApiError(400, 'Please enter a valid phone number (digits, optional + prefix).');
  if (!validPassword(b.password)) throw new ApiError(400, 'Password must be 8–128 characters and include a letter and a number.');
  if (b.password !== b.confirmPassword) throw new ApiError(400, 'Passwords do not match.');
  if (email && db.get('SELECT id FROM users WHERE lower(email) = ?', [email])) throw new ApiError(409, 'An account with this email already exists.');
  if (phone && db.get('SELECT id FROM users WHERE phone = ?', [phone])) throw new ApiError(409, 'An account with this phone number already exists.');

  const demoType = db.get("SELECT id FROM account_types WHERE code = 'demo'");
  const username = uniqueUsername(b.username || (email ? email.split('@')[0] : 'trader'));
  const r = db.run(`INSERT INTO users (email, phone, password_hash, username, full_name, country, account_type_id, referral_code)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [email, phone, auth.hashPassword(b.password), username, clean(b.fullName || '', 100) || null, clean(b.country || '', 60) || null,
      demoType ? demoType.id : null, 'TR' + randHex(4).toUpperCase()]);
  const user = db.get('SELECT * FROM users WHERE id = ?', [r.lastInsertRowid]);
  seedWalletForNewUser(user);
  linkReferral(user, b.referralCode);

  // Verification codes (delivery via configured provider; dev code only in unconfigured dev mode)
  let devCodes = null;
  if (email) {
    const c = auth.issueCode();
    db.run('UPDATE users SET email_code_hash = ?, email_code_expires = ? WHERE id = ?', [c.hash, new Date(Date.now() + 15 * 60000).toISOString(), user.id]);
    const sent = await auth.sendEmail(email, 'Verify your TRADE RAKA email', `Your verification code is ${c.code}. It expires in 15 minutes.`);
    if (sent.dev && DEV()) devCodes = { ...(devCodes || {}), email: c.code };
  }
  if (phone) {
    const c = auth.issueCode();
    db.run('UPDATE users SET phone_code_hash = ?, phone_code_expires = ? WHERE id = ?', [c.hash, new Date(Date.now() + 15 * 60000).toISOString(), user.id]);
    const sent = await auth.sendSms(phone, `TRADE RAKA verification code: ${c.code}`);
    if (sent.dev && DEV()) devCodes = { ...(devCodes || {}), phone: c.code };
  }
  auth.notify(user.id, 'security', 'Welcome to TRADE RAKA', 'Your account has been created. Verify your email/phone and complete identity verification to unlock real-account features once licensed.');
  auth.audit(user.id, 'user.register', req, { email, phone });
  const sess = auth.createSession(user.id, req, 'user');
  auth.setSessionCookie(res, sess.token);
  res.status(201).json({ user: auth.publicUser(user), demo: trading.getAccount(user.id, 'demo'), delivery: devCodes ? 'dev' : 'provider', devCodes });
}));

/* -------------------------------- login -------------------------------- */
router.post('/login', h(async (req, res) => {
  if (!rateLimit(`login:${req.ip}`, 40, 10 * 60 * 1000)) throw new ApiError(429, 'Too many login attempts. Please wait and try again.');
  const b = req.body || {};
  const identifier = clean(b.email || b.identifier || b.phone || '', 120);
  const password = String(b.password || '');
  if (!identifier || !password) throw new ApiError(400, 'Email/phone and password are required.');
  const user = db.get('SELECT * FROM users WHERE lower(email) = lower(?) OR phone = ?', [identifier, identifier]);
  if (!user) { loginHistory(null, identifier, req, false, 'unknown_account'); throw new ApiError(401, 'Invalid credentials.'); }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) throw new ApiError(423, 'Account temporarily locked after repeated failed attempts. Try again later or reset your password.');
  if (user.status !== 'active') { loginHistory(user.id, identifier, req, false, 'suspended'); throw new ApiError(403, 'This account is suspended. Contact support.'); }
  if (!auth.verifyPassword(password, user.password_hash)) {
    const fails = (user.failed_logins || 0) + 1;
    const lock = fails >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null;
    db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [fails, lock, user.id]);
    loginHistory(user.id, identifier, req, false, 'bad_password');
    throw new ApiError(401, 'Invalid credentials.');
  }
  if (user.twofa_enabled) {
    const token = String(b.totp || b.twoFactorCode || '').trim();
    if (!auth.verifyTotp(user.twofa_secret, token)) {
      loginHistory(user.id, identifier, req, false, token ? 'bad_2fa' : '2fa_required');
      throw new ApiError(401, token ? 'Invalid two-factor authentication code.' : 'Two-factor authentication code required.', { code: '2FA_REQUIRED' });
    }
  }
  db.run('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [db.nowIso(), user.id]);
  const sess = auth.createSession(user.id, req, 'user');
  auth.setSessionCookie(res, sess.token);
  loginHistory(user.id, identifier, req, true, 'ok');
  auth.audit(user.id, 'user.login', req, {});
  auth.notify(user.id, 'security', 'New sign-in detected', `A new sign-in to your account was recorded from ${sess.device || 'an unknown device'}. If this was not you, sign out of all devices and change your password.`);
  res.json({ user: auth.publicUser(user), demo: trading.getAccount(user.id, 'demo') });
}));

router.post('/logout', h(async (req, res) => {
  if (req.session) db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [db.nowIso(), req.session.id]);
  auth.clearSessionCookie(res);
  res.json({ ok: true });
}));

router.post('/logout-all', auth.requireAuth, h(async (req, res) => {
  db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [db.nowIso(), req.user.id]);
  auth.audit(req.user.id, 'user.logout_all', req, {});
  auth.clearSessionCookie(res);
  res.json({ ok: true });
}));

router.get('/me', h(async (req, res) => {
  if (!req.user) return res.json({ user: null, isAdmin: false });
  const caps = {
    realTradingBlockReason: trading.realTradingBlockReason(req.user),
    binaryBlockReason: trading.binaryBlockReason(),
    paymentsMode: db.getSetting('payments_mode', 'sandbox'),
    realMoneyEnabled: !!db.getSetting('real_trading_enabled', false),
  };
  const kyc = db.get('SELECT status FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1', [req.user.id]);
  res.json({
    user: auth.publicUser(req.user),
    isAdmin: !!(req.session && req.session.scope === 'admin' && req.adminRole),
    adminRole: req.adminRole ? req.adminRole.code : null,
    kycStatus: kyc ? kyc.status : 'not_submitted',
    capabilities: caps,
    maintenance: db.getSetting('maintenance_notice', ''),
  });
}));

/* --------------------------- email / phone OTP --------------------------- */
router.post('/verify/email/send', auth.requireAuth, h(async (req, res) => {
  if (!req.user.email) throw new ApiError(400, 'No email address on file.');
  if (req.user.email_verified) return res.json({ ok: true, alreadyVerified: true });
  if (!rateLimit(`emailotp:${req.user.id}`, 5, 15 * 60 * 1000)) throw new ApiError(429, 'Too many codes requested. Try again later.');
  const c = auth.issueCode();
  db.run('UPDATE users SET email_code_hash = ?, email_code_expires = ? WHERE id = ?', [c.hash, new Date(Date.now() + 15 * 60000).toISOString(), req.user.id]);
  const sent = await auth.sendEmail(req.user.email, 'Your TRADE RAKA verification code', `Your verification code is ${c.code}. It expires in 15 minutes.`);
  res.json({ ok: true, delivery: sent.dev ? 'dev' : 'email', devCode: sent.dev && DEV() ? c.code : undefined });
}));

router.post('/verify/email/confirm', auth.requireAuth, h(async (req, res) => {
  const code = String((req.body || {}).code || '').trim();
  const u = req.user;
  if (!u.email_code_hash || !code || sha256(code) !== u.email_code_hash) throw new ApiError(400, 'Invalid verification code.');
  if (new Date(u.email_code_expires).getTime() < Date.now()) throw new ApiError(400, 'Verification code has expired. Request a new one.');
  db.run('UPDATE users SET email_verified = 1, email_code_hash = NULL, email_code_expires = NULL WHERE id = ?', [u.id]);
  auth.notify(u.id, 'security', 'Email verified', 'Your email address has been verified.');
  res.json({ ok: true, user: auth.publicUser(db.get('SELECT * FROM users WHERE id = ?', [u.id])) });
}));

router.post('/verify/phone/send', auth.requireAuth, h(async (req, res) => {
  if (!req.user.phone) throw new ApiError(400, 'No phone number on file.');
  if (req.user.phone_verified) return res.json({ ok: true, alreadyVerified: true });
  if (!rateLimit(`phoneotp:${req.user.id}`, 5, 15 * 60 * 1000)) throw new ApiError(429, 'Too many codes requested. Try again later.');
  const c = auth.issueCode();
  db.run('UPDATE users SET phone_code_hash = ?, phone_code_expires = ? WHERE id = ?', [c.hash, new Date(Date.now() + 15 * 60000).toISOString(), req.user.id]);
  const sent = await auth.sendSms(req.user.phone, `TRADE RAKA verification code: ${c.code}`);
  res.json({ ok: true, delivery: sent.dev ? 'dev' : 'sms', devCode: sent.dev && DEV() ? c.code : undefined });
}));

router.post('/verify/phone/confirm', auth.requireAuth, h(async (req, res) => {
  const code = String((req.body || {}).code || '').trim();
  const u = req.user;
  if (!u.phone_code_hash || !code || sha256(code) !== u.phone_code_hash) throw new ApiError(400, 'Invalid OTP code.');
  if (new Date(u.phone_code_expires).getTime() < Date.now()) throw new ApiError(400, 'OTP has expired. Request a new one.');
  db.run('UPDATE users SET phone_verified = 1, phone_code_hash = NULL, phone_code_expires = NULL WHERE id = ?', [u.id]);
  res.json({ ok: true, user: auth.publicUser(db.get('SELECT * FROM users WHERE id = ?', [u.id])) });
}));

/* --------------------------- password recovery --------------------------- */
router.post('/password/forgot', h(async (req, res) => {
  if (!rateLimit(`forgot:${req.ip}`, 10, 15 * 60 * 1000)) throw new ApiError(429, 'Too many requests. Try again later.');
  const email = clean((req.body || {}).email || '', 120).toLowerCase();
  const user = email ? db.get('SELECT * FROM users WHERE lower(email) = ?', [email]) : null;
  let devCode = undefined;
  if (user) {
    const c = auth.issueCode();
    const token = `${user.id}.${c.code}.${randHex(8)}`;
    db.run('UPDATE users SET reset_token_hash = ?, reset_code_hash = ?, reset_expires = ? WHERE id = ?',
      [sha256(token), sha256(`reset:${user.id}:${c.code}`), new Date(Date.now() + 30 * 60000).toISOString(), user.id]);
    const sent = await auth.sendEmail(email, 'Reset your TRADE RAKA password',
      `Your reset code is ${c.code}. Enter account id ${user.id} and the code in the password reset form. It expires in 30 minutes.`);
    if (sent.dev && DEV()) devCode = { userId: user.id, code: c.code };
    auth.notify(user.id, 'security', 'Password reset requested', 'A password reset was requested for your account. If this was not you, contact support immediately.');
  }
  // Always the same response shape to avoid account enumeration.
  res.json({ ok: true, message: 'If an account exists for that email, reset instructions have been sent.', devCode });
}));

router.post('/password/reset', h(async (req, res) => {
  if (!rateLimit(`reset:${req.ip}`, 15, 15 * 60 * 1000)) throw new ApiError(429, 'Too many attempts. Try again later.');
  const b = req.body || {};
  const userId = Number(b.userId);
  const code = String(b.code || '').trim();
  const password = String(b.password || '');
  if (!validPassword(password)) throw new ApiError(400, 'Password must be 8–128 characters and include a letter and a number.');
  if (password !== String(b.confirmPassword || '')) throw new ApiError(400, 'Passwords do not match.');
  const user = db.get('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user || !user.reset_token_hash || !user.reset_expires || new Date(user.reset_expires).getTime() < Date.now() || !/^\d{6}$/.test(code)) {
    throw new ApiError(400, 'Reset code is invalid or has expired.');
  }
  // token was stored hashed from userId.code.random; verify the code portion by recomputing is impossible (random unknown),
  // so we store an additional deterministic hash of userId:code for verification.
  const codeHash = sha256(`reset:${userId}:${code}`);
  const valid = user.reset_code_hash ? user.reset_code_hash === codeHash : false;
  if (!valid) throw new ApiError(400, 'Reset code is invalid or has expired.');
  db.run('UPDATE users SET password_hash = ?, reset_token_hash = NULL, reset_code_hash = NULL, reset_expires = NULL, failed_logins = 0, locked_until = NULL WHERE id = ?',
    [auth.hashPassword(password), user.id]);
  db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [db.nowIso(), user.id]);
  auth.audit(user.id, 'user.password_reset', req, {});
  auth.notify(user.id, 'security', 'Password changed', 'Your password was reset. All previous sessions were signed out.');
  res.json({ ok: true });
}));

/* ----------------------------- two-factor auth ----------------------------- */
router.post('/2fa/setup', auth.requireAuth, h(async (req, res) => {
  if (req.user.twofa_enabled) throw new ApiError(400, 'Two-factor authentication is already enabled. Disable it first to re-enroll.');
  const secret = auth.generateTotpSecret();
  db.run('UPDATE users SET twofa_secret = ?, twofa_enabled = 0 WHERE id = ?', [secret, req.user.id]);
  res.json({ secret, otpauthUri: auth.otpauthUri(req.user.email || req.user.username, secret) });
}));

router.post('/2fa/enable', auth.requireAuth, h(async (req, res) => {
  const u = req.user;
  if (u.twofa_enabled) return res.json({ ok: true });
  if (!u.twofa_secret) throw new ApiError(400, 'Start 2FA setup first.');
  if (!auth.verifyTotp(u.twofa_secret, (req.body || {}).code)) throw new ApiError(400, 'Invalid authenticator code.');
  db.run('UPDATE users SET twofa_enabled = 1 WHERE id = ?', [u.id]);
  auth.notify(u.id, 'security', 'Two-factor authentication enabled', 'Two-factor authentication is now active for your account.');
  auth.audit(u.id, 'user.2fa_enable', req, {});
  res.json({ ok: true });
}));

router.post('/2fa/disable', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  if (!req.user.twofa_enabled) return res.json({ ok: true });
  if (!auth.verifyPassword(String(b.password || ''), req.user.password_hash)) throw new ApiError(400, 'Password is incorrect.');
  if (!auth.verifyTotp(req.user.twofa_secret, b.code)) throw new ApiError(400, 'Invalid authenticator code.');
  db.run('UPDATE users SET twofa_enabled = 0, twofa_secret = NULL WHERE id = ?', [req.user.id]);
  auth.notify(req.user.id, 'security', 'Two-factor authentication disabled', 'Two-factor authentication was disabled for your account.');
  auth.audit(req.user.id, 'user.2fa_disable', req, {});
  res.json({ ok: true });
}));

/* -------------------------- sessions & login history -------------------------- */
router.get('/sessions', auth.requireAuth, h(async (req, res) => {
  const rows = db.all('SELECT id, scope, device, ip, created_at, last_seen_at, expires_at, revoked_at FROM sessions WHERE user_id = ? ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ sessions: rows.map((s) => ({ ...s, current: req.session && s.id === req.session.id })) });
}));

router.delete('/sessions/:id', auth.requireAuth, h(async (req, res) => {
  db.run('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?', [db.nowIso(), Number(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

router.get('/login-history', auth.requireAuth, h(async (req, res) => {
  res.json({ history: db.all('SELECT id, ip, device, success, reason, created_at FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 40', [req.user.id]) });
}));

/* ------------------------------- profile ------------------------------- */
router.patch('/profile', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  const updates = {};
  if (b.username !== undefined) {
    const un = clean(b.username, 24).replace(/[^a-zA-Z0-9_]/g, '');
    if (un.length < 3) throw new ApiError(400, 'Username must be at least 3 characters (letters, numbers, underscore).');
    if (db.get('SELECT id FROM users WHERE lower(username) = lower(?) AND id <> ?', [un, req.user.id])) throw new ApiError(409, 'Username is already taken.');
    updates.username = un;
  }
  if (b.fullName !== undefined) updates.full_name = clean(b.fullName, 100);
  if (b.country !== undefined) updates.country = clean(b.country, 60);
  if (b.avatarUrl !== undefined) {
    const url = String(b.avatarUrl || '');
    if (url && !/^https?:\/\//i.test(url) && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) throw new ApiError(400, 'Avatar must be an https URL or a png/jpeg/webp image.');
    if (url.length > 400000) throw new ApiError(400, 'Avatar image too large.');
    updates.avatar_url = url || null;
  }
  for (const k of Object.keys(updates)) db.run(`UPDATE users SET ${k} = ? WHERE id = ?`, [updates[k], req.user.id]);
  if (updates.full_name || updates.country) {
    db.run('UPDATE user_profiles SET legal_name = COALESCE(legal_name, ?), country = COALESCE(country, ?) WHERE user_id = ?', [updates.full_name || null, updates.country || null, req.user.id]);
  }
  res.json({ user: auth.publicUser(db.get('SELECT * FROM users WHERE id = ?', [req.user.id])) });
}));

router.post('/change-password', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  if (!auth.verifyPassword(String(b.currentPassword || ''), req.user.password_hash)) throw new ApiError(400, 'Current password is incorrect.');
  if (!validPassword(b.newPassword)) throw new ApiError(400, 'New password must be 8–128 characters and include a letter and a number.');
  if (b.newPassword !== b.confirmPassword) throw new ApiError(400, 'New passwords do not match.');
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [auth.hashPassword(b.newPassword), req.user.id]);
  db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL', [db.nowIso(), req.user.id, req.session.id]);
  auth.notify(req.user.id, 'security', 'Password changed', 'Your password was changed and other devices were signed out.');
  auth.audit(req.user.id, 'user.password_change', req, {});
  res.json({ ok: true });
}));

/* --------------------- account recovery via email code --------------------- */
router.post('/recover/unlock', h(async (req, res) => {
  const email = clean((req.body || {}).email || '', 120).toLowerCase();
  const user = email ? db.get('SELECT * FROM users WHERE lower(email) = ?', [email]) : null;
  let devCode = undefined;
  if (user) {
    const c = auth.issueCode();
    db.run('UPDATE users SET reset_code_hash = ?, reset_expires = ? WHERE id = ?', [sha256(`unlock:${user.id}:${c.code}`), new Date(Date.now() + 30 * 60000).toISOString(), user.id]);
    const sent = await auth.sendEmail(email, 'Unlock your TRADE RAKA account', `Account recovery code: ${c.code} (account id ${user.id}). Expires in 30 minutes.`);
    if (sent.dev && DEV()) devCode = { userId: user.id, code: c.code };
  }
  res.json({ ok: true, message: 'If the account exists, a recovery code has been sent.', devCode });
}));

router.post('/recover/unlock/confirm', h(async (req, res) => {
  const b = req.body || {};
  const user = db.get('SELECT * FROM users WHERE id = ?', [Number(b.userId)]);
  const code = String(b.code || '').trim();
  if (!user || !user.reset_code_hash || !user.reset_expires || new Date(user.reset_expires).getTime() < Date.now()
    || sha256(`unlock:${user.id}:${code}`) !== user.reset_code_hash) throw new ApiError(400, 'Recovery code is invalid or expired.');
  db.run('UPDATE users SET failed_logins = 0, locked_until = NULL, reset_code_hash = NULL, reset_expires = NULL WHERE id = ?', [user.id]);
  auth.audit(user.id, 'user.unlock', req, {});
  res.json({ ok: true });
}));

/* ------------------------- Google login (when configured) ------------------------- */
function googleConfigured() { return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET); }
router.get('/google', (req, res) => {
  if (!googleConfigured()) throw new ApiError(501, 'Google login is not configured by the operator (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).');
  const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
  const state = randHex(16);
  res.setHeader('Set-Cookie', `tr_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  res.redirect(url.toString());
});
router.get('/google/callback', h(async (req, res) => {
  if (!googleConfigured()) throw new ApiError(501, 'Google login is not configured.');
  const state = auth.parseCookies(req).tr_oauth_state;
  if (!state || state !== req.query.state) throw new ApiError(400, 'Invalid OAuth state.');
  const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: String(req.query.code || ''), client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  if (!tokenResp.ok) throw new ApiError(400, 'Google token exchange failed.');
  const { access_token } = await tokenResp.json();
  const infoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${access_token}` } });
  if (!infoResp.ok) throw new ApiError(400, 'Could not read Google profile.');
  const info = await infoResp.json();
  const email = clean(info.email || '', 120).toLowerCase();
  if (!email || !info.email_verified) throw new ApiError(400, 'Google account email is not verified.');
  let user = db.get('SELECT * FROM users WHERE lower(email) = ?', [email]);
  if (!user) {
    const demoType = db.get("SELECT id FROM account_types WHERE code = 'demo'");
    const r = db.run(`INSERT INTO users (email, email_verified, password_hash, username, full_name, avatar_url, account_type_id, referral_code)
                      VALUES (?, 1, ?, ?, ?, ?, ?, ?)`,
      [email, auth.hashPassword(randHex(24)), uniqueUsername(email.split('@')[0]), clean(info.name || '', 100), /^https?:/.test(info.picture || '') ? info.picture : null, demoType ? demoType.id : null, 'TR' + randHex(4).toUpperCase()]);
    user = db.get('SELECT * FROM users WHERE id = ?', [r.lastInsertRowid]);
    seedWalletForNewUser(user);
    auth.audit(user.id, 'user.register_google', req, {});
  }
  if (user.status !== 'active') throw new ApiError(403, 'Account suspended.');
  const sess = auth.createSession(user.id, req, 'user');
  auth.setSessionCookie(res, sess.token);
  loginHistory(user.id, email, req, true, 'google');
  res.redirect('/dashboard');
}));

module.exports = router;
