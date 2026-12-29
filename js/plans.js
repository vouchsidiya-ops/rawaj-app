import { S, isPro } from './state.js';
import { esc, ym, open_, toast } from './utils.js';

export const TRIAL_DAYS = 2;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;

export const LIMITS = {
  invoicesPerMonth: 25,
  clients: 20,
  services: 20,
  itemsPerInvoice: 99,
  partialPaysPerInvoice: 99,
  proTrialDays: TRIAL_DAYS,
  proTrialMax: TRIAL_DAYS
};

let PENDING_TRIAL_CB = null;

function trialStartKey() {
  return `rawaj_pro_trial_start_${S.WS || 'default'}`;
}

export function getTrialStartIso() {
  if (isPro()) return null;
  if (S.BZ?._trial_revoked) return '1970-01-01T00:00:00.000Z';
  const fromWs = typeof S.BZ?._trial_started_at === 'string' && S.BZ._trial_started_at ? S.BZ._trial_started_at : null;
  const fromLocal = localStorage.getItem(trialStartKey());
  // Use the earliest timestamp if both exist so clearing localStorage cannot extend an expired trial
  if (fromWs && fromLocal) {
    return new Date(fromWs) <= new Date(fromLocal) ? fromWs : fromLocal;
  }
  return fromWs || fromLocal || null;
}

