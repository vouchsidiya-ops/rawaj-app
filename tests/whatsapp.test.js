import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { DisconnectReason } from '@whiskeysockets/baileys';
import { encryptToken, decryptToken, verifyMetaSignature } from '../lib/crypto.js';
import { validateOrderItems, deterministicCatalogReply, parseTrainingFallback, normalizeTraining, normalizeGeminiContents, extractTextFromGeminiParts, extractJson, pickVariedGreeting } from '../lib/whatsapp-ai.js';
import { generateSampleQrDataUrl, WhatsAppQRManager, decideOnClose, computeReconnectDelayMs } from '../lib/whatsapp-qr.js';
import { buildInvoiceSvg, renderInvoicePng, renderInvoicePdf } from '../lib/invoice-render.js';
import { extractInvoiceResponse, sanitizeInvoiceMessages, compactContext, generateInvoiceReply } from '../lib/invoice-ai.js';
import { extractInventoryResponse, compactInventoryContext, sanitizeInventoryMessages, generateInventoryReply } from '../lib/inventory-ai.js';
import { compressImageBuffer, compressBase64Image } from '../lib/image-compress.js';
import { normalizeMrPhoneStrict, verifyBankilyReceipt, verifyMobileMoneyReceipt, mergeCatalogWithStock, checkStockAvailability } from '../lib/bankily-verify.js';
import { createApp, getPlanQuotaLimit, TRIAL_DAYS, TRIAL_MS, evaluateTrial, isStarterWorkspace, STARTER_NO_AI_MSG, MONTHLY_WA_LIMIT } from '../server.js';
import {
  saveOfflineSnapshot,
  loadOfflineSnapshot,
  getLastOfflineSession,
  getOfflineQueue,
  enqueueOfflineAction,
  clearOfflineWorkspace,
  syncOfflineQueue,
  LOCKED_TRANSFER_ACCOUNT_KEYS,
  mergePreservingLockedTransferKeys
} from '../js/offline.js';

const SECRET = 'rawaj-test-encryption-key-32-chars-min';
const META_SECRET = 'meta-app-secret-for-unit-tests';
const VERIFY_TOKEN = 'rawaj-verify-token-test';

