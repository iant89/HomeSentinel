import React, { useEffect, useState } from 'react';
import { Calendar, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../services/api';

interface Schedule {
  id: string;
  name: string;
  targetType: string;
  targetId: string;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  enabled: boolean;
}

export function SchedulesPage() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [devices, setDevices] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState('School Night');
  const [targetId, setTargetId] = useState('');
  const [startTime, setStartTime] = useState('21:00');
  const [endTime, setEndTime] = useState('07:00');

  async function load() {
    const [s, d] = await Promise.all([
      apiFetch<Schedule[]>('/api/schedules'),
      apiFetch<Array<{ id: string; name: string }>>('/api/devices'),
    ]);
    setSchedules(s);
    setDevices(d);
    if (!targetId && d.length > 0) setTargetId(d[0].id);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!targetId) return;
    await apiFetch('/api/schedules', {
      method: 'POST',
      body: JSON.stringify({
        name,
        targetType: 'DEVICE',
        targetId,
        daysOfWeek: [1, 2, 3, 4, 5],
        startTime,
        endTime,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      }),
    });
    await load();
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/schedules/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Schedules</h2>

      <form onSubmit={handleCreate} className="hs-card" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Name</label>
          <input className="hs-input" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 160 }} />
        </div>
        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Device</label>
          <select className="hs-input" value={targetId} onChange={(e) => setTargetId(e.target.value)} style={{ width: 180 }}>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Lock At</label>
          <input className="hs-input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} style={{ width: 120 }} />
        </div>
        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Unlock At</label>
          <input className="hs-input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} style={{ width: 120 }} />
        </div>
        <button className="hs-btn hs-btn-primary" type="submit" disabled={!targetId}>
          <Plus size={14} /> Add Schedule
        </button>
      </form>

      <div className="hs-card" style={{ overflow: 'hidden' }}>
        <table className="hs-table">
          <thead>
            <tr><th>Name</th><th>Window</th><th>Days</th><th>Status</th><th>Action</th></tr>
          </thead>
          <tbody>
            {schedules.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>No schedules configured.</td></tr>
            ) : (
              schedules.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 600 }}><Calendar size={14} style={{ verticalAlign: 'middle', marginRight: 8 }} />{s.name}</td>
                  <td>{s.startTime} → {s.endTime}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>Mon–Fri</td>
                  <td><span className="hs-badge hs-badge-online">{s.enabled ? 'ACTIVE' : 'DISABLED'}</span></td>
                  <td><button className="hs-btn hs-btn-danger" onClick={() => handleDelete(s.id)}><Trash2 size={13} /></button></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
