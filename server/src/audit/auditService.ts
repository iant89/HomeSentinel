import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import type { AuditAction } from '@homesentinel/shared';

export interface AuditRecordInput {
  actor: string;
  action: AuditAction;
  result: 'SUCCESS' | 'FAILURE' | 'DENIED';
  deviceId?: string | null;
  childId?: string | null;
  metadata?: Record<string, unknown>;
}

export class AuditService {
  constructor(private db: DatabaseSync) {}

  record(input: AuditRecordInput): string {
    const id = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO audit_events (id, timestamp, actor, deviceId, childId, action, result, metadataJson)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        timestamp,
        input.actor,
        input.deviceId ?? null,
        input.childId ?? null,
        input.action,
        input.result,
        JSON.stringify(input.metadata ?? {})
      );
    return id;
  }

  query(filters: { deviceId?: string; action?: string; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (filters.deviceId) {
      clauses.push('deviceId = ?');
      params.push(filters.deviceId);
    }
    if (filters.action) {
      clauses.push('action = ?');
      params.push(filters.action);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(filters.limit ?? 100, 500);
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM audit_events ${where} ORDER BY timestamp DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id as string,
      timestamp: r.timestamp as string,
      actor: r.actor as string,
      deviceId: r.deviceId as string | null,
      childId: r.childId as string | null,
      action: r.action as string,
      result: r.result as string,
      metadata: JSON.parse((r.metadataJson as string) || '{}'),
    }));
  }
}
