import React, { useState } from 'react';
import { Shield } from 'lucide-react';
import { apiFetch } from '../services/api';

export function LoginPage({ onLogin }: { onLogin: (user: { username: string; role: string }) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ user: { username: string; role: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onLogin(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="hs-card" style={{ width: '100%', maxWidth: 380, padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(59,130,246,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Shield size={20} color="#3b82f6" />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>HomeSentinel</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Home Device Control Platform</div>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Username</label>
            <input className="hs-input" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Password</label>
            <input className="hs-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Default: homesentinel" required />
          </div>
          {error && <div style={{ color: '#f87171', fontSize: 12 }}>{error}</div>}
          <button className="hs-btn hs-btn-primary" type="submit" disabled={loading} style={{ justifyContent: 'center', padding: '9px 14px', marginTop: 4 }}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
