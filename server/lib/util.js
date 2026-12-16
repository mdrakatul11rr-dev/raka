'use strict';
const crypto = require('crypto');

function round(n, dp = 2) {
  const f = Math.pow(10, dp);
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}
function round8(n) { return Math.round((Number(n) + Number.EPSILON) * 1e8) / 1e8; }

function randHex(bytes = 8) { return crypto.randomBytes(bytes).toString('hex'); }

function ref(prefix) {
  const d = new Date();
  const stamp = d.getUTCFullYear().toString().slice(2) + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

function isEmail(s) { return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s.trim()); }
function isPhone(s) { return typeof s === 'string' && /^\+?[0-9\s\-()]{7,20}$/.test(s.trim()); }

function clean(s, max = 200) {
  if (s === undefined || s === null) return null;
  const out = String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  return out ? out.slice(0, max) : null;
}
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : NaN; }

function deviceLabel(ua) {
  const s = String(ua || '');
  let os = 'Unknown OS';
  if (/Windows/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iOS/i.test(s)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  let br = 'Unknown browser';
  if (/Edg\//i.test(s)) br = 'Edge';
  else if (/Chrome\//i.test(s)) br = 'Chrome';
  else if (/Firefox\//i.test(s)) br = 'Firefox';
  else if (/Safari\//i.test(s)) br = 'Safari';
  else if (/curl|node|undici/i.test(s)) br = 'API client';
  return `${br} on ${os}`;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || null;
}

/** Simple in-memory bucket rate limiter. */
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.reset) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.count += 1;
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
  }
  return b.count <= max;
}

class ApiError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}

module.exports = { round, round8, randHex, ref, sha256, isEmail, isPhone, clean, num, deviceLabel, clientIp, rateLimit, ApiError };
