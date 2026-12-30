/**
 * Natural Arabic WhatsApp Sales & Support Agent + Voice Understanding + Freeform Trainer for Rawaj Pro.
 * - Supports Google Gemini (AIza / Vertex Express AQ.) including native multimodal Voice Note transcription
 *   (Arabic, Mauritanian Hassaniya, French) and Anthropic Claude (sk-ant-).
 * - Filters out Gemini 2.5 `thought: true` parts & disables thinking budget for crisp, fast, ungarbled JSON.
 * - Normalizes multi-turn history into strictly alternating user/model turns so Gemini never 400s on consecutive turns.
 * - Truly conversational, intelligent, non-repetitive agent that answers off-topic questions genuinely & naturally.
 * - All order prices are strictly validated server-side against Supabase `services_or_pages`.
 */

import { fetchWithAbort, runHedgedModels } from './ai-hedge.js';

export function normalizeTraining(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const rules = Array.isArray(obj.rules)
    ? obj.rules
        .filter(r => r && (r.q || r.a))
        .slice(0, 40)
        .map((r, i) => ({
          id: String(r.id || `rule-${i + 1}`),
          q: String(r.q || '').trim().slice(0, 200),
          a: String(r.a || '').trim().slice(0, 500)
        }))
        .filter(r => r.a)
    : [];
  const mediaMode = ['image', 'pdf', 'both', 'none'].includes(obj.invoice_media)
    ? obj.invoice_media
    : 'image';
  return {
    instructions: String(obj.instructions || '').trim().slice(0, 3500),
    rules,
    invoice_media: mediaMode
  };
}

/**
 * Ensures multi-turn chat history strictly starts with 'user' and alternates 'user'/'model'
 * by merging consecutive messages of the same role. Prevents Gemini 400 Invalid Argument errors.
 */
export function normalizeGeminiContents(messages) {
  const out = [];
  for (const m of messages || []) {
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'model' : 'user';
    const text = String(m?.content || '').trim();
    if (!text) continue;
    if (!out.length && role === 'model') continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += '\n' + text;
    } else {
      out.push({ role, parts: [{ text }] });
    }
  }
  return out;
}

export function normalizeClaudeMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'assistant' : 'user';
    const text = String(m?.content || '').trim();
    if (!text) continue;
    if (!out.length && role === 'assistant') continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content += '\n' + text;
    } else {
      out.push({ role, content: text });
    }
  }
  return out;
}

