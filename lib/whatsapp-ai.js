/**
 * Zero-hallucination Arabic WhatsApp Sales Agent + Interactive Trainer for Rawaj Pro.
 * - Supports Google Gemini (AIza / Vertex Express AQ.) and Anthropic Claude (sk-ant-).
 * - Uses merchant's custom training rules & persona instructions.
 * - Remembers conversation context & customer's recent orders/invoices (no repeated single reply!).
 * - Can trigger sending real Invoice PNG images and/or PDF documents.
 */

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
    instructions: String(obj.instructions || '').trim().slice(0, 1500),
    rules,
    invoice_media: mediaMode
  };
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
    ? tr.rules.map((r, i) => `${i + 1}. عند السؤال عن «${r.q || 'موضوع عام'}»: ${r.a}`).join('\n')
    : '';

  const custInvText = (customerInvoices || []).length
    ? JSON.stringify(customerInvoices.slice(0, 5))
    : '';

  return [
    `أنت موظف مبيعات وخدمة عملاء ذكي وطبيعي لمتجر «${shopName}» عبر واتساب.`,
    greeting ? `ترحيب وملاحظات المتجر: ${greeting}` : '',
    tr.instructions ? `تعليمات صاحب المتجر الخاصة (التزم بها بدقة):\n${tr.instructions}` : '',
    trainedRulesText ? `إجابات درّبك عليها صاحب المتجر (استخدمها عند سؤال الزبون عنها):\n${trainedRulesText}` : '',
    `قواعد مهمة جدًا:`,
    `1. تحدّث بالعربية الطبيعية والودودة والمختصرة. لا تكرر قائمة الخدمات والأسعار في كل رسالة إلا إذا سأل الزبون عن الأسعار أو الخدمات!`,
    `2. أجب مباشرة على سؤال الزبون الحالي مع مراعاة المحادثة السابقة.`,
    `3. استخدم فقط الخدمات والأسعار الموجودة في الكتالوج أدناه. يُمنع اختراع أي خدمة أو سعر.`,
    `4. إذا أكّد الزبون طلبًا من الكتالوج، أرجع الكائن "order" بالـ service_id والكمية الصحيحة فقط.`,
    `5. إذا سأل الزبون عن حالة طلبه (مثل: «هل وافق؟»، «وين طلبي؟») انظر في «فواتير هذا الزبون» أدناه وأخبره بحالتها الحقيقية بوضوح.`,
    `6. إذا طلب الزبون إرسال الفاتورة (صورة أو PDF أو إيصال)، عيّن "send_invoice":"latest" (أو رقم الفاتورة مثل "RW-105") وعيّن "media_format" إلى "pdf" أو "image" أو "both" حسب طلبه.`,
    `7. ${autoIssue ? 'الطلبات الجديدة تُعتمد تلقائيًا كفاتورة رسمية.' : 'الطلبات الجديدة تُسجّل كمسودة بانتظار موافقة صاحب المتجر.'}`,
    payInfo ? `بيانات الدفع المتاحة للمتجر: ${payInfo}` : '',
    custInvText ? `فواتير هذا الزبون الأخيرة (JSON): ${custInvText}` : '',
    `كتالوج المتجر الحقيقي (JSON):`,
    JSON.stringify(catalog),
    `أجب دائمًا بصيغة JSON صالحة فقط بدون أي نص خارج JSON:`,
    `{"reply":"نص الرد العربي المناسب","order":null,"send_invoice":null,"media_format":null}`,
    `وعند وجود طلب مؤكد:`,
    `{"reply":"نص تأكيد الطلب","order":{"items":[{"service_id":"المعرف_الحقيقي","qty":1}]},"send_invoice":"new","media_format":null}`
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

function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return { reply: raw || 'مرحبًا بك! كيف يمكنني مساعدتك اليوم؟', order: null, send_invoice: null, media_format: null };
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    const mediaFormat = ['image', 'pdf', 'both'].includes(parsed.media_format) ? parsed.media_format : null;
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'شكرًا لتواصلك معنا!',
      order: parsed.order && Array.isArray(parsed.order.items) ? parsed.order : null,
      send_invoice: typeof parsed.send_invoice === 'string' ? parsed.send_invoice.trim() : null,
      media_format: mediaFormat
    };
  } catch {
    return { reply: raw, order: null, send_invoice: null, media_format: null };
  }
}

