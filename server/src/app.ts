import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, type ServerConfig } from './config.js';
import { createDatabase } from './database/db.js';
import { AuditService } from './audit/auditService.js';
import { AuthService } from './auth/authService.js';
import { WsManager } from './websocket/wsManager.js';
import { CommandService } from './commands/commandService.js';
import { EnrollmentService } from './enrollment/enrollmentService.js';
import { PolicyService } from './policies/policyService.js';
import { ScreenService } from './signaling/screenService.js';
import { registerRoutes } from './api/routes.js';
import { loadOrCreateSigningKey } from './security/killFile.js';

export async function buildApp(customConfig?: Partial<ServerConfig>) {
  const config = loadConfig({ ...process.env, ...customConfig } as Record<string, string | undefined>);
  const db = createDatabase(config.DATABASE_PATH);

  const app = Fastify({
    logger: customConfig?.LOG_LEVEL ? { level: customConfig.LOG_LEVEL } : false,
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 200,
    timeWindow: '1 minute',
  });
  await app.register(websocket);

  const audit = new AuditService(db);
  const auth = new AuthService(db, config.SESSION_SECRET, audit);
  const ws = new WsManager();
  const commands = new CommandService(db, ws, audit, config.COMMAND_TIMEOUT_SECONDS);
  const enrollment = new EnrollmentService(db, audit);
  const policy = new PolicyService(db, ws, commands, audit);
  const screen = new ScreenService(db, ws, audit, config.SCREEN_SESSION_TIMEOUT_SECONDS);

  const killKey = loadOrCreateSigningKey(config.KILL_SWITCH_KEY_PATH);

  registerRoutes(app, { db, auth, audit, enrollment, commands, policy, screen, ws, killKey });

  // Serve built web UI if present (for single-process production deployment)
  const staticCandidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(process.cwd(), '../dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  const staticDir = staticCandidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (staticDir) {
    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.json': 'application/json',
    };
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/ws/')) {
        return reply.status(404).send({ error: 'Not found' });
      }
      const reqPath = request.url.split('?')[0];
      const filePath = path.join(staticDir, reqPath === '/' ? 'index.html' : reqPath);
      const resolved = path.resolve(filePath);
      if (resolved.startsWith(staticDir) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved);
        reply.type(mimeTypes[ext] || 'application/octet-stream');
        return reply.send(fs.createReadStream(resolved));
      }
      reply.type('text/html; charset=utf-8');
      return reply.send(fs.createReadStream(path.join(staticDir, 'index.html')));
    });
  }

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, config, db, services: { audit, auth, ws, commands, enrollment, policy, screen } };
}
