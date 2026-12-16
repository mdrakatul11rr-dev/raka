'use strict';
/**
 * TRADE RAKA — administrator API.
 * Admin sessions are separate from user sessions and require an administrator
 * account with role-based permissions. 2FA is strongly recommended and enforced
 * for financial actions when the admin has 2FA enabled.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const trading = require('../lib/trading');
const market = require('../lib/market');
const finance = require('./finance');
const { clean, round, num, rateLimit, ApiError, clientIp } = require('../lib/util');

const router = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function logAdmin(req, action, target, detail) {
  db.run('INSERT INTO admin_logs (admin_user_id, action, target, detail_json, ip) VALUES (?, ?, ?, ?, ?)',
    [req.user ? req.user.id : null, action, target || null, JSON.stringify(detail || {}), clientIp(req)]);
}

/* --------------------------------- admin login --------------------------------- */
router.post('/login', h(async (req, res) => {
  const { email, password, totp } = req.body || {};
  const em = clean(email, 160).toLowerCase();
  if (!rateLimit(`adminlogin:${clientIp(req)}:${em}`, 8, 15 * 60 * 1000)) throw new ApiError(429, 'Too many administrator login attempts. Try again later.');
  const user = db.get('SELECT * FROM users WHERE email = ?', [em]);
  const generic = 'Invalid credentials.';
  if (!user || !auth.verifyPassword(String(password || ''), user.password_hash)) {
    db.run('INSERT INTO login_history (user_id, email, ip, user_agent, device, success, reason) VALUES (?, ?, ?, ?, ?, 0, ?)',
      [user ? user.id : null, em, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300), 'unknown', 'admin_bad_credentials']);
    throw new ApiError(401, generic);
  }
  const admin = db.get('SELECT * FROM admin_users WHERE user_id = ? AND is_active = 1', [user.id]);
  if (!admin) throw new ApiError(403, 'This account is not an active administrator.');
  if (user.status !== 'active') throw new ApiError(403, 'Administrator account is suspended.');
  if (user.twofa_enabled) {
    if (!totp) throw new ApiError(401, 'Two-factor code required.', { totpRequired: true });
    if (!auth.verifyTotp(user.twofa_secret, String(totp).replace(/\s+/g, ''))) throw new ApiError(401, 'Invalid two-factor code.', { totpRequired: true });
  }
  const { token, expires } = auth.createSession(user.id, req, 'admin');
  auth.setSessionCookie(res, token, expires);
  db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [db.nowIso(), user.id]);
  db.run('UPDATE admin_users SET last_login_at = ? WHERE id = ?', [db.nowIso(), admin.id]);
  db.run('INSERT INTO login_history (user_id, email, ip, user_agent, device, success, reason) VALUES (?, ?, ?, ?, ?, 1, ?)',
    [user.id, em, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300), 'admin', 'admin_login']);
  logAdmin(req, 'admin.login', `user:${user.id}`, {});
  res.json({ ok: true, admin: { role: admin.role, email: user.email, twofaEnabled: !!user.twofa_enabled } });
}));

router.get('/me', (req, res) => {
  if (req.session && req.session.scope === 'admin' && req.adminRole) {
    return res.json({ admin: { email: req.user.email, role: req.adminRole.code, roleName: req.adminRole.name, permissions: JSON.parse(req.adminRole.permissions_json || '[]'), twofaEnabled: !!req.user.twofa_enabled } });
  }
  res.status(401).json({ error: 'Administrator session required.' });
});

/* ----------------------------------- dashboard ----------------------------------- */
router.get('/dashboard', auth.requireAdmin('dashboard.view'), h(async (req, res) => {
  const users = db.get('SELECT COUNT(*) AS total, SUM(status = \'active\') AS active FROM users');
  const verified = db.get("SELECT COUNT(*) AS c FROM kyc_verifications WHERE status = 'approved'");
  const pendingKyc = db.get("SELECT COUNT(*) AS c FROM kyc_verifications WHERE status = 'pending'");
  const dep = db.get("SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS gross, COALESCE(SUM(fee_amount),0) AS fees, COALESCE(SUM(net_amount),0) AS net FROM deposits WHERE status = 'completed'");
  const depPending = db.get("SELECT COUNT(*) AS c FROM deposits WHERE status = 'pending'");
  const wd = db.get("SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS gross, COALESCE(SUM(fee_amount),0) AS fees, COALESCE(SUM(net_amount),0) AS net FROM withdrawals WHERE status = 'paid'");
  const wdPending = db.get("SELECT COUNT(*) AS c FROM withdrawals WHERE status IN ('pending','approved')");
  const vol = db.get('SELECT COALESCE(SUM(qty * entry_price),0) AS notional, COUNT(*) AS trades FROM trades');
  const clientFunds = ledger.totalByAccountPrefix('client');
  const platformAccounts = db.all("SELECT account_code, COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END),0) AS balance FROM ledger_entries GROUP BY account_code HAVING account_code LIKE 'platform:%'");
  const feeLedger = db.get('SELECT COALESCE(SUM(fee_amount),0) AS total FROM fees_ledger');
  const revenueAccounts = platformAccounts.filter((a) => /platform:(fee_revenue|trading_revenue|commission)/.test(a.account_code)).reduce((s, a) => s + a.balance, 0);
  const pendingTickets = db.get("SELECT COUNT(*) AS c FROM support_tickets WHERE status IN ('open','pending')");
  res.json({
    users: { total: users.total || 0, active: users.active || 0, verified: verified.c || 0, pendingKyc: pendingKyc.c || 0 },
    deposits: { ...dep, pending: depPending.c },
    withdrawals: { ...wd, pending: wdPending.c },
    trading: { volume: round(vol.notional), trades: vol.trades },
    revenue: { totalFees: round(feeLedger.total), platformRevenue: round(revenueAccounts) },
    ledger: {
      clientFunds: round(clientFunds),
      platformAccounts: platformAccounts.map((a) => ({ account: a.account_code, balance: round(a.balance) })),
      feesInLedger: round(feeLedger.total),
      note: 'Customer deposits and reserved funds sit in client-funds liabilities; only fee/commission accounts are platform revenue.',
    },
    support: { pendingTickets: pendingTickets.c },
    provider: market.providerInfo(),
    gating: { realTradingEnabled: !!db.getSetting('real_trading_enabled', false), binaryEnabled: !!db.getSetting('binary_options_enabled', false), paymentsMode: db.getSetting('payments_mode', 'sandbox') },
  });
}));

