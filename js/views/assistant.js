import { S, isPro, run, get, rem, paid, st, pn, clientName, clientWa, due as clientDue } from '../state.js';
import { isOfflineNow } from '../offline.js';
import { esc, f, M, day, wa, open_, ok, fail, toast, sum, apiUrl, formatChatHTML } from '../utils.js';
import { t, tr, statusLabel, payMethodLabel } from '../i18n.js';
import { LIMITS, proTrialLeft, proTrialLabel, hasProTrial, consumeProTrial, getTrialStatus } from '../plans.js';

function getChips() {
  return [
    tr('رتّب لي الفواتير حسب الأولوية والديون', 'Trie mes factures par priorité et dettes', 'Sort my invoices by priority and debt'),
    tr('ما هي الفواتير المتأخرة الآن؟', 'Quelles factures sont en retard ?', 'Which invoices are overdue right now?'),
    tr('من أكثر عميل عليه مبالغ متبقية؟', 'Quel client a le plus gros solde dû ?', 'Which client owes the most?'),
    tr('لخّص لي وضع الفواتير والدفعات', 'Résume mes factures et encaissements', 'Summarize my invoices and collections')
  ];
}

function sortLabel(by) {
  const map = {
    due_soon: t('sort_due_soon'),
    highest_rem: t('sort_highest_rem'),
    highest_total: t('sort_highest_total'),
    status: t('sort_status'),
    newest: t('sort_newest')
  };
  return map[by] || by;
}
function aiName() { return t('nav_assistant'); }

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
  const line = v => `• **${v.n}** — ${clientName(v.c)} — ${t('remaining_lbl')} **${f(rem(v))}** (${statusLabel(st(v))} · ${v.due})`;

  // 1. Specific invoice number (RW-101)
  const invMatch = text.match(/RW-\d+/i);
  if (invMatch) {
    const v = get(invMatch[0].toUpperCase());
    if (!v) return { text: tr(`لم أجد فاتورة برقم **${invMatch[0].toUpperCase()}**.`, `Facture **${invMatch[0].toUpperCase()}** introuvable.`, `Invoice **${invMatch[0].toUpperCase()}** not found.`), actions: [] };
    const r = rem(v);
    const acts = [{ type: 'open_invoice', invoice: v.n }];
    if (v.draft) acts.push({ type: 'issue_draft', invoice: v.n });
    else if (r > 0) acts.push({ type: 'remind', invoice: v.n });
    return {
      text: `${tr('تفاصيل الفاتورة', 'Détails de la facture', 'Invoice details')} **${v.n}**:\n• ${t('client_name_lbl')}: ${clientName(v.c)}\n• ${pn(v)}\n• ${t('total_lbl')}: **${f(v.t)}** · ${t('paid_lbl')}: ${f(paid(v))} · ${t('remaining_lbl')}: **${f(r)}**\n• ${statusLabel(st(v))} · ${v.due}`,
      actions: acts
    };
  }

  // 2. Specific client name mentioned
  const matchedClientIdx = S.C.findIndex(c => c[0] && c[0].length >= 3 && text.toLowerCase().includes(c[0].toLowerCase()));
  if (matchedClientIdx >= 0) {
    const cName = S.C[matchedClientIdx][0];
    const cInvs = S.V.filter(v => v.c === matchedClientIdx);
    const owed = clientDue(matchedClientIdx);
    const openC = cInvs.filter(v => !v.draft && rem(v) > 0);
    return {
      text: tr(
        `وضع فواتير العميل **${cName}**:\n• عدد الفواتير: ${cInvs.length}\n• إجمالي المتبقي عليه: **${f(owed)}**\n${cInvs.slice(-5).map(line).join('\n') || 'لا توجد فواتير مسجلة.'}`,
        `Factures du client **${cName}** :\n• Nombre de factures : ${cInvs.length}\n• Reste dû total : **${f(owed)}**\n${cInvs.slice(-5).map(line).join('\n') || 'Aucune facture enregistrée.'}`,
        `Invoices for **${cName}**:\n• Total invoices: ${cInvs.length}\n• Total remaining: **${f(owed)}**\n${cInvs.slice(-5).map(line).join('\n') || 'No invoices recorded.'}`
      ),
      actions: openC.slice(0, 2).map(v => ({ type: 'remind', invoice: v.n }))
    };
  }

  // 3. Overdue invoices
  if (/متأخر|retard|overdue|late/i.test(text)) {
    return {
      text: overdue.length
        ? `${tr(`الفواتير المتأخرة (${overdue.length})`, `Factures en retard (${overdue.length})`, `Overdue invoices (${overdue.length})`)}:\n${overdue.map(line).join('\n')}`
        : tr('ممتاز! لا توجد أي فواتير متأخرة حاليًا 🎉', 'Excellent ! Aucune facture en retard actuellement 🎉', 'Great! No overdue invoices right now 🎉'),
      actions: overdue.length
        ? [{ type: 'filter', status: 'overdue' }, { type: 'sort_invoices', by: 'due_soon' }, ...overdue.slice(0, 2).map(v => ({ type: 'remind', invoice: v.n }))]
        : []
    };
  }

  // 4. Draft invoices
  if (/مسود|brouillon|draft/i.test(text)) {
    return {
      text: drafts.length
        ? `${tr(`المسودات غير المؤكدة (${drafts.length})`, `Brouillons non validés (${drafts.length})`, `Unconfirmed drafts (${drafts.length})`)}:\n${drafts.map(v => `• **${v.n}** — ${clientName(v.c)} — ${f(v.t)}`).join('\n')}`
        : tr('لا توجد مسودات غير مؤكدة حاليًا.', 'Aucun brouillon en attente.', 'No pending drafts right now.'),
      actions: drafts.length
        ? [{ type: 'filter', status: 'draft' }, ...drafts.slice(0, 2).map(v => ({ type: 'issue_draft', invoice: v.n }))]
        : []
    };
  }

  // 5. Top debtors
  if (/أكثر|أكبر|ديون|عليه|مديون|dette|doit|owe|debt/i.test(text)) {
    const byClient = S.C.map((c, i) => ({ name: c[0], owed: clientDue(i) })).filter(x => x.owed > 0).sort((a, b) => b.owed - a.owed);
    return {
      text: byClient.length
        ? `${tr('العملاء حسب أعلى دين متبقٍ', 'Clients par dette restante', 'Clients by highest balance')}:\n${byClient.slice(0, 5).map((x, idx) => `${idx + 1}. **${x.name}**: ${f(x.owed)}`).join('\n')}`
        : tr('لا توجد ديون متبقية على أي عميل حاليًا ✓', 'Aucune dette restante actuellement ✓', 'No remaining client debts right now ✓'),
      actions: byClient.length ? [{ type: 'sort_invoices', by: 'highest_rem' }] : []
    };
  }

  // 6. Organize / sort / priorities
  if (/رتب|رتّب|نظم|نظّم|أولوي|تحصيل|تخليص|تنظيم|trie|priorit|sort|organi/i.test(text)) {
    const sorted = open.slice().sort((a, b) => (a.due < b.due ? -1 : 1)).slice(0, 5);
    return {
      text: sorted.length
        ? tr(
            `رتّبت لك أولويات التخليص (الأقرب والأكثر تأخرًا أولًا):\n${sorted.map((v, i) => `${i + 1}. ${line(v).slice(2)}`).join('\n')}\n\nاضغط «رتّب الآن» أدناه لتطبيق الترتيب مباشرة في شاشة الفواتير.`,
            `Priorités de recouvrement triées (les plus urgentes d’abord) :\n${sorted.map((v, i) => `${i + 1}. ${line(v).slice(2)}`).join('\n')}\n\nCliquez sur « Trier » ci-dessous pour appliquer ce tri.`,
            `Collection priorities sorted (most urgent first):\n${sorted.map((v, i) => `${i + 1}. ${line(v).slice(2)}`).join('\n')}\n\nClick "Sort now" below to apply in Invoices.`
          )
        : tr('كل فواتيرك مسددة ومرتّبة حاليًا ✓', 'Toutes vos factures sont réglées et organisées ✓', 'All your invoices are paid and organized ✓'),
      actions: sorted.length
        ? [{ type: 'sort_invoices', by: 'status' }, { type: 'sort_invoices', by: 'due_soon' }, ...sorted.slice(0, 1).map(v => ({ type: 'remind', invoice: v.n }))]
        : [{ type: 'sort_invoices', by: 'newest' }]
    };
  }

  // 7. General summary
  return {
    text: tr(
      `ملخص فواتير **${S.BIZ}**:\n• إجمالي الفواتير: **${S.V.length}** (${drafts.length} مسودة)\n• إجمالي المدفوع: **${f(totalCollected)}**\n• المتبقي (دين): **${f(totalDue)}** (${open.length} فواتير)\n• المتأخرة: **${overdue.length}**`,
      `Résumé des factures — **${S.BIZ}** :\n• Total factures : **${S.V.length}** (${drafts.length} brouillons)\n• Total encaissé : **${f(totalCollected)}**\n• Reste à encaisser : **${f(totalDue)}** (${open.length} factures)\n• En retard : **${overdue.length}**`,
      `Invoice summary — **${S.BIZ}**:\n• Total invoices: **${S.V.length}** (${drafts.length} drafts)\n• Total collected: **${f(totalCollected)}**\n• Remaining unpaid: **${f(totalDue)}** (${open.length} invoices)\n• Overdue: **${overdue.length}**`
    ),
    actions: open.length
      ? [{ type: 'sort_invoices', by: 'status' }, { type: 'filter', status: overdue.length ? 'overdue' : 'unpaid' }]
      : [{ type: 'filter', status: 'all' }]
  };
}

