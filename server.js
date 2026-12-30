import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { encryptToken, decryptToken, verifyMetaSignature, timingSafeEqualStr } from './lib/crypto.js';
import { generateWhatsAppReply, trainWhatsAppAgent, normalizeTraining, transcribeVoiceNote } from './lib/whatsapp-ai.js';
import { WhatsAppQRManager } from './lib/whatsapp-qr.js';
import { generateInvoiceReply } from './lib/invoice-ai.js';
import { generateInventoryReply } from './lib/inventory-ai.js';
import { renderInvoicePng, renderInvoicePdf } from './lib/invoice-render.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TRAIN_DIR = process.env.WA_TRAIN_DIR || '/tmp/rawaj-wa-training';
export const MONTHLY_WA_LIMIT = 100;
export const TRIAL_DAYS = 30;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const BASIC_TRIAL_LIMIT = TRIAL_DAYS;
const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v22.0';
const SUPPORT_WA = '22227690914';

export function phoneToSynthEmail(raw) {
  const d = normalizePhone(raw);
  return d ? `wa${d}@rawaj.app` : '';
}

export function getPlanQuotaLimit(plan, isAdmin = false) {
  return (isAdmin || plan === 'pro') ? MONTHLY_WA_LIMIT : MONTHLY_WA_LIMIT;
}

/**
 * Evaluate the 1-month (30-day) free PRO trial for Basic accounts.
 * Once 30 days pass (or if revoked), expired=true and PRO access ends automatically with zero charges.
 */
export function evaluateTrial(ws, isAdmin = false, nowMs = Date.now()) {
  if (isAdmin || ws?.plan === 'pro') {
    return { isTrial: false, active: true, started: false, expired: false, remainingMs: Infinity, days: TRIAL_DAYS };
  }
  const ta = ws?.transfer_accounts || {};
  const customDays = Number(ta._trial_days || 0);
  const days = customDays >= 1 && customDays <= 90 ? customDays : TRIAL_DAYS;
  const durMs = days * 24 * 60 * 60 * 1000;
  if (ta._trial_revoked) {
    return { isTrial: true, active: false, started: true, expired: true, remainingMs: 0, days };
  }
  const startIso = typeof ta._trial_started_at === 'string' && ta._trial_started_at ? ta._trial_started_at : null;
  if (!startIso) {
    return { isTrial: true, active: true, started: false, expired: false, remainingMs: durMs, days };
  }
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) {
    return { isTrial: true, active: true, started: false, expired: false, remainingMs: durMs, days };
  }
  const remainingMs = Math.max(0, (startMs + durMs) - nowMs);
  return {
    isTrial: true,
    active: remainingMs > 0,
    started: true,
    expired: remainingMs <= 0,
    remainingMs,
    days
  };
}

async function ensureTrialStarted(ws, db) {
  if (!ws || ws.plan === 'pro') return;
  const ta = ws.transfer_accounts || {};
  if (ta._trial_started_at || ta._trial_revoked) return;
  const nowIso = new Date().toISOString();
  const nextTa = { ...ta, _trial_started_at: nowIso };
  ws.transfer_accounts = nextTa;
  if (db) {
    try {
      await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
    } catch {}
  }
}

async function checkWaAllowance(sb, ws, isAdmin = false) {
  const trial = evaluateTrial(ws, isAdmin);
  if (trial.isTrial && trial.expired) {
    return { allowed: false, used: 0, limit: 0, isTrial: true, expired: true };
  }
  const limit = MONTHLY_WA_LIMIT;
  try {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { count, error } = await sb
      .from('whatsapp_messages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', ws.id)
      .eq('direction', 'out')
      .gte('created_at', monthStart.toISOString());
    if (error) return { allowed: true, used: 0, limit, isTrial: trial.isTrial, expired: false };
    const used = count || 0;
    return { allowed: used < limit, used, limit, isTrial: trial.isTrial, expired: false };
  } catch {
    return { allowed: true, used: 0, limit, isTrial: trial.isTrial, expired: false };
  }
}

