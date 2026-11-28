import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { buildKillFile, loadOrCreateSigningKey, publicKeyBase64, verifyKillFile } from '../src/security/killFile.js';

describe('kill file signing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-kill-'));
  const key = loadOrCreateSigningKey(path.join(dir, 'kill.key'));

  it('persists the key so the same key is loaded next time', () => {
    const again = loadOrCreateSigningKey(path.join(dir, 'kill.key'));
    expect(publicKeyBase64(again)).toBe(publicKeyBase64(key));
  });

  it('produces a 32-byte raw Ed25519 public key', () => {
    expect(Buffer.from(publicKeyBase64(key), 'base64')).toHaveLength(32);
  });

  it('verifies a freshly built file and binds it to the device', () => {
    const file = buildKillFile(key, { deviceId: 'dev-1', issuedBy: 'admin', validDays: 30 });
    const pub = crypto.createPublicKey(key);
    const verified = verifyKillFile(file.content, pub);
    expect(verified).not.toBeNull();
    expect(verified!.deviceId).toBe('dev-1');
    expect(verified!.v).toBe(1);
  });

  it('rejects a file whose payload was edited', () => {
    const file = buildKillFile(key, { deviceId: 'dev-1', issuedBy: 'admin', validDays: 30 });
    const env = JSON.parse(file.content) as { payload: string; signature: string };
    const forged = JSON.stringify({
      ...JSON.parse(env.payload),
      deviceId: 'dev-2',
    });
    const tampered = JSON.stringify({ payload: forged, signature: env.signature });
    expect(verifyKillFile(tampered, crypto.createPublicKey(key))).toBeNull();
  });

  it('rejects a file signed by a different key', () => {
    const other = crypto.generateKeyPairSync('ed25519').privateKey;
    const file = buildKillFile(other, { deviceId: 'dev-1', issuedBy: 'attacker', validDays: 30 });
    expect(verifyKillFile(file.content, crypto.createPublicKey(key))).toBeNull();
  });

  it('sets the expiry from validDays', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const file = buildKillFile(key, { deviceId: 'dev-1', issuedBy: 'admin', validDays: 10 }, now);
    expect(file.payload.expiresAt).toBe('2026-01-11T00:00:00.000Z');
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('kill file routes and redeem limiting', () => {
  let app: FastifyInstance;
  let token: string;
  let deviceId: string;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-kill-routes-'));

  beforeAll(async () => {
    const built = await buildApp({
      DATABASE_PATH: ':memory:',
      KILL_SWITCH_KEY_PATH: path.join(dir, 'kill.key'),
    });
    app = built.app;
    await app.ready();

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'homesentinel' },
    });
    token = login.json().token;

    const codeRes = await app.inject({
      method: 'POST',
      url: '/api/enrollment/code',
      headers: { Authorization: `Bearer ${token}` },
      payload: { hostname: 'KILL-TEST-PC' },
    });
    const enroll = await app.inject({
      method: 'POST',
      url: '/api/enrollment',
      payload: { code: codeRes.json().code, name: 'Kill test', hostname: 'KILL-TEST-PC' },
    });
    deviceId = enroll.json().deviceId;
  });

  afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('requires authentication to create a kill file', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/devices/${deviceId}/kill-file`, payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('returns a signed file for a known device that verifies with the published key', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/devices/${deviceId}/kill-file`,
      headers: { Authorization: `Bearer ${token}` },
      payload: { validDays: 7 },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.fileName).toBe('HS-KILL.hsk');

    const keyRes = await app.inject({
      method: 'GET',
      url: '/api/kill-switch/public-key',
      headers: { Authorization: `Bearer ${token}` },
    });
    const { publicKeyBase64: pubB64 } = keyRes.json();
    expect(pubB64).toBe(body.publicKeyBase64);

    const pub = crypto.createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'),
        Buffer.from(pubB64, 'base64'),
      ]),
      format: 'der',
      type: 'spki',
    });
    const verified = verifyKillFile(body.content, pub);
    expect(verified?.deviceId).toBe(deviceId);
  });

  it('returns 404 for an unknown device', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/devices/does-not-exist/kill-file',
      headers: { Authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('rate-limits unlock-code redemption after repeated wrong codes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${deviceId}/redeem-unlock-code`,
        payload: { code: '000000' },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 5).every((s) => s === 403)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});
