import { S, isPro, clientName, clientWa, paid, rem, st, pst, payLines } from '../state.js';
import { esc, f, M, day, ym, wa, sum } from '../utils.js';
import { invCard } from './invoices.js';

export function lateList() {
  const l = S.V.filter(v => !v.draft && st(v) === 'overdue');
  if (!l.length) return '';
  return `
    <h2>تذكير المتأخرين (${l.length})</h2>
    <div class="card">
      ${l.map(v => `
        <div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div>
            <strong>${esc(clientName(v.c))}</strong>
            <div class="mut">${esc(v.n)} · استحق في ${v.due}</div>
          </div>
          <div class="row-start">
            <span class="overdue" style="font-weight:800">${f(rem(v))}</span>
            <a class="btn sm" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), [
              `السلام عليكم ${clientName(v.c)}، تذكير ودي من ${S.BIZ}: المتبقي من الفاتورة ${v.n} هو ${f(rem(v))} وقد حل موعده في ${v.due}.`,
              ...payLines()
            ].join('\n')))}">تذكير واتساب</a>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function upcomingList() {
  const today = day(0);
  const soon = day(3);
  const u = S.V.filter(v => !v.draft && rem(v) > 0 && v.due >= today && v.due <= soon);
  if (!u.length) return '';
  return `
    <h2>فواتير تستحق قريبًا</h2>
    <div class="card">
      ${u.map(v => `
        <div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)">
          <span><strong>${esc(v.n)}</strong> · ${esc(clientName(v.c))} <span class="mut">(${v.due})</span></span>
          <span style="font-weight:700">${f(rem(v))}</span>
        </div>
      `).join('')}
    </div>
  `;
}

function checklist() {
  if (S.ADM) return '';
  const steps = [
    ['أضف بيانات المحل وحسابات الدفع', payLines().length, 'bizForm()'],
    ['أضف أول عميل', S.C.length, 'go(3);clientForm()'],
    ['أضف خدمة أو منتجًا', S.P.length, 'go(2);itemForm()'],
    ['أنشئ أول فاتورة', S.V.length, 'go(1);newForm()'],
    ...(isPro() ? [['اعتمد هوية محلك', S.BR, 'go(5)']] : [])
  ];
  const done = steps.filter(x => x[1]).length;
  if (done === steps.length) return '';
  return `
    <div class="card mt-2">
      <div class="row">
        <b>جهّز محلك: ${done} من ${steps.length}</b>
        <span class="mut">${Math.round((done / steps.length) * 100)}%</span>
      </div>
      <progress class="mt-1" max="${steps.length}" value="${done}"></progress>
      ${steps.filter(x => !x[1]).map(x => `<button class="step" onclick="${x[2]}"><span>${x[0]}</span><span>‹</span></button>`).join('')}
    </div>
  `;
}