async function callClaude(apiKey, systemPrompt, messages) {
  const models = [process.env.CLAUDE_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest'];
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
        max_tokens: 900,
        system: systemPrompt,
        messages
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data?.content?.[0]?.text || '';
    lastErr = new Error(data?.error?.message || `Claude API ${resp.status}`);
    if (![429, 500, 503, 529, 404].includes(resp.status)) throw lastErr;
  }
  throw lastErr || new Error('Claude unavailable');
}

async function callGemini(apiKey, systemPrompt, messages) {
  const models = [process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));
  const payload = JSON.stringify({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json'
    }
  });

  const isVertexKey = apiKey.startsWith('AQ.');
  const endpointsFor = m => isVertexKey
    ? [
        { url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`, headers: { 'content-type': 'application/json' } },
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ]
    : [
        { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey } }
      ];

  let lastErr = null;
  for (const model of models) {
    const eps = endpointsFor(model);
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i];
      const resp = await fetch(ep.url, { method: 'POST', headers: ep.headers, body: payload });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        const parts = data?.candidates?.[0]?.content?.parts || [];
        return parts.map(p => p.text || '').join('');
      }
      lastErr = new Error(data?.error?.message || `Gemini API ${resp.status}`);
      if ([400, 401, 403, 404].includes(resp.status) && i < eps.length - 1) continue;
      if (![429, 500, 503, 404].includes(resp.status)) throw lastErr;
      break;
    }
  }
  throw lastErr || new Error('Gemini unavailable');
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
 * Smart deterministic fallback when no AI key is present or AI APIs fail.
 * Checks trained rules, order status ("هل وافق؟"), invoice image/PDF requests, payment info, and catalog orders —
 * NEVER blindly repeats the same catalog message for every question.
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
      reply: `لا يوجد طلب مسجّل باسمك حاليًا في ${shopName}. أرسل اسم الخدمة التي تريدها وسأجهّز طلبك فورًا.`,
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
      reply: `أهلًا بك في ${shopName}!\nخدماتنا وأسعارنا المعتمدة:\n${catalogLines || 'لا توجد خدمات مسجلة بعد.'}\nأخبرني باسم الخدمة التي ترغب بطلبها وسأجهّز لك الفاتورة فورًا.`,
      order: null,
      send_invoice: null,
      media_format: null
    };
  }

  // 8. Generic helpful reply (does NOT repeat the catalog wall!)
  return {
    reply: `أهلًا بك في ${shopName}! لم أفهم سؤالك بدقة — يمكنك السؤال عن خدماتنا وأسعارنا، أو طلب خدمة، أو الاستفسار عن حالة فاتورتك وسأساعدك فورًا.`,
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
  const hasServices = Array.isArray(services) && services.length > 0;
  const tr = normalizeTraining(training);

  if (!hasServices && !tr.rules.length && !tr.instructions) {
    return {
      reply: `أهلًا بك في ${shopName}! شكرًا لتواصلك معنا، سنرد عليك قريبًا.`,
      verifiedItems: [],
      sendInvoice: null,
      mediaFormat: null
    };
  }

  if (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20) {
    const det = deterministicCatalogReply({ shopName, services, transferAccounts, userMessage, autoIssue, training: tr, customerInvoices });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format
    };
  }

  const systemPrompt = buildSystemPrompt({ shopName, greeting, services, transferAccounts, autoIssue, training: tr, customerInvoices });
  const chatMessages = [
    ...history.slice(-10).map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: String(m.body || '').slice(0, 800) })),
    { role: 'user', content: String(userMessage || '').slice(0, 800) }
  ];

  try {
    const raw = cleanKey.startsWith('sk-ant-')
      ? await callClaude(cleanKey, systemPrompt, chatMessages)
      : await callGemini(cleanKey, systemPrompt, chatMessages);

    const parsed = extractJson(raw);
    const verifiedItems = validateOrderItems(parsed.order?.items || [], services || []);
    return {
      reply: parsed.reply,
      verifiedItems,
      sendInvoice: parsed.send_invoice || (verifiedItems.length ? 'new' : null),
      mediaFormat: parsed.media_format
    };
  } catch (err) {
    console.warn('[whatsapp-ai] AI failover to smart deterministic handler:', err?.message || err);
    const det = deterministicCatalogReply({ shopName, services, transferAccounts, userMessage, autoIssue, training: tr, customerInvoices });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services || []),
      sendInvoice: det.send_invoice,
      mediaFormat: det.media_format
    };
  }
}

/**
 * Deterministic Arabic training parser so the merchant can train their agent even without AI key or on API hiccup.
 */
export function parseTrainingFallback(merchantMessage) {
  const msg = String(merchantMessage || '').trim();
  // Pattern: "إذا سأل ... قل له ..." or "عندما يسأل عن ... أجب ..."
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
  // Pattern: "سؤال: ... جواب: ..." or "X -> Y"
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
  // Otherwise treat as a general shop instruction/fact
  return {
    reply: `حفظت هذه المعلومة في ذاكرة الوكيل وسألتزم بها مع كل الزبائن:\n«${msg}»`,
    added_rules: [],
    append_instruction: msg.slice(0, 400)
  };
}

/**
 * Interactive Trainer: the shop owner talks directly to their WhatsApp agent to teach it how to reply to customers.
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
  if (!msg) throw Object.assign(new Error('اكتب التعليمات التي تريد تدريب الوكيل عليها'), { status: 400 });

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20) {
    return parseTrainingFallback(msg);
  }

  const systemPrompt = [
    `أنت وكيل واتساب الذكي لمتجر «${shopName}»، والآن صاحب المتجر يتحدث معك مباشرة ليدرّبك على طريقة الرد على الزبائن.`,
    `مهمتك: فهم ما يريده صاحب المتجر، وتأكيد حفظه بالعربية البسيطة الودودة، واستخراج قواعد واضحة (سؤال/موضوع ← رد) أو تعليمات عامة لإضافتها لذاكرتك.`,
    `القواعد المحفوظة حاليًا: ${JSON.stringify(tr.rules.slice(-15))}`,
    `التعليمات العامة الحالية: ${tr.instructions || 'لا توجد بعد'}`,
    `خدمات المتجر: ${JSON.stringify((services || []).map(s => ({ name: s.name, price: s.default_price })))}`,
    `أرجع JSON صالحًا فقط بهذا الشكل:`,
    `{"reply":"ردك القصير لصاحب المتجر لتأكيد أنك فهمت وحفظت","added_rules":[{"q":"موضوع أو سؤال الزبون","a":"الرد الذي ستقوله للزبون"}],"append_instruction":"تعليمة عامة جديدة إن وجدت أو نص فارغ"}`
  ].join('\n');

  const messages = [
    ...trainerHistory.slice(-6).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 600) })),
    { role: 'user', content: msg.slice(0, 800) }
  ];

  try {
    const raw = cleanKey.startsWith('sk-ant-')
      ? await callClaude(cleanKey, systemPrompt, messages)
      : await callGemini(cleanKey, systemPrompt, messages);

    const fenced = String(raw || '').match(/```(?:json)?\s*([\s\S]*?)```/i);
    const cand = fenced ? fenced[1].trim() : String(raw || '').trim();
    const s = cand.indexOf('{');
    const e = cand.lastIndexOf('}');
    if (s === -1 || e <= s) return parseTrainingFallback(msg);
    const parsed = JSON.parse(cand.slice(s, e + 1));
    const addedRules = Array.isArray(parsed.added_rules)
      ? parsed.added_rules
          .filter(r => r && r.a)
          .slice(0, 5)
          .map(r => ({ q: String(r.q || '').trim().slice(0, 200), a: String(r.a || '').trim().slice(0, 500) }))
      : [];
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'فهمت وحفظت التعليمات الجديدة في ذاكرة الوكيل ✓',
      added_rules: addedRules,
      append_instruction: typeof parsed.append_instruction === 'string' ? parsed.append_instruction.trim().slice(0, 400) : ''
    };
  } catch (err) {
    console.warn('[whatsapp-train] AI fallback:', err?.message || err);
    return parseTrainingFallback(msg);
  }
}
