import { S, isPro, load } from '../state.js';
import { esc, font, hex, useFonts, logoURL, lum, pal, open_, fail, ok, toast, apiUrl, formatChatHTML } from '../utils.js';
import { LIMITS, proTrialUsed, proTrialLeft, hasProTrial, consumeProTrial } from '../plans.js';

const CHIPS = [
  'اكتب منشورًا لعرض جديد',
  'خطة منشورات لأسبوع',
  'ردود جاهزة على أسئلة الزبائن',
  'اقترح شعارًا مختلفًا تمامًا'
];

export function mockups(d) {
  const p = pal(d);
  const h = `font-family:'${font(d.heading_font)}'`;
  const m = (cls = '') => `<span class="mk ${cls}"><img alt="" src="${logoURL(d)}"></span>`;
  const lock = (bg, fg) => `
    <div class="lock" style="background:${bg};color:${fg}">
      ${m()}
      <div>
        <b style="${h}">${esc(d.name || '')}</b>
        <small>${esc(d.slogan || '')}</small>
      </div>
    </div>
  `;

  return `
    ${lock(p.lt, p.dk)}
    ${lock(p.dk, p.lt)}
    <h2>على أرض الواقع</h2>
    <div class="mocks">
      <div class="bcard" style="background:${p.dk};color:${p.lt}">
        ${m('s')}
        <b style="${h}">${esc(d.name || '')}</b>
        <small>${esc(S.BZ.phone || 'رقم المحل')}</small>
        <i style="background:${p.ac}"></i>
      </div>
      <div class="post" style="background:${p.ac};color:${lum(p.ac) > 140 ? p.dk : p.lt}">
        ${m()}
        <b style="${h}">${esc(d.slogan || '')}</b>
        <small>${esc(d.name || '')}</small>
      </div>
    </div>
    <div class="ava" style="background:${p.lt}">
      <img alt="صورة الحساب" src="${logoURL(d)}">
    </div>
    <p class="mut">صورة الحساب</p>
  `;
}

export function board(d) {
  useFonts(d);
  return `
    <div class="board" style="font-family:'${font(d.body_font)}'">
      ${mockups(d)}
      <h2>الألوان (اضغط للنسخ)</h2>
      <div class="sw">
        ${(d.colors || []).map(c => {
          const h = hex(c.hex);
          return `<button style="background:${h};color:${lum(h) > 140 ? '#000' : '#fff'}" onclick="navigator.clipboard.writeText('${h}');toast('تم نسخ ${h}')">${esc(c.name || '')}<br><bdi>${h}</bdi></button>`;
        }).join('')}
      </div>
      ${d.story ? `<p>${esc(d.story)}</p>` : ''}
      <p class="mut">خط العناوين: ${font(d.heading_font)} · خط النص: ${font(d.body_font)}</p>
      ${d.logo_idea ? `<p><strong>فكرة الشعار:</strong> ${esc(d.logo_idea)}</p>` : ''}
      ${d.voice ? `<p><strong>نبرة الكلام:</strong> ${esc(d.voice)}</p>` : ''}
      ${(d.posts || []).length ? `<h2>منشورات جاهزة</h2>${d.posts.map(x => `<div class="msg">${formatChatHTML(x)}</div>`).join('')}` : ''}
    </div>
    <div class="row-start noprint" style="margin-bottom:14px">
      <button class="p" onclick="useIdentity()">اعتمد هذه الهوية لحسابي وفواتيري</button>
      <button onclick="logoPNG()">تنزيل الشعار PNG</button>
      <button onclick="printBoard()">حفظ الهوية PDF</button>
    </div>
  `;
}

export function printBoard() {
  open_(board(S.IDN));
  setTimeout(() => print(), 600);
}

export async function logoPNG() {
  const d = S.IDN;
  if (!d) return;
  const p = pal(d);
  const n = font(d.heading_font);
  const c = document.createElement('canvas');
  c.width = c.height = 1080;
  const g = c.getContext('2d');
  await document.fonts.load(`700 120px "${n}"`, d.name);
  const img = new Image();
  img.src = logoURL(d);
  try {
    await img.decode();
  } catch (_) {
    return fail('تعذّر تحميل الشعار، اطلب من الوكيل تعديله.');
  }
  g.fillStyle = p.lt;
  g.fillRect(0, 0, 1080, 1080);
  g.drawImage(img, 290, 150, 500, 500);
  g.fillStyle = p.dk;
  g.textAlign = 'center';
  g.direction = 'rtl';
  g.font = `700 120px "${n}"`;
  g.fillText(d.name || '', 540, 820, 980);
  g.font = `400 50px "${n}"`;
  g.fillText(d.slogan || '', 540, 920, 980);
  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = 'logo.png';
  a.click();
}

