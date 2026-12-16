'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const trading = require('../lib/trading');
const market = require('../lib/market');
const { clean, round, num, rateLimit, ApiError } = require('../lib/util');

const router = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'data', 'kyc');

function decodeUpload(value, label, maxBytes = 3 * 1024 * 1024) {
  if (!value || typeof value !== 'string') return null;
  const m = /^data:image\/(png|jpeg|jpg|webp|pdf);base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
  if (!m) throw new ApiError(400, `${label} must be a base64 png/jpeg/webp/pdf file.`);
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length > maxBytes) throw new ApiError(400, `${label} exceeds the 3 MB size limit.`);
  if (buf.length < 200) throw new ApiError(400, `${label} looks empty or corrupted.`);
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const safe = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  return { buf, ext: safe };
}
function saveUpload(userId, decoded, prefix) {
  if (!decoded) return null;
  const dir = path.join(UPLOAD_DIR, String(userId));
  fs.mkdirSync(dir, { recursive: true });
  const name = `${prefix}-${decoded.ext}`;
  fs.writeFileSync(path.join(dir, name), decoded.buf);
  return `${userId}/${name}`;
}

/* ----------------------------- dashboard ----------------------------- */
router.get('/dashboard', auth.requireAuth, h(async (req, res) => {
  const u = req.user;
  const demo = trading.getAccount(u.id, 'demo');
  const real = trading.getAccount(u.id, 'real');
  const stats = trading.userStats(u.id);
  const kyc = db.get('SELECT status, submitted_at, review_note, reviewed_at FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1', [u.id]);
  const membership = db.get('SELECT * FROM memberships WHERE user_id = ? AND status = ? ORDER BY id DESC LIMIT 1', [u.id, 'active']);
  const notifications = db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 8', [u.id]);
  const unread = db.get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0', [u.id]);
  const recentTrades = db.all('SELECT * FROM trades WHERE user_id = ? ORDER BY id DESC LIMIT 8', [u.id]);
  const referralCount = db.get('SELECT COUNT(*) AS c FROM referrals WHERE referrer_id = ?', [u.id]);
  res.json({
    user: auth.publicUser(u),
    demo, real, stats,
    kycStatus: kyc ? kyc.status : 'not_submitted', kyc: kyc || null,
    membership: membership || null,
    notifications, unreadNotifications: unread.c,
    recentTrades, referralCount: referralCount.c,
    capabilities: {
      realTradingBlockReason: trading.realTradingBlockReason(u),
      binaryBlockReason: trading.binaryBlockReason(),
      paymentsMode: db.getSetting('payments_mode', 'sandbox'),
    },
  });
}));

