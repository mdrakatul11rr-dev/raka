'use strict';
/**
 * Trading engine.
 *
 * DEMO trading executes against real provider quotes with virtual funds.
 * REAL-MONEY trading is disabled unless the operator has (a) enabled
 * real_trading_enabled, (b) configured an active execution provider, and
 * (c) the account holder has an approved KYC record. No fills are ever
 * simulated for real accounts: without a live execution provider configured
 * and verified, real orders are rejected with an explicit error.
 */
const db = require('../db');
const ledger = require('./ledger');
const fees = require('./fees');
const market = require('./market');
const auth = require('./auth');
const { round, ApiError, num } = require('./util');

const ACCEPTED_TYPES = ['market', 'limit', 'stop'];

function accountTypeFor(userId) {
  return db.get('SELECT at.* FROM account_types at JOIN users u ON u.account_type_id = at.id WHERE u.id = ?', [userId])
    || db.get('SELECT * FROM account_types WHERE code = ?', ['standard']);
}

function realTradingBlockReason(user) {
  if (!db.getSetting('real_trading_enabled', false)) return 'Real-money trading is disabled: the operator has not yet enabled licensed real-money execution.';
  const provider = db.get("SELECT * FROM execution_providers WHERE kind = 'real_execution' AND is_active = 1 AND status = 'operational'");
  if (!provider) return 'Real-money trading is disabled: no licensed execution provider is configured and operational.';
  const kyc = db.get('SELECT status FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1', [user.id]);
  if (!kyc || kyc.status !== 'approved') return 'Real-money trading requires an approved identity verification (KYC).';
  return null;
}

function binaryBlockReason() {
  if (!db.getSetting('binary_options_enabled', false)) return 'Binary options are disabled: this product is only available in jurisdictions where it is legally permitted and requires an approved pricing/settlement provider.';
  const provider = db.get("SELECT * FROM execution_providers WHERE kind = 'binary' AND is_active = 1 AND status = 'operational'");
  if (!provider) return 'Binary options are disabled: no approved pricing and settlement provider is configured.';
  return null;
}

function getAccount(userId, kind = 'demo') {
  const wallet = ledger.getWallet(userId, kind);
  const positions = db.all("SELECT * FROM positions WHERE user_id = ? AND account_kind = ? AND status = 'open' ORDER BY id DESC", [userId, kind]);
  let floating = 0;
  const enriched = positions.map((p) => {
    const q = market.peekQuote(p.symbol);
    const mark = q ? (p.side === 'buy' ? q.bid : q.ask) : null;
    const pnl = mark !== null ? round((mark - p.entry_price) * p.qty * (p.side === 'buy' ? 1 : -1)) : 0;
    floating += pnl;
    return {
      id: p.id, symbol: p.symbol, side: p.side, qty: p.qty, entryPrice: p.entry_price, leverage: p.leverage,
      margin: p.margin, stopLoss: p.stop_loss, takeProfit: p.take_profit, commission: p.commission,
      openedAt: p.opened_at, markPrice: mark, unrealizedPnl: pnl, pnlPct: p.margin ? round((pnl / p.margin) * 100) : 0,
    };
  });
  const equity = round(wallet.available + wallet.reserved + floating);
  return {
    kind,
    currency: wallet.currency,
    balance: round(wallet.available + wallet.reserved + wallet.pending_withdrawal),
    available: round(wallet.available),
    reserved: round(wallet.reserved),
    pendingWithdrawal: round(wallet.pending_withdrawal),
    floatingPnl: round(floating),
    equity,
    usedMargin: round(wallet.reserved),
    freeMargin: round(equity - wallet.reserved),
    marginLevel: wallet.reserved > 0 ? round((equity / wallet.reserved) * 100) : null,
    positions: enriched,
  };
}

