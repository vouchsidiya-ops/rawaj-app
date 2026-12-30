// Fast, zero-congestion Supabase Edge Function for Rawaj Brand Agent (brand-agent)
// Deploy/paste in Supabase Dashboard -> Edge Functions -> brand-agent to replace congested Pro-first logic.
// Uses fast Gemini Flash -> Flash-Lite -> 2.0-Flash instant waterfall (or Claude Haiku for sk-ant- keys).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json; charset=utf-8'
};

const SYSTEM_PROMPT = `أنت خبير هوية بصرية وتسويق رقمي داخل منصة «رَواج».
أجب بالعربية الواضحة والمختصرة بصيغة JSON صالحة فقط:
- عند تصميم أو تعديل هوية/شعار:
{"text":"شرح مختصر","identity":{"name":"اسم البراند","slogan":"شعار لفظي","story":"قصة قصيرة","logo_idea":"فكرة الشعار","voice":"نبرة الكلام","heading_font":"Cairo","body_font":"Tajawal","colors":[{"name":"الأساسي","hex":"#0b3a46"},{"name":"الذهبي","hex":"#f5a623"},{"name":"الخلفية","hex":"#f7f4ee"}],"logo_svg":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 100 100\\">...</svg>","posts":["منشور 1","منشور 2"]}}
- عند طلب منشور أو ردود أو خطة محتوى بدون تعديل الهوية:
{"text":"المحتوى بالعربية جاهز للنسخ","identity":null}`;

function parseJsonReply(raw: string) {
  const s = (raw || '').trim();
  const m = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const c = m ? m[1].trim() : s;
  const a = c.indexOf('{');
  const b = c.lastIndexOf('}');
  if (a === -1 || b <= a) return { text: s || 'تم التجهيز.', identity: null };
  try {
    const d = JSON.parse(c.slice(a, b + 1));
    return { text: d.text || '', identity: d.identity || null };
  } catch {
    return { text: s, identity: null };
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

    const userSb = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user } } = await userSb.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: 'تسجيل الدخول مطلوب' }), { status: 401, headers: CORS });

    const { messages } = await req.json();
    const clean = (Array.isArray(messages) ? messages : [])
      .slice(-6)
      .map((m: { role?: string; content?: string }) => ({
        role: m?.role === 'assistant' ? 'assistant' : 'user',
        content: String(m?.content || '').slice(0, 1200)
      }))
      .filter((m: { content: string }) => m.content.trim());

    const adminSb = createClient(supabaseUrl, serviceKey);
    // Read key from Vault (matches admin_set_ai_key) or Edge Function env secret
    let apiKey = Deno.env.get('AI_API_KEY') || '';
    if (!apiKey) {
      const { data: vaultRow } = await adminSb.rpc('get_ai_key').maybeSingle();
      if (typeof vaultRow === 'string') apiKey = vaultRow;
      else if (vaultRow && typeof vaultRow === 'object') apiKey = String(Object.values(vaultRow)[0] || '');
    }
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'مفتاح الذكاء الاصطناعي غير مضبوط في الإعدادات' }), { status: 400, headers: CORS });
    }

    const isClaude = apiKey.startsWith('sk-ant-');
    const models = isClaude
      ? ['claude-haiku-4-5', 'claude-3-5-haiku-latest']
      : ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash'];

    let lastStatus = 500;
    let lastMsg = 'الخدمة مزدحمة مؤقتًا';

    const fetchT = async (url: string, init: RequestInit, ms = 14000) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), ms);
      try { return await fetch(url, { ...init, signal: ctrl.signal }); }
      finally { clearTimeout(t); }
    };

    for (const model of models) {
      const t0 = Date.now();
      if (isClaude) {
        const resp = await fetchT('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({ model, max_tokens: 1800, system: SYSTEM_PROMPT, messages: clean })
        });
        console.log(`[brand-agent] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
        const data = await resp.json().catch(() => ({}));
        if (resp.ok) {
          const out = parseJsonReply(data?.content?.[0]?.text || '');
          return new Response(JSON.stringify({ ...out, model }), { status: 200, headers: CORS });
        }
        lastStatus = resp.status;
        lastMsg = data?.error?.message || lastMsg;
        if (![408, 429, 500, 502, 503, 504, 529, 404].includes(resp.status)) break;
      } else {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const isG3 = /gemini-3/i.test(model);
        const makeBody = (useThink: boolean) => JSON.stringify({
          system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: clean.map((m: { role: string; content: string }) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }]
          })),
          generationConfig: {
            temperature: 0.7,
            responseMimeType: 'application/json',
            ...(useThink && isG3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {})
          }
        });
        let resp = await fetchT(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body: makeBody(true)
        });
        let data = await resp.json().catch(() => ({}));
        if (!resp.ok && resp.status === 400 && isG3 && /thinking/i.test(JSON.stringify(data))) {
          resp = await fetchT(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
            body: makeBody(false)
          });
          data = await resp.json().catch(() => ({}));
        }
        console.log(`[brand-agent] model=${model} status=${resp.status} ms=${Date.now() - t0}`);
        if (resp.ok) {
          const parts = data?.candidates?.[0]?.content?.parts || [];
          const txt = parts.filter((p: { thought?: boolean; text?: string }) => p && !p.thought && typeof p.text === 'string').map((p: { text: string }) => p.text).join('');
          const out = parseJsonReply(txt);
          return new Response(JSON.stringify({ ...out, model }), { status: 200, headers: CORS });
        }
        lastStatus = resp.status;
        lastMsg = data?.error?.message || lastMsg;
        if (![408, 429, 500, 502, 503, 504, 404].includes(resp.status)) break;
      }
    }

    return new Response(JSON.stringify({ error: lastMsg }), { status: lastStatus === 429 ? 429 : 503, headers: CORS });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error)?.message || e) }), { status: 500, headers: CORS });
  }
});
