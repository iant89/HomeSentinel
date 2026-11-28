import React, { useEffect, useState } from 'react';
import { Users, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../services/api';

interface Child {
  id: string;
  displayName: string;
  createdAt: string;
}

export function ChildrenPage() {
  const [children, setChildren] = useState<Child[]>([]);
  const [name, setName] = useState('');

  async function load() {
    setChildren(await apiFetch<Child[]>('/api/children'));
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await apiFetch('/api/children', { method: 'POST', body: JSON.stringify({ displayName: name.trim() }) });
    setName('');
    await load();
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/children/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Children</h2>

      <form onSubmit={handleCreate} className="hs-card" style={{ padding: 14, display: 'flex', gap: 10, maxWidth: 460 }}>
        <input className="hs-input" placeholder="Child display name (e.g. Alex)" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="hs-btn hs-btn-primary" type="submit" style={{ whiteSpace: 'nowrap' }}>
          <Plus size={14} /> Add Child
        </button>
      </form>

      <div className="hs-card" style={{ overflow: 'hidden' }}>
        <table className="hs-table">
          <thead>
            <tr><th>Name</th><th>Created</th><th style={{ width: 80 }}>Actions</th></tr>
          </thead>
          <tbody>
            {children.length === 0 ? (
              <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>No children configured.</td></tr>
            ) : (
              children.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600 }}><Users size={14} style={{ verticalAlign: 'middle', marginRight: 8 }} />{c.displayName}</td>
                  <td style={{ color: 'var(--text-muted)' }}>{new Date(c.createdAt).toLocaleDateString()}</td>
                  <td>
                    <button className="hs-btn hs-btn-danger" onClick={() => handleDelete(c.id)}><Trash2 size={13} /></button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
