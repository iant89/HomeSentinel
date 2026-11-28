import { DatabaseSync } from 'node:sqlite';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ROLE_PERMISSIONS, type Permission, type Role } from '@homesentinel/shared';
import { signSessionToken, verifyPassword, verifySessionToken } from '../security/crypto.js';
import type { AuditService } from '../audit/auditService.js';

export interface AuthUser {
  userId: string;
  username: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export class AuthService {
  constructor(
    private db: DatabaseSync,
    private sessionSecret: string,
    private audit: AuditService
  ) {}

  login(username: string, password: string): { token: string; user: AuthUser } | null {
    const row = this.db
      .prepare('SELECT id, username, passwordHash, role FROM users WHERE username = ?')
      .get(username) as { id: string; username: string; passwordHash: string; role: Role } | undefined;

    if (!row || !verifyPassword(password, row.passwordHash)) {
      this.audit.record({
        actor: username,
        action: 'LOGIN_FAILED',
        result: 'FAILURE',
        metadata: { reason: 'Invalid credentials' },
      });
      return null;
    }

    const exp = Date.now() + 24 * 60 * 60 * 1000; // 24h
    const token = signSessionToken({ userId: row.id, role: row.role, exp }, this.sessionSecret);
    const user: AuthUser = { userId: row.id, username: row.username, role: row.role };

    this.audit.record({
      actor: row.username,
      action: 'LOGIN_SUCCESS',
      result: 'SUCCESS',
    });

    return { token, user };
  }

  verifyRequest(request: FastifyRequest): AuthUser | null {
    const authHeader = request.headers.authorization;
    let token: string | undefined;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    } else if (request.cookies?.hs_session) {
      token = request.cookies.hs_session;
    }
    if (!token) return null;

    const payload = verifySessionToken(token, this.sessionSecret);
    if (!payload) return null;

    const row = this.db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(payload.userId) as { id: string; username: string; role: Role } | undefined;

    if (!row) return null;
    return { userId: row.id, username: row.username, role: row.role };
  }

  requirePermission(permission: Permission) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const user = this.verifyRequest(request);
      if (!user) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }
      const perms = ROLE_PERMISSIONS[user.role] ?? [];
      if (!perms.includes(permission)) {
        this.audit.record({
          actor: user.username,
          action: 'UNAUTHORIZED_COMMAND',
          result: 'DENIED',
          metadata: { permission, path: request.url },
        });
        return reply.status(403).send({ error: 'Forbidden' });
      }
      request.authUser = user;
    };
  }
}
