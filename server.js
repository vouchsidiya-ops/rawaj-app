import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { encryptToken, decryptToken, verifyMetaSignature, timingSafeEqualStr } from './lib/crypto.js';
import { generateWhatsAppReply } from './lib/whatsapp-ai.js';
import { WhatsAppQRManager } from './lib/whatsapp-qr.js';
import { generateBrandReply } from './lib/brand-ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MONTHLY_WA_LIMIT = 40;
export const BASIC_TRIAL_LIMIT = 2;
const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v22.0';

export function getPlanQuotaLimit(plan, isAdmin = false) {
  return (isAdmin || plan === 'pro') ? MONTHLY_WA_LIMIT : BASIC_TRIAL_LIMIT;
}

async function checkWaAllowance(sb, ws, isAdmin = false) {
  const isProOrAdmin = isAdmin || ws.plan === 'pro';
  const limit = getPlanQuotaLimit(ws.plan, isAdmin);
  let q = sb
    .from('whatsapp_messages')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', ws.id)
    .eq('direction', 'out');

  if (isProOrAdmin) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    q = q.gte('created_at', monthStart.toISOString());
  }
  const { count } = await q;
  const used = count || 0;
  return { allowed: used < limit, used, limit, isTrial: !isProOrAdmin };
}

function getServiceSupabase() {
  const url = process.env.SUPABASE_URL || 'https://gjqexlwpmqvdsdjjahzy.supabase.co';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable on server');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function loadWorkspace(sb, id) {
  const { data, error } = await sb.from('workspaces').select('*').eq('id', id).maybeSingle();
  if (error) {
    const e = new Error('تعذر قراءة الحساب من قاعدة البيانات: ' + error.message + ' (تحقق من SUPABASE_SERVICE_ROLE_KEY في Render)');
    e.status = 500;
    throw e;
  }
  if (!data) { const e = new Error('مساحة العمل غير موجودة'); e.status = 404; throw e; }
  return data;
}

function getUserSupabase(jwt) {
  const url = process.env.SUPABASE_URL || 'https://gjqexlwpmqvdsdjjahzy.supabase.co';
  const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_jqgPVq5yiQgBd_kesC1CkQ_Y8px5sVx';
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } }
  });
}

function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  return d.length === 8 ? '222' + d : d;
}

function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

