/**
 * Rawaj AI Vision Product & Inventory Assistant.
 * - Accepts a product photo (base64 JPEG/PNG/WebP) + natural Arabic text from the merchant
 *   (e.g. "عندي 20 قطعة، السعر الصافي 1500 والبيع 2200") and extracts structured product/stock actions.
 * - Also answers any question about inventory valuation, stock levels, cost capital, expected profit,
 *   best-margin products, and low-stock alerts.
 * - Supports Google Gemini (Vertex Express AQ. and AI Studio AIza) with multimodal Vision,
 *   filtering out Gemini 2.5 `thought: true` parts, plus Anthropic Claude fallback.
 */

import { fetchWithAbort, runHedgedModels } from './ai-hedge.js';
import { compressBase64Image } from './image-compress.js';

const SYSTEM_PROMPT = `أنت «وكيل المنتجات والمخزون» الذكي داخل منصة «رَواج» لتجار موريتانيا. العملة: الأوقية (MRU).
مهمتك:
1. إذا أرسل لك التاجر صورة منتج (أو وصفًا نصيًا لمنتج أو عدة منتجات) مع السعر الصافي (التكلفة) وسعر البيع والكمية:
   - تعرّف على المنتج من الصورة بدقة واختر له اسمًا عربيًا واضحًا وتصنيفًا مناسبًا (ما لم يذكر التاجر اسمًا محددًا فالتزم بالاسم الذي قاله).
   - استخرج بدقة: الكمية (qty)، السعر الصافي/التكلفة للقطعة (cost)، سعر البيع للقطعة (price).
   - احسب الربح الصافي للقطعة (price - cost) والربح الإجمالي المتوقع للكمية (qty × (price - cost)) واشرحها باختصار واضح في الرد.
   - أرجع إجراءً جاهزًا في حقل actions ليضغط التاجر زر «حفظ في المخزون» بضغطة واحدة.
2. إذا سألك التاجر عن مخزونه أو بضاعته أو أرباحه (مثل: كم قيمة بضاعتي؟ ما أكثر منتج مربح؟ ماذا قارب على النفاد؟) فأجب بدقة من لقطة المخزون المرفقة.
3. إذا أعطاك التاجر صورة فقط بدون سعر أو كمية: تعرّف على المنتج واسأله بلطف عن الكمية والسعر الصافي وسعر البيع، ويمكنك أيضًا اقتراح إضافة مبدئية إن ذكر سعر البيع.
4. تحدّث بعربية سهلة وودودة ومختصرة بدون مصطلحات معقدة.

أرجع JSON صالحًا فقط بهذا الشكل بدون أي كلام خارج JSON:
{"text":"ردك الطبيعي والواضح للتاجر","actions":[...]}

الإجراءات المسموحة داخل actions (بحد أقصى 8):
- إضافة منتج جديد للمخزون:
  {"type":"add_product","name":"اسم المنتج","cat":"التصنيف","qty":10,"cost":1500,"price":2200,"min_qty":3}
- تحديث منتج موجود في المخزون (الكمية أو التكلفة أو سعر البيع):
  {"type":"update_product","name":"اسم المنتج الموجود","qty":25,"cost":1500,"price":2200}
- إضافة توريد / زيادة كمية منتج موجود:
  {"type":"restock_product","name":"اسم المنتج الموجود","add_qty":10,"cost":1500}

إن لم يلزم أي إجراء حفظ فاجعل actions مصفوفة فارغة [].`;

export function sanitizeInventoryMessages(messages) {
  if (!Array.isArray(messages)) return [];
  const out = [];
  for (const m of messages.slice(-6)) {
    const role = m?.role === 'assistant' ? 'assistant' : 'user';
    const content = String(m?.content || '').slice(0, 1000).trim();
    if (!content) continue;
    if (!out.length && role === 'assistant') continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.content += '\n' + content;
    else out.push({ role, content });
  }
  return out;
}

