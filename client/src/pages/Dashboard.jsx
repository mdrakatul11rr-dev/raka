import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMoney, fmtNum, fmtPct, fmtDate, timeAgo } from '../api';
import { PageHead, Stat, Notice, Badge, Spinner, Empty, Modal, useToast } from '../components';

const toneOf = (s) => ({
  completed: 'ok', approved: 'ok', paid: 'ok', active: 'ok', open: 'ok',
  pending: 'warn', processing: 'warn', submitted: 'warn', not_submitted: '',
  rejected: 'bad', failed: 'bad', expired: 'bad', suspended: 'bad', canceled: 'bad',
}[s] || 'info');

export function accountNo(u) {
  return 'TR' + String(u && u.id != null ? u.id : 0).padStart(6, '0');
}

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setD(await api('/account/dashboard')); setError(''); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const resetDemo = async () => {
    setBusy(true);
    try {
      await api('/account/demo/reset', { method: 'POST', body: {} });
      toast.ok('Demo account balance reset to the starting amount.');
      setConfirmReset(false);
      await load();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  if (!d && !error) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (error) return <Notice kind="bad">{error}</Notice>;

  const { user, demo, real, stats, kycStatus, notifications, recentTrades, capabilities } = d;
  const kyc = kycStatus || 'not_submitted';
  const trades = recentTrades || [];
  const notifs = (notifications || []).slice(0, 6);
  const unread = d.unreadNotifications || 0;

  return (
    <div>
      <PageHead
        title="Dashboard"
        sub={`Welcome back, ${user.fullName || user.username}. Here is your account overview.`}
        right={
          <div className="row">
            <Link className="btn soft sm" to="/app/deposit">Deposit</Link>
            <Link className="btn sm" to="/app/trade">Trade now</Link>
          </div>
        }
      />

      {capabilities && capabilities.realTradingBlockReason ? (
        <Notice kind="warn">
          <b>Real-money trading is disabled.</b> {capabilities.realTradingBlockReason} You can continue practising with the demo account. See <Link to="/regulatory">Regulatory Information</Link>.
        </Notice>
      ) : null}

      {kyc !== 'approved' ? (
        <Notice kind={kyc === 'pending' ? 'info' : 'warn'}>
          <b>Verification status: {String(kyc).replace(/_/g, ' ')}.</b>{' '}
          {kyc === 'pending'
            ? 'Your identity documents are under review. Withdrawals become available once approved.'
            : kyc === 'rejected'
              ? 'Your last verification was rejected. Please review the note and resubmit your documents.'
              : 'Complete identity verification to unlock withdrawals and higher account limits.'}{' '}
          <Link to="/app/kyc">Go to verification</Link>
        </Notice>
      ) : null}

      <div className="grid g4" style={{ marginTop: 18 }}>
        <Stat label="Demo equity" value={fmtMoney(demo ? demo.equity : 0)} sub={`Available ${fmtMoney(demo ? demo.available : 0)}`} />
        <Stat label="Real balance" value={fmtMoney(real ? real.available : 0)} sub={`Floating P&L ${fmtMoney(real ? real.floatingPnl : 0)}`} />
        <Stat label="Total deposits" value={fmtMoney(stats.totalDeposits)} sub={`Withdrawals ${fmtMoney(stats.totalWithdrawals)}`} />
        <Stat label="Trading volume" value={fmtMoney(stats.tradingVolume)} sub={`${stats.tradesCount} closed trades`} />
      </div>

      <div className="grid g4" style={{ marginTop: 14 }}>
        <Stat label="Realized P&L" value={fmtMoney(stats.realizedPnl)} tone={stats.realizedPnl >= 0 ? 'ok' : 'bad'} sub="Closed positions, all accounts" />
        <Stat label="Commissions & fees paid" value={fmtMoney(stats.totalFeesPaid)} sub={`Trading commission ${fmtMoney(stats.totalCommission)}`} />
        <Stat label="Win rate" value={stats.winRate == null ? '—' : `${stats.winRate}%`} sub="Based on closed trades" />
        <Stat label="Referrals" value={fmtNum(d.referralCount || 0, 0)} sub={<Link to="/app/referral">Invite friends</Link>} />
      </div>

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <div className="card">
          <div className="card-title">Account profile</div>
          <div className="kv"><span>Username</span><b>{user.username}</b></div>
          <div className="kv"><span>Full name</span><b>{user.fullName || '—'}</b></div>
          <div className="kv"><span>Account ID</span><b className="mono">{accountNo(user)}</b></div>
          <div className="kv"><span>Country</span><b>{user.country || '—'}</b></div>
          <div className="kv"><span>Account type</span><b>{user.accountTypeName || user.accountType}</b></div>
          <div className="kv"><span>Verification</span><b><Badge tone={toneOf(kyc)}>{String(kyc).replace(/_/g, ' ')}</Badge></b></div>
          <div className="kv"><span>Email</span><b>{user.email || '—'} {user.emailVerified ? <Badge tone="ok">verified</Badge> : <Badge tone="warn">unverified</Badge>}</b></div>
          <div className="kv"><span>Phone</span><b>{user.phone || '—'} {user.phone ? (user.phoneVerified ? <Badge tone="ok">verified</Badge> : <Badge tone="warn">unverified</Badge>) : null}</b></div>
          <div className="kv"><span>VIP tier</span><b>{user.vipTier || 'free'}</b></div>
          <div className="row" style={{ marginTop: 12 }}>
            <Link className="btn soft sm" to="/app/settings">Security settings</Link>
            <Link className="btn soft sm" to="/app/kyc">Verification</Link>
          </div>
        </div>

        <div className="card">
          <div className="card-title">Balances</div>
          <div className="kv"><span>Demo balance (virtual)</span><b>{fmtMoney(demo ? demo.balance : 0)}</b></div>
          <div className="kv"><span>Demo free margin</span><b>{fmtMoney(demo ? demo.freeMargin : 0)}</b></div>
          <div className="kv"><span>Real available balance</span><b>{fmtMoney(real ? real.available : 0)}</b></div>
          <div className="kv"><span>Real reserved in trades</span><b>{fmtMoney(real ? real.reserved : 0)}</b></div>
          <div className="kv"><span>Pending withdrawals</span><b>{fmtMoney(real ? real.pendingWithdrawal : 0)}</b></div>
          <div className="row" style={{ marginTop: 12 }}>
            <Link className="btn soft sm" to="/app/wallet">Wallet & ledger</Link>
            <Link className="btn soft sm" to="/app/withdraw">Withdraw</Link>
            <button className="btn ghost sm" onClick={() => setConfirmReset(true)}>Reset demo balance</button>
          </div>
          <p className="sec-note">Demo funds are virtual and cannot be withdrawn. Real and demo balances are kept in separate ledgers.</p>
        </div>
      </div>

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <div className="card">
          <div className="card-title">Recent trading activity</div>
          {trades.length === 0 ? (
            <Empty>No closed trades yet. <Link to="/app/trade">Open the trading terminal</Link> to place your first demo trade.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&L</th><th>Closed</th></tr></thead>
                <tbody>
                  {trades.map((t) => (
                    <tr key={t.id}>
                      <td className="mono">{t.symbol}</td>
                      <td><Badge tone={t.side === 'buy' ? 'ok' : 'bad'}>{t.side}</Badge></td>
                      <td className="num">{fmtNum(t.qty, 4)}</td>
                      <td className="num">{fmtNum(t.entry_price, 5)}</td>
                      <td className="num">{fmtNum(t.exit_price, 5)}</td>
                      <td className={`num ${t.pnl >= 0 ? 'ok' : 'bad'}`}>{fmtMoney(t.pnl)}</td>
                      <td className="dim">{fmtDate(t.closed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Notifications {unread > 0 ? <Badge tone="warn">{unread} unread</Badge> : null}</div>
          {notifs.length === 0 ? (
            <Empty>You have no notifications yet.</Empty>
          ) : (
            <div className="col" style={{ gap: 10 }}>
              {notifs.map((n) => (
                <div key={n.id} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div><b>{n.title}</b> {!n.is_read ? <Badge tone="info">new</Badge> : null}</div>
                    <div className="muted" style={{ fontSize: 13 }}>{n.body}</div>
                  </div>
                  <div className="dim mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{timeAgo(n.created_at)}</div>
                </div>
              ))}
            </div>
          )}
          <div className="row" style={{ marginTop: 12 }}>
            <Link className="btn soft sm" to="/app/notifications">All notifications</Link>
            <Link className="btn soft sm" to="/app/support">Contact support</Link>
          </div>
        </div>
      </div>

      {confirmReset ? (
        <Modal title="Reset demo balance" onClose={() => setConfirmReset(false)}>
          <p>This closes nothing: open demo positions and pending demo orders must be closed or cancelled first. Your demo balance will be reset to the configured starting amount and the change is recorded in your demo ledger.</p>
          <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <button className="btn ghost" onClick={() => setConfirmReset(false)} disabled={busy}>Cancel</button>
            <button className="btn" onClick={resetDemo} disabled={busy}>{busy ? 'Resetting…' : 'Reset demo balance'}</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