export async function loadIdentity() {
  if (S.DEMO || S.IDN !== undefined || !isPro()) return;
  S.IDN = null;
  try {
    const r = await S.db.from('ai_chats').select('*').eq('workspace_id', S.WS).order('updated_at', { ascending: false }).limit(1);
    const h = r.data?.[0];
    if (h && !S.CHAT.length) {
      S.CHATID = h.id;
      S.CHAT = Array.isArray(h.messages) ? h.messages : [];
      S.IDN = h.identity || null;
      if (S.tab === 5) window.render();
    }
  } catch (_) {
    if (!Array.isArray(S.CHAT)) S.CHAT = [];
  }
}

function cleanDisplayMsg(s) {
  return String(s || '')
    .replace(/\n?\(استُعمل النموذج الاحتياطي لازدحام الخدمة\.[^)]*\)/g, '')
    .trim();
}

export function copyStudioMsg(idx) {
  const m = S.CHAT[idx];
  if (!m) return;
  const txt = cleanDisplayMsg(m.show ?? m.content);
  navigator.clipboard?.writeText(txt).then(() => toast('تم نسخ النص ✓')).catch(() => toast('تعذر النسخ'));
}

export function studio() {
  const isTrial = !isPro() && hasProTrial();
  const h = `
    <section class="app-hero" style="margin-bottom:14px">
      <div>
        <span class="pro-pill lg">${isPro() ? 'حصري للباقة الاحترافية · PRO' : isTrial ? `🎁 تجربة مجانية لـ PRO · متبقي ${proTrialLeft()} من ${LIMITS.proTrialMax}` : 'انتهت التجربة المجانية (2/2) · PRO'}</span>
        <h2 style="margin-top:8px">وكيل الهوية البصرية بالذكاء الاصطناعي</h2>
        <p>يصمم لك الاسم والشعار والألوان والخطوط ومنشورات التسويق ويعتمدها على فواتيرك فورًا.</p>
        ${!isPro() && !isTrial ? '<button class="acc" onclick="showUpgrade(\'وكيل الهوية البصرية بالذكاء الاصطناعي\',\'انتهت تجربتاك المجانيتان (2/2). ارتقِ إلى الباقة الاحترافية لـ 40 رسالة شهريًا واعتماد شعارك تلقائيًا على كل فواتيرك.\')">افتح وكيل الذكاء الاصطناعي في PRO</button>' : ''}
      </div>
      <div class="hero-art-stage">
        <img class="app-hero-img" src="assets/brand-art.jpg" alt="استوديو الهوية البصرية">
      </div>
    </section>
  `;
  if (!isPro() && !isTrial) {
    return h + `
      <div class="grid">
        <div class="card">
          <strong>🎨 شعار وهوية كاملة</strong>
          <p class="mut" style="margin:6px 0 0">يصمم شعارًا احترافيًا وألوانًا متناسقة لمتجرك وتنزّلها بدقة عالية PNG.</p>
        </div>
        <div class="card">
          <strong>✍️ منشورات وردود جاهزة</strong>
          <p class="mut" style="margin:6px 0 0">يكتب لك خطة منشورات أسبوعية وإعلانات عروض وردودًا على الزبائن.</p>
        </div>
        <div class="card">
          <strong>🧾 اعتماد مباشر على الفواتير</strong>
          <p class="mut" style="margin:6px 0 0">بضغطة زر يتحول شعارك وألوانك إلى ترويسة كل فاتورة وكشف حساب.</p>
        </div>
        <div class="card">
          <strong>🚀 40 رسالة شهريًا</strong>
          <p class="mut" style="margin:6px 0 0">تعديل وتطوير مستمر لهويتك وحملاتك التسويقية كل شهر.</p>
        </div>
      </div>
      <div class="card mt-2" style="text-align:center">
        <strong>جاهز لتحويل متجرك إلى علامة تجارية حقيقية؟</strong>
        <p class="mut">ارتقِ إلى الباقة الاحترافية وافتح وكيل الهوية + كل الميزات بلا قيود.</p>
        <button class="acc" onclick="plans()">عرض تفاصيل الترقية لـ PRO</button>
      </div>
    `;
  }
  if (!S.DEMO && !S.SET.has_key && !S.WA.brand_agent_ready) {
    return h + (S.ADM
      ? '<div class="card"><p>الوكيل جاهز، وينقصه مفتاح API.</p><button class="p" onclick="settings()">إضافة المفتاح</button></div>'
      : '<div class="card">الوكيل قيد التجهيز.</div>');
  }

  return `
    ${h}
    ${isTrial ? `
      <div class="trial-pill-bar mb-1">
        <div class="row" style="gap:8px">
          <span>🎁 <strong>تجربة مجانية لـ PRO:</strong> متبقي لك <strong>${proTrialLeft()} من ${LIMITS.proTrialMax}</strong> محاولة مجانية!</span>
          <button type="button" class="sm acc" onclick="plans()">ترقية لـ PRO</button>
        </div>
      </div>
    ` : ''}
    ${S.IDN ? board(S.IDN) : ''}
    ${S.CHAT.length
      ? S.CHAT.map((m, i) => {
          const isMe = m.role === 'user';
          const text = cleanDisplayMsg(m.show ?? m.content);
          return `
            <div class="msg ${isMe ? 'me' : ''}">
              ${isMe ? `<div class="msg-txt">${esc(text)}</div>` : formatChatHTML(text)}
              ${!isMe ? `<div class="msg-actions"><button type="button" class="msg-copy" onclick="copyStudioMsg(${i})">نسخ</button></div>` : ''}
            </div>
          `;
        }).join('')
      : '<div class="msg">صف لي مشروعك: ماذا تبيع، ولمن، وهل له اسم؟</div>'
    }
    ${S.WAIT ? `<div class="msg msg-wait">${esc(S.WAIT_MSG || 'جارٍ تجهيز الرد الآن…')}</div>` : ''}
    <div class="chips">${CHIPS.map((c, i) => `<button type="button" onclick="chip(${i})">${c}</button>`).join('')}</div>
    <form onsubmit="ask(event)" class="studio-form">
      <textarea id="brandQ" name="q" rows="2" required maxlength="2000" placeholder="مثال: محل عطور في نواكشوط للشباب">${esc(S.LAST_Q || '')}</textarea>
      <div class="row-start mt-2">
        <button class="p" ${S.WAIT ? 'disabled' : ''}>إرسال</button>
        <button type="button" onclick="newChat()">براند جديد</button>
        ${!S.DEMO ? '<button type="button" onclick="history_()">السجل</button>' : ''}
      </div>
    </form>
  `;
}