export function compactInventoryContext(ctx, opts = {}) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const allProducts = Array.isArray(c.products) ? c.products : [];
  const maxProducts = Math.max(1, Math.min(50, Number(opts.maxProducts || (opts.hasImage ? 20 : 50))));
  const hint = String(opts.hintText || '').toLowerCase().trim();
  const hintTokens = hint.split(/[\s،,.:؛\-]+/).filter(w => w.length >= 2);

  let totalUnits = 0;
  let totalCost = 0;
  let totalRetail = 0;
  const enriched = allProducts.map(p => {
    const qty = Math.max(0, Number(p.qty) || 0);
    const cost = Math.max(0, Number(p.cost) || 0);
    const price = Math.max(0, Number(p.price) || 0);
    const unitProfit = price - cost;
    totalUnits += qty;
    totalCost += qty * cost;
    totalRetail += qty * price;
    const name = String(p.name || '').slice(0, 50);
    const cat = String(p.cat || '').slice(0, 25);
    const hay = `${name} ${cat}`.toLowerCase();
    const score = hintTokens.length ? hintTokens.filter(tk => hay.includes(tk)).length : 0;
    return {
      score,
      row: {
        name,
        cat,
        qty,
        cost,
        price,
        unit_profit: unitProfit
      }
    };
  });

  // Prioritize relevant category/name matches, then cap at <=50 (or <=20 on vision calls)
  const ordered = hintTokens.length
    ? enriched.slice().sort((a, b) => b.score - a.score)
    : enriched;
  const slim = ordered.slice(0, maxProducts).map(x => x.row);

  return {
    business: String(c.business || '').slice(0, 50),
    summary: {
      product_count: allProducts.length,
      shown_count: slim.length,
      total_units: totalUnits,
      total_cost_capital: Math.round(totalCost),
      total_retail_value: Math.round(totalRetail),
      expected_profit: Math.round(totalRetail - totalCost)
    },
    products: slim
  };
}

export function cleanInventoryActions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const a of list.slice(0, 8)) {
    if (!a || typeof a !== 'object') continue;
    const name = String(a.name || '').trim().slice(0, 80);
    if (!name) continue;
    if (a.type === 'add_product') {
      const price = Math.max(0, Number(a.price) || 0);
      const cost = Math.max(0, Number(a.cost) || 0);
      const qty = Math.max(0, Math.min(100000, Math.round(Number(a.qty) || 0)));
      const min_qty = Math.max(0, Math.min(1000, Math.round(Number(a.min_qty ?? 3) || 3)));
      out.push({
        type: 'add_product',
        name,
        cat: String(a.cat || 'منتجات').trim().slice(0, 40),
        qty,
        cost: Math.round(cost * 100) / 100,
        price: Math.round(price * 100) / 100,
        min_qty
      });
    } else if (a.type === 'update_product') {
      const patch = { type: 'update_product', name };
      if (a.cat !== undefined && String(a.cat).trim()) patch.cat = String(a.cat).trim().slice(0, 40);
      if (a.qty !== undefined && Number.isFinite(Number(a.qty))) patch.qty = Math.max(0, Math.round(Number(a.qty)));
      if (a.cost !== undefined && Number.isFinite(Number(a.cost))) patch.cost = Math.max(0, Math.round(Number(a.cost) * 100) / 100);
      if (a.price !== undefined && Number.isFinite(Number(a.price))) patch.price = Math.max(0, Math.round(Number(a.price) * 100) / 100);
      out.push(patch);
    } else if (a.type === 'restock_product') {
      const add_qty = Math.max(1, Math.min(100000, Math.round(Number(a.add_qty || a.qty || 1))));
      const patch = { type: 'restock_product', name, add_qty };
      if (a.cost !== undefined && Number.isFinite(Number(a.cost)) && Number(a.cost) >= 0) {
        patch.cost = Math.round(Number(a.cost) * 100) / 100;
      }
      out.push(patch);
    }
  }
  return out;
}

