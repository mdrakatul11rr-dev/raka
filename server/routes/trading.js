'use strict';
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const trading = require('../lib/trading');
const market = require('../lib/market');
const ledger = require('../lib/ledger');
const { clean, num, round, rateLimit, ApiError } = require('../lib/util');

const marketsRouter = express.Router();
const tradingRouter = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ------------------------------ public market data ------------------------------ */
marketsRouter.get('/assets', h(async (req, res) => {
  const assets = market.activeAssets();
  const quotes = market.cachedQuotes();
  res.json({
    categories: ['forex', 'crypto', 'commodities', 'stocks', 'indices'],
    assets: assets.map((a) => ({
      symbol: a.symbol, name: a.name, category: a.category, base: a.base, quote: a.quote,
      spreadPct: market.spreadPct(a), quote: quotes.find((q) => q.symbol === a.symbol) || null,
    })),
    provider: market.providerInfo(),
    sessions: {
      forex: market.marketSession('forex'), crypto: market.marketSession('crypto'), commodities: market.marketSession('commodities'),
      stocks: market.marketSession('stocks'), indices: market.marketSession('indices'),
    },
    serverTime: new Date().toISOString(),
  });
}));

marketsRouter.get('/quotes', h(async (req, res) => {
  const symbols = req.query.symbols ? String(req.query.symbols).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 40) : null;
  const quotes = market.cachedQuotes();
  const out = symbols ? quotes.filter((q) => symbols.includes(q.symbol)) : quotes;
  res.json({ quotes: out, provider: market.providerInfo(), serverTime: new Date().toISOString() });
}));

marketsRouter.get('/quote/:symbol', h(async (req, res) => {
  const symbol = String(req.params.symbol).toUpperCase();
  const asset = market.assetBySymbol(symbol);
  if (!asset) throw new ApiError(404, 'Unknown instrument.');
  const q = market.peekQuote(symbol) || await market.getQuote(symbol).catch(() => null);
  if (!q) throw new ApiError(503, 'Market data is temporarily unavailable for this instrument.');
  res.json({ asset: { symbol: asset.symbol, name: asset.name, category: asset.category, spreadPct: market.spreadPct(asset) }, quote: q, session: market.marketSession(asset.category) });
}));

marketsRouter.get('/candles/:symbol', h(async (req, res) => {
  const symbol = String(req.params.symbol).toUpperCase();
  const tf = market.TFS[req.query.tf] ? req.query.tf : '1h';
  const asset = market.assetBySymbol(symbol);
  if (!asset) throw new ApiError(404, 'Unknown instrument.');
  const data = await market.getCandles(symbol, tf);
  res.json({ symbol, tf, ...data, session: market.marketSession(asset.category) });
}));

marketsRouter.get('/news', h(async (req, res) => {
  res.json({ ...(await market.getNews(10)) });
}));

marketsRouter.get('/status', h(async (req, res) => {
  res.json({ provider: market.providerInfo(), realTradingEnabled: !!db.getSetting('real_trading_enabled', false), binaryEnabled: !!db.getSetting('binary_options_enabled', false) });
}));

/* --------------------------------- trading API --------------------------------- */
tradingRouter.get('/state', auth.requireAuth, h(async (req, res) => {
  const kind = req.query.kind === 'real' ? 'real' : 'demo';
  const account = trading.getAccount(req.user.id, kind);
  const positions = db.all("SELECT * FROM positions WHERE user_id = ? AND status = 'open' ORDER BY id DESC", [req.user.id]).map((p) => decoratePosition(p));
  const orders = db.all("SELECT * FROM orders WHERE user_id = ? AND status = 'open' ORDER BY id DESC", [req.user.id]);
  const closed = db.all('SELECT * FROM trades WHERE user_id = ? ORDER BY id DESC LIMIT 60', [req.user.id]);
  res.json({
    kind, account,
    demoAccount: trading.getAccount(req.user.id, 'demo'), realAccount: trading.getAccount(req.user.id, 'real'),
    positions, orders, closedTrades: closed,
    capabilities: {
      realTradingBlockReason: trading.realTradingBlockReason(req.user),
      binaryBlockReason: trading.binaryBlockReason(),
      accountType: trading.accountTypeFor(req.user.id),
    },
    serverTime: new Date().toISOString(),
  });
}));

function decoratePosition(p) {
  const q = market.peekQuote(p.symbol);
  let unrealized = 0;
  if (q) {
    const mark = p.side === 'buy' ? q.bid : q.ask;
    unrealized = round((p.side === 'buy' ? mark - p.entry_price : p.entry_price - mark) * p.qty, 2);
  }
  return { ...p, markPrice: q ? (p.side === 'buy' ? q.bid : q.ask) : null, unrealizedPnl: unrealized };
}