router.get('/wallets', auth.requireAuth, h(async (req, res) => {
  const kind = req.query.kind === 'real' ? 'real' : 'demo';
  const txs = db.all('SELECT * FROM ledger_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]);
  const entries = txs.length
    ? db.all(`SELECT * FROM ledger_entries WHERE transaction_id IN (${txs.map(() => '?').join(',')})`, txs.map((t) => t.id))
    : [];
  const byTx = {};
  for (const e of entries) { (byTx[e.transaction_id] = byTx[e.transaction_id] || []).push(e); }
  const w = ledger.getWallet(req.user.id, kind);
  const r = ledger.getWallet(req.user.id, 'real');
  const d = ledger.getWallet(req.user.id, 'demo');
  res.json({
    selected: kind,
    wallet: { ...w, balance: round(w.available + w.reserved + w.pending_withdrawal) },
    demo: { available: round(d.available), reserved: round(d.reserved), pendingWithdrawal: round(d.pending_withdrawal) },
    real: { available: round(r.available), reserved: round(r.reserved), pendingWithdrawal: round(r.pending_withdrawal) },
    transactions: txs.map((t) => ({ ...t, entries: (byTx[t.id] || []).filter((e) => !e.account_code.startsWith('platform:') || true) })),
  });
}));

router.post('/demo/reset', auth.requireAuth, h(async (req, res) => {
  const open = db.get("SELECT COUNT(*) AS c FROM positions WHERE user_id = ? AND account_kind = 'demo' AND status = 'open'", [req.user.id]);
  if (open.c > 0) throw new ApiError(400, 'Close your open demo positions before resetting the demo balance.');
  const openOrders = db.get("SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND account_kind = 'demo' AND status = 'open'", [req.user.id]);
  if (openOrders.c > 0) throw new ApiError(400, 'Cancel your pending demo orders before resetting the demo balance.');
  const target = Number(db.getSetting('demo_starting_balance', 10000));
  const w = ledger.getWallet(req.user.id, 'demo');
  const diff = round(target - w.available);
  if (Math.abs(diff) < 0.01) return res.json({ ok: true, balance: w.available });
  db.tx(() => {
    ledger.moveWallet(req.user.id, 'demo', { available: diff });
    if (diff > 0) {
      ledger.post({ userId: req.user.id, type: 'demo_reset', description: 'Demo account reset (virtual funds)', legs: [
        { account: 'platform:demo_issuance', direction: 'debit', amount: diff },
        { account: ledger.acct(req.user.id, 'demo', 'available'), direction: 'credit', amount: diff },
      ] });
    } else {
      ledger.post({ userId: req.user.id, type: 'demo_reset', description: 'Demo account reset (virtual funds)', legs: [
        { account: ledger.acct(req.user.id, 'demo', 'available'), direction: 'debit', amount: -diff },
        { account: 'platform:demo_issuance', direction: 'credit', amount: -diff },
      ] });
    }
  });
  auth.audit(req.user.id, 'demo.reset', req, {});
  res.json({ ok: true, balance: target });
}));

router.get('/statements', auth.requireAuth, h(async (req, res) => {
  const kind = req.query.kind === 'real' ? 'real' : req.query.kind === 'demo' ? 'demo' : null;
  const trades = kind
    ? db.all('SELECT * FROM trades WHERE user_id = ? AND account_kind = ? ORDER BY id DESC', [req.user.id, kind])
    : db.all('SELECT * FROM trades WHERE user_id = ? ORDER BY id DESC', [req.user.id]);
  const lines = ['account_kind,trade_id,symbol,side,qty,entry_price,exit_price,pnl,commission,opened_at,closed_at'];
  for (const t of trades) lines.push([t.account_kind, t.id, t.symbol, t.side, t.qty, t.entry_price, t.exit_price, round(t.pnl), t.commission, t.opened_at, t.closed_at].join(','));
  const txs = db.all('SELECT id, type, description, created_at FROM ledger_transactions WHERE user_id = ? ORDER BY id DESC', [req.user.id]);
  lines.push('', 'ledger_tx_id,type,description,created_at');
  for (const t of txs) lines.push([t.id, t.type, `"${String(t.description || '').replace(/"/g, "'")}"`, t.created_at].join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="trade-raka-statement-${kind || 'all'}-${Date.now()}.csv"`);
  res.send(lines.join('\n'));
}));

/* ------------------------------- KYC ------------------------------- */
router.get('/kyc', auth.requireAuth, h(async (req, res) => {
  const row = db.get(`SELECT id, legal_name, date_of_birth, country, address, city, postal_code, doc_type, doc_number_last4, doc_expiry,
                      status, review_note, submitted_at, reviewed_at FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [req.user.id]);
  res.json({ kyc: row || null, status: row ? row.status : 'not_submitted' });
}));

router.post('/kyc', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`kyc:${req.user.id}`, 8, 60 * 60 * 1000)) throw new ApiError(429, 'Too many KYC submissions. Please contact support.');
  const b = req.body || {};
  const pending = db.get("SELECT id FROM kyc_verifications WHERE user_id = ? AND status IN ('pending','approved')", [req.user.id]);
  if (pending) throw new ApiError(409, 'You already have a submitted or approved verification. Contact support to change details.');
  const legalName = clean(b.legalName, 120);
  const dob = clean(b.dateOfBirth, 10);
  const country = clean(b.country, 60);
  const address = clean(b.address, 200);
  const docType = clean(b.docType, 30) || 'passport';
  if (!legalName || !dob || !country || !address) throw new ApiError(400, 'Legal name, date of birth, country and residential address are required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw new ApiError(400, 'Date of birth must be YYYY-MM-DD.');
  const birth = new Date(dob); const age = (Date.now() - birth.getTime()) / (365.25 * 86400000);
  if (age < 18) throw new ApiError(400, 'You must be at least 18 years old to open an account.');
  if (age > 110) throw new ApiError(400, 'Please enter a valid date of birth.');
  const restricted = String(db.getSetting('restricted_countries', '')).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (restricted.includes(country.toLowerCase())) throw new ApiError(403, 'Account opening is not available for residents of this country.');
  if (!['passport', 'national_id', 'drivers_license', 'residence_permit'].includes(docType)) throw new ApiError(400, 'Unsupported document type.');
  if (!db.getSetting('real_money_enabled', false) && db.getSetting('kyc_accept_submissions', true) === false) throw new ApiError(403, 'Verification submissions are currently closed.');
  const docFile = decodeUpload(b.docFile, 'Identity document');
  const selfieFile = decodeUpload(b.selfieFile, 'Selfie');
  const poaFile = decodeUpload(b.poaFile, 'Proof of address');
  if (!docFile) throw new ApiError(400, 'An identity document image is required.');
  if (!selfieFile) throw new ApiError(400, 'A selfie photo is required.');
  const docPath = saveUpload(req.user.id, docFile, 'doc');
  const selfiePath = saveUpload(req.user.id, selfieFile, 'selfie');
  const poaPath = saveUpload(req.user.id, poaFile, 'poa');
  const r = db.run(`INSERT INTO kyc_verifications (user_id, legal_name, date_of_birth, country, address, city, postal_code, doc_type, doc_number_last4, doc_expiry, doc_file, selfie_file, poa_file, status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [req.user.id, legalName, dob, country, address, clean(b.city, 80) || null, clean(b.postalCode, 20) || null, docType,
      clean(b.docNumber || '', 60).slice(-4) || null, clean(b.docExpiry, 10) || null, docPath, selfiePath, poaPath]);
  db.run("UPDATE user_profiles SET legal_name = ?, date_of_birth = ?, country = ?, address = ?, city = ?, postal_code = ?, kyc_status = 'pending', kyc_submitted_at = ? WHERE user_id = ?",
    [legalName, dob, country, address, clean(b.city, 80) || null, clean(b.postalCode, 20) || null, db.nowIso(), req.user.id]);
  db.run('UPDATE users SET full_name = ? WHERE id = ?', [legalName, req.user.id]);
  auth.notify(req.user.id, 'kyc', 'Verification submitted', 'Your identity documents were submitted and are now pending review by our compliance team.');
  auth.audit(req.user.id, 'kyc.submit', req, { id: r.lastInsertRowid });
  res.status(201).json({ ok: true, status: 'pending', id: r.lastInsertRowid });
}));

/* --------------------------- notifications --------------------------- */
router.get('/notifications', auth.requireAuth, h(async (req, res) => {
  res.json({ notifications: db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]) });
}));
router.post('/notifications/read-all', auth.requireAuth, h(async (req, res) => {
  db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.id]);
  res.json({ ok: true });
}));
router.post('/notifications/:id/read', auth.requireAuth, h(async (req, res) => {
  db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

/* --------------------------- watchlist & alerts --------------------------- */
router.get('/watchlist', auth.requireAuth, h(async (req, res) => {
  const rows = db.all('SELECT symbol FROM watchlists WHERE user_id = ? ORDER BY id', [req.user.id]);
  const quotes = market.cachedQuotes();
  res.json({ watchlist: rows.map((r) => r.symbol), quotes: quotes.filter((q) => rows.some((r) => r.symbol === q.symbol)) });
}));
router.post('/watchlist', auth.requireAuth, h(async (req, res) => {
  const symbol = String((req.body || {}).symbol || '').toUpperCase();
  if (!market.assetBySymbol(symbol)) throw new ApiError(400, 'Unknown instrument.');
  db.run('INSERT OR IGNORE INTO watchlists (user_id, symbol) VALUES (?, ?)', [req.user.id, symbol]);
  res.json({ ok: true, watchlist: db.all('SELECT symbol FROM watchlists WHERE user_id = ?', [req.user.id]).map((r) => r.symbol) });
}));
router.delete('/watchlist/:symbol', auth.requireAuth, h(async (req, res) => {
  db.run('DELETE FROM watchlists WHERE user_id = ? AND symbol = ?', [req.user.id, String(req.params.symbol).toUpperCase()]);
  res.json({ ok: true });
}));

router.get('/alerts', auth.requireAuth, h(async (req, res) => {
  res.json({ alerts: db.all('SELECT * FROM price_alerts WHERE user_id = ? ORDER BY id DESC LIMIT 50', [req.user.id]) });
}));
router.post('/alerts', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  const symbol = String(b.symbol || '').toUpperCase();
  if (!market.assetBySymbol(symbol)) throw new ApiError(400, 'Unknown instrument.');
  const direction = b.direction === 'below' ? 'below' : b.direction === 'above' ? 'above' : null;
  const price = num(b.price);
  if (!direction) throw new ApiError(400, 'Direction must be above or below.');
  if (!(price > 0)) throw new ApiError(400, 'A positive target price is required.');
  const active = db.get("SELECT COUNT(*) AS c FROM price_alerts WHERE user_id = ? AND status = 'active'", [req.user.id]);
  if (active.c >= 50) throw new ApiError(400, 'You can have at most 50 active price alerts.');
  const r = db.run('INSERT INTO price_alerts (user_id, symbol, direction, price) VALUES (?, ?, ?, ?)', [req.user.id, symbol, direction, price]);
  res.status(201).json({ alert: db.get('SELECT * FROM price_alerts WHERE id = ?', [r.lastInsertRowid]) });
}));
router.delete('/alerts/:id', auth.requireAuth, h(async (req, res) => {
  db.run('DELETE FROM price_alerts WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

/* --------------------------- referral / affiliate --------------------------- */
router.get('/referral', auth.requireAuth, h(async (req, res) => {
  const invited = db.all(`SELECT u.id, u.username, u.created_at, r.status,
    (SELECT COUNT(*) FROM deposits d WHERE d.user_id = u.id AND d.status = 'completed') AS deposits_count
    FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = ? ORDER BY r.id DESC LIMIT 200`, [req.user.id]);
  const commissions = db.all('SELECT * FROM affiliate_commissions WHERE user_id = ? ORDER BY id DESC LIMIT 200', [req.user.id]);
  const totals = db.get('SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS cnt FROM affiliate_commissions WHERE user_id = ?', [req.user.id]);
  const paid = db.get("SELECT COALESCE(SUM(amount),0) AS total FROM affiliate_commissions WHERE user_id = ? AND status = 'paid'", [req.user.id]);
  const base = `${req.protocol}://${req.get('host')}`;
  res.json({
    referralCode: req.user.referral_code,
    referralLink: `${base}/register?ref=${req.user.referral_code}`,
    invitedCount: invited.length,
    invited: invited.map((i) => ({ id: i.id, username: i.username, joinedAt: i.created_at, status: i.status, verifiedDepositor: i.deposits_count > 0 })),
    commissions: commissions.map((c) => ({ ...c, base_amount: round(c.base_amount), amount: round(c.amount) })),
    totals: { total: round(totals.total), count: totals.cnt, paid: round(paid.total), pending: round(totals.total - paid.total) },
    program: {
      level1CommissionPct: Number(db.getSetting('referral_l1_pct', 10)),
      depositCommissionPct: Number(db.getSetting('referral_deposit_commission_pct', 0.5)),
      note: 'Referral commissions are credited only from actual trading commissions and verified deposits generated by invited users. No commission is paid on demo activity.',
    },
  });
}));

