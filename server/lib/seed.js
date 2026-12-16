'use strict';
/** Idempotent seed: settings, account types, roles, assets, providers, VIP plans and the bootstrap admin. */
const db = require('../db');
const authLib = require('./auth');

const ASSETS = [
  // FOREX
  ['EURUSD', 'EUR/USD', 'forex', 'EUR', 'USD', { yahoo: 'EURUSD=X', twelve: 'EUR/USD' }],
  ['GBPUSD', 'GBP/USD', 'forex', 'GBP', 'USD', { yahoo: 'GBPUSD=X', twelve: 'GBP/USD' }],
  ['USDJPY', 'USD/JPY', 'forex', 'USD', 'JPY', { yahoo: 'USDJPY=X', twelve: 'USD/JPY' }],
  ['AUDUSD', 'AUD/USD', 'forex', 'AUD', 'USD', { yahoo: 'AUDUSD=X', twelve: 'AUD/USD' }],
  ['USDCAD', 'USD/CAD', 'forex', 'USD', 'CAD', { yahoo: 'USDCAD=X', twelve: 'USD/CAD' }],
  ['EURGBP', 'EUR/GBP', 'forex', 'EUR', 'GBP', { yahoo: 'EURGBP=X', twelve: 'EUR/GBP' }],
  ['USDCHF', 'USD/CHF', 'forex', 'USD', 'CHF', { yahoo: 'USDCHF=X', twelve: 'USD/CHF' }],
  ['NZDUSD', 'NZD/USD', 'forex', 'NZD', 'USD', { yahoo: 'NZDUSD=X', twelve: 'NZD/USD' }],
  // CRYPTO
  ['BTCUSD', 'BTC/USD', 'crypto', 'BTC', 'USD', { yahoo: 'BTC-USD', kraken: 'XBTUSD', twelve: 'BTC/USD' }],
  ['ETHUSD', 'ETH/USD', 'crypto', 'ETH', 'USD', { yahoo: 'ETH-USD', kraken: 'ETHUSD', twelve: 'ETH/USD' }],
  ['XRPUSD', 'XRP/USD', 'crypto', 'XRP', 'USD', { yahoo: 'XRP-USD', kraken: 'XXRPZUSD', twelve: 'XRP/USD' }],
  ['LTCUSD', 'LTC/USD', 'crypto', 'LTC', 'USD', { yahoo: 'LTC-USD', kraken: 'XLTCZUSD', twelve: 'LTC/USD' }],
  ['SOLUSD', 'SOL/USD', 'crypto', 'SOL', 'USD', { yahoo: 'SOL-USD', kraken: 'SOLUSD', twelve: 'SOL/USD' }],
  // COMMODITIES
  ['XAUUSD', 'Gold (XAU/USD)', 'commodities', 'XAU', 'USD', { yahoo: 'GC=F', twelve: 'XAU/USD' }],
  ['XAGUSD', 'Silver (XAG/USD)', 'commodities', 'XAG', 'USD', { yahoo: 'SI=F', twelve: 'XAG/USD' }],
  ['WTIUSD', 'Crude Oil (WTI)', 'commodities', 'WTI', 'USD', { yahoo: 'CL=F', twelve: 'WTI/USD' }],
  ['NGUSD', 'Natural Gas', 'commodities', 'NG', 'USD', { yahoo: 'NG=F', twelve: 'NG/USD' }],
  // STOCKS
  ['AAPL', 'Apple Inc.', 'stocks', 'AAPL', 'USD', { yahoo: 'AAPL', twelve: 'AAPL' }],
  ['TSLA', 'Tesla Inc.', 'stocks', 'TSLA', 'USD', { yahoo: 'TSLA', twelve: 'TSLA' }],
  ['MSFT', 'Microsoft Corp.', 'stocks', 'MSFT', 'USD', { yahoo: 'MSFT', twelve: 'MSFT' }],
  ['AMZN', 'Amazon.com Inc.', 'stocks', 'AMZN', 'USD', { yahoo: 'AMZN', twelve: 'AMZN' }],
  ['NVDA', 'NVIDIA Corp.', 'stocks', 'NVDA', 'USD', { yahoo: 'NVDA', twelve: 'NVDA' }],
  // INDICES
  ['NAS100', 'NASDAQ 100', 'indices', 'NAS100', 'USD', { yahoo: '^NDX', twelve: 'NDX' }],
  ['SPX500', 'S&P 500', 'indices', 'SPX500', 'USD', { yahoo: '^GSPC', twelve: 'SPX' }],
  ['US30', 'Dow Jones 30', 'indices', 'US30', 'USD', { yahoo: '^DJI', twelve: 'DJI' }],
  ['UK100', 'FTSE 100', 'indices', 'UK100', 'GBP', { yahoo: '^FTSE', twelve: 'FTSE 100' }],
  ['GER40', 'DAX 40', 'indices', 'GER40', 'EUR', { yahoo: '^GDAXI', twelve: 'DAX' }],
];

