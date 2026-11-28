import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { PROTOCOL_VERSION, type ActionType, type CommandState } from '@homesentinel/shared';
import type { WsManager } from '../websocket/wsManager.js';
import type { AuditService } from '../audit/auditService.js';

export class CommandService {
  constructor(
    private db: DatabaseSync,
    private ws: WsManager,
    private audit: AuditService,
    private defaultTimeoutSeconds: number = 60
  ) {}

  createAndDispatch(input: {
    deviceId: string;
    action: ActionType;
    parameters?: Record<string, unknown>;
    requestedBy: string;
    timeoutSeconds?: number;
  }) {
    const id = crypto.randomUUID();
    const correlationId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (input.timeoutSeconds ?? this.defaultTimeoutSeconds) * 1000).toISOString();
    const createdAt = now.toISOString();

    this.db
      .prepare(
        `INSERT INTO commands (id, deviceId, action, parametersJson, createdAt, expiresAt, requestedBy, state, correlationId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.deviceId,
        input.action,
        JSON.stringify(input.parameters ?? {}),
        createdAt,
        expiresAt,
        input.requestedBy,
        'QUEUED',
        correlationId
      );

    this.audit.record({
      actor: input.requestedBy,
      deviceId: input.deviceId,
      action: 'COMMAND_CREATED',
      result: 'SUCCESS',
      metadata: { commandId: id, action: input.action, correlationId },
    });

    const dispatched = this.ws.sendToAgent(input.deviceId, {
      version: PROTOCOL_VERSION,
      type: 'COMMAND',
      id,
      action: input.action,
      payload: input.parameters ?? {},
      expiresAt,
      correlationId,
    });

    if (dispatched) {
      this.db.prepare('UPDATE commands SET state = ? WHERE id = ?').run('DISPATCHED', id);
    }

    return {
      id,
      deviceId: input.deviceId,
      action: input.action,
      state: dispatched ? 'DISPATCHED' : 'QUEUED',
      createdAt,
      expiresAt,
      correlationId,
    };
  }

  handleAck(commandId: string, state: CommandState) {
    this.db.prepare('UPDATE commands SET state = ? WHERE id = ?').run(state, commandId);
  }

  handleResult(
    commandId: string,
    state: 'COMPLETED' | 'FAILED' | 'EXPIRED',
    result?: Record<string, unknown>,
    error?: string
  ) {
    const cmd = this.db
      .prepare('SELECT deviceId, action, requestedBy FROM commands WHERE id = ?')
      .get(commandId) as { deviceId: string; action: string; requestedBy: string } | undefined;

    this.db.prepare('UPDATE commands SET state = ? WHERE id = ?').run(state, commandId);
    this.db
      .prepare(
        `INSERT INTO command_results (id, commandId, state, resultJson, error, completedAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        commandId,
        state,
        result ? JSON.stringify(result) : null,
        error ?? null,
        new Date().toISOString()
      );

    if (cmd) {
      this.audit.record({
        actor: 'agent',
        deviceId: cmd.deviceId,
        action: state === 'COMPLETED' ? 'COMMAND_COMPLETED' : 'COMMAND_FAILED',
        result: state === 'COMPLETED' ? 'SUCCESS' : 'FAILURE',
        metadata: { commandId, action: cmd.action, error },
      });
    }
  }

  flushQueuedForDevice(deviceId: string) {
    const now = new Date().toISOString();
    const rows = this.db
      .prepare(`SELECT * FROM commands WHERE deviceId = ? AND state = 'QUEUED' ORDER BY createdAt ASC`)
      .all(deviceId) as Array<Record<string, unknown>>;

    for (const row of rows) {
      if ((row.expiresAt as string) < now) {
        this.db.prepare('UPDATE commands SET state = ? WHERE id = ?').run('EXPIRED', row.id as string);
        continue;
      }
      const sent = this.ws.sendToAgent(deviceId, {
        version: PROTOCOL_VERSION,
        type: 'COMMAND',
        id: row.id as string,
        action: row.action as ActionType,
        payload: JSON.parse((row.parametersJson as string) || '{}'),
        expiresAt: row.expiresAt as string,
        correlationId: row.correlationId as string,
      });
      if (sent) {
        this.db.prepare('UPDATE commands SET state = ? WHERE id = ?').run('DISPATCHED', row.id as string);
      }
    }
  }
}