tradingRouter.post('/orders', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`order:${req.user.id}`, 60, 60 * 1000)) throw new ApiError(429, 'Order rate limit reached. Slow down and try again in a moment.');
  const b = req.body || {};
  const result = trading.placeOrder(req.user, {
    accountKind: b.accountKind === 'real' ? 'real' : 'demo',
    symbol: b.symbol, side: b.side, type: b.type || 'market', qty: b.qty, price: b.price,
    stopLoss: b.stopLoss, takeProfit: b.takeProfit, leverage: b.leverage,
  });
  auth.audit(req.user.id, 'order.placed', req, { id: result.order && result.order.id, symbol: b.symbol, kind: b.accountKind || 'demo' });
  res.status(201).json(result);
}));

tradingRouter.post('/positions/:id/close', auth.requireAuth, h(async (req, res) => {
  const r = trading.closePosition(req.user, Number(req.params.id));
  auth.audit(req.user.id, 'position.closed', req, { id: Number(req.params.id) });
  res.json(r);
}));

tradingRouter.post('/positions/:id/modify', auth.requireAuth, h(async (req, res) => {
  const pos = db.get('SELECT * FROM positions WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  if (!pos) throw new ApiError(404, 'Position not found.');
  if (pos.status !== 'open') throw new ApiError(400, 'Position is already closed.');
  const b = req.body || {};
  const sl = b.stopLoss === undefined || b.stopLoss === null || b.stopLoss === '' ? null : num(b.stopLoss);
  const tp = b.takeProfit === undefined || b.takeProfit === null || b.takeProfit === '' ? null : num(b.takeProfit);
  const q = market.peekQuote(pos.symbol);
  const ref = q ? q.last : pos.entry_price;
  if (sl !== null) {
    if (!(sl > 0)) throw new ApiError(400, 'Stop loss must be positive.');
    if (pos.side === 'buy' && sl >= ref) throw new ApiError(400, 'Stop loss for a long position must be below the current price.');
    if (pos.side === 'sell' && sl <= ref) throw new ApiError(400, 'Stop loss for a short position must be above the current price.');
  }
  if (tp !== null) {
    if (!(tp > 0)) throw new ApiError(400, 'Take profit must be positive.');
    if (pos.side === 'buy' && tp <= ref) throw new ApiError(400, 'Take profit for a long position must be above the current price.');
    if (pos.side === 'sell' && tp >= ref) throw new ApiError(400, 'Take profit for a short position must be below the current price.');
  }
  db.run('UPDATE positions SET stop_loss = ?, take_profit = ? WHERE id = ?', [sl, tp, pos.id]);
  res.json({ position: decoratePosition(db.get('SELECT * FROM positions WHERE id = ?', [pos.id])) });
}));

tradingRouter.post('/orders/:id/cancel', auth.requireAuth, h(async (req, res) => {
  const r = trading.cancelOrder(req.user, Number(req.params.id));
  auth.audit(req.user.id, 'order.cancelled', req, { id: Number(req.params.id) });
  res.json(r);
}));

tradingRouter.get('/trades', auth.requireAuth, h(async (req, res) => {
  const rows = db.all('SELECT * FROM trades WHERE user_id = ? ORDER BY id DESC LIMIT 300', [req.user.id]);
  res.json({ trades: rows });
}));

tradingRouter.get('/volume', auth.requireAuth, h(async (req, res) => {
  const kind = req.query.kind === 'real' ? 'real' : 'demo';
  const since = new Date(Date.now() - 86400000).toISOString();
  const r = db.get('SELECT COUNT(*) AS c, COALESCE(SUM(qty * entry_price),0) AS v FROM trades WHERE user_id = ? AND account_kind = ? AND closed_at >= ?', [req.user.id, kind, since]);
  res.json({ kind, trades24h: r.c, volume24h: round(r.v) });
}));

/* --------------------------- binary options (gated) --------------------------- */
tradingRouter.get('/binary', auth.requireAuth, h(async (req, res) => {
  const trades = db.all('SELECT * FROM binary_trades WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]);
  const blockReason = trading.binaryBlockReason();
  res.json({
    enabled: !blockReason, blockReason, payoutPct: Number(db.getSetting('binary_payout_pct', 82)),
    expiries: [1, 5, 15, 30, 60], trades,
    disclosure: 'Binary options involve a fixed payout and binary win/loss settlement at expiry. They are high-risk products that are restricted or prohibited in many jurisdictions. Pricing and settlement must come from an approved provider before activation.',
    realAccount: trading.getAccount(req.user.id, 'real'),
  });
}));

tradingRouter.post('/binary', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`binary:${req.user.id}`, 20, 60 * 1000)) throw new ApiError(429, 'Rate limit reached.');
  const b = req.body || {};
  const r = trading.placeBinary(req.user, { symbol: b.symbol, direction: b.direction, amount: b.amount, expiryMinutes: b.expiryMinutes });
  res.status(201).json({ trade: r });
}));

module.exports = marketsRouter;
module.exports.tradingRouter = tradingRouter;
module.exports.decoratePosition = decoratePosition;