/* ---------- Chat persistence (ai_chats table) ---------- */
export async function loadAssistant() {
  if (S.DEMO || S.CHATLOADED || isOfflineNow() || S.OFFLINE) return;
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
  if (r.error) toast(tr('تعذّر حفظ المحادثة', 'Impossible d’enregistrer la conversation', 'Could not save chat'));
}

/* ---------- Action rendering ---------- */
function actionLabel(a) {
  switch (a.type) {
    case 'sort_invoices':
      return `🗂️ ${tr('ترتيب الفواتير', 'Trier les factures', 'Sort invoices')}: <b>${esc(sortLabel(a.by))}</b>`;
    case 'filter':
      return `🔎 ${tr('تصفية الفواتير', 'Filtrer les factures', 'Filter invoices')}: <b>${esc(a.status === 'all' ? t('filter_all') : statusLabel(a.status))}</b>`;
    case 'create_invoice': {
      const tot = a.items.reduce((s, i) => s + i.unit_price * i.qty, 0);
      return `🧾 ${tr('إنشاء فاتورة لـ', 'Créer une facture pour', 'Create invoice for')} <b>${esc(a.client)}</b> — ${f(tot)}`;
    }
    case 'record_payment':
      return `💵 ${tr('تسجيل دفع', 'Enregistrer un paiement', 'Record payment')} ${f(a.amount)} — <b>${esc(a.invoice)}</b> (${esc(payMethodLabel(a.method))})`;
    case 'issue_draft':
      return `✅ ${tr('تأكيد المسودة', 'Valider le brouillon', 'Confirm draft')} <b>${esc(a.invoice)}</b>`;
    case 'open_invoice':
      return `📄 ${tr('فتح الفاتورة', 'Ouvrir la facture', 'Open invoice')} <b>${esc(a.invoice)}</b>`;
    case 'remind':
      return `🔔 ${tr('تذكير واتساب للفاتورة', 'Rappel WhatsApp pour', 'WhatsApp reminder for')} <b>${esc(a.invoice)}</b>`;
    default:
      return esc(a.type);
  }
}

