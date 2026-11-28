import { useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import {
  Shield,
  LayoutDashboard,
  Monitor,
  Users,
  Lock,
  Calendar,
  Eye,
  Activity,
  LogOut,
  Download,
} from 'lucide-react';
import { apiFetch } from './services/api';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { ChildrenPage } from './pages/ChildrenPage';
import { LocksPage } from './pages/LocksPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { ScreensPage } from './pages/ScreensPage';
import { ActivityPage } from './pages/ActivityPage';

export function App() {
  const [user, setUser] = useState<{ username: string; role: string } | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    apiFetch<{ user: { username: string; role: string } }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
  }

  if (checking) {
    return <div style={{ padding: 40, color: 'var(--text-muted)' }}>Loading HomeSentinel...</div>;
  }

  if (!user) {
    return <LoginPage onLogin={setUser} />;
  }

  const navItems = [
    { to: '/', label: 'Dashboard', icon: <LayoutDashboard size={15} /> },
    { to: '/devices', label: 'Devices', icon: <Monitor size={15} /> },
    { to: '/children', label: 'Children', icon: <Users size={15} /> },
    { to: '/locks', label: 'Locks & Designer', icon: <Lock size={15} /> },
    { to: '/schedules', label: 'Schedules', icon: <Calendar size={15} /> },
    { to: '/screens', label: 'Screens', icon: <Eye size={15} /> },
    { to: '/activity', label: 'Activity', icon: <Activity size={15} /> },
  ];

  return (
    <BrowserRouter>
      <div style={{ display: 'flex', minHeight: '100vh' }}>
        <aside
          style={{
            width: 220,
            background: 'var(--bg-surface)',
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', marginBottom: 16 }}>
              <Shield size={18} color="#3b82f6" />
              <span style={{ fontWeight: 700, fontSize: 14 }}>HomeSentinel</span>
            </div>
            <nav style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  style={({ isActive }) => ({
                    display: 'flex',
                    alignItems: 'center',
                    gap: 9,
                    padding: '8px 10px',
                    borderRadius: 6,
                    textDecoration: 'none',
                    fontSize: 13,
                    fontWeight: 500,
                    color: isActive ? '#fff' : 'var(--text-secondary)',
                    background: isActive ? 'var(--bg-hover)' : 'transparent',
                  })}
                >
                  {item.icon}
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <a
              href="/api/agent/installer"
              download
              className="hs-btn"
              style={{ justifyContent: 'center', textDecoration: 'none', width: '100%' }}
            >
              <Download size={13} /> Download Windows Agent
            </a>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{user.username}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{user.role}</div>
              </div>
              <button className="hs-btn" onClick={handleLogout} title="Sign out">
                <LogOut size={13} />
              </button>
            </div>
          </div>
        </aside>

        <main style={{ flex: 1, padding: 24, overflowY: 'auto' }}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/children" element={<ChildrenPage />} />
            <Route path="/locks" element={<LocksPage />} />
            <Route path="/schedules" element={<SchedulesPage />} />
            <Route path="/screens" element={<ScreensPage />} />
            <Route path="/activity" element={<ActivityPage />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