/* ------------------------------------ users ------------------------------------ */
router.get('/users', auth.requireAdmin('users.view'), h(async (req, res) => {
  const q = clean(req.query.q || '', 80);
  const status = clean(req.query.status || '', 20);
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const where = [];
  const params = [];
  if (q) { where.push('(u.email LIKE ? OR u.username LIKE ? OR u.full_name LIKE ? OR u.phone LIKE ? OR u.referral_code LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  if (status) { where.push('u.status = ?'); params.push(status); }
  const sql = `SELECT u.id, u.email, u.phone, u.username, u.full_name, u.country, u.status, u.email_verified, u.phone_verified,
       u.twofa_enabled, u.referral_code, u.vip_tier, u.created_at, u.last_login_at, at.name AS account_type,
       (SELECT status FROM kyc_verifications k WHERE k.user_id = u.id ORDER BY k.id DESC LIMIT 1) AS kyc_status
       FROM users u LEFT JOIN account_types at ON at.id = u.account_type_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.id DESC LIMIT ?`;
  params.push(limit);
  const users = db.all(sql, params);
  res.json({ users, count: users.length });
}));

router.get('/users/:id', auth.requireAdmin('users.view'), h(async (req, res) => {
  const u = db.get(`SELECT u.*, at.name AS account_type FROM users u LEFT JOIN account_types at ON at.id = u.account_type_id WHERE u.id = ?`, [Number(req.params.id)]);
  if (!u) throw new ApiError(404, 'User not found.');
  const { password_hash, twofa_secret, ...safe } = u;
  res.json({
    user: safe,
    profile: db.get('SELECT * FROM user_profiles WHERE user_id = ?', [u.id]),
    wallets: db.all('SELECT * FROM wallets WHERE user_id = ?', [u.id]).map((w) => ({ ...w, available: round(w.available), reserved: round(w.reserved), pending_withdrawal: round(w.pending_withdrawal) })),
    kyc: db.all('SELECT id, legal_name, country, doc_type, status, submitted_at, reviewed_at, review_note, reviewer FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 5', [u.id]),
    deposits: db.all('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC LIMIT 20', [u.id]),
    withdrawals: db.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 20', [u.id]),
    recentLedger: db.all('SELECT * FROM ledger_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 20', [u.id]),
    loginHistory: db.all('SELECT * FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 20', [u.id]),
    stats: trading.userStats(u.id),
    adminRole: db.get('SELECT role, is_active FROM admin_users WHERE user_id = ?', [u.id]) || null,
  });
}));

router.post('/users/:id/status', auth.requireAdmin('users.manage'), h(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const status = ['active', 'suspended', 'restricted'].includes(b.status) ? b.status : null;
  if (!status) throw new ApiError(400, 'Invalid status.');
  const target = db.get('SELECT * FROM users WHERE id = ?', [id]);
  if (!target) throw new ApiError(404, 'User not found.');
  if (target.id === req.user.id) throw new ApiError(400, 'You cannot change your own account status.');
  const reason = clean(b.reason, 300) || 'Administrative action';
  db.run('UPDATE users SET status = ? WHERE id = ?', [status, id]);
  if (status === 'suspended') db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [db.nowIso(), id]);
  auth.notify(id, 'security', 'Account status changed', `Your account status is now "${status}". Reason: ${reason}`);
  logAdmin(req, 'user.status', `user:${id}`, { status, reason });
  res.json({ ok: true });
}));

