/**
 * Rawaj Invoice Assistant: an AI agent that organizes/arranges invoices and answers any invoice question.
 * The browser sends a compact snapshot of the workspace (invoices / clients / services / expenses);
 * the model answers strictly from that snapshot and may propose structured actions that the
 * user confirms with one click in the UI.
 */

const SYSTEM_PROMPT = `أنت «مساعد الفواتير» الذكي داخل منصة «رَواج» لتجار موريتانيا. العملة: الأوقية (MRU).
مهمتك: تنظيم وترتيب الفواتير في التطبيق والإجابة عن أي سؤال يخص الفواتير والتحصيل والديون والعملاء والمصروفات، اعتمادًا فقط على البيانات المرفقة في «لقطة الحساب».
قواعد صارمة:
- لا تخترع فواتير أو عملاء أو أرقامًا غير موجودة في اللقطة. إن لم تجد المعلومة قل ذلك بوضوح.
- أجب بالعربية، باختصار وبترتيب (نقاط قصيرة واضحة)، واذكر أرقام الفواتير (مثل RW-101) والمبالغ بالأوقية.
- إذا سألك المستخدم عن شيء لا يخص الفواتير أو التحصيل أو العملاء أو الخدمات أو المصروفات، اعتذر بلطف وأخبره أنك مخصص لترتيب الفواتير والإجابة عن كل ما يخصها فقط.
- لا تعدّل شيئًا بنفسك: اقترح الإجراءات في حقل actions والمستخدم يضغط زر الإجراء للموافقة.
أرجع JSON صالحًا فقط بهذا الشكل:
{"text":"الجواب","actions":[...]}
الإجراءات المسموحة (اختيارية، بحد أقصى 5):
- {"type":"sort_invoices","by":"due_soon"}   (by: due_soon الأقدم استحقاقًا | highest_rem الأعلى دينًا متبقيًا | highest_total الأعلى مبلغًا | status حسب الحالة | newest الأحدث)
- {"type":"filter","status":"overdue"}   (status: overdue | unpaid | partial | paid | draft | all)
- {"type":"create_invoice","client":"اسم عميل موجود في اللقطة","items":[{"description":"وصف","unit_price":1000,"qty":1}],"due_days":7,"status":"unpaid"}   (status: unpaid أو paid أو draft)
- {"type":"record_payment","invoice":"RW-101","amount":500,"method":"bankily"}   (method: cash أو bankily أو sedad أو masrvi أو bank)
- {"type":"issue_draft","invoice":"RW-101"}   (اعتماد مسودة فاتورة وإصدارها)
- {"type":"open_invoice","invoice":"RW-101"}
- {"type":"remind","invoice":"RW-101"}   (تجهيز رسالة تذكير واتساب للعميل)
لا تقترح create_invoice إلا إذا ذكر المستخدم العميل والبنود والمبالغ بوضوح. إن نقصت معلومة اسألها في text بدون actions.
إن لم يلزم أي إجراء فاجعل actions مصفوفة فارغة [].`;

const STATUSES = new Set(['unpaid', 'overdue', 'partial', 'paid', 'draft', 'all']);
const SORTS = new Set(['newest', 'due_soon', 'highest_rem', 'highest_total', 'status']);
const METHODS = new Set(['cash', 'bankily', 'sedad', 'masrvi', 'bank']);

export function sanitizeInvoiceMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .slice(-8)
    .map(m => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      content: String(m?.content || '').slice(0, 1500)
    }))
    .filter(m => m.content.trim());
}

export function compactContext(ctx) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const arr = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
  return {
    business: String(c.business || '').slice(0, 60),
    today: String(c.today || '').slice(0, 10),
    summary: c.summary && typeof c.summary === 'object' ? {
      total_invoices: Number(c.summary.total_invoices) || 0,
      collected: Number(c.summary.collected) || 0,
      remaining: Number(c.summary.remaining) || 0,
      overdue_count: Number(c.summary.overdue_count) || 0,
      draft_count: Number(c.summary.draft_count) || 0,
      expenses_total: Number(c.summary.expenses_total) || 0
    } : undefined,
    invoices: arr(c.invoices, 80).map(v => ({
      n: String(v.n || '').slice(0, 12),
      client: String(v.client || '').slice(0, 40),
      total: Number(v.total) || 0,
      paid: Number(v.paid) || 0,
      rem: Number(v.rem ?? Math.max(0, (Number(v.total) || 0) - (Number(v.paid) || 0))) || 0,
      due: String(v.due || '').slice(0, 10),
      status: String(v.status || '').slice(0, 10),
      items: String(v.items || '').slice(0, 80)
    })),
    clients: arr(c.clients, 60).map(x => ({ name: String(x.name || '').slice(0, 40), owed: Number(x.owed) || 0 })),
    services: arr(c.services, 40).map(x => ({ name: String(x.name || '').slice(0, 40), price: Number(x.price) || 0 }))
  };
}