function actionBtnText(a) {
  switch (a.type) {
    case 'sort_invoices': return tr('رتّب الآن', 'Trier', 'Sort now');
    case 'filter': return tr('اعرضها', 'Afficher', 'Show');
    case 'create_invoice': return tr('أنشئ الفاتورة', 'Créer', 'Create');
    case 'record_payment': return tr('سجّل الدفعة', 'Encaisser', 'Record');
    case 'issue_draft': return t('btn_issue');
    case 'open_invoice': return tr('افتحها', 'Ouvrir', 'Open');
    case 'remind': return tr('تذكير واتساب', 'Rappel WhatsApp', 'WhatsApp Reminder');
    default: return tr('موافق', 'OK', 'OK');
  }
}

function actionsHTML(m, mi) {
  if (!Array.isArray(m.actions) || !m.actions.length) return '';
  return `<div class="ag-actions">${m.actions.map((a, ai) => `
    <div class="ag-action ${a.done ? 'done' : ''}">
      <span>${actionLabel(a)}</span>
      ${a.done
        ? `<em class="paid">${tr('تم ✓', 'Fait ✓', 'Done ✓')}</em>`
        : `<button type="button" class="sm acc" onclick="runAgentAction(${mi},${ai})">${actionBtnText(a)}</button>`}
    </div>`).join('')}</div>`;
}