export function extractTextFromGeminiParts(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  // CRITICAL: Exclude Gemini 2.5 internal thinking parts (`part.thought === true`)!
  const visible = parts
    .filter(p => p && !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('');
  if (visible.trim()) return visible.trim();
  return parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('').trim();
}

export function buildSystemPrompt({
  shopName,
  greeting,
  services,
  transferAccounts,
  autoIssue,
  training = null,
  customerInvoices = []
}) {
  const tr = normalizeTraining(training);
  const catalog = (services || []).map(s => ({
    service_id: s.id,
    name: s.name,
    price_mru: Number(s.default_price || 0),
    category: s.category || ''
  }));

  const payInfo = Object.entries(transferAccounts || {})
    .filter(([k, v]) => v && !k.startsWith('_'))
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');

  const trainedRulesText = tr.rules.length
    ? tr.rules.map((r, i) => `${i + 1}. ${r.q ? `(${r.q}): ` : ''}${r.a}`).join('\n')
    : '';

  const custInvText = (customerInvoices || []).length
    ? JSON.stringify(customerInvoices.slice(0, 5))
    : '';

  return [
    `أنت وكيل ذكاء اصطناعي حقيقي، ذكي، لبق، وطبيعي تمامًا لمتجر «${shopName}» عبر واتساب.`,
    `تتفاعل مع الناس بحيوية وذكاء مثل مساعد ذكي حقيقي وإنسان فاهم — لست روبوتًا بقوالب جامدة أبدًا.`,
    greeting ? `نبذة عن المتجر: ${greeting}` : '',
    tr.instructions ? `توجيهات ومعلومات صاحب المتجر التي درّبك عليها (افهمها والتزم بها بأسلوب طبيعي):\n${tr.instructions}` : '',
    trainedRulesText ? `معلومات إضافية علّمك إياها صاحب المتجر:\n${trainedRulesText}` : '',
    `قواعد التفاعل الذكي:`,
    `1. اقرأ سجل المحادثة السابقة بعناية وواصل الكلام طبيعيًا من حيث توقف الزبون. لا تكرر الترحيب ولا تعيد نفس الإجابة ولا تكرر قائمة الأسعار إلا إذا طلبها الزبون.`,
    `2. إذا سألك الزبون عن أي موضوع عام أو خارج خدمات المتجر (مثل الطقس، نصيحة، سؤال ثقافي، دردشة، تحية، سؤال يومي…): أجب عنه بإجابة حقيقية ومفيدة وذكية وودودة مثل إنسان مثقف، وبطريقة مختصرة وطبيعية، بدون أن ترفض الإجابة أو تكرر عبارة آلية. فقط إن كان مناسبًا أضف لمسة لطيفة أنك جاهز لمساعدته في أي شيء يخص «${shopName}».`,
    `3. إذا أرسل الزبون رسالة صوتية (ستصلك مكتوبة مع وسم [رسالة صوتية])، تفاعل معها طبيعيًا جدًا كأنك سمعتها بأذنك.`,
    `4. عند الحديث عن خدمات أو أسعار «${shopName}» أو إنشاء طلب، التزم بدقة بالكتالوج الحقيقي أدناه ولا تخترع أسعارًا أو خدمات غير موجودة.`,
    `5. إذا أكّد الزبون طلب خدمة/منتج من الكتالوج، أرجع الكائن "order" بالـ service_id والكمية الصحيحة فقط.`,
    `6. إذا سأل الزبون عن حالة طلبه (مثل: «هل وافق؟»، «وين طلبي؟») راجع «فواتير هذا الزبون» أدناه وأخبره بحالتها الحقيقية.`,
    `7. إذا طلب الزبون الفاتورة (صورة أو PDF أو إيصال)، عيّن "send_invoice":"latest" (أو رقم الفاتورة مثل "RW-105") وعيّن "media_format" إلى "pdf" أو "image" أو "both" حسب طلبه.`,
    `8. ${autoIssue ? 'الطلبات الجديدة تُعتمد تلقائيًا كفاتورة رسمية.' : 'الطلبات الجديدة تُسجّل كمسودة بانتظار موافقة صاحب المتجر.'}`,
    payInfo ? `حسابات الدفع المتاحة للمتجر: ${payInfo}` : '',
    custInvText ? `فواتير هذا الزبون الأخيرة (JSON): ${custInvText}` : '',
    catalog.length ? `كتالوج المتجر الحقيقي (JSON):\n${JSON.stringify(catalog)}` : 'كتالوج المتجر: لم يُضف صاحب المتجر خدمات محددة بعد، تفاعل بلطف وأخبر الزبون أنك تستطيع تحويل استفساره لصاحب المتجر عند الحاجة.',
    `أجب بصيغة JSON صالحة فقط بدون أي كلام خارج JSON:`,
    `{"reply":"ردك الحقيقي الذكي والطبيعي للزبون","order":null,"send_invoice":null,"media_format":null}`,
    `وعند وجود طلب مؤكد من الكتالوج:`,
    `{"reply":"تأكيد الطلب بأسلوب طبيعي","order":{"items":[{"service_id":"المعرف_الحقيقي","qty":1}]},"send_invoice":"new","media_format":null}`
  ].filter(Boolean).join('\n');
}

export function validateOrderItems(rawItems, services) {
  if (!Array.isArray(rawItems) || !rawItems.length) return [];
  const byId = new Map(services.map(s => [String(s.id), s]));
  const verified = [];

  for (const raw of rawItems) {
    const svc = byId.get(String(raw?.service_id || ''));
    if (!svc) continue;
    const qty = Math.min(99, Math.max(1, Math.round(Number(raw?.qty || 1))));
    const unit = Number(svc.default_price || 0);
    if (!(unit > 0)) continue;
    verified.push({
      service_id: svc.id,
      name: svc.name,
      qty,
      unit_price: Math.round(unit * qty * 100) / 100,
      description: qty > 1 ? `${svc.name} (×${qty})` : svc.name
    });
  }
  return verified;
}

function unescapeJsonStr(s) {
  return String(s || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');

  if (start === -1) {
    // Model returned clean natural text without JSON wrapper — use it directly!
    return { reply: candidate || 'مرحبًا بك! كيف يمكنني مساعدتك اليوم؟', order: null, send_invoice: null, media_format: null };
  }

  const slice = end > start ? candidate.slice(start, end + 1) : candidate.slice(start);
  try {
    const parsed = JSON.parse(slice);
    const mediaFormat = ['image', 'pdf', 'both'].includes(parsed.media_format) ? parsed.media_format : null;
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'شكرًا لتواصلك معنا! كيف أساعدك؟',
      order: parsed.order && Array.isArray(parsed.order.items) ? parsed.order : null,
      send_invoice: typeof parsed.send_invoice === 'string' ? parsed.send_invoice.trim() : null,
      media_format: mediaFormat
    };
  } catch {
    // Graceful recovery: extract "reply" string value even if JSON had unescaped newlines or was truncated
    const m = slice.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/s) || slice.match(/"reply"\s*:\s*"([\s\S]+?)(?:"\s*,\s*"(?:order|send_invoice|media_format)"|"\s*}|$)/);
    if (m && m[1]) {
      return { reply: unescapeJsonStr(m[1]), order: null, send_invoice: null, media_format: null };
    }
    // Never leak raw JSON braces to the customer!
    const stripped = candidate.replace(/^\{[\s\S]*$/, '').trim();
    return {
      reply: stripped || 'أهلًا بك! تفضل، كيف يمكنني مساعدتك الآن؟',
      order: null,
      send_invoice: null,
      media_format: null
    };
  }
}

function geminiEndpoints(apiKey, model) {
  const isVertexKey = apiKey.startsWith('AQ.');
  return isVertexKey
    ? [
        { url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, headers: { 'content-type': 'application/json' } },
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ]
    : [
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ];
}

async function callClaude(apiKey, systemPrompt, messages) {
  const models = [process.env.CLAUDE_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest'];
  const cleanMsgs = normalizeClaudeMessages(messages);
  let lastErr = null;
  for (const model of models) {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: 1000,
        system: systemPrompt,
        messages: cleanMsgs
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data?.content?.[0]?.text || '';
    lastErr = new Error(data?.error?.message || `Claude API ${resp.status}`);
    if (![429, 500, 503, 529, 404].includes(resp.status)) throw lastErr;
  }
  throw lastErr || new Error('Claude unavailable');
}

function getWhatsAppGeminiModels() {
  const envM = String(process.env.GEMINI_MODEL || '').trim();
  const primary = envM && !/gemini-2\./i.test(envM) ? envM : 'gemini-3.8-flash';
  return [primary, 'gemini-3.5-flash-lite', 'gemini-3.6-flash'];
}

async function callGemini(apiKey, systemPrompt, messages, temperature = 0.65) {
  const models = getWhatsAppGeminiModels();
  const contents = normalizeGeminiContents(messages);

  const makeBody = (model, useThinkCfg) => {
    const isG3 = /gemini-3/i.test(model);
    const isG25 = model.includes('2.5');
    return JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json',
        ...(useThinkCfg
          ? (isG3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : isG25 ? { thinkingConfig: { thinkingBudget: 0 } } : {})
          : {})
      }
    });
  };

  const runSingle = async (model, timeoutMs, signal) => {
    const eps = geminiEndpoints(apiKey, model);
    const wantsThink = /gemini-3/i.test(model) || model.includes('2.5');
    let lastErr = null;
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i];
      const t0 = Date.now();
      let resp;
      try {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makeBody(model, wantsThink) }, timeoutMs, signal, 'انتهت مهلة وكيل واتساب — حاول مجددًا');
      } catch (err) {
        if (err?.code !== 'CANCELLED') {
          console.log(`[whatsapp-ai] model=${model} status=${err.status || 'ERR'} ms=${Date.now() - t0}`);
        }
        throw err;
      }
      let data = await resp.json().catch(() => ({}));
      if (!resp.ok && resp.status === 400 && wantsThink && /thinking/i.test(JSON.stringify(data))) {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makeBody(model, false) }, Math.max(6000, timeoutMs - (Date.now() - t0)), signal, 'انتهت مهلة وكيل واتساب — حاول مجددًا');
        data = await resp.json().catch(() => ({}));
      }
      console.log(`[whatsapp-ai] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
      if (resp.ok) {
        return extractTextFromGeminiParts(data);
      }
      lastErr = new Error(data?.error?.message || `Gemini API ${resp.status}`);
      lastErr.status = resp.status;
      if ([400, 401, 403, 404].includes(resp.status) && i < eps.length - 1) continue;
      throw lastErr;
    }
    throw lastErr || new Error('Gemini unavailable');
  };

  const { value } = await runHedgedModels({
    models,
    hedgeDelayMs: 6500,
    deadlineMs: 36000,
    primaryTimeoutMs: 22000,
    hedgeTimeoutMs: 16000,
    runModel: runSingle
  });
  return value;
}

/**
 * Transcribe a voice note (WhatsApp OGG/Opus or browser WebM/MP4/MP3) using Gemini multimodal audio.
 * Understands Arabic, Mauritanian Hassaniya, and French natively.
 */
export async function transcribeVoiceNote({ apiKey, audioBuffer, mimeType = 'audio/ogg' }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.startsWith('sk-ant-') || cleanKey.length < 20) {
    const err = new Error('ميزة سماع الصوت تتطلب مفتاح Gemini مضبوطًا على الخادم');
    err.status = 503;
    throw err;
  }
  if (!audioBuffer || !audioBuffer.length) {
    const err = new Error('الملف الصوتي فارغ');
    err.status = 400;
    throw err;
  }
  const cleanMime = String(mimeType || 'audio/ogg').split(';')[0].trim().toLowerCase() || 'audio/ogg';
  const b64 = Buffer.isBuffer(audioBuffer) ? audioBuffer.toString('base64') : Buffer.from(audioBuffer).toString('base64');

  const models = getWhatsAppGeminiModels();
  const makePayload = (model, useThinkCfg) => {
    const isG3 = /gemini-3/i.test(model);
    const isG25 = model.includes('2.5');
    return JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: cleanMime, data: b64 } },
          { text: 'استمع لهذه الرسالة الصوتية (بالعربية أو الحسانية الموريتانية أو الفرنسية) واكتب ما قيل فيها بنص واضح ودقيق بالعربية الفصحى السهلة أو بنفس اللهجة المفهومة. أرجع النص المنطوق فقط بدون مقدمات أو تعليق.' }
        ]
      }],
      generationConfig: {
        temperature: 0.1,
        ...(useThinkCfg
          ? (isG3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : isG25 ? { thinkingConfig: { thinkingBudget: 0 } } : {})
          : {})
      }
    });
  };

  const runAudioModel = async (model, timeoutMs, signal) => {
    const eps = geminiEndpoints(cleanKey, model);
    const wantsThink = /gemini-3/i.test(model) || model.includes('2.5');
    let lastErr = null;
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i];
      const t0 = Date.now();
      let resp;
      try {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(model, wantsThink) }, timeoutMs, signal, 'انتهت مهلة سماع الرسالة الصوتية — حاول مجددًا');
      } catch (err) {
        if (err?.code !== 'CANCELLED') {
          console.log(`[whatsapp-audio] model=${model} status=${err.status || 'ERR'} ms=${Date.now() - t0}`);
        }
        throw err;
      }
      let data = await resp.json().catch(() => ({}));
      if (!resp.ok && resp.status === 400 && wantsThink && /thinking/i.test(JSON.stringify(data))) {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(model, false) }, Math.max(8000, timeoutMs - (Date.now() - t0)), signal, 'انتهت مهلة سماع الرسالة الصوتية — حاول مجددًا');
        data = await resp.json().catch(() => ({}));
      }
      console.log(`[whatsapp-audio] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
      if (resp.ok) {
        return extractTextFromGeminiParts(data);
      }
      lastErr = new Error(data?.error?.message || `Gemini Audio HTTP ${resp.status}`);
      lastErr.status = resp.status;
      if ([400, 401, 403, 404].includes(resp.status) && i < eps.length - 1) continue;
      throw lastErr;
    }
    throw lastErr || new Error('تعذر سماع الرسالة الصوتية حاليًا');
  };

  const { value: text, model } = await runHedgedModels({
    models,
    hedgeDelayMs: 8000,
    deadlineMs: 42000,
    primaryTimeoutMs: 26000,
    hedgeTimeoutMs: 18000,
    runModel: runAudioModel
  });
  return { text, model };
}