function validateOrderInput(user, input) {
  const symbol = String(input.symbol || '').toUpperCase();
  const asset = market.assetBySymbol(symbol);
  if (!asset) throw new ApiError(400, 'Unknown or inactive trading instrument.');
  const side = String(input.side || '').toLowerCase();
  if (side !== 'buy' && side !== 'sell') throw new ApiError(400, 'Side must be buy or sell.');
  const type = String(input.type || 'market').toLowerCase();
  if (!ACCEPTED_TYPES.includes(type)) throw new ApiError(400, 'Order type must be market, limit or stop.');
  const qty = num(input.qty);
  const minQty = Number(db.getSetting('trading_min_qty', 0.01));
  if (!(qty >= minQty) || qty > 100000) throw new ApiError(400, `Quantity must be at least ${minQty}.`);
  const accountType = accountTypeFor(user.id);
  const cap = Math.min(Number(accountType.max_leverage) || 1, Number(db.getSetting('trading_max_leverage_cap', 200)) || 200);
  let leverage = input.leverage === undefined || input.leverage === null || input.leverage === '' ? cap : num(input.leverage);
  if (!(leverage >= 1)) throw new ApiError(400, 'Leverage must be at least 1.');
  if (leverage > cap) throw new ApiError(400, `Leverage exceeds the maximum of ${cap}x for your account type.`);
  let price = null;
  if (type !== 'market') {
    price = num(input.price);
    if (!(price > 0)) throw new ApiError(400, 'Limit and stop orders require a positive trigger price.');
  }
  const stopLoss = input.stopLoss === undefined || input.stopLoss === null || input.stopLoss === '' ? null : num(input.stopLoss);
  const takeProfit = input.takeProfit === undefined || input.takeProfit === null || input.takeProfit === '' ? null : num(input.takeProfit);
  if (stopLoss !== null && !(stopLoss > 0)) throw new ApiError(400, 'Stop loss must be positive.');
  if (takeProfit !== null && !(takeProfit > 0)) throw new ApiError(400, 'Take profit must be positive.');
  return { asset, symbol, side, type, qty, price, stopLoss, takeProfit, leverage, accountType };
}

