import { S, isPro, run, get, rem, paid, st, pn, clientName, clientWa, due as clientDue } from '../state.js';
import { esc, f, M, day, wa, open_, ok, fail, toast, sum, apiUrl, formatChatHTML } from '../utils.js';
import { LIMITS, proTrialLeft, proTrialLabel, hasProTrial, consumeProTrial } from '../plans.js';

const CHIPS = [
  'رتّب لي الفواتير حسب الأولوية والديون',
  'ما هي الفواتير المتأخرة الآن؟',
  'من أكثر عميل عليه مبالغ متبقية؟',
  'لخّص لي وضع الفواتير والتحصيل'
];

const STATUS_AR = { draft: 'مسودة', paid: 'مدفوعة', overdue: 'متأخرة', partial: 'جزئية', unpaid: 'غير مدفوعة', all: 'الكل' };
const SORT_AR = {
  due_soon: 'الأقدم استحقاقًا أولًا',
  highest_rem: 'الأعلى دينًا متبقيًا أولًا',
  highest_total: 'الأعلى مبلغًا أولًا',
  status: 'حسب الحالة (المتأخرة ثم غير المسددة)',
  newest: 'الأحدث أولًا'
};
const AI_NAME = 'مساعد الفواتير';

/* ---------- Workspace snapshot sent to the AI assistant ---------- */
export function buildContext() {
  const live = S.V.filter(v => !v.draft);
  const collected = sum(live.map(paid));
  const remaining = sum(live.map(rem));
  const overdueCount = live.filter(v => st(v) === 'overdue').length;
  const draftCount = S.V.filter(v => v.draft).length;
  const expensesTotal = sum((S.EX || []).map(x => Number(x.amount || 0)));

  return {
    business: S.BIZ,
    today: day(0),
    summary: {
      total_invoices: S.V.length,
      collected,
      remaining,
      overdue_count: overdueCount,
      draft_count: draftCount,
      expenses_total: expensesTotal
    },
    invoices: S.V.slice(-80).map(v => ({
      n: v.n,
      client: clientName(v.c),
      total: Number(v.t || 0),
      paid: paid(v),
      rem: rem(v),
      due: v.due,
      status: st(v),
      items: pn(v)
    })),
    clients: S.C.slice(0, 60).map((c, i) => ({ name: c[0], owed: clientDue(i) })),
    services: S.P.filter(p => p.name).slice(0, 40).map(p => ({ name: p.name, price: Number(p.price ?? p.default_price ?? 0) }))
  };
}