async function sendMetaWhatsAppText({ phoneNumberId, accessToken, to, body }) {
  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: false, body: String(body).slice(0, 4096) }
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Meta WhatsApp API HTTP ${resp.status}`);
  }
  return data;
}

async function createRawajOrderInvoice({ sb, workspaceId, customerPhone, customerName, verifiedItems, autoIssue }) {
  const phone = normalizePhone(customerPhone);

  // 1. Find or create client within this workspace ONLY
  const { data: existingClients } = await sb
    .from('clients')
    .select('id, name, whatsapp')
    .eq('workspace_id', workspaceId);

  let client = (existingClients || []).find(c => normalizePhone(c.whatsapp) === phone);
  if (!client) {
    const { data: created, error: cErr } = await sb
      .from('clients')
      .insert({
        workspace_id: workspaceId,
        name: (customerName || 'عميل واتساب').slice(0, 80),
        whatsapp: phone,
        business: 'طلب عبر واتساب',
        notes: 'أُنشئ تلقائيًا بواسطة وكيل واتساب'
      })
      .select('id, name, whatsapp')
      .single();
    if (cErr) throw cErr;
    client = created;
  }

  // 2. Compute next RW-XXX invoice number for this workspace
  const { data: invNums } = await sb
    .from('invoices')
    .select('number')
    .eq('workspace_id', workspaceId)
    .order('number', { ascending: false })
    .limit(20);

  const maxNum = (invNums || []).reduce((mx, row) => {
    const n = Number(String(row.number || '').slice(3)) || 0;
    return Math.max(mx, n);
  }, 100);
  const invNumber = `RW-${maxNum + 1}`;

  // 3. Insert draft invoice first, then items, then optionally issue (100% DB-trigger safe)
  const { data: inv, error: iErr } = await sb
    .from('invoices')
    .insert({
      workspace_id: workspaceId,
      client_id: client.id,
      number: invNumber,
      due_date: todayISO(3)
    })
    .select('id, number')
    .single();
  if (iErr) throw iErr;

  const itemRows = verifiedItems.map(it => ({
    workspace_id: workspaceId,
    invoice_id: inv.id,
    service_id: it.service_id,
    description: `${it.description} [واتساب]`,
    unit_price: it.unit_price
  }));
  const { error: itErr } = await sb.from('invoice_items').insert(itemRows);
  if (itErr) {
    await sb.from('invoices').delete().eq('id', inv.id);
    throw itErr;
  }

  if (autoIssue) {
    const { error: uErr } = await sb
      .from('invoices')
      .update({ is_draft: false })
      .eq('id', inv.id);
    if (uErr) throw uErr;
  }

  return { id: inv.id, number: inv.number, is_draft: !autoIssue };
}

async function authenticateMember(req, workspaceId) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('تسجيل الدخول مطلوب');
    err.status = 401;
    throw err;
  }
  const jwt = authHeader.slice(7).trim();
  const userSb = getUserSupabase(jwt);
  const { data: userData, error: authErr } = await userSb.auth.getUser(jwt);
  if (authErr || !userData?.user) {
    const err = new Error('جلسة غير صالحة');
    err.status = 401;
    throw err;
  }

  const { data: isAdminRes } = await userSb.rpc('is_admin');
  const isAdmin = isAdminRes === true;

  if (workspaceId && !isAdmin) {
    const { data: mem } = await userSb
      .from('workspace_members')
      .select('workspace_id')
      .eq('workspace_id', workspaceId)
      .limit(1);
    if (!mem || !mem.length) {
      const err = new Error('غير مصرح بالوصول لمساحة العمل هذه');
      err.status = 403;
      throw err;
    }
  }

  return { user: userData.user, isAdmin, userSb };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  const qrManager = new WhatsAppQRManager(async ({ workspaceId, customerPhone, customerName, body }) => {
    const sb = getServiceSupabase();
    const { data: cfg } = await sb
      .from('whatsapp_configs')
      .select('*')
      .eq('workspace_id', workspaceId)
      .maybeSingle();

    if (cfg && (!cfg.admin_enabled || !cfg.shop_enabled)) return null;

    const { data: ws } = await sb
      .from('workspaces')
      .select('*')
      .eq('id', workspaceId)
      .single();

    if (!ws || ws.active === false) return null;

    const allowance = await checkWaAllowance(sb, ws, false);
    if (!allowance.allowed) {
      // If Basic free trial (2 replies) finished, disconnect companion session automatically
      if (allowance.isTrial) {
        qrManager.disconnect(ws.id).catch(() => {});
      }
      return null;
    }

    const { data: services } = await sb
      .from('services_or_pages')
      .select('id, name, default_price, category')
      .eq('workspace_id', ws.id)
      .order('name');

    await sb.from('whatsapp_messages').insert({
      workspace_id: ws.id,
      customer_phone: customerPhone,
      customer_name: customerName,
      direction: 'in',
      body
    });

    const { data: histRows } = await sb
      .from('whatsapp_messages')
      .select('direction, body')
      .eq('workspace_id', ws.id)
      .eq('customer_phone', customerPhone)
      .order('created_at', { ascending: false })
      .limit(10);

    const history = (histRows || []).reverse().slice(0, -1);
    const autoIssue = Boolean(cfg?.auto_issue);

    const aiRes = await generateWhatsAppReply({
      apiKey: process.env.AI_API_KEY || '',
      shopName: ws.name,
      greeting: cfg?.greeting || '',
      services: services || [],
      transferAccounts: ws.transfer_accounts || {},
      history,
      userMessage: body,
      autoIssue
    });

    let createdInvoice = null;
    let finalReply = aiRes.reply;

    if (aiRes.verifiedItems.length) {
      createdInvoice = await createRawajOrderInvoice({
        sb,
        workspaceId: ws.id,
        customerPhone,
        customerName,
        verifiedItems: aiRes.verifiedItems,
        autoIssue
      });
      if (!finalReply.includes(createdInvoice.number)) {
        finalReply += `\n\n🧾 رقم الطلب/الفاتورة: ${createdInvoice.number}` +
          (createdInvoice.is_draft ? ' (بانتظار موافقة صاحب المتجر)' : ' (معتمدة)');
      }
    }

    await sb.from('whatsapp_messages').insert({
      workspace_id: ws.id,
      customer_phone: customerPhone,
      customer_name: customerName,
      direction: 'out',
      body: finalReply,
      invoice_id: createdInvoice?.id || null
    });

    return finalReply;
  });

  // CORS support so static GitHub Pages frontend can also connect to this live Node server
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    const extra = String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const allowed = origin && (
      extra.includes(origin) ||
      /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(origin) ||
      /^https:\/\/[a-z0-9-]+\.(run\.app|cloud\.run|onrender\.com)$/i.test(origin) ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    );
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  // Preserve raw body for Meta HMAC-SHA256 webhook signature verification
  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  // Health check for Google Cloud Run / Render / frontend auto-detection
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'rawaj-app',
      cors: true,
      whatsapp_qr_supported: true,
      whatsapp_webhook_configured: Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.META_APP_SECRET),
      ai_configured: Boolean(process.env.AI_API_KEY),
      brand_agent_ready: Boolean(process.env.AI_API_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY)
    });
  });

  // Fast direct Brand Identity Agent endpoint (Pro 40/mo, Basic 2-use free trial)
  app.post('/api/brand-agent', async (req, res) => {
    try {
      const { workspace_id, messages } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin } = await authenticateMember(req, workspace_id);
      const sb = getServiceSupabase();
      const ws = await loadWorkspace(sb, workspace_id);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      if (!isAdmin && ws.plan !== 'pro') {
        const { data: chats } = await sb
          .from('ai_chats')
          .select('messages')
          .eq('workspace_id', workspace_id)
          .limit(20);
        const usedBrand = (chats || []).reduce((n, row) => {
          const arr = Array.isArray(row.messages) ? row.messages : [];
          return n + arr.filter(x => x?.role === 'user').length;
        }, 0);
        if (usedBrand >= BASIC_TRIAL_LIMIT) {
          return res.status(403).json({ error: 'انتهت التجربة المجانية لباقة PRO (مرتان فقط). ارتقِ إلى PRO للمتابعة بلا قيود.' });
        }
      }

      const out = await generateBrandReply({
        apiKey: process.env.AI_API_KEY || '',
        messages
      });
      return res.json(out);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر الاتصال بوكيل الهوية' });
    }
  });

  // 0. WhatsApp Companion Device QR / Pairing Code Endpoints (Pro 40/mo, Basic 2-use free trial)
  app.post('/api/whatsapp/qr/start', async (req, res) => {
    try {
      const { workspace_id, pairing_phone } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin } = await authenticateMember(req, workspace_id);
      const sb = getServiceSupabase();
      const ws = await loadWorkspace(sb, workspace_id);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });

      const allowance = await checkWaAllowance(sb, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isTrial
            ? 'انتهت التجربة المجانية لباقة PRO (مرتان فقط). ارتقِ إلى PRO لربط دائم + 40 رسالة شهريًا.'
            : 'وصلت إلى حد 40 رسالة لوكيل واتساب هذا الشهر.'
        });
      }

      const { data: cfg } = await sb
        .from('whatsapp_configs')
        .select('admin_enabled')
        .eq('workspace_id', workspace_id)
        .maybeSingle();
      if (cfg && cfg.admin_enabled === false) {
        return res.status(403).json({ error: 'تم إيقاف وكيل واتساب لهذا الحساب من إدارة رَواج' });
      }

      await sb.from('whatsapp_configs').upsert({
        workspace_id,
        connection_mode: 'qr',
        shop_enabled: true,
        updated_at: new Date().toISOString()
      }, { onConflict: 'workspace_id' });

      const st = await qrManager.startSession(workspace_id, {
        pairingPhone: pairing_phone ? normalizePhone(pairing_phone) : ''
      });
      return res.json(st);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر توليد رمز QR' });
    }
  });

  app.get('/api/whatsapp/qr/status', async (req, res) => {
    try {
      const workspaceId = String(req.query.workspace_id || '');
      if (!workspaceId) return res.status(400).json({ error: 'workspace_id مطلوب' });
      await authenticateMember(req, workspaceId);
      const st = qrManager.getStatus(workspaceId);
      if (st.status === 'connected' && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try {
          const sb = getServiceSupabase();
          await sb.from('whatsapp_configs').upsert({
            workspace_id: workspaceId,
            connection_mode: 'qr',
            qr_connected: true,
            display_phone: st.phone || '',
            shop_enabled: true,
            updated_at: new Date().toISOString()
          }, { onConflict: 'workspace_id' });
        } catch {}
      }
      return res.json(st);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر جلب الحالة' });
    }
  });

  app.post('/api/whatsapp/qr/disconnect', async (req, res) => {
    try {
      const { workspace_id } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });
      await authenticateMember(req, workspace_id);
      const st = await qrManager.disconnect(workspace_id);
      if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try {
          const sb = getServiceSupabase();
          await sb.from('whatsapp_configs').update({
            qr_connected: false,
            shop_enabled: false,
            updated_at: new Date().toISOString()
          }).eq('workspace_id', workspace_id);
        } catch {}
      }
      return res.json(st);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر فصل الجهاز' });
    }
  });

  // 1. Meta WhatsApp Cloud API Webhook Verification (GET)
  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && timingSafeEqualStr(token, process.env.WHATSAPP_VERIFY_TOKEN)) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ error: 'Webhook verification failed' });
  });

  // 2. Meta WhatsApp Cloud API Incoming Messages Webhook (POST)
  app.post('/api/whatsapp/webhook', async (req, res) => {
    try {
      const appSecret = process.env.META_APP_SECRET;
      const sig = req.headers['x-hub-signature-256'];
      if (!verifyMetaSignature(req.rawBody, sig, appSecret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }

      const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
      const sb = getServiceSupabase();

      for (const entry of entries) {
        const changes = Array.isArray(entry?.changes) ? entry.changes : [];
        for (const ch of changes) {
          const val = ch?.value;
          const phoneNumberId = val?.metadata?.phone_number_id;
          const messages = Array.isArray(val?.messages) ? val.messages : [];
          const contacts = Array.isArray(val?.contacts) ? val.contacts : [];
          if (!phoneNumberId || !messages.length) continue;

          // Lookup shop config by phone_number_id
          const { data: cfg } = await sb
            .from('whatsapp_configs')
            .select('*')
            .eq('phone_number_id', String(phoneNumberId))
            .single();

          if (!cfg || !cfg.admin_enabled || !cfg.shop_enabled || !cfg.access_token_enc) continue;

          // Verify active workspace & Pro (40/mo) or Basic 2-use free trial strictly server-side
          const { data: ws } = await sb
            .from('workspaces')
            .select('*')
            .eq('id', cfg.workspace_id)
            .single();

          if (!ws || ws.active === false) continue;

          const allowance = await checkWaAllowance(sb, ws, false);
          if (!allowance.allowed) continue;

          // Load ONLY this shop's real services & prices
          const { data: services } = await sb
            .from('services_or_pages')
            .select('id, name, default_price, category')
            .eq('workspace_id', ws.id)
            .order('name');

          const accessToken = decryptToken(cfg.access_token_enc, process.env.WHATSAPP_ENCRYPTION_KEY);

          for (const msg of messages) {
            if (msg?.type !== 'text' || !msg?.text?.body) continue;
            const customerPhone = String(msg.from || '');
            const customerText = String(msg.text.body).trim();
            const contact = contacts.find(c => String(c.wa_id) === customerPhone);
            const customerName = contact?.profile?.name || '';

            // Log incoming message
            await sb.from('whatsapp_messages').insert({
              workspace_id: ws.id,
              customer_phone: customerPhone,
              customer_name: customerName,
              direction: 'in',
              body: customerText
            });

            // Fetch short history for this customer within this workspace
            const { data: histRows } = await sb
              .from('whatsapp_messages')
              .select('direction, body')
              .eq('workspace_id', ws.id)
              .eq('customer_phone', customerPhone)
              .order('created_at', { ascending: false })
              .limit(10);

            const history = (histRows || []).reverse().slice(0, -1);

            const aiRes = await generateWhatsAppReply({
              apiKey: process.env.AI_API_KEY || '',
              shopName: ws.name,
              greeting: cfg.greeting || '',
              services: services || [],
              transferAccounts: ws.transfer_accounts || {},
              history,
              userMessage: customerText,
              autoIssue: Boolean(cfg.auto_issue)
            });

            let createdInvoice = null;
            let finalReply = aiRes.reply;

            if (aiRes.verifiedItems.length) {
              createdInvoice = await createRawajOrderInvoice({
                sb,
                workspaceId: ws.id,
                customerPhone,
                customerName,
                verifiedItems: aiRes.verifiedItems,
                autoIssue: Boolean(cfg.auto_issue)
              });
              if (!finalReply.includes(createdInvoice.number)) {
                finalReply += `\n\n🧾 رقم الطلب/الفاتورة: ${createdInvoice.number}` +
                  (createdInvoice.is_draft ? ' (بانتظار اعتماد صاحب المتجر)' : ' (معتمدة)');
              }
            }

            await sendMetaWhatsAppText({
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: customerPhone,
              body: finalReply
            });

            await sb.from('whatsapp_messages').insert({
              workspace_id: ws.id,
              customer_phone: customerPhone,
              customer_name: customerName,
              direction: 'out',
              body: finalReply,
              invoice_id: createdInvoice?.id || null
            });
          }
        }
      }

      return res.status(200).json({ received: true });
    } catch (err) {
      console.error('[whatsapp-webhook]', err);
      return res.status(500).json({ error: 'Internal webhook error' });
    }
  });

  // 3. Authenticated Merchant: Save encrypted Meta WhatsApp credentials & preferences (Pro or Basic 2-use trial)
  app.post('/api/whatsapp/config', async (req, res) => {
    try {
      const { workspace_id, phone_number_id, display_phone, access_token, shop_enabled, auto_issue, greeting } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin } = await authenticateMember(req, workspace_id);
      const sb = getServiceSupabase();

      const ws = await loadWorkspace(sb, workspace_id);
      if (ws.active === false) return res.status(404).json({ error: 'مساحة العمل غير موجودة أو موقوفة' });

      const allowance = await checkWaAllowance(sb, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isTrial
            ? 'انتهت التجربة المجانية لباقة PRO (مرتان فقط). ارتقِ إلى PRO للمتابعة.'
            : 'وصلت إلى حد 40 رسالة لوكيل واتساب هذا الشهر.'
        });
      }

      const cleanPhoneId = String(phone_number_id || '').trim();
      if (cleanPhoneId && !/^\d{6,30}$/.test(cleanPhoneId)) {
        return res.status(400).json({ error: 'معرّف رقم واتساب (Phone Number ID) يجب أن يكون أرقامًا فقط' });
      }

      const patch = {
        workspace_id,
        display_phone: String(display_phone || '').trim().slice(0, 30),
        shop_enabled: Boolean(shop_enabled),
        auto_issue: Boolean(auto_issue),
        greeting: String(greeting || '').trim().slice(0, 400),
        updated_at: new Date().toISOString()
      };
      if (cleanPhoneId) patch.phone_number_id = cleanPhoneId;

      const rawTok = String(access_token || '').trim();
      if (rawTok) {
        if (rawTok.length < 20 || /\s/.test(rawTok)) {
          return res.status(400).json({ error: 'رمز الوصول (Access Token) غير صالح أو يحتوي على مسافات' });
        }
        patch.access_token_enc = encryptToken(rawTok, process.env.WHATSAPP_ENCRYPTION_KEY);
        patch.has_token = true;
      }

      const { error: upErr } = await sb
        .from('whatsapp_configs')
        .upsert(patch, { onConflict: 'workspace_id' });
      if (upErr) throw upErr;

      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر حفظ الإعدادات' });
    }
  });

  // 4. Authenticated Merchant: Test/Simulate WhatsApp Agent against real catalog (Pro or Basic 2-use trial)
  app.post('/api/whatsapp/simulate', async (req, res) => {
    try {
      const { workspace_id, message, customer_name, customer_phone, create_order } = req.body || {};
      if (!workspace_id || !message) return res.status(400).json({ error: 'الرسالة مطلوبة' });

      const { isAdmin } = await authenticateMember(req, workspace_id);
      const sb = getServiceSupabase();

      const ws = await loadWorkspace(sb, workspace_id);
      if (ws.active === false) {
        return res.status(403).json({ error: 'الحساب موقوف' });
      }

      const allowance = await checkWaAllowance(sb, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isTrial
            ? 'انتهت التجربة المجانية لباقة PRO (مرتان فقط). ارتقِ إلى PRO للمتابعة بلا قيود.'
            : 'وصلت إلى حد 40 رسالة لوكيل واتساب هذا الشهر.'
        });
      }

      const { data: cfg } = await sb
        .from('whatsapp_configs')
        .select('auto_issue, greeting')
        .eq('workspace_id', workspace_id)
        .maybeSingle();

      const { data: services } = await sb
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');

      const aiRes = await generateWhatsAppReply({
        apiKey: process.env.AI_API_KEY || '',
        shopName: ws.name,
        greeting: cfg?.greeting || '',
        services: services || [],
        transferAccounts: ws.transfer_accounts || {},
        history: [],
        userMessage: String(message).slice(0, 600),
        autoIssue: Boolean(cfg?.auto_issue)
      });

      let invoice = null;
      if (create_order && aiRes.verifiedItems.length) {
        invoice = await createRawajOrderInvoice({
          sb,
          workspaceId: workspace_id,
          customerPhone: customer_phone || '22246000000',
          customerName: customer_name || 'زبون تجريبي (واتساب)',
          verifiedItems: aiRes.verifiedItems,
          autoIssue: Boolean(cfg?.auto_issue)
        });
      }

      if (allowance.isTrial) {
        try {
          await sb.from('whatsapp_messages').insert({
            workspace_id,
            customer_phone: customer_phone || '22227690914',
            customer_name: customer_name || 'تجربة مجانية',
            direction: 'out',
            body: aiRes.reply,
            invoice_id: invoice?.id || null
          });
        } catch {}
      }

      return res.json({
        reply: aiRes.reply,
        items: aiRes.verifiedItems,
        invoice,
        trial_used: allowance.isTrial ? allowance.used + 1 : undefined,
        trial_limit: allowance.isTrial ? allowance.limit : undefined
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذرت المحاكاة' });
    }
  });

  // 5. Authenticated Admin: Enable / disable WhatsApp Agent per shop
  app.post('/api/whatsapp/admin-toggle', async (req, res) => {
    try {
      const { workspace_id, enabled } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin } = await authenticateMember(req, null);
      if (!isAdmin) return res.status(403).json({ error: 'للمشرف فقط' });

      const sb = getServiceSupabase();
      const { error: err } = await sb
        .from('whatsapp_configs')
        .upsert({ workspace_id, admin_enabled: Boolean(enabled), updated_at: new Date().toISOString() }, { onConflict: 'workspace_id' });
      if (err) throw err;

      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر التحديث' });
    }
  });

  // Explicitly expose ONLY public frontend directories & files (never server.js, lib/, supabase/, .env)
  app.use('/css', express.static(path.join(__dirname, 'css'), {
    maxAge: 0,
    setHeaders: res => res.setHeader('Cache-Control', 'no-cache')
  }));
  app.use('/js', express.static(path.join(__dirname, 'js'), {
    maxAge: 0,
    setHeaders: res => res.setHeader('Cache-Control', 'no-cache')
  }));
  app.use('/assets', express.static(path.join(__dirname, 'assets'), { maxAge: '7d' }));

  const publicFiles = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon.png', 'icon-192.png'];
  for (const fname of publicFiles) {
    app.get(`/${fname}`, (_req, res) => {
      if (fname === 'sw.js' || fname === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache');
      }
      res.sendFile(path.join(__dirname, fname));
    });
  }

  app.get('/favicon.ico', (_req, res) => {
    res.sendFile(path.join(__dirname, 'icon-192.png'));
  });

  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, 'index.html'));
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const app = createApp();
  app.listen(port, '0.0.0.0', () => {
    console.log(`Rawaj server listening on http://0.0.0.0:${port}`);
  });
}
