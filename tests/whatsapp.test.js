import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptToken, decryptToken, verifyMetaSignature } from '../lib/crypto.js';
import { validateOrderItems, deterministicCatalogReply } from '../lib/whatsapp-ai.js';
import { generateSampleQrDataUrl, WhatsAppQRManager } from '../lib/whatsapp-qr.js';
import { extractBrandResponse, sanitizeMessages } from '../lib/brand-ai.js';
import { createApp, getPlanQuotaLimit, BASIC_TRIAL_LIMIT, MONTHLY_WA_LIMIT } from '../server.js';

const SECRET = 'rawaj-test-encryption-key-32-chars-min';
const META_SECRET = 'meta-app-secret-for-unit-tests';
const VERIFY_TOKEN = 'rawaj-verify-token-test';

test('Basic plan gets strictly 2 free PRO trial tries while Pro/Admin gets 40/month', () => {
  assert.equal(BASIC_TRIAL_LIMIT, 2);
  assert.equal(MONTHLY_WA_LIMIT, 40);
  assert.equal(getPlanQuotaLimit('basic', false), 2);
  assert.equal(getPlanQuotaLimit('pro', false), 40);
  assert.equal(getPlanQuotaLimit('basic', true), 40);
});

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

test('Fast Brand AI JSON parser strips script/handlers and caps message context', () => {
  const raw = '```json\n{"text":"هوية جديدة","identity":{"name":"واحة العطور","logo_svg":"<svg><script>alert(1)</script><circle onclick=\\"x()\\" r=\\"10\\"/></svg>"}}\n```';
  const parsed = extractBrandResponse(raw);
  assert.equal(parsed.text, 'هوية جديدة');
  assert.equal(parsed.identity.name, 'واحة العطور');
  assert.ok(!parsed.identity.logo_svg.includes('<script'));
  assert.ok(!parsed.identity.logo_svg.includes('onclick'));

  const longList = Array.from({ length: 12 }, (_, i) => ({ role: 'user', content: 'أ'.repeat(3000) + i }));
  const clean = sanitizeMessages(longList);
  assert.equal(clean.length, 6);
  assert.ok(clean.every(m => m.content.length <= 1200));
});

test('QR Companion Data URL & live Baileys WhatsApp QR generation', async () => {
  const dataUrl = await generateSampleQrDataUrl('rawaj-companion-test-session');
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 200);

  const mgr = new WhatsAppQRManager(async () => null);
  const st = await mgr.startSession('unit-test-ws-01');
  try {
    // Live QR generation against WhatsApp servers (or gracefully connecting if offline)
    assert.ok(['qr', 'connecting', 'connected'].includes(st.status));
    if (st.status === 'qr') {
      assert.ok(st.qrDataUrl && st.qrDataUrl.startsWith('data:image/png;base64,'));
    }
  } finally {
    await mgr.disconnect('unit-test-ws-01');
  }
});

test('Cloud Run Express server routes, CORS, static isolation, Brand & QR guards, and webhook security', async () => {
  process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_APP_SECRET = META_SECRET;

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health, CORS for GitHub Pages & public assets
    const h = await fetch(`${base}/health`, {
      headers: { Origin: 'https://vouchsidiya-ops.github.io' }
    });
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('access-control-allow-origin'), 'https://vouchsidiya-ops.github.io');
    const hj = await h.json();
    assert.equal(hj.ok, true);
    assert.equal(hj.cors, true);
    assert.equal(hj.whatsapp_qr_supported, true);

    const opt = await fetch(`${base}/api/whatsapp/qr/start`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://vouchsidiya-ops.github.io' }
    });
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get('access-control-allow-origin'), 'https://vouchsidiya-ops.github.io');

    const idx = await fetch(`${base}/`);
    assert.equal(idx.status, 200);
    const ico = await fetch(`${base}/assets/ico-whatsapp.jpg`);
    assert.equal(ico.status, 200);
    const fav = await fetch(`${base}/favicon.ico`);
    assert.equal(fav.status, 200);

    // Private server files MUST NOT be publicly served
    for (const priv of ['/server.js', '/package.json', '/lib/crypto.js', '/lib/whatsapp-qr.js', '/lib/brand-ai.js', '/supabase/whatsapp_agent.sql', '/supabase/functions/brand-agent/index.ts', '/Dockerfile', '/render.yaml']) {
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

    // Authenticated merchant config, Brand Agent & QR endpoints reject unauthenticated callers
    for (const ep of ['/api/whatsapp/config', '/api/whatsapp/qr/start', '/api/whatsapp/qr/disconnect', '/api/brand-agent']) {
      const r = await fetch(`${base}${ep}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspace_id: 'ws-1' })
      });
      assert.equal(r.status, 401, `Expected 401 for unauthenticated POST ${ep}`);
    }

    const unauthQrStatus = await fetch(`${base}/api/whatsapp/qr/status?workspace_id=ws-1`);
    assert.equal(unauthQrStatus.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
