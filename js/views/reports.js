import { S, clientName, paid, rem, run } from '../state.js';
import { esc, f, day, sum, open_, ok, head } from '../utils.js';
import { lateList } from './dashboard.js';

const EXP_CATS = ['إيجار', 'رواتب', 'تسويق', 'إنترنت وفواتير', 'مشتريات', 'أخرى'];

export function reports() {
  const m = S.reportMonth || day(0).slice(0, 7);
  const allMode = m === 'all';
  const pays = S.V.flatMap(v => (v.draft ? [] : v.pay));
  const filteredPays = allMode ? pays : pays.filter(p => p.d.startsWith(m));
  const filteredEx = allMode ? S.EX : S.EX.filter(x => x.spent_on.startsWith(m));

  const inc = sum(filteredPays.map(p => p.a));
  const out = sum(filteredEx.map(x => +x.amount));
  const net = inc - out;

  const top = S.C
    .map((c, i) => [c[0], sum(S.V.filter(v => v.c == i && !v.draft).map(paid))])
    .filter(x => x[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-chart.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">التقارير والمصروفات</h2>
          <div class="mut">ملخص الأرباح والتدفق النقدي</div>
        </div>
      </div>
      <div class="row-start noprint">
        <input type="month" value="${m === 'all' ? day(0).slice(0, 7) : m}" onchange="S.reportMonth=this.value;render()" style="min-height:38px">
        <button class="sm ${allMode ? 'p' : ''}" onclick="S.reportMonth=S.reportMonth==='all'?day(0).slice(0,7):'all';render()">${allMode ? 'شهر محدد' : 'كل الأشهر'}</button>
      </div>
    </div>

    <section class="app-hero">
      <div>
        <p style="margin:0">${allMode ? 'صافي الربح الإجمالي' : 'صافي ربح شهر ' + m}</p>
        <h2 style="margin-top:6px"><bdi style="color:${net < 0 ? '#ff8a80' : '#ffca63'}">${f(net)}</bdi></h2>
        <p style="margin:8px 0 0">المحصّل: ${f(inc)} · المصروفات: ${f(out)}</p>
      </div>
      <div class="hero-art-stage">
        <img class="app-hero-img" src="assets/reports-art.jpg" alt="التقارير المالية">
      </div>
    </section>

    ${head('المصروفات (' + filteredEx.length + ')', 'expForm()', '+ مصروف جديد')}
    <div class="card">
      ${filteredEx.length
        ? filteredEx.slice().reverse().slice(0, 40).map(x => `
            <div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
              <div>
                <strong>${esc(x.title)}</strong>
                <div class="mut">${x.spent_on}</div>
              </div>
              <div class="row-start">
                <strong class="overdue">${f(+x.amount)}</strong>
                <button class="sm danger noprint" aria-label="حذف" onclick="delExp('${x.id}',this)">حذف</button>
              </div>
            </div>
          `).join('')
        : '<p class="mut">لا توجد مصروفات مسجلة في هذه الفترة.</p>'
      }
    </div>

    <div class="grid grid-2">
      <div>
        <h2>أفضل العملاء</h2>
        <div class="card">
          <table>
            ${top.map((x, idx) => `<tr><td>${idx + 1}. ${esc(x[0])}</td><td style="text-align:end;font-weight:700">${f(x[1])}</td></tr>`).join('') || '<tr><td>لا توجد دفعات بعد</td></tr>'}
          </table>
        </div>
      </div>

      <div>
        <h2>تصدير وطباعة</h2>
        <div class="card row-start">
          <button onclick="csvInvoices()">تصدير الفواتير (Excel)</button>
          <button onclick="csvExpenses()">تصدير المصروفات (Excel)</button>
          <button class="p" onclick="print()">طباعة التقرير PDF</button>
        </div>
      </div>
    </div>

    ${lateList()}
  `;
}

export function expForm() {
  open_(`
    <h2>مصروف جديد</h2>
    <form onsubmit="saveExp(event)">
      <label>الفئة
        <select name="cat">${EXP_CATS.map(c => `<option value="${c}">${c}</option>`).join('')}</select>
      </label>
      <label>الوصف <input name="title" required maxlength="100" placeholder="مثال: إيجار المكتب"></label>
      <label>المبلغ <input name="amount" type="number" min="0.01" step="0.01" required></label>
      <label>التاريخ <input name="spent_on" type="date" value="${day(0)}" required></label>
      <button class="p mt-1" style="width:100%">حفظ المصروف</button>
    </form>
  `);
}

export function saveExp(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const fullTitle = `[${x.cat}] ${x.title.trim()}`;
  run(async () => {
    if (S.DEMO) {
      S.EX.push({ id: 'e-' + Date.now(), title: fullTitle, amount: +x.amount, spent_on: x.spent_on });
      return;
    }
    ok(await S.db.from('expenses').insert({ title: fullTitle, amount: +x.amount, spent_on: x.spent_on, workspace_id: S.WS }));
  });
}

export function delExp(id, b) {
  if (!b.dataset.ok) {
    b.dataset.ok = 1;
    b.textContent = 'تأكيد الحذف';
    return;
  }
  run(async () => {
    if (S.DEMO) {
      S.EX = S.EX.filter(x => x.id !== id);
      return;
    }
    ok(await S.db.from('expenses').delete().eq('id', id));
  }, 'تم حذف المصروف');
}

function downloadCSV(filename, rows) {
  const q = x => {
    x = String(x ?? '');
    if (/^[=+\-@]/.test(x)) x = "'" + x;
    return '"' + x.replace(/"/g, '""') + '"';
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = filename;
  a.click();
}

export function csvInvoices() {
  const rows = [
    ['رقم الفاتورة', 'العميل', 'الإجمالي', 'المدفوع', 'المتبقي', 'الاستحقاق'],
    ...S.V.filter(v => !v.draft).map(v => [v.n, clientName(v.c), v.t, paid(v), rem(v), v.due])
  ];
  downloadCSV('rawaj-invoices.csv', rows);
}

export function csvExpenses() {
  const rows = [
    ['التاريخ', 'الوصف', 'المبلغ'],
    ...S.EX.map(x => [x.spent_on, x.title, x.amount])
  ];
  downloadCSV('rawaj-expenses.csv', rows);
}