/* ------------------------------------- KYC ------------------------------------- */
router.get('/kyc', auth.requireAdmin('users.view'), h(async (req, res) => {
  const status = clean(req.query.status || 'pending', 20);
  const rows = db.all(`SELECT k.*, u.email, u.username FROM kyc_verifications k JOIN users u ON u.id = k.user_id
                       ${status === 'all' ? '' : "WHERE k.status = ?"} ORDER BY k.id DESC LIMIT 100`, status === 'all' ? [] : [status]);
  res.json({
    items: rows.map((k) => ({
      id: k.id, userId: k.user_id, email: k.email, username: k.username, legalName: k.legal_name, dateOfBirth: k.date_of_birth,
      country: k.country, address: k.address, city: k.city, postalCode: k.postal_code, docType: k.doc_type,
      docNumberLast4: k.doc_number_last4, docExpiry: k.doc_expiry, status: k.status, reviewer: k.reviewer,
      reviewNote: k.review_note, submittedAt: k.submitted_at, reviewedAt: k.reviewed_at,
      hasDoc: !!k.doc_file, hasSelfie: !!k.selfie_file, hasPoa: !!k.poa_file,
    })),
  });
}));

router.get('/kyc/:id/document/:kind', auth.requireAdmin('users.view'), h(async (req, res) => {
  const k = db.get('SELECT * FROM kyc_verifications WHERE id = ?', [Number(req.params.id)]);
  if (!k) throw new ApiError(404, 'KYC record not found.');
  const fileMap = { doc: k.doc_file, selfie: k.selfie_file, poa: k.poa_file };
  const stored = fileMap[req.params.kind];
  if (!stored) throw new ApiError(404, 'Document not found.');
  const base = path.join(process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data'), 'kyc');
  const abs = path.resolve(base, stored);
  if (!abs.startsWith(path.resolve(base))) throw new ApiError(403, 'Invalid path.');
  if (!fs.existsSync(abs)) throw new ApiError(404, 'Stored file missing.');
  logAdmin(req, 'kyc.document_viewed', `kyc:${k.id}`, { kind: req.params.kind, user: k.user_id });
  res.sendFile(abs);
}));

router.post('/kyc/:id/status', auth.requireAdmin('kyc.review'), h(async (req, res) => {
  const k = db.get('SELECT * FROM kyc_verifications WHERE id = ?', [Number(req.params.id)]);
  if (!k) throw new ApiError(404, 'KYC record not found.');
  const status = ['approved', 'rejected', 'expired'].includes((req.body || {}).status) ? req.body.status : null;
  if (!status) throw new ApiError(400, 'Status must be approved, rejected or expired.');
  const note = clean((req.body || {}).note, 400) || null;
  if (status !== 'approved' && !note) throw new ApiError(400, 'A review note is required when rejecting or expiring a verification.');
  const now = db.nowIso();
  db.run('UPDATE kyc_verifications SET status = ?, reviewer = ?, review_note = ?, reviewed_at = ? WHERE id = ?',
    [status, `${req.user.full_name || req.user.email} (admin #${req.user.id})`, note, now, k.id]);
  if (status === 'approved') {
    db.run("UPDATE user_profiles SET kyc_status = 'approved', kyc_reviewed_at = ?, kyc_reviewer = ?, kyc_note = ? WHERE user_id = ?", [now, req.user.email, note, k.user_id]);
    if (k.legal_name) db.run('UPDATE users SET full_name = ? WHERE id = ?', [k.legal_name, k.user_id]);
  } else {
    db.run('UPDATE user_profiles SET kyc_status = ?, kyc_reviewed_at = ?, kyc_reviewer = ?, kyc_note = ? WHERE user_id = ?', [status, now, req.user.email, note, k.user_id]);
  }
  auth.notify(k.user_id, 'kyc', `Identity verification ${status}`, status === 'approved' ? 'Your identity verification has been approved.' : `Your identity verification requires attention: ${note}`);
  auth.sendEmail(db.get('SELECT email FROM users WHERE id = ?', [k.user_id]).email, `TRADE RAKA verification ${status}`, `Your KYC verification status is now: ${status}. ${note || ''}`);
  auth.audit(k.user_id, 'kyc.reviewed', req, { by: req.user.id, status, note });
  logAdmin(req, 'kyc.review', `kyc:${k.id}`, { user: k.user_id, status, note });
  res.json({ ok: true });
}));

/* ------------------------------ deposits / withdrawals ------------------------------ */
router.get('/deposits', auth.requireAdmin('deposits.review'), h(async (req, res) => {
  const status = clean(req.query.status || '', 20);
  const rows = db.all(`SELECT d.*, u.email, u.username FROM deposits d JOIN users u ON u.id = d.user_id
                       ${status ? 'WHERE d.status = ?' : ''} ORDER BY d.id DESC LIMIT 200`, status ? [status] : []);
  res.json({ deposits: rows });
}));

router.post('/deposits/:id/approve', auth.requireAdmin('deposits.review'), h(async (req, res) => {
  const dep = db.get('SELECT * FROM deposits WHERE id = ?', [Number(req.params.id)]);
  if (!dep) throw new ApiError(404, 'Deposit not found.');
  const note = clean((req.body || {}).note, 300) || 'Verified by finance team';
  const updated = finance.settleDeposit(dep, clean((req.body || {}).providerRef, 120) || null, note);
  logAdmin(req, 'deposit.approve', `deposit:${dep.id}`, { ref: dep.ref, amount: dep.amount });
  res.json({ deposit: updated });
}));

router.post('/deposits/:id/reject', auth.requireAdmin('deposits.review'), h(async (req, res) => {
  const reason = clean((req.body || {}).reason, 300);
  if (!reason) throw new ApiError(400, 'A rejection reason is required.');
  const updated = finance.rejectDeposit(Number(req.params.id), req.user.id, reason);
  logAdmin(req, 'deposit.reject', `deposit:${Number(req.params.id)}`, { reason });
  res.json({ deposit: updated });
}));

router.get('/withdrawals', auth.requireAdmin('withdrawals.review'), h(async (req, res) => {
  const status = clean(req.query.status || '', 20);
  const rows = db.all(`SELECT w.*, u.email, u.username FROM withdrawals w JOIN users u ON u.id = w.user_id
                       ${status ? 'WHERE w.status = ?' : ''} ORDER BY w.id DESC LIMIT 200`, status ? [status] : []);
  res.json({ withdrawals: rows.map((w) => ({ ...w, destination: JSON.parse(w.destination_json || '{}') })) });
}));

router.post('/withdrawals/:id/approve', auth.requireAdmin('withdrawals.review'), h(async (req, res) => {
  const w = db.get('SELECT * FROM withdrawals WHERE id = ?', [Number(req.params.id)]);
  if (!w) throw new ApiError(404, 'Withdrawal not found.');
  const paidRef = clean((req.body || {}).paidRef, 120);
  if (!paidRef) throw new ApiError(400, 'Enter the payout reference from the payment channel before marking as paid.');
  const updated = finance.markWithdrawalPaid(w.id, req.user.id, paidRef, clean((req.body || {}).note, 300) || null);
  logAdmin(req, 'withdrawal.paid', `withdrawal:${w.id}`, { ref: w.ref, net: w.net_amount, paidRef });
  res.json({ withdrawal: updated });
}));

router.post('/withdrawals/:id/reject', auth.requireAdmin('withdrawals.review'), h(async (req, res) => {
  const reason = clean((req.body || {}).reason, 300);
  if (!reason) throw new ApiError(400, 'A rejection reason is required.');
  const updated = finance.rejectWithdrawal(Number(req.params.id), req.user.id, reason);
  logAdmin(req, 'withdrawal.reject', `withdrawal:${Number(req.params.id)}`, { reason });
  res.json({ withdrawal: updated });
}));

/* ---------------------------------- fee management ---------------------------------- */
router.get('/fees', auth.requireAdmin('fees.manage'), h(async (req, res) => {
  res.json({ fees: db.all('SELECT * FROM fees ORDER BY scope, code, method'), ledger: db.all('SELECT fee_code, method, COUNT(*) AS count, COALESCE(SUM(base_amount),0) AS base, COALESCE(SUM(fee_amount),0) AS collected FROM fees_ledger GROUP BY fee_code, method') });
}));

router.put('/fees/:id', auth.requireAdmin('fees.manage'), h(async (req, res) => {
  const fee = db.get('SELECT * FROM fees WHERE id = ?', [Number(req.params.id)]);
  if (!fee) throw new ApiError(404, 'Fee configuration not found.');
  const b = req.body || {};
  const pct = b.pct === undefined ? fee.pct : num(b.pct);
  const fixed = b.fixed === undefined ? fee.fixed : num(b.fixed);
  const active = b.is_active === undefined ? fee.is_active : (b.is_active ? 1 : 0);
  if (!(pct >= 0 && pct <= 25)) throw new ApiError(400, 'Percentage must be between 0 and 25.');
  if (!(fixed >= 0 && fixed <= 100)) throw new ApiError(400, 'Fixed fee must be between 0 and 100.');
  db.run('UPDATE fees SET pct = ?, fixed = ?, is_active = ?, updated_at = ? WHERE id = ?', [pct, fixed, active, db.nowIso(), fee.id]);
  logAdmin(req, 'fee.updated', `fee:${fee.id}`, { old: { pct: fee.pct, fixed: fee.fixed, active: fee.is_active }, next: { pct, fixed, active } });
  res.json({ fee: db.get('SELECT * FROM fees WHERE id = ?', [fee.id]) });
}));

router.post('/fees', auth.requireAdmin('fees.manage'), h(async (req, res) => {
  const b = req.body || {};
  const code = clean(b.code, 40).toLowerCase();
  const name = clean(b.name, 80);
  const scope = ['deposit', 'withdrawal', 'conversion', 'trading', 'service'].includes(b.scope) ? b.scope : null;
  const method = clean(b.method, 30).toLowerCase() || null;
  const pct = num(b.pct);
  if (!code || !name || !scope) throw new ApiError(400, 'code, name and scope are required.');
  if (!(pct >= 0 && pct <= 25)) throw new ApiError(400, 'Percentage must be between 0 and 25.');
  if (db.get('SELECT id FROM fees WHERE code = ? AND method IS ?', [code, method])) throw new ApiError(409, 'A fee rule for that code and payment method already exists.');
  const r = db.run('INSERT INTO fees (code, name, scope, method, pct, fixed) VALUES (?, ?, ?, ?, ?, ?)', [code, name, scope, method, pct, num(b.fixed)]);
  logAdmin(req, 'fee.created', `fee:${r.lastInsertRowid}`, { code, method, pct });
  res.status(201).json({ fee: db.get('SELECT * FROM fees WHERE id = ?', [r.lastInsertRowid]) });
}));

router.delete('/fees/:id', auth.requireAdmin('fees.manage'), h(async (req, res) => {
  const fee = db.get('SELECT * FROM fees WHERE id = ?', [Number(req.params.id)]);
  if (!fee) throw new ApiError(404, 'Fee not found.');
  db.run('UPDATE fees SET is_active = 0 WHERE id = ?', [fee.id]);
  logAdmin(req, 'fee.disabled', `fee:${fee.id}`, { code: fee.code });
  res.json({ ok: true });
}));

/* ------------------------------------ revenue report ------------------------------------ */
router.get('/revenue', auth.requireAdmin('reports.view'), h(async (req, res) => {
  const day = `substr(created_at, 1, 10)`;
  const month = `substr(created_at, 1, 7)`;
  const year = `substr(created_at, 1, 4)`;
  const byDay = db.all(`SELECT ${day} AS bucket, fee_code, SUM(fee_amount) AS amount, COUNT(*) AS count FROM fees_ledger GROUP BY bucket, fee_code ORDER BY bucket DESC LIMIT 180`);
  const byMonth = db.all(`SELECT ${month} AS bucket, fee_code, SUM(fee_amount) AS amount FROM fees_ledger GROUP BY bucket, fee_code ORDER BY bucket DESC LIMIT 36`);
  const byYear = db.all(`SELECT ${year} AS bucket, fee_code, SUM(fee_amount) AS amount FROM fees_ledger GROUP BY bucket, fee_code ORDER BY bucket DESC`);
  const byMethod = db.all('SELECT method, fee_code, SUM(fee_amount) AS amount, SUM(base_amount) AS base FROM fees_ledger GROUP BY method, fee_code');
  const byType = db.all('SELECT fee_code, SUM(fee_amount) AS amount FROM fees_ledger GROUP BY fee_code');
  const byInstrument = db.all(`SELECT t.symbol, COUNT(*) AS trades, COALESCE(SUM(t.qty * t.entry_price),0) AS volume, COALESCE(SUM(t.commission),0) AS commission FROM trades t GROUP BY t.symbol ORDER BY volume DESC LIMIT 50`);
  const peak = db.all(`SELECT substr(closed_at,1,10) AS bucket, COUNT(*) AS trades, COALESCE(SUM(qty * entry_price),0) AS volume FROM trades GROUP BY bucket ORDER BY bucket DESC LIMIT 60`);
  const byCountry = db.all(`SELECT u.country, COALESCE(SUM(f.fee_amount),0) AS fees, COUNT(DISTINCT f.user_id) AS payers FROM users u LEFT JOIN fees_ledger f ON f.user_id = u.id GROUP BY u.country HAVING fees > 0 ORDER BY fees DESC LIMIT 30`);
  const expenses = db.get("SELECT COALESCE(SUM(CAST(value AS REAL)),0) AS total FROM settings WHERE key LIKE 'opex_%'");
  const totalFees = db.get('SELECT COALESCE(SUM(fee_amount),0) AS t FROM fees_ledger').t;
  const depositsTotal = db.get("SELECT COALESCE(SUM(amount),0) AS t FROM deposits WHERE status = 'completed'").t;
  const withdrawalsTotal = db.get("SELECT COALESCE(SUM(amount),0) AS t FROM withdrawals WHERE status = 'paid'").t;
  res.json({
    byDay, byMonth, byYear, byMethod, byType, byInstrument, tradingByDay: peak, byCountry,
    totals: {
      feeRevenue: round(totalFees), operatingExpenses: round(expenses.total), netRevenue: round(totalFees - expenses.total),
      customerDeposits: round(depositsTotal), customerWithdrawals: round(withdrawalsTotal),
    },
    note: 'Customer deposits are liabilities held for clients, not revenue. Only collected fees and commissions are platform revenue. Operating expenses are admin-entered (settings keys opex_*).',
  });
}));

router.post('/revenue/expense', auth.requireAdmin('reports.view'), h(async (req, res) => {
  const b = req.body || {};
  const label = clean(b.label, 60).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  const amount = num(b.amount);
  if (!label || !(amount >= 0)) throw new ApiError(400, 'label and a non-negative amount are required.');
  db.setSetting(`opex_${label}`, String(round(amount)));
  logAdmin(req, 'revenue.expense_set', label, { amount });
  res.json({ ok: true, opex: db.all("SELECT key, value FROM settings WHERE key LIKE 'opex_%'") });
}));

/* ------------------------------ providers & settings ------------------------------ */
router.get('/providers', auth.requireAdmin('settings.view'), h(async (req, res) => {
  const redact = (p) => {
    let cfg = {};
    try { cfg = JSON.parse(p.config_json || '{}'); } catch (_) {}
    const keys = Object.keys(cfg).map((k) => (/key|secret|token|password/i.test(k) ? `${k}: ***` : k));
    return { ...p, config_keys: Object.keys(cfg), config_redacted: Object.fromEntries(keys.map((k) => [k.split(':')[0], k.includes('***') ? '***' : cfg[k.split(':')[0]]])), config_json: undefined };
  };
  res.json({
    paymentProviders: db.all('SELECT * FROM payment_providers ORDER BY sort').map(redact),
    executionProviders: db.all('SELECT * FROM execution_providers ORDER BY id').map(redact),
    env: { stripeConfigured: !!process.env.STRIPE_SECRET_KEY, stripeWebhookConfigured: !!process.env.STRIPE_WEBHOOK_SECRET, twelveDataConfigured: !!process.env.TWELVE_DATA_API_KEY, resendConfigured: !!process.env.RESEND_API_KEY, smsConfigured: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN), googleOAuthConfigured: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET), adminEmail: process.env.ADMIN_EMAIL || null, adminPasswordSet: !!process.env.ADMIN_PASSWORD },
  });
}));

