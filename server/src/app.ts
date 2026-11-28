import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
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

  registerRoutes(app, { db, auth, audit, enrollment, commands, policy, screen, ws });

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, config, db, services: { audit, auth, ws, commands, enrollment, policy, screen } };
}
