import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptToken, decryptToken, verifyMetaSignature } from '../lib/crypto.js';
import { validateOrderItems, deterministicCatalogReply } from '../lib/whatsapp-ai.js';
import { generateSampleQrDataUrl } from '../lib/whatsapp-qr.js';
import { createApp } from '../server.js';

const SECRET = 'rawaj-test-encryption-key-32-chars-min';
const META_SECRET = 'meta-app-secret-for-unit-tests';
const VERIFY_TOKEN = 'rawaj-verify-token-test';

test('AES-256-GCM token encryption roundtrip and tamper rejection', () => {
  const token = 'EAAJ_TEST_META_WHATSAPP_TOKEN_1234567890';
  const enc = encryptToken(token, SECRET);
  assert.ok(enc.startsWith('v1:'));
  assert.ok(!enc.includes(token));
  assert.equal(decryptToken(enc, SECRET), token);
  assert.throws(() => decryptToken(enc, 'wrong-secret-key-1234567890'));
  assert.throws(() => decryptToken(enc.slice(0, -2) + 'AA', SECRET));
});

test('Meta X-Hub-Signature-256 HMAC verification', () => {
  const raw = Buffer.from('{"entry":[]}', 'utf8');
  const validSig = 'sha256=' + crypto.createHmac('sha256', META_SECRET).update(raw).digest('hex');
  assert.equal(verifyMetaSignature(raw, validSig, META_SECRET), true);
  assert.equal(verifyMetaSignature(raw, 'sha256=' + '0'.repeat(64), META_SECRET), false);
  assert.equal(verifyMetaSignature(raw, undefined, META_SECRET), false);
});

test('Zero-hallucination server-side catalog price validation', () => {
  const catalog = [
    { id: 'svc-1', name: 'تصوير منتجات احترافي', default_price: 6000 },
    { id: 'svc-2', name: 'طباعة كروت وبانرات محل', default_price: 3500 }
  ];
  const verified = validateOrderItems([
    { service_id: 'svc-1', qty: 2, unit_price: 1 }, // spoofed price ignored!
    { service_id: 'invented-fake-id', qty: 1 }      // non-existent service rejected!
  ], catalog);

  assert.equal(verified.length, 1);
  assert.equal(verified[0].service_id, 'svc-1');
  assert.equal(verified[0].unit_price, 12000);
  assert.equal(verified[0].description, 'تصوير منتجات احترافي (×2)');

  const det = deterministicCatalogReply({
    shopName: 'متجر الشنقيطي',
    services: catalog,
    userMessage: 'أريد طلب 2 من طباعة كروت وبانرات محل',
    autoIssue: false
  });
  assert.ok(det.order && det.order.items.length === 1);
  assert.equal(det.order.items[0].service_id, 'svc-2');
  assert.ok(det.reply.includes('7,000'));
});

test('QR Companion Data URL generation produces valid PNG data URI', async () => {
  const dataUrl = await generateSampleQrDataUrl('rawaj-companion-test-session');
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 200);
});

test('Cloud Run Express server routes, static isolation, QR guards, and webhook security', async () => {
  process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_APP_SECRET = META_SECRET;

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health & public assets
    const h = await fetch(`${base}/health`);
    assert.equal(h.status, 200);
    const hj = await h.json();
    assert.equal(hj.ok, true);
    assert.equal(hj.whatsapp_qr_supported, true);

    const idx = await fetch(`${base}/`);
    assert.equal(idx.status, 200);
    const ico = await fetch(`${base}/assets/ico-whatsapp.jpg`);
    assert.equal(ico.status, 200);

    // Private server files MUST NOT be publicly served
    for (const priv of ['/server.js', '/package.json', '/lib/crypto.js', '/lib/whatsapp-qr.js', '/supabase/whatsapp_agent.sql', '/Dockerfile']) {
      const r = await fetch(`${base}${priv}`);
      assert.equal(r.status, 404, `Expected 404 for private path ${priv}`);
    }

    // Meta Webhook GET verification
    const okVerify = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=123456`);
    assert.equal(okVerify.status, 200);
    assert.equal(await okVerify.text(), '123456');

    const badVerify = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123456`);
    assert.equal(badVerify.status, 403);

    // Meta Webhook POST rejects missing/invalid signature
    const badPost = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entry: [] })
    });
    assert.equal(badPost.status, 401);

    // Authenticated merchant config & QR companion endpoints reject unauthenticated callers
    const unauthCfg = await fetch(`${base}/api/whatsapp/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-1' })
    });
    assert.equal(unauthCfg.status, 401);

    const unauthQrStart = await fetch(`${base}/api/whatsapp/qr/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-1' })
    });
    assert.equal(unauthQrStart.status, 401);

    const unauthQrStatus = await fetch(`${base}/api/whatsapp/qr/status?workspace_id=ws-1`);
    assert.equal(unauthQrStatus.status, 401);

    const unauthQrDisc = await fetch(`${base}/api/whatsapp/qr/disconnect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-1' })
    });
    assert.equal(unauthQrDisc.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
