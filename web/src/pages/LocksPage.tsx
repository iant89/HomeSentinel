import { useEffect, useState } from 'react';
import { Lock, Palette, Save } from 'lucide-react';
import type { LockScreenConfig } from '@homesentinel/shared';
import { apiFetch } from '../services/api';

export function LocksPage() {
  const [locks, setLocks] = useState<Array<Record<string, unknown>>>([]);
  const [config, setConfig] = useState<LockScreenConfig>({
    backgroundColor: '#0f1115',
    accentColor: '#3b82f6',
    textColor: '#f3f4f6',
    logoUrl: null,
    title: 'Device Locked',
    message: 'Your computer is currently locked by a parent.',
    showCountdown: true,
    showDeviceInfo: true,
    showChildInfo: true,
    showLockReason: true,
    alignment: 'center',
    fontFamily: 'Inter, system-ui, sans-serif',
  });
  const [saved, setSaved] = useState(false);

  async function load() {
    setLocks(await apiFetch<Array<Record<string, unknown>>>('/api/locks'));
    setConfig(await apiFetch<LockScreenConfig>('/api/lock-screen/config'));
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleSaveConfig() {
    await apiFetch('/api/lock-screen/config', { method: 'PUT', body: JSON.stringify(config) });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function handleCancelLock(id: string) {
    await apiFetch(`/api/locks/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h2 style={{ margin: '0 0 12px 0', fontSize: 16, fontWeight: 600 }}>Active Locks</h2>
        <div className="hs-card" style={{ overflow: 'hidden' }}>
          <table className="hs-table">
            <thead>
              <tr><th>Device ID</th><th>Type</th><th>Reason</th><th>Expires</th><th>Action</th></tr>
            </thead>
            <tbody>
              {locks.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 20 }}>No active locks.</td></tr>
              ) : (
                locks.map((l) => (
                  <tr key={l.id as string}>
                    <td><code>{(l.deviceId as string).slice(0, 8)}</code></td>
                    <td><span className="hs-badge hs-badge-locked">{l.lockType as string}</span></td>
                    <td>{(l.reason as string) || '—'}</td>
                    <td style={{ color: 'var(--text-muted)' }}>{l.expiresAt ? new Date(l.expiresAt as string).toLocaleString() : 'Until unlocked'}</td>
                    <td><button className="hs-btn" onClick={() => handleCancelLock(l.id as string)}>Unlock</button></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Palette size={16} color="#3b82f6" /> Lock Screen Designer
          </h2>
          <button className="hs-btn hs-btn-primary" onClick={handleSaveConfig}>
            <Save size={13} /> {saved ? 'Saved!' : 'Save Theme'}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 16 }}>
          <div className="hs-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Title</label>
              <input className="hs-input" value={config.title} onChange={(e) => setConfig({ ...config, title: e.target.value })} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Message</label>
              <input className="hs-input" value={config.message} onChange={(e) => setConfig({ ...config, message: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Background</label>
                <input className="hs-input" type="color" value={config.backgroundColor} onChange={(e) => setConfig({ ...config, backgroundColor: e.target.value })} style={{ height: 36, padding: 2 }} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Accent</label>
                <input className="hs-input" type="color" value={config.accentColor} onChange={(e) => setConfig({ ...config, accentColor: e.target.value })} style={{ height: 36, padding: 2 }} />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <input type="checkbox" checked={config.showCountdown} onChange={(e) => setConfig({ ...config, showCountdown: e.target.checked })} />
              Show Countdown Timer
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <input type="checkbox" checked={config.showLockReason} onChange={(e) => setConfig({ ...config, showLockReason: e.target.checked })} />
              Show Lock Reason
            </label>
          </div>

          <div
            className="hs-card"
            style={{
              background: config.backgroundColor,
              color: config.textColor,
              padding: 32,
              display: 'flex',
              flexDirection: 'column',
              alignItems: config.alignment === 'center' ? 'center' : config.alignment === 'right' ? 'flex-end' : 'flex-start',
              justifyContent: 'center',
              textAlign: config.alignment,
              minHeight: 280,
              fontFamily: config.fontFamily,
            }}
          >
            <div style={{ width: 48, height: 48, borderRadius: 12, background: `${config.accentColor}25`, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
              <Lock size={24} color={config.accentColor} />
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>{config.title}</div>
            <div style={{ fontSize: 14, opacity: 0.85, maxWidth: 360, marginBottom: 16 }}>{config.message}</div>
            {config.showCountdown && (
              <div style={{ fontSize: 28, fontWeight: 700, fontFamily: 'monospace', color: config.accentColor, marginBottom: 12 }}>
                00:45:00
              </div>
            )}
            {config.showLockReason && (
              <div style={{ fontSize: 11, opacity: 0.6 }}>Reason: School Night Schedule</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
