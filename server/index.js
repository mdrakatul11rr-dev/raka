'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const db = require('./db');
const auth = require('./lib/auth');
const seed = require('./lib/seed');
const market = require('./lib/market');
const trading = require('./lib/trading');
const authRoutes = require('./routes/auth');
const accountRoutes = require('./routes/account');
const financeRoutes = require('./routes/finance');
const marketRoutes = require('./routes/trading');
const { tradingRouter } = marketRoutes;
const supportRoutes = require('./routes/support');
const adminRoutes = require('./routes/admin');
const { leaderboardRouter } = accountRoutes;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

/* ------------------------------- security headers ------------------------------- */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
});

/* Origin check for state-changing API requests (CSRF defence in depth alongside SameSite cookies) */
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      const host = req.headers.host;
      const o = new URL(origin);
      if (o.host !== host && !process.env.PUBLIC_ORIGIN) {
        return res.status(403).json({ error: 'Cross-origin request blocked.' });
      }
      if (process.env.PUBLIC_ORIGIN && origin !== process.env.PUBLIC_ORIGIN) {
        return res.status(403).json({ error: 'Cross-origin request blocked.' });
      }
    } catch (_) { return res.status(403).json({ error: 'Invalid origin.' }); }
  }
  next();
});

app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
app.use(auth.attachSession);

/* ------------------------------------ routes ------------------------------------ */
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/markets', marketRoutes);
app.use('/api/trading', tradingRouter);
app.use('/api/support', supportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/leaderboard', leaderboardRouter);

app.post('/api/finance/stripe/webhook', (req, res, next) => { financeRoutes.stripeWebhook(req, res).catch(next); });

app.get('/api/health', (req, res) => {
  const provider = market.providerInfo();
  res.json({
    ok: true, service: 'TRADE RAKA', time: new Date().toISOString(),
    marketProvider: provider.provider, dataLabel: provider.dataLabel,
    realTradingEnabled: !!db.getSetting('real_trading_enabled', false),
    binaryEnabled: !!db.getSetting('binary_options_enabled', false),
    paymentsMode: db.getSetting('payments_mode', 'sandbox'),
  });
});

app.get('/api/public/config', (req, res) => {
  res.json({
    siteName: db.getSetting('site_name', 'TRADE RAKA'),
    supportEmail: db.getSetting('support_email', 'support@traderaka.example'),
    regulatoryNotice: db.getSetting('regulatory_notice', ''),
    realTradingEnabled: !!db.getSetting('real_trading_enabled', false),
    binaryEnabled: !!db.getSetting('binary_options_enabled', false),
    paymentsMode: db.getSetting('payments_mode', 'sandbox'),
    oauth: { google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) },
    marketProvider: market.providerInfo(),
    accountTypes: db.all('SELECT code, name, description, min_deposit, max_leverage, commission_pct, spread_markup_pct, features_json FROM account_types WHERE is_active = 1 ORDER BY sort').map((a) => ({ ...a, features: JSON.parse(a.features_json || '[]') })),
    vipPlans: db.all('SELECT * FROM vip_plans WHERE is_active = 1 ORDER BY sort').map((v) => ({ ...v, benefits: JSON.parse(v.benefits_json || '[]') })),
    fees: db.all('SELECT * FROM fees WHERE is_active = 1').map((f) => ({ code: f.code, name: f.name, scope: f.scope, method: f.method, pct: f.pct, fixed: f.fixed })),
    limits: {
      depositMin: Number(db.getSetting('deposit_min', 10)), depositMax: Number(db.getSetting('deposit_max', 10000)),
      withdrawalMin: Number(db.getSetting('withdrawal_min', 20)), withdrawalMax: Number(db.getSetting('withdrawal_max', 5000)),
    },
    demoStartingBalance: Number(db.getSetting('demo_starting_balance', 10000)),
  });
});

app.get('/api/public/info', (req, res) => {
  const providers = db.all('SELECT code, name, kind, status, fee_pct, instructions, is_active FROM payment_providers WHERE is_active = 1 ORDER BY sort').map((p) => ({
    code: p.code, name: p.name, kind: p.kind, status: p.status, feePct: p.fee_pct, instructions: p.instructions, live: p.status === 'live',
  }));
  res.json({
    settings: {
      siteName: db.getSetting('site_name', 'TRADE RAKA'),
      supportEmail: db.getSetting('support_email', 'support@traderaka.example'),
      regulatoryNotice: db.getSetting('regulatory_notice', 'TRADE RAKA is not yet licensed to operate a real-money brokerage. Real-money services remain disabled.'),
      realTradingEnabled: !!db.getSetting('real_trading_enabled', false),
      binaryEnabled: !!db.getSetting('binary_options_enabled', false),
      paymentsMode: db.getSetting('payments_mode', 'sandbox'),
    },
    accountTypes: db.all('SELECT code, name, description, min_deposit, max_leverage, commission_pct, spread_markup_pct, features_json FROM account_types WHERE is_active = 1 ORDER BY sort'),
    vipPlans: db.all('SELECT tier, name, price_monthly, benefits_json FROM vip_plans WHERE is_active = 1 ORDER BY sort'),
    fees: db.all('SELECT id, code, name, scope, method, pct, fixed, is_active FROM fees WHERE is_active = 1 ORDER BY scope, id'),
    providers,
  });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

/* ----------------------------------- static SPA ----------------------------------- */
const distDir = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { maxAge: '1h', index: false }));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (req, res) => res.send('TRADE RAKA API is running. Client build not found — run "npm run build".'));
}

/* --------------------------------- error handler --------------------------------- */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.status || 500;
  let message = err.message || 'Unexpected error.';
  if (/SQLITE|UNIQUE constraint|FOREIGN KEY/i.test(String(err.message))) {
    status = 400; message = 'The request could not be processed due to a data constraint.';
  }
  if (status >= 500) console.error(`[error] ${req.method} ${req.path}:`, err);
  res.status(status).json({ error: message, ...(err.extra || {}) });
});

/* ------------------------------ background scheduler ------------------------------ */
function startScheduler() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await market.refreshAll();
      const quotes = market.cachedQuotes();
      const quoteMap = quotes instanceof Map ? quotes : new Map(Object.entries(quotes).map(([k, q]) => [k, q]));
      trading.onTick(quoteMap);
    } catch (e) {
      console.error('[scheduler]', e.message);
    } finally {
      running = false;
    }
  };
  tick();
  const t = setInterval(tick, 5000);
  if (t.unref) t.unref();
}

async function main() {
  await db.initDb();
  seed.seedIfNeeded();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`[TRADE RAKA] listening on 0.0.0.0:${port}`);
    startScheduler();
  });
}

if (require.main === module) {
  main().catch((e) => { console.error('Fatal startup error:', e); process.exit(1); });
}

module.exports = { app, main, startScheduler };
