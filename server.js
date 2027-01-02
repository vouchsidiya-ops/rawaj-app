import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { resolveInvoiceState } from './lib/invoice-state.js';
import { encryptToken, decryptToken, verifyMetaSignature, timingSafeEqualStr } from './lib/crypto.js';
import { generateWhatsAppReply, trainWhatsAppAgent, normalizeTraining, transcribeVoiceNote, pickVariedGreeting, extractJson, extractTextFromGeminiParts } from './lib/whatsapp-ai.js';
import { WhatsAppQRManager } from './lib/whatsapp-qr.js';
import { generateInvoiceReply } from './lib/invoice-ai.js';
import { generateInventoryReply } from './lib/inventory-ai.js';
import { renderInvoicePng, renderInvoicePdf } from './lib/invoice-render.js';
import { compressImageBuffer, compressBase64Image } from './lib/image-compress.js';
import { runHedgedModels, fetchWithAbort } from './lib/ai-hedge.js';
import {
  normalizeMrPhoneStrict,
  verifyBankilyReceipt,
  verifyMobileMoneyReceipt,
  mergeCatalogWithStock,
  checkStockAvailability
} from './lib/bankily-verify.js';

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

export const STARTER_NO_AI_MSG = 'باقة التاجر (600 أوقية) لا تشمل مزايا الذكاء الاصطناعي ووكيل واتساب. ارتقِ إلى باقة Pro (1,100 أوقية) لتفعيلها.';
const TRIAL_EXPIRED_MSG = 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.';

export function isStarterWorkspace(ws, isAdmin = false) {
  if (isAdmin || ws?.plan === 'pro') return false;
  return ws?.plan === 'starter' || ws?.transfer_accounts?._plan_tier === 'starter';
}

export function getPlanQuotaLimit(plan, isAdmin = false) {
  return (isAdmin || plan === 'pro') ? MONTHLY_WA_LIMIT : MONTHLY_WA_LIMIT;
}

/**
 * Evaluate the 1-month (30-day) free PRO trial for Basic accounts.
 * Starter (600 MRU/mo) accounts have unlimited core tools WITHOUT AI/WhatsApp agent, so AI access is blocked (isStarter=true, expired=true).
 * Once 30 days pass (or if revoked), expired=true and PRO access ends automatically with zero charges.
 */
export function evaluateTrial(ws, isAdmin = false, nowMs = Date.now()) {
  if (isAdmin || ws?.plan === 'pro') {
    return { isTrial: false, isStarter: false, active: true, started: false, expired: false, remainingMs: Infinity, days: TRIAL_DAYS };
  }
  if (isStarterWorkspace(ws, isAdmin)) {
    return { isTrial: true, isStarter: true, active: false, started: true, expired: true, remainingMs: 0, days: TRIAL_DAYS };
  }
  const ta = ws?.transfer_accounts || {};
  const customDays = Number(ta._trial_days || 0);
  const days = customDays >= 1 && customDays <= 90 ? customDays : TRIAL_DAYS;
  const durMs = days * 24 * 60 * 60 * 1000;
  if (ta._trial_revoked) {
    return { isTrial: true, isStarter: false, active: false, started: true, expired: true, remainingMs: 0, days };
  }
  const startIso = typeof ta._trial_started_at === 'string' && ta._trial_started_at ? ta._trial_started_at : null;
  if (!startIso) {
    return { isTrial: true, isStarter: false, active: true, started: false, expired: false, remainingMs: durMs, days };
  }
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) {
    return { isTrial: true, isStarter: false, active: true, started: false, expired: false, remainingMs: durMs, days };
  }
  const remainingMs = Math.max(0, (startMs + durMs) - nowMs);
  return {
    isTrial: true,
    isStarter: false,
    active: remainingMs > 0,
    started: true,
    expired: remainingMs <= 0,
    remainingMs,
    days
  };
}

async function ensureTrialStarted(ws, db) {
  if (!ws || ws.plan === 'pro' || isStarterWorkspace(ws, false)) return;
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
    return { allowed: false, used: 0, limit: 0, isTrial: true, isStarter: Boolean(trial.isStarter), expired: true };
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
    if (error) return { allowed: true, used: 0, limit, isTrial: trial.isTrial, isStarter: false, expired: false };
    const used = count || 0;
    return { allowed: used < limit, used, limit, isTrial: trial.isTrial, isStarter: false, expired: false };
  } catch {
    return { allowed: true, used: 0, limit, isTrial: trial.isTrial, isStarter: false, expired: false };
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

async function sendMetaWhatsAppText({ phoneNumberId, accessToken, to, body, previewUrl = false }) {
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
      text: { preview_url: Boolean(previewUrl), body: String(body).slice(0, 4096) }
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Meta WhatsApp API HTTP ${resp.status}`);
    err.metaCode = data?.error?.code || null;
    err.status = resp.status >= 400 && resp.status < 500 ? 422 : 502;
    throw err;
  }
  return data;
}

async function sendMetaWhatsAppTemplate({ phoneNumberId, accessToken, to, templateName, languageCode = 'ar' }) {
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
      type: 'template',
      template: {
        name: String(templateName || '').trim(),
        language: { code: String(languageCode || 'ar') }
      }
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Meta WhatsApp Template API HTTP ${resp.status}`);
    err.metaCode = data?.error?.code || null;
    err.status = 422;
    throw err;
  }
  return data;
}

async function sendMetaWhatsAppMedia({
  phoneNumberId,
  accessToken,
  to,
  buffer,
  mimeType = 'image/jpeg',
  mediaType = 'image',
  caption = '',
  filename = 'file.jpg'
}) {
  const uploadUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/media`;
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), filename);

  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form
  });
  const upData = await upRes.json().catch(() => ({}));
  if (!upRes.ok || !upData?.id) {
    const err = new Error(upData?.error?.message || `Meta Media Upload HTTP ${upRes.status}`);
    err.metaCode = upData?.error?.code || null;
    err.status = 422;
    throw err;
  }

  const msgUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
  const mediaPayload = { id: upData.id };
  if (caption) mediaPayload.caption = String(caption).slice(0, 1024);
  if (mediaType === 'document' && filename) mediaPayload.filename = filename;

  const resp = await fetch(msgUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: mediaType,
      [mediaType]: mediaPayload
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Meta WhatsApp Media API HTTP ${resp.status}`);
    err.metaCode = data?.error?.code || null;
    err.status = 422;
    throw err;
  }
  return data;
}

