import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import crypto from 'node:crypto';
import { hashPassword } from '../security/crypto.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

export function createDatabase(dbPath: string): DatabaseSyncType {
  const db = new DatabaseSync(dbPath);

  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'PARENT',
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS children (
      id TEXT PRIMARY KEY,
      displayName TEXT NOT NULL,
      avatar TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      hostname TEXT NOT NULL,
      operatingSystem TEXT NOT NULL DEFAULT 'Windows',
      operatingSystemVersion TEXT NOT NULL DEFAULT '11',
      agentVersion TEXT NOT NULL DEFAULT '1.0.0',
      enrollmentDate TEXT NOT NULL,
      lastSeen TEXT,
      online INTEGER NOT NULL DEFAULT 0,
      currentUser TEXT,
      assignedChildId TEXT REFERENCES children(id) ON DELETE SET NULL,
      displaysJson TEXT NOT NULL DEFAULT '[]',
      capabilitiesJson TEXT NOT NULL DEFAULT '{}',
      telemetryJson TEXT NOT NULL DEFAULT '{}',
      policyVersion INTEGER NOT NULL DEFAULT 1,
      agentStatus TEXT NOT NULL DEFAULT 'OFFLINE',
      revoked INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS device_credentials (
      id TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      credentialHash TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      revokedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS enrollment_codes (
      id TEXT PRIMARY KEY,
      codeHash TEXT NOT NULL,
      hostname TEXT,
      expiresAt TEXT NOT NULL,
      usedAt TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS policies (
      id TEXT PRIMARY KEY,
      scopeType TEXT NOT NULL, -- GLOBAL | CHILD | DEVICE
      scopeId TEXT,
      lockState TEXT NOT NULL DEFAULT 'UNLOCKED',
      lockType TEXT,
      expiresAt TEXT,
      message TEXT NOT NULL DEFAULT 'Your computer is currently locked.',
      reason TEXT,
      lockScreenConfigJson TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locks (
      id TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      lockType TEXT NOT NULL, -- TIMED | UNTIL_UNLOCKED | SCHEDULED | EMERGENCY
      reason TEXT,
      message TEXT,
      startsAt TEXT NOT NULL,
      expiresAt TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      createdBy TEXT NOT NULL,
      cancelledAt TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS unlock_codes (
      id TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      codeHash TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      usedAt TEXT,
      createdBy TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      targetType TEXT NOT NULL, -- DEVICE | CHILD
      targetId TEXT NOT NULL,
      daysOfWeekJson TEXT NOT NULL, -- e.g. [1,2,3,4,5]
      startTime TEXT NOT NULL, -- HH:MM
      endTime TEXT NOT NULL,   -- HH:MM
      timezone TEXT NOT NULL DEFAULT 'UTC',
      enabled INTEGER NOT NULL DEFAULT 1,
      oneTimeDate TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      parametersJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      requestedBy TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'CREATED',
      correlationId TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS command_results (
      id TEXT PRIMARY KEY,
      commandId TEXT NOT NULL REFERENCES commands(id) ON DELETE CASCADE,
      state TEXT NOT NULL,
      resultJson TEXT,
      error TEXT,
      completedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS screen_sessions (
      id TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      requestedBy TEXT NOT NULL,
      displayId TEXT NOT NULL DEFAULT 'primary',
      qualityPreset TEXT NOT NULL DEFAULT 'BALANCED',
      status TEXT NOT NULL DEFAULT 'CREATED',
      createdAt TEXT NOT NULL,
      startedAt TEXT,
      endedAt TEXT,
      expiresAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      actor TEXT NOT NULL,
      deviceId TEXT,
      childId TEXT,
      action TEXT NOT NULL,
      result TEXT NOT NULL,
      metadataJson TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      valueJson TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_devices_child ON devices(assignedChildId);
    CREATE INDEX IF NOT EXISTS idx_locks_device ON locks(deviceId, active);
    CREATE INDEX IF NOT EXISTS idx_commands_device ON commands(deviceId, state);
    CREATE INDEX IF NOT EXISTS idx_command_results_cmd ON command_results(commandId);
    CREATE INDEX IF NOT EXISTS idx_screen_sessions_device ON screen_sessions(deviceId, status);
    CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_events(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_device ON audit_events(deviceId);
  `);

  // Seed default admin user if none exists
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  if (userCount.count === 0) {
    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO users (id, username, passwordHash, role, createdAt) VALUES (?, ?, ?, ?, ?)'
    ).run(id, 'admin', hashPassword('homesentinel'), 'ADMIN', new Date().toISOString());
  }

  return db;
}