export function chip(i) {
  const t = document.querySelector('[name=q]');
  if (t) {
    t.value = CHIPS[i];
    t.focus();
  }
}

function compactBrandMessages(list) {
  // Ultra-lean context: last 4 turns, max 700 chars each, zero SVG/base64 bloat -> ~85% fewer tokens!
  const recent = list.slice(-4).map(({ role, content }) => {
    let text = String(content || '');
    text = text.replace(/"logo_img"\s*:\s*"data:image\/[^"]+"/g, '"logo_img":"[omitted]"');
    text = text.replace(/"logo_svg"\s*:\s*"<svg[\s\S]*?<\/svg>"/g, '"logo_svg":"[svg]"');
    text = text.replace(/\n{3,}/g, '\n\n').trim();
    if (text.length > 700) text = text.slice(0, 700) + '…';
    return { role, content: text };
  });
  if (S.IDN?.name && recent.length && recent[0].role === 'user') {
    const idSummary = `الهوية الحالية: ${S.IDN.name}${S.IDN.slogan ? ' — ' + S.IDN.slogan : ''}`;
    recent.unshift({ role: 'assistant', content: idSummary });
  }
  return recent;
}

async function brandMsgCount() {
  let n = (Array.isArray(S.CHAT) ? S.CHAT : []).filter(m => m?.role === 'user').length;
  try {
    const r = await S.db.from('ai_chats').select('id,messages,updated_at').eq('workspace_id', S.WS).order('updated_at', { ascending: false }).limit(30);
    if (!r.error && r.data) {
      const m0 = new Date();
      m0.setDate(1);
      m0.setHours(0, 0, 0, 0);
      for (const h of r.data) {
        if (h.id === S.CHATID) continue;
        if (!h.updated_at || new Date(h.updated_at) < m0) continue;
        const ms = Array.isArray(h.messages) ? h.messages : [];
        n += ms.filter(x => x?.role === 'user').length;
      }
    }
  } catch (_) {}
  return n;
}

export function retryAsk() {
  document.getElementById('dlg')?.close();
  const q = (S.LAST_Q || document.getElementById('brandQ')?.value || '').trim();
  if (q) sendBrandPrompt(q);
}

