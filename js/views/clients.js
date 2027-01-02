import { S, isPro, hasBusinessTier, clientName, clientWa, clientNotes, paid, rem, st, due, payLines, run } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction } from '../offline.js';
import { esc, f, wa, open_, ok, sum, day, SITE_URL } from '../utils.js';
import { t, tr, statusLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { LIMITS, canAddClient, showUpgrade } from '../plans.js';
import { invHead } from './invoices.js';

function clientStatus(i) {
  const invs = S.V.filter(v => v.c == i && !v.draft);
  const d = due(i);
  if (d > 0) {
    const today = day(0);
    const hasOverdue = invs.some(v => rem(v) > 0 && v.due && v.due < today);
    return hasOverdue
      ? { cls: 'overdue', label: t('badge_overdue_client') }
      : { cls: 'unpaid', label: t('badge_due_client') };
  }
  if (invs.length > 0) return { cls: 'paid', label: t('badge_paid_client') };
  return { cls: 'draft', label: t('badge_new_client') };
}

function clientOpenInvoiceNumbers(i) {
  const open = S.V.filter(v => v.c == i && !v.draft && rem(v) > 0);
  if (open.length) return open.map(v => v.n);
  const any = S.V.filter(v => v.c == i && !v.draft);
  return any.length ? [any[any.length - 1].n] : [];
}

export function clientReminderHref(i) {
  const name = clientName(i);
  const phone = clientWa(i);
  const d = due(i);
  const invNums = clientOpenInvoiceNumbers(i);
  const invStr = invNums.length ? invNums.join('، ') : '—';
  const invStrLat = invNums.length ? invNums.join(', ') : '—';
  const payTxt = payLines().length ? `\n${payLines().join('\n')}` : '';

  const msg = d > 0
    ? tr(
        `السلام عليكم ${name}، عساكم بخير.\nتذكير لطيف من ${S.BIZ} بخصوص الفاتورة رقم ${invStr} — المبلغ المستحق حالياً هو ${f(d)}.${payTxt}\nشكرًا لتعاملكم وثقتكم الدائمة.`,
        `Bonjour ${name}, nous espérons que vous allez bien.\nRappel aimable de ${S.BIZ} concernant la facture n° ${invStrLat} — le montant restant dû est de ${f(d)}.${payTxt}\nMerci pour votre confiance.`,
        `Hello ${name}, hope you are doing well.\nFriendly reminder from ${S.BIZ} regarding invoice #${invStrLat} — the remaining balance due is ${f(d)}.${payTxt}\nThank you for your continued trust.`
      )
    : tr(
        `السلام عليكم ${name}،\nشكرًا لثقتكم الدائمة بـ ${S.BIZ}! يسعدنا دائمًا خدمتكم.`,
        `Bonjour ${name},\nMerci pour votre confiance envers ${S.BIZ} ! Nous restons à votre disposition.`,
        `Hello ${name},\nThank you for your trust in ${S.BIZ}! We are always happy to serve you.`
      );

  return phone ? wa(phone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

export function clients() {
  const q = (S.clientSearch || '').trim().toLowerCase();
  const list = S.C
    .map((c, i) => ({ c, i, d: due(i), totalPaid: sum(S.V.filter(v => v.c == i && !v.draft).map(paid)) }))
    .filter(({ c }) => !q || c[0].toLowerCase().includes(q) || (c[1] || '').includes(q) || (c[2] || '').toLowerCase().includes(q));

  if (S.clientSort === 'due_desc') list.sort((a, b) => b.d - a.d);
  else if (S.clientSort === 'paid_desc') list.sort((a, b) => b.totalPaid - a.totalPaid);
  else if (S.clientSort === 'name_asc') list.sort((a, b) => a.c[0].localeCompare(b.c[0], tr('ar', 'fr', 'en')));

  const totalDebt = sum(S.C.map((_, i) => due(i)));
  const debtorsCount = S.C.filter((_, i) => due(i) > 0).length;
  const remindLbl = tr('تذكير واتساب', 'Rappel WhatsApp', 'WhatsApp Reminder');

  return `
    <div class="debt-navy-card">
      <div class="debt-navy-lbl">${t('total_debts')}</div>
      <div class="debt-navy-val"><bdi>${f(totalDebt)}</bdi></div>
      <div class="debt-navy-sub">${S.C.length} ${t('clients_plural')} · ${debtorsCount} ${tr(debtorsCount === 1 ? 'عليه دين' : 'عليهم دين', 'avec solde', 'with balance')}</div>
    </div>

    <div class="row" style="gap:8px;margin-bottom:12px">
      <div class="search-box" style="flex:1;margin:0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
        <input type="search" value="${esc(S.clientSearch)}" placeholder="${esc(t('search_client'))}" oninput="S.clientSearch=this.value;render()">
      </div>
      <select aria-label="sort" onchange="S.clientSort=this.value;render()" style="width:auto;min-width:118px;margin:0;background:var(--surface)">
        <option value="due_desc" ${S.clientSort === 'due_desc' ? 'selected' : ''}>${t('sort_due_desc')}</option>
        <option value="paid_desc" ${S.clientSort === 'paid_desc' ? 'selected' : ''}>${t('sort_paid_desc')}</option>
        <option value="name_asc" ${S.clientSort === 'name_asc' ? 'selected' : ''}>${t('sort_name_asc')}</option>
        <option value="recent" ${S.clientSort === 'recent' ? 'selected' : ''}>${t('sort_recent')}</option>
      </select>
    </div>

    ${list.length
      ? list.map(({ c, i, d, totalPaid }) => {
          const invCount = S.V.filter(v => v.c == i && !v.draft).length;
          const initial = (c[0] || tr('ز', 'C', 'C')).trim()[0];
          const isVip = totalPaid >= 15000;
          const badge = clientStatus(i);
          return `
            <div class="fin-card">
              <div class="fin-row" onclick="clientSheet(${i})">
                <div class="fin-avatar">${esc(initial)}</div>
                <div class="fin-body">
                  <div class="row-start" style="gap:6px">
                    <strong class="fin-title">${esc(c[0])}</strong>
                    ${isVip ? '<span class="pro-pill">VIP</span>' : ''}
                  </div>
                  <div class="fin-sub"><bdi>${esc(c[1] || '—')}</bdi>${c[2] ? ' · ' + esc(c[2]) : ''}</div>
                </div>
                <div class="fin-end">
                  <strong class="fin-amt ${d > 0 ? 'overdue' : ''}"><bdi>${f(d)}</bdi></strong>
                  <div style="margin-top:3px"><span class="tag ${badge.cls}">${badge.label}</span></div>
                </div>
              </div>

              <div class="fin-foot">
                <span class="fin-foot-meta">${invCount} ${t('invoices_count_lbl')}</span>
                <div class="fin-foot-btns">
                  <button type="button" class="sm p" onclick="newForm(${i})">${t('btn_add_inv')}</button>
                  ${d > 0 ? `<a class="btn sm acc" target="_blank" rel="noopener" href="${esc(clientReminderHref(i))}">${ico('whatsapp', 15)}<span>${remindLbl}</span></a>` : ''}
                  <button type="button" class="icon-pill-btn" onclick="clientSheet(${i})" aria-label="${esc(t('btn_more_actions'))}" title="${esc(t('btn_more_actions'))}">${ico('dots', 17)}</button>
                </div>
              </div>
            </div>
          `;
        }).join('')
      : `<div class="card empty"><b>${t('no_clients')}</b>${t('no_clients_hint')}</div>`
    }

    <button type="button" class="fab-acc" onclick="clientForm()" aria-label="${esc(t('new_client'))}" title="${esc(t('new_client'))}">+</button>
  `;
}

export function clientSheet(i) {
  const c = S.C[i];
  if (!c) return;
  const invs = S.V.filter(v => v.c == i && !v.draft);
  const totAll = invs.reduce((a, v) => a + Number(v.t || 0), 0);
  const paidAll = invs.reduce((a, v) => a + paid(v), 0);
  const d = due(i);
  const badge = clientStatus(i);
  const recent = invs.slice(-3).reverse();
  const remindLbl = tr('تذكير واتساب', 'Rappel WhatsApp', 'WhatsApp Reminder');

  open_(`
    <div class="sheet-hero">
      <div class="row">
        <div>
          <h2>${esc(c[0])}</h2>
          <div class="sheet-hero-sub"><bdi>${esc(c[1] || t('client_profile_sub'))}</bdi>${c[2] ? ' · ' + esc(c[2]) : ''}</div>
        </div>
        <span class="tag ${badge.cls}">${badge.label}</span>
      </div>
      <div class="sheet-metrics">
        <div><small>${t('total_billed')}</small><strong><bdi>${f(totAll)}</bdi></strong></div>
        <div><small>${t('paid_lbl')}</small><strong><bdi>${f(paidAll)}</bdi></strong></div>
        <div><small>${t('remaining_lbl')}</small><strong style="color:${d > 0 ? '#F5A623' : '#9FE6C3'}"><bdi>${f(d)}</bdi></strong></div>
      </div>
    </div>

    ${c[3] ? `<div class="card" style="background:var(--surface-2);padding:10px 12px;margin-bottom:10px;font-size:13px">${esc(c[3])}</div>` : ''}

    <div class="sheet-action-grid">
      <a class="btn sheet-act-btn acc" target="_blank" rel="noopener" href="${esc(clientReminderHref(i))}" style="text-decoration:none">${ico('whatsapp', 17)}<span>${remindLbl}</span></a>
      <button type="button" class="sheet-act-btn p" onclick="dlg.close();newForm(${i})">${ico('receipt', 17)}<span>${t('btn_add_inv')}</span></button>
      <button type="button" class="sheet-act-btn" onclick="openWaDirectForClient(${i})">${ico('whatsapp', 17)}<span>${tr('أرسل عبر الوكيل', 'Envoyer via agent', 'Send via Agent')}</span></button>
      <button type="button" class="sheet-act-btn" onclick="statement(${i})">${ico('file', 17)}<span>${t('btn_statement')}</span></button>
      <button type="button" class="sheet-act-btn" style="grid-column:1/-1" onclick="clientForm(${i})">${ico('edit', 17)}<span>${t('btn_edit')}</span></button>
    </div>

    ${d > 0 ? `
      <button type="button" class="sm mt-1" style="width:100%" onclick="waTemplates(${i})">${tr('صيغ تذكير أخرى عبر واتساب', 'Autres modèles de rappel WhatsApp', 'More WhatsApp reminder templates')}</button>
    ` : ''}

    ${recent.length ? `
      <div class="section-bar" style="margin-top:14px">
        <h2 style="font-size:15px;margin:0">${t('recent_invoices')} (${invs.length})</h2>
      </div>
      ${recent.map(v => `
        <div class="fin-card" style="padding:10px 12px">
          <div class="fin-row" onclick="show('${esc(v.n)}')">
            <div class="fin-body">
              <strong class="fin-title" style="font-size:14px"><bdi dir="ltr">${esc(v.n)}</bdi> · <bdi dir="ltr">${v.due}</bdi></strong>
              <div class="fin-sub">${t('remaining_lbl')}: <strong class="${rem(v) > 0 ? 'overdue' : 'paid'}"><bdi>${f(rem(v))}</bdi></strong></div>
            </div>
            <div class="fin-end">
              <strong class="fin-amt" style="font-size:14.5px"><bdi>${f(v.t)}</bdi></strong>
              <span class="tag ${st(v)}" style="margin-top:2px">${statusLabel(st(v))}</span>
            </div>
          </div>
        </div>
      `).join('')}
    ` : ''}

    <button type="button" class="sm danger mt-2" style="width:100%" onclick="confirmDelClient(${i})">${ico('trash', 15)}<span>${t('delete_client_btn')}</span></button>
  `);
}

export function waTemplates(i) {
  const name = clientName(i);
  const phone = clientWa(i);
  const d = due(i);
  const dMro = Math.round(d * 10).toLocaleString('en-US');
  const invNums = clientOpenInvoiceNumbers(i);
  const invStr = invNums.length ? invNums.join('، ') : '—';
  const invStrLat = invNums.length ? invNums.join(', ') : '—';
  const payTxt = payLines().length ? `\n${payLines().join('\n')}` : '';

  const templates = [
    [
      tr('إشعار آلي من نظام المتجر (بلا حرج)', 'Notification automatique du magasin (sans gêne)', 'Automated shop reminder (no awkwardness)'),
      tr(
        `إشعار آلي من نظام حسابات ${S.BIZ}:\nالسلام عليكم ${name}،\nنحيطكم علمًا بأن الفاتورة رقم ${invStr} يتبقى عليها رصيد ${f(d)} (${dMro} أوقية قديمة).${payTxt}\nيرجى إرسال رقم العملية بعد التحويل لتحديث الحساب تلقائيًا. شكرًا لتعاملكم!`,
        `Notification automatique de ${S.BIZ} :\nBonjour ${name},\nLe solde restant de la facture n° ${invStrLat} est de ${f(d)} (${dMro} MRO).${payTxt}\nMerci d'envoyer la référence après transfert pour mise à jour.`,
        `Automated notice from ${S.BIZ}:\nHello ${name},\nInvoice #${invStrLat} has a remaining balance of ${f(d)} (${dMro} MRO).${payTxt}\nPlease send the transfer reference after payment. Thank you!`
      )
    ],
    [
      tr('تذكير ودي لطيف (مهذّب)', 'Rappel amical et courtois', 'Polite friendly reminder'),
      tr(
        `السلام عليكم ورحمة الله ${name}، عساكم بخير وعافية.\nتذكير لطيف من ${S.BIZ} بخصوص الفاتورة ${invStr} — المبلغ المستحق: ${f(d)}.${payTxt}\nبارك الله فيكم وشكرًا لثقتكم الدائمة!`,
        `Bonjour ${name}, nous espérons que vous allez bien.\nPetit rappel aimable de ${S.BIZ} concernant la facture ${invStrLat} — montant dû : ${f(d)}.${payTxt}\nMerci beaucoup pour votre fidélité !`,
        `Hello ${name}, hope you are doing great.\nFriendly reminder from ${S.BIZ} about invoice ${invStrLat} — amount due: ${f(d)}.${payTxt}\nThank you for your loyalty!`
      )
    ],
    [
      tr('تذكير رسمي — عربي / فرنسي', 'Rappel officiel (FR / AR)', 'Formal reminder (EN / FR)'),
      `Bonjour ${name},\nRappel de solde chez ${S.BIZ} — Facture ${invStrLat} : ${f(d)}.${payTxt}\nMerci pour votre coopération.`
    ],
    [
      tr('رسالة شكر لزبون مميز', 'Message de remerciement client', 'Thank-you message'),
      tr(
        `السلام عليكم ${name}،\nشكرًا لثقتكم الدائمة بـ ${S.BIZ}! يسعدنا دائمًا خدمتكم، ولا تترددوا في التواصل معنا لأي طلب جديد.`,
        `Bonjour ${name},\nMerci pour votre confiance en ${S.BIZ} ! Nous sommes toujours ravis de vous servir.`,
        `Hello ${name},\nThank you for trusting ${S.BIZ}! We are always happy to serve you.`
      )
    ]
  ];

  open_(`
    <h2>${t('wa_remind_title')}: ${esc(name)}</h2>
    <p class="mut">${t('wa_remind_sub')}</p>
    ${templates.map(([title, msg]) => {
      const href = phone ? wa(phone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`;
      return `
        <div class="fin-card" style="padding:12px 14px">
          <div class="row" style="gap:8px;flex-wrap:nowrap">
            <strong style="font-size:13.5px;min-width:0;flex:1">${esc(title)}</strong>
            <a class="btn sm p" style="flex-shrink:0" target="_blank" rel="noopener" href="${esc(href)}">${ico('whatsapp', 15)}<span>${tr('إرسال', 'Envoyer', 'Send')}</span></a>
          </div>
          <p class="mut" style="margin:7px 0 0;white-space:pre-line;font-size:12.5px;line-height:1.55">${esc(msg)}</p>
        </div>
      `;
    }).join('')}
  `);
}

export function statement(i) {
  const l = S.V.filter(v => v.c == i && !v.draft);
  const totAll = l.reduce((a, v) => a + v.t, 0);
  const paidAll = l.reduce((a, v) => a + paid(v), 0);
  const phone = clientWa(i);
  const text = [
    tr(`كشف حساب الزبون ${clientName(i)} لدى ${S.BIZ}`, `Relevé de compte — ${clientName(i)} (${S.BIZ})`, `Account statement — ${clientName(i)} (${S.BIZ})`),
    ...l.map(v => `${v.n}: ${t('total_lbl')} ${f(v.t)} · ${t('paid_lbl')} ${f(paid(v))} · ${t('remaining_lbl')} ${f(rem(v))}`),
    `${t('total_billed')}: ${f(totAll)}`,
    `${t('paid_lbl')}: ${f(paidAll)}`,
    `${t('remaining_lbl')}: ${f(due(i))}`,
    ...payLines(),
    ...(!hasBusinessTier() ? ['', tr(`— أُصدر عبر منصة رواج: ${SITE_URL}`, `— Émis via Rawaj : ${SITE_URL}`, `— Issued via Rawaj: ${SITE_URL}`)] : [])
  ].join('\n');
  const waHref = phone ? wa(phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;

  open_(`
    ${invHead()}
    <h2>${t('btn_statement')}: ${esc(clientName(i))}</h2>
    <p class="mut"><bdi>${esc(phone || '—')}</bdi></p>
    <table>
      <thead><tr><th>${tr('الفاتورة', 'Facture', 'Invoice')}</th><th>${t('total_lbl')}</th><th style="text-align:end">${t('remaining_lbl')}</th></tr></thead>
      <tbody>
        ${l.map(v => `
          <tr>
            <td><strong><bdi dir="ltr">${esc(v.n)}</bdi></strong><div class="mut"><bdi dir="ltr">${v.due}</bdi> · ${statusLabel(st(v))}</div></td>
            <td style="white-space:nowrap"><bdi>${f(v.t)}</bdi></td>
            <td style="text-align:end;white-space:nowrap" class="${rem(v) > 0 ? 'overdue' : 'paid'}"><bdi>${f(rem(v))}</bdi></td>
          </tr>
        `).join('') || `<tr><td colspan="3">${tr('لا توجد فواتير مؤكدة', 'Aucune facture validée', 'No confirmed invoices')}</td></tr>`}
      </tbody>
    </table>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>${t('total_billed')}</span><strong><bdi>${f(totAll)}</bdi></strong></div>
      <div class="row"><span>${t('paid_lbl')}</span><strong class="paid"><bdi>${f(paidAll)}</bdi></strong></div>
      <div class="row"><span>${t('remaining_lbl')}</span><strong class="${due(i) > 0 ? 'overdue' : 'paid'}"><bdi>${f(due(i))}</bdi></strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <a class="btn p" target="_blank" rel="noopener" href="${esc(waHref)}">${ico('whatsapp', 16)}<span>${tr('إرسال عبر واتساب', 'Envoyer via WhatsApp', 'Send via WhatsApp')}</span></a>
      <button onclick="print()">${tr('طباعة / PDF', 'Imprimer / PDF', 'Print / PDF')}</button>
    </div>
  `);
}

export function record(i) {
  const r = S.V.filter(v => v.c == i);
  open_(`
    <h2>${tr('سجل فواتير', 'Historique des factures', 'Invoice history')}: ${esc(clientName(i))}</h2>
    ${clientNotes(i) ? `<p class="card" style="background:var(--surface-2)">${esc(clientNotes(i))}</p>` : ''}
    <table>
      ${r.map(v => `
        <tr>
          <td><strong><bdi dir="ltr">${esc(v.n)}</bdi></strong> · <span class="tag ${st(v)}">${statusLabel(st(v))}</span><div class="mut"><bdi dir="ltr">${v.due}</bdi></div></td>
          <td style="text-align:end;white-space:nowrap">${t('remaining_lbl')} <bdi>${f(rem(v))}</bdi></td>
          <td style="text-align:end"><button class="sm" onclick="show('${v.n}')">${tr('فتح', 'Ouvrir', 'Open')}</button></td>
        </tr>
      `).join('') || `<tr><td>${t('no_invoices_yet')}</td></tr>`}
    </table>
  `);
}

export function clientForm(i) {
  const isNew = i === undefined || i === null || i < 0;
  if (isNew && !canAddClient()) {
    return showUpgrade(
      tr(`وصلت للحد الأقصى للزبناء (${LIMITS.clients} زبون)`, `Limite atteinte (${LIMITS.clients} clients)`, `Client limit reached (${LIMITS.clients} clients)`),
      tr(`الباقة الأساسية تسمح بحفظ ${LIMITS.clients} زبون. اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لزبناء بلا حدود!`, `Le plan Basic inclut ${LIMITS.clients} clients. Passez à Starter (600 MRU) ou Pro pour des clients illimités !`, `Basic includes ${LIMITS.clients} clients. Upgrade to Starter (600 MRU) or Pro for unlimited clients!`),
      null,
      'starter'
    );
  }
  const c = S.C[i] || ['', '', '', ''];
  open_(`
    <h2>${S.C[i] ? t('client_form_edit') : t('client_form_new')}</h2>
    <form onsubmit="saveClient(event,${i ?? -1})">
      <label>${t('field_name')} <input name="n" required value="${esc(c[0])}"></label>
      <label>${t('field_whatsapp')} <input name="w" inputmode="tel" dir="ltr" placeholder="46123456" value="${esc(c[1])}"></label>
      <label>${t('field_business')} <input name="b" value="${esc(c[2])}"></label>
      <label>${t('field_notes')} <input name="o" value="${esc(c[3])}"></label>
      <button class="p mt-1" style="width:100%">${t('save_client_btn')}</button>
    </form>
    ${!isNew ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="confirmDelClient(${i})">${t('delete_client_btn')}</button>` : ''}
  `);
}

export function confirmDelClient(i) {
  const c = S.C[i];
  if (!c) return;
  const invs = S.V.filter(v => v.c == i);
  const invCount = invs.length;
  const remDebt = due(i);
  open_(`
    <h2>${t('delete_client_btn')}: «${esc(c[0])}»</h2>
    ${invCount > 0 ? `
      <div class="card mt-1" style="background:var(--bad-bg);border-color:var(--bad);padding:12px 14px">
        <strong class="overdue">${invCount} ${t('invoices_count_lbl')}${remDebt > 0 ? ` (${t('remaining_lbl')}: ${f(remDebt)})` : ''}</strong>
        <p class="mut" style="margin:6px 0 0;font-size:13px">${tr('عند تأكيد الحذف، سيتم حذف الزبون مع جميع فواتيره ودفعاته نهائيًا ولا يمكن التراجع.', 'La suppression effacera définitivement ce client ainsi que toutes ses factures et paiements.', 'Confirming will permanently delete this client along with all their invoices and payments.')}</p>
      </div>
    ` : `
      <p class="mut">${tr(`سيتم حذف الزبون «${esc(c[0])}» نهائيًا.`, `Le client « ${esc(c[0])} » sera supprimé définitivement.`, `Client "${esc(c[0])}" will be permanently deleted.`)}</p>
    `}
    <div class="grid mt-2">
      <button type="button" class="danger" onclick="doDelClient(${i})">${t('confirm_delete')}</button>
      <button type="button" onclick="dlg.close()">${t('btn_cancel')}</button>
    </div>
  `);
}

export function delClient(i, btn) {
  if (!btn) return confirmDelClient(i);
  confirmDelClient(i);
}

export function doDelClient(i) {
  const c = S.C[i];
  if (!c) return;
  const id = c[4];
  run(async () => {
    if (S.DEMO) {
      S.V = S.V.filter(v => v.c != i).map(v => ({ ...v, c: v.c > i ? v.c - 1 : v.c }));
      S.P = S.P.map(p => ({
        ...p,
        client: p.client === '' || p.client === null || p.client === undefined
          ? ''
          : (Number(p.client) === i ? '' : Number(p.client) > i ? Number(p.client) - 1 : p.client)
      }));
      S.C.splice(i, 1);
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف زبون يتطلب اتصالًا بالإنترنت.', 'La suppression d’un client nécessite Internet.', 'Deleting a client requires an internet connection.'));
    }
    if (!id) return;

    try {
      const rpcRes = await S.db.rpc('delete_client_cascade', { p_client_id: id });
      if (!rpcRes.error) return;
    } catch (_) {}

    try {
      await S.db.from('services_or_pages').update({ client_id: null }).eq('client_id', id);
    } catch (_) {}

    let invIds = S.V.filter(v => v.c == i && v.id).map(v => v.id);
    try {
      const { data: dbInvs } = await S.db.from('invoices').select('id').eq('client_id', id);
      if (Array.isArray(dbInvs) && dbInvs.length) {
        invIds = Array.from(new Set([...invIds, ...dbInvs.map(x => x.id)]));
      }
    } catch (_) {}

    if (invIds.length) {
      try { await S.db.from('payments').delete().in('invoice_id', invIds); } catch (_) {}
      try { await S.db.from('invoice_items').delete().in('invoice_id', invIds); } catch (_) {}
      const dInv1 = await S.db.from('invoices').delete().in('id', invIds).select('id');
      if (dInv1.error || (dInv1.data?.length || 0) < invIds.length) {
        try {
          await S.db.from('invoices').update({ is_draft: true }).in('id', invIds);
          await S.db.from('invoices').delete().in('id', invIds);
        } catch (_) {}
      }
    }

    const delRes = await S.db.from('clients').delete().eq('id', id).select('id');
    if (delRes.error) {
      const msg = String(delRes.error.message || '');
      if (/foreign key|23503|violates|policy/i.test(msg)) {
        throw new Error(tr(
          'تعذر حذف الزبون لأن لديه فواتير مؤكدة محمية في قاعدة البيانات.',
          'Impossible de supprimer ce client car il a des factures protégées dans la base de données.',
          'Cannot delete this client because they have protected invoices in the database.'
        ));
      }
      throw delRes.error;
    }
    if (Array.isArray(delRes.data) && delRes.data.length === 0) {
      throw new Error(tr(
        'قاعدة البيانات منعت حذف هذا الزبون.',
        'La base de données a refusé la suppression de ce client.',
        'Database permission prevented deleting this client.'
      ));
    }
  }, tr('تم حذف الزبون نهائيًا ✓', 'Client supprimé définitivement ✓', 'Client permanently deleted ✓'));
}

export function saveClient(e, i) {
  e.preventDefault();
  if (i < 0 && !canAddClient()) {
    return showUpgrade(
      tr(`وصلت للحد الأقصى (${LIMITS.clients} زبون)`, `Limite atteinte (${LIMITS.clients} clients)`, `Limit reached (${LIMITS.clients} clients)`),
      tr('اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لإضافة زبناء بلا حدود.', 'Passez à Starter (600 MRU) ou Pro pour ajouter des clients illimités.', 'Upgrade to Starter (600 MRU) or Pro for unlimited clients.'),
      null,
      'starter'
    );
  }
  const x = Object.fromEntries(new FormData(e.target));
  let w = String(x.w || '').replace(/\D/g, '');
  if (w.length === 8) w = '222' + w;
  const row = { workspace_id: S.WS, name: x.n.trim(), whatsapp: w, business: (x.b || '').trim(), notes: (x.o || '').trim() };
  const offlineNew = !S.DEMO && i < 0 && (isOfflineNow() || S.OFFLINE);

  run(async () => {
    if (S.DEMO) {
      if (i < 0) S.C.push([row.name, row.whatsapp, row.business, row.notes, 'c-' + Date.now()]);
      else S.C[i] = [row.name, row.whatsapp, row.business, row.notes, S.C[i][4]];
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      if (i < 0) {
        const tempId = makeTempId('tmp_c');
        S.C.push([row.name, row.whatsapp, row.business, row.notes, tempId]);
        enqueueOfflineAction(S.WS, 'add_client', {
          tempId,
          name: row.name,
          whatsapp: row.whatsapp,
          business: row.business,
          notes: row.notes
        });
        return;
      }
      throw new Error(tr(
        'تعديل زبون محفوظ يتطلب اتصالًا بالإنترنت — يمكنك إضافة زبناء وفواتير جديدة بدون إنترنت.',
        'La modification d’un client existant nécessite Internet — vous pouvez ajouter de nouveaux clients hors ligne.',
        'Editing an existing client requires internet — you can add new clients and invoices offline.'
      ));
    }
    ok(await (i < 0 ? S.db.from('clients').insert(row) : S.db.from('clients').update(row).eq('id', S.C[i][4])));
  }, offlineNew ? tr('تم حفظ الزبون بدون إنترنت وسيُزامَن تلقائيًا ✓', 'Client enregistré hors ligne (sync auto) ✓', 'Client saved offline (auto-sync ready) ✓') : null);
}