/* ---------- Main View ---------- */
export function assistantView() {
  const trSt = getTrialStatus();
  const isTrial = !isPro() && hasProTrial();
  const blocked = !isPro() && !isTrial;
  const live = S.V.filter(v => !v.draft);
  const totRem = sum(live.map(rem));
  const overdueCnt = live.filter(v => st(v) === 'overdue').length;
  const draftCnt = S.V.filter(v => v.draft).length;
  const name = aiName();

  const h = `
    <section class="app-hero" style="margin-bottom:14px">
      <div>
        <span class="pro-pill lg">${isPro() ? 'PRO' : isTrial ? `${t('trial_banner_cta')} · ${esc(proTrialLabel())}` : 'PRO'}</span>
        <h2 style="margin-top:8px">${esc(name)}</h2>
        <p>${tr('ينظّم ويرتّب فواتيرك داخل التطبيق، يكشف المتأخرات والديون، ويجيب عن أي سؤال يخص فواتيرك وعملائك فورًا.', 'Organise vos factures, détecte les retards et répond instantanément à toute question sur vos clients.', 'Organizes your invoices, spots overdue balances, and answers any question about your clients instantly.')}</p>
        ${blocked ? `<button class="acc" onclick="showUpgrade('${esc(name)}')">${tr('افتح مساعد الفواتير في PRO', 'Débloquer avec PRO', 'Unlock with PRO')}</button>` : ''}
      </div>
      <div class="hero-art-stage" style="display:flex;justify-content:center">
        <div class="tile-3d" style="width:128px;height:128px;border-radius:30px;padding:10px">
          <img src="assets/ico-invoice.jpg" alt="${esc(name)}">
        </div>
      </div>
    </section>
  `;

  if (blocked) {
    return h + `
      <div class="card mt-2" style="text-align:center">
        <strong>${trSt.isStarter
          ? tr('باقة التاجر (600 أوقية) لا تشمل مساعد الفواتير بالذكاء الاصطناعي', 'Le Forfait Commerçant (600 MRU) n’inclut pas l’assistant IA', 'Merchant Plan (600 MRU) does not include the AI Invoice Assistant')
          : tr('انتهى الشهر المجاني تلقائياً بدون أي خصم', 'Mois gratuit terminé sans frais', 'Free month ended with zero charges')}</strong>
        <p class="mut">${trSt.isStarter
          ? tr('كل فواتيرك وعملائك ومنتجاتك وتقاريرك غير محدودة ✓. للترقية لمزايا الذكاء الاصطناعي اختر باقة Pro (1,100 أوقية/شهر).', 'Vos factures, clients, produits et rapports sont illimités ✓. Passez à Pro (1,100 MRU/mois) pour activer l’IA.', 'Your invoices, clients, products & reports are unlimited ✓. Upgrade to Pro (1,100 MRU/mo) to unlock AI.')
          : tr('اشترك في Pro للمتابعة.', 'Passez à Pro pour continuer.', 'Upgrade to Pro to continue.')}</p>
        <button class="acc" onclick="proSubscribeModal('monthly','pro')">${t('pay_in_app_btn')}</button>
      </div>
    `;
  }

  return `
    ${h}
    ${isTrial ? `
      <div class="trial-pill-bar mb-1">
        <div class="row" style="gap:8px">
          <span><strong>${t('trial_banner_cta')}:</strong> ${esc(proTrialLabel())}</span>
          <button type="button" class="sm acc" onclick="plans()">PRO</button>
        </div>
      </div>` : ''}

    <div class="inv-strip mb-1">
      <div class="inv-strip-box"><span>${t('nav_invoices')}</span><strong>${S.V.length}</strong></div>
      <div class="inv-strip-box"><span>${t('remaining_lbl')}</span><strong class="${totRem > 0 ? 'overdue' : 'paid'}">${f(totRem)}</strong></div>
      <div class="inv-strip-box"><span>${t('filter_overdue')} / ${t('filter_draft')}</span><strong>${overdueCnt} / ${draftCnt}</strong></div>
    </div>

    <div id="agChat">
    ${S.CHAT.length
      ? S.CHAT.map((m, i) => {
          const isMe = m.role === 'user';
          const text = String(m.show ?? m.content ?? '');
          return `
            <div class="msg ${isMe ? 'me' : ''}">
              ${isMe ? `<div class="msg-txt">${esc(text)}</div>` : formatChatHTML(text)}
              ${!isMe ? `${actionsHTML(m, i)}<div class="msg-actions"><button type="button" class="msg-copy" onclick="copyAgentMsg(${i})">${tr('نسخ', 'Copier', 'Copy')}</button></div>` : ''}
            </div>`;
        }).join('')
      : `<div class="msg">${tr(`أهلًا 👋 أنا <strong>${name}</strong>. اسألني أي شيء عن فواتيرك وعملائك.`, `Bonjour 👋 Je suis <strong>${name}</strong>. Posez-moi toute question sur vos factures et clients.`, `Hi 👋 I’m <strong>${name}</strong>. Ask me anything about your invoices and clients.`)}</div>`}
    ${S.WAIT ? `<div class="msg msg-wait">${esc(S.WAIT_MSG || tr('جارٍ تحليل فواتيرك…', 'Analyse de vos factures…', 'Analyzing your invoices…'))}</div>` : ''}
    </div>

    <div class="chips">${getChips().map((c, i) => `<button type="button" onclick="chip(${i})">${esc(c)}</button>`).join('')}</div>
    <form onsubmit="ask(event)" class="studio-form">
      <textarea id="agentQ" name="q" rows="2" required maxlength="1500" placeholder="${esc(tr('مثال: رتّب الفواتير حسب المتأخر، أو كم المتبقي على فاتورة RW-101؟', 'Ex : Quelles factures sont en retard ? Ou reste dû sur RW-101 ?', 'e.g. Which invoices are overdue? Or remaining on RW-101?'))}">${esc(S.LAST_Q || '')}</textarea>
      <div class="row-start mt-2">
        <button class="p" ${S.WAIT ? 'disabled' : ''}>${tr('إرسال', 'Envoyer', 'Send')}</button>
        <button type="button" onclick="newChat()">${tr('محادثة جديدة', 'Nouvelle discussion', 'New chat')}</button>
        ${!S.DEMO ? `<button type="button" onclick="history_()">${tr('السجل', 'Historique', 'History')}</button>` : ''}
      </div>
    </form>
  `;
}