/* ---------- Smart local analyzer (used in demo mode or instant fallback) ---------- */
function localAnswer(q) {
  const live = S.V.filter(v => !v.draft);
  const open = live.filter(v => rem(v) > 0);
  const totalDue = sum(open.map(rem));
  const totalCollected = sum(live.map(paid));
  const overdue = open.filter(v => st(v) === 'overdue');
  const drafts = S.V.filter(v => v.draft);
  const text = String(q || '');
  const line = v => `• **${v.n}** — ${clientName(v.c)} — المتبقي **${f(rem(v))}** (الحالة: ${STATUS_AR[st(v)] || st(v)} · الاستحقاق ${v.due})`;

  // 1. Specific invoice number (RW-101)
  const invMatch = text.match(/RW-\d+/i);
  if (invMatch) {
    const v = get(invMatch[0].toUpperCase());
    if (!v) return { text: `لم أجد فاتورة برقم **${invMatch[0].toUpperCase()}** في حسابك.`, actions: [] };
    const r = rem(v);
    const acts = [{ type: 'open_invoice', invoice: v.n }];
    if (v.draft) acts.push({ type: 'issue_draft', invoice: v.n });
    else if (r > 0) acts.push({ type: 'remind', invoice: v.n });
    return {
      text: `تفاصيل الفاتورة **${v.n}**:\n• العميل: ${clientName(v.c)}\n• البنود: ${pn(v)}\n• الإجمالي: **${f(v.t)}** · المدفوع: ${f(paid(v))} · المتبقي: **${f(r)}**\n• الحالة: ${STATUS_AR[st(v)]} · الاستحقاق: ${v.due}`,
      actions: acts
    };
  }

  // 2. Specific client name mentioned
  const matchedClientIdx = S.C.findIndex(c => c[0] && c[0].length >= 3 && text.includes(c[0]));
  if (matchedClientIdx >= 0) {
    const cName = S.C[matchedClientIdx][0];
    const cInvs = S.V.filter(v => v.c === matchedClientIdx);
    const owed = clientDue(matchedClientIdx);
    const openC = cInvs.filter(v => !v.draft && rem(v) > 0);
    return {
      text: `وضع فواتير العميل **${cName}**:\n• عدد الفواتير: ${cInvs.length}\n• إجمالي المتبقي عليه: **${f(owed)}**\n${cInvs.slice(-5).map(line).join('\n') || 'لا توجد فواتير مسجلة.'}`,
      actions: openC.slice(0, 2).map(v => ({ type: 'remind', invoice: v.n }))
    };
  }

  // 3. Overdue invoices
  if (/متأخر/.test(text)) {
    return {
      text: overdue.length
        ? `الفواتير المتأخرة (${overdue.length}):\n${overdue.map(line).join('\n')}`
        : 'ممتاز! لا توجد أي فواتير متأخرة حاليًا 🎉',
      actions: overdue.length
        ? [{ type: 'filter', status: 'overdue' }, { type: 'sort_invoices', by: 'due_soon' }, ...overdue.slice(0, 2).map(v => ({ type: 'remind', invoice: v.n }))]
        : []
    };
  }

  // 4. Draft invoices
  if (/مسود/.test(text)) {
    return {
      text: drafts.length
        ? `المسودات غير المعتمدة (${drafts.length}):\n${drafts.map(v => `• **${v.n}** — ${clientName(v.c)} — ${f(v.t)}`).join('\n')}`
        : 'لا توجد مسودات معلّقة حاليًا.',
      actions: drafts.length
        ? [{ type: 'filter', status: 'draft' }, ...drafts.slice(0, 2).map(v => ({ type: 'issue_draft', invoice: v.n }))]
        : []
    };
  }

  // 5. Top debtors
  if (/أكثر|أكبر|ديون|عليه|مديون/.test(text)) {
    const byClient = S.C.map((c, i) => ({ name: c[0], owed: clientDue(i) })).filter(x => x.owed > 0).sort((a, b) => b.owed - a.owed);
    return {
      text: byClient.length
        ? `العملاء حسب أعلى دين متبقٍ:\n${byClient.slice(0, 5).map((x, idx) => `${idx + 1}. **${x.name}**: ${f(x.owed)}`).join('\n')}`
        : 'لا توجد ديون متبقية على أي عميل حاليًا ✓',
      actions: byClient.length ? [{ type: 'sort_invoices', by: 'highest_rem' }] : []
    };
  }

  // 6. Organize / sort / priorities
  if (/رتب|رتّب|نظم|نظّم|أولوي|تحصيل|تنظيم/.test(text)) {
    const sorted = open.slice().sort((a, b) => (a.due < b.due ? -1 : 1)).slice(0, 5);
    return {
      text: sorted.length
        ? `رتّبت لك أولويات التحصيل (الأقرب والأكثر تأخرًا أولًا):\n${sorted.map((v, i) => `${i + 1}. ${line(v).slice(2)}`).join('\n')}\n\nاضغط «رتّب الآن» أدناه لتطبيق الترتيب مباشرة في شاشة الفواتير.`
        : 'كل فواتيرك مسددة ومرتّبة حاليًا ✓',
      actions: sorted.length
        ? [{ type: 'sort_invoices', by: 'status' }, { type: 'sort_invoices', by: 'due_soon' }, ...sorted.slice(0, 1).map(v => ({ type: 'remind', invoice: v.n }))]
        : [{ type: 'sort_invoices', by: 'newest' }]
    };
  }

  // 7. General summary
  return {
    text: `ملخص فواتير **${S.BIZ}**:\n• إجمالي الفواتير: **${S.V.length}** (${drafts.length} مسودة)\n• إجمالي المحصّل: **${f(totalCollected)}**\n• المتبقي غير المسدد: **${f(totalDue)}** (${open.length} فواتير)\n• المتأخرة: **${overdue.length}**`,
    actions: open.length
      ? [{ type: 'sort_invoices', by: 'status' }, { type: 'filter', status: overdue.length ? 'overdue' : 'unpaid' }]
      : [{ type: 'filter', status: 'all' }]
  };
}