const ACCOUNT_TYPES = [
  ['demo', 'Demo Account', 'Virtual funds only. Practice with real market pricing; no real money is involved.', 0, 100, 0.05, 0.03, ['Virtual balance (no monetary value)', 'Full demo trading terminal', 'Real market data with source labels', 'Not eligible for withdrawal']],
  ['standard', 'Standard Account', 'Entry level real-money account after verification and operator licensing are in place.', 100, 50, 0.05, 0.03, ['Access to all market categories', 'Market & pending orders', 'Standard execution commission', 'Email support']],
  ['premium', 'Premium Account', 'Higher deposit threshold with improved commission.', 1000, 100, 0.04, 0.03, ['Everything in Standard', 'Reduced commission', 'Priority support', 'Price alerts']],
  ['vip', 'VIP Account', 'Experienced traders, tighter commission.', 10000, 200, 0.03, 0.03, ['Everything in Premium', 'Dedicated account manager', 'Personal onboarding']],
  ['professional', 'Professional Account', 'Subject to eligibility review and operator approval.', 50000, 200, 0.02, 0.03, ['Everything in VIP', 'Negotiated commission', 'Manual eligibility review']],
];

const PAYMENT_PROVIDERS = [
  ['bkash', 'bKash', 'mobile_wallet', 'sandbox', 1.0, 1, 'Send the exact amount to the operator bKash merchant number shown after you create a deposit request. Include the deposit reference in the payment note. Credited only after independent verification.', { accountLabel: 'bKash merchant number', accountValue: '01700000000 (demo merchant — replace in Admin → Providers)' }],
  ['nagad', 'Nagad', 'mobile_wallet', 'sandbox', 1.0, 2, 'Send the exact amount to the operator Nagad merchant number shown after you create a deposit request. Credited only after independent verification.', { accountLabel: 'Nagad merchant number', accountValue: '01700000000 (demo merchant — replace in Admin → Providers)' }],
  ['bank_transfer', 'Bank Transfer', 'bank', 'manual', 0, 3, 'Transfer to the operator corporate account shown after creating a deposit request. Use the deposit reference as the transfer narrative. Credited only after independent bank verification.', { accountLabel: 'Corporate bank account', accountValue: 'Pending operator configuration' }],
  ['usdt_trc20', 'USDT (TRC-20)', 'crypto', 'sandbox', 0.5, 4, 'If cryptocurrency funding is permitted in your jurisdiction, send USDT TRC-20 to the address shown after creating the deposit request. Credited only after on-chain confirmation is independently verified.', { accountLabel: 'TRC-20 address', accountValue: 'Pending operator configuration' }],
  ['card', 'International Card', 'card', 'not_configured', 2.0, 5, 'Card acquiring requires an approved acquirer agreement. Until the acquirer agreement and API credentials are configured by the operator, card deposits are reviewed manually.', { accountLabel: 'Acquirer', accountValue: 'Requires approved acquirer + API credentials' }],
];