/* --------------------------------- VIP --------------------------------- */
router.get('/vip', auth.requireAuth, h(async (req, res) => {
  const plans = db.all('SELECT * FROM vip_plans WHERE is_active = 1 ORDER BY sort').map((p) => ({ ...p, benefits: JSON.parse(p.benefits_json || '[]') }));
  const history = db.all('SELECT * FROM memberships WHERE user_id = ? ORDER BY id DESC LIMIT 50', [req.user.id]);
  const current = history.find((m) => m.status === 'active') || null;
  res.json({ plans, history, current, tier: req.user.vip_tier });
}));
router.post('/vip/subscribe', auth.requireAuth, h(async (req, res) => {
  const tier = clean((req.body || {}).tier || '', 20);
  const plan = db.get('SELECT * FROM vip_plans WHERE tier = ? AND is_active = 1', [tier]);
  if (!plan) throw new ApiError(404, 'Membership plan not found.');
  if (plan.price_monthly <= 0) throw new ApiError(400, 'The Free tier requires no subscription.');
  return db.tx(() => {
    const w = ledger.getWallet(req.user.id, 'real');
    if (w.available < plan.price_monthly) throw new ApiError(400, `Insufficient real balance to purchase ${plan.name}. Membership fees are paid from your verified real balance; add funds first.`);
    ledger.moveWallet(req.user.id, 'real', { available: -plan.price_monthly });
    const txId = ledger.post({
      userId: req.user.id, type: 'vip_membership', description: `Membership subscription: ${plan.name} (30 days)`,
      legs: [
        { account: ledger.acct(req.user.id, 'real', 'available'), direction: 'debit', amount: plan.price_monthly },
        { account: 'platform:fee_revenue:membership', direction: 'credit', amount: plan.price_monthly },
      ],
    });
    db.run("UPDATE memberships SET status = 'expired' WHERE user_id = ? AND status = 'active'", [req.user.id]);
    const r = db.run("INSERT INTO memberships (user_id, tier, price, status, expires_at) VALUES (?, ?, ?, 'active', ?)",
      [req.user.id, tier, plan.price_monthly, new Date(Date.now() + 30 * 86400000).toISOString()]);
    db.run('UPDATE users SET vip_tier = ? WHERE id = ?', [tier, req.user.id]);
    auth.notify(req.user.id, 'membership', `Membership activated: ${plan.name}`, `Your ${plan.name} membership is active for 30 days.`);
    return { ok: true, membership: db.get('SELECT * FROM memberships WHERE id = ?', [r.lastInsertRowid]), ledgerTx: txId };
  });
}));

