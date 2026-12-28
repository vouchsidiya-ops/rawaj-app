import { S, isPro, clientName, paid, rem, run } from '../state.js';
import { esc, f, M, day, sum, open_, ok, head } from '../utils.js';
import { requirePro, getTrialStatus } from '../plans.js';
import { lateList } from './dashboard.js';

const EXP_CATS = ['إيجار', 'رواتب', 'تسويق', 'إنترنت وفواتير', 'مشتريات', 'أخرى'];

export function reports() {
  const m = S.reportMonth || day(0).slice(0, 7);
  const allMode = m === 'all';
  const live = S.V.filter(v => !v.draft);
  const pays = live.flatMap(v => v.pay);
  const filteredPays = allMode ? pays : pays.filter(p => p.d.startsWith(m));
  const filteredEx = allMode ? S.EX : S.EX.filter(x => x.spent_on.startsWith(m));

  const inc = sum(filteredPays.map(p => p.a));
  const out = sum(filteredEx.map(x => +x.amount));
  const net = inc - out;
  const margin = inc > 0 ? Math.round((net / inc) * 100) : 0;
  const avgInv = live.length ? Math.round(sum(live.map(v => v.t)) / live.length) : 0;
  const trialActive = !isPro() && getTrialStatus().active && getTrialStatus().started;

  if (!isPro() && !trialActive) {
    return `
      <div class="page-head-3d">
        <div class="row-start">
          <div class="tile-3d"><img src="assets/ico-chart.jpg" alt=""></div>
          <div>
            <h2 style="margin:0">التقارير والمصروفات</h2>
            <div class="mut">ملخص التحصيل للشهر الحالي</div>
          </div>
        </div>
        <button class="sm acc" onclick="plans()">افتح التقارير PRO</button>
      </div>

      <section class="app-hero">
        <div>
          <p style="margin:0">المحصّل هذا الشهر (${day(0).slice(0, 7)})</p>
          <h2 style="margin-top:6px"><bdi style="color:#ffca63">${f(inc)}</bdi></h2>
          <p style="margin:8px 0 0">لمعرفة صافي ربحك الحقيقي وتتبع المصروفات وتصدير Excel، ارتقِ للاحترافية.</p>
        </div>
        <div class="hero-art-stage">
          <img class="app-hero-img" src="assets/reports-art.jpg" alt="التقارير المالية">
        </div>
      </section>

      <div class="pro-lock-wrap mt-2">
        <div class="pro-lock-blur">
          <div class="grid">
            <div class="card kpi"><span class="mut">صافي الربح</span><b class="paid">${f(inc || 18500)}</b></div>
            <div class="card kpi"><span class="mut">هامش الربح</span><b>74%</b></div>
          </div>
          <div class="card mt-2">
            <strong>المصروفات وأكثر الخدمات ربحية</strong>
            <div class="bar mt-2"><i style="width:72%"></i></div>
            <div class="bar mt-1"><i style="width:45%"></i></div>
          </div>
        </div>
        <div class="pro-lock-overlay">
          <div class="tile-3d"><img src="assets/ico-pro.jpg" alt=""></div>
          <h3>تحليلات الأرباح والمصروفات وتصدير Excel</h3>
          <p class="mut">اعرف ربحك الصافي الحقيقي، تتبع كل مصروفات محلك، وصدّر تقاريرك إلى Excel وواتساب في الباقة الاحترافية.</p>
          <button class="acc" onclick="showUpgrade('التقارير المالية والمصروفات وتصدير Excel','افتح حساب صافي الربح، تتبع المصروفات، تحليل طرق الدفع، وتصدير Excel في الباقة الاحترافية.')">افتح الميزة في الباقة الاحترافية</button>
        </div>
      </div>

      ${lateList()}
    `;
  }

  const topClients = S.C
    .map((c, i) => [c[0], sum(live.filter(v => v.c == i).map(paid))])
    .filter(x => x[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  // Top services revenue
  const svcMap = {};
  for (const v of live) {
    const items = (v.items && v.items.length) ? v.items : [{ description: v.desc || 'خدمة', unit_price: v.t }];
    for (const it of items) {
      const k = it.description.replace(/\s*\(×\d+\).*$/, '').trim();
      svcMap[k] = (svcMap[k] || 0) + Number(it.unit_price || 0);
    }
  }
  const topServices = Object.entries(svcMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxSvc = Math.max(1, ...topServices.map(x => x[1]));

  // Payment methods breakdown
  const byMethod = Object.entries(M)
    .map(([k, lbl]) => [lbl, sum(filteredPays.filter(p => p.m === k).map(p => p.a))])
    .filter(x => x[1] > 0)
    .sort((a, b) => b[1] - a[1]);

  const summaryWa = [
    `📊 ملخص أداء ${S.BIZ} (${allMode ? 'إجمالي' : m}):`,
    `• المحصّل: ${f(inc)}`,
    `• المصروفات: ${f(out)}`,
    `• صافي الربح: ${f(net)} (هامش ${margin}%)`,
    `• متوسط الفاتورة: ${f(avgInv)}`
  ].join('\n');

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-chart.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">التقارير والمصروفات</h2>
          <div class="mut">ملخص الأرباح والتدفق النقدي وتحليلات المتجر</div>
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

    <div class="grid">
      <div class="card kpi">
        <span class="mut">هامش الربح</span>
        <b class="${margin >= 0 ? 'paid' : 'overdue'}">${margin}%</b>
        <span class="mut">من إجمالي التحصيل</span>
      </div>
      <div class="card kpi">
        <span class="mut">متوسط قيمة الفاتورة</span>
        <b>${f(avgInv)}</b>
        <span class="mut">عبر ${live.length} فواتير معتمدة</span>
      </div>
    </div>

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
        <h2>أكثر الخدمات مبيعًا</h2>
        <div class="card">
          ${topServices.length
            ? topServices.map(([name, val]) => `
                <div style="margin-bottom:10px">
                  <div class="row" style="font-size:13.5px"><span>${esc(name)}</span><strong>${f(val)}</strong></div>
                  <div class="bar"><i style="width:${Math.round((val / maxSvc) * 100)}%"></i></div>
                </div>
              `).join('')
            : '<p class="mut">لا توجد بيانات كافية بعد.</p>'
          }
        </div>
      </div>

      <div>
        <h2>توزيع طرق الدفع</h2>
        <div class="card">
          ${byMethod.length
            ? byMethod.map(([lbl, val]) => {
                const pct = inc > 0 ? Math.round((val / inc) * 100) : 0;
                return `
                  <div style="margin-bottom:10px">
                    <div class="row" style="font-size:13.5px"><span>${lbl}</span><strong>${f(val)} (${pct}%)</strong></div>
                    <div class="bar"><i style="width:${pct}%"></i></div>
                  </div>
                `;
              }).join('')
            : '<p class="mut">لا توجد دفعات في هذه الفترة.</p>'
          }
        </div>
      </div>
    </div>

    <div class="grid grid-2">
      <div>
        <h2>أفضل العملاء</h2>
        <div class="card">
          <table>
            ${topClients.map((x, idx) => `<tr><td>${idx + 1}. ${esc(x[0])}</td><td style="text-align:end;font-weight:700">${f(x[1])}</td></tr>`).join('') || '<tr><td>لا توجد دفعات بعد</td></tr>'}
          </table>
        </div>
      </div>

      <div>
        <h2>تصدير ومشاركة</h2>
        <div class="card row-start">
          <button onclick="csvInvoices()">تصدير الفواتير (Excel)</button>
          <button onclick="csvExpenses()">تصدير المصروفات (Excel)</button>
          <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(summaryWa)}">ملخص واتساب</a>
          <button class="p" onclick="print()">طباعة PDF</button>
        </div>
      </div>
    </div>

    ${lateList()}
  `;
}

export function expForm() {
  if (!requirePro('تتبع المصروفات وحساب الربح الصافي', 'سجّل كل مصروفات محلك واعرف ربحك الحقيقي لحظة بلحظة في الباقة الاحترافية.')) return;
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
  if (!requirePro('تصدير الفواتير إلى Excel', 'صدّر كل فواتيرك بضغطة زر إلى Excel في الباقة الاحترافية.')) return;
  const rows = [
    ['رقم الفاتورة', 'العميل', 'الإجمالي', 'المدفوع', 'المتبقي', 'الاستحقاق'],
    ...S.V.filter(v => !v.draft).map(v => [v.n, clientName(v.c), v.t, paid(v), rem(v), v.due])
  ];
  downloadCSV('rawaj-invoices.csv', rows);
}

export function csvExpenses() {
  if (!requirePro('تصدير المصروفات إلى Excel', 'صدّر سجل مصروفاتك كاملًا إلى Excel في الباقة الاحترافية.')) return;
  const rows = [
    ['التاريخ', 'الوصف', 'المبلغ'],
    ...S.EX.map(x => [x.spent_on, x.title, x.amount])
  ];
  downloadCSV('rawaj-expenses.csv', rows);
}
