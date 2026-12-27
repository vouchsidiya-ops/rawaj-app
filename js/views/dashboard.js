import { S, isPro, clientName, clientWa, rem, st, payLines } from '../state.js';
import { esc, f, ym, wa, sum } from '../utils.js';
import { invCard } from './invoices.js';

export function lateList() {
  const l = S.V.filter(v => !v.draft && st(v) === 'overdue');
  if (!l.length) return '';
  return `
    <h2>متأخرة عن الموعد (${l.length})</h2>
    <div class="card">
      ${l.map(v => `
        <div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div>
            <strong>${esc(clientName(v.c))}</strong>
            <div class="mut">${esc(v.n)} · استحق ${v.due}</div>
          </div>
          <div class="row-start">
            <span class="overdue" style="font-weight:800">${f(rem(v))}</span>
            <button class="sm acc" onclick="payForm('${v.n}','partial')">دفع جزئي</button>
            <a class="btn sm" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), [
              `السلام عليكم ${clientName(v.c)}، تذكير ودي من ${S.BIZ}: المتبقي من الفاتورة ${v.n} هو ${f(rem(v))} وقد حل موعده في ${v.due}.`,
              ...payLines()
            ].join('\n')))}">تذكير</a>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function checklist() {
  if (S.ADM) return '';
  const steps = [
    ['بيانات المحل والدفع', payLines().length, 'bizForm()'],
    ['أضف أول عميل', S.C.length, 'go(3);clientForm()'],
    ['أضف خدمة أو منتج', S.P.length, 'go(2);itemForm()'],
    ['أنشئ أول فاتورة', S.V.length, 'go(1);newForm()'],
    ...(isPro() ? [['اعتمد هوية محلك', S.BR, 'go(5)']] : [])
  ];
  const done = steps.filter(x => x[1]).length;
  if (done === steps.length) return '';
  return `
    <div class="card mt-2">
      <div class="row">
        <b>إعداد حسابك (${done}/${steps.length})</b>
        <span class="mut">${Math.round((done / steps.length) * 100)}%</span>
      </div>
      <progress class="mt-1" max="${steps.length}" value="${done}"></progress>
      ${steps.filter(x => !x[1]).slice(0, 2).map(x => `<button class="step" onclick="${x[2]}"><span>${x[0]}</span><span>‹</span></button>`).join('')}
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
  const monthInc = sum(allPay.filter(p => p.d.startsWith(ym())).map(p => p.a));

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

  return `
    <section class="app-hero">
      <div>
        <h2>${S.ADM ? 'رَواج — إدارة التحصيل' : esc(S.BIZ)}</h2>
        <p>تحكم ذكي بالفواتير والدفعات الجزئية والكاملة في لحظات.</p>
        <div class="hero-meter">
          <div class="row" style="font-size:13px">
            <span>نسبة التحصيل الإجمالية</span>
            <strong style="color:#ffca63">${collRate}%</strong>
          </div>
          <div class="hero-meter-bar"><i style="width:${collRate}%"></i></div>
        </div>
        <div class="row-start">
          <button class="acc" onclick="go(1);newForm()">+ فاتورة جديدة</button>
          <button class="sm" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.22);box-shadow:none" onclick="quickPartialPicker()">دفع جزئي سريع</button>
        </div>
      </div>
      <div class="hero-art-stage">
        <img class="app-hero-img" src="assets/hero.jpg" alt="رَواج للفواتير">
      </div>
    </section>

    <div class="quick-pills">
      <button class="quick-pill" onclick="go(1);newForm()">
        <span class="tile-3d"><img src="assets/ico-invoice.jpg" alt=""></span>
        <span>فاتورة جديدة</span>
      </button>
      <button class="quick-pill" onclick="quickPartialPicker()">
        <span class="tile-3d"><img src="assets/ico-partial.jpg" alt=""></span>
        <span>دفع جزئي</span>
      </button>
      <button class="quick-pill" onclick="go(3);clientForm()">
        <span class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></span>
        <span>عميل جديد</span>
      </button>
      <button class="quick-pill" onclick="go(7)">
        <span class="tile-3d"><img src="assets/ico-chart.jpg" alt=""></span>
        <span>التقارير</span>
      </button>
    </div>

    <div class="grid">
      <div class="card kpi">
        <div class="tile-3d"><img src="assets/ico-wallet.jpg" alt=""></div>
        <span class="mut">المحصّل</span>
        <b class="paid">${f(totalCollected)}</b>
        <span class="mut">هذا الشهر: ${f(monthInc)}</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d"><img src="assets/ico-clock.jpg" alt=""></div>
        <span class="mut">المتبقي للتحصيل</span>
        <b class="${totalRem > 0 ? 'overdue' : ''}">${f(totalRem)}</b>
        <span class="mut">${live.filter(v => rem(v) > 0).length} فواتير مفتوحة</span>
      </div>
    </div>

    ${checklist()}
    ${lateList()}

    <h2>الأداء الشهري</h2>
    <div class="card">
      <div class="chart-legend">
        <span class="lg-inc">المحصّل</span>
        <span class="lg-exp">المصروفات</span>
      </div>
      <div class="chart-wrap">
        ${months.map(([k, inc, exp]) => `
          <div class="chart-col">
            <span class="mut" style="font-size:11px">${inc ? Math.round(inc / 1000) + 'k' : ''}</span>
            <div class="chart-bars">
              <div class="chart-bar-inc" style="height:${Math.round((inc / maxVal) * 110)}px"></div>
              <div class="chart-bar-exp" style="height:${Math.round((exp / maxVal) * 110)}px"></div>
            </div>
            <span>${k.slice(5)}</span>
          </div>
        `).join('')}
      </div>
    </div>

    <h2>أحدث الفواتير</h2>
    ${S.V.length
      ? S.V.slice(-3).reverse().map(invCard).join('')
      : `<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد فواتير بعد</b>اضغط على "فاتورة جديدة" للبدء.</div>`
    }
  `;
}