export async function ask(e) {
  e.preventDefault();
  if (S.WAIT) return;
  const q = e.target.q.value.trim();
  if (!q) return;
  return sendBrandPrompt(q);
}

async function invokeFastBrandAgent(payloadMessages) {
  // 1. Prefer direct fast Cloud Run / Render /api/brand-agent when configured & online (zero Pro-model congestion)
  if (S.WA.server_online && S.WA.brand_agent_ready) {
    try {
      const { data: { session } } = await S.db.auth.getSession();
      const resp = await fetch(apiUrl('/api/brand-agent'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({ workspace_id: S.WS, messages: payloadMessages })
      });
      if (resp.ok) {
        const data = await resp.json();
        return { data, error: null };
      }
    } catch (_) {}
  }

  // 2. Fallback seamlessly to existing Supabase Edge Function `brand-agent`
  return S.db.functions.invoke('brand-agent', {
    body: { messages: payloadMessages }
  });
}

async function sendBrandPrompt(q) {
  if (S.WAIT) return;
  if (!isPro() && proTrialLeft() <= 0) {
    window.render();
    return open_('<p class="overdue">انتهت تجربتاك المجانيتان لباقة PRO (2/2). ارتقِ إلى PRO للمتابعة بلا قيود.</p><p class="mt-2"><button class="acc" onclick="dlg.close();plans()">عرض باقة PRO</button></p>');
  }
  if (S.DEMO) {
    S.LAST_Q = '';
    S.CHAT.push({ role: 'user', content: q });
    S.CHAT.push({
      role: 'assistant',
      content: '**منشور مقترح لمتجرك:**\n> **عرض خاص ومحدود! ✨**\n> اطلب الآن من استوديو الشنقيطي واستفد من تصميم احترافي وتسليم سريع.\n> 📲 تواصل معنا مباشرة عبر واتساب لتأكيد طلبك.\n\n*(أنت في وضع المعاينة التجريبية — سجّل الدخول بحسابك الاحترافي لتوليد شعارات مخصصة!)*'
    });
    if (!isPro()) consumeProTrial('وكيل الهوية');
    window.render();
    return;
  }

  if (isPro() && await brandMsgCount() >= 40) {
    return open_('<p class="overdue">وصلت إلى حد 40 رسالة للوكيل هذا الشهر. جرّب الشهر القادم.</p>');
  }

  const mine = S.CHAT;
  mine.push({ role: 'user', content: q });
  S.LAST_Q = '';
  S.WAIT = true;
  S.WAIT_MSG = 'جارٍ تجهيز الرد الآن…';
  window.render();

  const isBusyErr = m => /مزدحمة|429|503|busy|rate|quota|overloaded|resource_exhausted|too many|timeout/i.test(m);
  const sleep = ms => new Promise(res => setTimeout(res, ms));

  try {
    let r = null;
    let lastErr = null;
    const payloadMessages = compactBrandMessages(mine);

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        const waitSec = attempt === 1 ? 2.5 : 5;
        S.WAIT_MSG = `جارٍ إكمال الرد تلقائيًا (${attempt}/2)…`;
        if (S.tab === 5) window.render();
        await sleep(waitSec * 1000);
      }

      r = await invokeFastBrandAgent(payloadMessages);

      if (!r.error) {
        lastErr = null;
        break;
      }

      let m = r.error.message || 'خطأ غير متوقع';
      try { m = (await r.error.context.json()).error || m; } catch (_) {}
      lastErr = new Error(m);
      if (!isBusyErr(m)) break;
    }

    if (lastErr) throw lastErr;
    if (mine !== S.CHAT) return;

    const d = r.data?.identity;
    if (d) S.IDN = d;
    const compactIdentity = d
      ? JSON.stringify({ name: d.name, slogan: d.slogan, colors: d.colors, heading_font: d.heading_font, body_font: d.body_font })
      : '';
    const displayBody = cleanDisplayMsg(r.data?.text || (d ? 'جهّزت لك الهوية الجديدة. يمكنك معاينتها أعلاه أو طلب أي تعديل.' : '…'));
    mine.push({
      role: 'assistant',
      content: (r.data?.text || '') + (compactIdentity ? '\n' + compactIdentity : '') || '…',
      show: displayBody
    });
    if (!isPro()) consumeProTrial('وكيل الهوية');
    await saveChat(mine);
  } catch (x) {
    mine.pop();
    S.LAST_Q = q;
    const m = String(x.message || x);
    const keyErr = /api key|api_key|invalid|incorrect|unauthor|401|403|مفتاح/i.test(m);
    if (keyErr) {
      open_(
        '<p class="overdue">المفتاح المحفوظ غير صحيح أو منتهٍ. الصق مفتاحًا جديدًا من Google AI Studio أو Claude في الإعدادات.</p>' +
        (S.ADM ? '<p><button class="p" onclick="settings()">تغيير المفتاح</button></p>' : '<p class="mut">اطلب من الأدمن تغيير المفتاح من الإعدادات.</p>')
      );
    } else if (isBusyErr(m)) {
      open_(`
        <h2>مفتاح AI المجاني وصل لحد الطلبات/الدقيقة</h2>
        <p class="overdue">${esc(m)}</p>
        <p class="mut">حفظنا رسالتك في الخانة بالأسفل. لإزالة الازدحام نهائيًا: استخدم مفتاح Google AI Studio مدفوعًا أو مفتاح Claude (<code>sk-ant-</code>) في الإعدادات، أو حدّث دالة <code>brand-agent</code> السريعة.</p>
        <div class="row-start mt-2">
          <button class="p" onclick="retryAsk()">إعادة المحاولة الآن</button>
          ${S.ADM ? '<button onclick="settings()">تغيير مفتاح AI</button>' : ''}
        </div>
      `);
    } else {
      open_(`<p class="overdue">${esc(m)}</p><p class="mt-2"><button class="p" onclick="retryAsk()">إعادة المحاولة</button></p>`);
    }
  } finally {
    S.WAIT = false;
    S.WAIT_MSG = '';
    if (S.tab === 5) window.render();
  }
}