test('Basic accounts get a 30-day (1 full month) auto-revoking free PRO trial & 100 WA msgs/month; Admin can extend or revoke', () => {
  assert.equal(TRIAL_DAYS, 30);
  assert.equal(TRIAL_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(MONTHLY_WA_LIMIT, 100);
  assert.equal(getPlanQuotaLimit('basic', false), 100);
  assert.equal(getPlanQuotaLimit('pro', false), 100);
  assert.equal(getPlanQuotaLimit('basic', true), 100);

  const now = Date.parse('2026-12-28T18:00:00.000Z');
  // Unstarted basic account → trial eligible & not expired
  const fresh = evaluateTrial({ plan: 'basic', transfer_accounts: {} }, false, now);
  assert.equal(fresh.isTrial, true);
  assert.equal(fresh.expired, false);
  assert.equal(fresh.days, 30);

  // 29 days elapsed → still active
  const mid = evaluateTrial({
    plan: 'basic',
    transfer_accounts: { _trial_started_at: new Date(now - 29 * 24 * 3600 * 1000).toISOString() }
  }, false, now);
  assert.equal(mid.isTrial, true);
  assert.equal(mid.expired, false);
  assert.ok(mid.remainingMs >= 23 * 3600 * 1000);

  // 31 days elapsed → automatically expired/revoked!
  const over = evaluateTrial({
    plan: 'basic',
    transfer_accounts: { _trial_started_at: new Date(now - 31 * 24 * 3600 * 1000).toISOString() }
  }, false, now);
  assert.equal(over.isTrial, true);
  assert.equal(over.expired, true);
  assert.equal(over.remainingMs, 0);

  // Admin extends to 60 days → 45 days elapsed is STILL active, 61 days elapsed expires!
  const extActive = evaluateTrial({
    plan: 'basic',
    transfer_accounts: { _trial_started_at: new Date(now - 45 * 24 * 3600 * 1000).toISOString(), _trial_days: 60 }
  }, false, now);
  assert.equal(extActive.expired, false);
  assert.equal(extActive.days, 60);

  const extOver = evaluateTrial({
    plan: 'basic',
    transfer_accounts: { _trial_started_at: new Date(now - 61 * 24 * 3600 * 1000).toISOString(), _trial_days: 60 }
  }, false, now);
  assert.equal(extOver.expired, true);

  // Explicitly revoked → expired
  const rev = evaluateTrial({ plan: 'basic', transfer_accounts: { _trial_revoked: true } }, false, now);
  assert.equal(rev.expired, true);

  // Pro or Admin → never trial / never expired
  assert.equal(evaluateTrial({ plan: 'pro', transfer_accounts: { _trial_revoked: true } }, false, now).expired, false);
  assert.equal(evaluateTrial({ plan: 'basic', transfer_accounts: { _trial_revoked: true } }, true, now).expired, false);
});

test('Gemini 2.5 thought-part filtering, alternating role normalization, and safe JSON recovery', () => {
  // Strips internal thought:true parts
  const fakeGemini = {
    candidates: [{
      content: {
        parts: [
          { thought: true, text: 'Internal reasoning should never leak...' },
          { text: '{"reply":"أهلًا بك! الجو جميل اليوم في نواكشوط.","order":null}' }
        ]
      }
    }]
  };
  const visible = extractTextFromGeminiParts(fakeGemini);
  assert.ok(!visible.includes('Internal reasoning'));
  assert.equal(extractJson(visible).reply, 'أهلًا بك! الجو جميل اليوم في نواكشوط.');

  // Consecutive user turns merge & leading assistant turns drop
  const norm = normalizeGeminiContents([
    { role: 'assistant', content: 'مرحبا قديمة' },
    { role: 'user', content: 'السلام عليكم' },
    { role: 'user', content: 'هل أنتم مفتوحون؟' },
    { role: 'assistant', content: 'نعم مفتوحون' },
    { role: 'user', content: 'كم سعر التوصيل؟' }
  ]);
  assert.equal(norm.length, 3);
  assert.equal(norm[0].role, 'user');
  assert.ok(norm[0].parts[0].text.includes('هل أنتم مفتوحون؟'));
  assert.equal(norm[1].role, 'model');
  assert.equal(norm[2].role, 'user');

  // Truncated/unescaped JSON never leaks raw braces to customer
  const broken = '{"reply":"مرحبًا بك يا صديقي،\\nيسعدني مساعدتك اليوم!" , "order": ';
  const recovered = extractJson(broken);
  assert.ok(recovered.reply.includes('مرحبًا بك يا صديقي'));
  assert.ok(!recovered.reply.includes('{"reply"'));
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

test('Zero-hallucination catalog validation + trained rules + order status follow-up (no repeated static reply)', () => {
  const catalog = [
    { id: 'svc-1', name: 'تصوير منتجات احترافي', default_price: 6000 },
    { id: 'svc-2', name: 'طباعة كروت وبانرات محل', default_price: 3500 }
  ];
  const verified = validateOrderItems([
    { service_id: 'svc-1', qty: 2, unit_price: 1 },
    { service_id: 'invented-fake-id', qty: 1 }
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
  assert.equal(det.send_invoice, 'new');

  // Trained rule parsing & matching
  const trained = parseTrainingFallback('إذا سأل الزبون عن التوصيل قل له التوصيل مجاني داخل نواكشوط خلال ساعتين');
  assert.equal(trained.added_rules.length, 1);
  const trState = normalizeTraining({ rules: trained.added_rules, invoice_media: 'both' });
  const deliveryReply = deterministicCatalogReply({
    shopName: 'متجر الشنقيطي',
    services: catalog,
    userMessage: 'هل يوجد توصيل في نواكشوط؟',
    training: trState
  });
  assert.ok(deliveryReply.reply.includes('مجاني داخل نواكشوط'));

  // Order status follow-up ("هل وافق") does NOT repeat catalog!
  const statusReply = deterministicCatalogReply({
    shopName: 'متجر الشنقيطي',
    services: catalog,
    userMessage: 'هل وافق',
    customerInvoices: [{ number: 'RW-109', total: 500, is_draft: true, items: 'Diya Sd' }]
  });
  assert.ok(statusReply.reply.includes('RW-109'));
  assert.ok(statusReply.reply.includes('بانتظار موافقة'));

  // Explicit PDF invoice request triggers send_invoice with format='pdf'
  const pdfReq = deterministicCatalogReply({
    shopName: 'متجر الشنقيطي',
    services: catalog,
    userMessage: 'أرسل لي الفاتورة PDF',
    customerInvoices: [{ number: 'RW-109', total: 500, is_draft: false, items: 'Diya Sd' }]
  });
  assert.equal(pdfReq.send_invoice, 'RW-109');
  assert.equal(pdfReq.media_format, 'pdf');
});

test('Server-side Arabic RTL Invoice PNG and PDF renderer produces valid PNG & PDF buffers', async () => {
  const sample = {
    shopName: 'متجر رواج',
    invoiceNumber: 'RW-202',
    date: '2026-12-28',
    dueDate: '2026-12-31',
    customerName: 'سيدي ولد محمد',
    customerPhone: '22227690914',
    items: [{ description: 'Diya Sd', unit_price: 500 }],
    total: 500,
    isDraft: false,
    transferAccounts: { bankily: '22227690914' }
  };
  const { pngBuffer, width, height } = await renderInvoicePng(sample);
  assert.equal(pngBuffer.slice(0, 4).toString('hex'), '89504e47'); // PNG magic header
  assert.equal(width, 1080);
  assert.ok(height >= 700);

  const pdfBuffer = await renderInvoicePdf(sample, pngBuffer);
  assert.equal(pdfBuffer.slice(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfBuffer.length > 5000);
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

test('WhatsApp close-decision state machine & message deduplication', () => {
  assert.equal(decideOnClose(DisconnectReason.restartRequired, 'qr'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.restartRequired, 'linking'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.loggedOut, 'connected'), 'logout');
  assert.equal(decideOnClose(DisconnectReason.connectionLost, 'connected'), 'restart');
  assert.equal(decideOnClose(DisconnectReason.timedOut, 'qr'), 'error');

  const mgr = new WhatsAppQRManager(async () => null);
  assert.equal(mgr.markSeen('msg-abc-1'), false);
  assert.equal(mgr.markSeen('msg-abc-1'), true);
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

test('Express server routes, CORS, static isolation, Training/Invoice-Media/QR guards, and webhook security', async () => {
  process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_APP_SECRET = META_SECRET;
  process.env.NODE_ENV = 'test';

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const h = await fetch(`${base}/health`, {
      headers: { Origin: 'https://vouchsidiya-ops.github.io' }
    });
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('access-control-allow-origin'), 'https://vouchsidiya-ops.github.io');
    const hj = await h.json();
    assert.equal(hj.ok, true);
    assert.equal(hj.cors, true);
    assert.equal(hj.whatsapp_qr_supported, true);
    assert.equal(typeof hj.whatsapp_voice_supported, 'boolean');
    assert.equal(typeof hj.whatsapp_otp_configured, 'boolean');
    assert.equal(hj.trial_days, 30);
    assert.equal(hj.monthly_wa_limit, 100);
    assert.equal(hj.version, 'v54');
    assert.equal(hj.starter_plan_supported, true);
    assert.equal(hj.trial_start_endpoint_supported, true);
    assert.equal(hj.receipt_scanner_supported, true);
    assert.equal(hj.thermal_print_supported, true);
    assert.equal(hj.backup_restore_supported, true);
    assert.equal(hj.barcode_pos_supported, true);
    assert.equal(hj.offline_pwa_supported, true);
    assert.equal(hj.bankily_verify_supported, true);
    assert.equal(hj.invoice_truth_check_supported, true);
    assert.equal(hj.auto_mark_paid_toggle_supported, true);
    assert.equal(hj.merchant_direct_send_supported, true);
    assert.equal(hj.qr_anti_ban_supported, true);
    assert.equal(hj.ai_primary_model, 'gemini-3.5-flash-lite');
    assert.equal(hj.ai_hedge_model, 'gemini-3.8-flash');
    assert.equal(hj.ai_hedged_fallback, true);
    assert.equal(hj.ai_timeout_ms, 55000);

    const opt = await fetch(`${base}/api/whatsapp/qr/start`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://vouchsidiya-ops.github.io' }
    });
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get('access-control-allow-origin'), 'https://vouchsidiya-ops.github.io');

    const idx = await fetch(`${base}/`);
    assert.equal(idx.status, 200);
    const idxHtml = await idx.text();
    assert.ok(idxHtml.includes('vendor/supabase.js'), 'index.html must load local bundled vendor/supabase.js');
    assert.ok(!idxHtml.includes('cdn.jsdelivr.net'), 'index.html must not rely on external CDN for offline PWA');

    const supaBundle = await fetch(`${base}/vendor/supabase.js`);
    assert.equal(supaBundle.status, 200);
    const supaTxt = await supaBundle.text();
    assert.ok(supaTxt.length > 50000 && supaTxt.includes('supabase'), 'vendor/supabase.js must serve valid UMD bundle');

    const offlineJs = await fetch(`${base}/js/offline.js`);
    assert.equal(offlineJs.status, 200);
    const assistantJs = await fetch(`${base}/js/views/assistant.js`);
    assert.equal(assistantJs.status, 200);
    const ico = await fetch(`${base}/assets/ico-whatsapp.jpg`);
    assert.equal(ico.status, 200);
    const fav = await fetch(`${base}/favicon.ico`);
    assert.equal(fav.status, 200);

    for (const priv of ['/server.js', '/package.json', '/lib/crypto.js', '/lib/whatsapp-qr.js', '/lib/invoice-ai.js', '/lib/inventory-ai.js', '/lib/invoice-render.js', '/lib/image-compress.js', '/lib/bankily-verify.js', '/supabase/whatsapp_agent.sql', '/Dockerfile', '/render.yaml']) {
      const r = await fetch(`${base}${priv}`);
      assert.equal(r.status, 404, `Expected 404 for private path ${priv}`);
    }

    const okVerify = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=123456`);
    assert.equal(okVerify.status, 200);
    assert.equal(await okVerify.text(), '123456');

    const badVerify = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123456`);
    assert.equal(badVerify.status, 403);

    const badPost = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entry: [] })
    });
    assert.equal(badPost.status, 401);

    for (const ep of [
      '/api/whatsapp/config',
      '/api/whatsapp/qr/start',
      '/api/whatsapp/qr/disconnect',
      '/api/whatsapp/training',
      '/api/whatsapp/train',
      '/api/whatsapp/train-voice',
      '/api/whatsapp/simulate-voice',
      '/api/whatsapp/send-invoice',
      '/api/whatsapp/send-direct',
      '/api/invoice-agent',
      '/api/inventory-agent',
      '/api/billing/submit'
    ]) {
      const r = await fetch(`${base}${ep}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspace_id: 'ws-1', message: 'test', audio_base64: 'AAAA', ref: 'BNK-99' })
      });
      assert.equal(r.status, 401, `Expected 401 for unauthenticated POST ${ep}`);
    }

    const unauthQrStatus = await fetch(`${base}/api/whatsapp/qr/status?workspace_id=ws-1`);
    assert.equal(unauthQrStatus.status, 401);
    const unauthTrainGet = await fetch(`${base}/api/whatsapp/training?workspace_id=ws-1`);
    assert.equal(unauthTrainGet.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Inventory Vision AI parser validates add/restock actions and computes exact capital & expected profit', () => {
  const ctx = compactInventoryContext({
    business: 'متجر النور',
    products: [
      { name: 'عطر عود', cat: 'عطور', qty: 10, cost: 3000, price: 5000, minQty: 3, soldQty: 4 },
      { name: 'محفظة جلد', cat: 'إكسسوارات', qty: 5, cost: 2000, price: 3500, minQty: 2, soldQty: 2 }
    ]
  });
  assert.equal(ctx.summary.total_units, 15);
  assert.equal(ctx.summary.total_cost_capital, 40000);
  assert.equal(ctx.summary.total_retail_value, 67500);
  assert.equal(ctx.summary.expected_profit, 27500);

  const parsed = extractInventoryResponse('```json\n{"text":"جهّزت المنتج لك","actions":[{"type":"add_product","name":"ساعة كلاسيكية","cat":"هدايا","qty":20,"cost":1500,"price":2200},{"type":"restock_product","name":"عطر عود","add_qty":10,"cost":3000},{"type":"bogus_action","name":"x"}]}\n```');
  assert.equal(parsed.text, 'جهّزت المنتج لك');
  assert.equal(parsed.actions.length, 2);
  assert.equal(parsed.actions[0].type, 'add_product');
  assert.equal(parsed.actions[0].qty, 20);
  assert.equal(parsed.actions[0].cost, 1500);
  assert.equal(parsed.actions[0].price, 2200);
  assert.equal(parsed.actions[1].type, 'restock_product');
  assert.equal(parsed.actions[1].add_qty, 10);

  const cleanMsgs = sanitizeInventoryMessages([
    { role: 'assistant', content: 'أهلاً' },
    { role: 'user', content: 'سؤال 1' },
    { role: 'user', content: 'سؤال 2' }
  ]);
  assert.equal(cleanMsgs.length, 1);
  assert.equal(cleanMsgs[0].role, 'user');
});

test('WhatsApp-only Registration, OTP Login, OTP Password Reset, and unconfigured fallback', async () => {
  // 1) Unconfigured server fallback (no service role, no OTP channel)
  const appUnconf = createApp({ serviceSupabaseFactory: () => null });
  const srvUnconf = appUnconf.listen(0);
  const baseUnconf = `http://127.0.0.1:${srvUnconf.address().port}`;
  try {
    const regFb = await fetch(`${baseUnconf}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shop_name: 'متجر التجربة', whatsapp: '36112233', password: '123456' })
    }).then(r => r.json());
    assert.equal(regFb.ok, false);
    assert.equal(regFb.fallback, 'client_signup');
    assert.equal(regFb.auth_email, 'wa22236112233@rawaj.app');

    const otpFb = await fetch(`${baseUnconf}/api/auth/whatsapp/send-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', purpose: 'reset' })
    }).then(r => r.json());
    assert.equal(otpFb.ok, false);
    assert.equal(otpFb.code, 'otp_sender_unconfigured');
    assert.ok(otpFb.wa_support_url.startsWith('https://wa.me/22227690914'));
  } finally {
    await new Promise(resolve => srvUnconf.close(resolve));
  }

  // 2) Fully configured mock OTP sender + mock Supabase admin client
  const sentMessages = [];
  const mockUsers = [];
  const mockWorkspaces = [];
  const mockMembers = [];
  const mockSb = {
    auth: {
      admin: {
        async listUsers() {
          return { data: { users: mockUsers }, error: null };
        },
        async createUser({ email, password, user_metadata }) {
          const u = { id: `u-${mockUsers.length + 1}`, email, password, user_metadata };
          mockUsers.push(u);
          return { data: { user: u }, error: null };
        },
        async generateLink({ email }) {
          return { data: { properties: { hashed_token: `mock-hash-${email}` } }, error: null };
        },
        async updateUserById(id, { password }) {
          const u = mockUsers.find(x => x.id === id);
          if (!u) return { error: new Error('not found') };
          u.password = password;
          return { data: { user: u }, error: null };
        }
      }
    },
    from(table) {
      return {
        select() {
          return {
            async limit() {
              return { data: table === 'workspaces' ? mockWorkspaces : [], error: null };
            }
          };
        },
        insert(row) {
          if (table === 'workspaces') {
            const ws = { id: `ws-${mockWorkspaces.length + 1}`, ...row };
            mockWorkspaces.push(ws);
            return { select: () => ({ single: async () => ({ data: ws, error: null }) }) };
          }
          if (table === 'workspace_members') {
            mockMembers.push(row);
            return Promise.resolve({ data: row, error: null });
          }
          return Promise.resolve({ data: row, error: null });
        }
      };
    }
  };

  const app = createApp({
    otpSender: async (phone, msg) => {
      sentMessages.push({ phone, msg });
      return { sent: true, channel: 'mock' };
    },
    serviceSupabaseFactory: () => mockSb
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const h = await fetch(`${base}/health`).then(r => r.json());
    assert.equal(h.whatsapp_otp_configured, true);
    assert.equal(h.service_role_configured, true);

    // Register with WhatsApp ONLY (no email!) + Shop Owner Name
    const reg = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner_name: 'أحمد ولد سيدي', shop_name: 'متجر السلام', whatsapp: '36112233', password: '123456' })
    });
    assert.equal(reg.status, 200);
    const regJ = await reg.json();
    assert.equal(regJ.ok, true);
    assert.equal(regJ.owner_name, 'أحمد ولد سيدي');
    assert.equal(regJ.auth_email, 'wa22236112233@rawaj.app');
    assert.equal(mockWorkspaces.length, 1);
    assert.equal(mockWorkspaces[0].transfer_accounts._trial_days, 30);
    assert.ok(mockWorkspaces[0].transfer_accounts._trial_started_at, 'Registration must auto-start 30-day free trial immediately');
    assert.equal(mockWorkspaces[0].transfer_accounts._owner_name, 'أحمد ولد سيدي');
    assert.equal(mockMembers.length, 1);

    // Duplicate phone registration blocked with 409
    const dup = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shop_name: 'متجر آخر', whatsapp: '22236112233', password: '123456' })
    });
    assert.equal(dup.status, 409);

    // Send login OTP via WhatsApp
    const sendLogin = await fetch(`${base}/api/auth/whatsapp/send-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', purpose: 'login' })
    });
    assert.equal(sendLogin.status, 200);
    const loginCode = sentMessages[0].msg.match(/\b(\d{6})\b/)[1];
    assert.equal(sentMessages[0].phone, '22236112233');

    // Wrong OTP rejected
    const badVerify = await fetch(`${base}/api/auth/whatsapp/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', code: '000000' })
    });
    assert.equal(badVerify.status, 400);

    // Right OTP succeeds & returns token_hash
    const okVerify = await fetch(`${base}/api/auth/whatsapp/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', code: loginCode })
    });
    assert.equal(okVerify.status, 200);
    const okVerifyJ = await okVerify.json();
    assert.equal(okVerifyJ.ok, true);
    assert.equal(okVerifyJ.token_hash, 'mock-hash-wa22236112233@rawaj.app');

    // Send reset OTP via WhatsApp (NOT email)
    const sendReset = await fetch(`${base}/api/auth/whatsapp/send-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', purpose: 'reset' })
    });
    assert.equal(sendReset.status, 200);
    const resetCode = sentMessages[1].msg.match(/\b(\d{6})\b/)[1];

    // Reset password using OTP
    const okReset = await fetch(`${base}/api/auth/whatsapp/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whatsapp: '36112233', code: resetCode, new_password: '654321' })
    });
    assert.equal(okReset.status, 200);
    assert.equal(mockUsers[0].password, '654321');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('AI agents route to models/gemini-3.5-flash-lite first (never retired gemini-2.0/2.5) and fall back cleanly to gemini-3.8-flash', async () => {
  const calledUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    calledUrls.push(u);
    assert.ok(!u.includes('gemini-2.0'), `Must never call retired model: ${u}`);
    assert.ok(!u.includes('gemini-2.5'), `Must never call retired model: ${u}`);
    if (calledUrls.length === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"text":"جاهز ✓","actions":[]}' }] } }]
        })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"text":"مخزونك مرتب ✓","actions":[]}' }] } }]
      })
    };
  };
  try {
    const invRes = await generateInvoiceReply({
      apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
      messages: [{ role: 'user', content: 'أجب بكلمة: جاهز' }],
      context: { business: 'رواج', invoices: [] }
    });
    assert.equal(invRes.model, 'gemini-3.5-flash-lite');
    assert.equal(invRes.text, 'جاهز ✓');
    assert.ok(calledUrls[0].includes('models/gemini-3.5-flash-lite:generateContent'));

    const prodRes = await generateInventoryReply({
      apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
      message: 'ملخص المخزون',
      context: { business: 'رواج', products: [] }
    });
    assert.equal(prodRes.model, 'gemini-3.5-flash-lite');
    assert.equal(prodRes.text, 'مخزونك مرتب ✓');
    assert.ok(calledUrls[1].includes('models/gemini-3.5-flash-lite:generateContent'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Inventory AI enforces timeout fallback, rejects malformed keys, and handles concurrent multi-user requests in parallel', async () => {
  // 1. Invalid key prefix rejected cleanly with 503
  await assert.rejects(
    () => generateInventoryReply({ apiKey: 'invalid-non-gemini-key-123456789', message: 'هاتف ردمي 12 السعر 3000' }),
    (err) => err.status === 503
  );

  // 2. Timeout on primary model (gemini-3.5-flash-lite) cleanly falls back to gemini-3.8-flash without hanging
  const tried = [];
  const fbRes = await generateInventoryReply({
    apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
    message: 'هاتف ردمي 12 السعر 3000',
    imageBase64: 'AAAA',
    caller: async (_key, model) => {
      tried.push(model);
      if (model === 'gemini-3.5-flash-lite') {
        const te = new Error('timeout');
        te.status = 504;
        throw te;
      }
      return JSON.stringify({
        text: 'تم تحليل صورة هاتف ردمي 12 ✓',
        actions: [{ type: 'add_product', name: 'هاتف ردمي 12', cat: 'هواتف', qty: 1, cost: 2500, price: 3000, min_qty: 2 }]
      });
    }
  });
  assert.deepEqual(tried, ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  assert.equal(fbRes.model, 'gemini-3.8-flash');
  assert.equal(fbRes.actions[0].name, 'هاتف ردمي 12');

  // 3. 6 concurrent requests run completely in parallel (not serialized)
  const t0 = Date.now();
  const batch = await Promise.all(
    Array.from({ length: 6 }, (_, idx) =>
      generateInventoryReply({
        apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
        message: `منتج ${idx}`,
        caller: async () => {
          await new Promise(r => setTimeout(r, 80));
          return JSON.stringify({ text: `رد ${idx}`, actions: [] });
        }
      })
    )
  );
  const elapsed = Date.now() - t0;
  assert.equal(batch.length, 6);
  assert.ok(elapsed < 350, `6 concurrent 80ms calls should run in parallel (<350ms), took ${elapsed}ms`);
});

test('Publishable key mistakenly set as SUPABASE_SERVICE_ROLE_KEY cleanly falls back without 400 Bearer error', async () => {
  const prevSrk = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_publishable_dummy_key_for_test';
  const app = createApp();
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const h = await fetch(`${base}/health`).then(r => r.json());
    assert.equal(h.service_role_configured, false);
    const resp = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner_name: 'أحمد', shop_name: 'متجر النور', whatsapp: '46123456', password: '123456' })
    });
    assert.equal(resp.status, 200);
    const j = await resp.json();
    assert.equal(j.ok, false);
    assert.equal(j.fallback, 'client_signup');
    assert.equal(j.owner_name, 'أحمد');
  } finally {
    if (prevSrk === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSrk;
    await new Promise(resolve => srv.close(resolve));
  }
});

test('Account profile avatar & visual identity render on PNG/PDF invoices and reject unsafe avatar payloads', async () => {
  const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const svg = buildInvoiceSvg({
    shopName: 'متجر النور',
    invoiceNumber: 'RW-777',
    customerName: 'سيدي',
    items: [{ description: 'عطر عود', unit_price: 5000 }],
    total: 5000,
    isDraft: false,
    transferAccounts: {
      bankily: '46123456',
      _avatar: TINY_PNG,
      _avatar_fit: 'contain',
      _brand_color: '#135D4B',
      _brand_accent: '#E5A93C',
      _brand_slogan: 'عطور وهدايا فاخرة'
    }
  });
  assert.ok(svg.includes(`href="${TINY_PNG}"`));
  assert.ok(svg.includes('#135D4B'));
  assert.ok(svg.includes('عطور وهدايا فاخرة'));

  const { pngBuffer: png } = await renderInvoicePng({
    shopName: 'متجر النور',
    invoiceNumber: 'RW-777',
    customerName: 'سيدي',
    items: [{ description: 'عطر عود', unit_price: 5000 }],
    total: 5000,
    isDraft: false,
    transferAccounts: { _avatar: TINY_PNG, _brand_color: '#135D4B', _brand_slogan: 'عطور فاخرة' }
  });
  assert.ok(Buffer.isBuffer(png) && png.length > 5000);
  assert.equal(png[0], 0x89); // PNG magic byte

  // Malicious SVG/script payload in _avatar MUST be stripped
  const xssSvg = buildInvoiceSvg({
    shopName: 'Test',
    invoiceNumber: 'RW-778',
    items: [{ description: 'A', unit_price: 100 }],
    total: 100,
    transferAccounts: { _avatar: 'javascript:alert(1)', _brand_color: 'red"><script>' }
  });
  assert.ok(!xssSvg.includes('javascript:alert'));
  assert.ok(!xssSvg.includes('<script>'));

  // Registration endpoint accepts valid avatar and ignores invalid payload
  const insertedWs = [];
  const mockSb = {
    auth: {
      admin: {
        async listUsers() { return { data: { users: [] }, error: null }; },
        async createUser({ email, user_metadata }) { return { data: { user: { id: 'u-av', email, user_metadata } }, error: null }; }
      }
    },
    from(table) {
      return {
        select: () => ({ limit: async () => ({ data: [], error: null }) }),
        insert(row) {
          if (table === 'workspaces') {
            insertedWs.push(row);
            return { select: () => ({ single: async () => ({ data: { id: 'ws-av' }, error: null }) }) };
          }
          return Promise.resolve({ data: row, error: null });
        }
      };
    }
  };
  const app = createApp({ serviceSupabaseFactory: () => mockSb });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const okRes = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner_name: 'الديا', shop_name: 'متجر الرواج', whatsapp: '46112233', password: '123456', avatar: TINY_PNG, avatar_fit: 'cover' })
    }).then(r => r.json());
    assert.equal(okRes.ok, true);
    assert.equal(okRes.has_avatar, true);
    assert.equal(insertedWs[0].transfer_accounts._avatar, TINY_PNG);
    assert.equal(insertedWs[0].transfer_accounts._avatar_fit, 'cover');

    const badRes = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner_name: 'أحمد', shop_name: 'متجر 2', whatsapp: '46998811', password: '123456', avatar: 'data:image/svg+xml,<script>alert(1)</script>' })
    }).then(r => r.json());
    assert.equal(badRes.ok, true);
    assert.equal(badRes.has_avatar, false);
    assert.equal(insertedWs[1].transfer_accounts._avatar, undefined);
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('Zero-bounce regression guard: no codebase path triggers Supabase emails to synthetic wa...@rawaj.app addresses', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const filesToScan = [
    'js/app.js',
    'js/views/settings.js',
    'server.js',
    'supabase/functions/admin-users/index.ts'
  ];
  for (const rel of filesToScan) {
    const src = await fs.readFile(path.resolve(rel), 'utf8');
    assert.ok(!/resetPasswordForEmail\s*\(/i.test(src), `${rel} must never call resetPasswordForEmail`);
    assert.ok(!/signInWithOtp\s*\(/i.test(src), `${rel} must never call signInWithOtp`);
    assert.ok(!/inviteUserByEmail\s*\(/i.test(src), `${rel} must never call inviteUserByEmail`);
    assert.ok(!/\.auth\.resend\s*\(/i.test(src), `${rel} must never call auth.resend`);
  }
  const appSrc = await fs.readFile(path.resolve('js/app.js'), 'utf8');
  assert.ok(appSrc.includes('isSupabaseAutoConfirmEnabled'), 'js/app.js must check mailer_autoconfirm before synthetic wa...@rawaj.app signUp');
  const srvSrc = await fs.readFile(path.resolve('server.js'), 'utf8');
  assert.ok(/createUser\s*\(\{[\s\S]*?email_confirm:\s*true/m.test(srvSrc), 'server.js createUser must set email_confirm: true');
});

test('Smart hedged parallel AI racing launches gemini-3.8-flash when gemini-3.5-flash-lite stalls and aborts the slower call', async () => {
  // 1) When primary stalls (600ms) and hedge replies in 25ms after 60ms delay -> returns hedge in ~85ms and aborts primary!
  let primaryAborted = false;
  const t0 = Date.now();
  const slowRace = await generateInventoryReply({
    apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
    message: 'هاتف ردمي 12 السعر 3000',
    hedgeDelayMs: 60,
    caller: async (_key, model, _msgs, _sys, _img, _mime, _ms, signal) => {
      if (model === 'gemini-3.5-flash-lite') {
        await new Promise((resolve, reject) => {
          const tm = setTimeout(resolve, 600);
          signal?.addEventListener('abort', () => {
            primaryAborted = true;
            clearTimeout(tm);
            reject(Object.assign(new Error('Cancelled'), { status: 499, code: 'CANCELLED' }));
          }, { once: true });
        });
        return JSON.stringify({ text: 'بطيء', actions: [] });
      }
      await new Promise(r => setTimeout(r, 25));
      return JSON.stringify({ text: 'سريع عبر 3.8-flash ✓', actions: [] });
    }
  });
  const elapsed = Date.now() - t0;
  assert.equal(slowRace.model, 'gemini-3.8-flash');
  assert.equal(primaryAborted, true);
  assert.ok(elapsed < 350, `Hedged race should finish fast (<350ms), took ${elapsed}ms`);

  // 2) When primary replies fast (15ms < 200ms hedgeDelayMs) -> hedge is NEVER even invoked!
  const calledModels = [];
  const fastRace = await generateInvoiceReply({
    apiKey: 'AIzaSyTestDummyKeyForUnitTest12345',
    messages: [{ role: 'user', content: 'جاهز' }],
    context: { business: 'رواج', invoices: [] },
    hedgeDelayMs: 200,
    caller: async (_key, model) => {
      calledModels.push(model);
      await new Promise(r => setTimeout(r, 15));
      return JSON.stringify({ text: 'جاهز ✓', actions: [] });
    }
  });
  assert.equal(fastRace.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(calledModels, ['gemini-3.5-flash-lite']);
});

test('Offline-first snapshot, chained FIFO auto-sync with tempId->UUID remapping, partial-drop recovery, and logout wipe', async () => {
  // In-memory localStorage mock
  const map = new Map();
  const storage = {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); }
  };

  const wsId = 'ws-offline-test-1';
  // Demo workspace is never persisted as an offline account snapshot
  assert.equal(saveOfflineSnapshot('demo-ws', { biz: 'Demo' }, storage), false);

  // Save & restore merchant snapshot
  assert.equal(saveOfflineSnapshot(wsId, {
    biz: 'متجر الشنقيطي',
    plan: 'pro',
    adm: false,
    user: { email: 'wa22246123456@rawaj.app', phone: '22246123456', ownerName: 'محمد' },
    bz: { bankily: '46123456', _owner_name: 'محمد' },
    clients: [['أحمد', '22245112233', '', '', 'existing-c-1']],
    products: [],
    invoices: [],
    expenses: []
  }, storage), true);

  const last = getLastOfflineSession(storage);
  assert.equal(last.wsId, wsId);
  assert.equal(last.biz, 'متجر الشنقيطي');
  const restored = loadOfflineSnapshot(wsId, storage);
  assert.equal(restored.clients.length, 1);
  assert.equal(restored.bz.bankily, '46123456');

  // Enqueue chained offline mutations: client -> product -> invoice (referencing both tempIds) -> payment (referencing tempInvId) -> expense
  enqueueOfflineAction(wsId, 'add_client', { tempId: 'tmp_c_1', name: 'زبون بدون نت', whatsapp: '22241000001' }, storage);
  enqueueOfflineAction(wsId, 'add_product', { tempId: 'tmp_p_1', name: 'عطر عود', cat: 'عطور', price: 5000, cost: 3000, qty: 10, minQty: 2 }, storage);
  enqueueOfflineAction(wsId, 'add_invoice', {
    tempId: 'tmp_v_1',
    number: 'RW-501',
    clientTempId: 'tmp_c_1',
    dueDate: '2027-01-10',
    isDraft: false,
    items: [{ service_id: 'tmp_p_1', description: 'عطر عود (×2)', unit_price: 10000 }],
    initPayment: { amount: 4000, method: 'bankily', ref: 'BNK-77', paidAt: '2026-12-30' }
  }, storage);
  enqueueOfflineAction(wsId, 'add_payment', {
    invoiceTempId: 'tmp_v_1',
    amount: 6000,
    method: 'sedad',
    ref: 'SD-88',
    paidAt: '2026-12-30'
  }, storage);
  enqueueOfflineAction(wsId, 'add_expense', {
    title: '[إيجار] إيجار المحل',
    amount: 1500,
    spentOn: '2026-12-30'
  }, storage);
  assert.equal(getOfflineQueue(wsId, storage).length, 5);

  // Mock Supabase DB that drops connection ONCE when inserting the 5th item (expenses)
  const dbLog = { clients: [], products: [], invoices: [], invoice_items: [], payments: [], expenses: [], wsTransferAccounts: { bankily: '46123456' } };
  let failExpenseOnce = true;

  const mockDb = {
    from(table) {
      return {
        select() {
          const chain = {
            eq() { return chain; },
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => {
              if (table === 'workspaces') return { data: { transfer_accounts: dbLog.wsTransferAccounts }, error: null };
              return { data: null, error: null };
            }
          };
          return chain;
        },
        insert(row) {
          if (table === 'clients') {
            const id = `real-c-${dbLog.clients.length + 1}`;
            dbLog.clients.push({ id, ...row });
            return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) };
          }
          if (table === 'services_or_pages') {
            const id = `real-p-${dbLog.products.length + 1}`;
            dbLog.products.push({ id, ...row });
            return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) };
          }
          if (table === 'invoices') {
            const id = `real-v-${dbLog.invoices.length + 1}`;
            dbLog.invoices.push({ id, ...row });
            return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) };
          }
          if (table === 'invoice_items') {
            const rows = Array.isArray(row) ? row : [row];
            dbLog.invoice_items.push(...rows);
            return Promise.resolve({ data: rows, error: null });
          }
          if (table === 'payments') {
            dbLog.payments.push(row);
            return Promise.resolve({ data: row, error: null });
          }
          if (table === 'expenses') {
            if (failExpenseOnce) {
              failExpenseOnce = false;
              return Promise.resolve({ data: null, error: new Error('Failed to fetch') });
            }
            dbLog.expenses.push(row);
            return Promise.resolve({ data: row, error: null });
          }
          return Promise.resolve({ data: row, error: null });
        },
        update(patch) {
          return {
            eq: async (_col, id) => {
              if (table === 'invoices') {
                const inv = dbLog.invoices.find(x => x.id === id);
                if (inv) Object.assign(inv, patch);
              }
              if (table === 'workspaces' && patch.transfer_accounts) {
                dbLog.wsTransferAccounts = patch.transfer_accounts;
              }
              return { data: null, error: null };
            }
          };
        },
        delete() {
          return { eq: async () => ({ data: null, error: null }) };
        }
      };
    }
  };

  // Pass 1: syncs first 4 items, stops cleanly on network drop at item #5 (expense)
  const r1 = await syncOfflineQueue({ db: mockDb, wsId, storage });
  assert.equal(r1.synced, 4);
  assert.equal(r1.remaining, 1);
  assert.equal(dbLog.clients.length, 1);
  assert.equal(dbLog.products.length, 1);
  assert.equal(dbLog.products[0].category, 'عطور');
  assert.equal(dbLog.products[0].default_price, 5000);
  assert.equal(dbLog.wsTransferAccounts._inventory.items['real-p-1'].cost, 3000);
  assert.equal(dbLog.wsTransferAccounts._inventory.items['real-p-1'].qty, 10);
  assert.equal(dbLog.invoices.length, 1);
  assert.equal(dbLog.invoices[0].client_id, 'real-c-1');
  assert.equal(dbLog.invoices[0].is_draft, false);
  assert.equal(dbLog.invoice_items[0].service_id, 'real-p-1');
  assert.equal(dbLog.invoice_items[0].workspace_id, wsId);
  assert.equal(dbLog.payments.length, 2);
  assert.equal(dbLog.payments[0].invoice_id, 'real-v-1');
  assert.equal(dbLog.payments[0].amount, 4000);
  assert.equal(dbLog.payments[1].invoice_id, 'real-v-1');
  assert.equal(dbLog.payments[1].amount, 6000);
  assert.equal(dbLog.expenses.length, 0);

  // Pass 2: internet returns -> syncs ONLY the remaining expense with ZERO duplicates!
  const r2 = await syncOfflineQueue({ db: mockDb, wsId, storage });
  assert.equal(r2.synced, 1);
  assert.equal(r2.remaining, 0);
  assert.equal(dbLog.clients.length, 1);
  assert.equal(dbLog.invoices.length, 1);
  assert.equal(dbLog.payments.length, 2);
  assert.equal(dbLog.expenses.length, 1);
  assert.equal(dbLog.expenses[0].amount, 1500);
  assert.equal(getOfflineQueue(wsId, storage).length, 0);

  // Logout wipes snapshot, queue, and last-session metadata cleanly
  clearOfflineWorkspace(wsId, storage);
  assert.equal(loadOfflineSnapshot(wsId, storage), null);
  assert.equal(getLastOfflineSession(storage), null);
  assert.equal(getOfflineQueue(wsId, storage).length, 0);
});

test('v48 Section 1: Image compression (<=1024px, <500KB JPEG), slim inventory context, zero thinkingLevel on vision, and real Gemini error surfacing', async () => {
  // 1) Generate a large 2200x1600 noisy image (> 500KB PNG) and verify compressImageBuffer shrinks it to <=1024px JPEG < 500KB
  const rawPixels = crypto.randomBytes(2200 * 1600 * 3);
  const bigPng = await sharp(rawPixels, { raw: { width: 2200, height: 1600, channels: 3 } }).png().toBuffer();
  assert.ok(bigPng.length > 500 * 1024, 'Source test image should exceed 500KB');

  const comp = await compressImageBuffer(bigPng, { maxEdge: 1024, quality: 75, maxBytes: 480 * 1024 });
  assert.equal(comp.mimeType, 'image/jpeg');
  assert.ok(comp.bytes < 500 * 1024, `Compressed size ${comp.bytes} must be < 500KB`);
  const meta = await sharp(comp.buffer).metadata();
  assert.ok(Math.max(meta.width, meta.height) <= 1024, `Longest edge ${Math.max(meta.width, meta.height)} must be <= 1024px`);

  // 2) compactInventoryContext caps to <= 50 (<= 20 with image) while preserving exact total capital/profit across all 120 items
  const manyProducts = Array.from({ length: 120 }, (_, i) => ({
    name: i === 99 ? 'جهاز تحكم تلفاز سامسونج' : `منتج رقم ${i + 1}`,
    cat: i === 99 ? 'إلكترونيات' : 'عام',
    qty: 10,
    cost: 100,
    price: 150
  }));
  const slimText = compactInventoryContext({ business: 'متجر', products: manyProducts });
  assert.equal(slimText.products.length, 50);
  assert.equal(slimText.summary.product_count, 120);
  assert.equal(slimText.summary.total_units, 1200);
  assert.equal(slimText.summary.total_cost_capital, 120000);
  assert.equal(slimText.summary.expected_profit, 60000);

  const slimVision = compactInventoryContext(
    { business: 'متجر', products: manyProducts },
    { hasImage: true, hintText: 'جهاز تحكم تلفاز' }
  );
  assert.equal(slimVision.products.length, 20);
  assert.equal(slimVision.products[0].name, 'جهاز تحكم تلفاز سامسونج', 'Hint-matching product must be prioritized first');

  // 3) Vision call MUST omit thinkingConfig and surface real Gemini HTTP error without leaking API key
  const capturedBodies = [];
  const origFetch = globalThis.fetch;
  const fakeKey = 'AIzaSyTestSecretKeyNeverLeak123456789';
  globalThis.fetch = async (url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      error: { code: 429, message: `Quota exceeded for key ${fakeKey}` }
    }), { status: 429, headers: { 'content-type': 'application/json' } });
  };
  try {
    await assert.rejects(
      () => generateInventoryReply({
        apiKey: fakeKey,
        message: '20 قطعة، السعر الصافي 50، سعر البيع 80',
        imageBase64: comp.base64,
        imageMime: 'image/jpeg',
        context: { business: 'متجر', products: manyProducts },
        timeoutMs: 12000
      }),
      (err) => {
        assert.equal(err.geminiStatus, 429);
        assert.ok(String(err.message).includes('429'), 'Error message must expose Gemini HTTP status 429');
        assert.ok(!String(err.message).includes(fakeKey), 'API key must NEVER leak into user error');
        return true;
      }
    );
    assert.ok(capturedBodies.length >= 1);
    assert.equal(capturedBodies[0].generationConfig.thinkingConfig, undefined, 'Vision calls must NOT send thinkingConfig');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v48 Section 2: Bankily 4-rule verification, inventory stock selling, and Meta Webhook image handling (all 6 scenarios)', async () => {
  const today = '2026-12-30';
  const shopBankily = '22246123456';
  const openInv = [{ id: 'inv-1', number: 'RW-201', is_draft: false, total: 3000, paid: 0, remaining: 3000 }];

  const okVer = verifyBankilyReceipt({
    receipt: { amount: 3000, reference: 'BNK-99001', date: today, recipient: '46123456', sender: '36112233' },
    shopBankilyNumber: shopBankily,
    customerInvoices: openInv,
    existingRefs: ['BNK-OLD'],
    todayDate: today
  });
  assert.equal(okVer.outcome, 'paid_match');
  assert.ok(okVer.reply.includes('تم استلام الدفع ✅'));

  const badAmt = verifyBankilyReceipt({
    receipt: { amount: 2500, reference: 'BNK-99002', date: today, recipient: '46123456' },
    shopBankilyNumber: shopBankily,
    customerInvoices: openInv,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(badAmt.outcome, 'rejected');
  assert.equal(badAmt.reason, 'amount_mismatch');

  const dupRef = verifyBankilyReceipt({
    receipt: { amount: 3000, reference: 'BNK-99001', date: today, recipient: '46123456' },
    shopBankilyNumber: shopBankily,
    customerInvoices: openInv,
    existingRefs: ['bnk-99001'],
    todayDate: today
  });
  assert.equal(dupRef.outcome, 'rejected');
  assert.equal(dupRef.reason, 'duplicate_ref');

  const wrongRec = verifyBankilyReceipt({
    receipt: { amount: 3000, reference: 'BNK-99003', date: today, recipient: '49999999' },
    shopBankilyNumber: shopBankily,
    customerInvoices: openInv,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(wrongRec.outcome, 'rejected');
  assert.equal(wrongRec.reason, 'wrong_recipient');

  const stale = verifyBankilyReceipt({
    receipt: { amount: 3000, reference: 'BNK-99004', date: '2026-12-25', recipient: '46123456' },
    shopBankilyNumber: shopBankily,
    customerInvoices: openInv,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(stale.outcome, 'rejected');
  assert.equal(stale.reason, 'stale_date');

  const draftPay = verifyBankilyReceipt({
    receipt: { amount: 5000, reference: 'BNK-99005', date: today, recipient: '46123456' },
    shopBankilyNumber: shopBankily,
    customerInvoices: [],
    existingRefs: [],
    todayDate: today
  });
  assert.equal(draftPay.outcome, 'draft_payment');
  assert.ok(draftPay.reply.includes('تم استلام الدفع، وسيؤكد صاحب المحل التفاصيل'));

  const unpaidSvg = buildInvoiceSvg({
    shopName: 'متجر رواج', invoiceNumber: 'RW-301', date: today, dueDate: '2027-01-02',
    customerName: 'سيدي', customerPhone: '22236112233', items: [{ description: 'هاتف', unit_price: 3000 }],
    total: 3000, isDraft: false, paymentStatus: 'unpaid', transferAccounts: { bankily: '46123456' }
  });
  assert.ok(unpaidSvg.includes('لم يتم الدفع بعد'));
  const paidSvg = buildInvoiceSvg({
    shopName: 'متجر رواج', invoiceNumber: 'RW-301', date: today, dueDate: '2027-01-02',
    customerName: 'سيدي', customerPhone: '22236112233', items: [{ description: 'هاتف', unit_price: 3000 }],
    total: 3000, isDraft: false, paymentStatus: 'paid', paymentRef: 'BNK-99001', transferAccounts: { bankily: '46123456' }
  });
  assert.ok(paidSvg.includes('مدفوعة') && paidSvg.includes('BNK-99001') && paidSvg.includes('M68 242'));

  process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_APP_SECRET = META_SECRET;
  process.env.WHATSAPP_ENCRYPTION_KEY = SECRET;
  process.env.NODE_ENV = 'test';

  const tinyJpg = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 20, g: 80, b: 100 } } }).jpeg().toBuffer();
  const dbState = {
    ws: {
      id: 'ws-v48-1',
      name: 'متجر الشنقيطي',
      plan: 'pro',
      active: true,
      transfer_accounts: {
        bankily: '46123456',
        sedad: '46123456',
        _inventory: {
          items: {
            'svc-phone': { qty: 5, cost: 2200 },
            'svc-watch': { qty: 0, cost: 1500 },
            'svc-charger': { qty: 8, cost: 400 }
          }
        }
      }
    },
    cfg: {
      workspace_id: 'ws-v48-1',
      phone_number_id: '9988776655',
      admin_enabled: true,
      shop_enabled: true,
      auto_issue: true,
      qr_anti_ban: true,
      access_token_enc: encryptToken('EAAG_MOCK_META_ACCESS_TOKEN_1234567890', SECRET)
    },
    services: [
      { id: 'svc-phone', name: 'هاتف ردمي 12', default_price: 3000, category: 'هواتف' },
      { id: 'svc-watch', name: 'ساعة ذكية برو', default_price: 2500, category: 'إكسسوارات' },
      { id: 'svc-charger', name: 'شاحن سريع 33W', default_price: 800, category: 'هواتف' }
    ],
    clients: [],
    invoices: [],
    invoice_items: [],
    payments: [],
    messages: []
  };

  const mockSb = {
    from(table) {
      const filters = {};
      const query = {
        select() { return query; },
        eq(col, val) { filters[col] = val; return query; },
        gte() { return query; },
        order() { return query; },
        limit() { return query; },
        async single() {
          if (table === 'whatsapp_configs') return { data: dbState.cfg, error: null };
          if (table === 'workspaces') return { data: dbState.ws, error: null };
          return { data: null, error: null };
        },
        async maybeSingle() {
          if (table === 'whatsapp_configs') return { data: dbState.cfg, error: null };
          if (table === 'workspaces') return { data: dbState.ws, error: null };
          return { data: null, error: null };
        },
        then(resolve) {
          if (table === 'services_or_pages') return resolve({ data: dbState.services, error: null });
          if (table === 'clients') return resolve({ data: dbState.clients, error: null });
          if (table === 'payments') return resolve({ data: dbState.payments, error: null });
          if (table === 'whatsapp_messages') {
            let list = dbState.messages.slice();
            if (filters.direction) list = list.filter(m => m.direction === filters.direction);
            if (filters.customer_phone) list = list.filter(m => m.customer_phone === filters.customer_phone);
            return resolve({ data: list, count: list.length, error: null });
          }
          if (table === 'invoices') {
            let list = dbState.invoices.map(inv => ({
              ...inv,
              invoice_items: dbState.invoice_items.filter(it => it.invoice_id === inv.id)
            }));
            if (filters.client_id) list = list.filter(inv => inv.client_id === filters.client_id);
            return resolve({ data: list, error: null });
          }
          return resolve({ data: [], error: null });
        },
        insert(row) {
          if (table === 'clients') {
            const c = { id: `c-${dbState.clients.length + 1}`, ...row };
            dbState.clients.push(c);
            return { select: () => ({ single: async () => ({ data: c, error: null }) }) };
          }
          if (table === 'invoices') {
            const inv = { id: `inv-${dbState.invoices.length + 1}`, is_draft: true, created_at: today, ...row };
            dbState.invoices.push(inv);
            return { select: () => ({ single: async () => ({ data: inv, error: null }) }) };
          }
          if (table === 'invoice_items') {
            const rows = Array.isArray(row) ? row : [row];
            dbState.invoice_items.push(...rows);
            return Promise.resolve({ data: rows, error: null });
          }
          if (table === 'payments') {
            dbState.payments.push(row);
            return Promise.resolve({ data: row, error: null });
          }
          if (table === 'whatsapp_messages') {
            dbState.messages.push({ id: `m-${dbState.messages.length + 1}`, created_at: new Date().toISOString(), ...row });
            return Promise.resolve({ data: row, error: null });
          }
          return Promise.resolve({ data: row, error: null });
        },
        update(patch) {
          return {
            eq: async (_c, id) => {
              if (table === 'invoices') {
                const inv = dbState.invoices.find(x => x.id === id);
                if (inv) Object.assign(inv, patch);
              }
              if (table === 'workspaces' && patch.transfer_accounts) {
                dbState.ws.transfer_accounts = patch.transfer_accounts;
              }
              return { data: null, error: null };
            }
          };
        }
      };
      return query;
    }
  };

  const sentMetaCalls = [];
  const downloadedMediaIds = [];
  let nextAiJson = '';
  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    todayDateFn: () => today,
    metaMediaDownloader: async ({ mediaId }) => {
      downloadedMediaIds.push(mediaId);
      return { buffer: tinyJpg, mimeType: 'image/jpeg' };
    },
    metaSender: async (call) => {
      sentMetaCalls.push(call);
      return { ok: true };
    },
    waAiCaller: async ({ imageBase64 }) => {
      assert.ok(typeof imageBase64 === 'string');
      return nextAiJson;
    }
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  async function postWebhook(msgObj) {
    const payload = JSON.stringify({
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '9988776655' },
            contacts: [{ wa_id: '22236112233', profile: { name: 'سيدي' } }],
            messages: [msgObj]
          }
        }]
      }]
    });
    const sig = 'sha256=' + crypto.createHmac('sha256', META_SECRET).update(payload).digest('hex');
    const r = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
      body: payload
    });
    assert.equal(r.status, 200);
  }

  try {
    // Scenario 4a: Order in-stock product -> unpaid invoice ("لم يتم الدفع بعد") sent as PNG
    nextAiJson = JSON.stringify({
      reply: 'حاضر! هاتف ردمي 12 متوفر بسعر 3,000 أوقية.',
      order: { items: [{ service_id: 'svc-phone', qty: 1 }] },
      send_invoice: 'new',
      media_format: 'image',
      bankily_receipt: null
    });
    await postWebhook({ from: '22236112233', type: 'text', text: { body: 'أريد هاتف ردمي 12' } });
    assert.equal(dbState.invoices.length, 1);
    assert.equal(dbState.invoices[0].is_draft, false);
    assert.equal(sentMetaCalls[0].kind, 'media');
    assert.ok(sentMetaCalls[0].caption.includes('لم يتم الدفع بعد'));

    // Scenario 1 + 4b: Customer sends Bankily screenshot image (no caption) matching open 3,000 MRU invoice -> PAID + stock deducted!
    nextAiJson = JSON.stringify({
      reply: 'قرأت إيصال بانكيلي',
      order: null,
      bankily_receipt: { amount: 3000, reference: 'TX-778899', date: today, recipient: '46123456', sender: '36112233' }
    });
    await postWebhook({ from: '22236112233', type: 'image', image: { id: 'media-bankily-1', mime_type: 'image/jpeg' } });
    assert.ok(downloadedMediaIds.includes('media-bankily-1'));
    assert.equal(dbState.payments.length, 1);
    assert.equal(dbState.payments[0].reference, 'TX-778899');
    assert.equal(dbState.payments[0].amount, 3000);
    assert.equal(dbState.ws.transfer_accounts._inventory.items['svc-phone'].qty, 4, 'Stock must decrement after verified Bankily payment');
    const paidCall = sentMetaCalls[sentMetaCalls.length - 1];
    assert.equal(paidCall.kind, 'media');
    assert.ok(paidCall.caption.includes('تم استلام الدفع ✅'));

    // Scenario 3: Re-sending SAME Bankily ref -> rejected, NO second payment, owner alerted!
    await postWebhook({ from: '22236112233', type: 'image', image: { id: 'media-bankily-dup', mime_type: 'image/jpeg' } });
    assert.equal(dbState.payments.length, 1, 'Duplicate reference must NEVER record a second payment');
    const dupCall = sentMetaCalls[sentMetaCalls.length - 1];
    assert.ok(dupCall.body.includes('مسجّل لدينا من قبل'));
    assert.ok((dbState.ws.transfer_accounts._wa_alerts || []).some(a => a.reason === 'duplicate_ref'));

    // Scenario 5: Order out-of-stock item -> honest unavailable reply + alternative + owner alert, NO invoice!
    nextAiJson = JSON.stringify({
      reply: 'سأجهز الساعة',
      order: { items: [{ service_id: 'svc-watch', qty: 1 }] },
      send_invoice: 'new',
      bankily_receipt: null
    });
    await postWebhook({ from: '22236112233', type: 'text', text: { body: 'أريد ساعة ذكية برو' } });
    assert.equal(dbState.invoices.length, 1, 'Out-of-stock order must NOT create an invoice');
    const oosCall = sentMetaCalls[sentMetaCalls.length - 1];
    assert.ok(oosCall.body.includes('غير متوفرة'));
    assert.ok((dbState.ws.transfer_accounts._wa_alerts || []).some(a => a.type === 'out_of_stock'));

    // Scenario 6: Product photo with NO text -> downloads image & agent recognizes product!
    nextAiJson = JSON.stringify({
      reply: 'هذا شاحن سريع 33W، متوفر لدينا بـ 800 أوقية (8 قطع متوفرة). هل ترغب في طلبه؟',
      order: null,
      bankily_receipt: null
    });
    await postWebhook({ from: '22236112233', type: 'image', image: { id: 'media-prod-photo', mime_type: 'image/jpeg' } });
    assert.ok(downloadedMediaIds.includes('media-prod-photo'));
    assert.ok(sentMetaCalls[sentMetaCalls.length - 1].body.includes('شاحن سريع 33W'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('v48 Section 3: Merchant Direct Send via /api/whatsapp/send-direct (text, image, link, Meta 24h window/template, invalid phone, quota)', async () => {
  process.env.WHATSAPP_ENCRYPTION_KEY = SECRET;
  process.env.NODE_ENV = 'test';

  const tinyJpgB64 = (await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 245, g: 166, b: 35 } } }).jpeg().toBuffer()).toString('base64');
  const sentCalls = [];
  const loggedMsgs = [
    { workspace_id: 'ws-dir-1', customer_phone: '22245112233', direction: 'in', body: 'مرحبا', created_at: new Date().toISOString() }
  ];
  let fakeOutCount = 5;

  const mockDb = {
    from(table) {
      const filters = {};
      const q = {
        select(_cols, opt) { q._isCount = Boolean(opt?.count); return q; },
        eq(c, v) { filters[c] = v; return q; },
        gte() { return q; },
        limit() { return q; },
        async maybeSingle() {
          if (table === 'workspaces') return { data: { id: 'ws-dir-1', name: 'متجر النور', plan: 'pro', active: true, transfer_accounts: {} }, error: null };
          if (table === 'whatsapp_configs') {
            return {
              data: {
                workspace_id: 'ws-dir-1',
                phone_number_id: '5544332211',
                access_token_enc: encryptToken('EAAG_MOCK_TOKEN_DIRECT_SEND_123456', SECRET)
              },
              error: null
            };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          if (table === 'whatsapp_messages') {
            if (q._isCount && filters.direction === 'out') {
              return resolve({ data: null, count: fakeOutCount, error: null });
            }
            const list = filters.direction ? loggedMsgs.filter(m => m.direction === filters.direction) : loggedMsgs;
            return resolve({ data: list, count: list.length, error: null });
          }
          return resolve({ data: [], error: null });
        },
        insert(row) {
          if (table === 'whatsapp_messages') {
            loggedMsgs.push({ ...row, created_at: new Date().toISOString() });
            if (row.direction === 'out') fakeOutCount += 1;
          }
          return Promise.resolve({ data: row, error: null });
        },
        update() { return { eq: async () => ({ data: null, error: null }) }; }
      };
      return q;
    }
  };

  const app = createApp({
    serviceSupabaseFactory: () => mockDb,
    authOverride: async () => ({ user: { id: 'u1' }, isAdmin: false, userSb: mockDb }),
    metaSender: async (call) => {
      sentCalls.push(call);
      return { ok: true };
    }
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const r1 = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '45112233', customer_name: 'أحمد', message: 'طلبك جاهز للاستلام!' })
    });
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.ok, true);
    assert.equal(j1.phone, '22245112233');
    assert.ok(j1.confirmation.includes('أحمد'));
    assert.equal(sentCalls[0].kind, 'text');
    assert.ok(loggedMsgs.some(m => m.direction === 'out' && m.body.includes('طلبك جاهز للاستلام!')));

    const r2 = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '45112233', message: 'صورة المنتج', image_base64: tinyJpgB64, image_mime: 'image/jpeg' })
    });
    assert.equal(r2.status, 200);
    assert.equal(sentCalls[sentCalls.length - 1].kind, 'media');
    assert.equal(sentCalls[sentCalls.length - 1].mediaType, 'image');

    const r3 = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '45112233', message: 'تفضل الرابط', link: 'https://rawaj-app.onrender.com' })
    });
    assert.equal(r3.status, 200);
    assert.equal(sentCalls[sentCalls.length - 1].previewUrl, true);
    assert.ok(sentCalls[sentCalls.length - 1].body.includes('https://rawaj-app.onrender.com'));

    const r4a = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '36998877', message: 'عرض جديد' })
    });
    assert.equal(r4a.status, 422);
    const j4a = await r4a.json();
    assert.equal(j4a.code, 'meta_24h_window');
    assert.ok(j4a.error.includes('24'));

    const r4b = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '36998877', template_name: 'order_ready_ar' })
    });
    assert.equal(r4b.status, 200);
    const j4b = await r4b.json();
    assert.equal(j4b.channel, 'meta_template');
    assert.equal(sentCalls[sentCalls.length - 1].kind, 'template');

    const beforeCount = sentCalls.length;
    const r5 = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '123', message: 'مرحبا' })
    });
    assert.equal(r5.status, 400);
    assert.equal(sentCalls.length, beforeCount);

    fakeOutCount = 100;
    const r6 = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-dir-1', customer_phone: '45112233', message: 'رسالة زائدة' })
    });
    assert.equal(r6.status, 403);
    assert.equal(sentCalls.length, beforeCount);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('v48 Section 4: QR Anti-Ban Mode (all 6 rules + live toggle + persistent store + greeting variation)', async () => {
  let fakeNow = 1000000;
  const sleeps = [];
  const fakeSleep = async (ms) => {
    sleeps.push(ms);
    fakeNow += ms;
  };
  const events = [];
  const fakeSock = {
    async readMessages(keys) { events.push({ type: 'read', t: fakeNow, count: keys.length }); },
    async sendPresenceUpdate(state, jid) { events.push({ type: 'presence', state, jid, t: fakeNow }); },
    async sendMessage(jid, content) { events.push({ type: 'send', jid, content, t: fakeNow }); }
  };

  const incomingCalls = [];
  const persistedMap = new Map();
  const mockStore = {
    async load(id) { return persistedMap.get(id) || null; },
    async save(id, files) { persistedMap.set(id, files); },
    async remove(id) { persistedMap.delete(id); },
    async listIds() { return Array.from(persistedMap.keys()); }
  };

  const mgr = new WhatsAppQRManager(async (payload) => {
    incomingCalls.push(payload);
    return `رد على: ${payload.body}`;
  }, mockStore, {
    readDelayRangeMs: [2000, 4000],
    typingDelayRangeMs: [4000, 8000],
    debounceMs: 30,
    minSendGapMs: 4000,
    maxPerMinute: 15,
    windowMs: 60000,
    nowFn: () => fakeNow,
    sleepFn: fakeSleep
  });

  assert.equal(mgr.isAntiBanEnabled('ws-ab-1'), true);

  mgr.sessions.set('ws-ab-1', { status: 'connected', sock: fakeSock, phone: '22246123456', qrDataUrl: null, pairingCode: null, error: '' });
  const p1 = mgr.handleIncomingMessage('ws-ab-1', fakeSock, { key: { id: 'm1', remoteJid: '22236000001@s.whatsapp.net', fromMe: false }, pushName: 'سيدي', message: { conversation: 'السلام عليكم' } });
  const p2 = mgr.handleIncomingMessage('ws-ab-1', fakeSock, { key: { id: 'm2', remoteJid: '22236000001@s.whatsapp.net', fromMe: false }, pushName: 'سيدي', message: { conversation: 'بكم العطر؟' } });
  const p3 = mgr.handleIncomingMessage('ws-ab-1', fakeSock, { key: { id: 'm3', remoteJid: '22236000001@s.whatsapp.net', fromMe: false }, pushName: 'سيدي', message: { conversation: 'وهل فيه توصيل؟' } });
  await Promise.all([p1, p2, p3]);

  assert.equal(incomingCalls.length, 1, '3 rapid messages must be merged into ONE agent call');
  assert.ok(incomingCalls[0].body.includes('السلام عليكم') && incomingCalls[0].body.includes('بكم العطر؟') && incomingCalls[0].body.includes('وهل فيه توصيل؟'));

  const seqTypes = events.map(e => e.type === 'presence' ? `presence:${e.state}` : e.type);
  assert.deepEqual(seqTypes, ['read', 'presence:composing', 'send', 'presence:paused']);
  assert.ok(sleeps[0] >= 2000 && sleeps[0] <= 4000, 'Read delay must be 2-4s');
  assert.ok(sleeps[1] >= 4000 && sleeps[1] <= 8000, 'Typing delay must be 4-8s');

  mgr.setAntiBan('ws-ab-1', false);
  events.length = 0;
  sleeps.length = 0;
  await mgr.handleIncomingMessage('ws-ab-1', fakeSock, { key: { id: 'm4', remoteJid: '22236000002@s.whatsapp.net', fromMe: false }, pushName: 'مريم', message: { conversation: 'مرحبا' } });
  assert.equal(sleeps.length, 0, 'Anti-Ban OFF must have zero artificial delay');
  assert.deepEqual(events.map(e => e.type), ['send']);

  mgr.setAntiBan('ws-ab-1', true);
  events.length = 0;
  const blockedAuto = await mgr.sendMediaToPhone('ws-ab-1', '22249998877', { text: 'رسالة غير مطلوبة' });
  assert.equal(blockedAuto.sent, false);
  assert.equal(blockedAuto.blocked, 'inbound_only');
  assert.equal(events.length, 0);

  const allowedDirect = await mgr.sendDirectToPhone('ws-ab-1', '22249998877', { text: 'رسالة من صاحب المحل' });
  assert.equal(allowedDirect.sent, true);
  assert.equal(events.length, 1);

  const sendTimestamps = [];
  const rateSock = {
    async sendMessage() { sendTimestamps.push(fakeNow); }
  };
  mgr.sessions.set('ws-rate-2', { status: 'connected', sock: rateSock, phone: '22246000000', qrDataUrl: null, pairingCode: null, error: '' });
  const burstPromises = Array.from({ length: 20 }, (_, i) =>
    mgr.sendDirectToPhone('ws-rate-2', '22236001122', { text: `msg-${i + 1}` })
  );
  await Promise.all(burstPromises);
  assert.equal(sendTimestamps.length, 20, 'Queue must deliver all 20 messages without dropping any');
  const firstWindowStart = sendTimestamps[0];
  const inFirstMinute = sendTimestamps.filter(ts => ts - firstWindowStart < 60000).length;
  assert.ok(inFirstMinute <= 15, `Expected <= 15 sends in first 60s window, got ${inFirstMinute}`);
  for (let i = 1; i < sendTimestamps.length; i++) {
    assert.ok(sendTimestamps[i] - sendTimestamps[i - 1] >= 4000, `Gap #${i} was ${sendTimestamps[i] - sendTimestamps[i - 1]}ms (< 4000ms)`);
  }

  const greetings = Array.from({ length: 5 }, () => pickVariedGreeting('ws-greet-test', 'متجر النور', ''));
  assert.equal(new Set(greetings).size, 5, '5 consecutive new customers must receive 5 distinct greeting phrases');
  for (let i = 1; i < greetings.length; i++) {
    assert.notEqual(greetings[i], greetings[i - 1]);
  }

  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map(a => computeReconnectDelayMs(a)),
    [5000, 10000, 20000, 40000, 60000, 60000]
  );
  await mockStore.save('ws-persist-1', { 'creds.json': JSON.stringify({ registered: true, me: { id: '22246123456:1@s.whatsapp.net' } }) });
  const restoredIds = [];
  mgr.startSession = async (id) => { restoredIds.push(id); return { status: 'connected' }; };
  const resumed = await mgr.restorePersistedSessions();
  assert.equal(resumed, 1);
  assert.deepEqual(restoredIds, ['ws-persist-1']);

  const wsRow = { id: 'ws-toggle-1', name: 'متجر', plan: 'pro', active: true, transfer_accounts: {} };
  const cfgRow = { workspace_id: 'ws-toggle-1', qr_anti_ban: true };
  const toggleSb = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        gte() { return this; },
        async maybeSingle() {
          if (table === 'workspaces') return { data: wsRow, error: null };
          if (table === 'whatsapp_configs') return { data: cfgRow, error: null };
          return { data: null, error: null };
        },
        update(patch) {
          return { eq: async () => { if (table === 'workspaces' && patch.transfer_accounts) wsRow.transfer_accounts = patch.transfer_accounts; return { data: null, error: null }; } };
        },
        async upsert(patch) {
          if (table === 'whatsapp_configs') Object.assign(cfgRow, patch);
          return { data: cfgRow, error: null };
        },
        then(resolve) { return resolve({ data: [], count: 0, error: null }); }
      };
    }
  };
  const toggleApp = createApp({
    serviceSupabaseFactory: () => toggleSb,
    authOverride: async () => ({ user: { id: 'u1' }, isAdmin: false, userSb: toggleSb })
  });
  const toggleSrv = toggleApp.listen(0);
  const toggleBase = `http://127.0.0.1:${toggleSrv.address().port}`;
  try {
    assert.equal(toggleApp.locals.qrManager.isAntiBanEnabled('ws-toggle-1'), true);
    const offRes = await fetch(`${toggleBase}/api/whatsapp/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-toggle-1', qr_anti_ban: false, qr_anti_ban_only: true })
    }).then(r => r.json());
    assert.equal(offRes.ok, true);
    assert.equal(offRes.qr_anti_ban, false);
    assert.equal(toggleApp.locals.qrManager.isAntiBanEnabled('ws-toggle-1'), false, 'Live QR session must turn Anti-Ban OFF immediately');
    assert.equal(cfgRow.qr_anti_ban, false);
    assert.equal(wsRow.transfer_accounts._wa_qr_anti_ban, false);

    const onRes = await fetch(`${toggleBase}/api/whatsapp/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: 'ws-toggle-1', qr_anti_ban: true, qr_anti_ban_only: true })
    }).then(r => r.json());
    assert.equal(onRes.qr_anti_ban, true);
    assert.equal(toggleApp.locals.qrManager.isAntiBanEnabled('ws-toggle-1'), true, 'Live QR session must turn Anti-Ban ON immediately');
  } finally {
    await new Promise(resolve => toggleSrv.close(resolve));
  }
});

