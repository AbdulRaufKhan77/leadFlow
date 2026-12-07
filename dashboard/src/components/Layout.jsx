import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../auth.jsx';

// Top bar on every page. On phones the navigation moves to a bar at the bottom (CSS).
export default function Layout() {
  const { user, demoMode, logout } = useAuth();

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">
          LeadFlow {demoMode && <span className="badge demo-badge" title="Demo mode: separate demo database">Demo</span>}
        </span>
        <nav className="nav">
          <NavLink to="/" end><span className="nav-icon" aria-hidden="true">🏠</span>Today</NavLink>
          <NavLink to="/leads"><span className="nav-icon" aria-hidden="true">👥</span>Leads</NavLink>
          <NavLink to="/stats"><span className="nav-icon" aria-hidden="true">📊</span>Stats</NavLink>
          <NavLink to="/settings"><span className="nav-icon" aria-hidden="true">⚙️</span>Settings</NavLink>
        </nav>
        <div className="user">
          <span className="muted hide-mobile">{user.name} · {user.companyName}</span>
          <button className="link" onClick={logout}>Log out</button>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </div>
  );
}
