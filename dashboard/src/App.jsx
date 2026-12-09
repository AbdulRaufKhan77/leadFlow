import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import { AcceptInvitePage, ForgotPasswordPage, ResetPasswordPage, SignupPage, VerifyEmailPage } from './pages/AccountPages.jsx';
import HomePage from './pages/HomePage.jsx';
import LeadsPage from './pages/LeadsPage.jsx';
import AddLeadPage from './pages/AddLeadPage.jsx';
import LeadPage from './pages/LeadPage.jsx';
import StatsPage from './pages/StatsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

// Pages opened from an email link: the same whether someone is logged in or not.
const ACCOUNT_PAGES = {
  '/forgot-password': ForgotPasswordPage,
  '/reset-password': ResetPasswordPage,
  '/accept-invite': AcceptInvitePage,
  '/verify-email': VerifyEmailPage,
};

export default function App() {
  const { user } = useAuth();
  const { pathname } = useLocation();

  const AccountPage = ACCOUNT_PAGES[pathname];
  if (AccountPage && user !== undefined) return <AccountPage />;

  if (user === undefined) return <div className="center muted">Loading…</div>;
  // Logged out: the landing page at /, and the login form everywhere else, so a link to
  // /leads/... still opens that lead right after logging in.
  if (user === null) {
    return (
      <Routes>
        <Route index element={<LandingPage />} />
        <Route path="signup" element={<SignupPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="login" element={<Navigate to="/" replace />} />
      <Route path="signup" element={<Navigate to="/" replace />} />
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="leads/new" element={<AddLeadPage />} />
        <Route path="leads/:id" element={<LeadPage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