function normalizeAr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .trim();
}

function stemArToken(w) {
  return w.replace(/^ال(?=[\u0621-\u064A]{3,})/, '');
}

function matchTrainedRule(userMessage, training) {
  const tr = normalizeTraining(training);
  if (!tr.rules.length) return null;
  const msg = normalizeAr(userMessage);
  const msgStemmed = msg.split(/[\s،,؟?!/]+/).map(stemArToken).join(' ');
  let best = null;
  let bestScore = 0;
  for (const r of tr.rules) {
    const qNorm = normalizeAr(r.q);
    if (!qNorm) continue;
    const qStemmed = qNorm.split(/[\s،,؟?!/]+/).map(stemArToken).join(' ');
    if (msg.includes(qNorm) || msgStemmed.includes(qStemmed) || (qNorm.includes(msg) && msg.length >= 3)) {
      return r;
    }
    const tokens = qNorm.split(/[\s،,؟?!/]+/).map(stemArToken).filter(w => w.length >= 3);
    if (!tokens.length) continue;
    const hits = tokens.filter(t => msgStemmed.includes(t)).length;
    const score = hits / tokens.length;
    if (hits > 0 && score >= 0.4 && score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

/**
 * Smart deterministic fallback ONLY when no AI key is present or AI APIs are completely unreachable.
 */
export function deterministicCatalogReply({
  shopName,
  services = [],
  transferAccounts = {},
  userMessage,
  autoIssue = false,
  training = null,
  customerInvoices = []
}) {
  const text = String(userMessage || '').trim();
  const norm = normalizeAr(text);

  // 1. Explicit invoice / PDF / image request
  const asksPdf = /(pdf|بي دي اف|بيدي اف|ملف)/.test(norm);
  const asksImg = /(صوره|صور|ايصال)/.test(norm);
  const asksInvoice = /(فاتور|ايصال|pdf|بي دي اف)/.test(norm);
  if (asksInvoice && customerInvoices.length) {
    const latest = customerInvoices[0];
    const fmt = (asksPdf && asksImg) ? 'both' : asksPdf ? 'pdf' : asksImg ? 'image' : null;
    return {
      reply: `تفضل فاتورتك رقم ${latest.number} بإجمالي ${Number(latest.total || 0).toLocaleString('en-US')} أوقية (${latest.is_draft ? 'بانتظار موافقة المتجر' : 'معتمدة'}).`,
      order: null,
      send_invoice: latest.number,
      media_format: fmt
    };
  }

  // 2. Order approval / status follow-up ("هل وافق؟" / "وين طلبي؟")
  if (/(وافق|موافق|اعتماد|حاله الطلب|طلبي|تم تاكيد|تاكد)/.test(norm)) {
    if (customerInvoices.length) {
      const latest = customerInvoices[0];
      return {
        reply: latest.is_draft
          ? `طلبك رقم ${latest.number} (${latest.items || ''}) ما زال بانتظار موافقة صاحب متجر ${shopName}، وسنبلغك فور اعتماده.`
          : `نعم، تمت الموافقة على طلبك رقم ${latest.number} واعتماد الفاتورة بإجمالي ${Number(latest.total || 0).toLocaleString('en-US')} أوقية!`,
        order: null,
        send_invoice: latest.is_draft ? null : latest.number,
        media_format: null
      };
    }
    return {
      reply: `لا يوجد طلب مسجّل باسمك حاليًا في ${shopName}. أخبرني بما تحتاج وسأساعدك فورًا.`,
      order: null,
      send_invoice: null,
      media_format: null
    };
  }

  // 3. Merchant's trained custom Q&A rules
  const trainedHit = matchTrainedRule(text, training);
  if (trainedHit) {
    return { reply: trainedHit.a, order: null, send_invoice: null, media_format: null };
  }

  // 4. Order intent matching real services
  const wantsOrder = /(اريد|اطلب|احجز|ابغي|سجل لي|اعمل لي|بغيت|نريد|هات|اعطني)/.test(norm);
  const matched = [];
  for (const s of services) {
    const sNorm = normalizeAr(s.name);
    const tokens = sNorm.split(/\s+/).filter(w => w.length >= 2);
    const hits = tokens.filter(t => norm.includes(t)).length;
    if (sNorm && (norm.includes(sNorm) || (tokens.length && hits >= Math.min(2, tokens.length)))) {
      const qtyMatch = text.match(/(\d+)/);
      const qty = qtyMatch ? Math.min(99, Math.max(1, Number(qtyMatch[1]))) : 1;
      matched.push({ service_id: s.id, qty });
    }
  }

  if (wantsOrder && matched.length) {
    const verified = validateOrderItems(matched, services);
    const total = verified.reduce((a, b) => a + b.unit_price, 0);
    const listTxt = verified.map(x => `• ${x.description}: ${x.unit_price.toLocaleString('en-US')} أوقية`).join('\n');
    return {
      reply: `تم استلام طلبك بنجاح في ${shopName}:\n${listTxt}\nالإجمالي: ${total.toLocaleString('en-US')} أوقية.\n${autoIssue ? 'تم اعتماد فاتورتك تلقائيًا.' : 'تم تسجيل الطلب كمسودة بانتظار موافقة صاحب المتجر وسيتم تأكيده لك قريبًا.'}`,
      order: { items: matched },
      send_invoice: 'new',
      media_format: asksPdf ? 'pdf' : asksImg ? 'image' : null
    };
  }

  // 5. Payment methods inquiry
  if (/(بنكيلي|سداد|مصرفي|دفع|حساب|تحويل|ارسل الفلوس|كيف ادفع)/.test(norm)) {
    const lines = [
      transferAccounts.bankily ? `• بنكيلي: ${transferAccounts.bankily}` : '',
      transferAccounts.sedad ? `• سداد: ${transferAccounts.sedad}` : '',
      transferAccounts.masrvi ? `• مصرفي: ${transferAccounts.masrvi}` : ''
    ].filter(Boolean);
    return {
      reply: lines.length
        ? `يمكنك الدفع لمتجر ${shopName} عبر:\n${lines.join('\n')}`
        : `تواصل معنا وسنرسل لك بيانات الدفع مباشرة.`,
      order: null,
      send_invoice: null,
      media_format: null
    };
  }

  // 6. Thanks / closing
  if (/(شكرا|مشكور|جزاك|يعطيك العافيه|ممتاز|تمام|حسنا)/.test(norm) && text.length < 40) {
    return {
      reply: `على الرحب والسعة! يسعدنا خدمتك في ${shopName} في أي وقت.`,
      order: null,
      send_invoice: null,
      media_format: null
    };
  }

  // 7. Asking for catalog/prices OR greeting
  if (/(سعر|اسعار|خدم|منتج|قائمه|كم|بكم|السلام|مرحب|اهل)/.test(norm)) {
    const catalogLines = services.slice(0, 8).map(s => `• ${s.name}: ${Number(s.default_price).toLocaleString('en-US')} أوقية`).join('\n');
    return {
      reply: `أهلًا بك في ${shopName}!\nخدماتنا وأسعارنا المعتمدة:\n${catalogLines || 'أخبرني بما تحتاجه وسأساعدك فورًا.'}`,
      order: null,
      send_invoice: null,
      media_format: null
    };
  }

  // 8. Polite off-topic response
  return {
    reply: `أهلًا بك! أنا مساعد متجر ${shopName}، ويسعدني التحدث معك ومساعدتك. أخبرني أكثر عما تبحث عنه أو إذا كنت ترغب في معرفة خدماتنا وأسعارنا.`,
    order: null,
    send_invoice: null,
    media_format: null
  };
}

export async function generateWhatsAppReply({
  apiKey,
  shopName,
  greeting,
  services,
  transferAccounts,
  history = [],
  userMessage,
  autoIssue,
  training = null,
  customerInvoices = []
}) {
  const cleanKey = String(apiKey || '').trim();
  const tr = normalizeTraining(training);

  if (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20) {
    const det = deterministicCatalogReply({ shopName, services, transferAccounts, userMessage, autoIssue, training: tr, customerInvoices });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format,
      aiUsed: false
    };
  }

  const systemPrompt = buildSystemPrompt({ shopName, greeting, services, transferAccounts, autoIssue, training: tr, customerInvoices });
  const chatMessages = [
    ...history.slice(-14).map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: String(m.body || '').slice(0, 800) })),
    { role: 'user', content: String(userMessage || '').slice(0, 1000) }
  ];

  try {
    const raw = cleanKey.startsWith('sk-ant-')
      ? await callClaude(cleanKey, systemPrompt, chatMessages)
      : await callGemini(cleanKey, systemPrompt, chatMessages, 0.65);

    const parsed = extractJson(raw);
    const verifiedItems = validateOrderItems(parsed.order?.items || [], services || []);
    return {
      reply: parsed.reply,
      verifiedItems,
      sendInvoice: parsed.send_invoice || (verifiedItems.length ? 'new' : null),
      mediaFormat: parsed.media_format,
      aiUsed: true
    };
  } catch (err) {
    console.warn('[whatsapp-ai] AI failover to smart deterministic handler:', err?.message || err);
    const det = deterministicCatalogReply({ shopName, services, transferAccounts, userMessage, autoIssue, training: tr, customerInvoices });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format,
      aiUsed: false
    };
  }
}

