import { S, isPro, clientName, clientWa, rem, st, due, payLines, getOwnerName, getBrandIdentity, avatarBadgeHTML } from '../state.js';
import { esc, f, day, ym, wa, sum, open_ } from '../utils.js';
import { t, tr, getLang, payMethodLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { invCard } from './invoices.js';
import { pendingWaAlertHTML } from './whatsapp.js';

function daysOverdue(dueStr) {
  const diff = Math.floor((new Date(day(0)) - new Date(dueStr)) / 86400000);
  return Math.max(1, diff);
}

function daysOverdueText(dueStr) {
  const d = daysOverdue(dueStr);
  const ar = d === 1 ? 'يوم واحد' : d === 2 ? 'يومان' : (d >= 3 && d <= 10 ? `${d} أيام` : `${d} يوم`);
  return tr(ar, `${d}j`, `${d}d`);
}

function clientWord(n) {
  const lang = getLang();
  if (lang === 'ar') return (n === 1 || n >= 11) ? t('client_singular') : t('clients_plural');
  return n === 1 ? t('client_singular') : t('clients_plural');
}

export function calcDailyCashbox(targetDate = day(0)) {
  const live = S.V.filter(v => !v.draft);
  const todayPays = live.flatMap(v => v.pay).filter(p => String(p.d || '').startsWith(targetDate));
  const cash = sum(todayPays.filter(p => p.m === 'cash').map(p => p.a));
  const bankily = sum(todayPays.filter(p => p.m === 'bankily').map(p => p.a));
  const sedad = sum(todayPays.filter(p => p.m === 'sedad').map(p => p.a));
  const masrvi = sum(todayPays.filter(p => p.m === 'masrvi').map(p => p.a));
  const totalIn = sum(todayPays.map(p => p.a));
  const todayExp = sum((S.EX || []).filter(x => String(x.spent_on || '').startsWith(targetDate)).map(x => Number(x.amount || 0)));
  const net = totalIn - todayExp;
  return { date: targetDate, cash, bankily, sedad, masrvi, totalIn, todayExp, net, count: todayPays.length };
}

export function dailyCashboxCardHTML(showExpBtn = false) {
  const cb = calcDailyCashbox();
  const waText = [
    `${t('daily_cashbox')} — ${S.BIZ} (${cb.date})`,
    `• ${t('today_cash')}: ${f(cb.cash)}`,
    `• Bankily: ${f(cb.bankily)}`,
    `• Sedad: ${f(cb.sedad)}`,
    `• Masrvi: ${f(cb.masrvi)}`,
    ...(cb.todayExp > 0 ? [`• ${t('expenses_lbl')}: -${f(cb.todayExp)}`] : []),
    `${t('daily_net')}: ${f(cb.net)}`
  ].join('\n');

  return `
    <div class="cashbox-card">
      <div class="row">
        <div class="row-start" style="gap:8px">
          <span class="set-ico acc">${ico('wallet', 18)}</span>
          <div>
            <strong style="font-family:'Cairo','Tajawal',sans-serif;font-size:15px;display:block;line-height:1.2">${t('daily_cashbox')}</strong>
            <span class="mut" style="font-size:12px"><bdi dir="ltr">${cb.date}</bdi></span>
          </div>
        </div>
        <div style="text-align:end">
          <small class="mut" style="display:block;font-size:11px">${t('daily_net')}</small>
          <strong class="fin-amt ${cb.net < 0 ? 'overdue' : ''}"><bdi>${f(cb.net)}</bdi></strong>
        </div>
      </div>

      <div class="cashbox-grid">
        <div class="cashbox-cell">
          <small>${t('today_cash')}</small>
          <span class="cashbox-val"><bdi>${f(cb.cash)}</bdi></span>
        </div>
        <div class="cashbox-cell">
          <small>Bankily</small>
          <span class="cashbox-val"><bdi>${f(cb.bankily)}</bdi></span>
        </div>
        <div class="cashbox-cell">
          <small>Sedad</small>
          <span class="cashbox-val"><bdi>${f(cb.sedad)}</bdi></span>
        </div>
        <div class="cashbox-cell">
          <small>Masrvi</small>
          <span class="cashbox-val"><bdi>${f(cb.masrvi)}</bdi></span>
        </div>
      </div>

      <div class="fin-foot">
        <span class="fin-foot-meta">
          ${cb.todayExp > 0 ? `${t('expenses_lbl')}: <strong class="overdue"><bdi dir="ltr">-${f(cb.todayExp)}</bdi></strong>` : `${t('collected_lbl')}: <strong style="color:var(--ink)"><bdi>${f(cb.totalIn)}</bdi></strong>`}
        </span>
        <div class="fin-foot-btns">
          <button type="button" class="sm" onclick="cashboxAuditModal()">${tr('جرد الدرج', 'Clôture caisse', 'Cash audit')}</button>
          ${showExpBtn ? `<button type="button" class="sm" onclick="expForm()">${t('new_expense')}</button>` : ''}
          <a class="btn sm p" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waText)}">
            ${ico('whatsapp', 15)}
            <span>${t('share_today_wa')}</span>
          </a>
        </div>
      </div>
    </div>
  `;
}

function cashFloatKey(dateStr) {
  return `rawaj_cash_float_${S.WS || 'demo'}_${dateStr}`;
}

export function cashboxAuditModal() {
  const cb = calcDailyCashbox();
  let savedFloat = 0;
  try { savedFloat = Number(localStorage.getItem(cashFloatKey(cb.date)) || 0) || 0; } catch (_) {}
  const expectedDrawer = Math.round((savedFloat + cb.cash - cb.todayExp) * 100) / 100;
  open_(`
    <h2>🧾 ${tr('جرد وإغلاق صندوق اليوم', 'Clôture & écart de caisse', 'Daily Cashbox Closing Audit')}</h2>
    <p class="mut" style="margin-top:0">${tr('قارن النقد الموجود فعليًا في الدرج مع المتوقع لاكتشاف أي عجز أو فائض فورًا.', 'Comparez les espèces comptées au montant attendu pour détecter tout écart.', 'Compare counted cash in the drawer against expected cash to spot any variance.')}</p>
    <div class="card" style="background:var(--surface-2);padding:12px;font-size:13.5px">
      <div class="row"><span>${t('today_cash')}</span><strong><bdi>${f(cb.cash)}</bdi></strong></div>
      <div class="row mt-1"><span>${t('expenses_lbl')}</span><strong class="overdue"><bdi dir="ltr">-${f(cb.todayExp)}</bdi></strong></div>
      <div class="row mt-1" style="padding-top:6px;border-top:1px solid var(--line)"><span>Bankily / Sedad / Masrvi</span><strong><bdi>${f(cb.bankily + cb.sedad + cb.masrvi)}</bdi></strong></div>
    </div>
    <div class="grid mt-2" style="margin-top:10px">
      <label style="margin:0">${tr('رصيد بداية اليوم (الفكة)', 'Fond de caisse initial', 'Opening float')}
        <input id="cbFloatInput" type="number" min="0" step="1" value="${savedFloat}" oninput="updateCashboxAudit()">
      </label>
      <label style="margin:0">${tr('المعدود فعليًا في الدرج', 'Espèces comptées', 'Actual cash counted')}
        <input id="cbCountedInput" type="number" min="0" step="1" placeholder="${expectedDrawer}" oninput="updateCashboxAudit()">
      </label>
    </div>
    <div id="cbAuditResult" class="card mt-2" style="padding:12px"></div>
    <a id="cbAuditWaBtn" class="btn p mt-2" style="width:100%" target="_blank" rel="noopener" href="#">
      ${ico('whatsapp', 16)}<span>${tr('مشاركة تقرير الجرد عبر واتساب', 'Partager la clôture sur WhatsApp', 'Share closing report via WhatsApp')}</span>
    </a>
  `);
  updateCashboxAudit();
}

export function updateCashboxAudit() {
  const cb = calcDailyCashbox();
  const floatVal = Math.max(0, Number(document.getElementById('cbFloatInput')?.value || 0) || 0);
  try { localStorage.setItem(cashFloatKey(cb.date), String(floatVal)); } catch (_) {}
  const countedRaw = document.getElementById('cbCountedInput')?.value;
  const hasCounted = countedRaw !== undefined && countedRaw !== '';
  const countedVal = hasCounted ? Math.max(0, Number(countedRaw) || 0) : null;
  const expected = Math.round((floatVal + cb.cash - cb.todayExp) * 100) / 100;
  const variance = hasCounted ? Math.round((countedVal - expected) * 100) / 100 : null;
  const varStatus = !hasCounted
    ? tr('أدخل المبلغ المعدود في الدرج لحساب الفرق', 'Saisissez le montant compté pour voir l’écart', 'Enter counted cash to see variance')
    : Math.abs(variance) < 0.01
      ? tr('مطابق تمامًا ✓ (لا يوجد عجز ولا فائض)', 'Caisse exacte ✓ (aucun écart)', 'Exact match ✓ (zero variance)')
      : variance > 0
        ? tr(`فائض في الدرج: +${f(variance)}`, `Excédent de caisse : +${f(variance)}`, `Cash surplus: +${f(variance)}`)
        : tr(`عجز في الدرج: -${f(Math.abs(variance))}`, `Manquant de caisse : -${f(Math.abs(variance))}`, `Cash shortage: -${f(Math.abs(variance))}`);
  const cls = !hasCounted ? 'mut' : Math.abs(variance) < 0.01 || variance > 0 ? 'paid' : 'overdue';

  const box = document.getElementById('cbAuditResult');
  if (box) {
    box.innerHTML = `
      <div class="row"><span>${tr('المتوقع في الدرج (نقدًا)', 'Attendu en caisse (espèces)', 'Expected cash in drawer')}</span><strong class="pri-val"><bdi>${f(expected)}</bdi></strong></div>
      ${hasCounted ? `<div class="row mt-1"><span>${tr('المعدود فعليًا', 'Compté réellement', 'Actual counted')}</span><strong><bdi>${f(countedVal)}</bdi></strong></div>` : ''}
      <div class="mt-1 ${cls}" style="font-weight:800;font-size:14px;padding-top:6px;border-top:1px solid var(--line)">${varStatus}</div>
    `;
  }
  const waBtn = document.getElementById('cbAuditWaBtn');
  if (waBtn) {
    const lines = [
      `🧾 ${tr('تقرير إغلاق وجرد الصندوق', 'Rapport de clôture de caisse', 'Cashbox Closing Audit')} — ${S.BIZ} (${cb.date})`,
      `• ${tr('رصيد البداية', 'Fond initial', 'Opening float')}: ${f(floatVal)}`,
      `• ${t('today_cash')}: ${f(cb.cash)}`,
      ...(cb.todayExp > 0 ? [`• ${t('expenses_lbl')}: -${f(cb.todayExp)}`] : []),
      `• ${tr('المتوقع بالدرج', 'Attendu', 'Expected')}: ${f(expected)}`,
      ...(hasCounted ? [`• ${tr('المعدود فعليًا', 'Compté', 'Counted')}: ${f(countedVal)}`, `• ${varStatus}`] : []),
      `• Bankily: ${f(cb.bankily)} | Sedad: ${f(cb.sedad)} | Masrvi: ${f(cb.masrvi)}`
    ];
    waBtn.href = `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  }
}

function onbSkipKey() {
  return `rawaj_onb_skip_${S.WS || 'demo'}`;
}

export function dismissOnboarding() {
  try { localStorage.setItem(onbSkipKey(), '1'); } catch (_) {}
  window.render();
}

function onboardingCardHTML() {
  if (S.DEMO || S.ADM) return '';
  try { if (localStorage.getItem(onbSkipKey()) === '1') return ''; } catch (_) {}
  const step1 = Boolean(S.BZ?.bankily || S.BZ?.sedad || S.BZ?.masrvi);
  const step2 = S.C.length > 0;
  const step3 = S.V.length > 0;
  const doneCount = [step1, step2, step3].filter(Boolean).length;
  if (doneCount === 3) return '';
  const pct = Math.round((doneCount / 3) * 100);

  return `
    <div class="onb-card">
      <div class="row">
        <div>
          <strong style="font-family:'Cairo','Tajawal',sans-serif;font-size:15.5px">${t('quick_start_title')}</strong>
          <span class="mut" style="font-size:12px;margin-inline-start:6px">${doneCount}/3</span>
        </div>
        <button type="button" class="link-btn" style="font-size:12.5px" onclick="dismissOnboarding()">${t('quick_start_skip')}</button>
      </div>
      <div class="onb-bar"><i style="width:${pct}%"></i></div>
      <button type="button" class="onb-step ${step1 ? 'done' : ''}" onclick="bizForm()">
        <span class="row-start" style="gap:9px">
          <span class="onb-num">${step1 ? '✓' : '1'}</span>
          <span>${t('step_add_pay')}</span>
        </span>
        ${ico('chevron', 16)}
      </button>
      <button type="button" class="onb-step ${step2 ? 'done' : ''}" onclick="clientForm()">
        <span class="row-start" style="gap:9px">
          <span class="onb-num">${step2 ? '✓' : '2'}</span>
          <span>${t('step_add_client')}</span>
        </span>
        ${ico('chevron', 16)}
      </button>
      <button type="button" class="onb-step ${step3 ? 'done' : ''}" onclick="newForm()">
        <span class="row-start" style="gap:9px">
          <span class="onb-num">${step3 ? '✓' : '3'}</span>
          <span>${t('step_first_inv')}</span>
        </span>
        ${ico('chevron', 16)}
      </button>
    </div>
  `;
}

export function openNotifications() {
  const overdueList = S.V.filter(v => !v.draft && st(v) === 'overdue');
  const pendingDrafts = S.V.filter(v => v.draft);
  open_(`
    <h2>${t('notifications')}</h2>
    ${!overdueList.length && !pendingDrafts.length ? `
      <p class="paid" style="margin:12px 0">${t('no_notifications')}</p>
    ` : ''}
    ${overdueList.length ? `
      <p class="overdue" style="font-weight:800;margin:8px 0 6px">${t('overdue_alert_title')} (${overdueList.length})</p>
      ${overdueList.map(v => `
        <div class="fin-card" style="padding:11px 13px">
          <div class="fin-row" onclick="show('${esc(v.n)}')">
            <div class="fin-body">
              <strong class="fin-title">${esc(clientName(v.c))}</strong>
              <div class="fin-sub"><bdi dir="ltr">${esc(v.n)}</bdi> · <span class="overdue">${t('status_overdue')} (${daysOverdueText(v.due)})</span></div>
            </div>
            <strong class="overdue fin-amt"><bdi>${f(rem(v))}</bdi></strong>
          </div>
          <div class="fin-foot">
            <span class="fin-foot-meta"><bdi dir="ltr">${v.due}</bdi></span>
            <div class="fin-foot-btns">
              <button class="sm acc" onclick="payForm('${esc(v.n)}','partial')">${t('btn_collect')}</button>
              <button class="sm" onclick="show('${esc(v.n)}')">${t('btn_preview')}</button>
            </div>
          </div>
        </div>
      `).join('')}
    ` : ''}
    ${pendingDrafts.length ? `
      <p style="font-weight:800;margin:12px 0 6px">${t('status_draft')} (${pendingDrafts.length})</p>
      ${pendingDrafts.map(v => `
        <div class="fin-card" style="padding:11px 13px">
          <div class="fin-row" onclick="show('${esc(v.n)}')">
            <div class="fin-body">
              <strong class="fin-title">${esc(clientName(v.c))}</strong>
              <div class="fin-sub"><bdi dir="ltr">${esc(v.n)}</bdi> · <bdi>${f(v.t)}</bdi></div>
            </div>
            <button class="sm p" onclick="show('${esc(v.n)}')">${t('btn_preview')}</button>
          </div>
        </div>
      `).join('')}
    ` : ''}
  `);
}

export function lateList() {
  const l = S.V.filter(v => !v.draft && st(v) === 'overdue');
  if (!l.length) return '';
  return `
    <h2>${t('overdue_alert_title')} (${l.length})</h2>
    ${l.map(v => `
      <div class="fin-card" style="padding:12px 14px">
        <div class="fin-row" onclick="show('${esc(v.n)}')">
          <div class="fin-body">
            <strong class="fin-title">${esc(clientName(v.c))}</strong>
            <div class="fin-sub"><bdi dir="ltr">${esc(v.n)}</bdi> · <span class="overdue">${t('status_overdue')} (${daysOverdueText(v.due)})</span></div>
          </div>
          <div class="fin-end">
            <strong class="overdue fin-amt"><bdi>${f(rem(v))}</bdi></strong>
          </div>
        </div>
        <div class="fin-foot">
          <span class="fin-foot-meta"><bdi dir="ltr">${v.due}</bdi></span>
          <div class="fin-foot-btns">
            <button class="sm acc" onclick="payForm('${esc(v.n)}','partial')">${t('btn_collect')}</button>
            <a class="btn sm" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), [
              tr(
                `السلام عليكم ${clientName(v.c)}، إشعار لطيف من ${S.BIZ}: المتبقي من الفاتورة ${v.n} هو ${f(rem(v))} وقد حل موعده في ${v.due}.`,
                `Bonjour ${clientName(v.c)}, rappel aimable de ${S.BIZ} : le reste dû sur la facture ${v.n} est de ${f(rem(v))} (échéance : ${v.due}).`,
                `Hello ${clientName(v.c)}, friendly reminder from ${S.BIZ}: the remaining balance on invoice ${v.n} is ${f(rem(v))} (due: ${v.due}).`
              ),
              ...payLines()
            ].join('\n')))}">${ico('whatsapp', 15)}<span>${tr('تذكير واتساب', 'Rappel WhatsApp', 'WhatsApp Reminder')}</span></a>
          </div>
        </div>
      </div>
    `).join('')}
  `;
}

function adminQuickCard() {
  if (!S.ADM) return '';
  const total = S.A.length;
  const proC = S.A.filter(a => a.plan === 'pro').length;
  const newC = S.A.filter(a => a.transfer_accounts?._signup_source === 'self' || (Date.now() - Date.parse(a.created_at || 0)) < 72 * 3600 * 1000).length;
  return `
    <div class="card mt-1" style="border-color:#0B3A46">
      <div class="row">
        <div class="row-start" style="gap:9px">
          <span class="set-ico">${ico('shield', 18)}</span>
          <div>
            <strong style="font-size:15px">${t('admin_panel')} (${total})</strong>
            <div class="mut">${proC} PRO · ${newC}</div>
          </div>
        </div>
        <button class="sm p" onclick="go(4)">${t('manage_accounts')}</button>
      </div>
      <div class="row-start mt-2" style="flex-wrap:wrap">
        <button class="sm acc" onclick="go(4)">PRO & Trial</button>
        <button class="sm" onclick="accForm()">+ ${t('new_client')}</button>
        <button class="sm" onclick="settings()">${t('nav_settings')}</button>
      </div>
    </div>
  `;
}

export function dash() {
  const live = S.V.filter(v => !v.draft);
  const allPay = live.flatMap(v => v.pay.map(p => ({ ...p, v })));
  const totalInvoiced = sum(live.map(v => v.t));
  const totalCollected = sum(allPay.map(p => p.a));
  const collRate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 100) : 0;
  const monthInc = sum(allPay.filter(p => p.d.startsWith(ym())).map(p => p.a));

  const paidClients = S.C.filter((_, i) => {
    const hasLive = live.some(v => v.c == i);
    return hasLive && due(i) <= 0;
  }).length;
  const overdueClients = S.C.filter((_, i) => {
    return live.some(v => v.c == i && st(v) === 'overdue');
  }).length;
  const debtorClients = S.C.filter((_, i) => due(i) > 0).length;
  const hasRealOverdue = overdueClients > 0;
  const displayOverdue = hasRealOverdue ? overdueClients : debtorClients;
  const overdueCardLbl = (!hasRealOverdue && debtorClients > 0) ? t('badge_due_client') : t('overdue_clients_lbl');
  const overdueCardFlt = (!hasRealOverdue && debtorClients > 0) ? 'unpaid' : 'overdue';

  const recent = S.V.slice(-3).reverse();
  const ownerName = getOwnerName();
  const bi = getBrandIdentity();
  const isMorning = new Date().getHours() < 12;
  const greeting = ownerName
    ? (isMorning
        ? tr(`صباح الخير، ${esc(ownerName)}`, `Bonjour, ${esc(ownerName)}`, `Good morning, ${esc(ownerName)}`)
        : tr(`مساء الخير، ${esc(ownerName)}`, `Bonsoir, ${esc(ownerName)}`, `Good evening, ${esc(ownerName)}`))
    : (isMorning ? t('greeting_morning') : t('greeting_evening'));

  return `
    <div class="home-greeting-bar">
      ${avatarBadgeHTML({ size: 46, radius: '14px', showEditDot: !bi.hasCustomAvatar, clickable: true })}
      <div class="home-greeting-info">
        <div class="home-greeting" style="margin:0">${greeting}</div>
        ${bi.slogan
          ? `<div class="home-greeting-sub">${esc(bi.slogan)}</div>`
          : (!bi.hasCustomAvatar && !S.ADM
              ? `<button type="button" class="link-btn home-greeting-cta" onclick="ownerProfileForm()">+ ${tr('أضف صورتك أو شعار محلك', 'Ajouter photo ou logo', 'Add photo or shop logo')}</button>`
              : `<div class="home-greeting-sub">${esc(S.BIZ || t('brand'))}</div>`)
        }
      </div>
    </div>

    ${onboardingCardHTML()}

    <div class="income-hero-card">
      <div class="income-hero-lbl">
        <span>${t('month_income')}</span>
        <span class="mut"><bdi dir="ltr">${ym()}</bdi></span>
      </div>
      <div class="income-hero-val"><bdi>${f(monthInc)}</bdi></div>
      <div class="income-hero-sub">
        <span>${t('total_collected')}: <strong style="color:var(--ink)"><bdi>${f(totalCollected)}</bdi></strong></span>
        <span class="tag paid">${collRate}%</span>
      </div>
    </div>

    <div class="home-stat-row">
      <button type="button" class="home-stat-card" onclick="go(3)">
        <span class="home-stat-ico ok">✓</span>
        <span class="home-stat-txt">
          <small>${t('paid_clients_lbl')}</small>
          <strong>${paidClients} ${clientWord(paidClients)}</strong>
        </span>
      </button>

      <button type="button" class="home-stat-card" onclick="S.flt='${overdueCardFlt}';go(1)">
        <span class="home-stat-ico bad">!</span>
        <span class="home-stat-txt">
          <small>${overdueCardLbl}</small>
          <strong>${displayOverdue} ${clientWord(displayOverdue)}</strong>
        </span>
      </button>
    </div>

    <div class="home-actions-row">
      <button type="button" class="acc" onclick="newForm()">+ ${t('new_invoice')}</button>
      <button type="button" class="white-act" onclick="clientForm()">+ ${t('new_client')}</button>
      <button type="button" class="white-act" onclick="go(7)">${t('report_btn')}</button>
    </div>

    ${(S.V.length > 0 || S.DEMO) ? dailyCashboxCardHTML(false) : ''}
    ${adminQuickCard()}
    ${pendingWaAlertHTML()}

    <div class="section-bar">
      <h2>${t('recent_invoices')}</h2>
      ${S.V.length ? `<button type="button" class="section-link" onclick="go(1)">${t('see_all')}</button>` : ''}
    </div>

    ${recent.length
      ? recent.map(invCard).join('')
      : `<div class="card empty"><b>${t('no_invoices_yet')}</b>${t('no_invoices_hint')}</div>`
    }

    <div class="section-bar">
      <h2>${t('shop_tools')}</h2>
    </div>
    <div class="tools-strip">
      <button type="button" class="tool-pill" onclick="go(2)">${ico('box', 17)}<span>${t('nav_products')}</span></button>
      <button type="button" class="tool-pill" onclick="quickPOS()">${ico('bolt', 17)}<span>${t('quick_pos')}</span></button>
      <button type="button" class="tool-pill" onclick="paymentCardModal()">${ico('card', 17)}<span>${t('pay_card')}</span></button>
      <button type="button" class="tool-pill" onclick="go(5)">${ico('sparkles', 17)}<span>${t('nav_assistant')}</span></button>
      <button type="button" class="tool-pill" onclick="go(8)">${ico('whatsapp', 17)}<span>${t('nav_whatsapp')}</span></button>
      <button type="button" class="tool-pill" onclick="go(6)">${ico('settings', 17)}<span>${t('nav_settings')}</span></button>
    </div>
  `;
}

