import { S, isPro, clientName, clientWa, clientNotes, paid, rem, st, due, payLines, run } from '../state.js';
import { esc, f, wa, open_, ok, sum } from '../utils.js';
import { t, statusLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { LIMITS, canAddClient, showUpgrade } from '../plans.js';
import { invHead } from './invoices.js';

export function clients() {
  const q = (S.clientSearch || '').trim().toLowerCase();
  const list = S.C
    .map((c, i) => ({ c, i, d: due(i), totalPaid: sum(S.V.filter(v => v.c == i && !v.draft).map(paid)) }))
    .filter(({ c }) => !q || c[0].toLowerCase().includes(q) || (c[1] || '').includes(q) || (c[2] || '').toLowerCase().includes(q));

  if (S.clientSort === 'due_desc') list.sort((a, b) => b.d - a.d);
  else if (S.clientSort === 'paid_desc') list.sort((a, b) => b.totalPaid - a.totalPaid);
  else if (S.clientSort === 'name_asc') list.sort((a, b) => a.c[0].localeCompare(b.c[0], 'ar'));

  const totalDebt = sum(S.C.map((_, i) => due(i)));
  const debtorsCount = S.C.filter((_, i) => due(i) > 0).length;

  return `
    <div class="debt-navy-card">
      <div class="debt-navy-lbl">${t('total_debts')}</div>
      <div class="debt-navy-val"><bdi>${f(totalDebt)}</bdi></div>
      <div class="debt-navy-sub">${S.C.length} ${t('clients_plural')} · ${debtorsCount} ${t('badge_overdue_client')}</div>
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
          const initial = (c[0] || 'ع').trim()[0];
          const isVip = totalPaid >= 15000;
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
                  <strong class="fin-amt" style="color:${d > 0 ? 'var(--bad)' : 'var(--pri)'}"><bdi>${f(d)}</bdi></strong>
                  <div style="margin-top:3px"><span class="tag ${d > 0 ? 'overdue' : 'paid'}">${d > 0 ? t('badge_overdue_client') : t('badge_paid_client')}</span></div>
                </div>
              </div>

              <div class="fin-foot">
                <span class="fin-foot-meta">${invCount} ${t('invoices_count_lbl')}</span>
                <div class="fin-foot-btns">
                  <button type="button" class="sm p" onclick="newForm(${i})">${t('btn_add_inv')}</button>
                  ${d > 0 ? `<button type="button" class="sm acc" onclick="waTemplates(${i})">${t('btn_wa_msgs')}</button>` : ''}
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
  const recent = invs.slice(-3).reverse();

  open_(`
    <div class="sheet-hero">
      <div class="row">
        <div>
          <h2>${esc(c[0])}</h2>
          <div class="sheet-hero-sub"><bdi>${esc(c[1] || t('client_profile_sub'))}</bdi>${c[2] ? ' · ' + esc(c[2]) : ''}</div>
        </div>
        <span class="tag ${d > 0 ? 'overdue' : 'paid'}">${d > 0 ? t('badge_overdue_client') : t('badge_paid_client')}</span>
      </div>
      <div class="sheet-metrics">
        <div><small>${t('total_billed')}</small><strong><bdi>${f(totAll)}</bdi></strong></div>
        <div><small>${t('paid_lbl')}</small><strong><bdi>${f(paidAll)}</bdi></strong></div>
        <div><small>${t('remaining_lbl')}</small><strong style="color:${d > 0 ? '#F5A623' : '#9FE6C3'}"><bdi>${f(d)}</bdi></strong></div>
      </div>
    </div>

    ${c[3] ? `<div class="card" style="background:var(--surface-2);padding:10px 12px;margin-bottom:10px;font-size:13px">${esc(c[3])}</div>` : ''}

    <div class="sheet-action-grid">
      <button type="button" class="sheet-act-btn acc" onclick="dlg.close();newForm(${i})">${ico('receipt', 17)}<span>${t('btn_add_inv')}</span></button>
      <button type="button" class="sheet-act-btn p" onclick="waTemplates(${i})">${ico('whatsapp', 17)}<span>${t('btn_wa_msgs')}</span></button>
      <button type="button" class="sheet-act-btn" onclick="statement(${i})">${ico('file', 17)}<span>${t('btn_statement')}</span></button>
      <button type="button" class="sheet-act-btn" onclick="clientForm(${i})">${ico('edit', 17)}<span>${t('btn_edit')}</span></button>
    </div>

    ${recent.length ? `
      <div class="section-bar" style="margin-top:14px">
        <h2 style="font-size:15px;margin:0">${t('recent_invoices')} (${invs.length})</h2>
      </div>
      ${recent.map(v => `
        <div class="fin-card" style="padding:10px 12px">
          <div class="fin-row" onclick="show('${esc(v.n)}')">
            <div class="fin-body">
              <strong class="fin-title" style="font-size:14px">${esc(v.n)} · ${v.due}</strong>
              <div class="fin-sub">${t('remaining_lbl')}: <strong class="${rem(v) > 0 ? 'overdue' : 'paid'}">${f(rem(v))}</strong></div>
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
  const payTxt = payLines().length ? `\n${payLines().join('\n')}` : '';

  const templates = [
    [
      'إشعار آلي من نظام المتجر (بلا حرج)',
      `إشعار آلي من نظام حسابات ${S.BIZ}:\nالسلام عليكم ${name}،\nنحيطكم علمًا بأن الرصيد المتبقي المسجّل حاليًا هو ${f(d)} (${dMro} أوقية قديمة).${payTxt}\nيرجى إرسال رقم العملية بعد التحويل لتحديث الحساب تلقائيًا. شكرًا لتعاملكم!`
    ],
    [
      'تذكير ودي لطيف (مهذّب)',
      `السلام عليكم ورحمة الله ${name}، عساكم بخير وعافية.\nتذكير لطيف من ${S.BIZ} بخصوص المتبقي في الحساب: ${f(d)}.${payTxt}\nبارك الله فيكم وشكرًا لثقتكم الدائمة!`
    ],
    [
      'تذكير رسمي (عربي / Français)',
      `Bonjour ${name} / السلام عليكم،\nRappel de solde chez ${S.BIZ} : ${f(d)}.\nنرجو منكم التكرم بتسوية الرصيد المتبقي البالغ ${f(d)}.${payTxt}\nMerci / شكرًا لتعاونكم.`
    ],
    [
      'رسالة شكر لعميل مميز',
      `السلام عليكم ${name}،\nشكرًا لثقتكم الدائمة بـ ${S.BIZ}! يسعدنا دائمًا خدمتكم، ولا تترددوا في التواصل معنا لأي طلب جديد.`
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
            <strong style="font-size:13.5px;min-width:0;flex:1">${title}</strong>
            <a class="btn sm p" style="flex-shrink:0" target="_blank" rel="noopener" href="${esc(href)}">${ico('whatsapp', 15)}<span>إرسال</span></a>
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
    `كشف حساب ${clientName(i)} لدى ${S.BIZ}`,
    ...l.map(v => `${v.n}: الإجمالي ${f(v.t)}، المدفوع ${f(paid(v))}، المتبقي ${f(rem(v))}`),
    `إجمالي الفواتير: ${f(totAll)}`,
    `إجمالي المدفوع: ${f(paidAll)}`,
    `إجمالي المتبقي: ${f(due(i))}`,
    ...payLines(),
    ...(!isPro() ? ['', '— أُصدر عبر منصة رَواج'] : [])
  ].join('\n');
  const waHref = phone ? wa(phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;

  open_(`
    ${invHead()}
    <h2>كشف حساب: ${esc(clientName(i))}</h2>
    <p class="mut"><bdi>${esc(phone || '—')}</bdi></p>
    <table>
      <thead><tr><th>الفاتورة</th><th>الإجمالي</th><th style="text-align:end">المتبقي</th></tr></thead>
      <tbody>
        ${l.map(v => `
          <tr>
            <td><strong>${esc(v.n)}</strong><div class="mut">${v.due} · ${statusLabel(st(v))}</div></td>
            <td><bdi>${f(v.t)}</bdi></td>
            <td style="text-align:end" class="${rem(v) > 0 ? 'overdue' : 'paid'}"><bdi>${f(rem(v))}</bdi></td>
          </tr>
        `).join('') || '<tr><td colspan="3">لا توجد فواتير معتمدة</td></tr>'}
      </tbody>
    </table>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>${t('total_billed')}</span><strong><bdi>${f(totAll)}</bdi></strong></div>
      <div class="row"><span>${t('paid_lbl')}</span><strong class="paid"><bdi>${f(paidAll)}</bdi></strong></div>
      <div class="row"><span>${t('remaining_lbl')}</span><strong class="${due(i) > 0 ? 'overdue' : 'paid'}"><bdi>${f(due(i))}</bdi></strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <a class="btn p" target="_blank" rel="noopener" href="${esc(waHref)}">${ico('whatsapp', 16)}<span>إرسال عبر واتساب</span></a>
      <button onclick="print()">طباعة / PDF</button>
    </div>
  `);
}

export function record(i) {
  const r = S.V.filter(v => v.c == i);
  open_(`
    <h2>سجل فواتير: ${esc(clientName(i))}</h2>
    ${clientNotes(i) ? `<p class="card" style="background:var(--surface-2)">${esc(clientNotes(i))}</p>` : ''}
    <table>
      ${r.map(v => `
        <tr>
          <td><strong>${esc(v.n)}</strong> · <span class="tag ${st(v)}">${statusLabel(st(v))}</span><div class="mut">${v.due}</div></td>
          <td style="text-align:end">${t('remaining_lbl')} <bdi>${f(rem(v))}</bdi></td>
          <td style="text-align:end"><button class="sm" onclick="show('${v.n}')">فتح</button></td>
        </tr>
      `).join('') || '<tr><td>لا توجد فواتير بعد.</td></tr>'}
    </table>
  `);
}

export function clientForm(i) {
  const isNew = i === undefined || i === null || i < 0;
  if (isNew && !canAddClient()) {
    return showUpgrade(
      `وصلت للحد الأقصى للعملاء (${LIMITS.clients} عميل)`,
      `الباقة الأساسية تسمح بحفظ ${LIMITS.clients} عميل. ارتقِ إلى الباقة الاحترافية لحفظ عدد غير محدود من العملاء!`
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
    <h2>${t('delete_client_btn')}: «${esc(c[0])}»؟</h2>
    ${invCount > 0 ? `
      <div class="card mt-1" style="background:var(--bad-bg);border-color:var(--bad);padding:12px 14px">
        <strong class="overdue">${invCount} ${t('invoices_count_lbl')}${remDebt > 0 ? ` (${t('remaining_lbl')}: ${f(remDebt)})` : ''}</strong>
        <p class="mut" style="margin:6px 0 0;font-size:13px">عند تأكيد الحذف، سيتم حذف العميل مع جميع فواتيره ودفعاته نهائيًا ولا يمكن التراجع.</p>
      </div>
    ` : `
      <p class="mut">سيتم حذف العميل <strong>${esc(c[0])}</strong> نهائيًا.</p>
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
        throw new Error('تعذر حذف العميل لأن لديه فواتير معتمدة محمية في قاعدة البيانات. شغّل ملف supabase/admin_and_auth.sql مرة واحدة في Supabase SQL Editor لتفعيل الحذف الكامل للعملاء وفواتيرهم.');
      }
      throw delRes.error;
    }
    if (Array.isArray(delRes.data) && delRes.data.length === 0) {
      throw new Error('قاعدة البيانات منعت حذف هذا العميل (صلاحيات الحذف). شغّل ملف supabase/admin_and_auth.sql مرة واحدة في Supabase SQL Editor لتفعيل الحذف الفوري.');
    }
  }, 'تم حذف العميل نهائيًا ✓');
}

export function saveClient(e, i) {
  e.preventDefault();
  if (i < 0 && !canAddClient()) {
    return showUpgrade(`وصلت للحد الأقصى (${LIMITS.clients} عميل)`, 'ارتقِ للاحترافية لإضافة عملاء بلا حدود.');
  }
  const x = Object.fromEntries(new FormData(e.target));
  let w = String(x.w || '').replace(/\D/g, '');
  if (w.length === 8) w = '222' + w;
  const row = { workspace_id: S.WS, name: x.n.trim(), whatsapp: w, business: (x.b || '').trim(), notes: (x.o || '').trim() };

  run(async () => {
    if (S.DEMO) {
      if (i < 0) S.C.push([row.name, row.whatsapp, row.business, row.notes, 'c-' + Date.now()]);
      else S.C[i] = [row.name, row.whatsapp, row.business, row.notes, S.C[i][4]];
      return;
    }
    ok(await (i < 0 ? S.db.from('clients').insert(row) : S.db.from('clients').update(row).eq('id', S.C[i][4])));
  });
}

