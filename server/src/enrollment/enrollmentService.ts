import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { generateCredential, generateEnrollmentCode, hashSecret } from '../security/crypto.js';
import type { AuditService } from '../audit/auditService.js';

export class EnrollmentService {
  constructor(private db: DatabaseSync, private audit: AuditService) {}

  createEnrollmentCode(actor: string, hostname?: string, ttlMinutes: number = 15) {
    const code = generateEnrollmentCode();
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO enrollment_codes (id, codeHash, hostname, expiresAt, createdAt)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, hashSecret(code), hostname ?? null, expiresAt, now.toISOString());

    return { id, code, expiresAt };
  }

  completeEnrollment(input: {
    code: string;
    name: string;
    hostname: string;
    operatingSystem?: string;
    operatingSystemVersion?: string;
    agentVersion?: string;
  }) {
    const now = new Date().toISOString();
    const codeHash = hashSecret(input.code.trim().toUpperCase());

    const row = this.db
      .prepare(
        `SELECT id, expiresAt, usedAt FROM enrollment_codes
         WHERE codeHash = ? AND usedAt IS NULL`
      )
      .get(codeHash) as { id: string; expiresAt: string; usedAt: string | null } | undefined;

    if (!row || row.expiresAt < now) {
      this.audit.record({
        actor: input.hostname,
        action: 'INVALID_ENROLLMENT',
        result: 'FAILURE',
        metadata: { reason: !row ? 'Invalid or already used code' : 'Expired code' },
      });
      return null;
    }

    // Invalidate single-use code immediately
    this.db.prepare('UPDATE enrollment_codes SET usedAt = ? WHERE id = ?').run(now, row.id);

    const deviceId = crypto.randomUUID();
    const credential = generateCredential();
    const credId = crypto.randomUUID();

    this.db
      .prepare(
        `INSERT INTO devices (id, name, hostname, operatingSystem, operatingSystemVersion, agentVersion, enrollmentDate, online, agentStatus)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'OFFLINE')`
      )
      .run(
        deviceId,
        input.name,
        input.hostname,
        input.operatingSystem ?? 'Windows',
        input.operatingSystemVersion ?? '11',
        input.agentVersion ?? '1.0.0',
        now
      );

    this.db
      .prepare(
        `INSERT INTO device_credentials (id, deviceId, credentialHash, createdAt)
         VALUES (?, ?, ?, ?)`
      )
      .run(credId, deviceId, hashSecret(credential), now);

    this.audit.record({
      actor: 'enrollment',
      deviceId,
      action: 'DEVICE_ENROLLED',
      result: 'SUCCESS',
      metadata: { hostname: input.hostname, name: input.name },
    });

    return { deviceId, credential };
  }

  verifyDeviceCredential(deviceId: string, credential: string): boolean {
    const device = this.db
      .prepare('SELECT id, revoked FROM devices WHERE id = ?')
      .get(deviceId) as { id: string; revoked: number } | undefined;

    if (!device || device.revoked === 1) return false;

    const credHash = hashSecret(credential);
    const cred = this.db
      .prepare(
        `SELECT id FROM device_credentials
         WHERE deviceId = ? AND credentialHash = ? AND revokedAt IS NULL`
      )
      .get(deviceId, credHash) as { id: string } | undefined;

    return !!cred;
  }

  revokeDevice(deviceId: string, actor: string) {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE devices SET revoked = 1, online = 0, agentStatus = ? WHERE id = ?').run('OFFLINE', deviceId);
    this.db
      .prepare('UPDATE device_credentials SET revokedAt = ? WHERE deviceId = ? AND revokedAt IS NULL')
      .run(now, deviceId);

    this.audit.record({
      actor,
      deviceId,
      action: 'DEVICE_REVOKED',
      result: 'SUCCESS',
    });
  }
}
