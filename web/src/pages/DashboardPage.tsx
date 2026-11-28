import { useEffect, useState } from 'react';
import { Monitor, Lock, Users, Activity, Server, Eye } from 'lucide-react';
import { apiFetch } from '../services/api';

interface Device {
  id: string;
  name: string;
  hostname: string;
  online: boolean;
  agentStatus: string;
  assignedChildId: string | null;
  effectivePolicy: { lockState: string };
}

export function DashboardPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [locks, setLocks] = useState<Array<Record<string, unknown>>>([]);
  const [children, setChildren] = useState<Array<{ id: string; displayName: string }>>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [health, setHealth] = useState<{ status: string; connectedAgents: number } | null>(null);

  useEffect(() => {
    Promise.all([
      apiFetch<Device[]>('/api/devices').then(setDevices),
      apiFetch<Array<Record<string, unknown>>>('/api/locks').then(setLocks),
      apiFetch<Array<{ id: string; displayName: string }>>('/api/children').then(setChildren),
      apiFetch<Array<Record<string, unknown>>>('/api/screens/sessions').then(setSessions),
      apiFetch<Array<Record<string, unknown>>>('/api/audit?limit=8').then(setAudit),
      apiFetch<{ status: string; connectedAgents: number }>('/api/health').then(setHealth),
    ]).catch(() => {});
  }, []);

  const online = devices.filter((d) => d.online).length;
  const offline = devices.filter((d) => !d.online).length;
  const locked = devices.filter((d) => d.effectivePolicy?.lockState === 'LOCKED').length;
  const unlocked = devices.length - locked;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <StatCard icon={<Monitor size={16} color="#34d399" />} label="Online Devices" value={online} sub={`${offline} offline`} />
        <StatCard icon={<Lock size={16} color="#f87171" />} label="Locked Devices" value={locked} sub={`${unlocked} unlocked`} />
        <StatCard icon={<Users size={16} color="#3b82f6" />} label="Managed Children" value={children.length} sub={`${devices.length} total devices`} />
        <StatCard icon={<Eye size={16} color="#fbbf24" />} label="Screen Sessions" value={sessions.filter((s) => s.status === 'STREAMING' || s.status === 'CONNECTING').length} sub={`${sessions.length} total`} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div className="hs-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontWeight: 600 }}>
            <Lock size={15} color="#f87171" /> Active Locks
          </div>
          {locks.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>No active locks.</div>
          ) : (
            <table className="hs-table">
              <thead>
                <tr><th>Device</th><th>Type</th><th>Reason</th></tr>
              </thead>
              <tbody>
                {locks.map((l) => (
                  <tr key={l.id as string}>
                    <td>{devices.find((d) => d.id === l.deviceId)?.name ?? (l.deviceId as string).slice(0, 8)}</td>
                    <td><span className="hs-badge hs-badge-locked">{l.lockType as string}</span></td>
                    <td style={{ color: 'var(--text-secondary)' }}>{(l.reason as string) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="hs-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontWeight: 600 }}>
            <Server size={15} color="#34d399" /> System Status
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 12 }}>
            <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6 }}>
              <div style={{ color: 'var(--text-muted)' }}>Server</div>
              <div style={{ fontWeight: 600, color: '#34d399', marginTop: 2 }}>{health?.status === 'ok' ? 'ONLINE' : 'CHECKING'}</div>
            </div>
            <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6 }}>
              <div style={{ color: 'var(--text-muted)' }}>Database</div>
              <div style={{ fontWeight: 600, color: '#34d399', marginTop: 2 }}>SQLite (WAL)</div>
            </div>
            <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6 }}>
              <div style={{ color: 'var(--text-muted)' }}>Connected Agents</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>{health?.connectedAgents ?? 0}</div>
            </div>
            <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6 }}>
              <div style={{ color: 'var(--text-muted)' }}>WebSocket</div>
              <div style={{ fontWeight: 600, color: '#34d399', marginTop: 2 }}>ACTIVE</div>
            </div>
          </div>
        </div>
      </div>

      <div className="hs-card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontWeight: 600 }}>
          <Activity size={15} color="#3b82f6" /> Recent Activity
        </div>
        {audit.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>No recent activity.</div>
        ) : (
          <table className="hs-table">
            <thead>
              <tr><th>Time</th><th>Actor</th><th>Action</th><th>Result</th></tr>
            </thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id as string}>
                  <td style={{ color: 'var(--text-muted)' }}>{new Date(a.timestamp as string).toLocaleTimeString()}</td>
                  <td>{a.actor as string}</td>
                  <td><code style={{ fontSize: 11 }}>{a.action as string}</code></td>
                  <td>
                    <span className={`hs-badge ${a.result === 'SUCCESS' ? 'hs-badge-online' : 'hs-badge-locked'}`}>
                      {a.result as string}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: number; sub: string }) {
  return (
    <div className="hs-card" style={{ padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: 12 }}>
        <span>{label}</span>
        {icon}
      </div>
      <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>{value}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{sub}</div>
    </div>
  );
}