module.exports = router;
module.exports.decodeUpload = decodeUpload;
module.exports.UPLOAD_DIR = UPLOAD_DIR;

/* --------------------------- leaderboard (public) --------------------------- */
const leaderboardRouter = express.Router();
leaderboardRouter.get('/', h(async (req, res) => {
  const period = ['daily', 'weekly', 'monthly', 'yearly', 'all'].includes(req.query.period) ? req.query.period : 'weekly';
  const kind = req.query.kind === 'real' ? 'real' : 'demo';
  if (kind === 'real' && !db.getSetting('real_trading_enabled', false)) {
    return res.json({ period, kind, rows: [], note: 'Real-money leaderboard is unavailable while real-money trading is disabled.' });
  }
  const since = { daily: 1, weekly: 7, monthly: 30, yearly: 365, all: 36500 }[period];
  const cutoff = new Date(Date.now() - since * 86400000).toISOString();
  const rows = db.all(`SELECT u.id, u.username, u.avatar_url, u.country,
      COUNT(t.id) AS trades, COALESCE(SUM(t.qty * t.entry_price),0) AS volume, COALESCE(SUM(t.pnl),0) AS pnl,
      COALESCE(SUM(CASE WHEN t.pnl > 0 THEN 1 ELSE 0 END),0) AS wins
    FROM trades t JOIN users u ON u.id = t.user_id
    WHERE t.account_kind = ? AND t.closed_at >= ? AND u.status = 'active'
    GROUP BY u.id HAVING COUNT(t.id) > 0
    ORDER BY volume DESC LIMIT 50`, [kind, cutoff]);
  res.json({
    period, kind,
    rows: rows.map((r, i) => ({
      rank: i + 1, username: r.username, avatarUrl: r.avatar_url, country: r.country, trades: r.trades,
      volume: round(r.volume), pnl: round(r.pnl), winRate: r.trades ? round((r.wins / r.trades) * 100, 1) : 0,
    })),
    note: kind === 'demo'
      ? 'Demo leaderboard ranks virtual trading activity. Figures are simulated practice results with no monetary value.'
      : 'Historical realized trading performance of verified accounts. Past performance does not guarantee future results.',
  });
}));
module.exports.leaderboardRouter = leaderboardRouter;