/**
 * Deterministic Arabic training parser (used ONLY when offline or AI key missing).
 */
export function parseTrainingFallback(merchantMessage) {
  const msg = String(merchantMessage || '').trim();
  const m = msg.match(/(?:اذا|إذا|لو|عندما)\s+(?:سال|سأل|يسال|يسأل|طلب|سألك|سالك)(?:\s+الزبون|\s+العميل)?(?:\s+عن)?\s+(.+?)\s+(?:قل له|قول له|اجب|أجب|رد عليه|اخبره|أخبره|اجبه|أجبه)(?:\s+بـ|\s+ان|\s+أن)?[:\s،]*(.+)/i);
  if (m && m[1] && m[2]) {
    const q = m[1].trim().slice(0, 120);
    const a = m[2].trim().slice(0, 450);
    return {
      reply: `فهمت وحفظت ذلك! من الآن إذا سأل الزبون عن «${q}» سأجيبه:\n«${a}»`,
      added_rules: [{ q, a }],
      append_instruction: ''
    };
  }
  const m2 = msg.match(/^(.+?)\s*(?:=>|->|←|:)\s*(.+)$/);
  if (m2 && m2[1].length >= 3 && m2[2].length >= 3) {
    const q = m2[1].replace(/^(سؤال|السؤال)\s*[:\-]?\s*/, '').trim().slice(0, 120);
    const a = m2[2].replace(/^(جواب|الجواب|الرد)\s*[:\-]?\s*/, '').trim().slice(0, 450);
    return {
      reply: `حفظت القاعدة الجديدة! عند السؤال عن «${q}» سأرد بـ:\n«${a}»`,
      added_rules: [{ q, a }],
      append_instruction: ''
    };
  }
  return {
    reply: `فهمتك تمامًا وحفظت كلامك في ذاكرتي وسألتزم به بطبيعية مع كل الزبائن:\n«${msg}»`,
    added_rules: [],
    append_instruction: msg.slice(0, 600)
  };
}

