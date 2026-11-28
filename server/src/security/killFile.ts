import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Kill file: a signed, device-bound instruction that the agent accepts from a
 * removable drive. The server signs it with an Ed25519 private key that never
 * leaves the server. Agents verify it with the pinned public key.
 *
 * On-disk format (file name HS-KILL.hsk in the drive root):
 *   { "payload": "<JSON string of KillFilePayload>", "signature": "<base64 Ed25519 signature over payload bytes>" }
 *
 * The payload is signed as the exact string, so there is no canonicalisation step.
 */

export const KILL_FILE_NAME = 'HS-KILL.hsk';
export const KILL_FILE_VERSION = 1;

export interface KillFilePayload {
  v: number;
  id: string;
  deviceId: string;
  issuedAt: string;
  expiresAt: string;
  issuedBy: string;
}

export interface SignedKillFile {
  fileName: string;
  content: string;
  payload: KillFilePayload;
  publicKeyBase64: string;
  expiresAt: string;
}

/** Loads the Ed25519 private key from `keyPath`, or creates one on first use. */
export function loadOrCreateSigningKey(keyPath: string): crypto.KeyObject {
  if (fs.existsSync(keyPath)) {
    return crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
  }
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(keyPath, pem, { mode: 0o600 });
  return privateKey;
}

/** Raw 32-byte Ed25519 public key, base64-encoded. This is the form the agent pins. */
export function publicKeyBase64(privateKey: crypto.KeyObject): string {
  const spki = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  // Ed25519 SPKI DER is a fixed 12-byte header followed by the 32-byte key.
  return Buffer.from(spki).subarray(spki.length - 32).toString('base64');
}

export function buildKillFile(
  privateKey: crypto.KeyObject,
  input: { deviceId: string; issuedBy: string; validDays: number },
  now: Date = new Date(),
): SignedKillFile {
  const expires = new Date(now.getTime() + input.validDays * 24 * 60 * 60 * 1000);
  const payload: KillFilePayload = {
    v: KILL_FILE_VERSION,
    id: crypto.randomUUID(),
    deviceId: input.deviceId,
    issuedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    issuedBy: input.issuedBy,
  };
  const payloadString = JSON.stringify(payload);
  const signature = crypto.sign(null, Buffer.from(payloadString, 'utf8'), privateKey);
  const content = JSON.stringify({ payload: payloadString, signature: signature.toString('base64') });

  return {
    fileName: KILL_FILE_NAME,
    content,
    payload,
    publicKeyBase64: publicKeyBase64(privateKey),
    expiresAt: payload.expiresAt,
  };
}

/** Server-side check of a file produced by buildKillFile. Used by tests and diagnostics. */
export function verifyKillFile(content: string, publicKey: crypto.KeyObject): KillFilePayload | null {
  try {
    const env = JSON.parse(content) as { payload: string; signature: string };
    const ok = crypto.verify(null, Buffer.from(env.payload, 'utf8'), publicKey, Buffer.from(env.signature, 'base64'));
    return ok ? (JSON.parse(env.payload) as KillFilePayload) : null;
  } catch {
    return null;
  }
}