export function dash() {
  const live = S.V.filter(v => !v.draft);
  const allPay = live.flatMap(v => v.pay.map(p => ({ ...p, v })));
  const totalInvoiced = sum(live.map(v => v.t));
  const totalCollected = sum(allPay.map(p => p.a));
  const totalRem = sum(live.map(v => rem(v)));
  const collRate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 100) : 0;
  const overdueCount = live.filter(v => st(v) === 'overdue').length;
  const thisMonth = ym();
  const monthInc = sum(allPay.filter(p => p.d.startsWith(thisMonth)).map(p => p.a));

  const months = [...Array(6)].map((_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 5 + i);
    const k = d.toLocaleDateString('en-CA').slice(0, 7);
    const inc = sum(allPay.filter(p => p.d.startsWith(k)).map(p => p.a));
    const exp = sum(S.EX.filter(x => x.spent_on.startsWith(k)).map(x => x.amount));
    return [k, inc, exp];
  });
  const maxVal = Math.max(1, ...months.flatMap(m => [m[1], m[2]]));

  const cards = [
    ['إجمالي المحصّل', f(totalCollected), `هذا الشهر: ${f(monthInc)}`],
    ['المتبقي للتحصيل', f(totalRem), `نسبة التحصيل: ${collRate}%`],
    S.ADM
      ? ['صفحات مؤجرة نشطة', S.P.filter(p => pst(p) === 'rented').length, `من أصل ${S.P.length} صفحة`]
      : ['العملاء', S.C.length, `${live.length} فاتورة نشطة`],
    ['فواتير متأخرة', overdueCount, overdueCount ? 'تحتاج متابعة' : 'لا توجد متأخرات']
  ];

  // Payment methods breakdown
  const byMethod = Object.entries(M).map(([k, label]) => [
    label,
    sum(allPay.filter(p => p.m === k).map(p => p.a))
  ]).filter(x => x[1] > 0);

  return `
    <section class="hero">
      <div>
        <h2>${S.ADM ? 'تحصيلك واضح، وصفحاتك منظمة' : esc(S.BIZ)}</h2>
        <p>${S.ADM ? 'رَواج، نجعل محلك يُرى — إدارة كاملة للفواتير والصفحات' : 'إدارة احترافية للفواتير والتحصيل والعملاء في مكان واحد.'}</p>
        <div class="hero-actions">
          <button class="acc" onclick="go(1);newForm()">+ إنشاء فاتورة</button>
          <button class="ghost" onclick="go(3);clientForm()">+ عميل جديد</button>
          <button class="ghost" onclick="go(7)">التقارير</button>
        </div>
      </div>
    </section>

    <div class="grid grid-4">
      ${cards.map(c => `
        <div class="card kpi">
          <span class="mut">${c[0]}</span>
          <b>${c[1]}</b>
          <span class="mut" style="font-size:12px">${c[2]}</span>
        </div>
      `).join('')}
    </div>

    ${checklist()}
    ${lateList()}
    ${upcomingList()}

    <h2>التحصيل والمصروفات (آخر 6 أشهر)</h2>
    <div class="card">
      <div class="chart-legend">
        <span class="lg-inc">المحصّل</span>
        <span class="lg-exp">المصروفات</span>
      </div>
      <div class="chart-wrap">
        ${months.map(([k, inc, exp]) => `
          <div class="chart-col" title="${k}: محصّل ${f(inc)} | مصروفات ${f(exp)}">
            <span class="mut" style="font-size:11px">${inc ? Math.round(inc / 1000) + 'k' : ''}</span>
            <div class="chart-bars">
              <div class="chart-bar-inc" style="height:${Math.round((inc / maxVal) * 120)}px"></div>
              <div class="chart-bar-exp" style="height:${Math.round((exp / maxVal) * 120)}px"></div>
            </div>
            <span>${k.slice(5)}</span>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="grid grid-2">
      <div>
        <h2>أحدث الدفعات</h2>
        <div class="card">
          ${allPay.length
            ? `<table>${allPay.slice().sort((a, b) => b.d.localeCompare(a.d)).slice(0, 5).map(p => `
                <tr>
                  <td>
                    <strong>${esc(clientName(p.v.c))}</strong>
                    <div class="mut">${p.d} · ${M[p.m] || p.m}</div>
                  </td>
                  <td style="text-align:end;font-weight:700">${f(p.a)}</td>
                </tr>
              `).join('')}</table>`
            : '<p class="mut">لا توجد دفعات مسجلة بعد.</p>'
          }
        </div>
      </div>

      <div>
        <h2>توزيع طرق الدفع</h2>
        <div class="card">
          ${byMethod.length
            ? byMethod.map(([label, amt]) => {
                const pct = totalCollected > 0 ? Math.round((amt / totalCollected) * 100) : 0;
                return `
                  <div style="margin-bottom:10px">
                    <div class="row" style="font-size:14px">
                      <span>${label}</span>
                      <strong>${f(amt)} (${pct}%)</strong>
                    </div>
                    <div class="bar"><i style="width:${pct}%"></i></div>
                  </div>
                `;
              }).join('')
            : '<p class="mut">سيظهر توزيع بنكيلي وسداد ومصرفي هنا بعد أول دفعة.</p>'
          }
        </div>
      </div>
    </div>

    <h2>أحدث الفواتير</h2>
    ${S.V.length
      ? S.V.slice(-4).reverse().map(invCard).join('')
      : '<div class="card empty"><b>لا توجد فواتير بعد</b>ابدأ بإنشاء أول فاتورة لعملائك.</div>'
    }
  `;
}