/**
 * Freeform Interactive Trainer: the shop owner talks naturally (text OR voice) directly to their WhatsApp agent
 * like coaching a real human assistant — distinguishes chatting/testing from actual instructions so memory stays crystal-clean.
 */
export async function trainWhatsAppAgent({
  apiKey,
  shopName,
  services = [],
  existingTraining = null,
  merchantMessage,
  trainerHistory = []
}) {
  const tr = normalizeTraining(existingTraining);
  const msg = String(merchantMessage || '').trim();
  if (!msg) throw Object.assign(new Error('اكتب أو سجّل ما تريد تعليم الوكيل عليه'), { status: 400 });

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20) {
    return parseTrainingFallback(msg);
  }

  const systemPrompt = [
    `أنت وكيل الذكاء الاصطناعي الحقيقي لمتجر «${shopName}»، والآن صاحب المتجر يتحدث معك مباشرة (نصًا أو برسالة صوتية) ليدرّبك ويدردش معك.`,
    `تصرف معه مثل مساعد ذكي حقيقي فاهم ومرن (مثل شات جي بي تي / جيميناي) — بدون قوالب جامدة وبدون تكرار.`,
    `مهمتك:`,
    `1. تفاعل معه بذكاء وطبيعية: إذا سألك سؤالًا أو حيّاك أو أراد اختبارك ("كيف سترد لو...") فأجبه بطبيعية وذكاء بدون أن تحفظ كلام الدردشة العادي كتعليمة.`,
    `2. إذا أعطاك معلومة عن المتجر أو سياسة أو أسلوب تعامل أو طريقة رد على الزبائن: لخّصها بجملة واضحة وصافية في "append_instruction" (وإن ذكر سؤالًا معيّنًا وإجابته فأضفه أيضًا في "added_rules")، ثم أكّد له بأسلوب طبيعي أنك فهمت وحفظت.`,
    `3. لا تكرر نفس التعليمات الموجودة أصلًا في ذاكرتك الحالية.`,
    `ذاكرتك الحالية:\n${tr.instructions || '(فارغة بعد)'}`,
    `الإجابات المحفوظة حاليًا: ${JSON.stringify(tr.rules.slice(-15))}`,
    `خدمات المتجر: ${JSON.stringify((services || []).map(s => ({ name: s.name, price: s.default_price })))}`,
    `أرجع JSON صالحًا فقط بهذا الشكل:`,
    `{"reply":"ردك الحقيقي والطبيعي لصاحب المتجر","should_save":true,"added_rules":[],"append_instruction":""}`
  ].join('\n');

  const messages = [
    ...trainerHistory.slice(-10).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 700) })),
    { role: 'user', content: msg.slice(0, 1000) }
  ];

  try {
    const raw = cleanKey.startsWith('sk-ant-')
      ? await callClaude(cleanKey, systemPrompt, messages)
      : await callGemini(cleanKey, systemPrompt, messages, 0.55);

    const fenced = String(raw || '').match(/```(?:json)?\s*([\s\S]*?)```/i);
    const cand = fenced ? fenced[1].trim() : String(raw || '').trim();
    const s = cand.indexOf('{');
    const e = cand.lastIndexOf('}');
    if (s === -1 || e <= s) {
      return { reply: cand || 'فهمت عليك تمامًا ✓', added_rules: [], append_instruction: '' };
    }
    const parsed = JSON.parse(cand.slice(s, e + 1));
    const shouldSave = parsed.should_save !== false;
    const addedRules = shouldSave && Array.isArray(parsed.added_rules)
      ? parsed.added_rules
          .filter(r => r && r.a)
          .slice(0, 5)
          .map(r => ({ q: String(r.q || '').trim().slice(0, 200), a: String(r.a || '').trim().slice(0, 500) }))
      : [];
    const appendInstr = shouldSave && typeof parsed.append_instruction === 'string'
      ? parsed.append_instruction.trim().slice(0, 600)
      : '';
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'فهمت عليك تمامًا وحفظت ذلك في ذاكرتي ✓',
      added_rules: addedRules,
      append_instruction: appendInstr
    };
  } catch (err) {
    console.warn('[whatsapp-train] AI fallback:', err?.message || err);
    return parseTrainingFallback(msg);
  }
}
