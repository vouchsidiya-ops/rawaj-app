import { S, clientName, clientWa, clientNotes, paid, rem, st, due, payLines, run } from '../state.js';
import { esc, f, L, wa, open_, ok, head } from '../utils.js';
import { invHead, newForm } from './invoices.js';

export function clients() {
  const q = (S.clientSearch || '').trim().toLowerCase();
  const list = S.C
    .map((c, i) => ({ c, i, d: due(i) }))
    .filter(({ c }) => !q || c[0].toLowerCase().includes(q) || (c[1] || '').includes(q) || (c[2] || '').toLowerCase().includes(q));

  if (S.clientSort === 'due_desc') list.sort((a, b) => b.d - a.d);
  else if (S.clientSort === 'name_asc') list.sort((a, b) => a.c[0].localeCompare(b.c[0], 'ar'));

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">العملاء (${S.C.length})</h2>
          <div class="mut">إدارة الحسابات وكشوفات المتبقي</div>
        </div>
      </div>
      <button class="p" onclick="clientForm()">+ عميل جديد</button>
    </div>
    <div class="row mb-2" style="margin-bottom:10px">
      <div class="search-box" style="flex:1;margin:0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
        <input type="search" value="${esc(S.clientSearch)}" placeholder="ابحث باسم العميل أو النشاط أو الرقم..." oninput="S.clientSearch=this.value;render()">
      </div>
      <select aria-label="ترتيب العملاء" onchange="S.clientSort=this.value;render()" style="width:auto">
        <option value="due_desc" ${S.clientSort === 'due_desc' ? 'selected' : ''}>الأعلى متبقيًا</option>
        <option value="name_asc" ${S.clientSort === 'name_asc' ? 'selected' : ''}>الاسم (أ-ي)</option>
        <option value="recent" ${S.clientSort === 'recent' ? 'selected' : ''}>الأحدث</option>
      </select>
    </div>

    ${list.length
      ? list.map(({ c, i, d }) => {
          const invCount = S.V.filter(v => v.c == i && !v.draft).length;
          const initial = (c[0] || 'ع').trim()[0];
          return `
            <div class="card item">
              <div class="row">
                <div class="row-start">
                  <div class="avatar">${esc(initial)}</div>
                  <div>
                    <strong style="font-size:16.5px">${esc(c[0])}</strong>
                    <div class="mut">${c[2] ? esc(c[2]) + ' · ' : ''}<bdi>${esc(c[1])}</bdi> · ${invCount} فواتير</div>
                  </div>
                </div>
                <span class="tag ${d > 0 ? 'overdue' : 'paid'}">${d > 0 ? 'متبقي ' + f(d) : 'خالص'}</span>
              </div>
              <div class="row-start mt-2">
                <button class="sm p" onclick="newForm(${i})">+ فاتورة</button>
                <button class="sm" onclick="statement(${i})">كشف حساب</button>
                <button class="sm" onclick="clientForm(${i})">تعديل</button>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا يوجد عملاء</b>أضف أول عميل لتبدأ بإصدار الفواتير.</div>'
    }
  `;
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
    ...payLines()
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
  `);
}

export function saveClient(e, i) {
  e.preventDefault();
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
