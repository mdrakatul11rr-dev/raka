'use strict';
/** Transparent, admin-configurable fee engine. Charges are always quoted before use and recorded per fee code. */
const db = require('../db');
const { round } = require('./util');

function feeRow(code, method) {
  if (method) {
    const specific = db.get('SELECT * FROM fees WHERE code = ? AND method = ? AND is_active = 1', [code, method]);
    if (specific) return specific;
  }
  const generic = db.get('SELECT * FROM fees WHERE code = ? AND (method IS NULL OR method = "") AND is_active = 1', [code]);
  return generic || null;
}

function compute(amount, row) {
  const amt = Math.max(0, Number(amount) || 0);
  if (!row) return { pct: 0, fixed: 0, feeAmount: 0, netAmount: round(amt) };
  const feeAmount = round(amt * (Number(row.pct) || 0) / 100 + (Number(row.fixed) || 0));
  return {
    pct: Number(row.pct) || 0,
    fixed: Number(row.fixed) || 0,
    feeAmount: Math.min(feeAmount, amt),
    netAmount: round(Math.max(0, amt - feeAmount)),
  };
}

function quoteDeposit(method, amount) {
  return compute(amount, feeRow('deposit_fee', method));
}
function quoteWithdrawal(method, amount) {
  return compute(amount, feeRow('withdrawal_fee', method));
}
function quoteConversion(amount) {
  return compute(amount, feeRow('conversion_fee'));
}
/** Commission charged when opening a position: notional * account-type commission pct. */
function quoteTradeCommission(accountTypeRow, notional) {
  const pct = accountTypeRow ? Number(accountTypeRow.commission_pct) || 0 : 0;
  const amount = round(Math.max(0, Number(notional) || 0) * pct / 100);
  return { pct, amount };
}

function listFees() {
  return db.all('SELECT * FROM fees ORDER BY scope, code, method');
}

function recordFee({ userId, feeCode, method, baseAmount, feeAmount, refType, refId, ledgerTxId }) {
  if (!(feeAmount > 0)) return null;
  return db.run(
    `INSERT INTO fees_ledger (user_id, fee_code, method, base_amount, fee_amount, ref_type, ref_id, ledger_tx_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, feeCode, method || null, round(baseAmount), round(feeAmount), refType || null, refId || null, ledgerTxId || null]
  );
}

module.exports = { feeRow, compute, quoteDeposit, quoteWithdrawal, quoteConversion, quoteTradeCommission, listFees, recordFee };
