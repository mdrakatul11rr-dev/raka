import React from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, ToastProvider, useAuth, LoadingPage, PublicLayout } from './components';
import {
  Home, About, MarketsPublic, TradingConditions, FeesPublic, DepositWithdrawal, AccountTypes,
  Faq, Contact, Privacy, Terms, RiskDisclosure, Regulatory, LeaderboardPublic, SupportPublic,
} from './pages/Public';
import { Login, Register, Forgot, Reset } from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Terminal from './pages/Terminal';
import MarketsApp from './pages/MarketsApp';
import Wallet from './pages/Wallet';
import Deposit from './pages/Deposit';
import Withdraw from './pages/Withdraw';
import History from './pages/History';
import FeesApp from './pages/FeesApp';
import Kyc from './pages/Kyc';
import Vip from './pages/Vip';
import Referral from './pages/Referral';
import Support from './pages/Support';
import Notifications from './pages/Notifications';
import Settings from './pages/Settings';
import AdminApp from './pages/Admin';

function RequireUser({ children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <LoadingPage />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<PublicLayout><Home /></PublicLayout>} />
          <Route path="/about" element={<PublicLayout><About /></PublicLayout>} />
          <Route path="/markets" element={<PublicLayout><MarketsPublic /></PublicLayout>} />
          <Route path="/trading-conditions" element={<PublicLayout><TradingConditions /></PublicLayout>} />
          <Route path="/fees" element={<PublicLayout><FeesPublic /></PublicLayout>} />
          <Route path="/deposit-withdrawal" element={<PublicLayout><DepositWithdrawal /></PublicLayout>} />
          <Route path="/account-types" element={<PublicLayout><AccountTypes /></PublicLayout>} />
          <Route path="/faq" element={<PublicLayout><Faq /></PublicLayout>} />
          <Route path="/contact" element={<PublicLayout><Contact /></PublicLayout>} />
          <Route path="/support" element={<PublicLayout><SupportPublic /></PublicLayout>} />
          <Route path="/privacy" element={<PublicLayout><Privacy /></PublicLayout>} />
          <Route path="/terms" element={<PublicLayout><Terms /></PublicLayout>} />
          <Route path="/risk-disclosure" element={<PublicLayout><RiskDisclosure /></PublicLayout>} />
          <Route path="/regulatory" element={<PublicLayout><Regulatory /></PublicLayout>} />
          <Route path="/leaderboard" element={<PublicLayout><LeaderboardPublic /></PublicLayout>} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot" element={<Forgot />} />
          <Route path="/reset" element={<Reset />} />

          <Route path="/admin/*" element={<AdminApp />} />

          <Route path="/app/*" element={<RequireUser><AppRoutes /></RequireUser>} />
          <Route path="*" element={<PublicLayout><NotFound /></PublicLayout>} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  );
}

function NotFound() {
  return (
    <div className="wrap-x" style={{ padding: '90px 22px', textAlign: 'center' }}>
      <div className="eyebrow" style={{ justifyContent: 'center' }}>404</div>
      <h2>Page not found</h2>
      <p>The page you were looking for does not exist or has moved.</p>
      <a className="btn" href="/">Back to homepage</a>
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route index element={<DashboardShell><Dashboard /></DashboardShell>} />
      <Route path="trade" element={<DashboardShell full><Terminal /></DashboardShell>} />
      <Route path="markets" element={<DashboardShell><MarketsApp /></DashboardShell>} />
      <Route path="wallet" element={<DashboardShell><Wallet /></DashboardShell>} />
      <Route path="deposit" element={<DashboardShell><Deposit /></DashboardShell>} />
      <Route path="withdraw" element={<DashboardShell><Withdraw /></DashboardShell>} />
      <Route path="history" element={<DashboardShell><History /></DashboardShell>} />
      <Route path="fees" element={<DashboardShell><FeesApp /></DashboardShell>} />
      <Route path="kyc" element={<DashboardShell><Kyc /></DashboardShell>} />
      <Route path="vip" element={<DashboardShell><Vip /></DashboardShell>} />
      <Route path="referral" element={<DashboardShell><Referral /></DashboardShell>} />
      <Route path="leaderboard" element={<DashboardShell><LeaderboardPublic inApp /></DashboardShell>} />
      <Route path="support" element={<DashboardShell><Support /></DashboardShell>} />
      <Route path="notifications" element={<DashboardShell><Notifications /></DashboardShell>} />
      <Route path="settings" element={<DashboardShell><Settings /></DashboardShell>} />
      <Route path="*" element={<Navigate to="/app" replace />} />
    </Routes>
  );
}

import { AppShell } from './components';
function DashboardShell({ children }) {
  return <AppShell>{children}</AppShell>;
}
