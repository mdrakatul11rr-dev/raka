'use strict';
const crypto = require('crypto');
const db = require('../db');
const { sha256, randHex, deviceLabel, clientIp } = require('./util');

const SESSION_DAYS = 14;
const COOKIE = 'tr_session';

/* ------------------------------ passwords ------------------------------ */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('hex')}$${derived.toString('hex')}`;
}
function verifyPassword(password, stored) {
  try {
    const [scheme, n, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const derived = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64, { N: Number(n), r: 8, p: 1 });
    const expected = Buffer.from(hashHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch (_) { return false; }
}

/* -------------------------------- TOTP -------------------------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$/, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function totpCode(secret, counter) {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}
function verifyTotp(secret, token, window = 1) {
  if (!secret || !/^\d{6}$/.test(String(token || '').trim())) return false;
  const t = Math.floor(Date.now() / 30000);
  for (let i = -window; i <= window; i++) {
    if (totpCode(secret, t + i) === String(token).trim()) return true;
  }
  return false;
}
function otpauthUri(email, secret) {
  return `otpauth://totp/TRADE%20RAKA:${encodeURIComponent(email || 'account')}?secret=${secret}&issuer=TRADE%20RAKA&algorithm=SHA1&digits=6&period=30`;
}

/* ------------------------------ sessions ------------------------------ */
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function createSession(userId, req, scope = 'user') {
  const token = randHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  db.run(`INSERT INTO sessions (user_id, token_hash, scope, device, ip, user_agent, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, sha256(token), scope, deviceLabel(req.headers['user-agent']), clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300), expires]);
  return { token, expires };
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${process.env.COOKIE_SECURE === 'false' ? '' : '; Secure'}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function tokenFromRequest(req) {
  const auth = req.headers.authorization;
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return parseCookies(req)[COOKIE] || null;
}

/** Resolves the session (if any) onto req.user / req.session. Does not reject. */
function attachSession(req, res, next) {
  req.user = null; req.session = null; req.adminRole = null;
  const token = tokenFromRequest(req);
  if (!token) return next();
  const sess = db.get('SELECT * FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!sess || sess.revoked_at || new Date(sess.expires_at).getTime() < Date.now()) return next();
  const user = db.get('SELECT * FROM users WHERE id = ?', [sess.user_id]);
  if (!user || user.status === 'suspended' || user.status === 'closed') return next();
  if (!sess.last_seen_at || Date.now() - new Date(sess.last_seen_at).getTime() > 300000) {
    db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [db.nowIso(), sess.id]);
  }
  req.user = user;
  req.session = sess;
  if (sess.scope === 'admin') {
    const admin = db.get('SELECT * FROM admin_users WHERE user_id = ? AND is_active = 1', [user.id]);
    if (admin) {
      req.adminRole = db.get('SELECT * FROM admin_roles WHERE code = ?', [admin.role]);
      req.admin = admin;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (!req.session || req.session.scope !== 'user') return res.status(401).json({ error: 'A user session is required' });
  next();
}

function adminCan(req, permission) {
  if (!req.adminRole) return false;
  try {
    const perms = JSON.parse(req.adminRole.permissions_json || '[]');
    return perms.includes('*') || perms.includes(permission);
  } catch (_) { return false; }
}

function requireAdmin(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!req.session || req.session.scope !== 'admin' || !req.adminRole) {
      return res.status(403).json({ error: 'Administrator session required (MFA verified)' });
    }
    if (permission && !adminCan(req, permission)) return res.status(403).json({ error: 'Insufficient admin permission: ' + permission });
    next();
  };
}

/* ------------------------- verification codes ------------------------- */
function issueCode() {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  return { code, hash: sha256(code) };
}

/* ------------------------------ mail/sms ------------------------------ */
async function sendEmail(to, subject, text, html) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || 'TRADE RAKA <noreply@traderaka.app>';
  if (!key) {
    console.log(`[email:dev] to=${to} subject=${subject} :: ${text}`);
    return { delivered: false, provider: 'none', dev: true };
  }
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html: html || `<pre>${text}</pre>` }),
    });
    if (!resp.ok) throw new Error('resend status ' + resp.status);
    return { delivered: true, provider: 'resend' };
  } catch (err) {
    console.error('[email] send failed:', err.message);
    return { delivered: false, provider: 'resend', error: err.message };
  }
}

async function sendSms(to, text) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) {
    console.log(`[sms:dev] to=${to} :: ${text}`);
    return { delivered: false, provider: 'none', dev: true };
  }
  try {
    const body = new URLSearchParams({ To: to, From: from, Body: text });
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!resp.ok) throw new Error('twilio status ' + resp.status);
    return { delivered: true, provider: 'twilio' };
  } catch (err) {
    console.error('[sms] send failed:', err.message);
    return { delivered: false, provider: 'twilio', error: err.message };
  }
}

function audit(userId, action, req, detail = {}) {
  try {
    db.run('INSERT INTO audit_logs (user_id, action, ip, detail_json) VALUES (?, ?, ?, ?)',
      [userId || null, action, req ? clientIp(req) : null, JSON.stringify(detail || {})]);
  } catch (_) { /* ignore audit failure */ }
}

function notify(userId, type, title, body) {
  db.run('INSERT INTO notifications (user_id, type, title, body) VALUES (?, ?, ?, ?)', [userId, type, title, body || null]);
}

function publicUser(u) {
  if (!u) return null;
  const at = u.account_type_id ? db.get('SELECT code, name FROM account_types WHERE id = ?', [u.account_type_id]) : null;
  return {
    id: u.id, email: u.email, phone: u.phone, emailVerified: !!u.email_verified, phoneVerified: !!u.phone_verified,
    username: u.username, fullName: u.full_name, country: u.country, avatarUrl: u.avatar_url,
    accountType: at ? at.code : 'demo', accountTypeName: at ? at.name : 'Demo Account',
    status: u.status, referralCode: u.referral_code, referredBy: u.referred_by, vipTier: u.vip_tier,
    twoFactorEnabled: !!u.twofa_enabled, createdAt: u.created_at, lastLoginAt: u.last_login_at,
  };
}

module.exports = {
  hashPassword, verifyPassword, generateTotpSecret, verifyTotp, otpauthUri, totpCode,
  createSession, setSessionCookie, clearSessionCookie, attachSession, requireAuth, requireAdmin, adminCan,
  issueCode, sendEmail, sendSms, audit, notify, publicUser, parseCookies, sha256,
};
