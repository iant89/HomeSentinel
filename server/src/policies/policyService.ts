import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import {
  LockPriority,
  PROTOCOL_VERSION,
  type LockPolicy,
  type LockScreenConfig,
  type LockType,
} from '@homesentinel/shared';
import { generateUnlockCode, hashSecret } from '../security/crypto.js';
import type { WsManager } from '../websocket/wsManager.js';
import type { AuditService } from '../audit/auditService.js';
import type { CommandService } from '../commands/commandService.js';

export class PolicyService {
  constructor(
    private db: DatabaseSync,
    private ws: WsManager,
    private commands: CommandService,
    private audit: AuditService
  ) {}

  getEffectivePolicy(deviceId: string): LockPolicy {
    const now = new Date().toISOString();

    // Expire any timed locks that have passed
    this.db
      .prepare(`UPDATE locks SET active = 0 WHERE deviceId = ? AND active = 1 AND expiresAt IS NOT NULL AND expiresAt <= ?`)
      .run(deviceId, now);

    const activeLocks = this.db
      .prepare(`SELECT * FROM locks WHERE deviceId = ? AND active = 1`)
      .all(deviceId) as Array<{
      id: string;
      lockType: LockType;
      expiresAt: string | null;
      message: string | null;
      reason: string | null;
    }>;

    const device = this.db.prepare('SELECT policyVersion FROM devices WHERE id = ?').get(deviceId) as
      | { policyVersion: number }
      | undefined;

    if (activeLocks.length === 0) {
      return {
        lockState: 'UNLOCKED',
        lockType: null,
        expiresAt: null,
        message: 'Device is unlocked.',
        reason: null,
        policyVersion: device?.policyVersion ?? 1,
      };
    }

    activeLocks.sort((a, b) => (LockPriority[b.lockType] ?? 0) - (LockPriority[a.lockType] ?? 0));
    const top = activeLocks[0];

    return {
      lockState: 'LOCKED',
      lockType: top.lockType,
      expiresAt: top.expiresAt,
      message: top.message ?? 'Your computer is currently locked.',
      reason: top.reason,
      policyVersion: device?.policyVersion ?? 1,
    };
  }

  createLock(input: {
    deviceId: string;
    lockType: LockType;
    durationMinutes?: number;
    expiresAt?: string;
    reason?: string;
    message?: string;
    actor: string;
  }) {
    const id = crypto.randomUUID();
    const now = new Date();
    let expiresAt: string | null = input.expiresAt ?? null;
    if (!expiresAt && input.lockType === 'TIMED' && input.durationMinutes) {
      expiresAt = new Date(now.getTime() + input.durationMinutes * 60 * 1000).toISOString();
    }

    this.db
      .prepare(
        `INSERT INTO locks (id, deviceId, lockType, reason, message, startsAt, expiresAt, active, createdBy, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.deviceId,
        input.lockType,
        input.reason ?? null,
        input.message ?? 'Your computer is currently locked.',
        now.toISOString(),
        expiresAt,
        input.actor,
        now.toISOString()
      );

    this.db.prepare('UPDATE devices SET policyVersion = policyVersion + 1, agentStatus = ? WHERE id = ?').run('LOCKED', input.deviceId);

    this.audit.record({
      actor: input.actor,
      deviceId: input.deviceId,
      action: 'LOCK_CREATED',
      result: 'SUCCESS',
      metadata: { lockId: id, lockType: input.lockType, expiresAt, reason: input.reason },
    });

    const policy = this.getEffectivePolicy(input.deviceId);
    this.ws.sendToAgent(input.deviceId, {
      version: PROTOCOL_VERSION,
      type: 'POLICY_UPDATE',
      policy,
    });
    this.commands.createAndDispatch({
      deviceId: input.deviceId,
      action: 'LOCK',
      parameters: { lockId: id, policy },
      requestedBy: input.actor,
    });

    return { id, policy };
  }

  unlockDevice(deviceId: string, actor: string) {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE locks SET active = 0, cancelledAt = ? WHERE deviceId = ? AND active = 1`)
      .run(now, deviceId);

    const online = this.ws.isAgentConnected(deviceId);
    this.db
      .prepare('UPDATE devices SET policyVersion = policyVersion + 1, agentStatus = ? WHERE id = ?')
      .run(online ? 'ONLINE' : 'OFFLINE', deviceId);

    this.audit.record({
      actor,
      deviceId,
      action: 'DEVICE_UNLOCKED',
      result: 'SUCCESS',
    });

    const policy = this.getEffectivePolicy(deviceId);
    this.ws.sendToAgent(deviceId, {
      version: PROTOCOL_VERSION,
      type: 'POLICY_UPDATE',
      policy,
    });
    this.commands.createAndDispatch({
      deviceId,
      action: 'UNLOCK',
      parameters: { policy },
      requestedBy: actor,
    });

    return policy;
  }