test('v49 Section 5: Authoritative DB payment truth for paid/unpaid/draft invoices across SVG renderer, /api/whatsapp/send-invoice, and /api/whatsapp/send-direct (RW-102 Bankily 450 MRU)', async () => {
  // 1. Direct SVG badge verification (no red unpaid badge on paid invoice, no stray green checkmark on unpaid badge, wide pill fits Bankily · YYYY-MM-DD)
  const paidSvg = buildInvoiceSvg({
    shopName: 'متجر رواج',
    invoiceNumber: 'RW-102',
    date: '2026-12-30',
    dueDate: '2027-01-02',
    customerName: 'عزة',
    customerPhone: '22238688272',
    items: [{ description: 'طلب عزة', unit_price: 450 }],
    total: 450,
    isDraft: false,
    paymentStatus: 'paid',
    paymentRef: 'Bankily · 2026-12-30',
    transferAccounts: { bankily: '22227690914' }
  });
  assert.ok(paidSvg.includes('مدفوعة (Bankily · 2026-12-30)'), 'Paid SVG must show full green paid badge with Bankily and date');
  assert.ok(paidSvg.includes('M68 242'), 'Paid SVG must render crisp vector green checkmark');
  assert.ok(paidSvg.includes('الإجمالي المدفوع'), 'Paid SVG total label must indicate paid');
  assert.ok(paidSvg.includes('#dcfce7'), 'Paid SVG must use green pill background');
  assert.ok(!paidSvg.includes('✓'), 'Paid SVG must not include Unicode U+2713 (renders as tofu box in Tajawal TTF)');
  assert.ok(!paidSvg.includes('لم يتم الدفع بعد'), 'Paid SVG must NEVER show unpaid text');

  const unpaidSvg = buildInvoiceSvg({
    shopName: 'متجر رواج',
    invoiceNumber: 'RW-103',
    date: '2026-12-30',
    dueDate: '2027-01-02',
    customerName: 'سيدي',
    customerPhone: '22246001122',
    items: [{ description: 'عطر فاخر', unit_price: 1200 }],
    total: 1200,
    isDraft: false,
    paymentStatus: 'unpaid',
    transferAccounts: { bankily: '22227690914' }
  });
  assert.ok(unpaidSvg.includes('لم يتم الدفع بعد'), 'Unpaid SVG must show red unpaid badge');
  assert.ok(unpaidSvg.includes('#fee2e2'), 'Unpaid SVG must use red pill background');
  assert.ok(!unpaidSvg.includes('M68 242') && !unpaidSvg.includes('M126 242'), 'Unpaid SVG must not draw green checkmark');

  const draftSvg = buildInvoiceSvg({
    shopName: 'متجر رواج',
    invoiceNumber: 'RW-104',
    date: '2026-12-30',
    customerName: 'فاطمة',
    items: [{ description: 'مسودة', unit_price: 800 }],
    total: 800,
    isDraft: true,
    paymentStatus: 'draft'
  });
  assert.ok(draftSvg.includes('مسودة بانتظار موافقة المتجر'), 'Draft SVG must show draft badge');

  // 2. End-to-end DB truth mock (RW-102 PAID via Bankily 2026-12-30, RW-103 UNPAID, RW-104 DRAFT)
  const wsId = 'ws-v49-sec5';
  const dbState = {
    workspaces: [{ id: wsId, name: 'متجر رواج', plan: 'pro', active: true, transfer_accounts: { bankily: '22227690914' } }],
    invoices: [
      { id: 'inv-102', workspace_id: wsId, number: 'RW-102', is_draft: false, due_date: '2027-01-02', created_at: '2026-12-30T10:00:00Z' },
      { id: 'inv-103', workspace_id: wsId, number: 'RW-103', is_draft: false, due_date: '2027-01-02', created_at: '2026-12-30T11:00:00Z' },
      { id: 'inv-104', workspace_id: wsId, number: 'RW-104', is_draft: true, due_date: '2027-01-02', created_at: '2026-12-30T12:00:00Z' }
    ],
    invoice_items: [
      { id: 'it-102', workspace_id: wsId, invoice_id: 'inv-102', description: 'منتج عزة', unit_price: 450 },
      { id: 'it-103', workspace_id: wsId, invoice_id: 'inv-103', description: 'عطر فاخر', unit_price: 1200 },
      { id: 'it-104', workspace_id: wsId, invoice_id: 'inv-104', description: 'طلب مسودة', unit_price: 800 }
    ],
    payments: [
      { id: 'pay-102', workspace_id: wsId, invoice_id: 'inv-102', amount: 450, method: 'bankily', reference: 'BNK-450', paid_at: '2026-12-30' }
    ],
    whatsapp_configs: [{ workspace_id: wsId, shop_enabled: true, qr_anti_ban: false, auto_mark_paid: true }],
    whatsapp_messages: []
  };

  function makeQuery(table) {
    const filters = [];
    const q = {
      select() { return q; },
      eq(col, val) { filters.push([col, val]); return q; },
      gte() { return q; },
      order() { return q; },
      limit() { return q; },
      _run() {
        const rows = (dbState[table] || []).filter(r => filters.every(([c, v]) => r[c] === v));
        return rows;
      },
      async maybeSingle() {
        const rows = q._run();
        return { data: rows[0] || null, error: null };
      },
      async single() {
        const rows = q._run();
        return { data: rows[0] || null, error: rows[0] ? null : { message: 'not found' } };
      },
      async insert(row) {
        if (dbState[table]) dbState[table].push(row);
        return { data: row, error: null };
      },
      then(resolve) {
        const rows = q._run();
        return resolve({ data: rows, count: rows.length, error: null });
      }
    };
    return q;
  }

  const mockSb = { from: (t) => makeQuery(t) };
  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u1' }, isAdmin: false, userSb: mockSb })
  });
  const sentQrPayloads = [];
  app.locals.qrManager.sessions.set(wsId, {
    status: 'connected',
    phone: '22227690914',
    sock: {
      async sendMessage(jid, content) {
        sentQrPayloads.push({ jid, content });
      }
    }
  });
  app.locals.qrManager.setAntiBan(wsId, false);

  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // A) /api/whatsapp/send-invoice with RW-102 when client OMITS payment_status (exact v48 bug trigger!)
    const rPaidOmit = await fetch(`${base}/api/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        invoice_number: 'RW-102',
        customer_name: 'عزة',
        customer_phone: '22238688272',
        items: [{ description: 'منتج عزة', unit_price: 450 }],
        total: 450,
        is_draft: false,
        format: 'image',
        send_to_whatsapp: true
      })
    }).then(r => r.json());
    assert.equal(rPaidOmit.ok, true);
    assert.equal(rPaidOmit.sent, true);
    assert.equal(rPaidOmit.db_verified, true);
    assert.equal(rPaidOmit.payment_status, 'paid', 'DB truth MUST override omitted payment_status to paid for RW-102');
    assert.equal(rPaidOmit.payment_ref, 'Bankily · 2026-12-30');
    assert.ok(String(rPaidOmit.png_data_url || '').startsWith('data:image/png;base64,'));
    assert.equal(sentQrPayloads.length, 1);
    assert.ok(String(sentQrPayloads[0].content.caption || '').includes('مدفوعة ✓ (Bankily · 2026-12-30)'));
    assert.ok(!String(sentQrPayloads[0].content.caption || '').includes('لم يتم الدفع بعد'));

    // B) /api/whatsapp/send-invoice with RW-102 even if client passes stale payment_status: 'unpaid'
    const rPaidStale = await fetch(`${base}/api/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        invoice_number: 'RW-102',
        customer_name: 'عزة',
        customer_phone: '22238688272',
        total: 450,
        payment_status: 'unpaid',
        format: 'image',
        send_to_whatsapp: false
      })
    }).then(r => r.json());
    assert.equal(rPaidStale.payment_status, 'paid', 'DB truth MUST override stale client unpaid status');
    assert.equal(rPaidStale.payment_ref, 'Bankily · 2026-12-30');

    // C) /api/whatsapp/send-invoice with RW-103 (unpaid) and RW-104 (draft)
    const rUnpaid = await fetch(`${base}/api/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        invoice_number: 'RW-103',
        customer_name: 'سيدي',
        customer_phone: '22246001122',
        total: 1200,
        format: 'image',
        send_to_whatsapp: false
      })
    }).then(r => r.json());
    assert.equal(rUnpaid.payment_status, 'unpaid');
    assert.equal(rUnpaid.payment_ref, '');
    assert.equal(rUnpaid.db_verified, true);

    const rDraft = await fetch(`${base}/api/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        invoice_number: 'RW-104',
        customer_name: 'فاطمة',
        customer_phone: '22246009988',
        total: 800,
        format: 'image',
        send_to_whatsapp: false
      })
    }).then(r => r.json());
    assert.equal(rDraft.payment_status, 'draft');
    assert.equal(rDraft.db_verified, true);

    // D) /api/whatsapp/send-direct attaching RW-102 WITHOUT client payment_status -> DB truth overrides to paid!
    sentQrPayloads.length = 0;
    const rDirectPaid = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        customer_phone: '22238688272',
        customer_name: 'عزة',
        invoice_data: {
          invoice_number: 'RW-102',
          items: [{ description: 'منتج عزة', unit_price: 450 }],
          total: 450,
          is_draft: false
        }
      })
    }).then(r => r.json());
    assert.equal(rDirectPaid.ok, true);
    assert.equal(rDirectPaid.invoice_db_verified, true);
    assert.equal(rDirectPaid.invoice_payment_status, 'paid', 'send-direct must also resolve paid truth from DB');
    assert.equal(rDirectPaid.invoice_payment_ref, 'Bankily · 2026-12-30');
    assert.equal(sentQrPayloads.length, 1);
    assert.ok(String(sentQrPayloads[0].content.caption || '').includes('مدفوعة ✓ (Bankily · 2026-12-30)'));

    // E) /api/whatsapp/send-direct attaching RW-103 (unpaid) -> unpaid
    const rDirectUnpaid = await fetch(`${base}/api/whatsapp/send-direct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        customer_phone: '22246001122',
        customer_name: 'سيدي',
        invoice_data: {
          invoice_number: 'RW-103',
          total: 1200,
          is_draft: false
        }
      })
    }).then(r => r.json());
    assert.equal(rDirectUnpaid.ok, true);
    assert.equal(rDirectUnpaid.invoice_payment_status, 'unpaid');
    assert.equal(rDirectUnpaid.invoice_db_verified, true);
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('v49 Section 6: Auto vs Manual mark-paid toggle (config persistence, Manual mode keeps invoice unpaid & alerts owner, Auto mode records Bankily payment & sends PAID invoice)', async () => {
  const wsId = 'ws-v49-sec6';
  const prevSecret = process.env.META_APP_SECRET;
  const prevEnc = process.env.WHATSAPP_ENCRYPTION_KEY;
  const prevAiKey = process.env.AI_API_KEY;
  process.env.META_APP_SECRET = META_SECRET;
  process.env.WHATSAPP_ENCRYPTION_KEY = SECRET;
  process.env.AI_API_KEY = 'AIzaSyTestKeyForRawajV49Section6Tests000';

  const wsRow = {
    id: wsId,
    name: 'متجر الأناقة',
    plan: 'pro',
    active: true,
    transfer_accounts: { bankily: '22227690914' }
  };
  const cfgRow = {
    workspace_id: wsId,
    phone_number_id: '998877665544',
    access_token_enc: encryptToken('EAAB-test-token-for-v49-section6-tests', SECRET),
    shop_enabled: true,
    admin_enabled: true,
    auto_issue: true,
    qr_anti_ban: true,
    auto_mark_paid: true
  };
  const clientsTable = [{ id: 'cli-205', workspace_id: wsId, whatsapp: '22236112233', name: 'أمينة' }];
  const invoicesTable = [
    {
      id: 'inv-205',
      workspace_id: wsId,
      client_id: 'cli-205',
      number: 'RW-205',
      is_draft: false,
      due_date: '2027-01-02',
      created_at: '2026-12-30T10:00:00Z',
      invoice_items: [{ service_id: null, description: 'حقيبة جلد', unit_price: 450 }]
    }
  ];
  const invoiceItemsTable = [{ id: 'it-205', workspace_id: wsId, invoice_id: 'inv-205', description: 'حقيبة جلد', unit_price: 450 }];
  const paymentsTable = [];
  const messagesTable = [];

  function makeSec6Sb() {
    const tables = {
      workspaces: [wsRow],
      whatsapp_configs: [cfgRow],
      clients: clientsTable,
      invoices: invoicesTable,
      invoice_items: invoiceItemsTable,
      payments: paymentsTable,
      whatsapp_messages: messagesTable,
      services_or_pages: [{ id: 'svc-1', workspace_id: wsId, name: 'حقيبة جلد', default_price: 450, category: 'منتجات' }]
    };
    return {
      from(table) {
        const filters = [];
        const q = {
          select() { return q; },
          eq(col, val) { filters.push([col, val]); return q; },
          gte() { return q; },
          order() { return q; },
          limit() { return q; },
          _run() {
            return (tables[table] || []).filter(r => filters.every(([c, v]) => r[c] === v));
          },
          async maybeSingle() {
            const rows = q._run();
            return { data: rows[0] || null, error: null };
          },
          async single() {
            const rows = q._run();
            return { data: rows[0] || null, error: rows[0] ? null : { message: 'not found' } };
          },
          update(patch) {
            return {
              eq: async () => {
                if (table === 'workspaces' && patch.transfer_accounts) {
                  wsRow.transfer_accounts = patch.transfer_accounts;
                }
                return { data: null, error: null };
              }
            };
          },
          async upsert(patch) {
            if (table === 'whatsapp_configs') Object.assign(cfgRow, patch);
            return { data: cfgRow, error: null };
          },
          async insert(row) {
            if (tables[table]) tables[table].push(row);
            return { data: row, error: null };
          },
          then(resolve) {
            const rows = q._run();
            return resolve({ data: rows, count: rows.length, error: null });
          }
        };
        return q;
      }
    };
  }

  const metaCalls = [];
  const tinyJpg = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 240, g: 240, b: 240 } }
  }).jpeg().toBuffer();

  const mockSb = makeSec6Sb();
  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u-s6' }, isAdmin: false, userSb: mockSb }),
    todayDateFn: () => '2026-12-30',
    metaMediaDownloader: async () => ({ buffer: tinyJpg, mimeType: 'image/jpeg' }),
    metaSender: async (call) => {
      metaCalls.push(call);
      return { ok: true };
    },
    waAiCaller: async () => JSON.stringify({
      reply: 'استلمت الإيصال',
      items: [],
      bankily_receipt: {
        is_bankily_receipt: true,
        amount: 450,
        reference: 'BNK-205-OK',
        date: '2026-12-30',
        sender: '22236112233',
        recipient: '22227690914'
      }
    })
  });

  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // 1. Default auto_mark_paid is true; toggle to false via /api/whatsapp/config and verify via /api/whatsapp/training
    const tInit = await fetch(`${base}/api/whatsapp/training?workspace_id=${wsId}`).then(r => r.json());
    assert.equal(tInit.auto_mark_paid, true, 'Default auto_mark_paid must be true');

    const setManual = await fetch(`${base}/api/whatsapp/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: wsId, auto_mark_paid: false, auto_mark_paid_only: true })
    }).then(r => r.json());
    assert.equal(setManual.ok, true);
    assert.equal(setManual.auto_mark_paid, false);
    assert.equal(cfgRow.auto_mark_paid, false);
    assert.equal(wsRow.transfer_accounts._wa_auto_mark_paid, false);

    const tManual = await fetch(`${base}/api/whatsapp/training?workspace_id=${wsId}`).then(r => r.json());
    assert.equal(tManual.auto_mark_paid, false);

    // 2. Manual Mode (auto_mark_paid: false): Bankily receipt via Meta Webhook -> NO payment inserted, NO PAID invoice sent, owner alert saved!
    const sendBankilyWebhook = async (msgId) => {
      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{
          changes: [{
            value: {
              metadata: { phone_number_id: '998877665544' },
              contacts: [{ wa_id: '22236112233', profile: { name: 'أمينة' } }],
              messages: [{
                id: msgId,
                from: '22236112233',
                type: 'image',
                image: { id: `media-${msgId}`, mime_type: 'image/jpeg', caption: 'هذا إيصال بانكيلي' }
              }]
            }
          }]
        }]
      });
      const sig = 'sha256=' + crypto.createHmac('sha256', META_SECRET).update(payload).digest('hex');
      const r = await fetch(`${base}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
        body: payload
      });
      assert.equal(r.status, 200);
    };

    await sendBankilyWebhook('wamid-manual-1');
    assert.equal(paymentsTable.length, 0, 'Manual mode MUST NOT insert a payment row');
    assert.equal(metaCalls.filter(c => c.kind === 'media').length, 0, 'Manual mode MUST NOT send a PAID invoice image');
    assert.equal(metaCalls.length, 1);
    assert.ok(String(metaCalls[0].body || '').includes('بانتظار تأكيد صاحب المحل'), 'Manual mode must politely inform customer owner will confirm');
    const manualAlert = (wsRow.transfer_accounts._wa_alerts || []).find(a => a.type === 'bankily_manual_confirm');
    assert.ok(manualAlert, 'Manual mode must save a bankily_manual_confirm owner alert');
    assert.equal(manualAlert.invoice_number, 'RW-205');

    // Simulate in Manual mode also returns manual_confirm_pending with no paid image
    const simManual = await fetch(`${base}/api/whatsapp/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        customer_phone: '22236112233',
        customer_name: 'أمينة',
        message: 'إيصال بانكيلي',
        create_order: true
      })
    }).then(r => r.json());
    assert.equal(simManual.bankily_outcome, 'manual_confirm_pending');
    assert.equal(simManual.auto_mark_paid, false);
    assert.equal(simManual.invoice_png_data_url, null);

    // 3. Switch back to Automatic Mode (auto_mark_paid: true) via /api/whatsapp/config
    const setAuto = await fetch(`${base}/api/whatsapp/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: wsId, auto_mark_paid: true, auto_mark_paid_only: true })
    }).then(r => r.json());
    assert.equal(setAuto.ok, true);
    assert.equal(setAuto.auto_mark_paid, true);

    // 4. Automatic Mode: Bankily receipt via Meta Webhook -> inserts payment in DB + sends PAID invoice image!
    metaCalls.length = 0;
    await sendBankilyWebhook('wamid-auto-2');
    assert.equal(paymentsTable.length, 1, 'Auto mode MUST insert Bankily payment into payments table');
    assert.equal(paymentsTable[0].invoice_id, 'inv-205');
    assert.equal(paymentsTable[0].method, 'bankily');
    assert.equal(paymentsTable[0].amount, 450);
    assert.equal(paymentsTable[0].reference, 'BNK-205-OK');
    assert.equal(paymentsTable[0].paid_at, '2026-12-30');
    const mediaSend = metaCalls.find(c => c.kind === 'media' && c.mediaType === 'image');
    assert.ok(mediaSend, 'Auto mode MUST send PAID invoice image via WhatsApp');
    assert.ok(String(mediaSend.caption || '').includes('تم استلام الدفع'), 'Auto mode reply must confirm payment received');

    // 5. Sending RW-205 afterwards via /api/whatsapp/send-invoice resolves PAID + Bankily · 2026-12-30 from DB!
    const rAfterPaid = await fetch(`${base}/api/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: wsId,
        invoice_number: 'RW-205',
        customer_name: 'أمينة',
        customer_phone: '22236112233',
        total: 450,
        format: 'image',
        send_to_whatsapp: false
      })
    }).then(r => r.json());
    assert.equal(rAfterPaid.payment_status, 'paid');
    assert.equal(rAfterPaid.payment_ref, 'Bankily · 2026-12-30');
    assert.equal(rAfterPaid.db_verified, true);
  } finally {
    process.env.META_APP_SECRET = prevSecret;
    process.env.WHATSAPP_ENCRYPTION_KEY = prevEnc;
    if (prevAiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = prevAiKey;
    await new Promise(resolve => srv.close(resolve));
  }
});