async function saveChat(m) {
  S.CHATID ??= crypto.randomUUID();
  const r = await S.db.from('ai_chats').upsert({
    id: S.CHATID,
    workspace_id: S.WS,
    title: (m.find(x => x.role === 'user')?.content || '').slice(0, 60),
    messages: m,
    identity: S.IDN || null,
    updated_at: new Date().toISOString()
  });
  if (r.error) toast('تعذّر حفظ المحادثة');
}

export async function history_() {
  try {
    S.HIST = ok(await S.db.from('ai_chats').select('*').eq('workspace_id', S.WS).order('updated_at', { ascending: false }).limit(30));
    open_(`
      <h2>المحادثات السابقة</h2>
      ${S.HIST.map((h, i) => `
        <div class="row card item">
          <button style="border:0;background:none;text-align:start;flex:1" onclick="openChat(${i})">
            <strong>${esc(h.identity?.name || h.title || 'محادثة')}</strong><br>
            <span class="mut">${h.updated_at.slice(0, 10)}</span>
          </button>
          <button class="sm danger" onclick="delChat(${i},this)">حذف</button>
        </div>
      `).join('') || '<p class="mut">لا توجد محادثات بعد.</p>'}
    `);
  } catch (e) {
    fail(e);
  }
}

export function openChat(i) {
  if (S.WAIT) return;
  const h = S.HIST[i];
  S.CHATID = h.id;
  S.CHAT = Array.isArray(h.messages) ? h.messages : [];
  S.IDN = h.identity || null;
  document.getElementById('dlg').close();
  window.render();
}

export async function delChat(i, b) {
  if (!b.dataset.ok) {
    b.dataset.ok = 1;
    b.textContent = 'تأكيد الحذف';
    return;
  }
  try {
    ok(await S.db.from('ai_chats').delete().eq('id', S.HIST[i].id));
    if (S.HIST[i].id === S.CHATID) newChat();
    b.parentElement.remove();
  } catch (e) {
    fail(e);
  }
}

export function newChat() {
  S.CHAT = [];
  S.IDN = null;
  S.CHATID = null;
  S.LAST_Q = '';
  window.render();
}

export async function applyBrand(b) {
  try {
    if (S.DEMO) {
      S.BR = b;
      if (b?.name) S.BIZ = b.name;
      document.getElementById('dlg').close();
      await load();
      toast(b ? 'اعتُمدت الهوية على حسابك وفواتيرك' : 'أُزيلت الهوية');
      return;
    }
    ok(await S.db.from('workspaces').update({ brand: b }).eq('id', S.WS));
    document.getElementById('dlg').close();
    await load();
    toast(b ? 'اعتُمدت الهوية على حسابك وفواتيرك' : 'أُزيلت الهوية');
  } catch (e) {
    fail(e);
  }
}

export const useIdentity = () =>
  applyBrand({
    name: S.IDN.name,
    slogan: S.IDN.slogan,
    logo_svg: S.IDN.logo_svg,
    colors: S.IDN.colors,
    heading_font: S.IDN.heading_font,
    body_font: S.IDN.body_font
  });
