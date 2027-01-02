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
import { compressBase64Image } from './image-compress.js';
import { checkStockAvailability } from './bankily-verify.js';

const greetingStateByWs = new Map();

/**
 * Rule 5 (Anti-Ban Greeting Variation):
 * Rotates through a shuffled deck of 5 natural Arabic greetings so consecutive customers
 * never receive the exact same verbatim greeting text (and 5 consecutive new customers
 * see all 5 distinct variations).
 */
export function pickVariedGreeting(workspaceId = 'default', shopName = 'رَواج', customGreeting = '') {
  const shop = String(shopName || 'رَواج').trim();
  const extra = String(customGreeting || '').trim();
  const templates = [
    `أهلًا وسهلًا بك في ${shop}! يسعدنا تواصلك، كيف نقدر نساعدك اليوم؟`,
    `مرحبًا بك في ${shop}، شرّفتنا! أخبرني بما تبحث عنه وسأخدمك فورًا.`,
    `السلام عليكم وحياك الله في ${shop}! تفضل، بماذا يمكنني مساعدتك الآن؟`,
    `يا هلا بك معنا في ${shop}! أنا هنا لخدمتك والإجابة عن أي استفسار أو طلب.`,
    `مرحبًا وأهلًا بك في ${shop}، كيف أحوالك؟ تفضل بطلبك أو سؤالك وسأرتب لك كل شيء.`
  ];
  const key = String(workspaceId || shop || 'default');
  let st = greetingStateByWs.get(key);
  if (!st) {
    st = { deck: [], lastIdx: -1 };
    greetingStateByWs.set(key, st);
  }
  if (!st.deck.length) {
    const fresh = templates.map((_, i) => i);
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    if (fresh[0] === st.lastIdx && fresh.length > 1) {
      [fresh[0], fresh[1]] = [fresh[1], fresh[0]];
    }
    st.deck = fresh;
  }
  const chosenIdx = st.deck.shift();
  st.lastIdx = chosenIdx;
  const base = templates[chosenIdx];
  return extra ? `${base}\n${extra}` : base;
}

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
export function normalizeGeminiContents(messages, imageBase64 = '', imageMime = 'image/jpeg') {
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
  if (imageBase64) {
    const cleanMime = String(imageMime || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';
    const imgPart = { inlineData: { mimeType: cleanMime, data: imageBase64 } };
    if (out.length && out[out.length - 1].role === 'user') {
      out[out.length - 1].parts.unshift(imgPart);
    } else {
      out.push({ role: 'user', parts: [imgPart, { text: 'أرسل الزبون هذه الصورة بدون نص.' }] });
    }
  }
  return out;
}

export function normalizeClaudeMessages(messages, imageBase64 = '', imageMime = 'image/jpeg') {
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
  if (imageBase64) {
    const cleanMime = String(imageMime || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';
    const last = out[out.length - 1];
    const caption = last && last.role === 'user' ? String(last.content) : 'أرسل الزبون هذه الصورة بدون نص.';
    const contentBlocks = [
      { type: 'image', source: { type: 'base64', media_type: cleanMime, data: imageBase64 } },
      { type: 'text', text: caption }
    ];
    if (last && last.role === 'user') last.content = contentBlocks;
    else out.push({ role: 'user', content: contentBlocks });
  }
  return out;
}

export function extractTextFromGeminiParts(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  // CRITICAL: Exclude internal thinking parts (`part.thought === true`)!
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
  customerInvoices = [],
  todayDate = new Date().toISOString().slice(0, 10),
  hasImage = false
}) {
  const tr = normalizeTraining(training);
  const catalog = (services || []).slice(0, 60).map(s => {
    const item = {
      service_id: s.id,
      name: s.name,
      price_mru: Number(s.default_price || 0),
      category: s.category || ''
    };
    if (s.qty !== undefined && s.qty !== null && Number.isFinite(Number(s.qty))) {
      item.qty_in_stock = Math.max(0, Math.round(Number(s.qty)));
    }
    return item;
  });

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
    `أنت وكيل ذكاء اصطناعي حقيقي، ذكي، لبق، وطبيعي تمامًا لمتجر «${shopName}» عبر واتساب. تاريخ اليوم: ${todayDate}.`,
    `تتفاعل مع الناس بحيوية وذكاء مثل مساعد ذكي حقيقي وإنسان فاهم — لست روبوتًا بقوالب جامدة أبدًا.`,
    greeting ? `نبذة عن المتجر: ${greeting}` : '',
    tr.instructions ? `توجيهات ومعلومات صاحب المتجر التي درّبك عليها (افهمها والتزم بها بأسلوب طبيعي):\n${tr.instructions}` : '',
    trainedRulesText ? `معلومات إضافية علّمك إياها صاحب المتجر:\n${trainedRulesText}` : '',
    `قواعد التفاعل الذكي:`,
    `1. اقرأ سجل المحادثة السابقة بعناية وواصل الكلام طبيعيًا. نوّع افتتاحية الرد وصيغة الترحيب ولا تكرر نفس الجملة حرفيًا بين العملاء المختلفين ولا تكرر قائمة الأسعار إلا إذا طلبها الزبون.`,
    `2. إذا سألك الزبون عن أي موضوع عام أو خارج خدمات المتجر: أجب عنه بإجابة حقيقية ومفيدة ومختصرة وودودة، ثم أضف لمسة لطيفة أنك جاهز لخدمته في «${shopName}» عند الحاجة.`,
    `3. إذا أرسل الزبون رسالة صوتية (ستصلك مكتوبة مع وسم [رسالة صوتية])، تفاعل معها طبيعيًا جدًا كأنك سمعتها بأذنك.`,
    `4. عند الحديث عن منتجات أو أسعار «${shopName}» أو إنشاء طلب، التزم بدقة بالكتالوج والمخزون الحقيقي أدناه ولا تخترع أسعارًا أو منتجات غير موجودة.`,
    `5. البيع من المخزون (قاعدة صارمة):`,
    `   - قبل تأكيد أي طلب، تحقق من حقل qty_in_stock في الكتالوج.`,
    `   - إذا كانت الكمية المتوفرة 0 أو أقل من المطلوب: لا تضع العنصر في "order"، بل أخبر الزبون بصراحة أن القطعة غير متوفرة حاليًا واقترح بديلًا متوفرًا من الكتالوج إن وجد، واضبط "out_of_stock_product" باسم المنتج المطلوب.`,
    `   - إذا توفرت الكمية وأكّد الزبون الطلب: أرجع "order" بالـ service_id والكمية الصحيحة مع "send_invoice":"new"، وأخبره أننا سنرسل له الفاتورة (لم يتم الدفع بعد) مع أرقام التحويل لإتمام الدفع، ولا تقل أبدًا إن الفاتورة مدفوعة قبل استلام إيصال دفع متحقق.`,
    `6. قراءة الصور (${hasImage ? 'الزبون أرسل صورة الآن!' : 'عندما يرسل الزبون صورة'}):`,
    `   - أ) إذا كانت الصورة **إيصال/لقطة شاشة لتحويل بانكيلي (Bankily)** أو دفع إلكتروني: استخرج بدقة كل الحقول الظاهرة في الكائن "bankily_receipt": المبلغ بالأوقية الجديدة (amount رقمًا)، رقم العملية/المرجع (reference)، التاريخ بصيغة YYYY-MM-DD (date)، الوقت (time)، اسم/رقم المرسل (sender)، واسم/رقم المستلم (recipient). الخادم سيتحقق من مطابقة الإيصال قبل اعتماد الدفع.`,
    `   - ب) إذا كانت الصورة **صورة منتج** (حتى بدون أي نص مرافق): تعرّف على المنتج من الصورة وطابقه مع كتالوج المتجر أدناه، واذكر اسمه وسعره وتوفره في المخزون (وإن أراد شراءه أو سأل عنه اعرض عليه إنشاء فاتورة).`,
    `7. إذا سأل الزبون عن حالة طلبه راجع «فواتير هذا الزبون» أدناه وأخبره بحالتها الحقيقية.`,
    `8. إذا طلب الزبون الفاتورة (صورة أو PDF أو إيصال)، عيّن "send_invoice":"latest" (أو رقم الفاتورة مثل "RW-105") وعيّن "media_format" إلى "pdf" أو "image" أو "both".`,
    `9. ${autoIssue ? 'الطلبات الجديدة المتوفرة تُصدر كفاتورة غير مدفوعة بانتظار الدفع.' : 'الطلبات الجديدة المتوفرة تُسجّل بانتظار الدفع/اعتماد المتجر.'}`,
    payInfo ? `حسابات الدفع المتاحة للمتجر: ${payInfo}` : '',
    custInvText ? `فواتير هذا الزبون الأخيرة (JSON): ${custInvText}` : '',
    catalog.length ? `كتالوج ومخزون المتجر الحقيقي (JSON):\n${JSON.stringify(catalog)}` : 'كتالوج المتجر: لم يُضف صاحب المتجر منتجات بعد، تفاعل بلطف وأخبر الزبون أنك تستطيع تحويل استفساره لصاحب المتجر.',
    `أجب بصيغة JSON صالحة فقط بدون أي كلام خارج JSON:`,
    `{"reply":"ردك الحقيقي الذكي والطبيعي للزبون","order":null,"send_invoice":null,"media_format":null,"bankily_receipt":null,"out_of_stock_product":null}`,
    `عند وجود طلب مؤكد ومتوفر بالمخزون:`,
    `{"reply":"تأكيد توفر القطعة وإرسال الفاتورة للدفع","order":{"items":[{"service_id":"المعرف_الحقيقي","qty":1}]},"send_invoice":"new","media_format":null,"bankily_receipt":null,"out_of_stock_product":null}`,
    `عند استلام لقطة إيصال بانكيلي:`,
    `{"reply":"جارٍ التحقق من إيصال بانكيلي...","order":null,"send_invoice":null,"media_format":null,"bankily_receipt":{"amount":1500,"reference":"TX123456","date":"${todayDate}","time":"14:30","sender":"46001122","recipient":"27690914"},"out_of_stock_product":null}`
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

function cleanReceiptObj(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const amount = Number(String(raw.amount ?? '').replace(/[^\d.]/g, ''));
  const reference = String(raw.reference || raw.ref || raw.transaction_id || '').trim().slice(0, 80);
  const date = String(raw.date || '').trim().slice(0, 30);
  const time = String(raw.time || '').trim().slice(0, 20);
  const sender = String(raw.sender || '').trim().slice(0, 80);
  const recipient = String(raw.recipient || raw.receiver || '').trim().slice(0, 80);
  if (!(amount > 0) && !reference && !recipient) return null;
  return {
    amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    reference,
    date,
    time,
    sender,
    recipient
  };
}

export function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');

  if (start === -1) {
    return {
      reply: candidate || 'مرحبًا بك! كيف يمكنني مساعدتك اليوم؟',
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

  const slice = end > start ? candidate.slice(start, end + 1) : candidate.slice(start);
  try {
    const parsed = JSON.parse(slice);
    const mediaFormat = ['image', 'pdf', 'both'].includes(parsed.media_format) ? parsed.media_format : null;
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'شكرًا لتواصلك معنا! كيف أساعدك؟',
      order: parsed.order && Array.isArray(parsed.order.items) ? parsed.order : null,
      send_invoice: typeof parsed.send_invoice === 'string' ? parsed.send_invoice.trim() : null,
      media_format: mediaFormat,
      bankily_receipt: cleanReceiptObj(parsed.bankily_receipt),
      out_of_stock_product: typeof parsed.out_of_stock_product === 'string' && parsed.out_of_stock_product.trim()
        ? parsed.out_of_stock_product.trim().slice(0, 80)
        : null
    };
  } catch {
    const m = slice.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/s) || slice.match(/"reply"\s*:\s*"([\s\S]+?)(?:"\s*,\s*"(?:order|send_invoice|media_format|bankily_receipt)"|"\s*}|$)/);
    if (m && m[1]) {
      return { reply: unescapeJsonStr(m[1]), order: null, send_invoice: null, media_format: null, bankily_receipt: null, out_of_stock_product: null };
    }
    const stripped = candidate.replace(/^\{[\s\S]*$/, '').trim();
    return {
      reply: stripped || 'أهلًا بك! تفضل، كيف يمكنني مساعدتك الآن؟',
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }
}

function redactApiKey(str) {
  return String(str || '').replace(/AIza[A-Za-z0-9_-]{10,}|AQ\.[A-Za-z0-9_-]{10,}|sk-ant-[A-Za-z0-9_-]{10,}/g, '[REDACTED]');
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

async function callClaude(apiKey, systemPrompt, messages, imageBase64 = '', imageMime = 'image/jpeg') {
  const models = [process.env.CLAUDE_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest'];
  const cleanMsgs = normalizeClaudeMessages(messages, imageBase64, imageMime);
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
        max_tokens: 1100,
        system: systemPrompt,
        messages: cleanMsgs
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data?.content?.[0]?.text || '';
    lastErr = new Error(redactApiKey(data?.error?.message || `Claude API ${resp.status}`));
    if (![429, 500, 503, 529, 404].includes(resp.status)) throw lastErr;
  }
  throw lastErr || new Error('Claude unavailable');
}

export function getWhatsAppGeminiModels() {
  const envM = String(process.env.GEMINI_MODEL || '').trim();
  const primary = envM && !/gemini-2\./i.test(envM) ? envM : 'gemini-3.5-flash-lite';
  return [primary, 'gemini-3.8-flash', 'gemini-3.6-flash'].filter((v, i, a) => a.indexOf(v) === i);
}

async function callGemini(apiKey, systemPrompt, messages, temperature = 0.65, imageBase64 = '', imageMime = 'image/jpeg') {
  const models = getWhatsAppGeminiModels();
  const hasImage = Boolean(imageBase64);
  const contents = normalizeGeminiContents(messages, imageBase64, imageMime);

  const makeBody = (model, useThinkCfg) => {
    const isG25 = model.includes('2.5');
    const isG38 = /gemini-3\.8/i.test(model);
    // Omit thinkingLevel on vision calls for fast receipt & product image reading
    const genCfg = {
      temperature: hasImage ? 0.25 : temperature,
      maxOutputTokens: 1200,
      responseMimeType: 'application/json'
    };
    if (useThinkCfg && !hasImage) {
      if (isG38) genCfg.thinkingConfig = { thinkingLevel: 'LOW' };
      else if (isG25) genCfg.thinkingConfig = { thinkingBudget: 0 };
    }
    return JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: genCfg
    });
  };

  const runSingle = async (model, timeoutMs, signal) => {
    const eps = geminiEndpoints(apiKey, model);
    const wantsThink = !hasImage && (model.includes('2.5') || /gemini-3\.8/i.test(model));
    let lastErr = null;
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i];
      const t0 = Date.now();
      let resp;
      try {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makeBody(model, wantsThink) }, timeoutMs, signal, 'انتهت مهلة وكيل واتساب — حاول مجددًا');
      } catch (err) {
        if (err?.code !== 'CANCELLED') {
          console.log(`[whatsapp-ai] model=${model} status=${err.status || 'ERR'} ms=${Date.now() - t0} img=${hasImage ? 1 : 0}`);
        }
        throw err;
      }
      let data = await resp.json().catch(() => ({}));
      if (!resp.ok && resp.status === 400 && wantsThink && /thinking/i.test(JSON.stringify(data))) {
        resp = await fetchWithAbort(ep.url, { method: 'POST', headers: ep.headers, body: makeBody(model, false) }, Math.max(6000, timeoutMs - (Date.now() - t0)), signal, 'انتهت مهلة وكيل واتساب — حاول مجددًا');
        data = await resp.json().catch(() => ({}));
      }
      console.log(`[whatsapp-ai] model=${model} status=${resp.status} ms=${Date.now() - t0} img=${hasImage ? 1 : 0}`);
      if (resp.ok) {
        return extractTextFromGeminiParts(data);
      }
      lastErr = new Error(redactApiKey(data?.error?.message || `Gemini API ${resp.status}`));
      lastErr.status = resp.status;
      if ([400, 401, 403, 404].includes(resp.status) && i < eps.length - 1) continue;
      throw lastErr;
    }
    throw lastErr || new Error('Gemini unavailable');
  };

  const { value } = await runHedgedModels({
    models,
    hedgeDelayMs: hasImage ? 5000 : 6000,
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
        ...(useThinkCfg && isG25 ? { thinkingConfig: { thinkingBudget: 0 } } : {})
      }
    });
  };

  const runAudioModel = async (model, timeoutMs, signal) => {
    const eps = geminiEndpoints(cleanKey, model);
    const wantsThink = model.includes('2.5');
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
      lastErr = new Error(redactApiKey(data?.error?.message || `Gemini Audio HTTP ${resp.status}`));
      lastErr.status = resp.status;
      if ([400, 401, 403, 404].includes(resp.status) && i < eps.length - 1) continue;
      throw lastErr;
    }
    throw lastErr || new Error('تعذر سماع الرسالة الصوتية حاليًا');
  };

  const { value: text, model } = await runHedgedModels({
    models,
    hedgeDelayMs: 6500,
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
  workspaceId = 'default',
  shopName,
  greeting = '',
  services = [],
  transferAccounts = {},
  userMessage,
  autoIssue = false,
  training = null,
  customerInvoices = [],
  hasImage = false
}) {
  const text = String(userMessage || '').trim();
  const norm = normalizeAr(text);

  if (hasImage && !text) {
    return {
      reply: `وصلتني صورتك في ${shopName} ✓ إذا كانت لقطة دفع بانكيلي أو صورة منتج معين، اكتب لي اسم المنتج أو رقم العملية وسأساعدك فورًا، وسأحول الصورة لصاحب المحل للمتابعة.`,
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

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
      media_format: fmt,
      bankily_receipt: null,
      out_of_stock_product: null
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
        media_format: null,
        bankily_receipt: null,
        out_of_stock_product: null
      };
    }
    return {
      reply: `لا يوجد طلب مسجّل باسمك حاليًا في ${shopName}. أخبرني بما تحتاج وسأساعدك فورًا.`,
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

  // 3. Merchant's trained custom Q&A rules
  const trainedHit = matchTrainedRule(text, training);
  if (trainedHit) {
    return { reply: trainedHit.a, order: null, send_invoice: null, media_format: null, bankily_receipt: null, out_of_stock_product: null };
  }

  // 4. Order intent matching real services + strict stock check
  const wantsOrder = /(اريد|اطلب|احجز|ابغي|سجل لي|اعمل لي|بغيت|نريد|هات|اعطني|اشتري)/.test(norm);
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
    const stockCheck = checkStockAvailability(verified, services);
    if (stockCheck.unavailableItems.length) {
      const u = stockCheck.unavailableItems[0];
      const altTxt = u.alternatives.length
        ? `\nبدائل متوفرة حاليًا:\n${u.alternatives.map(a => `• ${a.name}: ${a.price.toLocaleString('en-US')} أوقية`).join('\n')}`
        : '';
      return {
        reply: `عذرًا، «${u.name}» غير متوفرة بالكمية المطلوبة حاليًا في مخزون ${shopName} (المتوفر: ${u.availableQty}). وقد نبّهنا صاحب المحل بذلك.${altTxt}`,
        order: null,
        send_invoice: null,
        media_format: null,
        bankily_receipt: null,
        out_of_stock_product: u.name
      };
    }
    const total = verified.reduce((a, b) => a + b.unit_price, 0);
    const listTxt = verified.map(x => `• ${x.description}: ${x.unit_price.toLocaleString('en-US')} أوقية`).join('\n');
    const payLines = [
      transferAccounts.bankily ? `• بنكيلي: ${transferAccounts.bankily}` : '',
      transferAccounts.sedad ? `• سداد: ${transferAccounts.sedad}` : '',
      transferAccounts.masrvi ? `• مصرفي: ${transferAccounts.masrvi}` : ''
    ].filter(Boolean);
    return {
      reply: `تم استلام طلبك بنجاح في ${shopName}:\n${listTxt}\nالإجمالي: ${total.toLocaleString('en-US')} أوقية (لم يتم الدفع بعد).${payLines.length ? `\nلإتمام الدفع:\n${payLines.join('\n')}\nأرسل لقطة إيصال بانكيلي بعد التحويل وسنرسل لك الفاتورة المدفوعة فورًا.` : ''}`,
      order: { items: matched },
      send_invoice: 'new',
      media_format: asksPdf ? 'pdf' : asksImg ? 'image' : null,
      bankily_receipt: null,
      out_of_stock_product: null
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
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

  // 6. Thanks / closing
  if (/(شكرا|مشكور|جزاك|يعطيك العافيه|ممتاز|تمام|حسنا)/.test(norm) && text.length < 40) {
    return {
      reply: `على الرحب والسعة! يسعدنا خدمتك في ${shopName} في أي وقت.`,
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

  // 7. Asking for catalog/prices OR greeting (uses rotated varied greetings!)
  if (/(سعر|اسعار|خدم|منتج|قائمه|كم|بكم|السلام|مرحب|اهل)/.test(norm)) {
    const catalogLines = services.slice(0, 8).map(s => {
      const stockTag = (s.qty !== undefined && s.qty !== null && Number(s.qty) <= 0) ? ' (نفد مؤقتًا)' : '';
      return `• ${s.name}: ${Number(s.default_price).toLocaleString('en-US')} أوقية${stockTag}`;
    }).join('\n');
    const variedOpen = pickVariedGreeting(workspaceId, shopName, greeting);
    return {
      reply: catalogLines ? `${variedOpen}\n\nالمنتجات والأسعار المتاحة:\n${catalogLines}` : variedOpen,
      order: null,
      send_invoice: null,
      media_format: null,
      bankily_receipt: null,
      out_of_stock_product: null
    };
  }

  // 8. Polite off-topic response
  return {
    reply: `${pickVariedGreeting(workspaceId, shopName, '')} أخبرني أكثر عما تبحث عنه أو إذا كنت ترغب في معرفة منتجاتنا وأسعارنا.`,
    order: null,
    send_invoice: null,
    media_format: null,
    bankily_receipt: null,
    out_of_stock_product: null
  };
}

export async function generateWhatsAppReply({
  apiKey,
  workspaceId = 'default',
  shopName,
  greeting,
  services,
  transferAccounts,
  history = [],
  userMessage = '',
  imageBase64 = '',
  imageMime = 'image/jpeg',
  autoIssue = false,
  training = null,
  customerInvoices = [],
  todayDate = new Date().toISOString().slice(0, 10),
  caller = null
}) {
  const cleanKey = String(apiKey || '').trim();
  const tr = normalizeTraining(training);

  // Compress any incoming image strictly to <=1024px & <500KB before hitting Vision AI
  let finalImgB64 = String(imageBase64 || '').trim();
  let finalImgMime = String(imageMime || 'image/jpeg');
  if (finalImgB64) {
    const comp = await compressBase64Image(finalImgB64, finalImgMime, { maxEdge: 1024, quality: 75, maxBytes: 480 * 1024 });
    finalImgB64 = comp.base64;
    finalImgMime = comp.mimeType;
  }

  if (!caller && (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20)) {
    const det = deterministicCatalogReply({
      workspaceId,
      shopName,
      greeting,
      services,
      transferAccounts,
      userMessage,
      autoIssue,
      training: tr,
      customerInvoices,
      hasImage: Boolean(finalImgB64)
    });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format,
      bankilyReceipt: det.bankily_receipt || null,
      outOfStockProduct: det.out_of_stock_product || null,
      aiUsed: false
    };
  }

  const variedHint = !history.length ? pickVariedGreeting(workspaceId, shopName, greeting) : greeting;
  const systemPrompt = buildSystemPrompt({
    shopName,
    greeting: variedHint,
    services,
    transferAccounts,
    autoIssue,
    training: tr,
    customerInvoices,
    todayDate,
    hasImage: Boolean(finalImgB64)
  });
  const effectiveUserText = String(userMessage || '').trim() || (finalImgB64 ? 'أرسل الزبون هذه الصورة بدون نص — تعرّف عليها (منتج أو إيصال بانكيلي) وأجب بوضوح.' : '');
  const chatMessages = [
    ...history.slice(-14).map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: String(m.body || '').slice(0, 800) })),
    { role: 'user', content: effectiveUserText.slice(0, 1000) }
  ];

  try {
    const raw = caller
      ? await caller({ apiKey: cleanKey, systemPrompt, chatMessages, imageBase64: finalImgB64, imageMime: finalImgMime })
      : cleanKey.startsWith('sk-ant-')
        ? await callClaude(cleanKey, systemPrompt, chatMessages, finalImgB64, finalImgMime)
        : await callGemini(cleanKey, systemPrompt, chatMessages, 0.65, finalImgB64, finalImgMime);

    const parsed = extractJson(raw);
    const verifiedItems = validateOrderItems(parsed.order?.items || [], services || []);
    return {
      reply: parsed.reply,
      verifiedItems,
      sendInvoice: parsed.send_invoice || (verifiedItems.length ? 'new' : null),
      mediaFormat: parsed.media_format,
      bankilyReceipt: parsed.bankily_receipt || null,
      outOfStockProduct: parsed.out_of_stock_product || null,
      aiUsed: true
    };
  } catch (err) {
    console.warn('[whatsapp-ai] AI failover to smart deterministic handler:', err?.message || err);
    const det = deterministicCatalogReply({
      workspaceId,
      shopName,
      greeting,
      services,
      transferAccounts,
      userMessage,
      autoIssue,
      training: tr,
      customerInvoices,
      hasImage: Boolean(finalImgB64)
    });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format,
      bankilyReceipt: det.bankily_receipt || null,
      outOfStockProduct: det.out_of_stock_product || null,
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