async function downloadMetaMedia({ mediaId, accessToken }) {
  const metaRes = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const metaInfo = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !metaInfo?.url) {
    throw new Error(metaInfo?.error?.message || `Meta media lookup HTTP ${metaRes.status}`);
  }
  const fileRes = await fetch(metaInfo.url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!fileRes.ok) {
    throw new Error(`Meta media download HTTP ${fileRes.status}`);
  }
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  return {
    buffer,
    mimeType: metaInfo.mime_type || fileRes.headers.get('content-type') || 'application/octet-stream'
  };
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
        name: (customerName || 'زبون واتساب').slice(0, 80),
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
  const authMember = (req, workspaceId) => (
    typeof opts.authOverride === 'function'
      ? opts.authOverride(req, workspaceId)
      : authenticateMember(req, workspaceId)
  );
  const currentToday = () => (typeof opts.todayDateFn === 'function' ? opts.todayDateFn() : todayISO(0));

  // In-memory workspace snapshot cache, training cache, per-customer chat memory, orders & seen Bankily refs
  const wsCache = new Map();
  const trainingCache = new Map();
  const chatMemory = new Map();
  const orderCache = new Map();
  const seenPaymentRefs = new Map(); // workspaceId -> Set<normalizedRef>

  function cleanId(id) {
    return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function resolveWorkspaceAntiBan(ws, cfg) {
    if (cfg && cfg.qr_anti_ban !== undefined && cfg.qr_anti_ban !== null) {
      return Boolean(cfg.qr_anti_ban);
    }
    const ta = ws?.transfer_accounts || {};
    if (ta._wa_qr_anti_ban !== undefined && ta._wa_qr_anti_ban !== null) {
      return Boolean(ta._wa_qr_anti_ban);
    }
    return true; // Default ON (recommended)
  }

  function resolveWorkspaceAutoMarkPaid(ws, cfg) {
    if (cfg && cfg.auto_mark_paid !== undefined && cfg.auto_mark_paid !== null) {
      return Boolean(cfg.auto_mark_paid);
    }
    const ta = ws?.transfer_accounts || {};
    if (ta._wa_auto_mark_paid !== undefined && ta._wa_auto_mark_paid !== null) {
      return Boolean(ta._wa_auto_mark_paid);
    }
    return true; // Default: automatic by agent upon Bankily receipt verification (Section 6)
  }

  const PAY_METHOD_DISPLAY = {
    bankily: 'Bankily',
    sedad: 'Sedad',
    masrvi: 'Masrvi',
    cash: 'نقداً'
  };

  function formatPaymentRefBadge(payRow) {
    if (!payRow || typeof payRow !== 'object') return '';
    const mKey = String(payRow.method || payRow.m || '').trim().toLowerCase();
    const mLabel = PAY_METHOD_DISPLAY[mKey] || String(payRow.method || payRow.m || '').trim();
    const pDate = String(payRow.paid_at || payRow.d || '').trim().slice(0, 10);
    const ref = String(payRow.reference || payRow.r || '').trim();
    if (mLabel && pDate) return `${mLabel} · ${pDate}`;
    if (mLabel && ref) return `${mLabel} · ${ref}`;
    return mLabel || ref || pDate || '';
  }

  /**
   * Section 5 — Authoritative server-side invoice payment truth lookup from Supabase.
   * NEVER trusts client-omitted or stale payment_status: always re-fetches invoice,
   * items, and payments from the shop's DB records to compute real paid/unpaid/draft state.
   * Falls back defensively to client-supplied hints ONLY if the invoice isn't in DB.
   */
  async function resolveInvoicePaymentTruth({
    db,
    workspaceId,
    invoiceNumber,
    fallbackTotal = 0,
    fallbackIsDraft = false,
    fallbackPaymentStatus = '',
    fallbackPaymentRef = ''
  }) {
    const cleanNum = String(invoiceNumber || '').trim();
    const validFallbackStatus = ['paid', 'unpaid', 'draft'].includes(fallbackPaymentStatus)
      ? fallbackPaymentStatus
      : (fallbackIsDraft ? 'draft' : 'unpaid');
    const cleanFallbackRef = String(fallbackPaymentRef || '').trim().slice(0, 60);

    if (db && workspaceId && cleanNum) {
      try {
        const { data: invRow } = await db
          .from('invoices')
          .select('id, number, is_draft, due_date, created_at')
          .eq('workspace_id', workspaceId)
          .eq('number', cleanNum)
          .maybeSingle();

        if (invRow && invRow.id) {
          const [itemsRes, payRes] = await Promise.all([
            db.from('invoice_items').select('description, unit_price').eq('workspace_id', workspaceId).eq('invoice_id', invRow.id),
            db.from('payments').select('amount, method, reference, paid_at').eq('workspace_id', workspaceId).eq('invoice_id', invRow.id)
          ]);
          const itemRows = Array.isArray(itemsRes?.data) ? itemsRes.data : [];
          const payRows = Array.isArray(payRes?.data) ? payRes.data : [];

          const itemsSum = itemRows.reduce((a, b) => a + Number(b.unit_price || 0), 0);
          const effectiveTotal = itemsSum > 0 ? itemsSum : Number(fallbackTotal || 0);
          const paidTotal = payRows.reduce((a, b) => a + Number(b.amount || 0), 0);
          const remaining = Math.max(0, effectiveTotal - paidTotal);
          const isDraft = Boolean(invRow.is_draft);
          const isPaid = !isDraft && effectiveTotal > 0 && remaining <= 0.009;

          const sortedPay = payRows.slice().sort((a, b) => String(a.paid_at || '').localeCompare(String(b.paid_at || '')));
          const latestPay = sortedPay[sortedPay.length - 1] || null;
          const dbPayRef = latestPay ? formatPaymentRefBadge(latestPay) : '';

          return {
            found: true,
            id: invRow.id,
            isDraft,
            isPaid,
            total: effectiveTotal,
            paid: paidTotal,
            remaining,
            paymentStatus: isPaid ? 'paid' : (isDraft ? 'draft' : 'unpaid'),
            paymentRef: isPaid ? (dbPayRef || cleanFallbackRef) : ''
          };
        }
      } catch (err) {
        console.warn('[wa-inv-truth-lookup]', err?.message || err);
      }
    }

    const isDraftFb = validFallbackStatus === 'draft' || Boolean(fallbackIsDraft);
    const isPaidFb = !isDraftFb && validFallbackStatus === 'paid';
    return {
      found: false,
      id: null,
      isDraft: isDraftFb,
      isPaid: isPaidFb,
      total: Number(fallbackTotal || 0),
      paid: isPaidFb ? Number(fallbackTotal || 0) : 0,
      remaining: isPaidFb ? 0 : Number(fallbackTotal || 0),
      paymentStatus: isPaidFb ? 'paid' : (isDraftFb ? 'draft' : 'unpaid'),
      paymentRef: isPaidFb ? cleanFallbackRef : ''
    };
  }

  function recordSeenPaymentRef(workspaceId, ref) {
    const clean = String(ref || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!clean) return;
    let set = seenPaymentRefs.get(workspaceId);
    if (!set) {
      set = new Set();
      seenPaymentRefs.set(workspaceId, set);
    }
    set.add(clean);
  }

  function getSeenPaymentRefs(workspaceId) {
    return Array.from(seenPaymentRefs.get(workspaceId) || []);
  }

  // Persist WhatsApp companion credentials across Render restarts (whatsapp_sessions table + encrypted transfer_accounts fallback)
  const defaultWaStore = {
    async load(id) {
      const sb = getAdminSb();
      if (sb) {
        try {
          const { data, error } = await sb.from('whatsapp_sessions').select('files').eq('workspace_id', id).maybeSingle();
          if (!error && data?.files) return data.files;
        } catch {}
      }
      const cached = wsCache.get(id);
      const enc = cached?.ws?.transfer_accounts?._wa_qr_session_enc;
      if (enc) {
        try {
          const raw = decryptToken(enc, otpSecret);
          return JSON.parse(raw);
        } catch {}
      }
      return null;
    },
    async save(id, files) {
      if (!files?.['creds.json']) return;
      const sb = getAdminSb();
      if (sb) {
        try {
          await sb.from('whatsapp_sessions').upsert(
            { workspace_id: id, files, updated_at: new Date().toISOString() },
            { onConflict: 'workspace_id' }
          );
          return;
        } catch {}
      }
      const cached = wsCache.get(id);
      if (cached?.db && cached?.ws) {
        try {
          const slim = { 'creds.json': files['creds.json'] };
          const enc = encryptToken(JSON.stringify(slim), otpSecret);
          const nextTa = { ...(cached.ws.transfer_accounts || {}), _wa_qr_session_enc: enc };
          await cached.db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', id);
          cached.ws.transfer_accounts = nextTa;
        } catch {}
      }
    },
    async remove(id) {
      const sb = getAdminSb();
      if (sb) {
        try {
          await sb.from('whatsapp_sessions').delete().eq('workspace_id', id);
        } catch {}
      }
      const cached = wsCache.get(id);
      if (cached?.db && cached?.ws?.transfer_accounts?._wa_qr_session_enc) {
        try {
          const nextTa = { ...(cached.ws.transfer_accounts || {}) };
          delete nextTa._wa_qr_session_enc;
          await cached.db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', id);
          cached.ws.transfer_accounts = nextTa;
        } catch {}
      }
    },
    async listIds() {
      const sb = getAdminSb();
      if (!sb) return [];
      try {
        const { data } = await sb
          .from('whatsapp_configs')
          .select('workspace_id, qr_anti_ban')
          .eq('qr_connected', true)
          .eq('shop_enabled', true);
        if (Array.isArray(data) && data.length) {
          for (const row of data) {
            if (row.qr_anti_ban !== undefined && row.qr_anti_ban !== null) {
              qrManager.setAntiBan(row.workspace_id, Boolean(row.qr_anti_ban));
            }
          }
          return data.map(r => r.workspace_id);
        }
      } catch {}
      try {
        const { data } = await sb.from('whatsapp_sessions').select('workspace_id').limit(200);
        return (data || []).map(r => r.workspace_id);
      } catch {
        return [];
      }
    }
  };
  const waStore = opts.qrStore || defaultWaStore;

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

  async function appendOwnerAlert(db, ws, alert) {
    if (!ws) return;
    const prev = Array.isArray(ws.transfer_accounts?._wa_alerts) ? ws.transfer_accounts._wa_alerts : [];
    const entry = {
      id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...alert,
      created_at: new Date().toISOString()
    };
    const nextAlerts = [entry, ...prev].slice(0, 30);
    const nextTa = { ...(ws.transfer_accounts || {}), _wa_alerts: nextAlerts };
    ws.transfer_accounts = nextTa;
    const cached = wsCache.get(ws.id);
    if (cached?.ws) cached.ws.transfer_accounts = nextTa;
    if (db) {
      try {
        await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
      } catch {}
    }
  }

  async function deductInventoryStock(db, ws, items) {
    if (!ws || !Array.isArray(items) || !items.length) return;
    const inv = ws.transfer_accounts?._inventory;
    if (!inv || typeof inv.items !== 'object') return;
    let changed = false;
    const nextItems = { ...inv.items };
    for (const it of items) {
      const sid = it.service_id;
      if (!sid || !nextItems[sid]) continue;
      const cur = nextItems[sid];
      if (cur.qty !== undefined && cur.qty !== null) {
        const qtyToDeduct = Math.max(1, Number(it.qty || 1));
        nextItems[sid] = { ...cur, qty: Math.max(0, Number(cur.qty || 0) - qtyToDeduct) };
        changed = true;
      }
    }
    if (!changed) return;
    const nextTa = {
      ...(ws.transfer_accounts || {}),
      _inventory: { ...inv, items: nextItems }
    };
    ws.transfer_accounts = nextTa;
    const cached = wsCache.get(ws.id);
    if (cached?.ws) cached.ws.transfer_accounts = nextTa;
    if (db) {
      try {
        await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
      } catch {}
    }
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
    const idx = list.findIndex(x => x.number === invObj.number);
    if (idx >= 0) list[idx] = { ...list[idx], ...invObj };
    else list.unshift(invObj);
    if (list.length > 8) list.length = 8;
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

  async function loadCustomerInvoicesAndRefs(sb, ws, customerPhone, customerName) {
    const customerInvoices = [...getOrderCache(ws.id, customerPhone)];
    const existingRefs = new Set(getSeenPaymentRefs(ws.id));

    if (sb) {
      try {
        const { data: allPay } = await sb
          .from('payments')
          .select('invoice_id, amount, reference, method, paid_at')
          .eq('workspace_id', ws.id);
        const paidByInv = new Map();
        const latestPayByInv = new Map();
        for (const p of allPay || []) {
          if (p.reference) existingRefs.add(String(p.reference).trim().toLowerCase().replace(/\s+/g, ''));
          if (p.invoice_id) {
            paidByInv.set(p.invoice_id, (paidByInv.get(p.invoice_id) || 0) + Number(p.amount || 0));
            const prev = latestPayByInv.get(p.invoice_id);
            if (!prev || String(p.paid_at || '') >= String(prev.paid_at || '')) {
              latestPayByInv.set(p.invoice_id, p);
            }
          }
        }

        const phoneNorm = normalizePhone(customerPhone);
        const { data: cliRows } = await sb.from('clients').select('id, whatsapp').eq('workspace_id', ws.id);
        const cli = (cliRows || []).find(c => normalizePhone(c.whatsapp) === phoneNorm);
        if (cli) {
          const { data: invRows } = await sb
            .from('invoices')
            .select('id, number, is_draft, due_date, created_at, invoice_items(service_id, description, unit_price)')
            .eq('workspace_id', ws.id)
            .eq('client_id', cli.id)
            .order('created_at', { ascending: false })
            .limit(8);
          for (const row of invRows || []) {
            const itemsArr = Array.isArray(row.invoice_items) ? row.invoice_items : [];
            const total = itemsArr.reduce((a, b) => a + Number(b.unit_price || 0), 0);
            const paid = paidByInv.get(row.id) || 0;
            const remaining = Math.max(0, total - paid);
            const latestPay = latestPayByInv.get(row.id) || null;
            const normalized = {
              id: row.id,
              number: row.number,
              is_draft: Boolean(row.is_draft),
              due_date: row.due_date || todayISO(3),
              date: String(row.created_at || currentToday()).slice(0, 10),
              total,
              paid,
              remaining,
              paymentRef: latestPay ? formatPaymentRefBadge(latestPay) : '',
              items: itemsArr.map(i => i.description).join(' + '),
              rawItems: itemsArr,
              customerName: customerName || 'زبون واتساب',
              customerPhone
            };
            const existingIdx = customerInvoices.findIndex(x => x.number === row.number);
            if (existingIdx >= 0) customerInvoices[existingIdx] = normalized;
            else customerInvoices.push(normalized);
          }
        }
      } catch {}
    }

    return { customerInvoices, existingRefs: Array.from(existingRefs) };
  }

  /**
   * Shared incoming message processor for BOTH Baileys QR AND Meta Cloud API Webhook.
   * Supports: text, voice notes, images (product photos + Bankily payment screenshots),
   * 4-rule Bankily verification, strict inventory stock checks, and unpaid/paid invoice rendering.
   */
  async function processIncomingWhatsAppMessage({
    sb,
    db,
    ws,
    cfg,
    services,
    customerPhone,
    customerName,
    body = '',
    audioBuffer = null,
    audioMimeType = '',
    imageBuffer = null,
    imageMimeType = '',
    imageBase64 = '',
    logInbound = true
  }) {
    const training = await loadWorkspaceTraining(ws.id, ws, cfg);
    const stockServices = mergeCatalogWithStock(services || [], ws.transfer_accounts || {});

    // 1. Transcribe voice note if present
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
        console.error('[wa-voice-transcribe]', audioErr?.message || audioErr);
        return {
          replyPayload: 'استلمت رسالتك الصوتية، لكن تعذّر سماعها بوضوح هذه اللحظة. يمكنك إعادة إرسالها أو كتابة طلبك وسأجيبك فورًا.',
          finalReply: 'استلمت رسالتك الصوتية، لكن تعذّر سماعها بوضوح هذه اللحظة. يمكنك إعادة إرسالها أو كتابة طلبك وسأجيبك فورًا.',
          createdInvoice: null
        };
      }
      if (!effectiveBody) {
        return {
          replyPayload: 'لم أسمع كلامًا واضحًا في الرسالة الصوتية، هل يمكنك إعادتها أو كتابة سؤالك؟',
          finalReply: 'لم أسمع كلامًا واضحًا في الرسالة الصوتية، هل يمكنك إعادتها أو كتابة سؤالك؟',
          createdInvoice: null
        };
      }
    }

    // 2. Compress incoming image (<= 1024px, JPEG ~75, < 500 KB)
    let finalImageBase64 = '';
    let finalImageMime = 'image/jpeg';
    if (imageBuffer && Buffer.isBuffer(imageBuffer) && imageBuffer.length) {
      const comp = await compressImageBuffer(imageBuffer, {
        mimeType: imageMimeType || 'image/jpeg',
        maxEdge: 1024,
        quality: 75,
        maxBytes: 480 * 1024
      });
      finalImageBase64 = comp.base64;
      finalImageMime = comp.mimeType;
    } else if (imageBase64) {
      const comp = await compressBase64Image(imageBase64, imageMimeType || 'image/jpeg', {
        maxEdge: 1024,
        quality: 75,
        maxBytes: 480 * 1024
      });
      finalImageBase64 = comp.base64;
      finalImageMime = comp.mimeType;
    }

    if (!effectiveBody && !finalImageBase64) return null;
    const loggedBody = effectiveBody || '[صورة من الزبون]';

    // 3. Log incoming message & load conversation history
    let history = getChatMemory(ws.id, customerPhone);
    if (sb && logInbound) {
      try {
        await sb.from('whatsapp_messages').insert({
          workspace_id: ws.id,
          customer_phone: customerPhone,
          customer_name: customerName,
          direction: 'in',
          body: loggedBody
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

    // 4. Load customer's invoices (with paid/remaining balances) + workspace payment refs
    const { customerInvoices, existingRefs } = await loadCustomerInvoicesAndRefs(sb, ws, customerPhone, customerName);

    const today = currentToday();
    const aiRes = await generateWhatsAppReply({
      apiKey: process.env.AI_API_KEY || '',
      workspaceId: ws.id,
      shopName: ws.name,
      greeting: cfg?.greeting || '',
      services: stockServices,
      transferAccounts: ws.transfer_accounts || {},
      history,
      userMessage: effectiveBody,
      imageBase64: finalImageBase64,
      imageMime: finalImageMime,
      autoIssue: Boolean(cfg?.auto_issue),
      training,
      customerInvoices: customerInvoices.map(x => ({
        number: x.number,
        total: x.total,
        paid: x.paid || 0,
        remaining: x.remaining !== undefined ? x.remaining : x.total,
        is_draft: x.is_draft,
        items: x.items,
        due_date: x.due_date
      })),
      todayDate: today,
      caller: typeof opts.waAiCaller === 'function' ? opts.waAiCaller : null
    });

    let createdInvoice = null;
    let finalReply = aiRes.reply;
    let invoiceForMedia = null;
    let bankilyResult = null;
    let stockResult = null;

    // 5A. Bankily Payment Receipt Verification Branch (4 strict rules)
    if (aiRes.bankilyReceipt) {
      bankilyResult = verifyBankilyReceipt({
        receipt: aiRes.bankilyReceipt,
        shopBankilyNumber: ws.transfer_accounts?.bankily || '',
        customerInvoices,
        existingRefs,
        todayDate: today
      });
      finalReply = bankilyResult.reply;

      if (bankilyResult.outcome === 'paid_match') {
        const matchedInv = bankilyResult.invoice;
        const autoMarkPaid = resolveWorkspaceAutoMarkPaid(ws, cfg);
        const payDate = bankilyResult.date || today;
        const paidBadgeRef = formatPaymentRefBadge({
          method: 'bankily',
          paid_at: payDate,
          reference: bankilyResult.reference
        });

        if (autoMarkPaid) {
          recordSeenPaymentRef(ws.id, bankilyResult.reference);

          if (sb && matchedInv.id) {
            try {
              await sb.from('payments').insert({
                workspace_id: ws.id,
                invoice_id: matchedInv.id,
                amount: bankilyResult.amount,
                method: 'bankily',
                reference: bankilyResult.reference,
                paid_at: payDate
              });
            } catch (payErr) {
              console.error('[wa-bankily-pay-insert]', payErr?.message || payErr);
            }
          }

          // Update cached invoice to PAID and deduct stock
          const nextPaid = Number(matchedInv.paid || 0) + bankilyResult.amount;
          pushOrderCache(ws.id, customerPhone, {
            ...matchedInv,
            paid: nextPaid,
            remaining: Math.max(0, Number(matchedInv.total || 0) - nextPaid),
            paymentStatus: 'paid',
            paymentRef: paidBadgeRef
          });
          await deductInventoryStock(db || sb, ws, matchedInv.rawItems || []);

          invoiceForMedia = {
            shopName: ws.name,
            invoiceNumber: matchedInv.number,
            date: matchedInv.date || today,
            dueDate: matchedInv.due_date || today,
            customerName: matchedInv.customerName || customerName || 'زبون واتساب',
            customerPhone,
            items: matchedInv.rawItems || [{ description: matchedInv.items || 'طلب', unit_price: matchedInv.total }],
            total: matchedInv.total,
            isDraft: false,
            paymentStatus: 'paid',
            paymentRef: paidBadgeRef,
            transferAccounts: ws.transfer_accounts || {}
          };
        } else {
          // Manual mode ("يدوي مني"): DO NOT insert into payments, DO NOT mark paid, DO NOT send PAID invoice.
          bankilyResult = { ...bankilyResult, outcome: 'manual_confirm_pending', auto_mark_paid: false };
          finalReply = `تم استلام إيصال الدفع بنجاح ✓ (مرجع: ${bankilyResult.reference || '—'}) للفاتورة رقم ${matchedInv.number} بمبلغ ${Number(bankilyResult.amount || 0).toLocaleString('en-US')} أوقية، وبانتظار تأكيد صاحب المحل لتعليمها مدفوعة وإرسال الفاتورة المؤكدة.`;
          await appendOwnerAlert(db || sb, ws, {
            type: 'bankily_manual_confirm',
            customer_phone: customerPhone,
            customer_name: customerName || 'زبون واتساب',
            invoice_number: matchedInv.number,
            amount: bankilyResult.amount,
            reference: bankilyResult.reference,
            date: payDate,
            message: `استلام إيصال بانكيلي مطابق للفاتورة ${matchedInv.number} (${bankilyResult.amount} أوقية — مرجع ${bankilyResult.reference}) — وضع التعليم اليدوي مفعّل، راجع الفاتورة وعلّمها مدفوعة يدويًا.`
          });
        }
      } else if (bankilyResult.outcome === 'draft_payment') {
        recordSeenPaymentRef(ws.id, bankilyResult.reference);
        if (sb) {
          try {
            createdInvoice = await createRawajOrderInvoice({
              sb,
              workspaceId: ws.id,
              customerPhone,
              customerName,
              verifiedItems: [{
                service_id: null,
                description: `دفعة بانكيلي (مرجع: ${bankilyResult.reference} — ${bankilyResult.date || today})`,
                unit_price: bankilyResult.amount
              }],
              autoIssue: false
            });
          } catch (draftErr) {
            console.error('[wa-bankily-draft-inv]', draftErr?.message || draftErr);
          }
        }
        await appendOwnerAlert(db || sb, ws, {
          type: 'bankily_draft',
          customer_phone: customerPhone,
          customer_name: customerName || 'زبون واتساب',
          amount: bankilyResult.amount,
          reference: bankilyResult.reference,
          invoice_number: createdInvoice?.number || '',
          message: `استلام إيصال بانكيلي بمبلغ ${bankilyResult.amount} أوقية (مرجع ${bankilyResult.reference}) دون فاتورة مفتوحة — أُنشئت مسودة للمراجعة.`
        });
      } else {
        // Rejected (wrong recipient / duplicate ref / stale date / amount mismatch) -> NEVER mark paid!
        await appendOwnerAlert(db || sb, ws, {
          type: 'bankily_rejected',
          reason: bankilyResult.reason,
          customer_phone: customerPhone,
          customer_name: customerName || 'زبون واتساب',
          amount: bankilyResult.amount || 0,
          reference: bankilyResult.reference || '',
          message: `إيصال بانكيلي يحتاج مراجعة (${bankilyResult.reason}) من ${customerName || customerPhone}`
        });
      }
    } else if (aiRes.verifiedItems.length) {
      // 5B. Inventory Stock-Checked Selling Branch
      stockResult = checkStockAvailability(aiRes.verifiedItems, stockServices);
      if (!stockResult.allAvailable && stockResult.unavailableItems.length) {
        const u = stockResult.unavailableItems[0];
        const altLines = (u.alternatives || [])
          .map(a => `• ${a.name}: ${Number(a.price || 0).toLocaleString('en-US')} أوقية`)
          .join('\n');
        finalReply = `عذرًا، «${u.name}» غير متوفرة بالكمية المطلوبة حاليًا في مخزون ${ws.name} (المتوفر: ${u.availableQty}). وقد نبّهنا صاحب المحل لتوفيرها.` +
          (altLines ? `\n\nبدائل متوفرة لدينا الآن:\n${altLines}` : '');
        await appendOwnerAlert(db || sb, ws, {
          type: 'out_of_stock',
          customer_phone: customerPhone,
          customer_name: customerName || 'زبون واتساب',
          product: u.name,
          requested_qty: u.requestedQty,
          available_qty: u.availableQty,
          message: `الزبون طلب «${u.name}» (الكمية: ${u.requestedQty}) والمتوفر ${u.availableQty} فقط.`
        });
      } else {
        const orderTotal = aiRes.verifiedItems.reduce((a, b) => a + Number(b.unit_price || 0), 0);
        // Respect workspace auto_issue setting (true = issued unpaid invoice, false = draft for merchant approval)
        const shouldIssueUnpaid = Boolean(cfg?.auto_issue);
        if (sb) {
          try {
            createdInvoice = await createRawajOrderInvoice({
              sb,
              workspaceId: ws.id,
              customerPhone,
              customerName,
              verifiedItems: aiRes.verifiedItems,
              autoIssue: shouldIssueUnpaid
            });
          } catch (invErr) {
            console.error('[wa-create-inv]', invErr?.message || invErr);
          }
        }
        const invNum = createdInvoice?.number || `RW-${100 + Math.floor((Date.now() % 890) + 1)}`;
        const isDraftOrder = !shouldIssueUnpaid;
        invoiceForMedia = {
          shopName: ws.name,
          invoiceNumber: invNum,
          date: today,
          dueDate: todayISO(3),
          customerName: customerName || 'زبون واتساب',
          customerPhone,
          items: aiRes.verifiedItems,
          total: orderTotal,
          isDraft: isDraftOrder,
          paymentStatus: isDraftOrder ? 'draft' : 'unpaid',
          transferAccounts: ws.transfer_accounts || {}
        };
        pushOrderCache(ws.id, customerPhone, {
          id: createdInvoice?.id || null,
          number: invNum,
          is_draft: isDraftOrder,
          due_date: todayISO(3),
          date: today,
          total: orderTotal,
          paid: 0,
          remaining: orderTotal,
          paymentStatus: isDraftOrder ? 'draft' : 'unpaid',
          items: aiRes.verifiedItems.map(i => i.description).join(' + '),
          rawItems: aiRes.verifiedItems,
          customerName: customerName || 'زبون واتساب',
          customerPhone
        });
        const payNums = [
          ws.transfer_accounts?.bankily ? `بانكيلي: ${ws.transfer_accounts.bankily}` : '',
          ws.transfer_accounts?.sedad ? `سداد: ${ws.transfer_accounts.sedad}` : '',
          ws.transfer_accounts?.masrvi ? `مصرفي: ${ws.transfer_accounts.masrvi}` : ''
        ].filter(Boolean);
        if (!finalReply.includes(invNum)) {
          finalReply += `\n\n🧾 رقم الفاتورة: ${invNum} — لم يتم الدفع بعد (الإجمالي: ${orderTotal.toLocaleString('en-US')} أوقية)` +
            (payNums.length ? `\nأرقام الدفع: ${payNums.join(' | ')}\nبعد التحويل أرسل لقطة الإيصال لنؤكد الدفع ونرسل لك الفاتورة المدفوعة.` : '');
        }
      }
    } else {
      if (aiRes.outOfStockProduct) {
        await appendOwnerAlert(db || sb, ws, {
          type: 'out_of_stock',
          customer_phone: customerPhone,
          customer_name: customerName || 'زبون واتساب',
          product: aiRes.outOfStockProduct,
          message: `استفسار عن منتج غير متوفر: «${aiRes.outOfStockProduct}» من ${customerName || customerPhone}`
        });
      }
      if (aiRes.sendInvoice && customerInvoices.length) {
        const target = aiRes.sendInvoice === 'latest'
          ? customerInvoices[0]
          : (customerInvoices.find(x => x.number.toUpperCase() === aiRes.sendInvoice.toUpperCase()) || customerInvoices[0]);
        if (target) {
          const isPaid = Number(target.remaining ?? (Number(target.total || 0) - Number(target.paid || 0))) <= 0 && !target.is_draft;
          invoiceForMedia = {
            shopName: ws.name,
            invoiceNumber: target.number,
            date: target.date || today,
            dueDate: target.due_date || todayISO(3),
            customerName: target.customerName || customerName || 'زبون واتساب',
            customerPhone,
            items: target.rawItems || [{ description: target.items || 'خدمة', unit_price: target.total }],
            total: target.total,
            isDraft: Boolean(target.is_draft),
            paymentStatus: isPaid ? 'paid' : (target.is_draft ? 'draft' : 'unpaid'),
            paymentRef: target.paymentRef || '',
            transferAccounts: ws.transfer_accounts || {}
          };
        }
      }
    }

    pushChatMemory(ws.id, customerPhone, 'in', loggedBody);
    pushChatMemory(ws.id, customerPhone, 'out', finalReply);

    if (sb) {
      try {
        await sb.from('whatsapp_messages').insert({
          workspace_id: ws.id,
          customer_phone: customerPhone,
          customer_name: customerName,
          direction: 'out',
          body: finalReply,
          invoice_id: createdInvoice?.id || bankilyResult?.invoice?.id || null
        });
      } catch {}
    }

    let replyPayload = finalReply;
    if (invoiceForMedia) {
      try {
        const media = await buildInvoiceMedia({
          invoiceData: invoiceForMedia,
          mediaMode: training.invoice_media,
          formatOverride: aiRes.mediaFormat
        });
        if (media.imageBuffer || media.pdfBuffer) {
          replyPayload = {
            text: finalReply,
            imageBuffer: media.imageBuffer,
            imageCaption: finalReply,
            pdfBuffer: media.pdfBuffer,
            pdfFileName: `${invoiceForMedia.invoiceNumber}.pdf`,
            pdfCaption: `فاتورة ${invoiceForMedia.invoiceNumber} — ${ws.name}`
          };
        }
      } catch (mediaErr) {
        console.error('[wa-invoice-media]', mediaErr?.message || mediaErr);
      }
    }

    return {
      replyPayload,
      finalReply,
      createdInvoice,
      invoiceForMedia,
      bankilyResult,
      stockResult,
      aiUsed: Boolean(aiRes.aiUsed)
    };
  }

  const qrManager = new WhatsAppQRManager(async ({
    workspaceId,
    customerPhone,
    customerName,
    body,
    audioBuffer,
    audioMimeType,
    imageBuffer,
    imageMimeType
  }) => {
    const sb = getAdminSb();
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

    // Sync Anti-Ban setting dynamically without needing a QR re-scan
    qrManager.setAntiBan(ws.id, resolveWorkspaceAntiBan(ws, cfg));

    // Enforce 1-month (30-day) free trial automatically even without service_role!
    const trialCheck = evaluateTrial(ws, false);
    if (trialCheck.isTrial && trialCheck.expired) {
      qrManager.disconnect(ws.id).catch(() => {});
      return null;
    }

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

    const result = await processIncomingWhatsAppMessage({
      sb,
      db: sb || cached?.db || null,
      ws,
      cfg,
      services,
      customerPhone,
      customerName,
      body,
      audioBuffer,
      audioMimeType,
      imageBuffer,
      imageMimeType,
      logInbound: true
    });
    return result ? result.replyPayload : null;
  }, waStore, opts.qrOptions || {});

  // Expose qrManager on app instance for internal testing hooks
  app.locals.qrManager = qrManager;

  // Auto-resume previously linked WhatsApp sessions after a server restart / wake-up (Rule 6)
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(() => {
      qrManager.restorePersistedSessions().catch(err => console.error('[wa-resume]', err?.message || err));
    }, 3000);
  }

  // Strict CORS allowlist + HTTP security headers
  const ALLOWED_ORIGINS = new Set([
    'https://rawaj-app.onrender.com',
    'https://vouchsidiya-ops.github.io',
    'https://rawaj.mr',
    'https://www.rawaj.mr',
    ...String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  ]);
  const isProdEnv = () => process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const isHttps = req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = String(req.headers.origin || '');
    const isLocalOrigin = !isProdEnv() && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const allowed = origin && (ALLOWED_ORIGINS.has(origin) || isLocalOrigin);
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

  // Preserve raw body for Meta HMAC-SHA256 webhook signature verification (10mb supports photos & voice notes)
  app.use(express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  // Lightweight per-IP sliding window rate limiter + monthly per-workspace AI fair-use cap + webhook dedup
  const rateBuckets = new Map();
  const aiMonthlyUsage = new Map();
  const seenWebhookMsgIds = new Set();

  function clientIpKey(req) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return xff || String(req.ip || req.socket?.remoteAddress || 'local');
  }

  function checkRateLimit(bucket, req, defaultMax, defaultWindowMs) {
    const ov = opts.rateLimitOverrides?.[bucket];
    const maxReq = Number(ov?.max || defaultMax);
    const windowMs = Number(ov?.windowMs || defaultWindowMs);
    const now = Date.now();
    if (rateBuckets.size > 2000) {
      for (const [k, rec] of rateBuckets) {
        if (now >= rec.resetAt) rateBuckets.delete(k);
      }
    }
    const key = `${bucket}:${clientIpKey(req)}`;
    let rec = rateBuckets.get(key);
    if (!rec || now >= rec.resetAt) {
      rec = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, rec);
    }
    rec.count += 1;
    if (rec.count > maxReq) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)) };
    }
    return { ok: true, retryAfterSec: 0 };
  }

  function consumeAiMonthlyCap(workspaceId, kind, isAdmin = false) {
    const defaults = { invoice: 100, inventory: 100, train: 50 };
    const limit = Number(opts.aiMonthlyCaps?.[kind] ?? defaults[kind] ?? 100);
    if (isAdmin) return { allowed: true, used: 0, limit };
    const monthKey = new Date().toISOString().slice(0, 7);
    const key = `${monthKey}:${workspaceId}:${kind}`;
    const used = aiMonthlyUsage.get(key) || 0;
    if (used >= limit) {
      return { allowed: false, used, limit };
    }
    aiMonthlyUsage.set(key, used + 1);
    return { allowed: true, used: used + 1, limit };
  }

  function pruneOtpStore() {
    if (otpStore.size <= 200) return;
    const now = Date.now();
    for (const [k, rec] of otpStore) {
      if (!rec || now > rec.expiresAt) otpStore.delete(k);
    }
  }

  function markWebhookMsgSeen(msgId) {
    if (!msgId) return false;
    const id = String(msgId);
    if (seenWebhookMsgIds.has(id)) return true;
    seenWebhookMsgIds.add(id);
    if (seenWebhookMsgIds.size > 5000) {
      const oldest = seenWebhookMsgIds.values().next().value;
      if (oldest) seenWebhookMsgIds.delete(oldest);
    }
    return false;
  }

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
      await qrManager.sendDirectToPhone(qrWsId, phone, { text });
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
          candidateEmails.push(String(ta._signup_email).trim().toLowerCase());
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
      version: 'v54',
      cors: true,
      starter_plan_supported: true,
      trial_start_endpoint_supported: true,
      receipt_scanner_supported: true,
      thermal_print_supported: true,
      backup_restore_supported: true,
      barcode_pos_supported: true,
      offline_pwa_supported: true,
      whatsapp_qr_supported: true,
      whatsapp_voice_supported: Boolean(aiKey),
      whatsapp_vision_supported: Boolean(aiKey),
      bankily_verify_supported: true,
      invoice_truth_check_supported: true,
      auto_mark_paid_toggle_supported: true,
      merchant_direct_send_supported: true,
      qr_anti_ban_supported: true,
      whatsapp_webhook_configured: Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.META_APP_SECRET),
      whatsapp_otp_configured: Boolean(opts.otpSender || otpMeta || otpQr),
      ai_configured: Boolean(aiKey),
      ai_key_valid_format: aiKeyValidFormat,
      ai_primary_model: 'gemini-3.5-flash-lite',
      ai_hedge_model: 'gemini-3.8-flash',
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
      const rl = checkRateLimit('register', req, 10, 15 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'تم تجاوز عدد محاولات التسجيل — يرجى الانتظار قليلاً ثم المحاولة.' });
      }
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

      const authEmail = optEmail && /^[^\s@'"<>\\]+@[^\s@'"<>\\]+\.[^\s@'"<>\\]+$/.test(optEmail) ? optEmail : phoneToSynthEmail(phone);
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
        const nowIso = new Date().toISOString();
        const ta = {
          phone,
          ...(cleanOwner ? { _owner_name: cleanOwner } : {}),
          ...(cleanAvatar ? { _avatar: cleanAvatar, _avatar_fit: cleanFit } : {}),
          _signup_source: 'self',
          _signup_at: nowIso,
          _signup_email: authEmail,
          _trial_days: TRIAL_DAYS,
          _trial_started_at: nowIso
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
      const rl = checkRateLimit('send_otp', req, 6, 15 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'تم تجاوز عدد طلبات الرمز — انتظر قليلاً ثم حاول مجددًا.' });
      }
      pruneOtpStore();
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
      const rl = checkRateLimit('verify_otp', req, 15, 15 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'تم تجاوز عدد محاولات التحقق — انتظر قليلاً.' });
      }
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
      const rl = checkRateLimit('reset_pass', req, 15, 15 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'تم تجاوز عدد المحاولات — انتظر قليلاً.' });
      }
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

  // In-app Pro / Starter subscription payment submission (Bankily / Sedad / Masrvi)
  app.post('/api/billing/submit', async (req, res) => {
    try {
      const { workspace_id, tier, cycle, method, ref, phone, amount } = req.body || {};
      if (!workspace_id || !ref) return res.status(400).json({ error: 'بيانات الدفع ناقصة' });

      const { userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      const cleanTier = tier === 'starter' ? 'starter' : 'pro';
      const nextTa = {
        ...(ws.transfer_accounts || {}),
        _pro_payment_request: {
          tier: cleanTier,
          cycle: cycle === 'annual' ? 'annual' : 'monthly',
          amount: String(amount || '').slice(0, 60),
          method: String(method || 'Bankily').slice(0, 30),
          ref: String(ref || '').trim().slice(0, 60),
          phone: normalizePhone(phone || ws.transfer_accounts?.phone || ''),
          submitted_at: new Date().toISOString()
        }
      };
      await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
      ws.transfer_accounts = nextTa;
      wsCache.delete(ws.id);
      return res.json({ ok: true, tier: cleanTier });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تسجيل طلب الاشتراك' });
    }
  });

  // DB-lock-safe 1-month Pro free trial activation (uses service_role so merchant client never mutates locked keys directly)
  app.post('/api/trial/start', async (req, res) => {
    try {
      const { workspace_id } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });

      const trial = evaluateTrial(ws, isAdmin);
      if (!trial.isTrial) {
        return res.json({ ok: true, plan: 'pro', trial_started_at: null });
      }
      if (trial.expired) {
        return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
      }
      await ensureTrialStarted(ws, db);
      wsCache.delete(ws.id);
      return res.json({
        ok: true,
        plan: 'basic',
        trial_started_at: ws.transfer_accounts?._trial_started_at || null,
        trial_days: trial.days
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تفعيل التجربة المجانية' });
    }
  });

  // In-app AI mobile-money receipt screenshot verifier (Bankily / Sedad / Masrvi) — Pro & 30-day Trial
  app.post('/api/payments/verify-receipt', async (req, res) => {
    const t0 = Date.now();
    aiInFlight += 1;
    try {
      const rl = checkRateLimit('ai', req, 30, 10 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'طلبات سريعة جدًا — انتظر بضع ثوانٍ ثم حاول مجددًا.' });
      }
      const { workspace_id, image_base64, image_mime, expected_amount, method_hint } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });
      if (typeof image_base64 !== 'string' || image_base64.trim().length < 20) {
        return res.status(400).json({ error: 'أرفق صورة إيصال صالحة للفحص.' });
      }

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial) {
        if (trial.expired) {
          return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
        }
        await ensureTrialStarted(ws, db);
      }

      const cap = consumeAiMonthlyCap(ws.id, 'receipt', isAdmin);
      if (!cap.allowed) {
        return res.status(429).json({ error: `بلغت الحد الشهري العادل لفاحص الإيصالات (${cap.limit} طلب/شهر).` });
      }

      const comp = await compressBase64Image(image_base64, String(image_mime || 'image/jpeg'), {
        maxEdge: 1024,
        quality: 75,
        maxBytes: 450 * 1024
      });

      const apiKey = String(process.env.AI_API_KEY || '').trim();
      const promptText = [
        'اقرأ لقطة شاشة إيصال التحويل المالي الموريتاني (Bankily أو Sedad أو Masrvi) بدقة عالية وأعد JSON فقط بدون أي شرح خارج JSON:',
        '{"is_receipt":true|false,"method":"bankily"|"sedad"|"masrvi","amount":number,"reference":"string","date":"YYYY-MM-DD","time":"HH:MM","sender":"string","recipient":"string"}',
        'قواعد صارمة:',
        '- استخرج المبلغ بالأوقية الجديدة (MRU) كرقم فقط.',
        '- استخرج رقم العملية/المرجع (Reference / ID / N° Opération) بدقة تامة.',
        '- استخرج رقم/اسم المستلم (Beneficiary / Destinataire / المستلم).',
        '- استخرج التاريخ بصيغة YYYY-MM-DD (إن كان يوم/شهر/سنة حوّله إلى YYYY-MM-DD).',
        '- إذا لم تكن الصورة إيصال تحويل مالي، اجعل is_receipt=false.'
      ].join('\n');

      let rawReply = '';
      let usedModel = 'custom';
      if (typeof opts.receiptAiCaller === 'function') {
        rawReply = await opts.receiptAiCaller({
          imageBase64: comp.base64,
          imageMime: comp.mimeType,
          prompt: promptText,
          methodHint: method_hint || 'bankily'
        });
      } else {
        if (!apiKey || apiKey.length < 20) {
          return res.status(503).json({ error: 'مفتاح الذكاء الاصطناعي غير مضبوط على الخادم لفحص الإيصالات.' });
        }
        const hedged = await runHedgedModels({
          models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'],
          hedgeDelayMs: 6500,
          primaryTimeoutMs: 26000,
          backupTimeoutMs: 22000,
          totalTimeoutMs: 48000,
          runModel: async (model, { signal, timeoutMs }) => {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
            const r = await fetchWithAbort(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { text: promptText },
                    { inlineData: { mimeType: comp.mimeType || 'image/jpeg', data: comp.base64 } }
                  ]
                }],
                generationConfig: { temperature: 0.1, maxOutputTokens: 320 }
              })
            }, timeoutMs, signal);
            if (!r.ok) {
              const errTxt = await r.text().catch(() => '');
              const e = new Error(`Gemini ${r.status}: ${errTxt.slice(0, 160)}`);
              e.status = r.status;
              throw e;
            }
            const data = await r.json();
            const txt = extractTextFromGeminiParts(data?.candidates?.[0]?.content?.parts || []);
            if (!txt) throw new Error('رد فارغ من نموذج الرؤية');
            return txt;
          }
        });
        rawReply = hedged.result;
        usedModel = hedged.model;
      }

      let parsedReceipt = {};
      if (typeof rawReply === 'object' && rawReply !== null) {
        parsedReceipt = rawReply;
      } else {
        const rawTxt = String(rawReply || '').trim();
        const fenced = rawTxt.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const cand = fenced ? fenced[1].trim() : rawTxt;
        const sIdx = cand.indexOf('{');
        const eIdx = cand.lastIndexOf('}');
        if (sIdx !== -1 && eIdx > sIdx) {
          try { parsedReceipt = JSON.parse(cand.slice(sIdx, eIdx + 1)); } catch (_) {}
        }
      }

      const existingRefs = new Set(getSeenPaymentRefs(ws.id));
      if (db) {
        try {
          const { data: payRows } = await db
            .from('payments')
            .select('reference')
            .eq('workspace_id', ws.id)
            .order('created_at', { ascending: false })
            .limit(300);
          if (Array.isArray(payRows)) {
            for (const pr of payRows) {
              if (pr?.reference) existingRefs.add(String(pr.reference));
            }
          }
        } catch (_) {}
      }

      const verification = verifyMobileMoneyReceipt({
        receipt: parsedReceipt,
        methodHint: method_hint || 'bankily',
        shopAccounts: ws.transfer_accounts || {},
        expectedAmount: Number(expected_amount || 0),
        existingRefs: Array.from(existingRefs),
        todayDate: currentToday()
      });

      const ms = Date.now() - t0;
      res.setHeader('X-Response-Time-Ms', String(ms));
      res.setHeader('X-AI-Model', String(usedModel));
      return res.json({ ok: true, verification, model: usedModel, elapsed_ms: ms });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذّر فحص صورة الإيصال' });
    } finally {
      aiInFlight = Math.max(0, aiInFlight - 1);
    }
  });

  // Admin-only 3-tier plan switcher (basic | starter | pro) — zero-migration safe via transfer_accounts._plan_tier
  app.post('/api/admin/set-plan', async (req, res) => {
    try {
      const { workspace_id, tier } = req.body || {};
      const cleanTier = tier === 'pro' ? 'pro' : tier === 'starter' ? 'starter' : tier === 'basic' ? 'basic' : '';
      if (!workspace_id || !cleanTier) return res.status(400).json({ error: 'بيانات الباقة غير صالحة' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      if (!isAdmin) return res.status(403).json({ error: 'هذا الإجراء للمشرف فقط' });

      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      const dbPlan = cleanTier === 'pro' ? 'pro' : 'basic';
      const nextTa = { ...(ws.transfer_accounts || {}) };
      if (cleanTier === 'starter') {
        nextTa._plan_tier = 'starter';
        nextTa._trial_revoked = true;
      } else {
        delete nextTa._plan_tier;
        if (cleanTier === 'pro') delete nextTa._trial_revoked;
      }
      const { error } = await db
        .from('workspaces')
        .update({ plan: dbPlan, transfer_accounts: nextTa })
        .eq('id', ws.id);
      if (error) throw error;
      ws.plan = dbPlan;
      ws.transfer_accounts = nextTa;
      wsCache.delete(ws.id);
      return res.json({ ok: true, tier: cleanTier, plan: dbPlan });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تحديث الباقة' });
    }
  });

  // Invoice Assistant agent endpoint (Pro 100/mo fair-use, Basic 1-month (30-day) free trial; blocked on Starter 600)
  app.post('/api/invoice-agent', async (req, res) => {
    const t0 = Date.now();
    aiInFlight += 1;
    try {
      const rl = checkRateLimit('ai', req, 30, 10 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'طلبات سريعة جدًا — انتظر بضع ثوانٍ ثم حاول مجددًا.' });
      }
      const { workspace_id, messages, context } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial) {
        if (trial.expired) {
          return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
        }
        await ensureTrialStarted(ws, db);
      }

      const cap = consumeAiMonthlyCap(ws.id, 'invoice', isAdmin);
      if (!cap.allowed) {
        return res.status(429).json({ error: `بلغت الحد الشهري العادل لمساعد الفواتير (${cap.limit} طلب/شهر). يُعاد تعيين الحصة تلقائيًا بداية الشهر القادم.` });
      }

      const out = await generateInvoiceReply({
        apiKey: process.env.AI_API_KEY || '',
        messages,
        context,
        caller: opts.invoiceAiCaller || undefined,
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
      const rl = checkRateLimit('ai', req, 30, 10 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'طلبات سريعة جدًا — انتظر بضع ثوانٍ ثم حاول مجددًا.' });
      }
      const { workspace_id, message, messages, image_base64, image_mime, context } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial) {
        if (trial.expired) {
          return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
        }
        await ensureTrialStarted(ws, db);
      }

      const cap = consumeAiMonthlyCap(ws.id, 'inventory', isAdmin);
      if (!cap.allowed) {
        return res.status(429).json({ error: `بلغت الحد الشهري العادل لوكيل المخزون (${cap.limit} طلب/شهر). يُعاد تعيين الحصة تلقائيًا بداية الشهر القادم.` });
      }

      const cleanImg = typeof image_base64 === 'string' && image_base64.length < 10 * 1024 * 1024 ? image_base64 : '';
      const out = await generateInventoryReply({
        apiKey: process.env.AI_API_KEY || '',
        messages: Array.isArray(messages) ? messages : [],
        message: String(message || '').slice(0, 1000),
        imageBase64: cleanImg,
        imageMime: String(image_mime || 'image/jpeg'),
        context,
        caller: opts.inventoryAiCaller || null,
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
      const geminiStatus = err.geminiStatus || (status !== 504 ? status : null);
      const geminiModel = err.geminiModel || null;
      res.setHeader('X-Response-Time-Ms', String(ms));
      console.log(`[api/inventory-agent] status=${status} geminiStatus=${geminiStatus || '-'} model=${geminiModel || '-'} ms=${ms} inFlight=${aiInFlight}`);
      const isTimeout = status === 504 || err?.code === 'AI_TIMEOUT';
      const detail = err.geminiMessage || err.message || '';
      const userError = isTimeout
        ? 'تعذّر تحليل الصورة ضمن المهلة الزمنية، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.'
        : (detail || 'تعذّر تحليل الصورة، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.');
      return res.status(status).json({
        error: userError,
        gemini_status: geminiStatus,
        model: geminiModel
      });
    } finally {
      aiInFlight = Math.max(0, aiInFlight - 1);
    }
  });

  // 0. WhatsApp Companion Device QR / Pairing Code Endpoints (Pro 100/mo, Basic 1-month (30-day) free trial; blocked on Starter 600)
  app.post('/api/whatsapp/qr/start', async (req, res) => {
    try {
      const { workspace_id, pairing_phone, force } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isStarter
            ? STARTER_NO_AI_MSG
            : allowance.expired
              ? TRIAL_EXPIRED_MSG
              : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      let cfg = null;
      try {
        const cfgRes = await db
          .from('whatsapp_configs')
          .select('*')
          .eq('workspace_id', workspace_id)
          .maybeSingle();
        cfg = cfgRes.data || null;
        if (cfg && cfg.admin_enabled === false) {
          return res.status(403).json({ error: 'تم إيقاف وكيل واتساب لهذا الحساب من إدارة رَواج' });
        }
      } catch {}

      const antiBan = resolveWorkspaceAntiBan(ws, cfg);
      qrManager.setAntiBan(workspace_id, antiBan);

      // Cache shop catalog snapshot so QR bot always knows services/prices even without service_role
      try {
        const { data: svcs } = await db
          .from('services_or_pages')
          .select('id, name, default_price, category')
          .eq('workspace_id', workspace_id)
          .order('name');
        wsCache.set(workspace_id, { ws, db, cfg, services: svcs || [] });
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
      return res.json({ ...st, qr_anti_ban: qrManager.isAntiBanEnabled(workspace_id) });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر توليد رمز QR' });
    }
  });

  app.get('/api/whatsapp/qr/status', async (req, res) => {
    try {
      const workspaceId = String(req.query.workspace_id || '');
      if (!workspaceId) return res.status(400).json({ error: 'workspace_id مطلوب' });
      const { userSb } = await authMember(req, workspaceId);
      const serviceSb = getAdminSb();
      let antiBan = qrManager.isAntiBanEnabled(workspaceId);
      try {
        const { ws, db } = await loadWorkspace(serviceSb, workspaceId, userSb);
        let cfg = null;
        try {
          const r = await db.from('whatsapp_configs').select('qr_anti_ban').eq('workspace_id', workspaceId).maybeSingle();
          cfg = r.data || null;
        } catch {}
        antiBan = resolveWorkspaceAntiBan(ws, cfg);
        qrManager.setAntiBan(workspaceId, antiBan);
      } catch {}

      const st = qrManager.getStatus(workspaceId);
      if (st.status === 'connected' && serviceSb) {
        try {
          await serviceSb.from('whatsapp_configs').upsert({
            workspace_id: workspaceId,
            connection_mode: 'qr',
            qr_connected: true,
            display_phone: st.phone || '',
            shop_enabled: true,
            updated_at: new Date().toISOString()
          }, { onConflict: 'workspace_id' });
        } catch {}
      }
      return res.json({ ...st, qr_anti_ban: antiBan });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر جلب الحالة' });
    }
  });

  app.post('/api/whatsapp/qr/disconnect', async (req, res) => {
    try {
      const { workspace_id } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });
      await authMember(req, workspace_id);
      const st = await qrManager.disconnect(workspace_id);
      wsCache.delete(workspace_id);
      const serviceSb = getAdminSb();
      if (serviceSb) {
        try {
          await serviceSb.from('whatsapp_configs').update({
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

  // 2. Meta WhatsApp Cloud API Incoming Messages Webhook (POST — text, audio, AND images!)
  app.post('/api/whatsapp/webhook', async (req, res) => {
    try {
      const appSecret = process.env.META_APP_SECRET;
      const sig = req.headers['x-hub-signature-256'];
      if (!verifyMetaSignature(req.rawBody, sig, appSecret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }

      const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
      const sb = getAdminSb();
      if (!sb) return res.status(503).json({ error: 'Database service client unavailable' });

      const metaSend = typeof opts.metaSender === 'function'
        ? opts.metaSender
        : async (call) => {
            if (call.kind === 'media') return sendMetaWhatsAppMedia(call);
            if (call.kind === 'template') return sendMetaWhatsAppTemplate(call);
            return sendMetaWhatsAppText(call);
          };
      const metaDownload = typeof opts.metaMediaDownloader === 'function'
        ? opts.metaMediaDownloader
        : downloadMetaMedia;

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

          const { data: ws } = await sb
            .from('workspaces')
            .select('*')
            .eq('id', cfg.workspace_id)
            .single();

          if (!ws || ws.active === false) continue;

          // Enforce 100/month Pro quota & 1-month trial on text, audio, AND image messages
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
            if (msg?.id && markWebhookMsgSeen(msg.id)) continue;
            const customerPhone = String(msg?.from || '');
            let customerText = '';
            let audioBuffer = null;
            let audioMimeType = '';
            let imageBuffer = null;
            let imageMimeType = '';

            if (msg?.type === 'text' && msg?.text?.body) {
              customerText = String(msg.text.body).trim();
            } else if (msg?.type === 'audio' && msg?.audio?.id) {
              try {
                const dl = await metaDownload({ mediaId: msg.audio.id, accessToken });
                audioBuffer = dl.buffer;
                audioMimeType = msg.audio.mime_type || dl.mimeType || 'audio/ogg';
              } catch (aErr) {
                console.error('[meta-audio-dl]', aErr?.message || aErr);
              }
            } else if (msg?.type === 'image' && msg?.image?.id) {
              customerText = String(msg.image.caption || '').trim();
              try {
                const dl = await metaDownload({ mediaId: msg.image.id, accessToken });
                imageBuffer = dl.buffer;
                imageMimeType = msg.image.mime_type || dl.mimeType || 'image/jpeg';
              } catch (iErr) {
                console.error('[meta-image-dl]', iErr?.message || iErr);
              }
            }
            if (!customerText && !audioBuffer && !imageBuffer) continue;

            const contact = contacts.find(c => String(c.wa_id) === customerPhone);
            const customerName = contact?.profile?.name || '';

            const result = await processIncomingWhatsAppMessage({
              sb,
              db: sb,
              ws,
              cfg,
              services: services || [],
              customerPhone,
              customerName,
              body: customerText,
              audioBuffer,
              audioMimeType,
              imageBuffer,
              imageMimeType,
              logInbound: true
            });
            if (!result) continue;

            const payload = result.replyPayload;
            if (typeof payload === 'string') {
              await metaSend({
                kind: 'text',
                phoneNumberId: cfg.phone_number_id,
                accessToken,
                to: customerPhone,
                body: payload
              });
            } else if (payload && typeof payload === 'object') {
              if (payload.imageBuffer) {
                await metaSend({
                  kind: 'media',
                  phoneNumberId: cfg.phone_number_id,
                  accessToken,
                  to: customerPhone,
                  buffer: payload.imageBuffer,
                  mimeType: 'image/png',
                  mediaType: 'image',
                  caption: payload.imageCaption || payload.text || '',
                  filename: 'invoice.png'
                });
              } else if (payload.text) {
                await metaSend({
                  kind: 'text',
                  phoneNumberId: cfg.phone_number_id,
                  accessToken,
                  to: customerPhone,
                  body: payload.text
                });
              }
              if (payload.pdfBuffer) {
                await metaSend({
                  kind: 'media',
                  phoneNumberId: cfg.phone_number_id,
                  accessToken,
                  to: customerPhone,
                  buffer: payload.pdfBuffer,
                  mimeType: 'application/pdf',
                  mediaType: 'document',
                  caption: payload.pdfCaption || '',
                  filename: payload.pdfFileName || 'invoice.pdf'
                });
              }
            }
          }
        }
      }

      return res.status(200).json({ received: true });
    } catch (err) {
      console.error('[whatsapp-webhook]', err);
      return res.status(500).json({ error: 'Internal webhook error' });
    }
  });

  // 3. Authenticated Merchant: Save Meta credentials, preferences, live qr_anti_ban & auto_mark_paid toggles
  app.post('/api/whatsapp/config', async (req, res) => {
    try {
      const {
        workspace_id,
        phone_number_id,
        display_phone,
        access_token,
        shop_enabled,
        auto_issue,
        greeting,
        qr_anti_ban,
        qr_anti_ban_only,
        auto_mark_paid,
        auto_mark_paid_only
      } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) return res.status(404).json({ error: 'مساحة العمل غير موجودة أو موقوفة' });

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isStarter
            ? STARTER_NO_AI_MSG
            : allowance.expired || allowance.isTrial
              ? TRIAL_EXPIRED_MSG
              : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      // Handle Anti-Ban & Auto-Mark-Paid persistence (+ live QR session update without re-scanning)
      const hasAntiBan = typeof qr_anti_ban === 'boolean';
      const nextAntiBan = hasAntiBan ? qr_anti_ban : resolveWorkspaceAntiBan(ws, null);
      const hasAutoMarkPaid = typeof auto_mark_paid === 'boolean';
      const nextAutoMarkPaid = hasAutoMarkPaid ? auto_mark_paid : resolveWorkspaceAutoMarkPaid(ws, null);

      if (hasAntiBan) {
        qrManager.setAntiBan(workspace_id, nextAntiBan);
      }
      if (hasAntiBan || hasAutoMarkPaid) {
        try {
          const nextTa = {
            ...(ws.transfer_accounts || {}),
            ...(hasAntiBan ? { _wa_qr_anti_ban: nextAntiBan } : {}),
            ...(hasAutoMarkPaid ? { _wa_auto_mark_paid: nextAutoMarkPaid } : {})
          };
          await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', workspace_id);
          ws.transfer_accounts = nextTa;
          const cached = wsCache.get(workspace_id);
          if (cached?.ws) cached.ws.transfer_accounts = nextTa;
        } catch {}
      }

      const writeSb = serviceSb || db;
      if (qr_anti_ban_only && hasAntiBan) {
        // Persist qr_anti_ban in whatsapp_configs without overwriting Meta settings; ignore if column not migrated yet
        try {
          await writeSb
            .from('whatsapp_configs')
            .upsert({ workspace_id, qr_anti_ban: nextAntiBan, updated_at: new Date().toISOString() }, { onConflict: 'workspace_id' });
        } catch {}
        return res.json({ ok: true, qr_anti_ban: nextAntiBan, auto_mark_paid: nextAutoMarkPaid });
      }
      if (auto_mark_paid_only && hasAutoMarkPaid) {
        // Persist auto_mark_paid in whatsapp_configs without overwriting Meta settings; ignore if column not migrated yet
        try {
          await writeSb
            .from('whatsapp_configs')
            .upsert({ workspace_id, auto_mark_paid: nextAutoMarkPaid, updated_at: new Date().toISOString() }, { onConflict: 'workspace_id' });
        } catch {}
        return res.json({ ok: true, auto_mark_paid: nextAutoMarkPaid, qr_anti_ban: nextAntiBan });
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
        qr_anti_ban: nextAntiBan,
        auto_mark_paid: nextAutoMarkPaid,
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

      let { error: upErr } = await writeSb
        .from('whatsapp_configs')
        .upsert(patch, { onConflict: 'workspace_id' });
      // Graceful fallback if qr_anti_ban / auto_mark_paid columns haven't been added via SQL yet (already saved in transfer_accounts)
      if (upErr && /(qr_anti_ban|auto_mark_paid)/i.test(String(upErr.message || ''))) {
        const { qr_anti_ban: _omitAb, auto_mark_paid: _omitMp, ...fallbackPatch } = patch;
        const retry = await writeSb
          .from('whatsapp_configs')
          .upsert(fallbackPatch, { onConflict: 'workspace_id' });
        upErr = retry.error;
      }
      if (upErr) throw upErr;

      return res.json({ ok: true, qr_anti_ban: nextAntiBan, auto_mark_paid: nextAutoMarkPaid });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر حفظ الإعدادات' });
    }
  });

  // 4. Authenticated Merchant: Test/Simulate WhatsApp Agent against real catalog (supports text + Bankily/product image!)
  app.post('/api/whatsapp/simulate', async (req, res) => {
    try {
      const { workspace_id, message, customer_name, customer_phone, create_order, image_base64, image_mime } = req.body || {};
      if (!workspace_id || (!message && !image_base64)) return res.status(400).json({ error: 'الرسالة أو الصورة مطلوبة' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) {
        return res.status(403).json({ error: 'الحساب موقوف' });
      }

      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isStarter
            ? STARTER_NO_AI_MSG
            : allowance.expired || allowance.isTrial
              ? TRIAL_EXPIRED_MSG
              : 'وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.'
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      let cfg = null;
      try {
        const cfgRes = await db
          .from('whatsapp_configs')
          .select('*')
          .eq('workspace_id', workspace_id)
          .maybeSingle();
        cfg = cfgRes.data || null;
      } catch {}

      const { data: services } = await db
        .from('services_or_pages')
        .select('id, name, default_price, category')
        .eq('workspace_id', workspace_id)
        .order('name');

      const stockServices = mergeCatalogWithStock(services || [], ws.transfer_accounts || {});
      const training = await loadWorkspaceTraining(workspace_id, ws, cfg);
      wsCache.set(workspace_id, { ws, db, cfg, services: services || [], training });

      const simPhone = customer_phone || '22246000000';
      const memHistory = getChatMemory(workspace_id, simPhone);
      const clientHistory = Array.isArray(req.body?.history)
        ? req.body.history.slice(-14).map(m => ({
            direction: m?.direction === 'in' ? 'in' : 'out',
            body: String(m?.body || '').slice(0, 800)
          })).filter(m => m.body)
        : [];
      const simHistory = memHistory.length ? memHistory : clientHistory;
      const { customerInvoices: simOrders, existingRefs } = await loadCustomerInvoicesAndRefs(
        create_order ? (serviceSb || db) : null,
        ws,
        simPhone,
        customer_name || 'زبون تجريبي'
      );

      let cleanImgB64 = '';
      let cleanImgMime = String(image_mime || 'image/jpeg');
      if (typeof image_base64 === 'string' && image_base64.trim()) {
        const comp = await compressBase64Image(image_base64, cleanImgMime, { maxEdge: 1024, quality: 75, maxBytes: 480 * 1024 });
        cleanImgB64 = comp.base64;
        cleanImgMime = comp.mimeType;
      }

      const today = currentToday();
      const aiRes = await generateWhatsAppReply({
        apiKey: process.env.AI_API_KEY || '',
        workspaceId: workspace_id,
        shopName: ws.name,
        greeting: cfg?.greeting || '',
        services: stockServices,
        transferAccounts: ws.transfer_accounts || {},
        history: simHistory,
        userMessage: String(message || '').slice(0, 1000),
        imageBase64: cleanImgB64,
        imageMime: cleanImgMime,
        autoIssue: Boolean(cfg?.auto_issue),
        training,
        customerInvoices: simOrders.map(x => ({
          number: x.number,
          total: x.total,
          paid: x.paid || 0,
          remaining: x.remaining !== undefined ? x.remaining : x.total,
          is_draft: x.is_draft,
          items: x.items,
          due_date: x.due_date
        })),
        todayDate: today,
        caller: typeof opts.waAiCaller === 'function' ? opts.waAiCaller : null
      });

      let invoice = null;
      let invoiceForMedia = null;
      let finalReply = aiRes.reply;
      let bankilyOutcome = null;

      if (aiRes.bankilyReceipt) {
        const ver = verifyBankilyReceipt({
          receipt: aiRes.bankilyReceipt,
          shopBankilyNumber: ws.transfer_accounts?.bankily || '',
          customerInvoices: simOrders,
          existingRefs,
          todayDate: today
        });
        bankilyOutcome = ver.outcome;
        finalReply = ver.reply;
        if (ver.outcome === 'paid_match' && ver.invoice) {
          const autoMarkPaid = resolveWorkspaceAutoMarkPaid(ws, cfg);
          const payDate = ver.date || today;
          const paidBadgeRef = formatPaymentRefBadge({
            method: 'bankily',
            paid_at: payDate,
            reference: ver.reference
          });
          if (autoMarkPaid) {
            recordSeenPaymentRef(workspace_id, ver.reference);
            invoiceForMedia = {
              shopName: ws.name,
              invoiceNumber: ver.invoice.number,
              date: ver.invoice.date || today,
              dueDate: ver.invoice.due_date || today,
              customerName: ver.invoice.customerName || customer_name || 'زبون تجريبي',
              customerPhone: simPhone,
              items: ver.invoice.rawItems || [{ description: ver.invoice.items || 'طلب', unit_price: ver.invoice.total }],
              total: ver.invoice.total,
              isDraft: false,
              paymentStatus: 'paid',
              paymentRef: paidBadgeRef,
              transferAccounts: ws.transfer_accounts || {}
            };
          } else {
            bankilyOutcome = 'manual_confirm_pending';
            finalReply = `تم استلام إيصال الدفع بنجاح ✓ (مرجع: ${ver.reference || '—'}) للفاتورة رقم ${ver.invoice.number} بمبلغ ${Number(ver.amount || 0).toLocaleString('en-US')} أوقية، وبانتظار تأكيد صاحب المحل لتعليمها مدفوعة وإرسال الفاتورة المؤكدة.`;
          }
        }
      } else if (aiRes.verifiedItems.length) {
        const stockCheck = checkStockAvailability(aiRes.verifiedItems, stockServices);
        if (!stockCheck.allAvailable && stockCheck.unavailableItems.length) {
          const u = stockCheck.unavailableItems[0];
          const altTxt = (u.alternatives || []).map(a => `• ${a.name}: ${Number(a.price).toLocaleString('en-US')} أوقية`).join('\n');
          finalReply = `عذرًا، «${u.name}» غير متوفرة بالكمية المطلوبة حاليًا (المتوفر: ${u.availableQty}).` +
            (altTxt ? `\nبدائل متوفرة:\n${altTxt}` : '');
        } else if (create_order) {
          const orderTotal = aiRes.verifiedItems.reduce((a, b) => a + Number(b.unit_price || 0), 0);
          try {
            invoice = await createRawajOrderInvoice({
              sb: db,
              workspaceId: workspace_id,
              customerPhone: simPhone,
              customerName: customer_name || 'زبون تجريبي (واتساب)',
              verifiedItems: aiRes.verifiedItems,
              autoIssue: true
            });
          } catch (invErr) {
            console.error('[wa-sim-inv]', invErr?.message);
          }
          const invNum = invoice?.number || `RW-${100 + Math.floor((Date.now() % 890) + 1)}`;
          invoiceForMedia = {
            shopName: ws.name,
            invoiceNumber: invNum,
            date: today,
            dueDate: todayISO(3),
            customerName: customer_name || 'زبون تجريبي',
            customerPhone: simPhone,
            items: aiRes.verifiedItems,
            total: orderTotal,
            isDraft: false,
            paymentStatus: 'unpaid',
            transferAccounts: ws.transfer_accounts || {}
          };
          pushOrderCache(workspace_id, simPhone, {
            id: invoice?.id || null,
            number: invNum,
            is_draft: false,
            due_date: todayISO(3),
            date: today,
            total: orderTotal,
            paid: 0,
            remaining: orderTotal,
            paymentStatus: 'unpaid',
            items: aiRes.verifiedItems.map(i => i.description).join(' + '),
            rawItems: aiRes.verifiedItems,
            customerName: customer_name || 'زبون تجريبي',
            customerPhone: simPhone
          });
        }
      } else if (aiRes.sendInvoice && simOrders.length) {
        const target = simOrders[0];
        const isPaid = Number(target.remaining ?? (Number(target.total || 0) - Number(target.paid || 0))) <= 0 && !target.is_draft;
        invoiceForMedia = {
          shopName: ws.name,
          invoiceNumber: target.number,
          date: target.date || today,
          dueDate: target.due_date || todayISO(3),
          customerName: target.customerName || customer_name || 'زبون تجريبي',
          customerPhone: simPhone,
          items: target.rawItems || [{ description: target.items || 'خدمة', unit_price: target.total }],
          total: target.total,
          isDraft: target.is_draft,
          paymentStatus: isPaid ? 'paid' : (target.is_draft ? 'draft' : 'unpaid'),
          paymentRef: isPaid ? (target.paymentRef || '') : '',
          transferAccounts: ws.transfer_accounts || {}
        };
      }

      pushChatMemory(workspace_id, simPhone, 'in', String(message || '[صورة]').slice(0, 1000));
      pushChatMemory(workspace_id, simPhone, 'out', finalReply);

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
            body: finalReply,
            invoice_id: invoice?.id || null
          });
        } catch {}
      }

      return res.json({
        reply: finalReply,
        ai_used: Boolean(aiRes.aiUsed),
        items: aiRes.verifiedItems,
        bankily_outcome: bankilyOutcome,
        auto_mark_paid: resolveWorkspaceAutoMarkPaid(ws, cfg),
        invoice,
        invoice_png_data_url,
        invoice_pdf_data_url,
        invoice_pdf_name
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذرت المحاكاة' });
    }
  });

  // 4b. Authenticated Merchant: Read or Save WhatsApp Agent Training, Anti-Ban, Auto-Mark-Paid & owner alerts
  app.get('/api/whatsapp/training', async (req, res) => {
    try {
      const workspaceId = String(req.query.workspace_id || '');
      if (!workspaceId) return res.status(400).json({ error: 'workspace_id مطلوب' });
      const { userSb } = await authMember(req, workspaceId);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspaceId, userSb);
      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('training_data, qr_anti_ban, auto_mark_paid').eq('workspace_id', workspaceId).maybeSingle();
        if (r.error) throw r.error;
        cfg = r.data || null;
      } catch {
        try {
          const r = await db.from('whatsapp_configs').select('training_data, qr_anti_ban').eq('workspace_id', workspaceId).maybeSingle();
          if (r.error) throw r.error;
          cfg = r.data || null;
        } catch {
          try {
            const r = await db.from('whatsapp_configs').select('training_data').eq('workspace_id', workspaceId).maybeSingle();
            cfg = r.data || null;
          } catch {}
        }
      }
      const training = await loadWorkspaceTraining(workspaceId, ws, cfg);
      const qr_anti_ban = resolveWorkspaceAntiBan(ws, cfg);
      const auto_mark_paid = resolveWorkspaceAutoMarkPaid(ws, cfg);
      qrManager.setAntiBan(workspaceId, qr_anti_ban);
      const alerts = Array.isArray(ws?.transfer_accounts?._wa_alerts) ? ws.transfer_accounts._wa_alerts : [];
      return res.json({ training, qr_anti_ban, auto_mark_paid, alerts });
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
      const rl = checkRateLimit('ai', req, 30, 10 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'طلبات سريعة جدًا — انتظر بضع ثوانٍ ثم حاول مجددًا.' });
      }
      const { workspace_id, message, history } = req.body || {};
      if (!workspace_id || !message) return res.status(400).json({ error: 'اكتب الرسالة أولًا' });
      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);
      const cap = consumeAiMonthlyCap(ws.id, 'train', isAdmin);
      if (!cap.allowed) {
        return res.status(429).json({ error: `بلغت الحد الشهري العادل لتدريب الوكيل (${cap.limit} طلب/شهر). يُعاد تعيين الحصة بداية الشهر القادم.` });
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
      const rl = checkRateLimit('ai', req, 30, 10 * 60 * 1000);
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'طلبات سريعة جدًا — انتظر بضع ثوانٍ ثم حاول مجددًا.' });
      }
      const { workspace_id, audio_base64, mime_type, history } = req.body || {};
      if (!workspace_id || !audio_base64) return res.status(400).json({ error: 'التسجيل الصوتي مطلوب' });
      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);
      const cap = consumeAiMonthlyCap(ws.id, 'train', isAdmin);
      if (!cap.allowed) {
        return res.status(429).json({ error: `بلغت الحد الشهري العادل لتدريب الوكيل (${cap.limit} طلب/شهر). يُعاد تعيين الحصة بداية الشهر القادم.` });
      }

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
      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isStarter
            ? STARTER_NO_AI_MSG
            : allowance.expired
              ? TRIAL_EXPIRED_MSG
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
        payment_status,
        payment_ref,
        format = 'image',
        send_to_whatsapp = false
      } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      const trial = evaluateTrial(ws, isAdmin);
      if (trial.isTrial && trial.expired) {
        return res.status(403).json({ error: trial.isStarter ? STARTER_NO_AI_MSG : TRIAL_EXPIRED_MSG });
      }
      if (trial.isTrial) await ensureTrialStarted(ws, db);

      const invNum = String(invoice_number || 'RW-101').slice(0, 20);
      let truth = await resolveInvoicePaymentTruth({
        db,
        workspaceId: workspace_id,
        invoiceNumber: invNum,
        fallbackTotal: total,
        fallbackIsDraft: Boolean(is_draft),
        fallbackPaymentStatus: payment_status,
        fallbackPaymentRef: payment_ref
      });
      if (!truth.found) {
        const summaryState = await resolveInvoiceState(db, workspace_id, invNum, { is_draft, payment_status, payment_ref });
        if (summaryState && summaryState.paymentStatus) {
          truth = {
            ...truth,
            isDraft: Boolean(summaryState.isDraft),
            paymentStatus: summaryState.paymentStatus,
            paymentRef: summaryState.paymentRef || truth.paymentRef
          };
        }
      }

      const invoiceData = {
        shopName: ws.name || 'رَواج',
        invoiceNumber: invNum,
        date: String(date || todayISO(0)).slice(0, 10),
        dueDate: String(due_date || '').slice(0, 10),
        customerName: String(customer_name || 'زبون').slice(0, 60),
        customerPhone: String(customer_phone || '').slice(0, 24),
        items: Array.isArray(items) && items.length ? items : [{ description: 'خدمة', unit_price: Number(truth.total || total || 0) }],
        total: Number(truth.total || total || 0),
        isDraft: truth.isDraft,
        paymentStatus: truth.paymentStatus,
        paymentRef: truth.paymentRef,
        transferAccounts: ws.transfer_accounts || {}
      };

      const media = await buildInvoiceMedia({
        invoiceData,
        mediaMode: format,
        formatOverride: format
      });

      const statusCaption = truth.paymentStatus === 'paid'
        ? (truth.paymentRef ? `مدفوعة ✓ (${truth.paymentRef})` : 'مدفوعة ✓')
        : (truth.paymentStatus === 'draft' ? 'مسودة بانتظار موافقة المتجر' : 'لم يتم الدفع بعد');

      let sent = false;
      if (send_to_whatsapp) {
        const cleanPhone = normalizeMrPhoneStrict(customer_phone);
        if (!cleanPhone) return res.status(400).json({ error: 'رقم واتساب الزبون غير صالح' });
        await qrManager.sendDirectToPhone(workspace_id, cleanPhone, {
          text: `فاتورة رقم ${invoiceData.invoiceNumber} من ${invoiceData.shopName} — الإجمالي: ${invoiceData.total.toLocaleString('en-US')} أوقية — ${statusCaption}`,
          imageBuffer: media.imageBuffer,
          imageCaption: `فاتورة رقم ${invoiceData.invoiceNumber} من ${invoiceData.shopName} — ${statusCaption}`,
          pdfBuffer: media.pdfBuffer,
          pdfFileName: `${invoiceData.invoiceNumber}.pdf`,
          pdfCaption: `فاتورة ${invoiceData.invoiceNumber} — ${invoiceData.shopName} (${statusCaption})`
        });
        sent = true;
      }

      return res.json({
        ok: true,
        sent,
        payment_status: truth.paymentStatus,
        payment_ref: truth.paymentRef,
        db_verified: truth.found,
        png_data_url: media.imageBuffer ? `data:image/png;base64,${media.imageBuffer.toString('base64')}` : null,
        pdf_data_url: media.pdfBuffer ? `data:application/pdf;base64,${media.pdfBuffer.toString('base64')}` : null,
        pdf_name: `${invoiceData.invoiceNumber}.pdf`
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر تجهيز أو إرسال الفاتورة' });
    }
  });

  // 4e. Section 3 — Authenticated Merchant: Send text, photo, link, and/or invoice via Agent to a specific customer
  app.post('/api/whatsapp/send-direct', async (req, res) => {
    try {
      const {
        workspace_id,
        customer_phone,
        customer_name,
        message,
        link,
        image_base64,
        image_mime,
        invoice_data,
        template_name,
        template_lang,
        channel
      } = req.body || {};

      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });

      const { isAdmin, userSb } = await authMember(req, workspace_id);
      const serviceSb = getAdminSb();
      const { ws, db } = await loadWorkspace(serviceSb, workspace_id, userSb);
      if (ws.active === false) return res.status(403).json({ error: 'الحساب موقوف' });

      // Validate Mauritanian / international WhatsApp phone strictly before sending anything
      const phone = normalizeMrPhoneStrict(customer_phone);
      if (!phone) {
        return res.status(400).json({
          error: 'رقم واتساب غير صالح — أدخل رقمًا موريتانيًا من 8 أرقام (أو 222 + 8 أرقام).'
        });
      }

      // Enforce 100/month Pro quota & 1-month trial
      const allowance = await checkWaAllowance(db, ws, isAdmin);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.isStarter
            ? STARTER_NO_AI_MSG
            : allowance.expired
              ? TRIAL_EXPIRED_MSG
              : `وصلت إلى حد الحصة الشهرية (${allowance.limit} رسالة) لوكيل واتساب هذا الشهر.`
        });
      }
      if (allowance.isTrial) await ensureTrialStarted(ws, db);

      const cleanName = String(customer_name || '').trim().slice(0, 80);
      const cleanMsg = String(message || '').trim().slice(0, 3000);
      let cleanLink = String(link || '').trim().slice(0, 1000);
      if (cleanLink && !/^https?:\/\//i.test(cleanLink)) {
        cleanLink = 'https://' + cleanLink;
      }
      const cleanTemplate = String(template_name || '').trim().slice(0, 100);
      const hasImage = typeof image_base64 === 'string' && image_base64.trim().length > 20;
      const hasInvoice = invoice_data && typeof invoice_data === 'object';

      if (!cleanMsg && !cleanLink && !hasImage && !hasInvoice && !cleanTemplate) {
        return res.status(400).json({ error: 'أدخل رسالة أو رابطًا أو أرفق صورة أو فاتورة للإرسال.' });
      }

      const fullText = [cleanMsg, cleanLink].filter(Boolean).join('\n');

      // Compress merchant-uploaded image (<= 1024px, JPEG ~75, < 480KB)
      let photoBuffer = null;
      let photoMime = 'image/jpeg';
      if (hasImage) {
        const comp = await compressBase64Image(image_base64, String(image_mime || 'image/jpeg'), {
          maxEdge: 1024,
          quality: 75,
          maxBytes: 480 * 1024
        });
        photoBuffer = comp.buffer;
        photoMime = comp.mimeType || 'image/jpeg';
      }

      // Optional invoice attachment rendering (Section 5: always resolve real paid/unpaid/draft state from DB)
      let invMedia = null;
      let invNum = '';
      let invTruth = null;
      let invCaption = '';
      if (hasInvoice) {
        invNum = String(invoice_data.invoice_number || invoice_data.number || 'RW-101').slice(0, 20);
        invTruth = await resolveInvoicePaymentTruth({
          db,
          workspaceId: workspace_id,
          invoiceNumber: invNum,
          fallbackTotal: invoice_data.total,
          fallbackIsDraft: Boolean(invoice_data.is_draft),
          fallbackPaymentStatus: invoice_data.payment_status,
          fallbackPaymentRef: invoice_data.payment_ref
        });
        if (!invTruth.found) {
          const summaryState = await resolveInvoiceState(db, workspace_id, invNum, invoice_data);
          if (summaryState && summaryState.paymentStatus) {
            invTruth = {
              ...invTruth,
              isDraft: Boolean(summaryState.isDraft),
              paymentStatus: summaryState.paymentStatus,
              paymentRef: summaryState.paymentRef || invTruth.paymentRef
            };
          }
        }
        const invFmt = invoice_data.format || 'image';
        const effTotal = Number(invTruth.total || invoice_data.total || 0);
        const invStatusText = invTruth.paymentStatus === 'paid'
          ? (invTruth.paymentRef ? `مدفوعة ✓ (${invTruth.paymentRef})` : 'مدفوعة ✓')
          : (invTruth.paymentStatus === 'draft' ? 'مسودة بانتظار موافقة المتجر' : 'لم يتم الدفع بعد');
        invCaption = `فاتورة ${invNum} — ${ws.name} (${invStatusText})`;
        invMedia = await buildInvoiceMedia({
          invoiceData: {
            shopName: ws.name || 'رَواج',
            invoiceNumber: invNum,
            date: String(invoice_data.date || todayISO(0)).slice(0, 10),
            dueDate: String(invoice_data.due_date || '').slice(0, 10),
            customerName: cleanName || String(invoice_data.customer_name || 'زبون').slice(0, 60),
            customerPhone: phone,
            items: Array.isArray(invoice_data.items) && invoice_data.items.length
              ? invoice_data.items
              : [{ description: 'خدمة / منتج', unit_price: effTotal }],
            total: effTotal,
            isDraft: invTruth.isDraft,
            paymentStatus: invTruth.paymentStatus,
            paymentRef: invTruth.paymentRef,
            transferAccounts: ws.transfer_accounts || {}
          },
          mediaMode: invFmt,
          formatOverride: invFmt
        });
      }

      // Determine active delivery channel (Meta Cloud API vs connected QR session)
      let cfg = null;
      try {
        const r = await db.from('whatsapp_configs').select('*').eq('workspace_id', workspace_id).maybeSingle();
        cfg = r.data || null;
      } catch {}

      const hasMeta = Boolean(cfg?.phone_number_id && cfg?.access_token_enc);
      const qrConnected = qrManager.getStatus(workspace_id).status === 'connected';
      const preferMeta = channel === 'meta' || (hasMeta && channel !== 'qr' && !qrConnected);
      const preferQr = channel === 'qr' || (!preferMeta && qrConnected);

      if (!preferMeta && !preferQr) {
        return res.status(409).json({
          error: 'واتساب المحل غير مربوط حاليًا — اربط رقمك عبر Meta Cloud API أو رمز QR أولًا.'
        });
      }

      let usedChannel = '';
      if (preferMeta) {
        if (!hasMeta) {
          return res.status(409).json({ error: 'إعدادات Meta Cloud API غير مكتملة لهذا المتجر.' });
        }
        const accessToken = decryptToken(cfg.access_token_enc, process.env.WHATSAPP_ENCRYPTION_KEY);
        const metaSend = typeof opts.metaSender === 'function'
          ? opts.metaSender
          : async (call) => {
              if (call.kind === 'media') return sendMetaWhatsAppMedia(call);
              if (call.kind === 'template') return sendMetaWhatsAppTemplate(call);
              return sendMetaWhatsAppText(call);
            };

        // Check Meta 24-hour customer service window using whatsapp_messages inbound logs
        const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        let within24h = false;
        try {
          const { data: recentIn } = await db
            .from('whatsapp_messages')
            .select('customer_phone, created_at')
            .eq('workspace_id', workspace_id)
            .eq('direction', 'in')
            .gte('created_at', cutoffIso)
            .limit(200);
          within24h = (recentIn || []).some(row => normalizePhone(row.customer_phone).slice(-8) === phone.slice(-8));
        } catch {}

        if (!within24h) {
          if (cleanTemplate) {
            await metaSend({
              kind: 'template',
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: phone,
              templateName: cleanTemplate,
              languageCode: String(template_lang || 'ar').slice(0, 10)
            });
            usedChannel = 'meta_template';
          } else {
            return res.status(422).json({
              code: 'meta_24h_window',
              error: 'حسب قاعدة واتساب الرسمية (Meta لـ 24 ساعة): هذا الزبون لم يراسلك خلال آخر 24 ساعة، لذا يجب استخدام قالب معتمد (Template) أو الإرسال عبر جلسة QR.'
            });
          }
        } else {
          if (photoBuffer) {
            await metaSend({
              kind: 'media',
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: phone,
              buffer: photoBuffer,
              mimeType: photoMime,
              mediaType: 'image',
              caption: fullText,
              filename: 'photo.jpg'
            });
          } else if (fullText) {
            await metaSend({
              kind: 'text',
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: phone,
              body: fullText,
              previewUrl: Boolean(cleanLink)
            });
          }
          if (invMedia?.imageBuffer) {
            await metaSend({
              kind: 'media',
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: phone,
              buffer: invMedia.imageBuffer,
              mimeType: 'image/png',
              mediaType: 'image',
              caption: invCaption || `فاتورة ${invNum} — ${ws.name}`,
              filename: `${invNum}.png`
            });
          }
          if (invMedia?.pdfBuffer) {
            await metaSend({
              kind: 'media',
              phoneNumberId: cfg.phone_number_id,
              accessToken,
              to: phone,
              buffer: invMedia.pdfBuffer,
              mimeType: 'application/pdf',
              mediaType: 'document',
              caption: invCaption || `فاتورة ${invNum} — ${ws.name}`,
              filename: `${invNum}.pdf`
            });
          }
          usedChannel = 'meta';
        }
      } else {
        // Connected QR session: Section 3 explicit merchant exception to Inbound-Only, STILL rate-limit queued (Rule 3)!
        if (photoBuffer) {
          await qrManager.sendDirectToPhone(workspace_id, phone, {
            text: fullText,
            imageBuffer: photoBuffer,
            imageCaption: fullText
          });
          if (invMedia && (invMedia.imageBuffer || invMedia.pdfBuffer)) {
            await qrManager.sendDirectToPhone(workspace_id, phone, {
              imageBuffer: invMedia.imageBuffer,
              imageCaption: invCaption || `فاتورة ${invNum} — ${ws.name}`,
              pdfBuffer: invMedia.pdfBuffer,
              pdfFileName: `${invNum}.pdf`,
              pdfCaption: invCaption || `فاتورة ${invNum} — ${ws.name}`
            });
          }
        } else if (invMedia && (invMedia.imageBuffer || invMedia.pdfBuffer)) {
          await qrManager.sendDirectToPhone(workspace_id, phone, {
            text: fullText || invCaption || `فاتورة ${invNum} — ${ws.name}`,
            imageBuffer: invMedia.imageBuffer,
            imageCaption: fullText || invCaption || `فاتورة ${invNum} — ${ws.name}`,
            pdfBuffer: invMedia.pdfBuffer,
            pdfFileName: `${invNum}.pdf`,
            pdfCaption: invCaption || `فاتورة ${invNum} — ${ws.name}`
          });
        } else {
          await qrManager.sendDirectToPhone(workspace_id, phone, { text: fullText || `[قالب: ${cleanTemplate}]` });
        }
        usedChannel = 'qr';
      }

      // Log in conversation history & count toward monthly 100-message quota
      const logParts = [
        '[إرسال مباشر من صاحب المحل]',
        fullText,
        photoBuffer ? '[صورة مرفقة]' : '',
        invNum ? `[فاتورة ${invNum}]` : '',
        usedChannel === 'meta_template' ? `[قالب Meta: ${cleanTemplate}]` : ''
      ].filter(Boolean);
      const logBody = logParts.join(' — ').slice(0, 2000);
      pushChatMemory(workspace_id, phone, 'out', logBody);

      try {
        await (serviceSb || db).from('whatsapp_messages').insert({
          workspace_id,
          customer_phone: phone,
          customer_name: cleanName || `+${phone}`,
          direction: 'out',
          body: logBody
        });
      } catch {}

      return res.json({
        ok: true,
        channel: usedChannel,
        phone,
        customer_name: cleanName,
        confirmation: `تم الإرسال إلى ${cleanName || ('+' + phone)}`,
        invoice_payment_status: invTruth?.paymentStatus || null,
        invoice_payment_ref: invTruth?.paymentRef || null,
        invoice_db_verified: Boolean(invTruth?.found),
        quota_used: allowance.used + 1,
        quota_limit: allowance.limit
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر الإرسال عبر الوكيل' });
    }
  });

  // 4f. Clear merchant review/out-of-stock alerts
  app.post('/api/whatsapp/alerts/clear', async (req, res) => {
    try {
      const { workspace_id, alert_id } = req.body || {};
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id مطلوب' });
      const { userSb } = await authMember(req, workspace_id);
      const { ws, db } = await loadWorkspace(getAdminSb(), workspace_id, userSb);
      const cur = Array.isArray(ws.transfer_accounts?._wa_alerts) ? ws.transfer_accounts._wa_alerts : [];
      const next = alert_id ? cur.filter(a => a.id !== alert_id) : [];
      const nextTa = { ...(ws.transfer_accounts || {}), _wa_alerts: next };
      await db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', ws.id);
      ws.transfer_accounts = nextTa;
      return res.json({ ok: true, alerts: next });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر مسح التنبيهات' });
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