router.put('/payment-providers/:id', auth.requireAdmin('settings.manage'), h(async (req, res) => {
  const p = db.get('SELECT * FROM payment_providers WHERE id = ?', [Number(req.params.id)]);
  if (!p) throw new ApiError(404, 'Payment provider not found.');
  const b = req.body || {};
  const isActive = b.is_active === undefined ? p.is_active : (b.is_active ? 1 : 0);
  const feePct = b.fee_pct === undefined ? p.fee_pct : num(b.fee_pct);
  const status = ['sandbox', 'live', 'disabled'].includes(b.status) ? b.status : p.status;
  const instructions = b.instructions === undefined ? p.instructions : clean(b.instructions, 2000);
  let config = {};
  try { config = JSON.parse(p.config_json || '{}'); } catch (_) {}
  if (b.config && typeof b.config === 'object') config = { ...config, ...b.config };
  if (status === 'live' && p.kind === 'card' && !process.env.STRIPE_SECRET_KEY) throw new ApiError(400, 'Cannot set card payments live without STRIPE_SECRET_KEY configured in the server environment.');
  db.run('UPDATE payment_providers SET is_active = ?, fee_pct = ?, status = ?, instructions = ?, config_json = ? WHERE id = ?',
    [isActive, feePct, status, instructions, JSON.stringify(config), p.id]);
  logAdmin(req, 'payment_provider.updated', `provider:${p.id}`, { code: p.code, status, isActive, feePct });
  res.json({ ok: true });
}));