/* ---------- Chat persistence (ai_chats table) ---------- */
export async function loadAssistant() {
  if (S.DEMO || S.CHATLOADED) return;
  S.CHATLOADED = true;
  try {
    const r = await S.db.from('ai_chats').select('*').eq('workspace_id', S.WS).order('updated_at', { ascending: false }).limit(1);
    const h = r.data?.[0];
    if (h && !S.CHAT.length) {
      S.CHATID = h.id;
      S.CHAT = Array.isArray(h.messages) ? h.messages.filter(m => !String(m.content || '').includes('"identity"')) : [];
      if (S.tab === 5) window.render();
    }
  } catch (_) {
    if (!Array.isArray(S.CHAT)) S.CHAT = [];
  }
}

async function saveChat(m) {
  S.CHATID ??= crypto.randomUUID();
  const r = await S.db.from('ai_chats').upsert({
    id: S.CHATID,
    workspace_id: S.WS,
    title: (m.find(x => x.role === 'user')?.content || '').slice(0, 60),
    messages: m.slice(-40),
    identity: null,
    updated_at: new Date().toISOString()
  });
  if (r.error) toast('تعذّر حفظ المحادثة');
}

/* ---------- Action rendering ---------- */
function actionLabel(a) {
  switch (a.type) {
    case 'sort_invoices':
      return `🗂️ ترتيب الفواتير في التطبيق: <b>${esc(SORT_AR[a.by] || a.by)}</b>`;
    case 'filter':
      return `🔎 تصفية وعرض الفواتير: <b>${esc(STATUS_AR[a.status] || a.status)}</b>`;
    case 'create_invoice': {
      const tot = a.items.reduce((s, i) => s + i.unit_price * i.qty, 0);
      return `🧾 إنشاء فاتورة لـ <b>${esc(a.client)}</b> بإجمالي ${f(tot)} ${a.status === 'draft' ? '(مسودة)' : a.status === 'paid' ? '(مدفوعة)' : ''}`;
    }
    case 'record_payment':
      return `💵 تسجيل دفعة ${f(a.amount)} على <b>${esc(a.invoice)}</b> (${esc(M[a.method] || a.method)})`;
    case 'issue_draft':
      return `✅ اعتماد وإصدار المسودة <b>${esc(a.invoice)}</b>`;
    case 'open_invoice':
      return `📄 فتح الفاتورة <b>${esc(a.invoice)}</b>`;
    case 'remind':
      return `🔔 إرسال تذكير واتساب للفاتورة <b>${esc(a.invoice)}</b>`;
    default:
      return esc(a.type);
  }
}

function actionBtnText(a) {
  switch (a.type) {
    case 'sort_invoices': return 'رتّب الآن';
    case 'filter': return 'اعرضها';
    case 'create_invoice': return 'أنشئ الفاتورة';
    case 'record_payment': return 'سجّل الدفعة';
    case 'issue_draft': return 'اعتمدها';
    case 'open_invoice': return 'افتحها';
    case 'remind': return 'أرسل تذكير';
    default: return 'موافق';
  }
}

function actionsHTML(m, mi) {
  if (!Array.isArray(m.actions) || !m.actions.length) return '';
  return `<div class="ag-actions">${m.actions.map((a, ai) => `
    <div class="ag-action ${a.done ? 'done' : ''}">
      <span>${actionLabel(a)}</span>
      ${a.done
        ? '<em class="paid">تم ✓</em>'
        : `<button type="button" class="sm acc" onclick="runAgentAction(${mi},${ai})">${actionBtnText(a)}</button>`}
    </div>`).join('')}</div>`;
}

