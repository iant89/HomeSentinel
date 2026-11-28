import type { FastifyInstance } from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  AgentMessageSchema,
  LockScreenConfigSchema,
  LockTypeSchema,
  PROTOCOL_VERSION,
  ScreenQualitySchema,
} from '@homesentinel/shared';
import type { AuthService } from '../auth/authService.js';
import type { AuditService } from '../audit/auditService.js';
import type { EnrollmentService } from '../enrollment/enrollmentService.js';
import type { CommandService } from '../commands/commandService.js';
import type { PolicyService } from '../policies/policyService.js';
import type { ScreenService } from '../signaling/screenService.js';
import type { WsManager } from '../websocket/wsManager.js';
import { buildKillFile, publicKeyBase64 } from '../security/killFile.js';

export interface AppServices {
  db: DatabaseSync;
  auth: AuthService;
  audit: AuditService;
  enrollment: EnrollmentService;
  commands: CommandService;
  policy: PolicyService;
  screen: ScreenService;
  ws: WsManager;
  killKey: crypto.KeyObject;
}

export function registerRoutes(app: FastifyInstance, s: AppServices) {
  // Health check
  app.get('/api/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
    connectedAgents: s.ws.getConnectedAgentCount(),
  }));

  // Agent Installer & Auto-Updater endpoints
  const AGENT_FILES = [
    'homesentinel-service.exe',
    'homesentinel-session.exe',
    'homesentinel-lockscreen.exe',
    'homesentinel-screen.exe',
  ];

  function resolveAgentFile(filename: string): string | null {
    const safeName = path.basename(filename);
    const candidates = [
      path.resolve(process.cwd(), `../agent-rs/dist/staging/${safeName}`),
      path.resolve(process.cwd(), `agent-rs/dist/staging/${safeName}`),
      path.resolve(process.cwd(), `../agent-rs/target/x86_64-pc-windows-msvc/release/${safeName}`),
      path.resolve(process.cwd(), `../agent-rs/target/x86_64-pc-windows-gnu/release/${safeName}`),
    ];
    return candidates.find((p) => fs.existsSync(p)) ?? null;
  }

  app.get('/api/agent/manifest', async () => ({
    version: process.env.AGENT_VERSION || '1.0.0',
    files: AGENT_FILES.map((name) => ({
      name,
      url: `/api/agent/files/${name}`,
      available: resolveAgentFile(name) !== null,
    })),
  }));

  app.get('/api/agent/files/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    if (!AGENT_FILES.includes(filename)) {
      return reply.status(404).send({ error: 'Unknown agent file' });
    }
    const found = resolveAgentFile(filename);
    if (!found) {
      return reply.status(404).send({ error: `${filename} has not been compiled yet.` });
    }
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.type('application/octet-stream');
    return reply.send(fs.createReadStream(found));
  });

  app.get('/api/agent/installer', async (_request, reply) => {
    const candidates = [
      path.resolve(process.cwd(), '../agent-rs/dist/HomeSentinel-Agent-Setup.exe'),
      path.resolve(process.cwd(), 'agent-rs/dist/HomeSentinel-Agent-Setup.exe'),
      path.resolve(process.cwd(), '../agent-rs/dist/HomeSentinel-Agent-Setup.zip'),
      path.resolve(process.cwd(), 'agent-rs/dist/HomeSentinel-Agent-Setup.zip'),
      path.resolve(process.cwd(), '../agent-rs/target/x86_64-pc-windows-msvc/release/homesentinel-installer.exe'),
      path.resolve(process.cwd(), '../agent-rs/target/x86_64-pc-windows-gnu/release/homesentinel-installer.exe'),
      path.resolve(process.cwd(), '../agent-rs/target/x86_64-pc-windows-msvc/release/homesentinel-service.exe'),
      path.resolve(process.cwd(), '../agent-rs/target/x86_64-pc-windows-gnu/release/homesentinel-service.exe'),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      return reply.status(404).send({
        error: 'Windows Agent installer not compiled yet. Run agent-rs/build.ps1 or agent-rs/build.sh first.',
      });
    }
    const filename = path.basename(found);
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.type('application/octet-stream');
    return reply.send(fs.createReadStream(found));
  });

  // ============================================================================
  // Auth (Section 52, 55)
  // ============================================================================
  app.post('/api/auth/login', async (request, reply) => {
    const body = z.object({ username: z.string().min(1), password: z.string().min(1) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid request' });

    const result = s.auth.login(body.data.username, body.data.password);
    if (!result) return reply.status(401).send({ error: 'Invalid username or password' });

    reply.setCookie('hs_session', result.token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 86400,
    });
    return { user: result.user, token: result.token };
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie('hs_session', { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = s.auth.verifyRequest(request);
    if (!user) return reply.status(401).send({ error: 'Unauthorized' });
    return { user };
  });

  // ============================================================================
  // Enrollment (Section 11, 12, 55)
  // ============================================================================
  app.post('/api/enrollment/code', { preHandler: s.auth.requirePermission('DEVICE_ENROLL') }, async (request) => {
    const body = z.object({ hostname: z.string().optional() }).safeParse(request.body ?? {});
    return s.enrollment.createEnrollmentCode(request.authUser!.username, body.success ? body.data.hostname : undefined);
  });

  app.post('/api/enrollment', async (request, reply) => {
    const body = z
      .object({
        code: z.string().min(4),
        name: z.string().min(1),
        hostname: z.string().min(1),
        operatingSystem: z.string().optional(),
        operatingSystemVersion: z.string().optional(),
        agentVersion: z.string().optional(),
      })
      .safeParse(request.body);

    if (!body.success) return reply.status(400).send({ error: 'Invalid enrollment payload' });

    const result = s.enrollment.completeEnrollment(body.data);
    if (!result) return reply.status(401).send({ error: 'Invalid or expired enrollment code' });

    return result;
  });

  // ============================================================================
  // Devices (Section 9, 55, 61)
  // ============================================================================
  app.get('/api/devices', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async () => {
    const rows = s.db
      .prepare('SELECT * FROM devices WHERE revoked = 0 ORDER BY enrollmentDate DESC')
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      hostname: r.hostname,
      operatingSystem: r.operatingSystem,
      operatingSystemVersion: r.operatingSystemVersion,
      agentVersion: r.agentVersion,
      enrollmentDate: r.enrollmentDate,
      lastSeen: r.lastSeen,
      online: r.online === 1,
      currentUser: r.currentUser,
      assignedChildId: r.assignedChildId,
      displays: JSON.parse((r.displaysJson as string) || '[]'),
      capabilities: JSON.parse((r.capabilitiesJson as string) || '{}'),
      telemetry: JSON.parse((r.telemetryJson as string) || '{}'),
      policyVersion: r.policyVersion,
      agentStatus: r.agentStatus,
      effectivePolicy: s.policy.getEffectivePolicy(r.id as string),
    }));
  });

  app.get('/api/devices/:id', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const r = s.db.prepare('SELECT * FROM devices WHERE id = ? AND revoked = 0').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return reply.status(404).send({ error: 'Device not found' });

    return {
      id: r.id,
      name: r.name,
      hostname: r.hostname,
      operatingSystem: r.operatingSystem,
      operatingSystemVersion: r.operatingSystemVersion,
      agentVersion: r.agentVersion,
      enrollmentDate: r.enrollmentDate,
      lastSeen: r.lastSeen,
      online: r.online === 1,
      currentUser: r.currentUser,
      assignedChildId: r.assignedChildId,
      displays: JSON.parse((r.displaysJson as string) || '[]'),
      capabilities: JSON.parse((r.capabilitiesJson as string) || '{}'),
      telemetry: JSON.parse((r.telemetryJson as string) || '{}'),
      policyVersion: r.policyVersion,
      agentStatus: r.agentStatus,
      effectivePolicy: s.policy.getEffectivePolicy(id),
    };
  });

  app.patch('/api/devices/:id', { preHandler: s.auth.requirePermission('DEVICE_MANAGE') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).optional(),
        assignedChildId: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid payload' });

    if (body.data.name !== undefined) {
      s.db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(body.data.name, id);
    }
    if (body.data.assignedChildId !== undefined) {
      s.db.prepare('UPDATE devices SET assignedChildId = ? WHERE id = ?').run(body.data.assignedChildId, id);
    }
    return { ok: true };
  });

  app.delete('/api/devices/:id', { preHandler: s.auth.requirePermission('DEVICE_REVOKE') }, async (request) => {
    const { id } = request.params as { id: string };
    s.enrollment.revokeDevice(id, request.authUser!.username);
    return { ok: true };
  });

  app.post('/api/devices/:id/lock', { preHandler: s.auth.requirePermission('LOCK_CREATE') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        lockType: LockTypeSchema.default('UNTIL_UNLOCKED'),
        durationMinutes: z.number().int().positive().optional(),
        reason: z.string().optional(),
        message: z.string().optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: 'Invalid lock request' });

    return s.policy.createLock({
      deviceId: id,
      lockType: body.data.lockType,
      durationMinutes: body.data.durationMinutes,
      reason: body.data.reason,
      message: body.data.message,
      actor: request.authUser!.username,
    });
  });

  app.post('/api/devices/:id/unlock', { preHandler: s.auth.requirePermission('DEVICE_UNLOCK') }, async (request) => {
    const { id } = request.params as { id: string };
    const policy = s.policy.unlockDevice(id, request.authUser!.username);
    return { ok: true, policy };
  });

  app.post('/api/devices/:id/restart', { preHandler: s.auth.requirePermission('DEVICE_MANAGE') }, async (request) => {
    const { id } = request.params as { id: string };
    return s.commands.createAndDispatch({
      deviceId: id,
      action: 'RESTART',
      requestedBy: request.authUser!.username,
    });
  });

  app.post('/api/devices/:id/shutdown', { preHandler: s.auth.requirePermission('DEVICE_MANAGE') }, async (request) => {
    const { id } = request.params as { id: string };
    return s.commands.createAndDispatch({
      deviceId: id,
      action: 'SHUTDOWN',
      requestedBy: request.authUser!.username,
    });
  });

  app.post('/api/devices/:id/unlock-code', { preHandler: s.auth.requirePermission('DEVICE_UNLOCK') }, async (request) => {
    const { id } = request.params as { id: string };
    return s.policy.createUnlockCode(id, request.authUser!.username);
  });

  app.post('/api/devices/:id/redeem-unlock-code', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ code: z.string().min(4) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid code' });

    if (s.policy.isRedeemBlocked(id)) {
      return reply.status(429).send({ error: 'Too many attempts. Try again later.' });
    }
    const ok = s.policy.redeemUnlockCode(id, body.data.code);
    if (!ok) return reply.status(403).send({ error: 'Invalid or expired unlock code' });
    return { ok: true };
  });

  // Kill file: a signed file the operator copies to a USB drive. The agent acts on it.
  app.get('/api/kill-switch/public-key', { preHandler: s.auth.requirePermission('POLICY_MANAGE') }, async () => ({
    algorithm: 'Ed25519',
    publicKeyBase64: publicKeyBase64(s.killKey),
  }));

  app.post('/api/devices/:id/kill-file', { preHandler: s.auth.requirePermission('DEVICE_UNLOCK') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({ validDays: z.number().int().min(1).max(3650).default(365) })
      .safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: 'validDays must be 1-3650' });

    const device = s.db.prepare('SELECT id FROM devices WHERE id = ? AND revoked = 0').get(id);
    if (!device) return reply.status(404).send({ error: 'Device not found' });

    const actor = request.authUser!.username;
    const file = buildKillFile(s.killKey, { deviceId: id, issuedBy: actor, validDays: body.data.validDays });
    s.audit.record({
      actor,
      deviceId: id,
      action: 'KILL_FILE_CREATED',
      result: 'SUCCESS',
      metadata: { killFileId: file.payload.id, expiresAt: file.expiresAt },
    });
    return file;
  });

  // ============================================================================
  // Children (Section 10)
  // ============================================================================
  app.get('/api/children', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async () => {
    return s.db.prepare('SELECT * FROM children ORDER BY displayName ASC').all();
  });

  app.post('/api/children', { preHandler: s.auth.requirePermission('DEVICE_MANAGE') }, async (request, reply) => {
    const body = z.object({ displayName: z.string().min(1), avatar: z.string().optional() }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid child payload' });

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    s.db
      .prepare('INSERT INTO children (id, displayName, avatar, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
      .run(id, body.data.displayName, body.data.avatar ?? null, now, now);

    return { id, displayName: body.data.displayName, avatar: body.data.avatar ?? null, createdAt: now, updatedAt: now };
  });

  app.delete('/api/children/:id', { preHandler: s.auth.requirePermission('DEVICE_MANAGE') }, async (request) => {
    const { id } = request.params as { id: string };
    s.db.prepare('DELETE FROM children WHERE id = ?').run(id);
    return { ok: true };
  });

  // ============================================================================
  // Locks & Lock Screen Config (Section 17, 19, 55)
  // ============================================================================
  app.get('/api/locks', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async () => {
    return s.db.prepare('SELECT * FROM locks WHERE active = 1 ORDER BY createdAt DESC').all();
  });

  app.delete('/api/locks/:id', { preHandler: s.auth.requirePermission('LOCK_CANCEL') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const lock = s.db.prepare('SELECT deviceId FROM locks WHERE id = ?').get(id) as { deviceId: string } | undefined;
    if (!lock) return reply.status(404).send({ error: 'Lock not found' });

    s.policy.unlockDevice(lock.deviceId, request.authUser!.username);
    return { ok: true };
  });

  app.get('/api/lock-screen/config', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async () => {
    return s.policy.getLockScreenConfig();
  });

  app.put('/api/lock-screen/config', { preHandler: s.auth.requirePermission('POLICY_MANAGE') }, async (request, reply) => {
    const parsed = LockScreenConfigSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid lock screen config' });

    s.policy.saveLockScreenConfig(parsed.data);
    s.audit.record({
      actor: request.authUser!.username,
      action: 'POLICY_UPDATED',
      result: 'SUCCESS',
      metadata: { type: 'LOCK_SCREEN_CONFIG' },
    });
    return parsed.data;
  });

  // ============================================================================
  // Schedules (Section 21, 55)
  // ============================================================================
  app.get('/api/schedules', { preHandler: s.auth.requirePermission('DEVICE_VIEW') }, async () => {
    const rows = s.db.prepare('SELECT * FROM schedules ORDER BY createdAt DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      daysOfWeek: JSON.parse((r.daysOfWeekJson as string) || '[]'),
      enabled: r.enabled === 1,
    }));
  });

  app.post('/api/schedules', { preHandler: s.auth.requirePermission('SCHEDULE_MANAGE') }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1),
        targetType: z.enum(['DEVICE', 'CHILD']),
        targetId: z.string().min(1),
        daysOfWeek: z.array(z.number().int().min(0).max(6)),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        timezone: z.string().default('UTC'),
        enabled: z.boolean().default(true),
        oneTimeDate: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid schedule' });

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    s.db
      .prepare(
        `INSERT INTO schedules (id, name, targetType, targetId, daysOfWeekJson, startTime, endTime, timezone, enabled, oneTimeDate, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        body.data.name,
        body.data.targetType,
        body.data.targetId,
        JSON.stringify(body.data.daysOfWeek),
        body.data.startTime,
        body.data.endTime,
        body.data.timezone,
        body.data.enabled ? 1 : 0,
        body.data.oneTimeDate ?? null,
        now,
        now
      );

    return { id, ...body.data, createdAt: now, updatedAt: now };
  });

  app.delete('/api/schedules/:id', { preHandler: s.auth.requirePermission('SCHEDULE_MANAGE') }, async (request) => {
    const { id } = request.params as { id: string };
    s.db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
    return { ok: true };
  });

  // ============================================================================
  // Screen Sessions (Section 27, 55)
  // ============================================================================
  app.get('/api/screens/sessions', { preHandler: s.auth.requirePermission('SCREEN_VIEW') }, async () => {
    return s.db.prepare('SELECT * FROM screen_sessions ORDER BY createdAt DESC LIMIT 50').all();
  });

  app.post('/api/screens/sessions', { preHandler: s.auth.requirePermission('SCREEN_START') }, async (request, reply) => {
    const body = z
      .object({
        deviceId: z.string().min(1),
        displayId: z.string().optional(),
        qualityPreset: ScreenQualitySchema.optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid screen session request' });

    return s.screen.createSession({
      deviceId: body.data.deviceId,
      requestedBy: request.authUser!.username,
      displayId: body.data.displayId,
      qualityPreset: body.data.qualityPreset,
    });
  });

  app.delete('/api/screens/sessions/:id', { preHandler: s.auth.requirePermission('SCREEN_STOP') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const res = s.screen.stopSession(id, request.authUser!.username);
    if (!res) return reply.status(404).send({ error: 'Session not found' });
    return res;
  });

  // ============================================================================
  // Audit Log (Section 22, 55)
  // ============================================================================
  app.get('/api/audit', { preHandler: s.auth.requirePermission('AUDIT_VIEW') }, async (request) => {
    const q = request.query as { deviceId?: string; action?: string; limit?: string };
    return s.audit.query({
      deviceId: q.deviceId,
      action: q.action,
      limit: q.limit ? Number(q.limit) : 100,
    });
  });

  // ============================================================================
  // WebSocket: Agent Persistent Connection (Section 13, 56)
  // ============================================================================
  app.get('/ws/agent', { websocket: true }, (socket) => {
    let authenticatedDeviceId: string | null = null;

    socket.on('message', (raw: Buffer) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw.toString('utf8'));
      } catch {
        socket.close(1008, 'Invalid JSON');
        return;
      }

      const parsed = AgentMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        socket.close(1008, 'Invalid protocol message');
        return;
      }

      const msg = parsed.data;

      if (msg.type === 'AGENT_HELLO') {
        const ok = s.enrollment.verifyDeviceCredential(msg.deviceId, msg.credential);
        if (!ok) {
          s.audit.record({
            actor: msg.deviceId,
            deviceId: msg.deviceId,
            action: 'INVALID_CREDENTIAL',
            result: 'DENIED',
          });
          socket.close(1008, 'Authentication failed');
          return;
        }

        authenticatedDeviceId = msg.deviceId;
        s.ws.registerAgent(msg.deviceId, socket);

        const now = new Date().toISOString();
        s.db
          .prepare(
            `UPDATE devices SET online = 1, lastSeen = ?, agentVersion = ?, hostname = ?,
             operatingSystem = ?, operatingSystemVersion = ?, currentUser = ?,
             displaysJson = ?, capabilitiesJson = ?, agentStatus = ?
             WHERE id = ?`
          )
          .run(
            now,
            msg.agentVersion,
            msg.hostname,
            msg.operatingSystem,
            msg.operatingSystemVersion,
            msg.currentUser ?? null,
            JSON.stringify(msg.displays),
            JSON.stringify(msg.capabilities),
            msg.lockState === 'LOCKED' ? 'LOCKED' : 'ONLINE',
            msg.deviceId
          );

        s.audit.record({
          actor: 'agent',
          deviceId: msg.deviceId,
          action: 'DEVICE_CONNECTED',
          result: 'SUCCESS',
          metadata: { agentVersion: msg.agentVersion },
        });

        // Reconcile policy & flush queued commands
        const policy = s.policy.getEffectivePolicy(msg.deviceId);
        s.ws.sendToAgent(msg.deviceId, {
          version: PROTOCOL_VERSION,
          type: 'POLICY_UPDATE',
          policy,
        });
        s.commands.flushQueuedForDevice(msg.deviceId);
        s.ws.broadcastToParents({ type: 'DEVICE_CONNECTED', deviceId: msg.deviceId });
        return;
      }

      if (!authenticatedDeviceId) {
        socket.close(1008, 'Must send AGENT_HELLO first');
        return;
      }

      const now = new Date().toISOString();
      switch (msg.type) {
        case 'HEARTBEAT':
          s.db
            .prepare(
              `UPDATE devices SET lastSeen = ?, currentUser = COALESCE(?, currentUser),
               telemetryJson = COALESCE(?, telemetryJson), agentStatus = COALESCE(?, agentStatus)
               WHERE id = ?`
            )
            .run(
              now,
              msg.currentUser ?? null,
              msg.telemetry ? JSON.stringify(msg.telemetry) : null,
              msg.state ?? null,
              authenticatedDeviceId
            );
          break;

        case 'COMMAND_ACK':
          s.commands.handleAck(msg.commandId, msg.state);
          break;

        case 'COMMAND_RESULT':
          s.commands.handleResult(msg.commandId, msg.state, msg.result, msg.error);
          break;

        case 'DEVICE_STATUS':
          s.db
            .prepare(
              `UPDATE devices SET lastSeen = ?, agentStatus = ?, currentUser = COALESCE(?, currentUser),
               displaysJson = COALESCE(?, displaysJson), telemetryJson = COALESCE(?, telemetryJson)
               WHERE id = ?`
            )
            .run(
              now,
              msg.state,
              msg.currentUser ?? null,
              msg.displays ? JSON.stringify(msg.displays) : null,
              msg.telemetry ? JSON.stringify(msg.telemetry) : null,
              authenticatedDeviceId
            );
          s.ws.broadcastToParents({ type: 'DEVICE_STATUS', deviceId: authenticatedDeviceId, state: msg.state });
          break;

        case 'TAMPER_EVENT':
          s.audit.record({
            actor: 'agent',
            deviceId: authenticatedDeviceId,
            action: 'TAMPER_EVENT',
            result: 'FAILURE',
            metadata: { event: msg.event, details: msg.details, timestamp: msg.timestamp },
          });
          s.ws.broadcastToParents({
            type: 'TAMPER_EVENT',
            deviceId: authenticatedDeviceId,
            event: msg.event,
          });
          break;

        case 'SCREEN_SIGNAL':
          s.ws.broadcastToParents({
            type: 'SCREEN_SIGNAL',
            deviceId: authenticatedDeviceId,
            sessionId: msg.sessionId,
            signalType: msg.signalType,
            payload: msg.payload,
          });
          break;
      }
    });

    socket.on('close', () => {
      if (authenticatedDeviceId) {
        s.ws.unregisterAgent(authenticatedDeviceId, socket);
        s.db
          .prepare(`UPDATE devices SET online = 0, agentStatus = 'OFFLINE' WHERE id = ?`)
          .run(authenticatedDeviceId);
        s.audit.record({
          actor: 'agent',
          deviceId: authenticatedDeviceId,
          action: 'DEVICE_DISCONNECTED',
          result: 'SUCCESS',
        });
        s.ws.broadcastToParents({ type: 'DEVICE_DISCONNECTED', deviceId: authenticatedDeviceId });
      }
    });
  });

  // ============================================================================
  // WebSocket: Parent Console Live Updates & WebRTC Signaling
  // ============================================================================
  app.get('/ws/parent', { websocket: true }, (socket, request) => {
    const user = s.auth.verifyRequest(request);
    if (!user) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    s.ws.registerParent(socket);
    socket.on('message', (raw: Buffer) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as {
          type?: string;
          deviceId?: string;
          sessionId?: string;
          signalType?: 'OFFER' | 'ANSWER' | 'ICE_CANDIDATE' | 'QUALITY_CHANGE';
          payload?: Record<string, unknown>;
        };
        if (msg.type === 'SCREEN_SIGNAL' && msg.deviceId && msg.sessionId && msg.signalType) {
          s.ws.sendToAgent(msg.deviceId, {
            version: PROTOCOL_VERSION,
            type: 'SCREEN_SIGNAL',
            sessionId: msg.sessionId,
            signalType: msg.signalType,
            payload: msg.payload ?? {},
          });
        }
      } catch {
        // ignore malformed parent messages
      }
    });

    socket.on('close', () => {
      s.ws.unregisterParent(socket);
    });
  });
}