const VIP_PLANS = [
  ['free', 'Free', 0, ['Standard platform features', 'Demo + verified real account access']],
  ['vip1', 'VIP 1', 29, ['Priority email support', 'Price alerts included', 'Basic membership badge']],
  ['vip2', 'VIP 2', 79, ['Priority email support', 'Unlimited price alerts', 'Reduced commission review']],
  ['vip3', 'VIP 3', 149, ['Dedicated support channel', 'Unlimited price alerts', 'Quarterly account review']],
  ['premium', 'Premium', 299, ['Dedicated account manager', 'Priority withdrawal review', 'Premium membership badge']],
];

const DEFAULT_SETTINGS = {
  site_brand: 'TRADE RAKA',
  site_tagline: 'Trade Smart. Trade Global.',
  support_email: 'support@traderaka.example',
  real_trading_enabled: false,
  binary_options_enabled: false,
  payments_mode: 'sandbox', // sandbox = no real money movement; operator must configure providers
  demo_starting_balance: 10000,
  referral_l1_pct: 10, // % of referred user's trade commission
  referral_deposit_commission_pct: 0.5, // % of referred user's approved deposit
  withdrawal_min: 20,
  withdrawal_max: 5000,
  deposit_min: 10,
  deposit_max: 10000,
  trading_max_leverage_cap: 200,
  trading_min_qty: 0.01,
  binary_payout_pct: 82,
  maintenance_notice: '',
  regulatory_notice: 'TRADE RAKA is not yet licensed in any jurisdiction to operate a real-money brokerage. Real-money trading, real-money deposits/withdrawals and binary options remain disabled until the operator holds the required licenses, execution agreements and payment agreements. Demo accounts use virtual funds with no monetary value.',
};