export function extractInvoiceResponse(rawText) {
  const raw = String(rawText || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return { text: raw || 'تعذر فهم الطلب، أعد صياغته من فضلك.', actions: [] };
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return {
      text: typeof parsed.text === 'string' && parsed.text.trim() ? parsed.text.trim() : 'تم.',
      actions: cleanActions(parsed.actions)
    };
  } catch {
    const m = candidate.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
    if (m && m[1]) {
      return { text: m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'), actions: [] };
    }
    return { text: raw, actions: [] };
  }
}

export function cleanActions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const a of list.slice(0, 5)) {
    if (!a || typeof a !== 'object') continue;
    if (a.type === 'create_invoice') {
      const items = (Array.isArray(a.items) ? a.items : [])
        .slice(0, 12)
        .map(i => ({
          description: String(i?.description || '').slice(0, 120).trim(),
          unit_price: Math.max(0, Number(i?.unit_price) || 0),
          qty: Math.min(1000, Math.max(1, Math.round(Number(i?.qty) || 1)))
        }))
        .filter(i => i.description && i.unit_price > 0);
      if (!items.length || !String(a.client || '').trim()) continue;
      out.push({
        type: 'create_invoice',
        client: String(a.client).slice(0, 60).trim(),
        items,
        due_days: Math.min(365, Math.max(0, Math.round(Number(a.due_days) || 7))),
        status: ['unpaid', 'paid', 'draft'].includes(a.status) ? a.status : 'unpaid'
      });
    } else if (a.type === 'record_payment') {
      const amount = Number(a.amount);
      if (!/^RW-\d+$/i.test(String(a.invoice || '')) || !(amount > 0)) continue;
      out.push({ type: 'record_payment', invoice: String(a.invoice).toUpperCase(), amount, method: METHODS.has(a.method) ? a.method : 'cash' });
    } else if (a.type === 'open_invoice' || a.type === 'remind' || a.type === 'issue_draft') {
      if (!/^RW-\d+$/i.test(String(a.invoice || ''))) continue;
      out.push({ type: a.type, invoice: String(a.invoice).toUpperCase() });
    } else if (a.type === 'filter') {
      out.push({ type: 'filter', status: STATUSES.has(a.status) ? a.status : 'all' });
    } else if (a.type === 'sort_invoices') {
      out.push({ type: 'sort_invoices', by: SORTS.has(a.by) ? a.by : 'due_soon' });
    }
  }
  return out;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(2000, timeoutMs));
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const te = new Error('انتهت مهلة مساعد الفواتير — حاول مجددًا');
      te.status = 504;
      te.code = 'TIMEOUT';
      throw te;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(apiKey, model, messages, system, timeoutMs = 20000) {
  const contents = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (!contents.length && role === 'model') continue;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts[0].text += '\n' + m.content;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  const isG3 = /gemini-3/i.test(model);
  const isG25 = model.includes('2.5');
  const makePayload = (useThinkCfg) => JSON.stringify({
    system_instruction: { parts: [{ text: system }] },
    contents,
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 1200,
      responseMimeType: 'application/json',
      ...(useThinkCfg
        ? (isG3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : isG25 ? { thinkingConfig: { thinkingBudget: 0 } } : {})
        : {})
    }
  });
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
      resp = await fetchWithTimeout(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(isG3 || isG25) }, timeoutMs);
    } catch (err) {
      console.log(`[invoice-ai] model=${model} status=${err.status || 'ERR'} ms=${Date.now() - t0} code=${err.code || err.name || 'FETCH_ERR'}`);
      throw err;
    }
    let data = await resp.json().catch(() => ({}));
    if (!resp.ok && resp.status === 400 && (isG3 || isG25) && /thinking/i.test(JSON.stringify(data))) {
      resp = await fetchWithTimeout(ep.url, { method: 'POST', headers: ep.headers, body: makePayload(false) }, Math.max(6000, timeoutMs - (Date.now() - t0)));
      data = await resp.json().catch(() => ({}));
    }
    console.log(`[invoice-ai] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
    if (resp.ok) {
      const parts = data?.candidates?.[0]?.content?.parts || [];
      return parts.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('') || '';
    }
    lastErr = new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
    lastErr.status = resp.status;
    if ([400, 401, 403, 404].includes(resp.status) && ep !== endpoints[endpoints.length - 1]) continue;
    throw lastErr;
  }
  throw lastErr || new Error('Gemini unavailable');
}

async function callClaude(apiKey, model, messages, system, timeoutMs = 20000) {
  const t0 = Date.now();
  const resp = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 1500, system, messages })
  }, timeoutMs);
  const data = await resp.json().catch(() => ({}));
  console.log(`[invoice-ai] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Claude HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return data?.content?.[0]?.text || '';
}

export async function generateInvoiceReply({ apiKey, messages, context, caller, timeoutMs = 40000 }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.length < 20) {
    const err = new Error('مفتاح الذكاء الاصطناعي غير مضبوط على الخادم');
    err.status = 503;
    throw err;
  }
  const clean = sanitizeInvoiceMessages(messages);
  if (!clean.length) {
    const err = new Error('الرسالة مطلوبة');
    err.status = 400;
    throw err;
  }
  const snapshot = JSON.stringify(compactContext(context));
  const system = `${SYSTEM_PROMPT}\n\nلقطة الحساب (JSON):\n${snapshot}`;
  const isClaude = cleanKey.startsWith('sk-ant-');
  const envFast = String(process.env.GEMINI_FAST_MODEL || '').trim();
  const primaryGemini = envFast && !/gemini-2\./i.test(envFast) ? envFast : 'gemini-3.8-flash';
  const models = isClaude
    ? [process.env.CLAUDE_FAST_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest']
    : [primaryGemini, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
  const call = caller || (isClaude ? callClaude : callGemini);

  const deadline = Date.now() + Math.min(45000, Math.max(8000, Number(timeoutMs) || 40000));
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const remaining = deadline - Date.now();
    if (remaining < 2500) break;
    try {
      const raw = await call(cleanKey, model, clean, system, i === 0 ? Math.min(20000, remaining) : Math.min(14000, remaining));
      return { ...extractInvoiceResponse(raw), model };
    } catch (err) {
      lastErr = err;
      if (![408, 429, 500, 502, 503, 504, 404].includes(err.status)) throw err;
    }
  }
  throw lastErr || Object.assign(new Error('الخدمة مزدحمة مؤقتًا'), { status: 503 });
}