  createUnlockCode(deviceId: string, actor: string, ttlMinutes: number = 15) {
    const code = generateUnlockCode();
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO unlock_codes (id, deviceId, codeHash, expiresAt, createdBy, createdAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, deviceId, hashSecret(code), expiresAt, actor, now.toISOString());

    this.audit.record({
      actor,
      deviceId,
      action: 'UNLOCK_CODE_CREATED',
      result: 'SUCCESS',
      metadata: { unlockCodeId: id, expiresAt },
    });

    return { id, code, expiresAt };
  }

  /** Per-device failed-redeem counter. Six-digit codes need a limit to resist guessing. */
  private redeemFailures = new Map<string, { count: number; windowStart: number }>();
  private static readonly REDEEM_MAX_FAILURES = 5;
  private static readonly REDEEM_WINDOW_MS = 15 * 60 * 1000;

  isRedeemBlocked(deviceId: string): boolean {
    const entry = this.redeemFailures.get(deviceId);
    if (!entry) return false;
    if (Date.now() - entry.windowStart > PolicyService.REDEEM_WINDOW_MS) {
      this.redeemFailures.delete(deviceId);
      return false;
    }
    return entry.count >= PolicyService.REDEEM_MAX_FAILURES;
  }

  private recordRedeemFailure(deviceId: string) {
    const now = Date.now();
    const entry = this.redeemFailures.get(deviceId);
    if (!entry || now - entry.windowStart > PolicyService.REDEEM_WINDOW_MS) {
      this.redeemFailures.set(deviceId, { count: 1, windowStart: now });
    } else {
      entry.count += 1;
    }
  }

  redeemUnlockCode(deviceId: string, code: string): boolean {
    if (this.isRedeemBlocked(deviceId)) {
      this.audit.record({
        actor: 'device',
        deviceId,
        action: 'UNLOCK_CODE_REJECTED',
        result: 'FAILURE',
        metadata: { reason: 'Too many attempts' },
      });
      return false;
    }
    const now = new Date().toISOString();
    const codeHash = hashSecret(code.trim());
    const row = this.db
      .prepare(
        `SELECT id, expiresAt FROM unlock_codes
         WHERE deviceId = ? AND codeHash = ? AND usedAt IS NULL`
      )
      .get(deviceId, codeHash) as { id: string; expiresAt: string } | undefined;

    if (!row || row.expiresAt < now) {
      this.recordRedeemFailure(deviceId);
      this.audit.record({
        actor: 'device',
        deviceId,
        action: 'UNLOCK_CODE_REJECTED',
        result: 'FAILURE',
        metadata: { reason: !row ? 'Invalid code' : 'Expired code' },
      });
      return false;
    }

    this.redeemFailures.delete(deviceId);
    this.db.prepare('UPDATE unlock_codes SET usedAt = ? WHERE id = ?').run(now, row.id);
    this.audit.record({
      actor: 'device',
      deviceId,
      action: 'UNLOCK_CODE_USED',
      result: 'SUCCESS',
      metadata: { unlockCodeId: row.id },
    });

    this.unlockDevice(deviceId, 'unlock_code');
    return true;
  }

  getLockScreenConfig(): LockScreenConfig {
    const row = this.db
      .prepare(`SELECT valueJson FROM system_settings WHERE key = 'lock_screen_config'`)
      .get() as { valueJson: string } | undefined;
    if (!row) {
      return {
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
      };
    }
    return JSON.parse(row.valueJson);
  }

  saveLockScreenConfig(config: LockScreenConfig) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO system_settings (key, valueJson, updatedAt) VALUES ('lock_screen_config', ?, ?)
         ON CONFLICT(key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`
      )
      .run(JSON.stringify(config), now);
  }
}