router.put('/execution-providers/:id', auth.requireAdmin('settings.manage'), h(async (req, res) => {
  const p = db.get('SELECT * FROM execution_providers WHERE id = ?', [Number(req.params.id)]);
  if (!p) throw new ApiError(404, 'Execution provider not found.');
  const b = req.body || {};
  const status = ['sandbox', 'live', 'disabled'].includes(b.status) ? b.status : p.status;
  const isActive = b.is_active === undefined ? p.is_active : (b.is_active ? 1 : 0);
  if (status === 'live') {
    const cfg = (() => { try { return JSON.parse(p.config_json || '{}'); } catch (_) { return {}; } })();
    if (p.kind === 'real_execution' && !(cfg.api_base_url && cfg.api_key_env)) {
      throw new ApiError(400, 'Configure the provider API base URL and API key environment variable ("api_base_url", "api_key_env") before enabling live status.');
    }
    if (p.kind === 'real_execution' && !process.env[cfg.api_key_env]) {
      throw new ApiError(400, `The environment variable ${cfg.api_key_env} is not set, so live execution cannot be enabled.`);
    }
  }
  db.run('UPDATE execution_providers SET is_active = ?, status = ? WHERE id = ?', [isActive, status, p.id]);
  logAdmin(req, 'execution_provider.updated', `provider:${p.id}`, { code: p.code, status, isActive });
  res.json({ ok: true });
}));

