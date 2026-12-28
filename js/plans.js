import { S, isPro } from './state.js';
import { esc, ym, open_, toast } from './utils.js';

export const LIMITS = {
  invoicesPerMonth: 10,
  clients: 8,
  services: 6,
  itemsPerInvoice: 1,
  partialPaysPerInvoice: 1
};

export function monthlyInvoiceCount() {
  const m = ym();
  return S.V.filter(v => (v.created_at ? v.created_at.startsWith(m) : String(v.due || '').startsWith(m))).length;
}

export function canAddInvoice() {
  return isPro() || monthlyInvoiceCount() < LIMITS.invoicesPerMonth;
}

export function canAddClient() {
  return isPro() || S.C.length < LIMITS.clients;
}

export function canAddService() {
  return isPro() || S.P.length < LIMITS.services;
}

export function proTag() {
  return isPro() ? '' : '<span class="pro-pill">PRO</span>';
}

export function upgradeWaLink(feature = '') {
  const n = (S.SET.whatsapp || '22227690914').replace(/\D/g, '') || '22227690914';
  const num = n.length === 8 ? '222' + n : n;
  const text = `السلام عليكم، أريد الترقية إلى الباقة الاحترافية (بلا قيود) لحساب «${S.BIZ}» في منصة رَواج.${feature ? '\nالميزة المطلوبة: ' + feature : ''}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

export function showUpgrade(featureTitle = 'الباقة الاحترافية بلا قيود', reasonText = '') {
  const link = upgradeWaLink(featureTitle);
  open_(`
    <div class="upgrade-hero">
      <div class="tile-3d lg"><img src="assets/ico-pro.jpg" alt="PRO"></div>
      <div>
        <span class="pro-pill lg">الباقة الاحترافية · PRO</span>
        <h2 style="margin:6px 0 4px;color:#fff">${esc(featureTitle)}</h2>
        <p style="margin:0;color:#d2e5e9;font-size:13.5px">${esc(reasonText || 'افتح جميع أدوات التجار الاحترافية بدون أي قيود شهرية.')}</p>
      </div>
    </div>

    <div class="upgrade-perks">
      <div class="perk"><strong>∞</strong><span>فواتير وعملاء وخدمات بلا أي حدود</span></div>
      <div class="perk"><strong>✦</strong><span>شعارك وهويتك وألوانك على الفواتير (بدون علامة رَواج)</span></div>
      <div class="perk"><strong>⚡</strong><span>كاشير البيع السريع + فواتير متعددة البنود + خصومات</span></div>
      <div class="perk"><strong>📊</strong><span>تقارير الأرباح والمصروفات وتصدير Excel ونسخ احتياطي</span></div>
      <div class="perk"><strong>🖼</strong><span>بطاقة فاتورة مصورة PNG + بطاقة دفع بنكيلي وسداد + إيصال واتساب</span></div>
      <div class="perk"><strong>🤖</strong><span>وكيل الذكاء الاصطناعي للهوية + <strong>وكيل واتساب للرد والطلبات (40 رسالة/شهر)</strong></span></div>
    </div>

    ${S.SET.pro_price ? `<div class="upgrade-price"><span>الاشتراك الشهري</span><strong>${esc(S.SET.pro_price)}</strong></div>` : ''}

    <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
      ${S.DEMO
        ? `<button class="acc" onclick="toggleDemoPlan('pro');dlg.close()">تفعيل الباقة الاحترافية الآن (في المعاينة)</button>`
        : ''
      }
      ${link
        ? `<a class="btn p" target="_blank" rel="noopener" href="${esc(link)}">اطلب الترقية عبر واتساب الآن</a>`
        : `<p class="mut" style="text-align:center">تواصل مع إدارة رَواج لتفعيل الباقة الاحترافية.</p>`
      }
    </div>
  `);
}

export function requirePro(featureTitle, reasonText) {
  if (isPro()) return true;
  showUpgrade(featureTitle, reasonText);
  return false;
}

export function planUsageCard() {
  if (isPro()) return '';
  const invC = monthlyInvoiceCount();
  const cliC = S.C.length;
  const svcC = S.P.length;
  const pct = (cur, max) => Math.min(100, Math.round((cur / max) * 100));
  const cls = (cur, max) => cur >= max ? 'overdue' : cur >= max - 2 ? 'warn' : '';

  return `
    <div class="card usage-card mt-2">
      <div class="row">
        <div class="row-start">
          <div class="tile-3d sm"><img src="assets/ico-pro.jpg" alt=""></div>
          <div>
            <strong style="font-size:15.5px">باقتك الحالية: الأساسية (محدودة)</strong>
            <div class="mut">ارتقِ للاحترافية لإزالة كل القيود وفتح أدوات النمو</div>
          </div>
        </div>
        <button class="sm acc" onclick="plans()">ترقية لـ PRO</button>
      </div>

      <div class="usage-grid mt-2">
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>فواتير الشهر</span><strong class="${cls(invC, LIMITS.invoicesPerMonth)}">${invC}/${LIMITS.invoicesPerMonth}</strong></div>
          <div class="bar"><i style="width:${pct(invC, LIMITS.invoicesPerMonth)}%;${invC >= LIMITS.invoicesPerMonth ? 'background:var(--bad)' : ''}"></i></div>
        </div>
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>العملاء</span><strong class="${cls(cliC, LIMITS.clients)}">${cliC}/${LIMITS.clients}</strong></div>
          <div class="bar"><i style="width:${pct(cliC, LIMITS.clients)}%;${cliC >= LIMITS.clients ? 'background:var(--bad)' : ''}"></i></div>
        </div>
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>الخدمات</span><strong class="${cls(svcC, LIMITS.services)}">${svcC}/${LIMITS.services}</strong></div>
          <div class="bar"><i style="width:${pct(svcC, LIMITS.services)}%;${svcC >= LIMITS.services ? 'background:var(--bad)' : ''}"></i></div>
        </div>
      </div>
    </div>
  `;
}

export function plansComparisonHTML(inModal = true) {
  const link = upgradeWaLink('الاشتراك في الباقة الاحترافية');
  const rows = [
    ['عدد الفواتير شهريًا', `${LIMITS.invoicesPerMonth} فواتير فقط`, 'غير محدود (∞)'],
    ['عدد العملاء', `${LIMITS.clients} عملاء فقط`, 'غير محدود (∞)'],
    ['الخدمات والمنتجات', `${LIMITS.services} خدمات فقط`, 'غير محدود (∞)'],
    ['بنود الفاتورة الواحدة والخصومات', 'بند واحد فقط', 'متعددة + خصم وكميات'],
    ['الأقساط والدفعات الجزئية', 'دفعة جزئية واحدة', 'أقساط متعددة بلا حدود'],
    ['الكاشير السريع (بيع فوري)', 'غير متاح', 'مفعّل ⚡'],
    ['شعارك وهويتك على الفواتير', 'علامة رَواج', 'هويتك 100% بدون علامة'],
    ['بطاقة الفاتورة PNG وإيصال واتساب', 'نصي فقط', 'صور PNG + إيصالات رسمية'],
    ['بطاقة الدفع الرقمية (بنكيلي/سداد)', 'نصي فقط', 'بطاقة مصورة قابلة للمشاركة'],
    ['تقارير الأرباح والمصروفات وExcel', 'ملخص محدود', 'كاملة + تصدير + نسخ احتياطي'],
    ['وكيل الهوية بالذكاء الاصطناعي', 'غير متاح', 'مفعّل (40 رسالة/شهر)'],
    ['وكيل واتساب الذكي للطلبات والفواتير', 'غير متاح', 'مفعّل (40 رسالة/شهر)']
  ];

  return `
    <div class="plans-grid">
      <div class="card plan ${!isPro() ? 'plan-cur' : ''}">
        <div class="row">
          <strong style="font-size:18px">الباقة الأساسية</strong>
          ${!isPro() && inModal ? '<span class="tag unpaid">باقتك الحالية</span>' : '<span class="tag draft">للانطلاق</span>'}
        </div>
        <p class="mut" style="margin:6px 0 10px">مناسبة للتجربة والبداية البسيطة بقيود شهرية.</p>
        <ul class="plan-list">
          <li>حتى ${LIMITS.invoicesPerMonth} فواتير شهريًا (بند واحد للفاتورة)</li>
          <li>حتى ${LIMITS.clients} عملاء و ${LIMITS.services} خدمات</li>
          <li>إرسال الفاتورة نصيًا عبر واتساب</li>
          <li class="locked">بدون شعارك الخاص أو إزالة علامة رَواج</li>
          <li class="locked">بدون تقارير الأرباح والمصروفات وExcel</li>
          <li class="locked">بدون الكاشير السريع ووكيل الذكاء الاصطناعي</li>
        </ul>
      </div>

      <div class="card plan pro">
        <div class="row">
          <div class="row-start">
            <div class="tile-3d sm"><img src="assets/ico-pro.jpg" alt=""></div>
            <div>
              <strong style="font-size:19px">الباقة الاحترافية</strong>
              ${S.SET.pro_price ? `<div style="color:var(--pri);font-weight:800;font-size:15px">${esc(S.SET.pro_price)}</div>` : ''}
            </div>
          </div>
          <span class="pro-pill lg">الأكثر طلبًا</span>
        </div>
        <p class="mut" style="margin:8px 0 10px">كل ما يحتاجه التاجر المحترف بلا أي قيود.</p>
        <ul class="plan-list">
          <li><strong>فواتير وعملاء وخدمات غير محدودة (∞)</strong></li>
          <li>فواتير متعددة البنود + كميات + خصومات + أقساط بلا حدود</li>
          <li><strong>كاشير البيع السريع</strong> لإصدار إيصال فوري خلال 5 ثوانٍ</li>
          <li><strong>هويتك وشعارك وألوانك</strong> على الفواتير (بدون علامة رَواج)</li>
          <li>مشاركة الفاتورة وبطاقة الدفع (بنكيلي/سداد) كصور فاخرة PNG</li>
          <li>تقارير الأرباح والمصروفات وتصدير Excel ونسخ احتياطي</li>
          <li><strong>وكيل ذكاء اصطناعي</strong> يبني هويتك ومنشوراتك التسويقية</li>
        </ul>
        <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
          ${S.DEMO && !isPro()
            ? `<button class="acc" onclick="toggleDemoPlan('pro');${inModal ? 'dlg.close()' : ''}">تفعيل الاحترافية الآن (في المعاينة)</button>`
            : ''
          }
          ${!isPro() && link
            ? `<a class="btn p" target="_blank" rel="noopener" href="${esc(link)}">اشترك في الاحترافية عبر واتساب</a>`
            : isPro() && inModal
              ? '<span class="tag paid" style="justify-content:center;padding:8px">باقتك الاحترافية مفعّلة بالكامل ✓</span>'
              : ''
          }
        </div>
      </div>
    </div>

    <div class="card mt-2" style="overflow-x:auto">
      <strong style="display:block;margin-bottom:8px">مقارنة سريعة بين الباقتين</strong>
      <table class="cmp-table">
        <thead><tr><th>الميزة</th><th>الأساسية</th><th>الاحترافية PRO</th></tr></thead>
        <tbody>
          ${rows.map(([feat, b, p]) => `<tr><td>${feat}</td><td class="mut">${b}</td><td><strong class="paid">${p}</strong></td></tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function toggleDemoPlan(plan) {
  if (!S.DEMO) return;
  S.PLAN = plan || (S.PLAN === 'pro' ? 'basic' : 'pro');
  window.updateDemoBanner?.();
  window.render();
  toast(S.PLAN === 'pro' ? 'تم التبديل إلى الباقة الاحترافية (بلا قيود)' : 'تم التبديل إلى الباقة الأساسية (بقيود)');
}
