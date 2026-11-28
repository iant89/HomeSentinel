import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { apiFetch } from '../services/api';

export function ActivityPage() {
  const [events, setEvents] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    apiFetch<Array<Record<string, unknown>>>('/api/audit?limit=100').then(setEvents).catch(() => {});
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Activity size={16} color="#3b82f6" /> Audit Log
      </h2>
      <div className="hs-card" style={{ overflow: 'hidden' }}>
        <table className="hs-table">
          <thead>
            <tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Device</th><th>Result</th></tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id as string}>
                <td style={{ color: 'var(--text-muted)' }}>{new Date(e.timestamp as string).toLocaleString()}</td>
                <td>{e.actor as string}</td>
                <td><code style={{ fontSize: 11 }}>{e.action as string}</code></td>
                <td style={{ color: 'var(--text-secondary)' }}>{e.deviceId ? (e.deviceId as string).slice(0, 8) : '—'}</td>
                <td>
                  <span className={`hs-badge ${e.result === 'SUCCESS' ? 'hs-badge-online' : 'hs-badge-locked'}`}>
                    {e.result as string}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
