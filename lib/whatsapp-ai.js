/**
 * Zero-hallucination Arabic WhatsApp Sales Agent for Rawaj Pro.
 * Automatically supports BOTH Google Gemini (AIza / AQ.) and Anthropic Claude (sk-ant-).
 * All prices are strictly validated against the shop's real Supabase `services_or_pages` catalog.
 */

export function buildSystemPrompt({ shopName, greeting, services, transferAccounts, autoIssue }) {
  const catalog = services.map(s => ({
    service_id: s.id,
    name: s.name,
    price_mru: Number(s.default_price || 0),
    category: s.category || ''
  }));

  const payInfo = Object.entries(transferAccounts || {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');

  return [
    `أنت موظف مبيعات وخدمة عملاء ذكي لمتجر «${shopName}» عبر واتساب.`,
    greeting ? `معلومات وترحيب المتجر: ${greeting}` : '',
    `قواعد صارمة لا يجوز مخالفتها أبدًا:`,
    `1. تحدّث بالعربية الواضحة والودودة والمختصرة.`,
    `2. استخدم **فقط** الخدمات والأسعار الموجودة في الكتالوج أدناه. يُمنع منعًا باتًا اختراع أي خدمة أو سعر غير موجود.`,
    `3. إذا سأل الزبون عن خدمة غير موجودة في الكتالوج، اعتذر بلطف واعرض أقرب الخدمات المتوفرة فعليًا.`,
    `4. إذا أكّد الزبون طلبًا محددًا من الكتالوج، أرجع الكائن "order" يحتوي على service_id الصحيح و qty الصحيح فقط.`,
    `5. ${autoIssue ? 'سيتم إصدار الفاتورة واعتمادها تلقائيًا فورًا.' : 'سيتم تسجيل الطلب كمسودة بانتظار موافقة صاحب المتجر واعتماده.'}`,
    payInfo ? `بيانات الدفع المتاحة للمتجر: ${payInfo}` : '',
    `كتالوج المتجر الحقيقي (JSON):`,
    JSON.stringify(catalog),
    `أجب دائمًا بصيغة JSON صالحة فقط بدون أي نص خارج JSON بهذا الشكل:`,
    `{"reply":"نص الرد العربي للزبون","order":null}`,
    `أو عند وجود طلب مؤكد من الزبون:`,
    `{"reply":"نص تأكيد الطلب بالعربية","order":{"items":[{"service_id":"المعرف_الحقيقي","qty":1}]}}`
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
    return { reply: raw || 'مرحبًا بك! كيف يمكنني مساعدتك اليوم؟', order: null };
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'شكرًا لتواصلك معنا!',
      order: parsed.order && Array.isArray(parsed.order.items) ? parsed.order : null
    };
  } catch {
    return { reply: raw, order: null };
  }
}

async function callClaude(apiKey, systemPrompt, history, userMessage) {
  const messages = [
    ...history.map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: m.body })),
    { role: 'user', content: userMessage }
  ];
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
        max_tokens: 700,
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

async function callGemini(apiKey, systemPrompt, history, userMessage) {
  const models = [process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
  const contents = [
    ...history.map(m => ({
      role: m.direction === 'in' ? 'user' : 'model',
      parts: [{ text: m.body }]
    })),
    { role: 'user', parts: [{ text: userMessage }] }
  ];
  const payload = JSON.stringify({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  });
  const endpointsFor = m => [
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
    ...(apiKey.startsWith('AQ.') ? [`https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`] : [])
  ];
  let lastErr = null;
  for (const model of models) {
    for (const url of endpointsFor(model)) {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: payload
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      lastErr = new Error(data?.error?.message || `Gemini API ${resp.status}`);
      if (resp.status === 403 && url.includes('generativelanguage')) continue;
      if (![429, 500, 503, 404].includes(resp.status)) throw lastErr;
      break;
    }
  }
  throw lastErr || new Error('Gemini unavailable');
}

/**
 * Deterministic fallback when testing without an external AI key configured locally or if AI APIs hit rate limits.
 * Strictly matches ONLY real services from the shop's catalog — never invents prices.
 */
export function deterministicCatalogReply({ shopName, services, userMessage, autoIssue }) {
  const text = String(userMessage || '').trim();
  const norm = text.toLowerCase();
  const wantsOrder = /(أريد|اريد|اطلب|أطلب|احجز|أحجز|ابغى|أبغى|سجل لي|اعمل لي|بغيت|نريد)/.test(norm);

  const matched = [];
  for (const s of services) {
    const tokens = String(s.name || '').toLowerCase().split(/\s+/).filter(w => w.length >= 3);
    const hits = tokens.filter(t => norm.includes(t)).length;
    if (norm.includes(String(s.name || '').toLowerCase()) || hits >= Math.min(2, tokens.length)) {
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
      reply: `مرحبًا بك في ${shopName}!\nتم استلام طلبك بنجاح:\n${listTxt}\nالإجمالي: ${total.toLocaleString('en-US')} أوقية.\n${autoIssue ? 'تم اعتماد فاتورتك تلقائيًا.' : 'تم تسجيل الطلب كمسودة بانتظار موافقة صاحب المتجر وسيتم تأكيده لك قريبًا.'}`,
      order: { items: matched }
    };
  }

  const catalogLines = services.slice(0, 8).map(s => `• ${s.name}: ${Number(s.default_price).toLocaleString('en-US')} أوقية`).join('\n');
  return {
    reply: `أهلًا بك في ${shopName}! يسعدنا خدمتك.\nهذه خدماتنا وأسعارنا المعتمدة:\n${catalogLines || 'لا توجد خدمات مسجلة بعد.'}\nأخبرني باسم الخدمة التي ترغب بطلبها وسأجهّز طلبك فورًا.`,
    order: null
  };
}

export async function generateWhatsAppReply({ apiKey, shopName, greeting, services, transferAccounts, history = [], userMessage, autoIssue }) {
  if (!services || !services.length) {
    return {
      reply: `أهلًا بك في ${shopName}! شكرًا لتواصلك معنا، سنرد عليك قريبًا.`,
      verifiedItems: []
    };
  }

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.toLowerCase() === 'none' || cleanKey.length < 20) {
    const det = deterministicCatalogReply({ shopName, services, userMessage, autoIssue });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services)
    };
  }

  const systemPrompt = buildSystemPrompt({ shopName, greeting, services, transferAccounts, autoIssue });
  try {
    const raw = cleanKey.startsWith('sk-ant-')
      ? await callClaude(cleanKey, systemPrompt, history, userMessage)
      : await callGemini(cleanKey, systemPrompt, history, userMessage);

    const parsed = extractJson(raw);
    const verifiedItems = validateOrderItems(parsed.order?.items || [], services);
    return { reply: parsed.reply, verifiedItems };
  } catch (err) {
    console.warn('[whatsapp-ai] AI failover to deterministic real catalog:', err?.message || err);
    const det = deterministicCatalogReply({ shopName, services, userMessage, autoIssue });
    return {
      reply: det.reply,
      verifiedItems: validateOrderItems(det.order?.items || [], services)
    };
  }
}
