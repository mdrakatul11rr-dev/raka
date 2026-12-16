'use strict';
/**
 * Deposits, withdrawals, fees and payment provider adapters.
 * Real funds are never credited from user-supplied references. In sandbox mode every
 * payment is labelled as a test flow and awaits operator review; in live mode the
 * provider webhook/verification confirms settlement before credit.
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const fees = require('../lib/fees');
const { clean, round, num, ref, rateLimit, ApiError } = require('../lib/util');

const router = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function stripeConfigured() { return !!process.env.STRIPE_SECRET_KEY; }

function publicProvider(p) {
  let config = {};
  try { config = JSON.parse(p.config_json || '{}'); } catch (_) {}
  return {
    code: p.code, name: p.name, kind: p.kind, status: p.status, feePct: p.fee_pct,
    isActive: !!p.is_active, sort: p.sort, instructions: p.instructions,
    requiresProof: !!config.requires_proof, currency: config.currency || 'USD',
    live: p.status === 'live' && (p.kind === 'card' ? stripeConfigured() : !!config.settlement_verified),
  };
}

router.get('/methods', auth.requireAuth, h(async (req, res) => {
  const providers = db.all('SELECT * FROM payment_providers WHERE is_active = 1 ORDER BY sort').map(publicProvider);
  res.json({
    providers,
    mode: db.getSetting('payments_mode', 'sandbox'),
    stripeCheckoutAvailable: stripeConfigured(),
    demoNotice: 'Sandbox mode: no real funds are collected, credited or paid out in this environment.',
  });
}));

router.post('/deposit/quote', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  const method = clean(b.method, 30).toLowerCase();
  const amount = num(b.amount);
  const provider = db.get('SELECT * FROM payment_providers WHERE code = ? AND is_active = 1', [method]);
  if (!provider) throw new ApiError(400, 'Select an available payment method.');
  const min = Number(db.getSetting('deposit_min', 10)), max = Number(db.getSetting('deposit_max', 10000));
  if (!(amount >= min)) throw new ApiError(400, `Minimum deposit is $${min}.`);
  if (amount > max) throw new ApiError(400, `Maximum deposit is $${max} per transaction.`);
  const q = fees.quoteDeposit(method, amount);
  res.json({ method, provider: publicProvider(provider), amount: round(amount), feePct: q.pct, feeAmount: q.feeAmount, netAmount: q.netAmount, totalCharged: round(amount) });
}));

router.post('/deposits', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`deposit:${req.user.id}`, 12, 60 * 60 * 1000)) throw new ApiError(429, 'Too many deposit requests. Please try again later.');
  const b = req.body || {};
  const method = clean(b.method, 30).toLowerCase();
  const amount = num(b.amount);
  const provider = db.get('SELECT * FROM payment_providers WHERE code = ? AND is_active = 1', [method]);
  if (!provider) throw new ApiError(400, 'Select an available payment method.');
  const min = Number(db.getSetting('deposit_min', 10)), max = Number(db.getSetting('deposit_max', 10000));
  if (!(amount >= min)) throw new ApiError(400, `Minimum deposit is $${min}.`);
  if (amount > max) throw new ApiError(400, `Maximum deposit is $${max} per transaction.`);
  const pendingCount = db.get("SELECT COUNT(*) AS c FROM deposits WHERE user_id = ? AND status = 'pending'", [req.user.id]);
  if (pendingCount.c >= 5) throw new ApiError(400, 'You already have 5 deposits awaiting confirmation.');
  const q = fees.quoteDeposit(method, amount);
  const providerConfig = (() => { try { return JSON.parse(provider.config_json || '{}'); } catch (_) { return {}; } })();
  const mode = db.getSetting('payments_mode', 'sandbox');
  const isStripe = provider.kind === 'card' && stripeConfigured() && mode === 'live';

  let providerRef = null;
  let checkoutUrl = null;
  if (isStripe) {
    const form = new URLSearchParams({
      mode: 'payment',
      success_url: `${req.protocol}://${req.get('host')}/app/deposit?status=pending&ref=${'TRD-' + Date.now()}`,
      cancel_url: `${req.protocol}://${req.get('host')}/app/deposit?status=cancelled`,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(Math.round(amount * 100)),
      'line_items[0][price_data][product_data][name]': 'TRADE RAKA account deposit',
      'metadata[user_id]': String(req.user.id),
    });
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
      signal: AbortSignal.timeout(12000),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (r && r.ok && j && j.url) { checkoutUrl = j.url; providerRef = j.id; }
    else throw new ApiError(502, 'The card payment provider did not accept the checkout request. No deposit was created.');
  }

  const reference = ref('DEP');
  const r = db.run(`INSERT INTO deposits (user_id, ref, method, amount, fee_pct, fee_amount, net_amount, status, provider_ref, user_note)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [req.user.id, reference, method, amount, q.pct, q.feeAmount, q.netAmount, providerRef, clean(b.userNote, 300) || null]);
  const dep = db.get('SELECT * FROM deposits WHERE id = ?', [r.lastInsertRowid]);
  auth.audit(req.user.id, 'deposit.created', req, { ref: reference, method, amount });
  auth.notify(req.user.id, 'deposit', 'Deposit request received',
    `Reference ${reference} for $${round(amount)} via ${provider.name}. ${mode === 'sandbox' ? 'Sandbox mode — funds are credited only after operator verification.' : 'Funds are credited once the payment provider confirms settlement.'}`);
  res.status(201).json({
    deposit: dep, instructions: provider.instructions, mode, sandbox: mode !== 'live',
    stripeCheckoutUrl: checkoutUrl, paymentProofRequired: !!providerConfig.requires_proof,
    userNote: 'Never send funds to any address or account not shown by an official TRADE RAKA payment instruction. Upload proof only as supporting evidence — it does not credit your account by itself.',
  });
}));

router.post('/deposits/:id/proof', auth.requireAuth, h(async (req, res) => {
  const dep = db.get('SELECT * FROM deposits WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  if (!dep) throw new ApiError(404, 'Deposit not found.');
  if (dep.status !== 'pending') throw new ApiError(400, 'Only pending deposits can be updated.');
  const note = clean((req.body || {}).note, 500);
  if (!note) throw new ApiError(400, 'Enter the payment reference or transfer details.');
  db.run('UPDATE deposits SET user_note = ? WHERE id = ?', [note, dep.id]);
  auth.audit(req.user.id, 'deposit.proof_note', req, { ref: dep.ref });
  res.json({ ok: true, deposit: db.get('SELECT * FROM deposits WHERE id = ?', [dep.id]) });
}));

router.post('/withdrawal/quote', auth.requireAuth, h(async (req, res) => {
  const b = req.body || {};
  const method = clean(b.method, 30).toLowerCase();
  const amount = num(b.amount);
  const provider = db.get('SELECT * FROM payment_providers WHERE code = ? AND is_active = 1', [method]);
  if (!provider) throw new ApiError(400, 'Select an available withdrawal method.');
  const min = Number(db.getSetting('withdrawal_min', 20)), max = Number(db.getSetting('withdrawal_max', 5000));
  if (!(amount >= min)) throw new ApiError(400, `Minimum withdrawal is $${min}.`);
  if (amount > max) throw new ApiError(400, `Maximum withdrawal is $${max} per request.`);
  const q = fees.quoteWithdrawal(method, amount);
  res.json({ method, provider: publicProvider(provider), amount: round(amount), feePct: q.pct, feeAmount: q.feeAmount, netAmount: q.netAmount });
}));

router.post('/withdrawals', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`withdraw:${req.user.id}`, 10, 60 * 60 * 1000)) throw new ApiError(429, 'Too many withdrawal requests. Please try again later.');
  const b = req.body || {};
  const method = clean(b.method, 30).toLowerCase();
  const amount = num(b.amount);
  const provider = db.get('SELECT * FROM payment_providers WHERE code = ? AND is_active = 1', [method]);
  if (!provider) throw new ApiError(400, 'Select an available withdrawal method.');
  const kyc = db.get("SELECT * FROM kyc_verifications WHERE user_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 1", [req.user.id]);
  if (!kyc) throw new ApiError(403, 'Identity verification must be approved before a withdrawal can be requested.');
  if (req.user.status !== 'active') throw new ApiError(403, 'Your account is currently restricted. Contact support.');
  const min = Number(db.getSetting('withdrawal_min', 20)), max = Number(db.getSetting('withdrawal_max', 5000));
  if (!(amount >= min)) throw new ApiError(400, `Minimum withdrawal is $${min}.`);
  if (amount > max) throw new ApiError(400, `Maximum withdrawal is $${max} per request.`);
  const dest = b.destination && typeof b.destination === 'object' ? b.destination : {};
  const destination = {};
  if (provider.kind === 'bank') {
    destination.accountName = clean(dest.accountName, 120);
    destination.bankName = clean(dest.bankName, 120);
    destination.accountNumber = clean(dest.accountNumber, 40);
    destination.iban = clean(dest.iban, 40);
    destination.swift = clean(dest.swift, 20);
    if (!destination.accountName || !destination.bankName || !(destination.accountNumber || destination.iban)) {
      throw new ApiError(400, 'Bank name, account holder name and account number or IBAN are required.');
    }
  } else if (provider.kind === 'mobile_wallet' || provider.kind === 'mobile') {
    destination.accountName = clean(dest.accountName, 120);
    destination.mobileNumber = clean(dest.mobileNumber, 24);
    if (!destination.accountName || !destination.mobileNumber) throw new ApiError(400, 'Mobile wallet number and account holder name are required.');
    if (!/^\+?[0-9\s-]{8,20}$/.test(destination.mobileNumber)) throw new ApiError(400, 'Enter a valid mobile wallet number.');
  } else if (provider.kind === 'crypto') {
    destination.walletAddress = clean(dest.walletAddress, 120);
    destination.network = clean(dest.network, 30);
    if (!destination.walletAddress || destination.walletAddress.length < 20) throw new ApiError(400, 'Enter a valid USDT wallet address.');
    if (!destination.network) throw new ApiError(400, 'Select the blockchain network for the payout.');
  } else {
    destination.holder = clean(dest.holder || req.user.full_name, 120);
    destination.details = clean(dest.details, 300);
    if (!destination.details) throw new ApiError(400, 'Enter the payout destination details.');
  }
  const pending = db.get("SELECT COUNT(*) AS c FROM withdrawals WHERE user_id = ? AND status IN ('pending','approved')", [req.user.id]);
  if (pending.c >= 3) throw new ApiError(400, 'You already have withdrawals awaiting settlement.');
  const q = fees.quoteWithdrawal(method, amount);
  const reference = ref('WDR');

  const wd = db.tx(() => {
    const w = ledger.getWallet(req.user.id, 'real');
    if (w.available + 1e-9 < amount) throw new ApiError(400, 'Insufficient available real balance for this withdrawal plus fees.');
    ledger.moveWallet(req.user.id, 'real', { available: -amount, pending_withdrawal: q.netAmount });
    const r = db.run(`INSERT INTO withdrawals (user_id, ref, method, amount, fee_pct, fee_amount, net_amount, destination_json, status)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [req.user.id, reference, method, amount, q.pct, q.feeAmount, q.netAmount, JSON.stringify(destination)]);
    const id = r.lastInsertRowid;
    const legs = [
      { account: ledger.acct(req.user.id, 'real', 'available'), direction: 'debit', amount },
      { account: ledger.acct(req.user.id, 'real', 'pending_withdrawal'), direction: 'credit', amount: q.netAmount },
    ];
    if (q.feeAmount > 0) legs.push({ account: 'platform:fee_revenue:withdrawal', direction: 'credit', amount: q.feeAmount });
    const tx = ledger.post({ userId: req.user.id, type: 'withdrawal_request', description: `Withdrawal request ${reference} (${method}) net $${q.netAmount}`, refType: 'withdrawal', refId: id, legs });
    if (q.feeAmount > 0) fees.recordFee({ userId: req.user.id, feeCode: 'withdrawal_fee', method, baseAmount: amount, feeAmount: q.feeAmount, refType: 'withdrawal', refId: id, ledgerTxId: tx });
    return db.get('SELECT * FROM withdrawals WHERE id = ?', [id]);
  });
  auth.audit(req.user.id, 'withdrawal.requested', req, { ref: reference, method, amount, fee: q.feeAmount });
  auth.notify(req.user.id, 'withdrawal', 'Withdrawal request submitted',
    `Reference ${reference}: $${round(amount)} requested via ${provider.name}. Fee $${q.feeAmount}; net payout $${q.netAmount}. Awaiting compliance and finance review.`);
  res.status(201).json({ withdrawal: wd });
}));

router.get('/history', auth.requireAuth, h(async (req, res) => {
  const deposits = db.all('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]);
  const withdrawals = db.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]);
  const feeRows = db.all('SELECT * FROM fees_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 200', [req.user.id]);
  res.json({
    deposits, withdrawals: withdrawals.map((w) => ({ ...w, destination: JSON.parse(w.destination_json || '{}') })),
    fees: feeRows.map((f) => ({ ...f, base_amount: round(f.base_amount), fee_amount: round(f.fee_amount) })),
    mode: db.getSetting('payments_mode', 'sandbox'),
  });
}));

router.get('/receipt/:type/:id', auth.requireAuth, h(async (req, res) => {
  const type = req.params.type;
  if (type === 'deposit') {
    const d = db.get('SELECT * FROM deposits WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
    if (!d) throw new ApiError(404, 'Receipt not found.');
    return res.json({ receipt: {
      reference: d.ref, type: 'deposit', method: d.method, amount: round(d.amount), feePct: d.fee_pct, feeAmount: round(d.fee_amount),
      netAmount: round(d.net_amount), status: d.status, date: d.created_at, providerReference: d.provider_ref || null,
    } });
  }
  if (type === 'withdrawal') {
    const w = db.get('SELECT * FROM withdrawals WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
    if (!w) throw new ApiError(404, 'Receipt not found.');
    return res.json({ receipt: {
      reference: w.ref, type: 'withdrawal', method: w.method, amount: round(w.amount), feePct: w.fee_pct, feeAmount: round(w.fee_amount),
      netAmount: round(w.net_amount), status: w.status, date: w.created_at, paidReference: w.paid_ref || null,
    } });
  }
  throw new ApiError(400, 'Unknown receipt type.');
}));

/* ------------------------- Stripe webhook (live mode) ------------------------- */
async function handleStripeWebhook(req, res) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!process.env.STRIPE_SECRET_KEY || !secret) return res.status(503).json({ error: 'Stripe is not configured.' });
  const sig = String(req.headers['stripe-signature'] || '');
  const raw = req.rawBody || Buffer.alloc(0);
  const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw.toString('utf8')}`).digest('hex');
  if (!parts.v1 || expected.length !== parts.v1.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))) {
    return res.status(400).json({ error: 'Invalid webhook signature.' });
  }
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch (_) { return res.status(400).json({ error: 'Invalid payload.' }); }
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const providerRef = session.id;
    const deposit = db.get('SELECT * FROM deposits WHERE provider_ref = ?', [providerRef]);
    if (deposit && deposit.status === 'pending' && session.payment_status === 'paid') {
      const paidAmount = Number(session.amount_total || 0) / 100;
      if (paidAmount + 0.01 >= deposit.amount) settleDeposit(deposit, 'stripe', `Stripe settlement ${providerRef}`);
    }
  }
  res.json({ received: true });
}

/**
 * Credit a deposit only after independent settlement confirmation (provider webhook or operator).
 * Exported for admin review to reuse the same audited path.
 */
function settleDeposit(deposit, providerRef, note) {
  const now = db.nowIso();
  return db.tx(() => {
    const dep = db.get('SELECT * FROM deposits WHERE id = ?', [deposit.id]);
    if (dep.status !== 'pending') throw new ApiError(409, 'Deposit is no longer pending.');
    const u = db.get('SELECT * FROM users WHERE id = ?', [dep.user_id]);
    ledger.moveWallet(dep.user_id, 'real', { available: dep.net_amount });
    const legs = [
      { account: 'platform:client_funds', direction: 'debit', amount: dep.amount },
      { account: ledger.acct(dep.user_id, 'real', 'available'), direction: 'credit', amount: dep.net_amount },
    ];
    if (dep.fee_amount > 0) legs.push({ account: 'platform:fee_revenue:deposit', direction: 'credit', amount: dep.fee_amount });
    const tx = ledger.post({ userId: dep.user_id, type: 'deposit', description: `Deposit ${dep.ref} via ${dep.method}`, refType: 'deposit', refId: dep.id, legs });
    if (dep.fee_amount > 0) fees.recordFee({ userId: dep.user_id, feeCode: 'deposit_fee', method: dep.method, baseAmount: dep.amount, feeAmount: dep.fee_amount, refType: 'deposit', refId: dep.id, ledgerTxId: tx });
    db.run("UPDATE deposits SET status = 'completed', provider_ref = COALESCE(?, provider_ref), reviewed_at = ?, review_note = ?, credited_at = ? WHERE id = ?",
      [providerRef || null, now, note || null, now, dep.id]);
    // Account type upgrade eligibility based on verified real deposits
    const totalDep = db.get("SELECT COALESCE(SUM(amount),0) AS t FROM deposits WHERE user_id = ? AND status = 'completed'", [dep.user_id]);
    const eligible = db.all('SELECT * FROM account_types WHERE code != ? AND min_deposit <= ? ORDER BY min_deposit DESC LIMIT 1', ['demo', totalDep.t]);
    if (eligible[0] && u.account_type_id !== eligible[0].id) {
      db.run('UPDATE users SET account_type_id = ? WHERE id = ?', [eligible[0].id, dep.user_id]);
    }
    // Referral deposit commission (only from verified real deposits, where enabled)
    const depPct = Number(db.getSetting('referral_deposit_commission_pct', 0));
    if (u.referred_by && depPct > 0) {
      const comm = round(dep.amount * depPct / 100);
      if (comm > 0) {
        const refUser = db.get('SELECT id FROM users WHERE id = ?', [u.referred_by]);
        if (refUser) {
          ledger.moveWallet(refUser.id, 'real', { available: comm });
          ledger.post({ userId: refUser.id, type: 'referral_commission', description: `Referral deposit commission (${depPct}%) from ${u.username}`, refType: 'deposit', refId: dep.id, legs: [
            { account: 'platform:fee_revenue:referral', direction: 'debit', amount: comm },
            { account: ledger.acct(refUser.id, 'real', 'available'), direction: 'credit', amount: comm },
          ] });
          db.run("INSERT INTO affiliate_commissions (user_id, referee_id, source_type, source_id, base_amount, pct, amount, level, status) VALUES (?, ?, 'deposit', ?, ?, ?, ?, 1, 'credited')",
            [refUser.id, u.id, dep.id, dep.amount, depPct, comm]);
        }
      }
    }
    auth.notify(dep.user_id, 'deposit', 'Deposit confirmed', `$${round(dep.amount)} received via ${dep.method}. Fee $${round(dep.fee_amount)}; $${round(dep.net_amount)} credited to your real-money wallet. Ref ${dep.ref}.`);
    auth.audit(dep.user_id, 'deposit.credited', null, { ref: dep.ref, amount: dep.amount, by: 'system' });
    return db.get('SELECT * FROM deposits WHERE id = ?', [dep.id]);
  });
}

function rejectDeposit(depositId, adminUserId, reason) {
  return db.tx(() => {
    const dep = db.get('SELECT * FROM deposits WHERE id = ?', [depositId]);
    if (!dep) throw new ApiError(404, 'Deposit not found.');
    if (dep.status !== 'pending') throw new ApiError(409, 'Deposit is no longer pending.');
    db.run("UPDATE deposits SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?", [adminUserId, db.nowIso(), reason, dep.id]);
    auth.notify(dep.user_id, 'deposit', 'Deposit request rejected', `Reference ${dep.ref}: ${reason}`);
    return db.get('SELECT * FROM deposits WHERE id = ?', [dep.id]);
  });
}

function markWithdrawalPaid(withdrawalId, adminUserId, paidRef, note) {
  return db.tx(() => {
    const w = db.get('SELECT * FROM withdrawals WHERE id = ?', [withdrawalId]);
    if (!w) throw new ApiError(404, 'Withdrawal not found.');
    if (!['pending', 'approved'].includes(w.status)) throw new ApiError(409, 'Withdrawal is already finalised.');
    const now = db.nowIso();
    db.run("UPDATE withdrawals SET status = 'approved', reviewed_by = ?, reviewed_at = COALESCE(reviewed_at, ?), review_note = COALESCE(?, review_note) WHERE id = ?", [adminUserId, now, note || null, w.id]);
    ledger.moveWallet(w.user_id, 'real', { pending_withdrawal: -w.net_amount });
    ledger.post({ userId: w.user_id, type: 'withdrawal_paid', description: `Withdrawal ${w.ref} paid (net $${w.net_amount} via ${w.method})`, refType: 'withdrawal', refId: w.id, legs: [
      { account: ledger.acct(w.user_id, 'real', 'pending_withdrawal'), direction: 'debit', amount: w.net_amount },
      { account: 'platform:client_funds', direction: 'credit', amount: w.net_amount },
    ] });
    db.run("UPDATE withdrawals SET status = 'paid', reviewed_by = ?, reviewed_at = ?, paid_ref = ?, review_note = COALESCE(?, review_note), completed_at = ? WHERE id = ?",
      [adminUserId, now, paidRef || null, note || null, now, w.id]);
    auth.notify(w.user_id, 'withdrawal', 'Withdrawal completed', `Reference ${w.ref}: $${w.net_amount} sent via ${w.method}. Reference: ${paidRef || 'n/a'}.`);
    return db.get('SELECT * FROM withdrawals WHERE id = ?', [w.id]);
  });
}

function rejectWithdrawal(withdrawalId, adminUserId, reason) {
  return db.tx(() => {
    const w = db.get('SELECT * FROM withdrawals WHERE id = ?', [withdrawalId]);
    if (!w) throw new ApiError(404, 'Withdrawal not found.');
    if (!['pending', 'approved'].includes(w.status)) throw new ApiError(409, 'Withdrawal is already finalised.');
    ledger.moveWallet(w.user_id, 'real', { pending_withdrawal: -w.net_amount, available: w.amount });
    const legs = [
      { account: ledger.acct(w.user_id, 'real', 'pending_withdrawal'), direction: 'debit', amount: w.net_amount },
      { account: ledger.acct(w.user_id, 'real', 'available'), direction: 'credit', amount: w.amount },
    ];
    if (w.fee_amount > 0) legs.push({ account: 'platform:fee_revenue:withdrawal', direction: 'debit', amount: w.fee_amount });
    ledger.post({ userId: w.user_id, type: 'withdrawal_rejected', description: `Withdrawal ${w.ref} rejected — funds returned`, refType: 'withdrawal', refId: w.id, legs });
    db.run("UPDATE withdrawals SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ?, completed_at = ? WHERE id = ?",
      [adminUserId, db.nowIso(), reason, db.nowIso(), w.id]);
    auth.notify(w.user_id, 'withdrawal', 'Withdrawal rejected', `Reference ${w.ref}: ${reason}. The full amount $${round(w.amount)} was returned to your available balance.`);
    return db.get('SELECT * FROM withdrawals WHERE id = ?', [w.id]);
  });
}

module.exports = router;
module.exports.stripeWebhook = handleStripeWebhook;
module.exports.settleDeposit = settleDeposit;
module.exports.rejectDeposit = rejectDeposit;
module.exports.markWithdrawalPaid = markWithdrawalPaid;
module.exports.rejectWithdrawal = rejectWithdrawal;
