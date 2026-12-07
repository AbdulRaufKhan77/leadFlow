import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import HomePage from './pages/HomePage.jsx';
import LeadsPage from './pages/LeadsPage.jsx';
import AddLeadPage from './pages/AddLeadPage.jsx';
import LeadPage from './pages/LeadPage.jsx';
import StatsPage from './pages/StatsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

export default function App() {
  const { user } = useAuth();

  if (user === undefined) return <div className="center muted">Loading…</div>;
  if (user === null) return <LoginPage />;

  return (
    <Routes>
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
