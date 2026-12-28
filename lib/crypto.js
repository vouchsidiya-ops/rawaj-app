import crypto from 'node:crypto';

function deriveKey(secret) {
  if (!secret || secret.length < 16) {
    throw new Error('WHATSAPP_ENCRYPTION_KEY must be at least 16 characters');
  }
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptToken(plaintext, secret) {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptToken(payload, secret) {
  if (!payload || !String(payload).startsWith('v1:')) {
    throw new Error('Invalid encrypted token format');
  }
  const [, ivB64, tagB64, dataB64] = String(payload).split(':');
  const key = deriveKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const dec = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  return dec.toString('utf8');
}

export function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader || !rawBody) return false;
  const sig = String(signatureHeader);
  if (!sig.startsWith('sha256=')) return false;
  const provided = Buffer.from(sig.slice(7), 'hex');
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}
