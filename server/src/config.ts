import { z } from 'zod';

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_PATH: z.string().default('./homesentinel.db'),
  SESSION_SECRET: z.string().min(16).default('homesentinel-dev-secret-change-in-prod'),
  KILL_SWITCH_KEY_PATH: z.string().default('./kill-switch.key'),
  SCREEN_SESSION_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(1800),
  COMMAND_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(60),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
});

export type ServerConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  return ConfigSchema.parse(env);
}