function getServiceSupabase() {
  const url = process.env.SUPABASE_URL || 'https://gjqexlwpmqvdsdjjahzy.supabase.co';
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!key || key.startsWith('sb_publishable_')) {
    throw new Error('Missing valid SUPABASE_SERVICE_ROLE_KEY environment variable on server');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function tryGetServiceSupabase() {
  try {
    return getServiceSupabase();
  } catch {
    return null;
  }
}

async function loadWorkspace(sb, id, fallbackSb = null) {
  let lastErr = null;
  if (sb) {
    const { data, error } = await sb.from('workspaces').select('*').eq('id', id).maybeSingle();
    if (data) return { ws: data, db: sb };
    if (error) lastErr = error;
  }
  // Fallback to authenticated user's own JWT client (works even if SUPABASE_SERVICE_ROLE_KEY is missing or mistakenly set to anon/publishable key)
  if (fallbackSb) {
    const { data, error } = await fallbackSb.from('workspaces').select('*').eq('id', id).maybeSingle();
    if (data) return { ws: data, db: fallbackSb };
    if (error) lastErr = error;
  }
  if (lastErr) {
    const e = new Error('تعذر قراءة الحساب من قاعدة البيانات: ' + lastErr.message);
    e.status = 500;
    throw e;
  }
  const e = new Error('مساحة العمل غير موجودة');
  e.status = 404;
  throw e;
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

export function createApp(opts = {}) {
  const app = express();
  app.disable('x-powered-by');
  const otpStore = new Map();
  const otpSecret = process.env.WHATSAPP_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || crypto.randomBytes(32).toString('hex');
  const getAdminSb = () => (typeof opts.serviceSupabaseFactory === 'function' ? opts.serviceSupabaseFactory() : tryGetServiceSupabase());

  // Persist WhatsApp companion credentials in Supabase so a Render restart does not force a re-scan
  const waStore = {
    async load(id) {
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
      const sb = getServiceSupabase();
      const { data, error } = await sb.from('whatsapp_sessions').select('files').eq('workspace_id', id).maybeSingle();
      if (error) return null;
      return data?.files || null;
    },
    async save(id, files) {
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !files?.['creds.json']) return;
      const sb = getServiceSupabase();
      await sb.from('whatsapp_sessions').upsert({ workspace_id: id, files, updated_at: new Date().toISOString() }, { onConflict: 'workspace_id' });
    },
    async remove(id) {
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
      const sb = getServiceSupabase();
      await sb.from('whatsapp_sessions').delete().eq('workspace_id', id);
    }
  };

  // In-memory workspace snapshot cache, training cache, per-customer chat memory & recent orders cache
  const wsCache = new Map();
  const trainingCache = new Map();
  const chatMemory = new Map();
  const orderCache = new Map();

  function cleanId(id) {
    return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  async function loadWorkspaceTraining(workspaceId, ws = null, cfg = null) {
    const id = cleanId(workspaceId);
    const fromCfg = cfg?.training_data && typeof cfg.training_data === 'object' && Object.keys(cfg.training_data).length ? cfg.training_data : null;
    const fromWs = ws?.transfer_accounts?._wa_training && typeof ws.transfer_accounts._wa_training === 'object' ? ws.transfer_accounts._wa_training : null;
    if (fromCfg) {
      const n = normalizeTraining(fromCfg);
      trainingCache.set(id, n);
      return n;
    }
    if (fromWs) {
      const n = normalizeTraining(fromWs);
      trainingCache.set(id, n);
      return n;
    }
    if (trainingCache.has(id)) return trainingCache.get(id);
    try {
      const raw = await fs.readFile(path.join(TRAIN_DIR, `${id}.json`), 'utf8');
      const n = normalizeTraining(JSON.parse(raw));
      trainingCache.set(id, n);
      return n;
    } catch {
      return normalizeTraining({});
    }
  }

  async function saveWorkspaceTraining({ workspaceId, ws, db, serviceSb, training }) {
    const id = cleanId(workspaceId);
    const clean = normalizeTraining(training);
    trainingCache.set(id, clean);
    const cached = wsCache.get(workspaceId);
    if (cached) cached.training = clean;
    try {
      await fs.mkdir(TRAIN_DIR, { recursive: true });
      await fs.writeFile(path.join(TRAIN_DIR, `${id}.json`), JSON.stringify(clean));
    } catch {}
    // Persist permanently inside workspaces.transfer_accounts._wa_training (works even without service_role or SQL migration!)
    if (db && ws) {
      try {
        const nextAccounts = { ...(ws.transfer_accounts || {}), _wa_training: clean };
        await db.from('workspaces').update({ transfer_accounts: nextAccounts }).eq('id', workspaceId);
        ws.transfer_accounts = nextAccounts;
      } catch {}
    }
    // Also persist to whatsapp_configs.training_data if column & service_role exist
    if (serviceSb) {
      try {
        await serviceSb.from('whatsapp_configs').upsert({
          workspace_id: workspaceId,
          training_data: clean,
          updated_at: new Date().toISOString()
        }, { onConflict: 'workspace_id' });
      } catch {}
    }
    return clean;
  }

  function pushChatMemory(workspaceId, phone, direction, body) {
    const key = `${workspaceId}:${normalizePhone(phone)}`;
    const list = chatMemory.get(key) || [];
    list.push({ direction, body: String(body || '').slice(0, 800) });
    if (list.length > 14) list.splice(0, list.length - 14);
    chatMemory.set(key, list);
  }

  function getChatMemory(workspaceId, phone) {
    return chatMemory.get(`${workspaceId}:${normalizePhone(phone)}`) || [];
  }

  function pushOrderCache(workspaceId, phone, invObj) {
    const key = `${workspaceId}:${normalizePhone(phone)}`;
    const list = orderCache.get(key) || [];
    list.unshift(invObj);
    if (list.length > 6) list.length = 6;
    orderCache.set(key, list);
  }

  function getOrderCache(workspaceId, phone) {
    return orderCache.get(`${workspaceId}:${normalizePhone(phone)}`) || [];
  }

  async function buildInvoiceMedia({ invoiceData, mediaMode, formatOverride = null }) {
    const mode = formatOverride || mediaMode || 'image';
    if (mode === 'none') return { imageBuffer: null, pdfBuffer: null };
    const { pngBuffer } = await renderInvoicePng(invoiceData);
    const wantImage = mode === 'image' || mode === 'both';
    const wantPdf = mode === 'pdf' || mode === 'both';
    const pdfBuffer = wantPdf ? await renderInvoicePdf(invoiceData, pngBuffer) : null;
    return {
      imageBuffer: wantImage ? pngBuffer : null,
      pdfBuffer
    };
  }

  const qrManager = new WhatsAppQRManager(async ({ workspaceId, customerPhone, customerName, body, audioBuffer, audioMimeType }) => {
    const sb = tryGetServiceSupabase();
    let cfg = null;
    let ws = null;
    let services = [];

    if (sb) {
      try {
        const cfgRes = await sb.from('whatsapp_configs').select('*').eq('workspace_id', workspaceId).maybeSingle();
        cfg = cfgRes.data || null;
      } catch {}
      if (cfg && (!cfg.admin_enabled || !cfg.shop_enabled)) return null;

      try {
        const wsRes = await sb.from('workspaces').select('*').eq('id', workspaceId).maybeSingle();
        ws = wsRes.data || null;
      } catch {}
    }

    const cached = wsCache.get(workspaceId);
    if (!ws && cached) {
      ws = cached.ws;
      cfg = cfg || cached.cfg;
      services = cached.services || [];
    }
    if (!ws || ws.active === false) return null;

    // Enforce 1-month (30-day) free trial automatically even without service_role!
    const trialCheck = evaluateTrial(ws, false);
    if (trialCheck.isTrial && trialCheck.expired) {
      qrManager.disconnect(ws.id).catch(() => {});
      return null;
    }

    const training = await loadWorkspaceTraining(workspaceId, ws, cfg);

    if (sb) {
      const allowance = await checkWaAllowance(sb, ws, false);
      if (!allowance.allowed) {
        if (allowance.isTrial) qrManager.disconnect(ws.id).catch(() => {});
        return null;
      }
      try {
        const svcRes = await sb
          .from('services_or_pages')
          .select('id, name, default_price, category')
          .eq('workspace_id', ws.id)
          .order('name');
        if (Array.isArray(svcRes.data) && svcRes.data.length) services = svcRes.data;
      } catch {}
    }

    // If customer sent a WhatsApp Voice Note, listen and transcribe it with Gemini multimodal!
    let effectiveBody = String(body || '').trim();
    if (!effectiveBody && audioBuffer) {
      try {
        const trAudio = await transcribeVoiceNote({
          apiKey: process.env.AI_API_KEY || '',
          audioBuffer,
          mimeType: audioMimeType || 'audio/ogg'
        });
        effectiveBody = trAudio.text ? `[رسالة صوتية]: ${trAudio.text}` : '';
      } catch (audioErr) {
        console.error('[wa-qr-voice-transcribe]', audioErr?.message || audioErr);
        return 'استلمت رسالتك الصوتية، لكن تعذّر سماعها بوضوح هذه اللحظة. يمكنك إعادة إرسالها أو كتابة طلبك وسأجيبك فورًا.';
      }
      if (!effectiveBody) {
        return 'لم أسمع كلامًا واضحًا في الرسالة الصوتية، هل يمكنك إعادتها أو كتابة سؤالك؟';
      }
    }
    body = effectiveBody;

    // Load conversation history (DB + in-memory fallback so the agent NEVER forgets previous turns)
    let history = getChatMemory(ws.id, customerPhone);
    if (sb) {
      try {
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
          .limit(12);
        if (Array.isArray(histRows) && histRows.length > 1) {
          history = histRows.reverse().slice(0, -1);
        }
      } catch {}
    }

    // Load customer's recent invoices (for "هل وافق؟" / "أرسل الفاتورة")
    const customerInvoices = [...getOrderCache(ws.id, customerPhone)];
    if (sb) {
      try {
        const phoneNorm = normalizePhone(customerPhone);
        const { data: cliRows } = await sb.from('clients').select('id, whatsapp').eq('workspace_id', ws.id);
        const cli = (cliRows || []).find(c => normalizePhone(c.whatsapp) === phoneNorm);
        if (cli) {
          const { data: invRows } = await sb
            .from('invoices')
            .select('id, number, is_draft, due_date, created_at, invoice_items(description, unit_price)')
            .eq('workspace_id', ws.id)
            .eq('client_id', cli.id)
            .order('created_at', { ascending: false })
            .limit(4);
          for (const row of invRows || []) {
            if (!customerInvoices.some(x => x.number === row.number)) {
              const itemsArr = Array.isArray(row.invoice_items) ? row.invoice_items : [];
              customerInvoices.push({
                number: row.number,
                is_draft: Boolean(row.is_draft),
                due_date: row.due_date || todayISO(3),
                date: String(row.created_at || todayISO(0)).slice(0, 10),
                total: itemsArr.reduce((a, b) => a + Number(b.unit_price || 0), 0),
                items: itemsArr.map(i => i.description).join(' + '),
                rawItems: itemsArr,
                customerName: customerName || 'عميل واتساب',
                customerPhone
              });
            }
          }
        }
      } catch {}
    }

    const autoIssue = Boolean(cfg?.auto_issue);
    const aiRes = await generateWhatsAppReply({
      apiKey: process.env.AI_API_KEY || '',
      shopName: ws.name,
      greeting: cfg?.greeting || '',
      services: services || [],
      transferAccounts: ws.transfer_accounts || {},
      history,
      userMessage: body,
      autoIssue,
      training,
      customerInvoices: customerInvoices.map(x => ({
        number: x.number,
        total: x.total,
        is_draft: x.is_draft,
        items: x.items,
        due_date: x.due_date
      }))
    });

    let createdInvoice = null;
    let finalReply = aiRes.reply;
    let invoiceForMedia = null;

    if (aiRes.verifiedItems.length) {
      const orderTotal = aiRes.verifiedItems.reduce((a, b) => a + Number(b.unit_price || 0), 0);
      if (sb) {
        try {
          createdInvoice = await createRawajOrderInvoice({
            sb,
            workspaceId: ws.id,
            customerPhone,
            customerName,
            verifiedItems: aiRes.verifiedItems,
            autoIssue
          });
        } catch (invErr) {
          console.error('[wa-qr-create-inv]', invErr?.message);
        }
      }
      const invNum = createdInvoice?.number || `RW-${100 + Math.floor((Date.now() % 890) + 1)}`;
      const isDraft = createdInvoice ? createdInvoice.is_draft : !autoIssue;
      invoiceForMedia = {
        shopName: ws.name,
        invoiceNumber: invNum,
        date: todayISO(0),
        dueDate: todayISO(3),
        customerName: customerName || 'عميل واتساب',
        customerPhone,
        items: aiRes.verifiedItems,
        total: orderTotal,
        isDraft,
        transferAccounts: ws.transfer_accounts || {}
      };
      pushOrderCache(ws.id, customerPhone, {
        number: invNum,
        is_draft: isDraft,
        due_date: todayISO(3),
        date: todayISO(0),
        total: orderTotal,
        items: aiRes.verifiedItems.map(i => i.description).join(' + '),
        rawItems: aiRes.verifiedItems,
        customerName: customerName || 'عميل واتساب',
        customerPhone
      });
      if (!finalReply.includes(invNum)) {
        finalReply += `\n\n🧾 رقم الفاتورة: ${invNum}` +
          (isDraft ? ' (بانتظار موافقة صاحب المتجر)' : ' (معتمدة)');
      }
    } else if (aiRes.sendInvoice && customerInvoices.length) {
      const target = aiRes.sendInvoice === 'latest'
        ? customerInvoices[0]
        : (customerInvoices.find(x => x.number.toUpperCase() === aiRes.sendInvoice.toUpperCase()) || customerInvoices[0]);
      if (target) {
        invoiceForMedia = {
          shopName: ws.name,
          invoiceNumber: target.number,
          date: target.date || todayISO(0),
          dueDate: target.due_date || todayISO(3),
          customerName: target.customerName || customerName || 'عميل واتساب',
          customerPhone,
          items: target.rawItems || [{ description: target.items || 'خدمة', unit_price: target.total }],
          total: target.total,
          isDraft: target.is_draft,
          transferAccounts: ws.transfer_accounts || {}
        };
      }
    }

    pushChatMemory(ws.id, customerPhone, 'in', body);
    pushChatMemory(ws.id, customerPhone, 'out', finalReply);

    if (sb) {
      try {
        await sb.from('whatsapp_messages').insert({
          workspace_id: ws.id,
          customer_phone: customerPhone,
          customer_name: customerName,
          direction: 'out',
          body: finalReply,
          invoice_id: createdInvoice?.id || null
        });
      } catch {}
    }

    if (invoiceForMedia) {
      try {
        const media = await buildInvoiceMedia({
          invoiceData: invoiceForMedia,
          mediaMode: training.invoice_media,
          formatOverride: aiRes.mediaFormat
        });
        if (media.imageBuffer || media.pdfBuffer) {
          return {
            text: finalReply,
            imageBuffer: media.imageBuffer,
            imageCaption: finalReply,
            pdfBuffer: media.pdfBuffer,
            pdfFileName: `${invoiceForMedia.invoiceNumber}.pdf`,
            pdfCaption: `فاتورة ${invoiceForMedia.invoiceNumber} — ${ws.name}`
          };
        }
      } catch (mediaErr) {
        console.error('[wa-invoice-media]', mediaErr?.message);
      }
    }

    return finalReply;
  }, waStore);

  // Auto-resume previously linked WhatsApp sessions after a server restart / wake-up
  if (process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NODE_ENV !== 'test') {
    setTimeout(async () => {
      try {
        const sb = getServiceSupabase();
        const { data } = await sb.from('whatsapp_configs').select('workspace_id').eq('qr_connected', true).eq('shop_enabled', true);
        for (const row of data || []) {
          qrManager.startSession(row.workspace_id).catch(err => console.error('[wa-resume]', err?.message));
        }
      } catch (err) { console.error('[wa-resume]', err?.message); }
    }, 3000);
  }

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
      res.setHeader('Access-Control-Expose-Headers', 'X-Response-Time-Ms, X-AI-Model');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  // Preserve raw body for Meta HMAC-SHA256 webhook signature verification (10mb supports voice notes)
  app.use(express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  function hashOtp(purpose, phone, code) {
    return crypto.createHmac('sha256', otpSecret).update(`${purpose}:${phone}:${code}`).digest('hex');
  }

  async function sendWhatsAppOtp(phone, text) {
    if (typeof opts.otpSender === 'function') {
      await opts.otpSender(phone, text);
      return { sent: true, channel: 'custom' };
    }
    const metaId = process.env.OTP_META_PHONE_NUMBER_ID || '';
    const metaTok = process.env.OTP_META_ACCESS_TOKEN || '';
    if (metaId && metaTok) {
      await sendMetaWhatsAppText({ phoneNumberId: metaId, accessToken: metaTok, to: phone, body: text });
      return { sent: true, channel: 'meta' };
    }
    const qrWsId = process.env.OTP_WA_WORKSPACE_ID || '';
    if (qrWsId && qrManager?.getStatus?.(qrWsId)?.status === 'connected') {
      await qrManager.sendMediaToPhone(qrWsId, phone, { text });
      return { sent: true, channel: 'qr' };
    }
    return { sent: false, channel: null };
  }

  async function findAuthUserByPhone(sb, phone) {
    const synthEmail = phoneToSynthEmail(phone);
    // 1. Check workspaces matching phone in transfer_accounts to resolve any user who added an optional email
    let candidateEmails = [synthEmail];
    try {
      const { data: wsRows } = await sb.from('workspaces').select('id, transfer_accounts').limit(500);
      for (const w of (wsRows || [])) {
        const ta = w.transfer_accounts || {};
        if (normalizePhone(ta.phone) === phone && ta._signup_email) {
          candidateEmails.unshift(String(ta._signup_email).trim().toLowerCase());
        }
      }
    } catch (_) {}

    // 2. Look up user in Supabase Auth admin list
    const { data, error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) throw error;
    const users = data?.users || [];
    for (const em of candidateEmails) {
      const hit = users.find(u => String(u.email || '').toLowerCase() === em);
      if (hit) return hit;
    }
    return users.find(u => normalizePhone(u.user_metadata?.whatsapp || u.phone || '') === phone) || null;
  }

  let aiInFlight = 0;

  // Health check for Google Cloud Run / Render / frontend auto-detection
  app.get('/health', (_req, res) => {
    const srk = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    const aiKey = String(process.env.AI_API_KEY || '').trim();
    const aiKeyValidFormat = aiKey.length >= 20 && (aiKey.startsWith('AIza') || aiKey.startsWith('AQ.') || aiKey.startsWith('sk-ant-'));
    const otpMeta = Boolean(process.env.OTP_META_PHONE_NUMBER_ID && process.env.OTP_META_ACCESS_TOKEN);
    const otpQr = Boolean(process.env.OTP_WA_WORKSPACE_ID && qrManager?.getStatus?.(process.env.OTP_WA_WORKSPACE_ID)?.status === 'connected');
    res.json({
      ok: true,
      service: 'rawaj-app',
      version: 'v47',
      cors: true,
      offline_pwa_supported: true,
      whatsapp_qr_supported: true,
      whatsapp_voice_supported: Boolean(aiKey),
      whatsapp_webhook_configured: Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.META_APP_SECRET),
      whatsapp_otp_configured: Boolean(opts.otpSender || otpMeta || otpQr),
      ai_configured: Boolean(aiKey),
      ai_key_valid_format: aiKeyValidFormat,
      ai_primary_model: 'gemini-3.8-flash',
      ai_hedge_model: 'gemini-3.5-flash-lite',
      ai_hedged_fallback: true,
      ai_timeout_ms: 55000,
      ai_in_flight: aiInFlight,
      service_role_configured: Boolean(opts.serviceSupabaseFactory || (srk && !srk.startsWith('sb_publishable_'))),
      invoice_agent_ready: Boolean(aiKey),
      inventory_agent_ready: Boolean(aiKey),
      trial_days: TRIAL_DAYS,
      monthly_wa_limit: MONTHLY_WA_LIMIT
    });
  });

  // WhatsApp-only Account Registration (email optional, simple password >= 6 chars)
  app.post('/api/auth/whatsapp/register', async (req, res) => {
    try {
      const { owner_name, shop_name, whatsapp, password, email, avatar, avatar_fit } = req.body || {};
      const cleanOwner = String(owner_name || '').trim().slice(0, 80);
      const cleanShop = String(shop_name || '').trim().slice(0, 80);
      const phone = normalizePhone(whatsapp);
      const pass = String(password || '');
      const optEmail = String(email || '').trim().toLowerCase();
      const rawAvatar = String(avatar || '').trim();
      const cleanAvatar = rawAvatar.length <= 95000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(rawAvatar) ? rawAvatar : '';
      const cleanFit = avatar_fit === 'cover' ? 'cover' : 'contain';

      if (!cleanShop) return res.status(400).json({ error: 'أدخل اسم المحل أو النشاط' });
      if (phone.length < 8) return res.status(400).json({ error: 'أدخل رقم واتساب صحيحًا (8 أرقام على الأقل)' });
      if (pass.length < 6) return res.status(400).json({ error: 'اختر كلمة سر بسيطة من 6 أحرف أو أرقام على الأقل' });

      const authEmail = optEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(optEmail) ? optEmail : phoneToSynthEmail(phone);
      const sb = getAdminSb();
      if (!sb) {
        return res.json({ ok: false, fallback: 'client_signup', auth_email: authEmail, phone, owner_name: cleanOwner });
      }

      const existing = await findAuthUserByPhone(sb, phone).catch(() => null);
      if (existing) {
        return res.status(409).json({ error: 'رقم الواتساب هذا مسجّل بالفعل — استخدم «تسجيل الدخول» أو «نسيت كلمة السر؟».' });
      }

      const { data: created, error: createErr } = await sb.auth.admin.createUser({
        email: authEmail,
        password: pass,
        email_confirm: true,
        user_metadata: { owner_name: cleanOwner, shop_name: cleanShop, whatsapp: phone, self_signup: true }
      });
      if (createErr) {
        return res.status(400).json({ error: createErr.message || 'تعذر إنشاء الحساب' });
      }

      const uid = created.user?.id;
      if (uid) {
        const ta = {
          phone,
          ...(cleanOwner ? { _owner_name: cleanOwner } : {}),
          ...(cleanAvatar ? { _avatar: cleanAvatar, _avatar_fit: cleanFit } : {}),
          _signup_source: 'self',
          _signup_at: new Date().toISOString(),
          _signup_email: authEmail,
          _trial_days: TRIAL_DAYS
        };
        const { data: ws } = await sb.from('workspaces')
          .insert({ name: cleanShop, plan: 'basic', active: true, transfer_accounts: ta })
          .select('id')
          .single();
        if (ws?.id) {
          await sb.from('workspace_members').insert({ workspace_id: ws.id, user_id: uid, role: 'owner' });
        }
      }

      return res.json({ ok: true, auth_email: authEmail, phone, owner_name: cleanOwner, has_avatar: Boolean(cleanAvatar) });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'تعذر إنشاء الحساب' });
    }
  });

  // Send 6-digit OTP to WhatsApp (for login or password reset — NEVER via email)
  app.post('/api/auth/whatsapp/send-otp', async (req, res) => {
    try {
      const { whatsapp, purpose = 'login' } = req.body || {};
      const cleanPurpose = purpose === 'reset' ? 'reset' : 'login';
      const phone = normalizePhone(whatsapp);
      if (phone.length < 8) {
        return res.status(400).json({ error: 'أدخل رقم واتساب صحيحًا (8 أرقام على الأقل)' });
      }

      const key = `${cleanPurpose}:${phone}`;
      const prev = otpStore.get(key);
      if (prev && Date.now() - prev.sentAt < 25000) {
        return res.status(429).json({ error: 'انتظر قليلًا قبل طلب رمز جديد.' });
      }

      const code = String(crypto.randomInt(100000, 999999));
      const msg = cleanPurpose === 'reset'
        ? `رمز استعادة كلمة السر في تطبيق رواج: ${code}\nصالح لمدة 10 دقائق. لا تشارك هذا الرمز مع أحد.`
        : `رمز الدخول إلى حسابك في تطبيق رواج: ${code}\nصالح لمدة 10 دقائق. لا تشارك هذا الرمز مع أحد.`;

      const delivery = await sendWhatsAppOtp(phone, msg);
      if (!delivery.sent) {
        const supportMsg = cleanPurpose === 'reset'
          ? `السلام عليكم، نسيت كلمة سر حسابي في رواج ورقم واتساب الحساب هو +${phone}. أرجو المساعدة في إعادة التعيين.`
          : `السلام عليكم، أريد الدخول لحسابي في رواج برقم +${phone}.`;
        return res.json({
          ok: false,
          code: 'otp_sender_unconfigured',
          wa_support_url: `https://wa.me/${SUPPORT_WA}?text=${encodeURIComponent(supportMsg)}`,
          error: cleanPurpose === 'reset'
            ? 'خدمة إرسال رموز واتساب التلقائية غير مربوطة بالخادم بعد. تواصل مع الدعم (+222 27 69 09 14) لاستعادة كلمة السر فورًا عبر واتساب.'
            : 'خدمة إرسال رموز واتساب التلقائية غير مربوطة بالخادم بعد. يمكنك الدخول فورًا بكلمة السر أو التواصل مع الدعم (+222 27 69 09 14).'
        });
      }

      otpStore.set(key, {
        hash: hashOtp(cleanPurpose, phone, code),
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        sentAt: Date.now()
      });

      return res.json({ ok: true, channel: delivery.channel, phone, expires_in: 600 });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'تعذر إرسال رمز التحقق عبر واتساب' });
    }
  });

  // Verify 6-digit WhatsApp OTP for instant passwordless login
  app.post('/api/auth/whatsapp/verify-otp', async (req, res) => {
    try {
      const { whatsapp, code } = req.body || {};
      const phone = normalizePhone(whatsapp);
      const cleanCode = String(code || '').replace(/\D/g, '');
      if (phone.length < 8 || cleanCode.length !== 6) {
        return res.status(400).json({ error: 'أدخل رقم الواتساب ورمز التحقق المكوّن من 6 أرقام' });
      }

      const key = `login:${phone}`;
      const rec = otpStore.get(key);
      if (!rec || Date.now() > rec.expiresAt) {
        otpStore.delete(key);
        return res.status(400).json({ error: 'انتهت صلاحية الرمز — اطلب رمزًا جديدًا على واتساب.' });
      }
      if (rec.attempts >= 5) {
        otpStore.delete(key);
        return res.status(429).json({ error: 'تم تجاوز عدد المحاولات — اطلب رمزًا جديدًا.' });
      }
      rec.attempts += 1;

      if (!timingSafeEqualStr(rec.hash, hashOtp('login', phone, cleanCode))) {
        return res.status(400).json({ error: 'رمز التحقق غير صحيح، حاول مرة أخرى.' });
      }
      otpStore.delete(key);

      const sb = getAdminSb();
      if (!sb) {
        return res.status(503).json({ error: 'الخادم يحتاج مفتاح SUPABASE_SERVICE_ROLE_KEY لإتمام الدخول التلقائي برمز OTP.' });
      }

      const user = await findAuthUserByPhone(sb, phone);
      if (!user || !user.email) {
        return res.status(404).json({ error: 'لا يوجد حساب مسجّل بهذا الرقم — أنشئ حسابًا جديدًا أولًا.' });
      }

      const { data: linkData, error: linkErr } = await sb.auth.admin.generateLink({
        type: 'magiclink',
        email: user.email
      });
      if (linkErr) throw linkErr;

      const tokenHash = linkData?.properties?.hashed_token;
      if (!tokenHash) throw new Error('تعذر توليد جلسة الدخول');

      return res.json({ ok: true, token_hash: tokenHash, email: user.email, phone });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'تعذر التحقق من الرمز' });
    }
  });

  // Reset Password using 6-digit WhatsApp OTP (NEVER via email)
  app.post('/api/auth/whatsapp/reset-password', async (req, res) => {
    try {
      const { whatsapp, code, new_password } = req.body || {};
      const phone = normalizePhone(whatsapp);
      const cleanCode = String(code || '').replace(/\D/g, '');
      const pass = String(new_password || '');
      if (phone.length < 8 || cleanCode.length !== 6) {
        return res.status(400).json({ error: 'أدخل رقم الواتساب ورمز التحقق المكوّن من 6 أرقام' });
      }
      if (pass.length < 6) {
        return res.status(400).json({ error: 'اختر كلمة سر جديدة من 6 أحرف أو أرقام على الأقل' });
      }

      const key = `reset:${phone}`;
      const rec = otpStore.get(key);
      if (!rec || Date.now() > rec.expiresAt) {
        otpStore.delete(key);
        return res.status(400).json({ error: 'انتهت صلاحية الرمز — اطلب رمزًا جديدًا على واتساب.' });
      }
      if (rec.attempts >= 5) {
        otpStore.delete(key);
        return res.status(429).json({ error: 'تم تجاوز عدد المحاولات — اطلب رمزًا جديدًا.' });
      }
      rec.attempts += 1;

      if (!timingSafeEqualStr(rec.hash, hashOtp('reset', phone, cleanCode))) {
        return res.status(400).json({ error: 'رمز التحقق غير صحيح، حاول مرة أخرى.' });
      }
      otpStore.delete(key);

      const sb = getAdminSb();
      if (!sb) {
        return res.status(503).json({ error: 'الخادم يحتاج مفتاح SUPABASE_SERVICE_ROLE_KEY لتحديث كلمة السر تلقائيًا.' });
      }

      const user = await findAuthUserByPhone(sb, phone);
      if (!user) {
        return res.status(404).json({ error: 'لا يوجد حساب مسجّل بهذا الرقم.' });
      }

      const { error: updErr } = await sb.auth.admin.updateUserById(user.id, { password: pass });
      if (updErr) throw updErr;

      return res.json({ ok: true, email: user.email, phone });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'تعذر تحديث كلمة السر' });
    }
  });

  // In-app Pro subscription payment submission (Bankily / Sedad / Masrvi)
  app.post('/api/billing/submit', async (req, res) => {
    try {
      const { workspace_id, cycle, method, ref, phone, amount } = req.body || {};
      if (!workspace_id || !ref) return res.status(400).json({ error: 'بيانات الدفع ناقصة' });

      const { userSb } = await authenticateMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      const nextTa = {
        ...(ws.transfer_accounts || {}),
        _pro_payment_request: {
          cycle: cycle === 'annual' ? 'annual' : 'monthly',
          amount: String(amount || '').slice(0, 60),
          method: String(method || 'Bankily').slice(0, 30),
          ref: String(ref || '').trim().slice(0, 60),
          phone: normalizePhone(phone || ws.transfer_accounts?.phone || ''),
          submitted_at: new Date().toISOString()
        }
      };
      await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تسجيل طلب الاشتراك' });
    }
  });

  // Invoice Assistant agent endpoint (Pro 100/mo, Basic 1-month (30-day) free trial)
  app.post('/api/invoice-agent', async (req, res) => {
    const t0 = Date.now();
    aiInFlight += 1;
    try {
      const { workspace_id, messages, context } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(tryGetServiceSupabase(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial) {
        if (trial.expired) {
          return res.status(403).json({ error: 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.' });
        }
        await ensureTrialStarted(ws, db);
      }

      const out = await generateInvoiceReply({
        apiKey: process.env.AI_API_KEY || '',
        messages,
        context,
        timeoutMs: 36000
      });
      const ms = Date.now() - t0;
      res.setHeader('X-Response-Time-Ms', String(ms));
      if (out?.model) res.setHeader('X-AI-Model', String(out.model));
      console.log(`[api/invoice-agent] status=200 ms=${ms} model=${out?.model || 'unknown'} inFlight=${aiInFlight}`);
      return res.json({ ...out, elapsed_ms: ms });
    } catch (err) {
      const status = err.status || 500;
      const ms = Date.now() - t0;
      res.setHeader('X-Response-Time-Ms', String(ms));
      console.log(`[api/invoice-agent] status=${status} ms=${ms} inFlight=${aiInFlight}`);
      return res.status(status).json({ error: err.message || 'تعذر الاتصال بمساعد الفواتير' });
    } finally {
      aiInFlight = Math.max(0, aiInFlight - 1);
    }
  });

  // Inventory & Product Vision AI Assistant (photo + cost/selling price/qty extraction & inventory Q&A)
  app.post('/api/inventory-agent', async (req, res) => {
    const t0 = Date.now();
    aiInFlight += 1;
    try {
      const { workspace_id, message, messages, image_base64, image_mime, context } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(tryGetServiceSupabase(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial) {
        if (trial.expired) {
          return res.status(403).json({ error: 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.' });
        }
        await ensureTrialStarted(ws, db);
      }

      const cleanImg = typeof image_base64 === 'string' && image_base64.length < 7 * 1024 * 1024 ? image_base64 : '';
      const out = await generateInventoryReply({
        apiKey: process.env.AI_API_KEY || '',
        messages: Array.isArray(messages) ? messages : [],
        message: String(message || '').slice(0, 1000),
        imageBase64: cleanImg,
        imageMime: String(image_mime || 'image/jpeg'),
        context,
        timeoutMs: 52000
      });
      const ms = Date.now() - t0;
      res.setHeader('X-Response-Time-Ms', String(ms));
      if (out?.model) res.setHeader('X-AI-Model', String(out.model));
      console.log(`[api/inventory-agent] status=200 ms=${ms} model=${out?.model || 'unknown'} img=${cleanImg ? 1 : 0} inFlight=${aiInFlight}`);
      return res.json({ ...out, elapsed_ms: ms });
    } catch (err) {
      const status = err.status || 500;
      const ms = Date.now() - t0;
      res.setHeader('X-Response-Time-Ms', String(ms));
      console.log(`[api/inventory-agent] status=${status} ms=${ms} inFlight=${aiInFlight}`);
      return res.status(status).json({
        error: status === 504
          ? 'تعذّر تحليل الصورة ضمن المهلة الزمنية، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.'
          : (err.message || 'تعذّر تحليل الصورة، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.')
      });
    } finally {
      aiInFlight = Math.max(0, aiInFlight - 1);
    }
  });

  // 0. WhatsApp Companion Device QR / Pairing Code Endpoints (Pro 100/mo, Basic 1-month (30-day) free trial)
  app.post('/api/whatsapp/qr/start', async (req, res) => {
    try {
      const { workspace_id, pairing_phone, force } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.expired
            ? 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.'
            : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      let cfg = null;
      try {
        const cfgRes = await db
          .from('whatsapp_configs')
          .select('admin_enabled, auto_issue, greeting')
          .eq('workspace_id', workspace_id)
          .maybeSingle();
        cfg = cfgRes.data || null;
        if (cfg && cfg.admin_enabled === false) {
          return res.status(403).json({ error: 'تم إيقاف وكيل واتساب لهذا الحساب من إدارة رَواج' });
        }
      } catch {}

      // Cache shop catalog snapshot so QR bot always knows services/prices even without service_role
      try {
        const { data: svcs } = await db
          .from('services_or_pages')
          .select('id, name, default_price, category')
          .eq('workspace_id', workspace_id)
          .order('name');
        wsCache.set(workspace_id, { ws, cfg, services: svcs || [] });
      } catch {}

      if (serviceSb) {
        try {
          await serviceSb.from('whatsapp_configs').upsert({
            workspace_id,
            connection_mode: 'qr',
            shop_enabled: true,
            updated_at: new Date().toISOString()
          }, { onConflict: 'workspace_id' });
        } catch {}
      }

      const st = await qrManager.startSession(workspace_id, {
        pairingPhone: pairing_phone ? normalizePhone(pairing_phone) : '',
        force: Boolean(force)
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
      wsCache.delete(workspace_id);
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
          const training = await loadWorkspaceTraining(ws.id, ws, cfg);

          for (const msg of messages) {
            const customerPhone = String(msg?.from || '');
            let customerText = '';
            if (msg?.type === 'text' && msg?.text?.body) {
              customerText = String(msg.text.body).trim();
            } else if (msg?.type === 'audio' && msg?.audio?.id) {
              try {
                const metaRes = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(msg.audio.id)}`, {
                  headers: { Authorization: `Bearer ${accessToken}` }
                });
                const metaInfo = await metaRes.json().catch(() => ({}));
                if (metaInfo?.url) {
                  const audioRes = await fetch(metaInfo.url, { headers: { Authorization: `Bearer ${accessToken}` } });
                  if (audioRes.ok) {
                    const ab = Buffer.from(await audioRes.arrayBuffer());
                    const trAudio = await transcribeVoiceNote({
                      apiKey: process.env.AI_API_KEY || '',
                      audioBuffer: ab,
                      mimeType: msg.audio.mime_type || 'audio/ogg'
                    });
                    if (trAudio.text) customerText = `[رسالة صوتية]: ${trAudio.text}`;
                  }
                }
              } catch (aErr) {
                console.error('[meta-audio-transcribe]', aErr?.message || aErr);
              }
            }
            if (!customerText) continue;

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
              autoIssue: Boolean(cfg.auto_issue),
              training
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

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) return res.status(404).json({ error: 'مساحة العمل غير موجودة أو موقوفة' });

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.expired || allowance.isTrial
            ? 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.'
            : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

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

      const writeSb = serviceSb || db;
      const { error: upErr } = await writeSb
        .from('whatsapp_configs')
        .upsert(patch, { onConflict: 'workspace_id' });
      if (upErr) throw upErr;

      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر حفظ الإعدادات' });
    }
  });

  // 4. Authenticated Merchant: Test/Simulate WhatsApp Agent against real catalog (Pro or Basic 1-month trial)
  app.post('/api/whatsapp/simulate', async (req, res) => {
    try {
      const { workspace_id, message, customer_name, customer_phone, create_order } = req.body || {};
      if (!workspace_id || !message) return res.status(400).json({ error: 'الرسالة مطلوبة' });

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) {
        return res.status(403).json({ error: 'الحساب موقوف' });
      }

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.expired || allowance.isTrial
            ? 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.'
            : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      let cfg = null;
      try {
        const cfgRes = await db
          .from('whatsapp_configs')
          .select('auto_issue, greeting, training_data')
          .eq('workspace_id', workspace_id)
          .maybeSingle();
        cfg = cfgRes.data || null;
      } catch {}

      const { data: services } = await db
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');

      const training = await loadWorkspaceTraining(workspace_id, ws, cfg);
      wsCache.set(workspace_id, { ws, cfg, services: services || [], training });

      const simPhone = customer_phone || '22246000000';
      const memHistory = getChatMemory(workspace_id, simPhone);
      const clientHistory = Array.isArray(req.body?.history)
        ? req.body.history.slice(-14).map(m => ({
            direction: m?.direction === 'in' ? 'in' : 'out',
            body: String(m?.body || '').slice(0, 800)
          })).filter(m => m.body)
        : [];
      const simHistory = memHistory.length ? memHistory : clientHistory;
      const simOrders = getOrderCache(workspace_id, simPhone);

      const aiRes = await generateWhatsAppReply({
        apiKey: process.env.AI_API_KEY || '',
        shopName: ws.name,
        greeting: cfg?.greeting || '',
        services: services || [],
        transferAccounts: ws.transfer_accounts || {},
        history: simHistory,
        userMessage: String(message).slice(0, 1000),
        autoIssue: Boolean(cfg?.auto_issue),
        training,
        customerInvoices: simOrders.map(x => ({
          number: x.number,
          total: x.total,
          is_draft: x.is_draft,
          items: x.items,
          due_date: x.due_date
        }))
      });

      let invoice = null;
      let invoiceForMedia = null;
      if (create_order && aiRes.verifiedItems.length) {
        const orderTotal = aiRes.verifiedItems.reduce((a, b) => a + Number(b.unit_price || 0), 0);
        try {
          invoice = await createRawajOrderInvoice({
            sb: db,
            workspaceId: workspace_id,
            customerPhone: simPhone,
            customerName: customer_name || 'زبون تجريبي (واتساب)',
            verifiedItems: aiRes.verifiedItems,
            autoIssue: Boolean(cfg?.auto_issue)
          });
        } catch (invErr) {
          console.error('[wa-sim-inv]', invErr?.message);
        }
        const invNum = invoice?.number || `RW-${100 + Math.floor((Date.now() % 890) + 1)}`;
        const isDraft = invoice ? invoice.is_draft : !cfg?.auto_issue;
        invoiceForMedia = {
          shopName: ws.name,
          invoiceNumber: invNum,
          date: todayISO(0),
          dueDate: todayISO(3),
          customerName: customer_name || 'زبون تجريبي',
          customerPhone: simPhone,
          items: aiRes.verifiedItems,
          total: orderTotal,
          isDraft,
          transferAccounts: ws.transfer_accounts || {}
        };
        pushOrderCache(workspace_id, simPhone, {
          number: invNum,
          is_draft: isDraft,
          due_date: todayISO(3),
          date: todayISO(0),
          total: orderTotal,
          items: aiRes.verifiedItems.map(i => i.description).join(' + '),
          rawItems: aiRes.verifiedItems,
          customerName: customer_name || 'زبون تجريبي',
          customerPhone: simPhone
        });
      } else if (aiRes.sendInvoice && simOrders.length) {
        const target = simOrders[0];
        invoiceForMedia = {
          shopName: ws.name,
          invoiceNumber: target.number,
          date: target.date || todayISO(0),
          dueDate: target.due_date || todayISO(3),
          customerName: target.customerName || customer_name || 'زبون تجريبي',
          customerPhone: simPhone,
          items: target.rawItems || [{ description: target.items || 'خدمة', unit_price: target.total }],
          total: target.total,
          isDraft: target.is_draft,
          transferAccounts: ws.transfer_accounts || {}
        };
      }

      pushChatMemory(workspace_id, simPhone, 'in', String(message).slice(0, 1000));
      pushChatMemory(workspace_id, simPhone, 'out', aiRes.reply);

      let invoice_png_data_url = null;
      let invoice_pdf_data_url = null;
      let invoice_pdf_name = null;
      if (invoiceForMedia) {
        try {
          const media = await buildInvoiceMedia({
            invoiceData: invoiceForMedia,
            mediaMode: training.invoice_media,
            formatOverride: aiRes.mediaFormat
          });
          if (media.imageBuffer) {
            invoice_png_data_url = `data:image/png;base64,${media.imageBuffer.toString('base64')}`;
          }
          if (media.pdfBuffer) {
            invoice_pdf_data_url = `data:application/pdf;base64,${media.pdfBuffer.toString('base64')}`;
            invoice_pdf_name = `${invoiceForMedia.invoiceNumber}.pdf`;
          }
        } catch (mErr) {
          console.error('[wa-sim-media]', mErr?.message);
        }
      }

      if (allowance.isTrial) {
        try {
          await (serviceSb || db).from('whatsapp_messages').insert({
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
        ai_used: Boolean(aiRes.aiUsed),
        items: aiRes.verifiedItems,
        invoice,
        invoice_png_data_url,
        invoice_pdf_data_url,
        invoice_pdf_name
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذرت المحاكاة' });
    }
  });

  // 4b. Authenticated Merchant: Read or Save WhatsApp Agent Training (rules, instructions, invoice PNG/PDF mode)
  app.get('/api/whatsapp/training', async (req, res) => {
    try {
      const workspaceId = String(req.query.workspace_id || '');
      if (!workspaceId) return res.status(400).json({ error: 'workspace_id مطلوب' });
      const { userSb } = await authenticateMember(req, workspaceId);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspaceId, userSb);
      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('training_data').eq('workspace_id', workspaceId).maybeSingle();
        cfg = r.data || null;
      } catch {}
      const training = await loadWorkspaceTraining(workspaceId, ws, cfg);
      return res.json({ training });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر جلب بيانات التدريب' });
    }
  });

  app.post('/api/whatsapp/training', async (req, res) => {
    try {
      const { workspace_id, training } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });
      const { userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const saved = await saveWorkspaceTraining({ workspaceId: workspace_id, ws, db, serviceSb, training });
      return res.json({ ok: true, training: saved });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر حفظ التدريب' });
    }
  });

  // 4c. Authenticated Merchant: Interactive freeform chat (text) to train the WhatsApp Agent
  app.post('/api/whatsapp/train', async (req, res) => {
    try {
      const { workspace_id, message, history } = req.body || {};
      if (!workspace_id || !message) return res.status(400).json({ error: 'اكتب الرسالة أولًا' });
      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.' });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);

      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('training_data').eq('workspace_id', workspace_id).maybeSingle();
        cfg = r.data || null;
      } catch {}
      const current = await loadWorkspaceTraining(workspace_id, ws, cfg);

      const { data: services } = await db
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');

      const out = await trainWhatsAppAgent({
        apiKey: process.env.AI_API_KEY || '',
        shopName: ws.name,
        services: services || [],
        existingTraining: current,
        merchantMessage: String(message).slice(0, 1000),
        trainerHistory: Array.isArray(history) ? history : []
      });

      const nextRules = [...current.rules];
      for (const r of out.added_rules || []) {
        nextRules.push({
          id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          q: r.q,
          a: r.a
        });
      }
      const nextInstructions = out.append_instruction
        ? [current.instructions, out.append_instruction].filter(Boolean).join('\n')
        : current.instructions;

      const saved = await saveWorkspaceTraining({
        workspaceId: workspace_id,
        ws,
        db,
        serviceSb,
        training: {
          instructions: nextInstructions,
          rules: nextRules,
          invoice_media: current.invoice_media
        }
      });

      return res.json({
        reply: out.reply,
        added_rules: out.added_rules || [],
        training: saved
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر حفظ التدريب' });
    }
  });

  // 4c-voice. Authenticated Merchant: Send a Voice Note to train the WhatsApp Agent naturally!
  app.post('/api/whatsapp/train-voice', async (req, res) => {
    try {
      const { workspace_id, audio_base64, mime_type, history } = req.body || {};
      if (!workspace_id || !audio_base64) return res.status(400).json({ error: 'التسجيل الصوتي مطلوب' });
      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.' });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);

      const audioBuffer = Buffer.from(String(audio_base64), 'base64');
      if (!audioBuffer.length || audioBuffer.length > 7 * 1024 * 1024) {
        return res.status(400).json({ error: 'حجم التسجيل الصوتي غير مناسب (الحد الأقصى 7MB)' });
      }

      const { text: transcript } = await transcribeVoiceNote({
        apiKey: process.env.AI_API_KEY || '',
        audioBuffer,
        mimeType: mime_type || 'audio/webm'
      });
      if (!transcript) {
        return res.status(400).json({ error: 'لم أسمع صوتًا واضحًا في التسجيل، حاول التحدث بصوت أوضح.' });
      }

      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('training_data').eq('workspace_id', workspace_id).maybeSingle();
        cfg = r.data || null;
      } catch {}
      const current = await loadWorkspaceTraining(workspace_id, ws, cfg);

      const { data: services } = await db
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');

      const out = await trainWhatsAppAgent({
        apiKey: process.env.AI_API_KEY || '',
        shopName: ws.name,
        services: services || [],
        existingTraining: current,
        merchantMessage: transcript,
        trainerHistory: Array.isArray(history) ? history : []
      });

      const nextRules = [...current.rules];
      for (const r of out.added_rules || []) {
        nextRules.push({
          id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          q: r.q,
          a: r.a
        });
      }
      const nextInstructions = out.append_instruction
        ? [current.instructions, out.append_instruction].filter(Boolean).join('\n')
        : current.instructions;

      const saved = await saveWorkspaceTraining({
        workspaceId: workspace_id,
        ws,
        db,
        serviceSb,
        training: {
          instructions: nextInstructions,
          rules: nextRules,
          invoice_media: current.invoice_media
        }
      });

      return res.json({
        transcript,
        reply: out.reply,
        added_rules: out.added_rules || [],
        training: saved
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر سماع التسجيل الصوتي' });
    }
  });

  // 4c-simvoice. Authenticated Merchant: Test customer Voice Note in Simulator!
  app.post('/api/whatsapp/simulate-voice', async (req, res) => {
    try {
      const { workspace_id, audio_base64, mime_type } = req.body || {};
      if (!workspace_id || !audio_base64) return res.status(400).json({ error: 'التسجيل الصوتي مطلوب' });
      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.expired
            ? 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.'
            : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      const audioBuffer = Buffer.from(String(audio_base64), 'base64');
      const { text: transcript } = await transcribeVoiceNote({
        apiKey: process.env.AI_API_KEY || '',
        audioBuffer,
        mimeType: mime_type || 'audio/webm'
      });
      if (!transcript) {
        return res.status(400).json({ error: 'لم أسمع صوتًا واضحًا في التسجيل.' });
      }

      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('auto_issue, greeting, training_data').eq('workspace_id', workspace_id).maybeSingle();
        cfg = r.data || null;
      } catch {}
      const { data: services } = await db
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');
      const training = await loadWorkspaceTraining(workspace_id, ws, cfg);
      const simPhone = '22246000000';
      const simHistory = getChatMemory(workspace_id, simPhone);
      const simOrders = getOrderCache(workspace_id, simPhone);

      const aiRes = await generateWhatsAppReply({
        apiKey: process.env.AI_API_KEY || '',
        shopName: ws.name,
        greeting: cfg?.greeting || '',
        services: services || [],
        transferAccounts: ws.transfer_accounts || {},
        history: simHistory,
        userMessage: `[رسالة صوتية]: ${transcript}`,
        autoIssue: Boolean(cfg?.auto_issue),
        training,
        customerInvoices: simOrders.map(x => ({ number: x.number, total: x.total, is_draft: x.is_draft, items: x.items, due_date: x.due_date }))
      });

      pushChatMemory(workspace_id, simPhone, 'in', `[رسالة صوتية]: ${transcript}`);
      pushChatMemory(workspace_id, simPhone, 'out', aiRes.reply);

      return res.json({
        transcript,
        reply: aiRes.reply,
        items: aiRes.verifiedItems
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر سماع التسجيل الصوتي' });
    }
  });

  // 4d. Authenticated Merchant: Render and/or Send an Invoice as PNG Image or PDF via linked WhatsApp
  app.post('/api/whatsapp/send-invoice', async (req, res) => {
    try {
      const {
        workspace_id,
        invoice_number,
        customer_name,
        customer_phone,
        items,
        total,
        date,
        due_date,
        is_draft,
        format = 'image',
        send_to_whatsapp = false
      } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authenticateMember(req, workspace_id);
      const serviceSb = tryGetServiceSupabase();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.' });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);

      const invoiceData = {
        shopName: ws.name || 'رَواج',
        invoiceNumber: String(invoice_number || 'RW-101').slice(0, 20),
        date: String(date || todayISO(0)).slice(0, 10),
        dueDate: String(due_date || '').slice(0, 10),
        customerName: String(customer_name || 'عميل').slice(0, 60),
        customerPhone: String(customer_phone || '').slice(0, 24),
        items: Array.isArray(items) && items.length ? items : [{ description: 'خدمة', unit_price: Number(total || 0) }],
        total: Number(total || 0),
        isDraft: Boolean(is_draft),
        transferAccounts: ws.transfer_accounts || {}
      };

      const media = await buildInvoiceMedia({
        invoiceData,
        mediaMode: format,
        formatOverride: format
      });

      let sent = false;
      if (send_to_whatsapp) {
        await qrManager.sendMediaToPhone(workspace_id, normalizePhone(customer_phone), {
          text: `فاتورة رقم ${invoiceData.invoiceNumber} من ${invoiceData.shopName} — الإجمالي: ${invoiceData.total.toLocaleString('en-US')} أوقية`,
          imageBuffer: media.imageBuffer,
          imageCaption: `فاتورة رقم ${invoiceData.invoiceNumber} من ${invoiceData.shopName}`,
          pdfBuffer: media.pdfBuffer,
          pdfFileName: `${invoiceData.invoiceNumber}.pdf`,
          pdfCaption: `فاتورة ${invoiceData.invoiceNumber} — ${invoiceData.shopName}`
        });
        sent = true;
      }

      return res.json({
        ok: true,
        sent,
        png_data_url: media.imageBuffer ? `data:image/png;base64,${media.imageBuffer.toString('base64')}` : null,
        pdf_data_url: media.pdfBuffer ? `data:application/pdf;base64,${media.pdfBuffer.toString('base64')}` : null,
        pdf_name: `${invoiceData.invoiceNumber}.pdf`
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تجهيز أو إرسال الفاتورة' });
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
  app.use('/vendor', express.static(path.join(__dirname, 'vendor'), { maxAge: '7d' }));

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
