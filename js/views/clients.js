import { S, isPro, clientName, clientWa, clientNotes, paid, rem, st, due, payLines, run } from '../state.js';
import { esc, f, L, wa, open_, ok, sum } from '../utils.js';
import { LIMITS, canAddClient, showUpgrade, requirePro, proTag } from '../plans.js';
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
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">العملاء ودفتر الديون (${S.C.length})</h2>
          <div class="mut">${isPro() ? `إجمالي الديون: ${f(totalDebt)} (${debtorsCount} عملاء)` : `الحد في الأساسية: ${S.C.length} من ${LIMITS.clients} عملاء`}</div>
        </div>
      </div>
      <button class="p" onclick="clientForm()">+ عميل جديد</button>
    </div>

    ${totalDebt > 0 ? `
      <div class="card item" style="background:linear-gradient(135deg,var(--bad-bg),var(--surface));border-color:color-mix(in srgb,var(--bad) 25%,var(--line))">
        <div class="row">
          <div>
            <span class="mut">إجمالي المتبقي عند العملاء (الديون)</span>
            <strong class="overdue" style="display:block;font-size:22px">${f(totalDebt)}</strong>
          </div>
          <span class="tag overdue">${debtorsCount} عملاء عليهم متبقي</span>
        </div>
      </div>
    ` : ''}

    <div class="row" style="margin-bottom:10px">
      <div class="search-box" style="flex:1;margin:0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
        <input type="search" value="${esc(S.clientSearch)}" placeholder="ابحث باسم العميل أو النشاط أو الرقم..." oninput="S.clientSearch=this.value;render()">
      </div>
      <select aria-label="ترتيب العملاء" onchange="S.clientSort=this.value;render()" style="width:auto">
        <option value="due_desc" ${S.clientSort === 'due_desc' ? 'selected' : ''}>الأعلى متبقيًا</option>
        <option value="paid_desc" ${S.clientSort === 'paid_desc' ? 'selected' : ''}>الأكثر شراءً</option>
        <option value="name_asc" ${S.clientSort === 'name_asc' ? 'selected' : ''}>الاسم (أ-ي)</option>
        <option value="recent" ${S.clientSort === 'recent' ? 'selected' : ''}>الأحدث</option>
      </select>
    </div>

    ${list.length
      ? list.map(({ c, i, d, totalPaid }) => {
          const invCount = S.V.filter(v => v.c == i && !v.draft).length;
          const initial = (c[0] || 'ع').trim()[0];
          const isVip = totalPaid >= 15000;
          return `
            <div class="card item">
              <div class="row">
                <div class="row-start">
                  <div class="avatar">${esc(initial)}</div>
                  <div>
                    <div class="row-start" style="gap:6px">
                      <strong style="font-size:16.5px">${esc(c[0])}</strong>
                      ${isVip ? '<span class="pro-pill">VIP</span>' : ''}
                    </div>
                    <div class="mut">${c[2] ? esc(c[2]) + ' · ' : ''}<bdi>${esc(c[1])}</bdi> · ${invCount} فواتير</div>
                  </div>
                </div>
                <span class="tag ${d > 0 ? 'overdue' : 'paid'}">${d > 0 ? 'متبقي ' + f(d) : 'خالص'}</span>
              </div>
              <div class="row-start mt-2">
                <button class="sm p" onclick="newForm(${i})">+ فاتورة</button>
                <button class="sm" onclick="statement(${i})">كشف حساب</button>
                <button class="sm" onclick="waTemplates(${i})">رسائل واتساب ${proTag()}</button>
                <button class="sm" onclick="clientForm(${i})">تعديل</button>
                <button class="sm danger" onclick="confirmDelClient(${i})">حذف</button>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا يوجد عملاء</b>أضف أول عميل لتبدأ بإصدار الفواتير.</div>'
    }
  `;
}

export function waTemplates(i) {
  if (!requirePro(
    'قوالب رسائل واتساب الذكية',
    'أرسل تذكيرات لطيفة أو عاجلة أو رسائل شكر وعروض خاصة لعملائك بضغطة واحدة في الباقة الاحترافية.'
  )) return;

  const name = clientName(i);
  const d = due(i);
  const templates = [
    [
      'تذكير لطيف بالمتبقي',
      `السلام عليكم ${name}، نرجو أن تكونوا بخير.\nتذكير لطيف من ${S.BIZ} بخصوص الرصيد المتبقي (${f(d)}).\n${payLines().join('\n')}\nشكرًا لتعاونكم!`
    ],
    [
      'تذكير عاجل بالسداد',
      `السلام عليكم ${name}،\nنرجو منكم التكرم بتسوية المتبقي لدى ${S.BIZ} والبالغ ${f(d)} في أقرب وقت ممكن.\n${payLines().join('\n')}`
    ],
    [
      'رسالة شكر لعميل مميز',
      `السلام عليكم ${name}،\nشكرًا لثقتكم الدائمة بـ ${S.BIZ}! يسعدنا دائمًا خدمتكم، ولا تترددوا في التواصل معنا لأي طلب جديد.`
    ],
    [
      'عرض خاص / تخفيض',
      `السلام عليكم ${name}،\nلدينا عرض خاص لعملائنا المميزين في ${S.BIZ} هذا الأسبوع! تواصل معنا الآن لمعرفة التفاصيل.`
    ]
  ];

  open_(`
    <h2>رسائل واتساب جاهزة: ${esc(name)}</h2>
    <p class="mut">اختر الرسالة لإرسالها فورًا عبر واتساب:</p>
    ${templates.map(([title, msg]) => `
      <div class="card item" style="padding:12px 14px">
        <div class="row">
          <strong>${title}</strong>
          <a class="btn sm p" target="_blank" rel="noopener" href="${esc(wa(clientWa(i), msg))}">إرسال</a>
        </div>
        <p class="mut" style="margin:6px 0 0;white-space:pre-line;font-size:12.5px">${esc(msg)}</p>
      </div>
    `).join('')}
  `);
}

export function statement(i) {
  const l = S.V.filter(v => v.c == i && !v.draft);
  const totAll = l.reduce((a, v) => a + v.t, 0);
  const paidAll = l.reduce((a, v) => a + paid(v), 0);
  const text = [
    `كشف حساب ${clientName(i)} لدى ${S.BIZ}`,
    ...l.map(v => `${v.n}: الإجمالي ${f(v.t)}، المدفوع ${f(paid(v))}، المتبقي ${f(rem(v))}`),
    `إجمالي الفواتير: ${f(totAll)}`,
    `إجمالي المدفوع: ${f(paidAll)}`,
    `إجمالي المتبقي: ${f(due(i))}`,
    ...payLines(),
    ...(!isPro() ? ['', '— أُصدر عبر منصة رَواج'] : [])
  ].join('\n');

  open_(`
    ${invHead()}
    <h2>كشف حساب: ${esc(clientName(i))}</h2>
    <p class="mut"><bdi>${esc(clientWa(i))}</bdi></p>
    <table>
      <thead><tr><th>الفاتورة</th><th>الإجمالي</th><th style="text-align:end">المتبقي</th></tr></thead>
      <tbody>
        ${l.map(v => `
          <tr>
            <td><strong>${esc(v.n)}</strong><div class="mut">${v.due} · ${L[st(v)]}</div></td>
            <td>${f(v.t)}</td>
            <td style="text-align:end" class="${rem(v) > 0 ? 'overdue' : 'paid'}">${f(rem(v))}</td>
          </tr>
        `).join('') || '<tr><td colspan="3">لا توجد فواتير معتمدة</td></tr>'}
      </tbody>
    </table>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>إجمالي الفواتير</span><strong>${f(totAll)}</strong></div>
      <div class="row"><span>إجمالي المدفوع</span><strong class="paid">${f(paidAll)}</strong></div>
      <div class="row"><span>المتبقي المستحق</span><strong class="${due(i) > 0 ? 'overdue' : 'paid'}">${f(due(i))}</strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <a class="btn p" target="_blank" rel="noopener" href="${esc(wa(clientWa(i), text))}">إرسال عبر واتساب</a>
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
          <td><strong>${esc(v.n)}</strong> · <span class="tag ${st(v)}">${L[st(v)]}</span><div class="mut">${v.due}</div></td>
          <td style="text-align:end">المتبقي ${f(rem(v))}</td>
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
      `وصلت للحد الأقصى للعملاء (${LIMITS.clients} عملاء)`,
      'الباقة الأساسية تسمح بحفظ 8 عملاء فقط. ارتقِ إلى الباقة الاحترافية لحفظ عدد غير محدود من العملاء مع تتبع VIP وقوالب واتساب!'
    );
  }
  const c = S.C[i] || ['', '', '', ''];
  open_(`
    <h2>${S.C[i] ? 'تعديل العميل' : 'عميل جديد'}</h2>
    <form onsubmit="saveClient(event,${i ?? -1})">
      <label>الاسم <input name="n" required value="${esc(c[0])}"></label>
      <label>رقم واتساب <input name="w" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" placeholder="مثال: 46123456" required value="${esc(c[1])}"></label>
      <label>النشاط التجاري <input name="b" value="${esc(c[2])}"></label>
      <label>ملاحظات <input name="o" value="${esc(c[3])}"></label>
      <button class="p mt-1" style="width:100%">حفظ العميل</button>
    </form>
    ${!isNew ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="confirmDelClient(${i})">حذف العميل</button>` : ''}
  `);
}

export function confirmDelClient(i) {
  const c = S.C[i];
  if (!c) return;
  const invs = S.V.filter(v => v.c == i);
  const invCount = invs.length;
  const remDebt = due(i);
  open_(`
    <h2>حذف العميل «${esc(c[0])}»؟</h2>
    ${invCount > 0 ? `
      <div class="card mt-1" style="background:var(--bad-bg);border-color:color-mix(in srgb,var(--bad) 30%,var(--line));padding:12px 14px">
        <strong class="overdue">تنبيه: هذا العميل لديه ${invCount} ${invCount === 1 ? 'فاتورة' : 'فواتير'} مسجّلة${remDebt > 0 ? ` (متبقي ${f(remDebt)})` : ''}.</strong>
        <p class="mut" style="margin:6px 0 0;font-size:13px">عند تأكيد الحذف، سيتم حذف العميل مع جميع فواتيره ودفعاته نهائيًا ولا يمكن التراجع.</p>
      </div>
    ` : `
      <p class="mut">سيتم حذف العميل <strong>${esc(c[0])}</strong> نهائيًا من قائمة العملاء.</p>
    `}
    <div class="grid mt-2">
      <button type="button" class="danger" onclick="doDelClient(${i})">نعم، احذف نهائيًا</button>
      <button type="button" onclick="dlg.close()">إلغاء</button>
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

    // 1. Preferred atomic RPC (handles all foreign keys & non-draft invoices safely)
    try {
      const rpcRes = await S.db.rpc('delete_client_cascade', { p_client_id: id });
      if (!rpcRes.error) return;
    } catch (_) {}

    // 2. Fallback: direct ordered cleanup for workspaces before SQL RPC is applied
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
    return showUpgrade(`وصلت للحد الأقصى (${LIMITS.clients} عملاء)`, 'ارتقِ للاحترافية لإضافة عملاء بلا حدود.');
  }
  const x = Object.fromEntries(new FormData(e.target));
  let w = x.w.replace(/\D/g, '');
  if (w.length === 8) w = '222' + w;
  const row = { workspace_id: S.WS, name: x.n.trim(), whatsapp: w, business: x.b.trim(), notes: x.o.trim() };

  run(async () => {
    if (S.DEMO) {
      if (i < 0) S.C.push([row.name, row.whatsapp, row.business, row.notes, 'c-' + Date.now()]);
      else S.C[i] = [row.name, row.whatsapp, row.business, row.notes, S.C[i][4]];
      return;
    }
    ok(await (i < 0 ? S.db.from('clients').insert(row) : S.db.from('clients').update(row).eq('id', S.C[i][4])));
  });
}