function placeOrder(user, input) {
  const v = validateOrderInput(user, input);
  const kind = input.accountKind === 'real' ? 'real' : 'demo';
  if (kind === 'real') {
    const reason = realTradingBlockReason(user);
    if (reason) throw new ApiError(403, reason, { code: 'REAL_TRADING_DISABLED' });
  }
  return db.tx(() => {
    const now = db.nowIso();
    const orderRes = db.run(
      `INSERT INTO orders (user_id, account_kind, symbol, side, type, qty, price, stop_loss, take_profit, leverage, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [user.id, kind, v.symbol, v.side, v.type, v.qty, v.price, v.stopLoss, v.takeProfit, v.leverage, now, now]);
    const orderId = orderRes.lastInsertRowid;
    if (v.type === 'market') {
      const quote = market.peekQuote(v.symbol);
      if (!quote) {
        db.run("UPDATE orders SET status = 'rejected', reject_reason = ?, updated_at = ? WHERE id = ?", ['Market data unavailable', now, orderId]);
        throw new ApiError(503, `Market data is currently unavailable for ${v.symbol}. No order was placed.`);
      }
      return fillOrder(db.get('SELECT * FROM orders WHERE id = ?', [orderId]), quote, v.accountType);
    }
    // Pending order: validate tradability but reserve margin only when triggered.
    db.run("UPDATE orders SET status = 'open' WHERE id = ?", [orderId]);
    return { order: db.get('SELECT * FROM orders WHERE id = ?', [orderId]), position: null };
  });
}

function fillOrder(order, quote, accountTypeRow) {
  const now = db.nowIso();
  const at = accountTypeRow || accountTypeFor(order.user_id);
  const fillPrice = round(order.side === 'buy' ? quote.ask : quote.bid, 6);
  const notional = round(fillPrice * order.qty);
  const commission = fees.quoteTradeCommission(at, notional).amount;
  const margin = round(notional / (Number(order.leverage) || 1));
  const wallet = ledger.getWallet(order.user_id, order.account_kind);
  if (wallet.available + 1e-9 < margin + commission) {
    db.run("UPDATE orders SET status = 'rejected', reject_reason = ?, updated_at = ? WHERE id = ?", ['Insufficient free margin', now, order.id]);
    throw new ApiError(400, 'Insufficient free margin for this order.');
  }
  // sanity checks on attached SL/TP
  if (order.stop_loss) {
    if (order.side === 'buy' && order.stop_loss >= fillPrice) throw new ApiError(400, 'Stop loss for a buy must be below the entry price.');
    if (order.side === 'sell' && order.stop_loss <= fillPrice) throw new ApiError(400, 'Stop loss for a sell must be above the entry price.');
  }
  if (order.take_profit) {
    if (order.side === 'buy' && order.take_profit <= fillPrice) throw new ApiError(400, 'Take profit for a buy must be above the entry price.');
    if (order.side === 'sell' && order.take_profit >= fillPrice) throw new ApiError(400, 'Take profit for a sell must be below the entry price.');
  }
  ledger.moveWallet(order.user_id, order.account_kind, { available: -(margin + commission), reserved: margin });
  const legs = [
    { account: ledger.acct(order.user_id, order.account_kind, 'available'), direction: 'debit', amount: margin },
    { account: ledger.acct(order.user_id, order.account_kind, 'reserved'), direction: 'credit', amount: margin },
  ];
  if (commission > 0) {
    legs.push({ account: ledger.acct(order.user_id, order.account_kind, 'available'), direction: 'debit', amount: commission });
    legs.push({ account: 'platform:fee_revenue:trading_commission', direction: 'credit', amount: commission });
  }
  const posRes = db.run(
    `INSERT INTO positions (user_id, account_kind, order_id, symbol, side, qty, entry_price, leverage, margin, stop_loss, take_profit, commission, status, opened_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    [order.user_id, order.account_kind, order.id, order.symbol, order.side, order.qty, fillPrice, order.leverage, margin,
      order.stop_loss, order.take_profit, commission, now]);
  const positionId = posRes.lastInsertRowid;
  const ledgerTx = ledger.post({
    userId: order.user_id,
    type: order.account_kind === 'real' ? 'real_trade_open' : 'demo_trade_open',
    description: `${order.side.toUpperCase()} ${order.qty} ${order.symbol} @ ${fillPrice}`,
    refType: 'position', refId: positionId, legs,
  });
  if (commission > 0) {
    fees.recordFee({ userId: order.user_id, feeCode: 'trading_commission', baseAmount: notional, feeAmount: commission, refType: 'position', refId: positionId, ledgerTxId: ledgerTx });
  }
  db.run("UPDATE orders SET status = 'filled', fill_price = ?, filled_qty = ?, slippage = 0, updated_at = ? WHERE id = ?", [fillPrice, order.qty, now, order.id]);
  return { order: db.get('SELECT * FROM orders WHERE id = ?', [order.id]), position: db.get('SELECT * FROM positions WHERE id = ?', [positionId]) };
}

function closePosition(user, positionId, opts = {}) {
  const pos = db.get('SELECT * FROM positions WHERE id = ? AND user_id = ?', [positionId, user.id]);
  if (!pos) throw new ApiError(404, 'Position not found.');
  if (pos.status !== 'open') throw new ApiError(400, 'Position is already closed.');
  const quote = opts.quote || market.peekQuote(pos.symbol);
  if (!quote) throw new ApiError(503, `Market data is currently unavailable for ${pos.symbol}; the position was not closed.`);
  return closePositionWithQuote(pos, quote, opts.reason || 'manual');
}

function closePositionWithQuote(pos, quote, reason) {
  const now = db.nowIso();
  const exitPrice = round(pos.side === 'buy' ? quote.bid : quote.ask, 6);
  let pnl = round((exitPrice - pos.entry_price) * pos.qty * (pos.side === 'buy' ? 1 : -1));
  const maxLoss = -round(pos.margin);
  if (pnl < maxLoss) pnl = maxLoss; // protective liquidation
  const back = round(pos.margin + pnl);
  return db.tx(() => {
    ledger.moveWallet(pos.user_id, pos.account_kind, { reserved: -pos.margin, available: back });
    const counter = pos.account_kind === 'real' ? 'platform:client_clearing' : 'platform:demo_clearing';
    const legs = [
      { account: ledger.acct(pos.user_id, pos.account_kind, 'reserved'), direction: 'debit', amount: pos.margin },
    ];
    if (pnl >= 0) {
      legs.push({ account: counter, direction: 'debit', amount: round(pos.margin + pnl) });
      legs.push({ account: ledger.acct(pos.user_id, pos.account_kind, 'available'), direction: 'credit', amount: round(pos.margin + pnl) });
    } else {
      legs.push({ account: ledger.acct(pos.user_id, pos.account_kind, 'available'), direction: 'credit', amount: round(pos.margin + pnl) });
      legs.push({ account: counter, direction: 'credit', amount: round(-pnl) });
    }
    ledger.post({
      userId: pos.user_id,
      type: pos.account_kind === 'real' ? 'real_trade_close' : 'demo_trade_close',
      description: `Close ${pos.side.toUpperCase()} ${pos.qty} ${pos.symbol} @ ${exitPrice} (${reason}) P/L ${pnl}`,
      refType: 'position', refId: pos.id, legs,
    });
    db.run("UPDATE positions SET status = 'closed', closed_at = ?, exit_price = ?, realized_pnl = ? WHERE id = ?", [now, exitPrice, pnl, pos.id]);
    db.run(`INSERT INTO trades (user_id, account_kind, position_id, symbol, side, qty, entry_price, exit_price, pnl, commission, opened_at, closed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [pos.user_id, pos.account_kind, pos.id, pos.symbol, pos.side, pos.qty, pos.entry_price, exitPrice, pnl, pos.commission, pos.opened_at, now]);
    auth.notify(pos.user_id, 'trade', `Position closed: ${pos.symbol}`,
      `${pos.side.toUpperCase()} ${pos.qty} ${pos.symbol} closed at ${exitPrice} (${reason}). Realized P/L: $${pnl} on your ${pos.account_kind} account.`);
    return { position: db.get('SELECT * FROM positions WHERE id = ?', [pos.id]), pnl, exitPrice, reason };
  });
}

function cancelOrder(user, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ? AND user_id = ?', [orderId, user.id]);
  if (!order) throw new ApiError(404, 'Order not found.');
  if (order.status !== 'open') throw new ApiError(400, `Only open pending orders can be cancelled (current status: ${order.status}).`);
  db.run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [db.nowIso(), orderId]);
  return db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
}

/** Called on every market refresh: triggers pending orders, SL/TP, price alerts and binary expiries. */
function onTick(quotes) {
  // 1. Pending limit/stop orders
  const openOrders = db.all("SELECT * FROM orders WHERE status = 'open' AND type IN ('limit','stop')");
  for (const o of openOrders) {
    const q = quotes[o.symbol] || market.peekQuote(o.symbol);
    if (!q) continue;
    const px = o.side === 'buy' ? q.ask : q.bid;
    let trigger = false;
    if (o.type === 'limit') trigger = o.side === 'buy' ? px <= o.price : px >= o.price;
    else trigger = o.side === 'buy' ? px >= o.price : px <= o.price;
    if (trigger) {
      try {
        db.tx(() => {
          const fresh = db.get('SELECT * FROM orders WHERE id = ?', [o.id]);
          if (!fresh || fresh.status !== 'open') return;
          fillOrder(fresh, q, accountTypeFor(o.user_id));
        });
      } catch (err) {
        console.warn('[trading] pending order', o.id, 'not filled:', err.message);
      }
    }
  }
  // 2. Open positions SL / TP
  const openPositions = db.all("SELECT * FROM positions WHERE status = 'open'");
  for (const p of openPositions) {
    const q = quotes[p.symbol] || market.peekQuote(p.symbol);
    if (!q) continue;
    const exit = p.side === 'buy' ? q.bid : q.ask;
    let reason = null;
    if (p.stop_loss) {
      if (p.side === 'buy' && exit <= p.stop_loss) reason = 'stop_loss';
      if (p.side === 'sell' && exit >= p.stop_loss) reason = 'stop_loss';
    }
    if (!reason && p.take_profit) {
      if (p.side === 'buy' && exit >= p.take_profit) reason = 'take_profit';
      if (p.side === 'sell' && exit <= p.take_profit) reason = 'take_profit';
    }
    if (reason) {
      try { closePositionWithQuote(p, q, reason); } catch (err) { console.warn('[trading] SL/TP close failed', p.id, err.message); }
    }
  }
  // 3. Price alerts
  const alerts = db.all("SELECT * FROM price_alerts WHERE status = 'active'");
  for (const a of alerts) {
    const q = quotes[a.symbol] || market.peekQuote(a.symbol);
    if (!q) continue;
    const hit = a.direction === 'above' ? q.last >= a.price : q.last <= a.price;
    if (hit) {
      db.run("UPDATE price_alerts SET status = 'triggered', triggered_at = ? WHERE id = ?", [db.nowIso(), a.id]);
      auth.notify(a.user_id, 'alert', `Price alert: ${a.symbol}`,
        `${a.symbol} moved ${a.direction} ${a.price} (last ${q.last}, ${q.dataLabel}).`);
    }
  }
  // 4. Binary expiries (only exist when the gated module is enabled)
  const dueBinaries = db.all("SELECT * FROM binary_trades WHERE status = 'open' AND expiry_at <= ?", [db.nowIso()]);
  for (const b of dueBinaries) settleBinary(b, quotes);
}

function settleBinary(b, quotes) {
  const q = quotes[b.symbol] || market.peekQuote(b.symbol);
  if (!q) return;
  const expiryPrice = q.last;
  const won = b.direction === 'up' ? expiryPrice > b.entry_price : expiryPrice < b.entry_price;
  const pnl = won ? round(b.amount * b.payout_pct / 100) : -round(b.amount);
  db.tx(() => {
    ledger.moveWallet(b.user_id, 'real', { available: round(b.amount + pnl) });
    const legs = [{ account: ledger.acct(b.user_id, 'real', 'available'), direction: 'credit', amount: round(b.amount + pnl) }];
    if (pnl >= 0) legs.push({ account: 'platform:client_clearing', direction: 'debit', amount: round(b.amount + pnl) });
    else {
      legs.push({ account: 'platform:client_clearing', direction: 'debit', amount: b.amount - round(-pnl) || 0.000001 });
    }
    db.run("UPDATE binary_trades SET status = ?, expiry_price = ?, pnl = ? WHERE id = ?", [won ? 'won' : 'lost', expiryPrice, pnl, b.id]);
  });
}

/* ------------------------- binary module (gated) ------------------------- */
function placeBinary(user, input) {
  const reason = binaryBlockReason();
  if (reason) throw new ApiError(403, reason, { code: 'BINARY_DISABLED' });
  const kyc = db.get('SELECT status FROM kyc_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1', [user.id]);
  if (!kyc || kyc.status !== 'approved') throw new ApiError(403, 'Binary options require an approved identity verification.');
  const asset = market.assetBySymbol(String(input.symbol || '').toUpperCase());
  if (!asset) throw new ApiError(400, 'Unknown instrument.');
  const direction = String(input.direction || '').toLowerCase();
  if (direction !== 'up' && direction !== 'down') throw new ApiError(400, 'Direction must be up or down.');
  const amount = num(input.amount);
  if (!(amount >= 1)) throw new ApiError(400, 'Minimum investment is $1.');
  const minutes = num(input.expiryMinutes);
  if (![1, 5, 15, 30, 60].includes(minutes)) throw new ApiError(400, 'Expiry must be 1, 5, 15, 30 or 60 minutes.');
  const quote = market.peekQuote(asset.symbol);
  if (!quote) throw new ApiError(503, 'Market data unavailable for this instrument.');
  const payoutPct = Number(db.getSetting('binary_payout_pct', 82));
  const expiryAt = new Date(Date.now() + minutes * 60000).toISOString();
  return db.tx(() => {
    const wallet = ledger.getWallet(user.id, 'real');
    if (wallet.available < amount) throw new ApiError(400, 'Insufficient real balance.');
    ledger.moveWallet(user.id, 'real', { available: -amount });
    ledger.post({
      userId: user.id, type: 'binary_open', description: `Binary ${direction.toUpperCase()} ${asset.symbol} $${amount} (${minutes}m)`,
      legs: [
        { account: ledger.acct(user.id, 'real', 'available'), direction: 'debit', amount },
        { account: 'platform:binary_clearing', direction: 'credit', amount },
      ],
    });
    const r = db.run(`INSERT INTO binary_trades (user_id, symbol, direction, amount, payout_pct, entry_price, expiry_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?)`, [user.id, asset.symbol, direction, amount, payoutPct, quote.last, expiryAt]);
    return db.get('SELECT * FROM binary_trades WHERE id = ?', [r.lastInsertRowid]);
  });
}

/* ------------------------------- reporting ------------------------------- */
function userStats(userId) {
  const dep = db.get("SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(fee_amount),0) fees FROM deposits WHERE user_id = ? AND status = 'completed'", [userId]);
  const wd = db.get("SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(fee_amount),0) fees FROM withdrawals WHERE user_id = ? AND status = 'paid'", [userId]);
  const tr = db.get(`SELECT COUNT(*) cnt, COALESCE(SUM(qty * entry_price),0) volume, COALESCE(SUM(pnl),0) pnl, COALESCE(SUM(commission),0) commission,
                            COALESCE(SUM(CASE WHEN pnl > 0 THEN 1 ELSE 0 END),0) wins
                     FROM trades WHERE user_id = ?`, [userId]);
  return {
    totalDeposits: round(dep.total), totalWithdrawals: round(wd.total), totalFeesPaid: round(dep.fees + wd.fees + tr.commission),
    tradingVolume: round(tr.volume), totalCommission: round(tr.commission), realizedPnl: round(tr.pnl), tradesCount: tr.cnt,
    winRate: tr.cnt ? round((tr.wins / tr.cnt) * 100, 1) : null,
  };
}

module.exports = {
  accountTypeFor, realTradingBlockReason, binaryBlockReason, getAccount, placeOrder, closePosition,
  cancelOrder, onTick, placeBinary, settleBinary, userStats,
};
