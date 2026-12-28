/**
 * Fast, zero-congestion Brand Identity AI module for Rawaj Pro.
 * Goes directly to fast low-latency models with automatic instant failover across Gemini / Claude
 * so merchants never wait on congested heavy models.
 */

const SYSTEM_PROMPT = `أنت خبير هوية بصرية وتسويق رقمي لرواد الأعمال والتجار في موريتانيا والعالم العربي داخل منصة «رَواج».
قواعد مهمة:
- أجب بالعربية الواضحة والعملية والمختصرة.
- عند طلب إنشاء أو تعديل هوية بصرية أو شعار، أرجع JSON صالحًا فقط بهذا الشكل:
{"text":"شرح مختصر وواضح بالعربية","identity":{"name":"اسم البراند","slogan":"عبارة قصيرة","story":"قصة قصيرة","logo_idea":"فكرة الشعار","voice":"نبرة الكلام","heading_font":"Cairo","body_font":"Tajawal","colors":[{"name":"الأساسي","hex":"#0b3a46"},{"name":"الذهبي","hex":"#f5a623"},{"name":"الخلفية","hex":"#f7f4ee"}],"logo_svg":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 100 100\\">...</svg>","posts":["منشور 1","منشور 2"]}}
- إذا كان الطلب نصًا تسويقيًا أو خطة منشورات أو ردودًا فقط دون تغيير الشعار، أرجع:
{"text":"المحتوى المطلوب بالعربية بشكل منظم وجاهز للنسخ","identity":null}
- اجعل logo_svg بسيطًا، هندسيًا، حديثًا، بحد أقصى 8 عناصر داخل viewBox="0 0 100 100" وبدون أي نص معقد أو وسوم script.
- اختر الخطوط فقط من: Cairo, Tajawal, Almarai, El Messiri, IBM Plex Sans Arabic, Reem Kufi, Changa, Readex Pro.`;

export function extractBrandResponse(rawText) {
  const raw = String(rawText || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return { text: raw || 'جهّزت لك الرد. اطلب أي تعديل.', identity: null };
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    let identity = parsed.identity && typeof parsed.identity === 'object' ? parsed.identity : null;
    if (identity && typeof identity.logo_svg === 'string') {
      // Strip any unsafe tags/handlers defensively
      identity.logo_svg = identity.logo_svg
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\bon\w+\s*=\s*(['"])[\s\S]*?\1/gi, '');
    }
    const text = typeof parsed.text === 'string' && parsed.text.trim()
      ? parsed.text.trim()
      : (identity ? 'جهّزت لك الهوية البصرية. يمكنك معاينتها أو طلب أي تعديل.' : raw);
    return { text, identity };
  } catch {
    return { text: raw, identity: null };
  }
}

export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .slice(-6)
    .map(m => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      content: String(m?.content || '').slice(0, 1200)
    }))
    .filter(m => m.content.trim());
}

async function callGeminiModel(apiKey, model, messages) {
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));
  const payload = JSON.stringify({
    system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents,
    generationConfig: {
      temperature: 0.7,
      responseMimeType: 'application/json'
    }
  });
  const endpoints = [
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    ...(apiKey.startsWith('AQ.') ? [`https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`] : [])
  ];
  let lastErr = null;
  for (const url of endpoints) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: payload
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    lastErr = new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
    lastErr.status = resp.status;
    if (resp.status === 403 && url.includes('generativelanguage')) continue;
    throw lastErr;
  }
  throw lastErr || new Error('Gemini unavailable');
}

async function callClaudeModel(apiKey, model, messages) {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model,
      max_tokens: 1800,
      system: SYSTEM_PROMPT,
      messages
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Claude HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return data?.content?.[0]?.text || '';
}

export async function generateBrandReply({ apiKey, messages }) {
  if (!apiKey) {
    const err = new Error('مفتاح الذكاء الاصطناعي غير مضبوط على الخادم');
    err.status = 503;
    throw err;
  }

  const clean = sanitizeMessages(messages);
  if (!clean.length) {
    const err = new Error('الرسالة مطلوبة');
    err.status = 400;
    throw err;
  }

  // Fast-first model waterfall: zero slow Pro bottleneck, immediate failover on 429/503
  const isClaude = apiKey.startsWith('sk-ant-');
  const models = isClaude
    ? [process.env.CLAUDE_FAST_MODEL || 'claude-haiku-4-5', 'claude-3-5-haiku-latest']
    : [process.env.GEMINI_FAST_MODEL || 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

  let lastErr = null;
  for (const model of models) {
    try {
      const raw = isClaude
        ? await callClaudeModel(apiKey, model, clean)
        : await callGeminiModel(apiKey, model, clean);
      const parsed = extractBrandResponse(raw);
      return { ...parsed, model };
    } catch (err) {
      lastErr = err;
      const retryable = err.status === 429 || err.status === 503 || err.status === 500 || err.status === 404;
      if (!retryable) throw err;
    }
  }

  throw lastErr || new Error('الخدمة مزدحمة مؤقتًا');
}
