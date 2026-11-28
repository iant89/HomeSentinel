import { useEffect, useState } from 'react';
import { Eye, Square, Play } from 'lucide-react';
import { apiFetch } from '../services/api';

interface Device {
  id: string;
  name: string;
  online: boolean;
}

interface ScreenSession {
  id: string;
  deviceId: string;
  displayId: string;
  qualityPreset: string;
  status: string;
  createdAt: string;
}

export function ScreensPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [quality, setQuality] = useState<'LOW' | 'BALANCED' | 'HIGH'>('BALANCED');
  const [activeSession, setActiveSession] = useState<ScreenSession | null>(null);

  useEffect(() => {
    apiFetch<Device[]>('/api/devices').then((d) => {
      setDevices(d);
      if (d.length > 0) setSelectedDeviceId(d[0].id);
    }).catch(() => {});
  }, []);

  async function startSession() {
    if (!selectedDeviceId) return;
    const session = await apiFetch<ScreenSession>('/api/screens/sessions', {
      method: 'POST',
      body: JSON.stringify({ deviceId: selectedDeviceId, displayId: 'primary', qualityPreset: quality }),
    });
    setActiveSession(session);
  }

  async function stopSession() {
    if (!activeSession) return;
    await apiFetch(`/api/screens/sessions/${activeSession.id}`, { method: 'DELETE' });
    setActiveSession(null);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Eye size={16} color="#3b82f6" /> Screen Viewer (WebRTC)
        </h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <select className="hs-input" value={selectedDeviceId} onChange={(e) => setSelectedDeviceId(e.target.value)} style={{ width: 180 }}>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select className="hs-input" value={quality} onChange={(e) => setQuality(e.target.value as 'LOW' | 'BALANCED' | 'HIGH')} style={{ width: 130 }}>
            <option value="LOW">Low</option>
            <option value="BALANCED">Balanced</option>
            <option value="HIGH">High</option>
          </select>
          {!activeSession ? (
            <button className="hs-btn hs-btn-primary" onClick={startSession} disabled={!selectedDeviceId}>
              <Play size={13} /> Start Session
            </button>
          ) : (
            <button className="hs-btn hs-btn-danger" onClick={stopSession}>
              <Square size={13} /> Stop
            </button>
          )}
        </div>
      </div>

      <div className="hs-card" style={{ minHeight: 380, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', overflow: 'hidden' }}>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#07090c', padding: 24 }}>
          {activeSession ? (
            <div style={{ textAlign: 'center' }}>
              <div className="hs-badge hs-badge-online" style={{ marginBottom: 10 }}>SCREENING ACTIVE</div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>WebRTC Session {activeSession.id.slice(0, 8)}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Awaiting WebRTC media stream from Windows Agent ({quality} preset)
              </div>
            </div>
          ) : (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              Select a device and click "Start Session" to initiate an audited WebRTC screen viewing session.
            </div>
          )}
        </div>
        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
          <span>Display: Primary</span>
          <span>Quality: {quality}</span>
          <span>State: {activeSession ? activeSession.status : 'IDLE'}</span>
        </div>
      </div>
    </div>
  );
}