/* ---------- Main View ---------- */
export function assistantView() {
  const isTrial = !isPro() && hasProTrial();
  const blocked = !isPro() && !isTrial;
  const live = S.V.filter(v => !v.draft);
  const totRem = sum(live.map(rem));
  const overdueCnt = live.filter(v => st(v) === 'overdue').length;
  const draftCnt = S.V.filter(v => v.draft).length;

  const h = `
    <section class="app-hero" style="margin-bottom:14px">
      <div>
        <span class="pro-pill lg">${isPro() ? 'الباقة الاحترافية · PRO' : isTrial ? `جرّب Pro مجاناً 14 يوماً · ${esc(proTrialLabel())}` : 'انتهت التجربة المجانية (14 يوماً) · PRO'}</span>
        <h2 style="margin-top:8px">${AI_NAME} بالذكاء الاصطناعي</h2>
        <p>ينظّم ويرتّب فواتيرك داخل التطبيق، يكشف المتأخرات والديون، ويجيب عن أي سؤال يخص فواتيرك وعملائك فورًا.</p>
        ${blocked ? '<button class="acc" onclick="showUpgrade(\'مساعد الفواتير بالذكاء الاصطناعي\',\'انتهت التجربة المجانية (14 يوماً) تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.\')">افتح مساعد الفواتير في PRO</button>' : ''}
      </div>
      <div class="hero-art-stage" style="display:flex;justify-content:center">
        <div class="tile-3d" style="width:128px;height:128px;border-radius:30px;padding:10px">
          <img src="assets/ico-invoice.jpg" alt="${AI_NAME}">
        </div>
      </div>
    </section>
  `;

  if (blocked) {
    return h + `
      <div class="grid">
        <div class="card"><strong>ترتيب وتنظيم الفواتير</strong><p class="mut" style="margin:6px 0 0">يرتّب فواتيرك حسب الأولوية والاستحقاق والديون بضغطة واحدة.</p></div>
        <div class="card"><strong>اسأله أي شيء عن فواتيرك</strong><p class="mut" style="margin:6px 0 0">«كم المتبقي على أحمد؟» «ما الفواتير المتأخرة؟» ويجيبك فورًا من بياناتك.</p></div>
        <div class="card"><strong>ينفّذ أوامرك بضغطة</strong><p class="mut" style="margin:6px 0 0">ينشئ فاتورة أو يسجّل دفعة أو يعتمد مسودة أو يجهّز تذكير واتساب.</p></div>
        <div class="card"><strong>100 رسالة شهريًا</strong><p class="mut" style="margin:6px 0 0">للباقة الاحترافية Pro، مع كل ميزات رواج.</p></div>
      </div>
      <div class="card mt-2" style="text-align:center">
        <strong>انتهت تجربتك المجانية (14 يوماً) بدون أي خصم</strong>
        <p class="mut">اشترك في Pro داخل التطبيق ببانكيلي أو سداد أو مصرفي للمتابعة.</p>
        <button class="acc" onclick="proSubscribeModal('monthly')">اشترك في Pro الآن</button>
      </div>
    `;
  }

  return `
    ${h}
    ${isTrial ? `
      <div class="trial-pill-bar mb-1">
        <div class="row" style="gap:8px">
          <span><strong>جرّب Pro مجاناً 14 يوماً:</strong> ${esc(proTrialLabel())} — بدون بطاقة وتنتهي تلقائيًا بلا خصم</span>
          <button type="button" class="sm acc" onclick="plans()">باقة Pro</button>
        </div>
      </div>` : ''}

    <div class="inv-strip mb-1">
      <div class="inv-strip-box"><span>الفواتير</span><strong>${S.V.length}</strong></div>
      <div class="inv-strip-box"><span>المتبقي</span><strong class="${totRem > 0 ? 'overdue' : 'paid'}">${f(totRem)}</strong></div>
      <div class="inv-strip-box"><span>متأخرة / مسودات</span><strong>${overdueCnt} / ${draftCnt}</strong></div>
    </div>

    <div id="agChat">
    ${S.CHAT.length
      ? S.CHAT.map((m, i) => {
          const isMe = m.role === 'user';
          const text = String(m.show ?? m.content ?? '');
          return `
            <div class="msg ${isMe ? 'me' : ''}">
              ${isMe ? `<div class="msg-txt">${esc(text)}</div>` : formatChatHTML(text)}
              ${!isMe ? `${actionsHTML(m, i)}<div class="msg-actions"><button type="button" class="msg-copy" onclick="copyAgentMsg(${i})">نسخ</button></div>` : ''}
            </div>`;
        }).join('')
      : `<div class="msg">أهلًا 👋 أنا <strong>${AI_NAME}</strong>. اسألني أي شيء عن فواتيرك وعملائك، أو اطلب مني ترتيب الفواتير حسب الأولوية أو إنشاء فاتورة أو تسجيل دفعة.</div>`}
    ${S.WAIT ? `<div class="msg msg-wait">${esc(S.WAIT_MSG || 'جارٍ تحليل فواتيرك…')}</div>` : ''}
    </div>

    <div class="chips">${CHIPS.map((c, i) => `<button type="button" onclick="chip(${i})">${c}</button>`).join('')}</div>
    <form onsubmit="ask(event)" class="studio-form">
      <textarea id="agentQ" name="q" rows="2" required maxlength="1500" placeholder="مثال: رتّب الفواتير حسب المتأخر، أو كم المتبقي على فاتورة RW-101؟">${esc(S.LAST_Q || '')}</textarea>
      <div class="row-start mt-2">
        <button class="p" ${S.WAIT ? 'disabled' : ''}>إرسال</button>
        <button type="button" onclick="newChat()">محادثة جديدة</button>
        ${!S.DEMO ? '<button type="button" onclick="history_()">السجل</button>' : ''}
      </div>
    </form>
  `;
}