router.get('/settings', auth.requireAdmin('settings.view'), h(async (req, res) => {
  res.json({
    settings: db.all('SELECT key, value, updated_at FROM settings ORDER BY key'),
    accountTypes: db.all('SELECT * FROM account_types ORDER BY sort'),
    vipPlans: db.all('SELECT * FROM vip_plans ORDER BY sort'),
  });
}));

router.put('/settings', auth.requireAdmin('settings.manage'), h(async (req, res) => {
  const b = req.body || {};
  const allowed = {
    site_name: (v) => clean(v, 80),
    support_email: (v) => clean(v, 160),
    real_trading_enabled: (v) => (v ? 'true' : 'false'),
    binary_options_enabled: (v) => (v ? 'true' : 'false'),
    payments_mode: (v) => (['sandbox', 'live'].includes(v) ? v : 'sandbox'),
    deposit_min: (v) => String(Math.max(1, num(v))),
    deposit_max: (v) => String(Math.max(1, num(v))),
    withdrawal_min: (v) => String(Math.max(1, num(v))),
    withdrawal_max: (v) => String(Math.max(1, num(v))),
    trading_max_leverage_cap: (v) => String(Math.min(500, Math.max(1, num(v)))),
    trading_min_qty: (v) => String(Math.max(0.0001, num(v))),
    demo_starting_balance: (v) => String(Math.max(0, num(v))),
    referral_l1_pct: (v) => String(Math.min(50, Math.max(0, num(v)))),
    referral_deposit_commission_pct: (v) => String(Math.min(10, Math.max(0, num(v)))),
    binary_payout_pct: (v) => String(Math.min(95, Math.max(50, num(v)))),
    regulatory_notice: (v) => clean(v, 4000),
    real_trading_licensing_confirmed: (v) => (v ? 'true' : 'false'),
    binary_licensing_confirmed: (v) => (v ? 'true' : 'false'),
  };
  if (b.real_trading_enabled && !db.getSetting('real_trading_licensing_confirmed', false)) {
    throw new ApiError(400, 'Confirm regulatory licensing (real_trading_licensing_confirmed) before enabling real-money trading.');
  }
  if (b.real_trading_enabled) {
    const live = db.get("SELECT id FROM execution_providers WHERE kind = 'real_execution' AND status = 'live' AND is_active = 1");
    if (!live) throw new ApiError(400, 'An active LIVE execution provider is required before real-money trading can be enabled.');
  }
  if (b.binary_options_enabled && !db.getSetting('binary_licensing_confirmed', false)) {
    throw new ApiError(400, 'Confirm that binary options are legally permitted in your target jurisdictions (binary_licensing_confirmed) first.');
  }
  if (b.binary_options_enabled) {
    const live = db.get("SELECT id FROM execution_providers WHERE kind = 'binary' AND status = 'live' AND is_active = 1");
    if (!live) throw new ApiError(400, 'An approved binary pricing/settlement provider must be live before binary options can be enabled.');
  }
  const changed = {};
  for (const k of Object.keys(allowed)) {
    if (b[k] !== undefined) {
      const next = allowed[k](b[k]);
      const prev = db.getSetting(k, null);
      if (String(prev) !== String(next)) changed[k] = { from: prev, to: next.startsWith('scrypt') ? '***' : next };
      db.setSetting(k, next);
    }
  }
  logAdmin(req, 'settings.updated', 'settings', changed);
  res.json({ ok: true, settings: db.all('SELECT key, value, updated_at FROM settings ORDER BY key') });
}));

