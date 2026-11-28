import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { PROTOCOL_VERSION, type ScreenQuality, type ScreenSessionStatus } from '@homesentinel/shared';
import type { WsManager } from '../websocket/wsManager.js';
import type { AuditService } from '../audit/auditService.js';

export class ScreenService {
  constructor(
    private db: DatabaseSync,
    private ws: WsManager,
    private audit: AuditService,
    private defaultTimeoutSeconds: number = 1800
  ) {}

  createSession(input: {
    deviceId: string;
    requestedBy: string;
    displayId?: string;
    qualityPreset?: ScreenQuality;
  }) {
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.defaultTimeoutSeconds * 1000).toISOString();
    const displayId = input.displayId ?? 'primary';
    const qualityPreset = input.qualityPreset ?? 'BALANCED';

    this.db
      .prepare(
        `INSERT INTO screen_sessions (id, deviceId, requestedBy, displayId, qualityPreset, status, createdAt, expiresAt)
         VALUES (?, ?, ?, ?, ?, 'CONNECTING', ?, ?)`
      )
      .run(id, input.deviceId, input.requestedBy, displayId, qualityPreset, now.toISOString(), expiresAt);

    this.audit.record({
      actor: input.requestedBy,
      deviceId: input.deviceId,
      action: 'SCREEN_SESSION_STARTED',
      result: 'SUCCESS',
      metadata: { sessionId: id, displayId, qualityPreset },
    });

    this.ws.sendToAgent(input.deviceId, {
      version: PROTOCOL_VERSION,
      type: 'SCREEN_SIGNAL',
      sessionId: id,
      signalType: 'START',
      displayId,
      quality: qualityPreset,
      payload: { expiresAt },
    });

    return {
      id,
      deviceId: input.deviceId,
      requestedBy: input.requestedBy,
      displayId,
      qualityPreset,
      status: 'CONNECTING' as ScreenSessionStatus,
      createdAt: now.toISOString(),
      expiresAt,
    };
  }

  stopSession(sessionId: string, actor: string) {
    const row = this.db
      .prepare('SELECT deviceId, status FROM screen_sessions WHERE id = ?')
      .get(sessionId) as { deviceId: string; status: string } | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE screen_sessions SET status = 'COMPLETED', endedAt = ? WHERE id = ?`)
      .run(now, sessionId);

    this.ws.sendToAgent(row.deviceId, {
      version: PROTOCOL_VERSION,
      type: 'SCREEN_SIGNAL',
      sessionId,
      signalType: 'STOP',
      payload: {},
    });

    this.audit.record({
      actor,
      deviceId: row.deviceId,
      action: 'SCREEN_SESSION_STOPPED',
      result: 'SUCCESS',
      metadata: { sessionId },
    });

    return { id: sessionId, status: 'COMPLETED', endedAt: now };
  }

  updateStatus(sessionId: string, status: ScreenSessionStatus) {
    const now = new Date().toISOString();
    if (status === 'STREAMING') {
      this.db
        .prepare(`UPDATE screen_sessions SET status = ?, startedAt = COALESCE(startedAt, ?) WHERE id = ?`)
        .run(status, now, sessionId);
    } else if (status === 'COMPLETED' || status === 'FAILED' || status === 'EXPIRED' || status === 'DENIED') {
      this.db
        .prepare(`UPDATE screen_sessions SET status = ?, endedAt = COALESCE(endedAt, ?) WHERE id = ?`)
        .run(status, now, sessionId);
    } else {
      this.db.prepare(`UPDATE screen_sessions SET status = ? WHERE id = ?`).run(status, sessionId);
    }
  }
}