export function chip(i) {
  const inp = document.querySelector('[name=q]');
  const list = getChips();
  if (inp && list[i]) {
    inp.value = list[i];
    inp.focus();
  }
}

export function copyAgentMsg(idx) {
  const m = S.CHAT[idx];
  if (!m) return;
  const txt = String(m.show ?? m.content ?? '').trim();
  navigator.clipboard?.writeText(txt)
    .then(() => toast(tr('تم نسخ النص ✓', 'Copié ✓', 'Copied ✓')))
    .catch(() => toast(tr('تعذر النسخ', 'Copie impossible', 'Copy failed')));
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
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 32000);
  let resp;
  try {
    resp = await fetch(apiUrl('/api/invoice-agent'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({ workspace_id: S.WS, messages: history, context: buildContext() }),
      signal: ctrl.signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const te = new Error(tr('انتهت مهلة مساعد الفواتير — حاول مجددًا.', 'Délai dépassé — réessayez.', 'Request timed out — please retry.'));
      te.status = 504;
      throw te;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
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
  const offlineNow = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  if (!isPro() && proTrialLeft() <= 0) {
    window.render();
    return open_(`<p class="overdue">${tr('انتهى الشهر المجاني تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة.', 'Mois gratuit terminé sans frais. Passez à Pro pour continuer.', 'Free month ended with zero charges. Upgrade to Pro to continue.')}</p><p class="mt-2"><button class="acc" onclick="dlg.close();proSubscribeModal('monthly')">${t('pay_in_app_btn')}</button></p>`);
  }
  if (isPro() && !S.DEMO && !offlineNow && await monthMsgCount() >= 100) {
    return open_(`<p class="overdue">${tr('وصلت إلى حد 100 رسالة للمساعد هذا الشهر. يتجدد الحد بداية الشهر القادم.', 'Limite de 100 messages atteinte ce mois-ci. Elle se renouvelle le mois prochain.', 'Reached 100 assistant messages this month. Resets next month.')}</p>`);
  }

  const mine = S.CHAT;
  mine.push({ role: 'user', content: q });
  S.LAST_Q = '';
  S.WAIT = true;
  const startTs = Date.now();
  const baseWait = tr('جارٍ تحليل فواتيرك…', 'Analyse de vos factures…', 'Analyzing your invoices…');
  S.WAIT_MSG = baseWait;
  window.render();

  const waitTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - startTs) / 1000);
    S.WAIT_MSG = sec >= 8
      ? tr(`يوجد ضغط بسيط — جارٍ إتمام الرد… (${sec} ثانية)`, `Forte demande — finalisation… (${sec}s)`, `High load — finishing reply… (${sec}s)`)
      : `${baseWait} (${sec}s)`;
    const el = document.querySelector('#chat .msg-wait');
    if (el) el.textContent = S.WAIT_MSG;
  }, 1000);

  const isBusy = m => /مزدحمة|429|503|504|busy|rate|quota|overloaded|resource_exhausted|too many|timeout/i.test(m);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  try {
    let out;
    if (S.DEMO || offlineNow) {
      await sleep(180);
      out = localAnswer(q);
      if (offlineNow) {
        out.text += `\n\n*(${tr('📡 وضع بدون إنترنت — تحليل محلي فوري لفواتيرك الحالية', '📡 Mode hors ligne — analyse locale immédiate de vos factures', '📡 Offline mode — instant local analysis of your invoices')})*`;
      }
    } else {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) {
          S.WAIT_MSG = tr('جارٍ إكمال الرد تلقائيًا…', 'Finalisation de la réponse…', 'Completing reply…');
          if (S.tab === 5) window.render();
          await sleep(1500);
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
        out.text += `\n\n*(${tr('تحليل فوري مباشر من فواتيرك الحالية', 'Analyse locale directe de vos factures', 'Direct local analysis of your invoices')})*`;
      }
    }
    if (mine !== S.CHAT) return;
    mine.push({ role: 'assistant', content: out.text || '…', actions: Array.isArray(out.actions) ? out.actions : [] });
    if (!isPro()) consumeProTrial(aiName());
    if (!S.DEMO && !offlineNow) await saveChat(mine);
  } catch (x) {
    mine.pop();
    S.LAST_Q = q;
    const m = String(x.message || x);
    open_(`<p class="overdue">${esc(m)}</p><p class="mt-2"><button class="p" onclick="retryAsk()">${tr('إعادة المحاولة', 'Réessayer', 'Retry')}</button></p>`);
  } finally {
    clearInterval(waitTimer);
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
  if (ci < 0) throw new Error(tr(`العميل «${a.client}» غير موجود. أضفه من تبويب العملاء أولًا ثم أعد الطلب.`, `Client « ${a.client} » introuvable. Ajoutez-le d’abord dans Clients.`, `Client "${a.client}" not found. Add them in Clients first.`));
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
      toast(`${tr('تم ترتيب الفواتير', 'Factures triées', 'Invoices sorted')}: ${sortLabel(S.invSort)} ✓`);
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
      if (!get(a.invoice)) return toast(tr('الفاتورة غير موجودة', 'Facture introuvable', 'Invoice not found'));
      markDone(mi, ai);
      window.go(1);
      window.show(a.invoice);
      return;
    }
    if (a.type === 'issue_draft') {
      const v = get(a.invoice);
      if (!v) return toast(tr('الفاتورة غير موجودة', 'Facture introuvable', 'Invoice not found'));
      if (!v.draft) return toast(tr('هذه الفاتورة مؤكدة بالفعل', 'Déjà validée', 'Already confirmed'));
      await run(async () => {
        if (S.DEMO) {
          v.draft = false;
        } else {
          ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', v.id));
        }
      }, `${tr('تم تأكيد الفاتورة', 'Facture validée', 'Invoice confirmed')} ${v.n} ✓`);
      markDone(mi, ai);
      window.render();
      return;
    }
    if (a.type === 'remind') {
      const v = get(a.invoice);
      if (!v) return toast(tr('الفاتورة غير موجودة', 'Facture introuvable', 'Invoice not found'));
      if (rem(v) <= 0) return toast(tr('هذه الفاتورة مسددة بالكامل', 'Déjà réglée', 'Already paid'));
      const phone = clientWa(v.c);
      if (!phone) return toast(tr('لا يوجد رقم واتساب لهذا العميل', 'Aucun numéro WhatsApp', 'No WhatsApp number'));
      const msg = tr(
        `السلام عليكم ${clientName(v.c)}، تذكير ودي من ${S.BIZ}: المتبقي من الفاتورة ${v.n} هو ${f(rem(v))} واستحقاقها ${v.due}. شكرًا لتعاونكم!`,
        `Bonjour ${clientName(v.c)}, rappel aimable de ${S.BIZ} : reste dû sur la facture ${v.n} = ${f(rem(v))} (échéance ${v.due}). Merci !`,
        `Hello ${clientName(v.c)}, friendly reminder from ${S.BIZ}: remaining balance on invoice ${v.n} is ${f(rem(v))} (due ${v.due}). Thank you!`
      );
      markDone(mi, ai);
      window.render();
      window.open(wa(phone, msg), '_blank', 'noopener');
      return;
    }
    if (a.type === 'record_payment') {
      const v = get(a.invoice);
      if (!v) return toast(tr('الفاتورة غير موجودة', 'Facture introuvable', 'Invoice not found'));
      if (v.draft) return toast(tr('هذه مسودة، اعتمدها أولًا', 'Validez d’abord ce brouillon', 'Issue draft first'));
      const left = rem(v);
      if (!(a.amount > 0) || a.amount > left) return toast(`${t('remaining_lbl')} ${v.n}: ${f(left)}`);
      await run(async () => {
        if (S.DEMO) {
          v.pay.push({ id: 'pay-' + Date.now(), a: a.amount, m: a.method, d: day(0), r: '' });
        } else {
          ok(await S.db.from('payments').insert({ workspace_id: S.WS, invoice_id: v.id, amount: a.amount, method: a.method, reference: '', paid_at: day(0) }));
        }
      }, tr('تم تسجيل الدفعة ✓', 'Paiement enregistré ✓', 'Payment recorded ✓'));
      markDone(mi, ai);
      window.render();
      return;
    }
    if (a.type === 'create_invoice') {
      let made = '';
      await run(async () => { made = await createInvoiceAction(a); }, tr('تم إنشاء الفاتورة ✓', 'Facture créée ✓', 'Invoice created ✓'));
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
      <h2>${tr('المحادثات السابقة', 'Historique', 'Chat History')}</h2>
      ${S.HIST.map((h, i) => `
        <div class="row card item">
          <button style="border:0;background:none;text-align:start;flex:1" onclick="openChat(${i})">
            <strong>${esc(h.title || tr('محادثة', 'Discussion', 'Chat'))}</strong><br>
            <span class="mut">${h.updated_at.slice(0, 10)}</span>
          </button>
          <button class="sm danger" onclick="delChat(${i},this)">${t('btn_delete')}</button>
        </div>
      `).join('') || `<p class="mut">${tr('لا توجد محادثات بعد.', 'Aucune conversation.', 'No chats yet.')}</p>`}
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
    b.textContent = tr('تأكيد الحذف', 'Confirmer', 'Confirm');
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