router.put('/account-types/:id', auth.requireAdmin('settings.manage'), h(async (req, res) => {
  const at = db.get('SELECT * FROM account_types WHERE id = ?', [Number(req.params.id)]);
  if (!at) throw new ApiError(404, 'Account type not found.');
  const b = req.body || {};
  db.run('UPDATE account_types SET name = ?, description = ?, min_deposit = ?, max_leverage = ?, commission_pct = ?, spread_markup_pct = ?, is_active = ? WHERE id = ?', [
    clean(b.name, 80) || at.name, clean(b.description, 600) ?? at.description,
    b.min_deposit === undefined ? at.min_deposit : Math.max(0, num(b.min_deposit)),
    b.max_leverage === undefined ? at.max_leverage : Math.min(500, Math.max(1, num(b.max_leverage))),
    b.commission_pct === undefined ? at.commission_pct : Math.min(10, Math.max(0, num(b.commission_pct))),
    b.spread_markup_pct === undefined ? at.spread_markup_pct : Math.min(10, Math.max(0, num(b.spread_markup_pct))),
    b.is_active === undefined ? at.is_active : (b.is_active ? 1 : 0), at.id,
  ]);
  logAdmin(req, 'account_type.updated', `account_type:${at.id}`, b);
  res.json({ accountType: db.get('SELECT * FROM account_types WHERE id = ?', [at.id]) });
}));

/* -------------------------------- support tickets -------------------------------- */
router.get('/support', auth.requireAdmin('support.manage'), h(async (req, res) => {
  const status = clean(req.query.status || '', 20);
  const rows = db.all(`SELECT t.*, u.email FROM support_tickets t JOIN users u ON u.id = t.user_id
                       ${status ? 'WHERE t.status = ?' : ''} ORDER BY t.id DESC LIMIT 200`, status ? [status] : []);
  res.json({ tickets: rows });
}));