function seedIfNeeded() {
  // Settings
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (!db.get('SELECT key FROM settings WHERE key = ?', [key])) db.setSetting(key, value);
  }

  // Roles
  const roles = [
    ['super_admin', 'Super Administrator', ['*']],
    ['finance_admin', 'Finance Administrator', ['dashboard.view', 'users.view', 'deposits.review', 'withdrawals.review', 'fees.manage', 'reports.view', 'settings.view', 'logs.view']],
    ['support_admin', 'Support Administrator', ['dashboard.view', 'users.view', 'support.manage', 'notifications.manage', 'kyc.review', 'logs.view']],
    ['compliance_admin', 'Compliance Administrator', ['dashboard.view', 'users.view', 'kyc.review', 'users.restrict', 'logs.view', 'reports.view']],
  ];
  for (const [code, name, perms] of roles) {
    db.run('INSERT OR IGNORE INTO admin_roles (code, name, permissions_json) VALUES (?, ?, ?)', [code, name, JSON.stringify(perms)]);
  }

  // Account types
  for (let i = 0; i < ACCOUNT_TYPES.length; i++) {
    const [code, name, description, minDeposit, leverage, commission, spread, features] = ACCOUNT_TYPES[i];
    if (!db.get('SELECT id FROM account_types WHERE code = ?', [code])) {
      db.run(`INSERT INTO account_types (code, name, description, min_deposit, max_leverage, commission_pct, spread_markup_pct, features_json, sort)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [code, name, description, minDeposit, leverage, commission, spread, JSON.stringify(features), i]);
    }
  }

  // Assets
  ASSETS.forEach(([symbol, name, category, base, quote, provider], i) => {
    if (!db.get('SELECT id FROM assets WHERE symbol = ?', [symbol])) {
      db.run(`INSERT INTO assets (symbol, name, category, base, quote, provider_json, sort) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [symbol, name, category, base, quote, JSON.stringify(provider), i]);
    }
  });

  // Payment providers
  for (const [code, name, kind, status, feePct, sort, instructions, config] of PAYMENT_PROVIDERS) {
    if (!db.get('SELECT id FROM payment_providers WHERE code = ?', [code])) {
      db.run(`INSERT INTO payment_providers (code, name, kind, status, fee_pct, instructions, config_json, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [code, name, kind, status, feePct, instructions, JSON.stringify(config), sort]);
    }
  }

  // Execution providers (all unconfigured until operator supplies agreements + credentials)
  const execs = [
    ['liquidity_bridge', 'Licensed liquidity / execution bridge (FIX/REST)', 'real_execution', 'not_configured'],
    ['binary_pricing_provider', 'Licensed binary pricing & settlement provider', 'binary', 'not_configured'],
  ];
  for (const [code, name, kind, status] of execs) {
    if (!db.get('SELECT id FROM execution_providers WHERE code = ?', [code])) {
      db.run('INSERT INTO execution_providers (code, name, kind, status, config_json) VALUES (?, ?, ?, ?, ?)', [code, name, kind, status, '{}']);
    }
  }

  // Fees (percentages are configurable by admins)
  const feeRows = [
    ['deposit_fee', 'Deposit fee', 'deposit', null, 1.0],
    ['deposit_fee', 'Deposit fee', 'deposit', 'bkash', 1.0],
    ['deposit_fee', 'Deposit fee', 'deposit', 'nagad', 1.0],
    ['deposit_fee', 'Deposit fee', 'deposit', 'bank_transfer', 0],
    ['deposit_fee', 'Deposit fee', 'deposit', 'usdt_trc20', 0.5],
    ['deposit_fee', 'Deposit fee', 'deposit', 'card', 2.0],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', null, 2.0],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', 'bkash', 2.0],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', 'nagad', 2.0],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', 'bank_transfer', 1.0],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', 'usdt_trc20', 0.5],
    ['withdrawal_fee', 'Withdrawal fee', 'withdrawal', 'card', 2.0],
    ['conversion_fee', 'Currency conversion fee', 'conversion', null, 0],
    ['trading_commission', 'Trading commission (reference)', 'trading', null, 0.05],
  ];
  for (const [code, name, scope, method, pct] of feeRows) {
    const existing = method
      ? db.get('SELECT id FROM fees WHERE code = ? AND scope = ? AND method = ?', [code, scope, method])
      : db.get('SELECT id FROM fees WHERE code = ? AND scope = ? AND method IS NULL', [code, scope]);
    if (!existing) db.run('INSERT INTO fees (code, name, scope, method, pct) VALUES (?, ?, ?, ?, ?)', [code, name, scope, method, pct]);
  }

  // VIP plans
  VIP_PLANS.forEach(([tier, name, price, benefits], i) => {
    if (!db.get('SELECT tier FROM vip_plans WHERE tier = ?', [tier])) {
      db.run('INSERT INTO vip_plans (tier, name, price_monthly, benefits_json, sort) VALUES (?, ?, ?, ?, ?)', [tier, name, price, JSON.stringify(benefits), i]);
    }
  });

  // Bootstrap admin
  if (!db.get('SELECT user_id FROM admin_users LIMIT 1')) {
    const email = process.env.ADMIN_EMAIL || 'admin@traderaka.example';
    const password = process.env.ADMIN_PASSWORD || 'ChangeMe-Admin1!';
    const standardType = db.get("SELECT id FROM account_types WHERE code = 'professional'");
    let user = db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!user) {
      const r = db.run(`INSERT INTO users (email, password_hash, username, full_name, country, account_type_id, email_verified, referral_code)
                        VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [email, authLib.hashPassword(password), 'admin', 'Platform Administrator', 'United Kingdom', standardType ? standardType.id : null, 'RAKAADMIN']);
      user = db.get('SELECT * FROM users WHERE id = ?', [r.lastInsertRowid]);
      db.run('INSERT INTO user_profiles (user_id, legal_name, country, kyc_status) VALUES (?, ?, ?, ?)', [user.id, 'Platform Administrator', 'United Kingdom', 'approved']);
    }
    db.run('INSERT OR IGNORE INTO admin_users (user_id, role, is_active) VALUES (?, ?, 1)', [user.id, 'super_admin']);
    if (!process.env.ADMIN_PASSWORD) {
      console.log(`[seed] Bootstrap admin created: ${email} / ${password} — change it immediately (Admin → Settings, or set ADMIN_EMAIL/ADMIN_PASSWORD).`);
    }
  }
}

module.exports = { seedIfNeeded, ASSETS, DEFAULT_SETTINGS };
