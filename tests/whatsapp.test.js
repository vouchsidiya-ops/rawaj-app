import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DisconnectReason } from '@whiskeysockets/baileys';
import { encryptToken, decryptToken, verifyMetaSignature } from '../lib/crypto.js';
import { validateOrderItems, deterministicCatalogReply } from '../lib/whatsapp-ai.js';
import { generateSampleQrDataUrl, WhatsAppQRManager, decideOnClose } from '../lib/whatsapp-qr.js';
import { extractInvoiceResponse, sanitizeInvoiceMessages, compactContext } from '../lib/invoice-ai.js';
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

test('Invoice AI JSON parser validates allowed actions, rejects bogus ones, and caps context', () => {
  const raw = '```json\n{"text":"رتّبت فواتيرك حسب التأخير.","actions":[{"type":"sort_invoices","by":"due_soon"},{"type":"issue_draft","invoice":"rw-104"},{"type":"record_payment","invoice":"RW-101","amount":500,"method":"bankily"},{"type":"record_payment","invoice":"BAD","amount":-5},{"type":"unknown_danger"}]}\n```';
  const parsed = extractInvoiceResponse(raw);
  assert.equal(parsed.text, 'رتّبت فواتيرك حسب التأخير.');
  assert.equal(parsed.actions.length, 3);
  assert.deepEqual(parsed.actions[0], { type: 'sort_invoices', by: 'due_soon' });
  assert.deepEqual(parsed.actions[1], { type: 'issue_draft', invoice: 'RW-104' });
  assert.deepEqual(parsed.actions[2], { type: 'record_payment', invoice: 'RW-101', amount: 500, method: 'bankily' });

  const longList = Array.from({ length: 12 }, (_, i) => ({ role: 'user', content: 'أ'.repeat(3000) + i }));
  const clean = sanitizeInvoiceMessages(longList);
  assert.equal(clean.length, 8);
  assert.ok(clean.every(m => m.content.length <= 1500));

  const slim = compactContext({
    business: 'متجر النور',
    invoices: [{ n: 'RW-101', client: 'أحمد', total: 5000, paid: 2000, due: '2026-12-30', status: 'partial', items: 'خدمة' }]
  });
  assert.equal(slim.invoices[0].rem, 3000);
});

test('WhatsApp close-decision state machine handles 515 restartRequired & 401 loggedOut properly', () => {
  assert.equal(decideOnClose(DisconnectReason.restartRequired, 'qr'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.restartRequired, 'linking'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.loggedOut, 'connected'), 'logout');
  assert.equal(decideOnClose(DisconnectReason.connectionLost, 'connected'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.timedOut, 'qr'), 'error');
});

test('QR Companion Data URL & live Baileys WhatsApp QR + pairing code generation', async () => {
  const dataUrl = await generateSampleQrDataUrl('rawaj-companion-test-session');
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 200);

  const mgr = new WhatsAppQRManager(async () => null);
  const st = await mgr.startSession('unit-test-ws-01', { force: true });
  try {
    assert.ok(['qr', 'connecting', 'connected'].includes(st.status));
    if (st.status === 'qr') {
      assert.ok(st.qrDataUrl && st.qrDataUrl.startsWith('data:image/png;base64,'));
    }
    // Force refresh generates a fresh QR cleanly without error
    const st2 = await mgr.startSession('unit-test-ws-01', { force: true });
    assert.ok(['qr', 'connecting', 'connected'].includes(st2.status));
  } finally {
    await mgr.disconnect('unit-test-ws-01');
  }

  const stPair = await mgr.startSession('unit-test-ws-02', { pairingPhone: '22227690914', force: true });
  try {
    assert.ok(['qr', 'connecting', 'connected'].includes(stPair.status));
    if (stPair.pairingCode) {
      assert.match(stPair.pairingCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/i);
    }
  } finally {
    await mgr.disconnect('unit-test-ws-02');
  }
});

test('Express server routes, CORS, static isolation, Invoice Agent & QR guards, and webhook security', async () => {
  process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_APP_SECRET = META_SECRET;
  process.env.NODE_ENV = 'test';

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
    const assistantJs = await fetch(`${base}/js/views/assistant.js`);
    assert.equal(assistantJs.status, 200);
    const ico = await fetch(`${base}/assets/ico-whatsapp.jpg`);
    assert.equal(ico.status, 200);
    const fav = await fetch(`${base}/favicon.ico`);
    assert.equal(fav.status, 200);

    // Private server files MUST NOT be publicly served
    for (const priv of ['/server.js', '/package.json', '/lib/crypto.js', '/lib/whatsapp-qr.js', '/lib/invoice-ai.js', '/supabase/whatsapp_agent.sql', '/Dockerfile', '/render.yaml']) {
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

    // Authenticated merchant config, Invoice Agent & QR endpoints reject unauthenticated callers
    for (const ep of ['/api/whatsapp/config', '/api/whatsapp/qr/start', '/api/whatsapp/qr/disconnect', '/api/invoice-agent']) {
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