export function extractInventoryResponse(rawText) {
  const raw = String(rawText || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1) {
    return { text: candidate || 'أرسل صورة المنتج أو اكتب اسمه والكمية والسعر الصافي وسعر البيع وسأرتبه لك فورًا.', actions: [] };
  }
  const slice = end > start ? candidate.slice(start, end + 1) : candidate.slice(start);
  try {
    const parsed = JSON.parse(slice);
    return {
      text: typeof parsed.text === 'string' && parsed.text.trim() ? parsed.text.trim() : 'جهّزت بيانات المنتج لك، راجعها واضغط حفظ في المخزون.',
      actions: cleanInventoryActions(parsed.actions)
    };
  } catch {
    const m = slice.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
    if (m && m[1]) {
      return { text: m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'), actions: [] };
    }
    return { text: 'فهمت طلبك! تأكد من كتابة اسم المنتج والسعر والكمية وسأرتبه لك فورًا.', actions: [] };
  }
}

function redactApiKey(str) {
  return String(str || '').replace(/AIza[A-Za-z0-9_-]{10,}|AQ\.[A-Za-z0-9_-]{10,}|sk-ant-[A-Za-z0-9_-]{10,}/g, '[REDACTED]');
}

function logAiStatus(tag, { model, status, ms, hasImage = false, imgKB = 0, code = '', detail = '' }) {
  const safeDetail = detail ? ` msg="${redactApiKey(detail).slice(0, 140)}"` : '';
  console.log(`[${tag}] model=${model} status=${status} ms=${ms} img=${hasImage ? 1 : 0}${imgKB ? ` imgKB=${imgKB}` : ''}${code ? ` code=${code}` : ''}${safeDetail}`);
}

export function buildVisionGenerationConfig(model, hasImage = false) {
  const isG25 = /gemini-2\.5/i.test(String(model || ''));
  // Never add thinkingLevel on vision calls (adds seconds of latency with no benefit on product photos).
  const cfg = {
    temperature: 0.25,
    maxOutputTokens: 1200,
    responseMimeType: 'application/json'
  };
  if (isG25) {
    cfg.thinkingConfig = { thinkingBudget: 0 };
  } else if (!hasImage && /gemini-3/i.test(String(model || ''))) {
    // Keep text-only inventory queries crisp without heavy thinking
    cfg.thinkingConfig = { thinkingBudget: 0 };
  }
  return cfg;
}

async function callGeminiVision(apiKey, model, messages, system, imageBase64, imageMime, timeoutMs = 24000, signal = null) {
  const hasImage = Boolean(imageBase64);
  const imgKB = hasImage ? Math.round((imageBase64.length * 0.75) / 1024) : 0;
  const contents = messages.map((m, idx) => {
    const parts = [{ text: m.content }];
    if (idx === messages.length - 1 && m.role === 'user' && hasImage) {
      const cleanMime = String(imageMime || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';
      parts.unshift({ inlineData: { mimeType: cleanMime, data: imageBase64 } });
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });

  const makePayload = (includeThinkCfg) => {
    const genCfg = buildVisionGenerationConfig(model, hasImage);
    if (!includeThinkCfg) delete genCfg.thinkingConfig;
    return JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents,
      generationConfig: genCfg
    });
  };

  const isVertexKey = apiKey.startsWith('AQ.');
  const endpoints = isVertexKey
    ? [
        { url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, headers: { 'content-type': 'application/json' } },
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ]
    : [
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ];

  let lastErr = null;
  for (const ep of endpoints) {
    const t0 = Date.now();
    let resp;
    try {
      resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(!hasImage) }, timeoutMs, signal, 'انتهت مهلة تحليل الصورة — يرجى المحاولة مجددًا');
    } catch (err) {
      if (err?.code !== 'CANCELLED') {
        err.geminiModel = model;
        logAiStatus('inventory-ai', { model, status: err.status || 'ERR', ms: Date.now() - t0, hasImage, imgKB, code: err.code || err.name || 'FETCH_ERR' });
      }
      throw err;
    }
    let data = await resp.json().catch(() => ({}));
    if (!resp.ok && resp.status === 400 && /thinking/i.test(JSON.stringify(data))) {
      resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(false) }, Math.max(8000, timeoutMs - (Date.now() - t0)), signal, 'انتهت مهلة تحليل الصورة — يرجى المحاولة مجددًا');
      data = await resp.json().catch(() => ({}));
    }
    const apiErrMsg = redactApiKey(data?.error?.message || '');
    logAiStatus('inventory-ai', { model, status: resp.status, ms: Date.now() - t0, hasImage, imgKB, detail: resp.ok ? '' : apiErrMsg });
    if (resp.ok) {
      const parts = data?.candidates?.[0]?.content?.parts || [];
      return parts.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('') || '';
    }
    const cleanErrMsg = apiErrMsg
      ? `Gemini ${resp.status} (${model}): ${apiErrMsg.slice(0, 200)}`
      : `Gemini Vision HTTP ${resp.status} (${model})`;
    lastErr = new Error(cleanErrMsg);
    lastErr.status = resp.status;
    lastErr.geminiStatus = resp.status;
    lastErr.geminiModel = model;
    lastErr.geminiMessage = cleanErrMsg;
    if ([400, 401, 403, 404].includes(resp.status) && ep !== endpoints[endpoints.length - 1]) continue;
    throw lastErr;
  }
  throw lastErr || new Error('Gemini unavailable');
}