test('v51 Pre-Launch Hardening & UX Guard: strict CORS, security headers, rate limiter, AI fair-use cap, webhook msg.id dedup, SQL migration, and Admin XSS regression guard', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const prevSecret = process.env.META_APP_SECRET;
  const prevEnc = process.env.WHATSAPP_ENCRYPTION_KEY;
  const prevAiKey = process.env.AI_API_KEY;
  process.env.META_APP_SECRET = META_SECRET;
  process.env.WHATSAPP_ENCRYPTION_KEY = SECRET;
  process.env.AI_API_KEY = 'AIzaSyTestKeyForRawajV51HardeningTests00';

  const wsId = 'ws-v51-hardening';
  const wsRow = { id: wsId, name: 'متجر الحوض الغربي', plan: 'pro', active: true, transfer_accounts: {} };
  const cfgRow = {
    workspace_id: wsId,
    phone_number_id: '7766554433',
    access_token_enc: encryptToken('EAAG-v51-test-token-000111222', SECRET),
    admin_enabled: true,
    shop_enabled: true,
    auto_issue: false
  };
  let webhookSendCount = 0;

  const mockSb = {
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        gte() { return q; },
        order() { return q; },
        limit() { return q; },
        async maybeSingle() {
          if (table === 'workspaces') return { data: wsRow, error: null };
          if (table === 'whatsapp_configs') return { data: cfgRow, error: null };
          return { data: null, error: null };
        },
        async single() {
          if (table === 'workspaces') return { data: wsRow, error: null };
          if (table === 'whatsapp_configs') return { data: cfgRow, error: null };
          return { data: null, error: null };
        },
        async insert(row) { return { data: row, error: null }; },
        update() { return { eq: async () => ({ data: null, error: null }) }; },
        then(resolve) { return resolve({ data: [], count: 0, error: null }); }
      };
      return q;
    }
  };

  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u-v51' }, isAdmin: false, userSb: mockSb }),
    rateLimitOverrides: { register: { max: 2, windowMs: 60000 } },
    aiMonthlyCaps: { invoice: 2, inventory: 2, train: 2 },
    invoiceAiCaller: async () => JSON.stringify({ text: 'فواتيرك منظمة ✓', actions: [] }),
    metaSender: async () => { webhookSendCount += 1; return { ok: true }; },
    waAiCaller: async () => JSON.stringify({ reply: 'أهلاً بك في متجر الحوض الغربي!', order: null })
  });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 1. Strict CORS rejects attacker subdomains & allows official Rawaj origins + security headers present
    const evilCors = await fetch(`${base}/health`, { headers: { Origin: 'https://evil-attacker.github.io' } });
    assert.equal(evilCors.headers.get('access-control-allow-origin'), null, 'Attacker github.io origin MUST be rejected');
    assert.equal(evilCors.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(evilCors.headers.get('x-frame-options'), 'DENY');
    assert.equal(evilCors.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    const evilRender = await fetch(`${base}/health`, { headers: { Origin: 'https://evil-clone.onrender.com' } });
    assert.equal(evilRender.headers.get('access-control-allow-origin'), null, 'Foreign onrender.com origin MUST be rejected');

    const okRender = await fetch(`${base}/health`, { headers: { Origin: 'https://rawaj-app.onrender.com', 'x-forwarded-proto': 'https' } });
    assert.equal(okRender.headers.get('access-control-allow-origin'), 'https://rawaj-app.onrender.com');
    assert.ok(String(okRender.headers.get('strict-transport-security') || '').includes('max-age=31536000'));

    // 2. Per-IP Rate Limiter blocks 3rd register request cleanly with 429
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${base}/api/auth/whatsapp/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ shop_name: '', whatsapp: '123', password: '1' })
      });
      assert.equal(r.status, 400);
    }
    const rBlocked = await fetch(`${base}/api/auth/whatsapp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shop_name: 'متجر', whatsapp: '46123456', password: '123456' })
    });
    assert.equal(rBlocked.status, 429, 'Rate limiter must enforce 429 on burst attempts');

    // 3. Per-workspace monthly AI fair-use cap blocks 3rd invoice-agent call cleanly with 429
    for (let i = 0; i < 2; i++) {
      const aiOk = await fetch(`${base}/api/invoice-agent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspace_id: wsId, messages: [{ role: 'user', content: 'مرحبا' }], context: {} })
      });
      assert.equal(aiOk.status, 200);
    }
    const aiCap = await fetch(`${base}/api/invoice-agent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: wsId, messages: [{ role: 'user', content: 'مرحبا' }], context: {} })
    });
    assert.equal(aiCap.status, 429, 'Monthly AI fair-use cap must return 429 after reaching limit');

    // 4. Meta Webhook deduplicates duplicate msg.id retries
    const whPayload = JSON.stringify({
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '7766554433' },
            contacts: [{ wa_id: '22236110099', profile: { name: 'محمد' } }],
            messages: [{ id: 'wamid-v51-dedup-1', from: '22236110099', type: 'text', text: { body: 'السلام عليكم' } }]
          }
        }]
      }]
    });
    const sig = 'sha256=' + crypto.createHmac('sha256', META_SECRET).update(whPayload).digest('hex');
    const wh1 = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
      body: whPayload
    });
    const wh2 = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
      body: whPayload
    });
    assert.equal(wh1.status, 200);
    assert.equal(wh2.status, 200);
    assert.equal(webhookSendCount, 1, 'Duplicate Meta webhook msg.id MUST be processed exactly once');

    // 5. Static security & migration regression guards
    const settingsSrc = await fs.readFile(path.resolve('js/views/settings.js'), 'utf8');
    assert.ok(!settingsSrc.includes("email:'${esc(safeEmail)}'"), 'settings.js resetForm must NOT interpolate email into inline onsubmit JS');
    assert.ok(settingsSrc.includes('adminResetSubmit(event,'), 'settings.js resetForm must use index-based adminResetSubmit');
    assert.ok(settingsSrc.includes("!String(k).startsWith('_')"), 'exportBackup must strip underscore-prefixed private keys');

    const sqlSrc = await fs.readFile(path.resolve('supabase/whatsapp_agent.sql'), 'utf8');
    const alterIdx = sqlSrc.indexOf('alter table public.whatsapp_messages add column if not exists customer_phone');
    const createIdx = sqlSrc.indexOf('create index if not exists idx_wa_msg_ws_phone_date');
    assert.ok(alterIdx > 0 && createIdx > alterIdx, 'whatsapp_agent.sql must add missing whatsapp_messages columns BEFORE creating indexes');

    const plansSrc = await fs.readFile(path.resolve('js/plans.js'), 'utf8');
    assert.ok(plansSrc.includes('hasActiveStartedTrial'), 'plans.js must gate Basic resource limits on started trial (closing infinite-free bypass)');
  } finally {
    process.env.META_APP_SECRET = prevSecret;
    process.env.WHATSAPP_ENCRYPTION_KEY = prevEnc;
    if (prevAiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = prevAiKey;
    await new Promise(resolve => srv.close(resolve));
  }
});

test('v52 Starter Tier (600 MRU / 6,000 MRU, No AI) + Admin Set-Plan + Simplified Arabic Terms + Dark Mode Badge Guard', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const prevAiKey = process.env.AI_API_KEY;
  process.env.AI_API_KEY = 'AIzaSyTestKeyForRawajV52StarterTierTests0';

  // 1. Unit assertions on evaluateTrial & isStarterWorkspace
  const starterWs = { id: 'ws-v52-starter', name: 'متجر العيون', plan: 'basic', active: true, transfer_accounts: { _plan_tier: 'starter' } };
  const proWs = { id: 'ws-v52-pro', name: 'متجر النور', plan: 'pro', active: true, transfer_accounts: {} };
  const basicWs = { id: 'ws-v52-basic', name: 'متجر جديد', plan: 'basic', active: true, transfer_accounts: {} };

  assert.equal(isStarterWorkspace(starterWs, false), true);
  assert.equal(isStarterWorkspace(proWs, false), false);
  assert.equal(isStarterWorkspace(starterWs, true), false, 'Admin overrides Starter AI block');

  const stEval = evaluateTrial(starterWs, false);
  assert.equal(stEval.isStarter, true);
  assert.equal(stEval.expired, true);
  assert.equal(stEval.active, false);

  const basicEval = evaluateTrial(basicWs, false);
  assert.equal(basicEval.isStarter, false);
  assert.equal(basicEval.active, true);

  // 2. End-to-end API assertions: Starter gets 403 with STARTER_NO_AI_MSG on all AI & WhatsApp routes; /api/billing/submit saves tier; /api/admin/set-plan toggles 3 tiers cleanly
  const wsStore = new Map([
    [starterWs.id, { ...starterWs, transfer_accounts: { ...starterWs.transfer_accounts } }],
    [proWs.id, { ...proWs, transfer_accounts: {} }]
  ]);
  let mockIsAdmin = false;

  const mockSb = {
    from(table) {
      let targetId = '';
      const q = {
        select() { return q; },
        eq(col, val) { if (col === 'id' || col === 'workspace_id') targetId = val; return q; },
        gte() { return q; },
        order() { return q; },
        limit() { return q; },
        async maybeSingle() {
          if (table === 'workspaces') return { data: wsStore.get(targetId) || null, error: null };
          return { data: null, error: null };
        },
        async single() {
          if (table === 'workspaces') return { data: wsStore.get(targetId) || null, error: null };
          return { data: null, error: null };
        },
        update(patch) {
          return {
            eq: async (_c, id) => {
              if (table === 'workspaces') {
                const cur = wsStore.get(id);
                if (cur) Object.assign(cur, patch);
              }
              return { data: null, error: null };
            }
          };
        },
        then(resolve) { return resolve({ data: [], count: 0, error: null }); }
      };
      return q;
    }
  };

  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u-v52' }, isAdmin: mockIsAdmin, userSb: mockSb }),
    invoiceAiCaller: async () => JSON.stringify({ text: 'رد تجريبي ✓', actions: [] }),
    inventoryAiCaller: async () => JSON.stringify({ text: 'رد المخزون ✓', actions: [] })
  });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 2a. Starter account is blocked with 403 + STARTER_NO_AI_MSG on all AI & WhatsApp routes
    const blockedCalls = [
      ['/api/invoice-agent', { workspace_id: starterWs.id, messages: [{ role: 'user', content: 'مرحبا' }], context: {} }],
      ['/api/inventory-agent', { workspace_id: starterWs.id, message: 'كم منتج عندي؟', context: {} }],
      ['/api/whatsapp/qr/start', { workspace_id: starterWs.id }],
      ['/api/whatsapp/train', { workspace_id: starterWs.id, message: 'سعر الشاحن 800' }],
      ['/api/whatsapp/send-invoice', { workspace_id: starterWs.id, invoice_number: 'RW-101', total: 500 }]
    ];
    for (const [ep, body] of blockedCalls) {
      const r = await fetch(`${base}${ep}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      const j = await r.json();
      assert.equal(r.status, 403, `${ep} must reject Starter tier with 403`);
      assert.equal(j.error, STARTER_NO_AI_MSG, `${ep} must return exact Starter no-AI upgrade message`);
    }

    // 2b. Pro account succeeds on AI route
    const proAi = await fetch(`${base}/api/invoice-agent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: proWs.id, messages: [{ role: 'user', content: 'مرحبا' }], context: {} })
    });
    assert.equal(proAi.status, 200);

    // 2c. /api/billing/submit persists tier='starter' cleanly
    const billRes = await fetch(`${base}/api/billing/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace_id: starterWs.id,
        tier: 'starter',
        cycle: 'annual',
        method: 'Bankily',
        ref: 'BK-6000-TEST',
        phone: '46123456',
        amount: '6,000 أوقية (سنوي — شهران مجاناً)'
      })
    });
    assert.equal(billRes.status, 200);
    const billJson = await billRes.json();
    assert.equal(billJson.tier, 'starter');
    assert.equal(wsStore.get(starterWs.id).transfer_accounts._pro_payment_request.tier, 'starter');

    // 2d. /api/admin/set-plan blocks non-admin with 403, then allows Admin to switch starter -> pro -> basic -> starter
    mockIsAdmin = false;
    const nonAdm = await fetch(`${base}/api/admin/set-plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: starterWs.id, tier: 'pro' })
    });
    assert.equal(nonAdm.status, 403);

    mockIsAdmin = true;
    const toPro = await fetch(`${base}/api/admin/set-plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: starterWs.id, tier: 'pro' })
    });
    assert.equal(toPro.status, 200);
    assert.equal(wsStore.get(starterWs.id).plan, 'pro');
    assert.equal(wsStore.get(starterWs.id).transfer_accounts._plan_tier, undefined);

    const toStarter = await fetch(`${base}/api/admin/set-plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: starterWs.id, tier: 'starter' })
    });
    assert.equal(toStarter.status, 200);
    assert.equal(wsStore.get(starterWs.id).plan, 'basic', 'Starter stores safely under plan=basic without DB constraint break');
    assert.equal(wsStore.get(starterWs.id).transfer_accounts._plan_tier, 'starter');
    assert.equal(wsStore.get(starterWs.id).transfer_accounts._trial_revoked, true);

    // 3. Static regression checks for v52 simplified Arabic merchant terms, 3-tier UI, and Dark Mode badge contrast
    const i18nSrc = await fs.readFile(path.resolve('js/i18n.js'), 'utf8');
    assert.ok(i18nSrc.includes("btn_collect: 'تسجيل دفع'"), 'i18n.js must replace تحصيل with تسجيل دفع');
    assert.ok(i18nSrc.includes("filter_pending: 'دين'"), 'i18n.js must replace معلقة filter with دين');
    assert.ok(i18nSrc.includes("status_unpaid: 'دين'"), 'i18n.js must replace معلقة status with دين');
    assert.ok(i18nSrc.includes("btn_issue: 'تأكيد'"), 'i18n.js must replace اعتماد with تأكيد');
    assert.ok(i18nSrc.includes("pay_state_paid: 'مدفوعة'"), 'New invoice status button must say مدفوعة');
    assert.ok(i18nSrc.includes("pay_state_partial: 'دفع جزئي'"), 'New invoice status button must say دفع جزئي');
    assert.ok(i18nSrc.includes("pay_state_unpaid: 'دين'"), 'New invoice status button must say دين');

    const plansSrc = await fs.readFile(path.resolve('js/plans.js'), 'utf8');
    assert.ok(plansSrc.includes('باقة التاجر'), 'plans.js must include باقة التاجر');
    assert.ok(plansSrc.includes('600 أوقية / شهر'), 'plans.js must include 600 MRU monthly price');
    assert.ok(plansSrc.includes('6,000 أوقية / سنة'), 'plans.js must include 6,000 MRU annual price');
    assert.ok(plansSrc.includes('export function requireStarter'), 'plans.js must export requireStarter');

    const cssSrc = await fs.readFile(path.resolve('css/styles.css'), 'utf8');
    assert.ok(cssSrc.includes(':root[data-theme="dark"] .tag.unpaid'), 'styles.css must fix Dark Mode contrast for .tag.unpaid');
    assert.ok(cssSrc.includes('.starter-pill'), 'styles.css must style .starter-pill');
  } finally {
    if (prevAiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = prevAiKey;
    await new Promise(resolve => srv.close(resolve));
  }
});

test('v53: terminology rename (بيع سريع / زبون / الزبناء), DB-lock transfer_accounts guard, /api/trial/start, and mobile/dark-mode fixes', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');

  // 1. Unit test mergePreservingLockedTransferKeys against DB-locked plan/trial keys
  assert.ok(Array.isArray(LOCKED_TRANSFER_ACCOUNT_KEYS) && LOCKED_TRANSFER_ACCOUNT_KEYS.includes('_plan_tier'));
  assert.ok(LOCKED_TRANSFER_ACCOUNT_KEYS.includes('_trial_started_at'));
  const freshLocked = {
    bankily: '46111111',
    _plan_tier: 'starter',
    _trial_started_at: '2026-12-01T00:00:00.000Z',
    _trial_days: 30,
    _trial_revoked: true,
    _pro_expires_at: '2027-01-01T00:00:00.000Z',
    _pro_payment_request: { ref: 'BK-999' }
  };
  const merged = mergePreservingLockedTransferKeys(freshLocked, {
    bankily: '46999999',
    sedad: '36123456',
    _owner_name: 'محمد سالم',
    _plan_tier: 'pro',
    _trial_revoked: false,
    _trial_days: 999,
    _signup_source: 'tampered'
  });
  assert.equal(merged.bankily, '46999999', 'Merchant editable keys must update');
  assert.equal(merged.sedad, '36123456', 'Merchant editable keys must be added');
  assert.equal(merged._owner_name, 'محمد سالم', 'Owner profile metadata must update');
  assert.equal(merged._plan_tier, 'starter', 'Locked _plan_tier must preserve server value');
  assert.equal(merged._trial_revoked, true, 'Locked _trial_revoked must preserve server value');
  assert.equal(merged._trial_days, 30, 'Locked _trial_days must preserve server value');
  assert.equal(merged._trial_started_at, '2026-12-01T00:00:00.000Z');
  assert.equal(merged._pro_expires_at, '2027-01-01T00:00:00.000Z');
  assert.deepEqual(merged._pro_payment_request, { ref: 'BK-999' });
  assert.equal(merged._signup_source, undefined, 'Locked keys absent on server must not be injected by client');

  // 2. Test POST /api/trial/start server endpoint across Basic, idempotent Basic, Starter, Revoked, and Pro workspaces
  const basicWs = { id: 'ws-v53-basic', name: 'متجر أساسي', plan: 'basic', active: true, transfer_accounts: { bankily: '46000001' } };
  const starterWs = { id: 'ws-v53-starter', name: 'متجر تاجر', plan: 'basic', active: true, transfer_accounts: { _plan_tier: 'starter', _trial_revoked: true } };
  const revokedWs = { id: 'ws-v53-revoked', name: 'متجر منتهي', plan: 'basic', active: true, transfer_accounts: { _trial_revoked: true } };
  const proWs = { id: 'ws-v53-pro', name: 'متجر برو', plan: 'pro', active: true, transfer_accounts: {} };
  const wsStore = new Map([[basicWs.id, basicWs], [starterWs.id, starterWs], [revokedWs.id, revokedWs], [proWs.id, proWs]]);

  const mockSb = {
    from(table) {
      let targetId = null;
      const q = {
        select() { return q; },
        eq(_c, v) { targetId = v; return q; },
        async single() {
          if (table === 'workspaces') return { data: wsStore.get(targetId) || null, error: null };
          return { data: null, error: null };
        },
        async maybeSingle() {
          return q.single();
        },
        update(patch) {
          return {
            eq: async (_c, id) => {
              if (table === 'workspaces') {
                const cur = wsStore.get(id);
                if (cur) Object.assign(cur, patch);
              }
              return { data: null, error: null };
            }
          };
        }
      };
      return q;
    }
  };

  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u-v53' }, isAdmin: false, userSb: mockSb })
  });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // 2a. Basic account starts 30-day trial via server endpoint
    const r1 = await fetch(`${base}/api/trial/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: basicWs.id })
    });
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.ok, true);
    assert.equal(j1.plan, 'basic');
    assert.equal(j1.trial_days, 30);
    assert.ok(typeof j1.trial_started_at === 'string' && j1.trial_started_at.length > 10);
    assert.equal(wsStore.get(basicWs.id).transfer_accounts._trial_started_at, j1.trial_started_at);

    // 2b. Second call is idempotent (preserves original _trial_started_at)
    const r2 = await fetch(`${base}/api/trial/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: basicWs.id })
    });
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.trial_started_at, j1.trial_started_at);

    // 2c. Starter account returns 403 with STARTER_NO_AI_MSG
    const rStarter = await fetch(`${base}/api/trial/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: starterWs.id })
    });
    assert.equal(rStarter.status, 403);
    assert.equal((await rStarter.json()).error, STARTER_NO_AI_MSG);

    // 2d. Revoked trial returns 403
    const rRevoked = await fetch(`${base}/api/trial/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: revokedWs.id })
    });
    assert.equal(rRevoked.status, 403);

    // 2e. Pro account returns plan='pro' and trial_started_at=null
    const rPro = await fetch(`${base}/api/trial/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: proWs.id })
    });
    assert.equal(rPro.status, 200);
    const jPro = await rPro.json();
    assert.equal(jPro.ok, true);
    assert.equal(jPro.plan, 'pro');
    assert.equal(jPro.trial_started_at, null);

    // 3. Invoice SVG renders الزبون and فاتورة مؤكدة (never العميل / فاتورة معتمدة)
    const svg = buildInvoiceSvg({
      shopName: 'متجر السلام',
      invoiceNumber: 'RW-503',
      date: '2027-01-02',
      items: [{ description: 'شاحن أصلي', unit_price: 500 }],
      total: 500,
      isDraft: false
    });
    assert.ok(svg.includes('الزبون'), 'Invoice SVG must use الزبون');
    assert.ok(svg.includes('زبون واتساب'), 'Default invoice SVG customer fallback must be زبون واتساب');
    assert.ok(svg.includes('فاتورة مؤكدة'), 'Confirmed invoice SVG badge must use فاتورة مؤكدة');
    assert.ok(!svg.includes('العميل'), 'Invoice SVG must not contain العميل');

    // 4. Static terminology guard across all user-facing source files (ZERO visible كاشير/عميل/العملاء)
    const filesToCheck = [
      'index.html',
      'manifest.webmanifest',
      'js/i18n.js',
      'js/plans.js',
      'js/app.js',
      'js/state.js',
      'js/views/dashboard.js',
      'js/views/clients.js',
      'js/views/invoices.js',
      'js/views/pos.js',
      'js/views/reports.js',
      'js/views/services.js',
      'js/views/assistant.js',
      'js/views/settings.js',
      'js/views/whatsapp.js',
      'lib/invoice-render.js',
      'lib/invoice-ai.js',
      'lib/whatsapp-ai.js',
      'lib/whatsapp-qr.js',
      'server.js'
    ];
    const forbiddenRe = /كاشير|عميل|عملاء|عملائ|عملاؤ/;
    for (const rel of filesToCheck) {
      const lines = (await fs.readFile(path.resolve(rel), 'utf8')).split('\n');
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        if (!forbiddenRe.test(line)) continue;
        const isAllowedCompat =
          (rel === 'js/views/pos.js' && line.includes("'زبون نقدي' || c[0] === 'عميل نقدي'")) ||
          ((rel === 'lib/whatsapp-ai.js' || rel === 'js/views/whatsapp.js') && line.includes('(?:\\s+الزبون|\\s+العميل)?'));
        assert.ok(isAllowedCompat, `Unexpected old Arabic term in ${rel}:${idx + 1}: ${line.trim()}`);
      }
    }

    // 5. Verify v54 version bumps, DB-lock client guards, and mobile/Dark Mode CSS polish
    const utilsSrc = await fs.readFile(path.resolve('js/utils.js'), 'utf8');
    assert.ok(utilsSrc.includes("APP_VERSION = 'v54'"), 'js/utils.js must declare v54');
    const swSrc = await fs.readFile(path.resolve('sw.js'), 'utf8');
    assert.ok(swSrc.includes("CACHE = 'rawaj-v54'"), 'sw.js must bump cache to rawaj-v54');
    const plansSrc = await fs.readFile(path.resolve('js/plans.js'), 'utf8');
    assert.ok(plansSrc.includes("/api/trial/start"), 'plans.js must use /api/trial/start');
    assert.ok(!plansSrc.includes(".from('workspaces').update"), 'plans.js must not directly update workspaces table');
    const cssSrc = await fs.readFile(path.resolve('css/styles.css'), 'utf8');
    assert.ok(cssSrc.includes('.pri-val'), 'styles.css must define .pri-val');
    assert.ok(cssSrc.includes(':root[data-theme="dark"] .link-btn'), 'styles.css must fix Dark Mode .link-btn');
    assert.ok(cssSrc.includes(':root[data-theme="dark"] .seg-tabs button.on'), 'styles.css must fix Dark Mode .seg-tabs button.on');
    assert.ok(cssSrc.includes('.grid.grid-2'), 'styles.css must stack .grid.grid-2 on mobile');
    assert.ok(cssSrc.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'), 'styles.css must render .tools-strip as 2-col grid on mobile');
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('v54: free backup/restore & CSV import, offline stock sync, NIF/RC, POS barcode/search, thermal 58/80mm print, cashbox audit & multi-wallet AI receipt verifier', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');

  // 1. Unit-test verifyMobileMoneyReceipt across Bankily, Sedad, and Masrvi
  const today = '2027-01-02';
  const shopAccounts = { bankily: '27690914', sedad: '36112233', masrvi: '46998877' };
  const okSedad = verifyMobileMoneyReceipt({
    receipt: { is_receipt: true, method: 'Sedad', amount: 1500, reference: 'SD-994411', date: today, recipient: '+222 36 11 22 33' },
    shopAccounts,
    expectedAmount: 1500,
    existingRefs: ['SD-000001'],
    todayDate: today
  });
  assert.equal(okSedad.ok, true);
  assert.equal(okSedad.status, 'valid_full');
  assert.equal(okSedad.method, 'sedad');
  assert.equal(okSedad.amount, 1500);

  const partialMasrvi = verifyMobileMoneyReceipt({
    receipt: { is_receipt: true, method: 'Masrvi', amount: 600, reference: 'MS-778899', date: today, recipient: '46998877' },
    shopAccounts,
    expectedAmount: 1000,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(partialMasrvi.ok, true);
  assert.equal(partialMasrvi.status, 'valid_partial');
  assert.equal(partialMasrvi.method, 'masrvi');

  const dupBankily = verifyMobileMoneyReceipt({
    receipt: { is_receipt: true, method: 'Bankily', amount: 1000, reference: 'BK-55555', date: today, recipient: '27690914' },
    shopAccounts,
    expectedAmount: 1000,
    existingRefs: ['bk-55555'],
    todayDate: today
  });
  assert.equal(dupBankily.ok, false);
  assert.equal(dupBankily.status, 'rejected');
  assert.ok(dupBankily.reasons.includes('duplicate_ref'));

  const wrongRecip = verifyMobileMoneyReceipt({
    receipt: { is_receipt: true, method: 'Bankily', amount: 1000, reference: 'BK-88888', date: today, recipient: '44001122' },
    shopAccounts,
    expectedAmount: 1000,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(wrongRecip.ok, false);
  assert.ok(wrongRecip.reasons.includes('wrong_recipient'));

  const stale = verifyMobileMoneyReceipt({
    receipt: { is_receipt: true, method: 'Bankily', amount: 1000, reference: 'BK-77777', date: '2026-12-25', recipient: '27690914' },
    shopAccounts,
    expectedAmount: 1000,
    existingRefs: [],
    todayDate: today
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 'warning');
  assert.ok(stale.reasons.includes('stale_date'));

  // 2. Test POST /api/payments/verify-receipt endpoint (Pro success, duplicate DB ref reject, Starter 403)
  const proWs = { id: 'ws-v54-pro', name: 'متجر رواج', plan: 'pro', active: true, transfer_accounts: { bankily: '27690914', sedad: '36112233', masrvi: '46998877' } };
  const starterWs = { id: 'ws-v54-starter', name: 'متجر تاجر', plan: 'basic', active: true, transfer_accounts: { _plan_tier: 'starter', _trial_revoked: true } };
  const wsMap = new Map([[proWs.id, proWs], [starterWs.id, starterWs]]);
  const payRows = [{ reference: 'BK-OLD-111' }];
  let nextReceiptPayload = { is_receipt: true, method: 'sedad', amount: 1500, reference: 'SD-NEW-222', date: today, recipient: '36112233' };

  const mockSb = {
    from(table) {
      let tid = null;
      const q = {
        select() { return q; },
        eq(_c, v) { tid = v; return q; },
        order() { return q; },
        limit() { return q; },
        async single() {
          if (table === 'workspaces') return { data: wsMap.get(tid) || null, error: null };
          return { data: null, error: null };
        },
        async maybeSingle() { return q.single(); },
        then(resolve) {
          if (table === 'payments') return resolve({ data: payRows, error: null });
          return resolve({ data: [], error: null });
        }
      };
      return q;
    }
  };

  const tinyPng = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  const tinyB64 = tinyPng.toString('base64');

  const app = createApp({
    serviceSupabaseFactory: () => mockSb,
    authOverride: async () => ({ user: { id: 'u-v54' }, isAdmin: false, userSb: mockSb }),
    todayDateFn: () => today,
    receiptAiCaller: async () => JSON.stringify(nextReceiptPayload)
  });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // 2a. Valid Sedad receipt on Pro
    const rOk = await fetch(`${base}/api/payments/verify-receipt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: proWs.id, image_base64: tinyB64, image_mime: 'image/png', expected_amount: 1500, method_hint: 'sedad' })
    });
    assert.equal(rOk.status, 200);
    const jOk = await rOk.json();
    assert.equal(jOk.ok, true);
    assert.equal(jOk.verification.ok, true);
    assert.equal(jOk.verification.method, 'sedad');
    assert.equal(jOk.verification.reference, 'SD-NEW-222');

    // 2b. Duplicate reference from DB payments rejected
    nextReceiptPayload = { is_receipt: true, method: 'bankily', amount: 1500, reference: 'BK-OLD-111', date: today, recipient: '27690914' };
    const rDup = await fetch(`${base}/api/payments/verify-receipt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: proWs.id, image_base64: tinyB64, image_mime: 'image/png', expected_amount: 1500 })
    });
    assert.equal(rDup.status, 200);
    const jDup = await rDup.json();
    assert.equal(jDup.verification.ok, false);
    assert.equal(jDup.verification.status, 'rejected');
    assert.ok(jDup.verification.reasons.includes('duplicate_ref'));

    // 2c. Starter account blocked with 403 + STARTER_NO_AI_MSG
    const rStarter = await fetch(`${base}/api/payments/verify-receipt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspace_id: starterWs.id, image_base64: tinyB64, image_mime: 'image/png', expected_amount: 500 })
    });
    assert.equal(rStarter.status, 403);
    assert.equal((await rStarter.json()).error, STARTER_NO_AI_MSG);

    // 3. Offline stock sync test: coalesced update_inventory_meta + tempId->UUID remapping + locked key preservation
    const memStore = new Map();
    const fakeStorage = {
      getItem: k => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => { memStore.set(k, String(v)); },
      removeItem: k => { memStore.delete(k); }
    };
    const wsId = 'ws-offline-v54';
    const serverWs = {
      id: wsId,
      transfer_accounts: {
        bankily: '27690914',
        _plan_tier: 'starter',
        _trial_revoked: true,
        _inventory: { items: {}, stock_invoices: [] }
      }
    };
    const offlineDb = {
      from(tbl) {
        return {
          insert(row) {
            return {
              select() {
                return {
                  async single() {
                    if (tbl === 'services_or_pages') return { data: { id: 'uuid-prod-1' }, error: null };
                    return { data: { id: 'uuid-gen' }, error: null };
                  }
                };
              }
            };
          },
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() { return { data: serverWs, error: null }; }
                };
              }
            };
          },
          update(patch) {
            return {
              async eq() {
                Object.assign(serverWs, patch);
                return { data: null, error: null };
              }
            };
          }
        };
      }
    };
    enqueueOfflineAction(wsId, 'add_product', { tempId: 'tmp_p1', name: 'شاحن أصلي', price: 500, cost: 300, qty: 10, barcode: '6123456789012' }, fakeStorage);
    enqueueOfflineAction(wsId, 'update_inventory_meta', { inventory: { items: { tmp_p1: { cost: 300, qty: 9, minQty: 3, soldQty: 1, photo: '', barcode: '6123456789012' } }, stock_invoices: [] } }, fakeStorage);
    enqueueOfflineAction(wsId, 'update_inventory_meta', { inventory: { items: { tmp_p1: { cost: 300, qty: 7, minQty: 3, soldQty: 3, photo: '', barcode: '6123456789012' } }, stock_invoices: [{ number: 'STK-101', totalCost: 3000 }] } }, fakeStorage);
    assert.equal(getOfflineQueue(wsId, fakeStorage).length, 2, 'Consecutive update_inventory_meta actions must coalesce into 1');
    const syncRes = await syncOfflineQueue({ db: offlineDb, wsId, storage: fakeStorage });
    assert.equal(syncRes.synced, 2);
    assert.equal(syncRes.remaining, 0);
    assert.equal(serverWs.transfer_accounts._plan_tier, 'starter', 'Offline inventory sync must preserve DB-locked _plan_tier');
    assert.equal(serverWs.transfer_accounts._trial_revoked, true, 'Offline inventory sync must preserve DB-locked _trial_revoked');
    assert.equal(serverWs.transfer_accounts._inventory.items['uuid-prod-1'].qty, 7, 'Offline stock qty must sync under remapped UUID');
    assert.equal(serverWs.transfer_accounts._inventory.items['uuid-prod-1'].barcode, '6123456789012', 'Offline barcode must persist');
    assert.equal(serverWs.transfer_accounts._inventory.stock_invoices.length, 1);

    // 4. Optional NIF/RC rendered on invoice SVG when set, omitted when empty
    const svgWithTax = buildInvoiceSvg({
      shopName: 'متجر الأمل',
      invoiceNumber: 'RW-540',
      date: today,
      items: [{ description: 'حاسوب', unit_price: 25000 }],
      total: 25000,
      transferAccounts: { nif: '00668095', rc: 'RC-9988' }
    });
    assert.ok(svgWithTax.includes('NIF: 00668095'), 'Invoice SVG must render optional NIF');
    assert.ok(svgWithTax.includes('RC: RC-9988'), 'Invoice SVG must render optional RC');

    const svgNoTax = buildInvoiceSvg({
      shopName: 'متجر الأمل',
      invoiceNumber: 'RW-541',
      date: today,
      items: [{ description: 'حاسوب', unit_price: 25000 }],
      total: 25000,
      transferAccounts: {}
    });
    assert.ok(!svgNoTax.includes('NIF:'), 'Invoice SVG must omit NIF when not configured');

    // 5. Static regression guards for v54 upgrades
    const invSrc = await fs.readFile(path.resolve('js/views/invoices.js'), 'utf8');
    assert.ok(invSrc.includes("const disc = hasBusinessTier() ? Math.min(90"), 'Starter live discount preview bug must stay fixed');
    assert.ok(invSrc.includes('export function printThermalReceipt'), 'Thermal 58/80mm print must be exported');
    assert.ok(invSrc.includes('export async function scanPayReceipt'), 'In-app AI receipt scanner must be exported');
    assert.ok(invSrc.includes('restoreStockForItems'), 'Deleting confirmed invoice must restore stock');

    const setSrc = await fs.readFile(path.resolve('js/views/settings.js'), 'utf8');
    assert.ok(setSrc.includes('export function backupHubModal'), 'Backup/Restore/CSV hub must exist');
    assert.ok(setSrc.includes('export function parseCsvRows'), 'CSV parser must exist');
    assert.ok(setSrc.includes('stock_invoices: S.STOCK_INVS'), 'Backup JSON must include stock_invoices');
    assert.ok(setSrc.includes('name="nif"') && setSrc.includes('name="rc"'), 'Optional NIF/RC inputs must exist in bizForm');
    assert.ok(!/export function exportBackup\(\)\s*\{\s*if\s*\(!requireStarter/.test(setSrc), 'JSON backup must be free on Basic tier');

    const repSrc = await fs.readFile(path.resolve('js/views/reports.js'), 'utf8');
    assert.ok(!/export function csvInvoices\(\)\s*\{\s*if\s*\(!requireStarter/.test(repSrc), 'Excel CSV invoices export must be free on Basic tier');
    assert.ok(!/export function csvExpenses\(\)\s*\{\s*if\s*\(!requireStarter/.test(repSrc), 'Excel CSV expenses export must be free on Basic tier');

    const posSrc = await fs.readFile(path.resolve('js/views/pos.js'), 'utf8');
    assert.ok(posSrc.includes('export async function scanBarcode') && posSrc.includes('export function posSetSearch'), 'POS search & barcode scan must exist');

    const dashSrc = await fs.readFile(path.resolve('js/views/dashboard.js'), 'utf8');
    assert.ok(dashSrc.includes('export function cashboxAuditModal'), 'Cashbox closing audit modal must exist');
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});










