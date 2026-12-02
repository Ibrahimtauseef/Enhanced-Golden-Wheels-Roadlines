import crypto from 'node:crypto';

export interface EncryptedSecretPayload {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

const EPHEMERAL_VAULT_FALLBACK = crypto.randomBytes(32);

function resolveVaultKey(): Buffer {
  const raw =
    process.env.GPS_CREDENTIAL_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    '';
  if (!raw) {
    return EPHEMERAL_VAULT_FALLBACK;
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptJsonSecret(payload: Record<string, unknown>): EncryptedSecretPayload {
  const key = resolveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptJsonSecret<T extends Record<string, unknown>>(
  payload?: EncryptedSecretPayload | null
): T | null {
  if (!payload || payload.alg !== 'aes-256-gcm') return null;
  try {
    const key = resolveVaultKey();
    const iv = Buffer.from(payload.iv, 'base64');
    const tag = Buffer.from(payload.tag, 'base64');
    const ciphertext = Buffer.from(payload.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function maskSecretValue(secret?: string | null): string {
  const clean = String(secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

export function verifyWebhookHmacSignature(
  rawBody: string | Buffer,
  providedSignature: string | undefined,
  secret: string | undefined
): boolean {
  if (!providedSignature || !secret) return false;
  const cleanSig = providedSignature.replace(/^sha256=/i, '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(cleanSig)) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(cleanSig, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