router.get('/support/:id', auth.requireAdmin('support.manage'), h(async (req, res) => {
  const t = db.get('SELECT t.*, u.email FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?', [Number(req.params.id)]);
  if (!t) throw new ApiError(404, 'Ticket not found.');
  res.json({ ticket: t, messages: db.all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id', [t.id]) });
}));

router.post('/support/:id/reply', auth.requireAdmin('support.manage'), h(async (req, res) => {
  const t = db.get('SELECT * FROM support_tickets WHERE id = ?', [Number(req.params.id)]);
  if (!t) throw new ApiError(404, 'Ticket not found.');
  const body = clean((req.body || {}).body, 4000);
  if (body.length < 2) throw new ApiError(400, 'Enter a reply.');
  db.run('INSERT INTO support_messages (ticket_id, author_type, author_id, body) VALUES (?, ?, ?, ?)', [t.id, 'admin', req.user.id, body]);
  const status = ['open', 'pending', 'closed'].includes((req.body || {}).status) ? req.body.status : 'pending';
  db.run('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?', [status, db.nowIso(), t.id]);
  auth.notify(t.user_id, 'support', `Support reply — ticket #${t.id}`, body.slice(0, 200));
  auth.sendEmail(db.get('SELECT email FROM users WHERE id = ?', [t.user_id]).email, `TRADE RAKA support reply — ${t.subject}`, body);
  logAdmin(req, 'support.reply', `ticket:${t.id}`, { status });
  res.json({ ok: true });
}));

/* --------------------------- announcements & notifications --------------------------- */
router.post('/announcements', auth.requireAdmin('settings.manage'), h(async (req, res) => {
  const title = clean((req.body || {}).title, 120);
  const body = clean((req.body || {}).body, 2000);
  if (!title || !body) throw new ApiError(400, 'Title and message are required.');
  const users = db.all('SELECT id FROM users');
  db.tx(() => {
    for (const u of users) db.run('INSERT INTO notifications (user_id, type, title, body) VALUES (?, ?, ?, ?)', [u.id, 'announcement', title, body]);
  });
  logAdmin(req, 'announcement.sent', `users:${users.length}`, { title });
  res.json({ ok: true, recipients: users.length });
}));

/* ------------------------------------ audit logs ------------------------------------ */
router.get('/logs', auth.requireAdmin('logs.view'), h(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  res.json({
    adminLogs: db.all('SELECT l.*, u.email AS admin_email FROM admin_logs l LEFT JOIN users u ON u.id = l.admin_user_id ORDER BY l.id DESC LIMIT ?', [limit]),
    auditLogs: db.all('SELECT a.*, u.email FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ?', [limit]),
    loginHistory: db.all('SELECT * FROM login_history ORDER BY id DESC LIMIT ?', [limit]),
    adminUsers: db.all('SELECT au.user_id, au.role, au.is_active, au.last_login_at, u.email, u.full_name, u.twofa_enabled FROM admin_users au JOIN users u ON u.id = au.user_id'),
    roles: db.all('SELECT * FROM admin_roles'),
  });
}));

router.post('/admins', auth.requireAdmin('admins.manage'), h(async (req, res) => {
  const email = clean((req.body || {}).email, 160).toLowerCase();
  const role = clean((req.body || {}).role, 40);
  if (!email || !db.get('SELECT code FROM admin_roles WHERE code = ?', [role])) throw new ApiError(400, 'A valid user email and role code are required.');
  const user = db.get('SELECT * FROM users WHERE email = ?', [email]);
  if (!user) throw new ApiError(404, 'No user exists with that email. The person must register a user account first.');
  if (db.get('SELECT user_id FROM admin_users WHERE user_id = ?', [user.id])) throw new ApiError(409, 'That user is already an administrator.');
  db.run('INSERT INTO admin_users (user_id, role, is_active) VALUES (?, ?, 1)', [user.id, role]);
  logAdmin(req, 'admin.created', `user:${user.id}`, { role });
  res.status(201).json({ ok: true });
}));

router.post('/admins/:userId/revoke', auth.requireAdmin('admins.manage'), h(async (req, res) => {
  const id = Number(req.params.userId);
  if (id === req.user.id) throw new ApiError(400, 'You cannot revoke your own administrator access.');
  db.run('UPDATE admin_users SET is_active = 0 WHERE user_id = ?', [id]);
  db.run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND scope = 'admin' AND revoked_at IS NULL", [db.nowIso(), id]);
  logAdmin(req, 'admin.revoked', `user:${id}`, {});
  res.json({ ok: true });
}));

/* ------------------------------- trading oversight ------------------------------- */
router.get('/trading', auth.requireAdmin('trading.manage'), h(async (req, res) => {
  res.json({
    provider: market.providerInfo(),
    assets: market.activeAssets().map((a) => ({ symbol: a.symbol, name: a.name, category: a.category, is_active: a.is_active, quote: market.peekQuote(a.symbol) || null })),
    executionProviders: db.all("SELECT id, code, name, kind, status, is_active FROM execution_providers"),
    openPositions: db.all("SELECT COUNT(*) AS c, COALESCE(SUM(qty * entry_price),0) AS notional FROM positions WHERE status = 'open'"),
    recentPositions: db.all('SELECT p.*, u.email FROM positions p JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 60'),
    recentOrders: db.all('SELECT o.*, u.email FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 60'),
    binaryTrades: db.all('SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS staked FROM binary_trades WHERE status != \'expired\''),
  });
}));

router.put('/assets/:id', auth.requireAdmin('trading.manage'), h(async (req, res) => {
  const a = db.get('SELECT * FROM assets WHERE id = ?', [Number(req.params.id)]);
  if (!a) throw new ApiError(404, 'Asset not found.');
  const active = (req.body || {}).is_active === undefined ? a.is_active : (req.body.is_active ? 1 : 0);
  db.run('UPDATE assets SET is_active = ? WHERE id = ?', [active, a.id]);
  logAdmin(req, 'asset.updated', `asset:${a.symbol}`, { isActive: active });
  res.json({ ok: true });
}));

module.exports = router;