async function callClaudeVision(apiKey, model, messages, system, imageBase64, imageMime, timeoutMs = 24000, signal = null) {
  const cleanMime = String(imageMime || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';
  const claudeMsgs = messages.map((m, idx) => {
    if (idx === messages.length - 1 && m.role === 'user' && imageBase64) {
      return {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: cleanMime, data: imageBase64 } },
          { type: 'text', text: m.content }
        ]
      };
    }
    return { role: m.role, content: m.content };
  });
  const t0 = Date.now();
  const resp = await fetchWithAbort('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 1200, system, messages: claudeMsgs })
  }, timeoutMs, signal, 'انتهت مهلة تحليل الصورة — يرجى المحاولة مجددًا');
  const data = await resp.json().catch(() => ({}));
  logAiStatus('inventory-ai', { model, status: resp.status, ms: Date.now() - t0, hasImage: Boolean(imageBase64), detail: resp.ok ? '' : (data?.error?.message || '') });
  if (!resp.ok) {
    const err = new Error(data?.error?.message ? `Claude ${resp.status}: ${data.error.message}` : `Claude HTTP ${resp.status}`);
    err.status = resp.status;
    err.geminiStatus = resp.status;
    err.geminiModel = model;
    throw err;
  }
  return data?.content?.[0]?.text || '';
}

export async function generateInventoryReply({
  apiKey,
  messages = [],
  message = '',
  imageBase64 = '',
  imageMime = 'image/jpeg',
  context = {},
  timeoutMs = 52000,
  hedgeDelayMs = 0,
  caller = null
}) {
  const cleanKey = String(apiKey || '').trim();
  const validPrefix = cleanKey.startsWith('AIza') || cleanKey.startsWith('AQ.') || cleanKey.startsWith('sk-ant-');
  if (!cleanKey || cleanKey.length < 20 || (!caller && !validPrefix)) {
    const err = new Error('مفتاح الذكاء الاصطناعي غير مضبوط أو غير صالح على الخادم (يجب أن يبدأ بـ AIza من Google AI Studio)');
    err.status = 503;
    throw err;
  }

  const combined = messages.length
    ? [...messages]
    : (message || imageBase64 ? [{ role: 'user', content: message || 'تعرّف على هذا المنتج من الصورة وجهّز بياناته للمخزون.' }] : []);
  if (message && messages.length && messages[messages.length - 1]?.content !== message) {
    combined.push({ role: 'user', content: message });
  }
  const clean = sanitizeInventoryMessages(combined);
  if (!clean.length) {
    if (imageBase64) clean.push({ role: 'user', content: 'تعرّف على هذا المنتج من الصورة واقترح اسمه وتصنيفه.' });
    else throw Object.assign(new Error('أرسل صورة أو رسالة للوكيل'), { status: 400 });
  }

  // Server-side safety compression: ensure max 1024px longest edge & <500KB JPEG before hitting Gemini Vision
  let finalImgB64 = String(imageBase64 || '').trim();
  let finalImgMime = String(imageMime || 'image/jpeg');
  if (finalImgB64) {
    const comp = await compressBase64Image(finalImgB64, finalImgMime, { maxEdge: 1024, quality: 75, maxBytes: 480 * 1024 });
    finalImgB64 = comp.base64;
    finalImgMime = comp.mimeType;
  }

  const lastUserText = clean[clean.length - 1]?.content || message || '';
  const compactCtx = compactInventoryContext(context, {
    hasImage: Boolean(finalImgB64),
    maxProducts: finalImgB64 ? 20 : 50,
    hintText: lastUserText
  });
  const snapshot = JSON.stringify(compactCtx);
  const system = `${SYSTEM_PROMPT}\n\nملخص المخزون (${compactCtx.summary.product_count} منتج):\n${snapshot}`;
  const isClaude = cleanKey.startsWith('sk-ant-');
  const envFast = String(process.env.GEMINI_FAST_MODEL || '').trim();
  const primaryGemini = envFast && !/gemini-2\./i.test(envFast) ? envFast : 'gemini-3.5-flash-lite';
  const models = isClaude
    ? [process.env.CLAUDE_FAST_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest']
    : [primaryGemini, 'gemini-3.8-flash', 'gemini-3.6-flash'].filter((v, i, a) => a.indexOf(v) === i);
  const call = caller || (isClaude ? callClaudeVision : callGeminiVision);

  const effectiveHedge = Number(hedgeDelayMs) > 0 ? Number(hedgeDelayMs) : (finalImgB64 ? 5000 : 4500);
  const { value: raw, model } = await runHedgedModels({
    models,
    hedgeDelayMs: effectiveHedge,
    deadlineMs: Math.min(55000, Math.max(8000, Number(timeoutMs) || 52000)),
    primaryTimeoutMs: 24000,
    hedgeTimeoutMs: 20000,
    runModel: (m, ms, signal) => call(cleanKey, m, clean, system, finalImgB64, finalImgMime, ms, signal)
  });
  return { ...extractInventoryResponse(raw), model };
}