export function chip(i) {
  const t = document.querySelector('[name=q]');
  if (t && CHIPS[i]) {
    t.value = CHIPS[i];
    t.focus();
  }
}

export function copyAgentMsg(idx) {
  const m = S.CHAT[idx];
  if (!m) return;
  const txt = String(m.show ?? m.content ?? '').trim();
  navigator.clipboard?.writeText(txt).then(() => toast('تم نسخ النص ✓')).catch(() => toast('تعذر النسخ'));
}

/* ---------- Asking the agent ---------- */
export function retryAsk() {
  document.getElementById('dlg')?.close();
  const q = (S.LAST_Q || document.getElementById('agentQ')?.value || '').trim();
  if (q) sendPrompt(q);
}

export async function ask(e) {
  e.preventDefault();
  if (S.WAIT) return;
  const q = e.target.q.value.trim();
  if (!q) return;
  return sendPrompt(q);
}

async function monthMsgCount() {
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

function compactHistory(list) {
  return list.slice(-6).map(({ role, content }) => ({ role, content: String(content || '').slice(0, 900) }));
}

async function callAgent(history) {
  if (!S.WA.server_online) {
    try {
      const { checkServerHealth } = await import('./whatsapp.js');
      await checkServerHealth();
    } catch (_) {}
  }
  const { data: { session } } = await S.db.auth.getSession();
  const resp = await fetch(apiUrl('/api/invoice-agent'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
    body: JSON.stringify({ workspace_id: S.WS, messages: history, context: buildContext() })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  S.WA.server_online = true;
  return data;
}

async function sendPrompt(q) {
  if (S.WAIT) return;
  if (!isPro() && proTrialLeft() <= 0) {
    window.render();
    return open_('<p class="overdue">انتهت التجربة المجانية (14 يوماً) تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.</p><p class="mt-2"><button class="acc" onclick="dlg.close();proSubscribeModal(\'monthly\')">اشترك في Pro الآن</button></p>');
  }
  if (isPro() && !S.DEMO && await monthMsgCount() >= 100) {
    return open_('<p class="overdue">وصلت إلى حد 100 رسالة للمساعد هذا الشهر. يتجدد الحد بداية الشهر القادم.</p>');
  }

  const mine = S.CHAT;
  mine.push({ role: 'user', content: q });
  S.LAST_Q = '';
  S.WAIT = true;
  S.WAIT_MSG = 'جارٍ تحليل فواتيرك…';
  window.render();

  const isBusy = m => /مزدحمة|429|503|busy|rate|quota|overloaded|resource_exhausted|too many|timeout/i.test(m);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  try {
    let out;
    if (S.DEMO) {
      await sleep(350);
      out = localAnswer(q);
    } else {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) {
          S.WAIT_MSG = 'جارٍ إكمال الرد تلقائيًا…';
          if (S.tab === 5) window.render();
          await sleep(2500);
        }
        try {
          out = await callAgent(compactHistory(mine));
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (!isBusy(String(err.message))) break;
        }
      }
      if (lastErr) {
        // Never leave the merchant empty-handed on network/key hiccup: fall back to deterministic local invoice analyzer unless explicitly blocked by quota/suspension
        if (lastErr.status === 403) throw lastErr;
        out = localAnswer(q);
        out.text += '\n\n*(تحليل فوري مباشر من فواتيرك الحالية)*';
      }
    }
    if (mine !== S.CHAT) return;
    mine.push({ role: 'assistant', content: out.text || '…', actions: Array.isArray(out.actions) ? out.actions : [] });
    if (!isPro()) consumeProTrial(AI_NAME);
    if (!S.DEMO) await saveChat(mine);
  } catch (x) {
    mine.pop();
    S.LAST_Q = q;
    const m = String(x.message || x);
    open_(`<p class="overdue">${esc(m)}</p><p class="mt-2"><button class="p" onclick="retryAsk()">إعادة المحاولة</button></p>`);
  } finally {
    S.WAIT = false;
    S.WAIT_MSG = '';
    if (S.tab === 5) window.render();
  }
}

/* ---------- Executing proposed actions ---------- */
function findClientIdx(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return -1;
  let i = S.C.findIndex(c => c[0].toLowerCase() === n);
  if (i < 0) i = S.C.findIndex(c => c[0].toLowerCase().includes(n) || n.includes(c[0].toLowerCase()));
  return i;
}

function markDone(mi, ai) {
  const a = S.CHAT[mi]?.actions?.[ai];
  if (a) a.done = true;
  if (!S.DEMO && S.CHATID) saveChat(S.CHAT).catch(() => {});
}

async function createInvoiceAction(a) {
  const ci = findClientIdx(a.client);
  if (ci < 0) throw new Error(`العميل «${a.client}» غير موجود. أضفه من تبويب العملاء أولًا ثم أعد الطلب.`);
  const lines = a.items.map(it => {
    const svc = S.P.find(p => p.name && (it.description.includes(p.name) || p.name.includes(it.description)));
    return {
      service_id: svc?.id || S.P[0]?.id || null,
      description: it.description + (it.qty > 1 ? ` (×${it.qty})` : ''),
      price: Math.round(it.unit_price * it.qty * 100) / 100
    };
  });
  const total = lines.reduce((s, l) => s + l.price, 0);
  const dueDate = day(a.due_days ?? 7);
  const draft = a.status === 'draft';
  const initPay = a.status === 'paid' ? total : 0;

  if (S.DEMO) {
    const n = 'RW-' + (Math.max(100, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);
    S.V.push({
      id: 'v-' + Date.now(), n, c: ci, p: 0, desc: lines[0].description,
      items: lines.map((l, i) => ({ id: 'i-' + Date.now() + i, service_id: l.service_id, description: l.description, unit_price: l.price })),
      t: total, due: dueDate, created_at: day(0), draft,
      pay: initPay ? [{ id: 'pay-' + Date.now(), a: initPay, m: 'cash', d: day(0), r: '' }] : []
    });
    return n;
  }

  let dbMax = 0;
  try {
    const latest = await S.db.from('invoices').select('number').order('number', { ascending: false }).limit(1);
    dbMax = latest.data?.[0] ? +String(latest.data[0].number).slice(3) || 0 : 0;
  } catch (_) {}
  const n = 'RW-' + (Math.max(100, dbMax, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);
  const inv = ok(await S.db.from('invoices').insert({ workspace_id: S.WS, client_id: S.C[ci][4], number: n, due_date: dueDate }).select().single());
  const r = await S.db.from('invoice_items').insert(lines.map(l => ({
    workspace_id: S.WS, invoice_id: inv.id, service_id: l.service_id, description: l.description, unit_price: l.price
  })));
  if (r.error) {
    await S.db.from('invoices').delete().eq('id', inv.id);
    throw r.error;
  }
  if (!draft) ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', inv.id));
  if (initPay > 0) {
    ok(await S.db.from('payments').insert({ workspace_id: S.WS, invoice_id: inv.id, amount: initPay, method: 'cash', reference: '', paid_at: day(0) }));
  }
  return n;
}

export async function runAgentAction(mi, ai) {
  const a = S.CHAT[mi]?.actions?.[ai];
  if (!a || a.done || S.busy) return;
  try {
    if (a.type === 'sort_invoices') {
      S.invSort = a.by || 'due_soon';
      markDone(mi, ai);
      toast(`تم ترتيب الفواتير: ${SORT_AR[S.invSort] || S.invSort} ✓`);
      window.go(1);
      return;
    }
    if (a.type === 'filter') {
      S.flt = a.status;
      markDone(mi, ai);
      window.go(1);
      return;
    }
    if (a.type === 'open_invoice') {
      if (!get(a.invoice)) return toast('الفاتورة غير موجودة');
      markDone(mi, ai);
      window.go(1);
      window.show(a.invoice);
      return;
    }
    if (a.type === 'issue_draft') {
      const v = get(a.invoice);
      if (!v) return toast('الفاتورة غير موجودة');
      if (!v.draft) return toast('هذه الفاتورة معتمدة بالفعل');
      await run(async () => {
        if (S.DEMO) {
          v.draft = false;
        } else {
          ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', v.id));
        }
      }, `تم اعتماد الفاتورة ${v.n} ✓`);
      markDone(mi, ai);
      window.render();
      return;
    }
    if (a.type === 'remind') {
      const v = get(a.invoice);
      if (!v) return toast('الفاتورة غير موجودة');
      if (rem(v) <= 0) return toast('هذه الفاتورة مسددة بالكامل');
      const phone = clientWa(v.c);
      if (!phone) return toast('لا يوجد رقم واتساب لهذا العميل');
      const msg = `السلام عليكم ${clientName(v.c)}، تذكير ودي من ${S.BIZ}: المتبقي من الفاتورة ${v.n} هو ${f(rem(v))} واستحقاقها ${v.due}. شكرًا لتعاونكم!`;
      markDone(mi, ai);
      window.render();
      window.open(wa(phone, msg), '_blank', 'noopener');
      return;
    }
    if (a.type === 'record_payment') {
      const v = get(a.invoice);
      if (!v) return toast('الفاتورة غير موجودة');
      if (v.draft) return toast('هذه مسودة، اعتمدها أولًا');
      const left = rem(v);
      if (!(a.amount > 0) || a.amount > left) return toast(`المبلغ غير صحيح. المتبقي على ${v.n}: ${f(left)}`);
      await run(async () => {
        if (S.DEMO) {
          v.pay.push({ id: 'pay-' + Date.now(), a: a.amount, m: a.method, d: day(0), r: '' });
        } else {
          ok(await S.db.from('payments').insert({ workspace_id: S.WS, invoice_id: v.id, amount: a.amount, method: a.method, reference: '', paid_at: day(0) }));
        }
      }, 'تم تسجيل الدفعة ✓');
      markDone(mi, ai);
      window.render();
      return;
    }
    if (a.type === 'create_invoice') {
      let made = '';
      await run(async () => { made = await createInvoiceAction(a); }, 'تم إنشاء الفاتورة ✓');
      if (made) {
        markDone(mi, ai);
        window.render();
      }
    }
  } catch (e) {
    fail(e);
  }
}

/* ---------- History ---------- */
export async function history_() {
  try {
    S.HIST = ok(await S.db.from('ai_chats').select('*').eq('workspace_id', S.WS).order('updated_at', { ascending: false }).limit(30));
    open_(`
      <h2>المحادثات السابقة</h2>
      ${S.HIST.map((h, i) => `
        <div class="row card item">
          <button style="border:0;background:none;text-align:start;flex:1" onclick="openChat(${i})">
            <strong>${esc(h.title || 'محادثة')}</strong><br>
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
  S.CHAT = Array.isArray(h.messages) ? h.messages.filter(m => !String(m.content || '').includes('"identity"')) : [];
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
  S.CHATID = null;
  S.LAST_Q = '';
  window.render();
}