function getTrialDurationMs() {
  const customDays = Number(S.BZ?._trial_days || 0);
  const days = customDays >= 1 && customDays <= 30 ? customDays : TRIAL_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

export function getTrialStatus() {
  if (isPro()) {
    return { active: false, started: false, expired: false, remainingMs: Infinity, hoursLeft: Infinity, days: TRIAL_DAYS, label: 'PRO' };
  }
  const durMs = getTrialDurationMs();
  const durDays = Math.round(durMs / (24 * 60 * 60 * 1000));
  if (S.BZ?._trial_revoked) {
    return { active: false, started: true, expired: true, remainingMs: 0, hoursLeft: 0, days: durDays, label: 'تم سحب التجربة' };
  }
  const startIso = getTrialStartIso();
  if (!startIso) {
    return {
      active: true,
      started: false,
      expired: false,
      remainingMs: durMs,
      hoursLeft: durDays * 24,
      days: durDays,
      label: durDays === 2 ? 'تجربة مجانية لمدة يومين (48 ساعة)' : `تجربة مجانية لمدة ${durDays} أيام`
    };
  }
  const startedMs = Date.parse(startIso);
  if (!Number.isFinite(startedMs)) {
    return { active: true, started: false, expired: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: `يومان (48 ساعة)` };
  }
  const remainingMs = Math.max(0, (startedMs + durMs) - Date.now());
  const expired = remainingMs <= 0;
  const totalMins = Math.ceil(remainingMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;

  let label = durDays === 2 ? 'انتهت التجربة (يومان)' : `انتهت التجربة (${durDays} أيام)`;
  if (!expired) {
    if (days >= 1 && remHours > 0) label = `متبقي ${days === 1 ? 'يوم' : days === 2 ? 'يومان' : `${days} أيام`} و${remHours} ساعة`;
    else if (days >= 1) label = `متبقي ${days === 1 ? 'يوم كامل' : days === 2 ? 'يومان (48 ساعة)' : `${days} أيام`}`;
    else if (hours >= 1) label = `متبقي ${hours} ساعة${mins ? ` و${mins} دقيقة` : ''}`;
    else label = `متبقي ${Math.max(1, mins)} دقيقة`;
  }

  return { active: !expired, started: true, expired, remainingMs, hoursLeft: Math.ceil(remainingMs / 3600000), days: durDays, label };
}

export function proTrialUsed() {
  if (isPro()) return 0;
  const st = getTrialStatus();
  const durMs = getTrialDurationMs();
  if (st.expired) return st.days;
  if (!st.started) return 0;
  return Math.min(st.days, Math.max(0, Math.floor((durMs - st.remainingMs) / (24 * 60 * 60 * 1000))));
}

export function proTrialLeft() {
  if (isPro()) return Infinity;
  const st = getTrialStatus();
  return st.expired ? 0 : Math.max(1, Math.ceil(st.remainingMs / (24 * 60 * 60 * 1000)));
}

export function proTrialLabel() {
  return getTrialStatus().label;
}

export function hasProTrial() {
  return !isPro() && getTrialStatus().active;
}

async function persistTrialStart(iso) {
  localStorage.setItem(trialStartKey(), iso);
  if (!S.BZ || typeof S.BZ !== 'object') S.BZ = {};
  S.BZ._trial_started_at = iso;
  if (S.DEMO || !S.db || !S.WS) return;
  try {
    await S.db.from('workspaces').update({ transfer_accounts: S.BZ }).eq('id', S.WS);
  } catch (_) {}
}

export function consumeProTrial(featureLabel = 'مزايا PRO') {
  if (isPro()) return true;
  const st = getTrialStatus();
  if (st.expired) return false;
  if (!st.started) {
    const nowIso = new Date().toISOString();
    persistTrialStart(nowIso);
    toast(`🎁 بدأت تجربتك المجانية لـ ${featureLabel} لمدة يومين (48 ساعة) — وتُسحب تلقائيًا بعدها`);
  }
  return true;
}

export function runProTrialAction() {
  const cb = PENDING_TRIAL_CB;
  PENDING_TRIAL_CB = null;
  document.getElementById('dlg')?.close();
  if (!consumeProTrial('مزايا PRO')) {
    showUpgrade();
    return;
  }
  if (typeof cb === 'function') cb();
}

export function monthlyInvoiceCount() {
  const m = ym();
  return S.V.filter(v => (v.created_at ? v.created_at.startsWith(m) : String(v.due || '').startsWith(m))).length;
}

export function canAddInvoice() {
  return isPro() || hasProTrial() || monthlyInvoiceCount() < LIMITS.invoicesPerMonth;
}

export function canAddClient() {
  return isPro() || hasProTrial() || S.C.length < LIMITS.clients;
}

export function canAddService() {
  return isPro() || hasProTrial() || S.P.length < LIMITS.services;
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

export function showUpgrade(featureTitle = 'الباقة الاحترافية بلا قيود', reasonText = '', onTrialAllow = null) {
  const link = upgradeWaLink(featureTitle);
  const st = getTrialStatus();
  const canTryNow = !isPro() && st.active && typeof onTrialAllow === 'function';
  PENDING_TRIAL_CB = canTryNow ? onTrialAllow : null;

  open_(`
    <div class="upgrade-hero">
      <div class="tile-3d lg"><img src="assets/ico-pro.jpg" alt="PRO"></div>
      <div>
        <span class="pro-pill lg">الباقة الاحترافية · PRO</span>
        <h2 style="margin:6px 0 4px;color:#fff">${esc(featureTitle)}</h2>
        <p style="margin:0;color:#d2e5e9;font-size:13.5px">${esc(reasonText || 'افتح جميع أدوات التجار الاحترافية بدون أي قيود.')}</p>
      </div>
    </div>

    ${!isPro() ? `
      <div class="trial-pill-bar ${st.active ? '' : 'ended'}">
        ${st.active
          ? `🎁 <strong>تجربة مجانية لمدة يومين (48 ساعة):</strong> ${esc(st.label)} — وبعد انتهاء اليومين تُسحب التجربة تلقائيًا.`
          : `انتهت التجربة المجانية (يومان) وتم سحب صلاحيات PRO تلقائيًا — اشترك الآن للمتابعة بلا قيود.`
        }
      </div>
    ` : ''}

    <div class="upgrade-perks">
      <div class="perk"><strong>∞</strong><span>فواتير وعملاء وخدمات بلا أي حدود</span></div>
      <div class="perk"><strong>🗂️</strong><span><strong>مساعد الفواتير بالذكاء الاصطناعي</strong> لترتيب الفواتير والإجابة عن كل أسئلتك</span></div>
      <div class="perk"><strong>⚡</strong><span>كاشير البيع السريع + فواتير متعددة البنود + خصومات</span></div>
      <div class="perk"><strong>📊</strong><span>تقارير الأرباح والمصروفات وتصدير Excel ونسخ احتياطي</span></div>
      <div class="perk"><strong>🖼</strong><span>بطاقة فاتورة صورة PNG وPDF + بطاقة دفع بنكيلي وسداد</span></div>
      <div class="perk"><strong>🤖</strong><span><strong>وكيل واتساب الذكي (صوت + نص + فواتير صورة وPDF)</strong> حتى 40 رسالة/شهر</span></div>
    </div>

    ${S.SET.pro_price ? `<div class="upgrade-price"><span>الاشتراك الشهري</span><strong>${esc(S.SET.pro_price)}</strong></div>` : ''}

    <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
      ${canTryNow
        ? `<button class="acc" onclick="runProTrialAction()">🎁 ${st.started ? `تابع التجربة المجانية (${esc(st.label)})` : 'ابدأ التجربة المجانية الآن (لمدة يومين)'}</button>`
        : ''
      }
      ${S.DEMO
        ? `<button class="${canTryNow ? '' : 'acc'}" onclick="toggleDemoPlan('pro');dlg.close()">تفعيل الباقة الاحترافية الآن (في المعاينة)</button>`
        : ''
      }
      ${link
        ? `<a class="btn p" target="_blank" rel="noopener" href="${esc(link)}">اطلب الترقية عبر واتساب الآن</a>`
        : `<p class="mut" style="text-align:center">تواصل مع إدارة رَواج لتفعيل الباقة الاحترافية.</p>`
      }
    </div>
  `);
}

export function requirePro(featureTitle, reasonText, onTrialAllow = null) {
  if (isPro()) return true;
  const st = getTrialStatus();
  if (st.active && st.started && !onTrialAllow) return true;
  showUpgrade(featureTitle, reasonText, onTrialAllow);
  return false;
}

export function planUsageCard() {
  if (isPro()) return '';
  const invC = monthlyInvoiceCount();
  const cliC = S.C.length;
  const svcC = S.P.length;
  const st = getTrialStatus();
  const pct = (cur, max) => Math.min(100, Math.round((cur / max) * 100));
  const cls = (cur, max) => cur >= max ? 'overdue' : cur >= max - 2 ? 'warn' : '';

  return `
    <div class="card usage-card mt-2">
      <div class="row">
        <div class="row-start">
          <div class="tile-3d sm"><img src="assets/ico-pro.jpg" alt=""></div>
          <div>
            <strong style="font-size:15.5px">باقتك الحالية: الأساسية</strong>
            <div class="mut">ارتقِ للاحترافية لإزالة كل القيود والاستمرار بعد التجربة</div>
          </div>
        </div>
        <button class="sm acc" onclick="plans()">ترقية لـ PRO</button>
      </div>

      <div class="trial-pill-bar ${st.active ? '' : 'ended'} mt-2">
        <div class="row" style="gap:8px">
          <span>${st.active
            ? `🎁 <strong>تجربة مجانية لـ PRO (يومان):</strong> ${esc(st.label)} — وتُسحب تلقائيًا بعد انتهاء اليومين`
            : `انتهت التجربة المجانية (يومان) وتم سحب ميزات PRO — ارتقِ الآن للاستمرار`
          }</span>
          ${st.active
            ? `<button type="button" class="sm acc" onclick="go(8)">جرّب وكيل واتساب</button>`
            : `<button type="button" class="sm p" onclick="plans()">ترقية</button>`
          }
        </div>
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
    ['عدد الفواتير شهريًا', `${LIMITS.invoicesPerMonth} فواتير`, 'غير محدود (∞)'],
    ['عدد العملاء', `${LIMITS.clients} عملاء`, 'غير محدود (∞)'],
    ['الخدمات والمنتجات', `${LIMITS.services} خدمات`, 'غير محدود (∞)'],
    ['بنود الفاتورة الواحدة والخصومات', 'بند واحد فقط', 'متعددة + خصم وكميات'],
    ['الأقساط والدفعات الجزئية', 'دفعة جزئية واحدة', 'أقساط متعددة بلا حدود'],
    ['الكاشير السريع (بيع فوري)', 'تجربة مجانية (يومان)', 'مفعّل بلا حدود ⚡'],
    ['مساعد الفواتير بالذكاء الاصطناعي', 'تجربة مجانية (يومان)', 'مفعّل (40 رسالة/شهر)'],
    ['بطاقة الفاتورة PNG وPDF وإيصال واتساب', 'تجربة مجانية (يومان)', 'صور PNG + PDF + إيصالات'],
    ['بطاقة الدفع الرقمية (بنكيلي/سداد)', 'نصي فقط', 'بطاقة مصورة قابلة للمشاركة'],
    ['تقارير الأرباح والمصروفات وExcel', 'ملخص محدود', 'كاملة + تصدير + نسخ احتياطي'],
    ['وكيل واتساب الذكي (صوت + نص + صور/PDF)', 'تجربة مجانية لمدة يومين ثم تُسحب', 'مفعّل دائمًا (40 رسالة/شهر)']
  ];

  return `
    <div class="plans-grid">
      <div class="card plan ${!isPro() ? 'plan-cur' : ''}">
        <div class="row">
          <strong style="font-size:18px">الباقة الأساسية</strong>
          ${!isPro() && inModal ? '<span class="tag unpaid">باقتك الحالية</span>' : '<span class="tag draft">للانطلاق</span>'}
        </div>
        <p class="mut" style="margin:6px 0 10px">تأتي مع تجربة مجانية كاملة لـ PRO لمدة يومين، وبعدها تُسحب التجربة تلقائيًا.</p>
        <ul class="plan-list">
          <li>حتى ${LIMITS.invoicesPerMonth} فواتير شهريًا (بند واحد للفاتورة)</li>
          <li>حتى ${LIMITS.clients} عملاء و ${LIMITS.services} خدمات</li>
          <li><strong>🎁 تجربة مجانية لـ PRO لمدة يومين (48 ساعة)</strong> ثم تُسحب تلقائيًا</li>
          <li class="locked">بدون تقارير الأرباح والمصروفات وExcel بعد التجربة</li>
          <li class="locked">تتوقف ميزات PRO والوكيل بعد انتهاء اليومين</li>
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
          <li><strong>مساعد الفواتير الذكي</strong> يرتّب فواتيرك ويجيب عن كل أسئلتك</li>
          <li><strong>وكيل واتساب الذكي (Meta الرسمي + QR)</strong> يسمع الفويس أوفر ويرسل الفواتير صورة وPDF</li>
          <li><strong>كاشير البيع السريع</strong> لإصدار إيصال فوري خلال 5 ثوانٍ</li>
          <li>مشاركة الفاتورة وبطاقة الدفع (بنكيلي/سداد) كصور فاخرة PNG وPDF</li>
          <li>تقارير الأرباح والمصروفات وتصدير Excel ونسخ احتياطي</li>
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
  if (S.PLAN === 'basic') {
    localStorage.removeItem(trialStartKey());
    if (S.BZ) {
      delete S.BZ._trial_started_at;
      delete S.BZ._trial_revoked;
    }
    S.WA.monthly_used = 0;
    S.WA.monthly_limit = 40;
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.qr_status = 'idle';
  } else {
    S.WA.monthly_limit = 40;
  }
  window.updateDemoBanner?.();
  window.render();
  toast(S.PLAN === 'pro' ? 'تم التبديل إلى الباقة الاحترافية (بلا قيود)' : 'تم التبديل إلى الباقة الأساسية (مع تجربة مجانية لمدة يومين!)');
}
