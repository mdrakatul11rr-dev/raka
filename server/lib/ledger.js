'use strict';
/**
 * Double-entry ledger + multi-wallet balance management.
 * Every mutation to wallets.available / reserved / pending_withdrawal must be
 * paired with ledger legs that balance to zero (sum(debits) == sum(credits)).
 * Callers run `post()` inside db.tx() together with the wallet row update.
 */
const db = require('../db');
const { round } = require('./util');

const EPS = 0.000001;

function ensureWallet(userId, kind, currency = 'USD') {
  let w = db.get('SELECT * FROM wallets WHERE user_id = ? AND kind = ?', [userId, kind]);
  if (!w) {
    db.run('INSERT INTO wallets (user_id, kind, currency) VALUES (?, ?, ?)', [userId, kind, currency]);
    w = db.get('SELECT * FROM wallets WHERE user_id = ? AND kind = ?', [userId, kind]);
  }
  return w;
}

function getWallet(userId, kind) {
  return ensureWallet(userId, kind);
}

/**
 * post({ userId, type, description, refType, refId, legs })
 * legs: [{ account, direction: 'debit'|'credit', amount }]
 * Returns ledger transaction id.
 */
function post({ userId = null, type, description = null, refType = null, refId = null, legs }) {
  if (!Array.isArray(legs) || legs.length < 2) throw new Error('ledger requires at least two legs');
  let debit = 0, credit = 0;
  const normalized = legs.map((l) => {
    const amt = round(Math.abs(Number(l.amount)));
    if (!(amt > 0) || !Number.isFinite(amt)) throw new Error('invalid ledger amount');
    if (!l.account) throw new Error('ledger leg missing account');
    if (l.direction !== 'debit' && l.direction !== 'credit') throw new Error('invalid ledger direction');
    if (l.direction === 'debit') debit += amt; else credit += amt;
    return { account: String(l.account), direction: l.direction, amount: amt };
  });
  if (Math.abs(debit - credit) > EPS) {
    throw new Error(`unbalanced ledger transaction (debit ${debit.toFixed(2)} != credit ${credit.toFixed(2)})`);
  }
  const txRow = db.run(
    'INSERT INTO ledger_transactions (user_id, type, ref_type, ref_id, description) VALUES (?, ?, ?, ?, ?)',
    [userId, type, refType, refId, description]
  );
  const txId = txRow.lastInsertRowid;
  for (const l of normalized) {
    db.run('INSERT INTO ledger_entries (transaction_id, account_code, direction, amount) VALUES (?, ?, ?, ?)',
      [txId, l.account, l.direction, l.amount]);
  }
  return txId;
}

/** Adjust a wallet balance inside the caller's db.tx(); rejects negative balances. */
function moveWallet(userId, kind, delta) {
  const w = ensureWallet(userId, kind);
  const available = round(w.available + (delta.available || 0));
  const reserved = round(w.reserved + (delta.reserved || 0));
  const pending = round(w.pending_withdrawal + (delta.pending_withdrawal || 0));
  if (available < -EPS) throw new Error('insufficient available balance');
  if (reserved < -EPS) throw new Error('insufficient reserved balance');
  if (pending < -EPS) throw new Error('insufficient pending withdrawal balance');
  db.run('UPDATE wallets SET available = ?, reserved = ?, pending_withdrawal = ?, updated_at = ? WHERE id = ?',
    [Math.max(0, available), Math.max(0, reserved), Math.max(0, pending), db.nowIso(), w.id]);
  return { available: Math.max(0, available), reserved: Math.max(0, reserved), pending_withdrawal: Math.max(0, pending) };
}

function acct(userId, kind, bucket = 'available') {
  return `user:${userId}:${kind}:${bucket}`;
}

/** Grants starting virtual demo funds (never real money). */
function grantDemoFunds(userId, amount) {
  const w = ensureWallet(userId, 'demo');
  if (w.available > 0) return null;
  return db.tx(() => {
    moveWallet(userId, 'demo', { available: amount });
    return post({
      userId, type: 'demo_grant', description: 'Virtual demo account funding (no real value)',
      legs: [
        { account: 'platform:demo_issuance', direction: 'debit', amount },
        { account: acct(userId, 'demo', 'available'), direction: 'credit', amount },
      ],
    });
  });
}

function totalByAccountPrefix(prefix) {
  const row = db.get(
    `SELECT COALESCE(SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0) AS total
       FROM ledger_entries WHERE account_code LIKE ?`, [prefix + '%']);
  return round(row ? row.total : 0);
}

module.exports = { ensureWallet, getWallet, post, moveWallet, acct, grantDemoFunds, totalByAccountPrefix };
