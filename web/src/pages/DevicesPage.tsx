import { useEffect, useState } from 'react';
import { Monitor, Plus, Lock, Unlock, Key, RotateCw, Power, Trash2, Usb } from 'lucide-react';
import { apiFetch } from '../services/api';

interface Device {
  id: string;
  name: string;
  hostname: string;
  operatingSystem: string;
  operatingSystemVersion: string;
  agentVersion: string;
  online: boolean;
  agentStatus: string;
  currentUser: string | null;
  displays: Array<{ id: string; name: string; width: number; height: number }>;
  effectivePolicy: { lockState: string; lockType: string | null; reason: string | null; expiresAt: string | null };
}

export function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [selected, setSelected] = useState<Device | null>(null);
  const [enrollCode, setEnrollCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [unlockCode, setUnlockCode] = useState<string | null>(null);
  const [killFileNote, setKillFileNote] = useState<string | null>(null);

  async function load() {
    const list = await apiFetch<Device[]>('/api/devices');
    setDevices(list);
    if (selected) {
      setSelected(list.find((d) => d.id === selected.id) ?? null);
    }
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleGenerateEnroll() {
    const res = await apiFetch<{ code: string; expiresAt: string }>('/api/enrollment/code', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setEnrollCode(res);
  }

  async function handleLock(id: string, lockType: 'UNTIL_UNLOCKED' | 'TIMED') {
    await apiFetch(`/api/devices/${id}/lock`, {
      method: 'POST',
      body: JSON.stringify({
        lockType,
        durationMinutes: lockType === 'TIMED' ? 60 : undefined,
        reason: 'Parent remote lock',
      }),
    });
    await load();
  }

  async function handleUnlock(id: string) {
    await apiFetch(`/api/devices/${id}/unlock`, { method: 'POST', body: JSON.stringify({}) });
    await load();
  }

  async function handleUnlockCode(id: string) {
    const res = await apiFetch<{ code: string }>(`/api/devices/${id}/unlock-code`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setUnlockCode(res.code);
  }

  async function handleKillFile(id: string) {
    const ok = window.confirm(
      'Create a USB kill file for this device?\n\n' +
        'If the USB drive with this file is plugged into the device, HomeSentinel will stop all of its processes and disable its service on that device. Only the server can re-enable it.',
    );
    if (!ok) return;

    const res = await apiFetch<{ fileName: string; content: string; expiresAt: string }>(
      `/api/devices/${id}/kill-file`,
      { method: 'POST', body: JSON.stringify({ validDays: 365 }) },
    );
    const url = URL.createObjectURL(new Blob([res.content], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = res.fileName;
    link.click();
    URL.revokeObjectURL(url);
    setKillFileNote(
      `Saved ${res.fileName}. Copy it to the root of the USB drive. Valid until ${new Date(res.expiresAt).toLocaleDateString()}.`,
    );
  }

  async function handlePower(id: string, action: 'restart' | 'shutdown') {
    await apiFetch(`/api/devices/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
  }

  async function handleRevoke(id: string) {
    await apiFetch(`/api/devices/${id}`, { method: 'DELETE' });
    setSelected(null);
    await load();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Managed Devices</h2>
        <button className="hs-btn hs-btn-primary" onClick={handleGenerateEnroll}>
          <Plus size={14} /> Enroll Device
        </button>
      </div>

      {enrollCode && (
        <div className="hs-card" style={{ padding: 16, borderColor: 'var(--accent-blue)' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>New Device Enrollment Code</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
            Enter this single-use code on the Windows agent. Expires at {new Date(enrollCode.expiresAt).toLocaleTimeString()}.
          </div>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 6, color: '#60a5fa', fontFamily: 'monospace' }}>
            {enrollCode.code}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: selected ? '1.3fr 1fr' : '1fr', gap: 16 }}>
        <div className="hs-card" style={{ overflow: 'hidden' }}>
          <table className="hs-table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Hostname</th>
                <th>OS / Agent</th>
                <th>Status</th>
                <th>Lock State</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>
                    No devices enrolled yet. Click "Enroll Device" to generate an enrollment code.
                  </td>
                </tr>
              ) : (
                devices.map((d) => (
                  <tr key={d.id} onClick={() => { setSelected(d); setUnlockCode(null); setKillFileNote(null); }} style={{ cursor: 'pointer' }}>
                    <td style={{ fontWeight: 600 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Monitor size={14} color="var(--text-secondary)" />
                        {d.name}
                      </div>
                    </td>
                    <td style={{ color: 'var(--text-secondary)' }}>{d.hostname}</td>
                    <td style={{ color: 'var(--text-muted)' }}>{d.operatingSystem} {d.operatingSystemVersion} · v{d.agentVersion}</td>
                    <td>
                      <span className={`hs-badge ${d.online ? 'hs-badge-online' : 'hs-badge-offline'}`}>
                        {d.online ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </td>
                    <td>
                      <span className={`hs-badge ${d.effectivePolicy?.lockState === 'LOCKED' ? 'hs-badge-locked' : 'hs-badge-online'}`}>
                        {d.effectivePolicy?.lockState ?? 'UNLOCKED'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {selected && (
          <div className="hs-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{selected.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{selected.hostname} · {selected.operatingSystem} {selected.operatingSystemVersion}</div>
              </div>
              <button className="hs-btn hs-btn-danger" onClick={() => handleRevoke(selected.id)} title="Revoke Device">
                <Trash2 size={13} />
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button className="hs-btn hs-btn-danger" onClick={() => handleLock(selected.id, 'UNTIL_UNLOCKED')}>
                <Lock size={13} /> Lock
              </button>
              <button className="hs-btn" onClick={() => handleLock(selected.id, 'TIMED')}>
                <Lock size={13} /> Lock 1h
              </button>
              <button className="hs-btn hs-btn-primary" onClick={() => handleUnlock(selected.id)}>
                <Unlock size={13} /> Unlock
              </button>
              <button className="hs-btn" onClick={() => handleUnlockCode(selected.id)}>
                <Key size={13} /> Unlock Code
              </button>
              <button className="hs-btn hs-btn-danger" onClick={() => handleKillFile(selected.id)}>
                <Usb size={13} /> USB Kill File
              </button>
              <button className="hs-btn" onClick={() => handlePower(selected.id, 'restart')}>
                <RotateCw size={13} /> Restart
              </button>
              <button className="hs-btn" onClick={() => handlePower(selected.id, 'shutdown')}>
                <Power size={13} /> Shutdown
              </button>
            </div>

            {killFileNote && (
              <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12 }}>
                {killFileNote}
              </div>
            )}

            {unlockCode && (
              <div style={{ padding: 10, background: 'var(--bg-canvas)', borderRadius: 6, border: '1px solid var(--border-strong)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>One-Time Unlock Code (15m TTL)</div>
                <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 4, fontFamily: 'monospace', color: '#34d399' }}>
                  {unlockCode}
                </div>
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>Policy</div>
              <div style={{ fontSize: 12 }}>State: <strong>{selected.effectivePolicy?.lockState}</strong></div>
              {selected.effectivePolicy?.lockType && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Type: {selected.effectivePolicy.lockType}</div>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>Displays</div>
              {selected.displays.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No display telemetry reported yet.</div>
              ) : (
                selected.displays.map((disp) => (
                  <div key={disp.id} style={{ fontSize: 12 }}>
                    {disp.name} — {disp.width}x{disp.height}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
