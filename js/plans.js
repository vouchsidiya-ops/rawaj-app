import { S, isPro } from './state.js';
import { esc, ym, open_, toast, apiUrl } from './utils.js';
import { ico } from './icons.js';

export const TRIAL_DAYS = 14;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const PRO_WA_QUOTA = 100;
export const PRO_ANNUAL_PRICE = '15,000 أوقية / سنة (شهران مجاناً)';
export const SUPPORT_WHATSAPP = '22227690914';
export const SUPPORT_PHONE_DISPLAY = '+222 27 69 09 14';

export const LIMITS = {
  invoicesPerMonth: 25,
  clients: 20,
  services: 20,
  itemsPerInvoice: 99,
  partialPaysPerInvoice: 99,
  proTrialDays: TRIAL_DAYS,
  proTrialMax: TRIAL_DAYS,
  waMonthlyQuota: PRO_WA_QUOTA
};

let PENDING_TRIAL_CB = null;
let SELECTED_BILLING = 'monthly';

function trialStartKey() {
  return `rawaj_pro_trial_start_${S.WS || 'default'}`;
}

export function getTrialStartIso() {
  if (isPro()) return null;
  if (S.BZ?._trial_revoked) return '1970-01-01T00:00:00.000Z';
  const fromWs = typeof S.BZ?._trial_started_at === 'string' && S.BZ._trial_started_at ? S.BZ._trial_started_at : null;
  const fromLocal = localStorage.getItem(trialStartKey());
  if (fromWs && fromLocal) {
    return new Date(fromWs) <= new Date(fromLocal) ? fromWs : fromLocal;
  }
  return fromWs || fromLocal || null;
}

function getTrialDurationMs() {
  const customDays = Number(S.BZ?._trial_days || 0);
  const days = customDays >= 1 && customDays <= 60 ? customDays : TRIAL_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

export function getTrialStatus() {
  if (isPro()) {
    return { active: false, started: false, expired: false, remainingMs: Infinity, hoursLeft: Infinity, days: TRIAL_DAYS, label: 'PRO' };
  }
  const durMs = getTrialDurationMs();
  const durDays = Math.round(durMs / (24 * 60 * 60 * 1000));
  if (S.BZ?._trial_revoked) {
    return { active: false, started: true, expired: true, remainingMs: 0, hoursLeft: 0, days: durDays, label: 'تم إيقاف التجربة' };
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
      label: `جرّب Pro مجاناً ${durDays} يوماً`
    };
  }
  const startedMs = Date.parse(startIso);
  if (!Number.isFinite(startedMs)) {
    return { active: true, started: false, expired: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: `جرّب Pro مجاناً ${durDays} يوماً` };
  }
  const remainingMs = Math.max(0, (startedMs + durMs) - Date.now());
  const expired = remainingMs <= 0;
  const totalMins = Math.ceil(remainingMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;

  let label = `انتهت التجربة المجانية (${durDays} يوماً)`;
  if (!expired) {
    if (days >= 1 && remHours > 0) label = `متبقي ${days} ${days <= 10 && days >= 3 ? 'أيام' : 'يوماً'} و${remHours} ساعة`;
    else if (days >= 1) label = `متبقي ${days} ${days <= 10 && days >= 3 ? 'أيام' : 'يوماً'}`;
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
    toast(`بدأت تجربتك المجانية لـ ${featureLabel} لمدة 14 يوماً — بدون بطاقة وتنتهي تلقائياً ✓`);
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

export function supportWaLink(customText = '') {
  const text = customText || `السلام عليكم، أحتاج مساعدة بخصوص تطبيق رواج${S.BIZ ? ` (حساب: ${S.BIZ})` : ''}.`;
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

export function upgradeWaLink(feature = '') {
  const n = (S.SET.whatsapp || SUPPORT_WHATSAPP).replace(/\D/g, '') || SUPPORT_WHATSAPP;
  const num = n.length === 8 ? '222' + n : n;
  const text = `السلام عليكم، أريد الاشتراك في الباقة الاحترافية Pro لحساب «${S.BIZ}» في تطبيق رواج.${feature ? '\nالتفاصيل: ' + feature : ''}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

export function setBillingCycle(cycle) {
  SELECTED_BILLING = cycle === 'annual' ? 'annual' : 'monthly';
  const priceEl = document.getElementById('proPriceDisplay');
  const subEl = document.getElementById('proPriceNote');
  const payBtn = document.getElementById('proPayCycleBtn');
  if (priceEl) {
    priceEl.textContent = SELECTED_BILLING === 'annual'
      ? '15,000 أوقية / سنة'
      : (S.SET.pro_price || '1,500 أوقية / شهر');
  }
  if (subEl) {
    subEl.textContent = SELECTED_BILLING === 'annual'
      ? 'توفّر شهرين مجاناً مقارنة بالاشتراك الشهري'
      : 'أو 15,000 أوقية / سنة (شهران مجاناً)';
  }
  if (payBtn) {
    payBtn.setAttribute('onclick', `proSubscribeModal('${SELECTED_BILLING}')`);
  }
  const waBtn = document.getElementById('proSupportDirectBtn');
  if (waBtn) {
    const planLabel = SELECTED_BILLING === 'annual' ? '15,000 أوقية / سنة (شهران مجاناً)' : (S.SET.pro_price || '1,500 أوقية / شهر');
    waBtn.setAttribute('href', supportWaLink(`السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${planLabel})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`));
  }
  document.querySelectorAll('[data-bill-tab]').forEach(b => {
    b.classList.toggle('on', b.getAttribute('data-bill-tab') === SELECTED_BILLING);
  });
}

export function proSubscribeModal(cycle = SELECTED_BILLING) {
  const isAnnual = cycle === 'annual';
  SELECTED_BILLING = isAnnual ? 'annual' : 'monthly';
  const amountText = isAnnual ? '15,000 أوقية (سنوي — شهران مجاناً)' : (S.SET.pro_price || '1,500 أوقية / شهر');
  const payNum = '27690914';
  const myPhone = S.BZ?.phone || '';

  const tiles = [
    { key: 'bankily', label: 'Bankily', img: 'assets/bankily-logo-lockup.jpg' },
    { key: 'sedad', label: 'Sedad', img: 'assets/sedad-logo.jpg' },
    { key: 'masrvi', label: 'Masrvi', img: 'assets/masrvi-logo.jpg' }
  ];

  open_(`
    <div class="sheet-hero">
      <h2>الاشتراك في الباقة الاحترافية Pro</h2>
      <div class="sheet-hero-sub">الدفع مباشر داخل التطبيق عبر Bankily أو Sedad أو Masrvi</div>
    </div>

    <div class="seg-tabs" id="subCycleTabs">
      <button type="button" class="${!isAnnual ? 'on' : ''}" onclick="proSubscribeModal('monthly')">شهري · 1,500 أوقية</button>
      <button type="button" class="${isAnnual ? 'on' : ''}" onclick="proSubscribeModal('annual')">سنوي · 15,000 <span class="bill-save-badge">شهران مجاناً</span></button>
    </div>

    <div class="card mt-1" style="background:var(--surface-2);padding:12px 14px">
      <div class="row">
        <span class="mut">المبلغ المطلوب</span>
        <strong style="color:var(--pri);font-size:15.5px">${esc(amountText)}</strong>
      </div>
      <div class="row mt-1" style="padding-top:8px;border-top:1px solid var(--line)">
        <div>
          <span class="mut" style="display:block;font-size:12px">رقم حساب الاستلام (Bankily / Sedad / Masrvi)</span>
          <strong dir="ltr" style="font-size:17px;color:var(--ink)">${payNum}</strong>
        </div>
        <button type="button" class="sm p" onclick="navigator.clipboard.writeText('${payNum}');toast('تم نسخ الرقم ${payNum} ✓')">نسخ الرقم</button>
      </div>
    </div>

    <form onsubmit="submitProPayment(event)" class="mt-2">
      <input type="hidden" name="cycle" value="${isAnnual ? 'annual' : 'monthly'}">
      <input type="hidden" id="subPayMethod" name="method" value="bankily">

      <strong style="display:block;font-size:13.5px;margin-bottom:4px">اختر وسيلة الدفع</strong>
      <div class="pay-3-grid" data-for="subPayMethod">
        ${tiles.map(item => `
          <button type="button" class="pay-tile ${item.key === 'bankily' ? 'on' : ''}" data-method="${item.key}" onclick="pickMethod('subPayMethod','${item.key}',this)">
            <span class="pay-check" aria-hidden="true">✓</span>
            <div class="pay-logo-box"><img src="${item.img}" alt="${esc(item.label)}"></div>
            <span class="pay-tile-lbl">${esc(item.label)}</span>
          </button>
        `).join('')}
      </div>

      <label>رقم عملية التحويل (بعد التحويل)
        <input name="ref" required minlength="4" maxlength="60" dir="ltr" placeholder="مثال: 48291045">
      </label>
      <label>رقم واتساب حسابك
        <input name="phone" inputmode="tel" dir="ltr" required placeholder="46123456" value="${esc(myPhone)}">
      </label>

      <button type="submit" class="acc mt-1" style="width:100%">تأكيد الدفع والتواصل مع الدعم لتفعيل Pro ✓</button>
    </form>

    <a class="btn p mt-1" style="width:100%" target="_blank" rel="noopener" href="${esc(supportWaLink(`السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${amountText})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`))}">
      ${ico('whatsapp', 16)}<span>تفعيل Pro مباشرة عبر الدعم (${SUPPORT_PHONE_DISPLAY})</span>
    </a>
  `);
}

export async function submitProPayment(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const cycle = x.cycle === 'annual' ? 'annual' : 'monthly';
  const method = x.method || 'bankily';
  const ref = String(x.ref || '').trim();
  let phone = String(x.phone || '').replace(/\D/g, '');
  if (phone.length === 8) phone = '222' + phone;
  if (!ref) return toast('أدخل رقم عملية التحويل أولًا');

  const amountLabel = cycle === 'annual' ? '15,000 أوقية (سنوي — شهران مجاناً)' : (S.SET.pro_price || '1,500 أوقية / شهر');
  const methodLabel = method === 'sedad' ? 'Sedad' : method === 'masrvi' ? 'Masrvi' : 'Bankily';
  const waConfirm = supportWaLink(
    `السلام عليكم، أريد تفعيل اشتراك رواج Pro:\n• المتجر: ${S.BIZ}\n• الخطة: ${amountLabel}\n• الوسيلة: ${methodLabel}\n• رقم العملية: ${ref}\n• رقم واتساب الحساب: +${phone}`
  );

  if (S.DEMO) {
    toggleDemoPlan('pro');
    open_(`
      <h2>تم تأكيد الاشتراك في المعاينة ✓</h2>
      <p class="paid">تم تفعيل باقة <strong>Pro</strong> بنجاح عبر <strong>${esc(methodLabel)}</strong> (رقم العملية: <bdi dir="ltr">${esc(ref)}</bdi>).</p>
      <p class="mut">في حسابك الحقيقي يتم توجيهك مباشرة لمحادثة الدعم (${SUPPORT_PHONE_DISPLAY}) لتفعيل Pro فورًا.</p>
      <a class="btn p mt-2" style="width:100%" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>التواصل المباشر مع الدعم (${SUPPORT_PHONE_DISPLAY})</span></a>
    `);
    return;
  }

  const reqPayload = {
    cycle,
    amount: amountLabel,
    method: methodLabel,
    ref,
    phone,
    submitted_at: new Date().toISOString()
  };

  try {
    if (S.WS && S.db) {
      const nextTa = { ...(S.BZ || {}), _pro_payment_request: reqPayload };
      await S.db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', S.WS);
      S.BZ = nextTa;
    }
  } catch (_) {}

  try {
    const { data: { session } } = await S.db.auth.getSession();
    if (session?.access_token && S.WS) {
      await fetch(apiUrl('/api/billing/submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ workspace_id: S.WS, ...reqPayload })
      }).catch(() => null);
    }
  } catch (_) {}

  try { window.open(waConfirm, '_blank', 'noopener'); } catch (_) {}

  open_(`
    <h2>تم استلام بيانات الدفع بنجاح ✓</h2>
    <div class="card mt-1" style="background:var(--ok-bg);border-color:var(--ok);padding:12px 14px">
      <strong class="paid">تم تسجيل طلب تفعيل Pro (${esc(methodLabel)} · <bdi dir="ltr">${esc(ref)}</bdi>)</strong>
      <p class="mut" style="margin:6px 0 0;font-size:13px">تواصل مباشرة مع الدعم على واتساب ليتم تفعيل باقة Pro على حسابك فورًا.</p>
    </div>
    <a class="btn p mt-2" style="width:100%" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>التواصل المباشر مع الدعم (${SUPPORT_PHONE_DISPLAY})</span></a>
  `);
}

export function showUpgrade(featureTitle = 'الباقة الاحترافية Pro', reasonText = '', onTrialAllow = null) {
  const st = getTrialStatus();
  const canTryNow = !isPro() && st.active && typeof onTrialAllow === 'function';
  PENDING_TRIAL_CB = canTryNow ? onTrialAllow : null;

  open_(`
    <div class="sheet-hero">
      <span class="pro-pill lg">الباقة الاحترافية · PRO</span>
      <h2 style="margin:8px 0 4px">${esc(featureTitle)}</h2>
      <div class="sheet-hero-sub">${esc(reasonText || 'افتح جميع أدوات التاجر المحترف بدون قيود.')}</div>
    </div>

    ${!isPro() ? `
      <div class="trial-pill-bar ${st.active ? '' : 'ended'}">
        ${st.active
          ? `<strong>جرّب Pro مجاناً 14 يوماً</strong>${st.started ? ` (${esc(st.label)})` : ''} — بدون بطاقة وبدون دفع، وتنتهي وحدها ولا تخصم أي مبلغ بعد انتهائها.`
          : `انتهت التجربة المجانية (14 يوماً) تلقائيًا بدون أي خصم — اشترك الآن للمتابعة في Pro.`
        }
      </div>
    ` : ''}

    <div class="upgrade-perks">
      <div class="perk"><strong>∞</strong><span>فواتير وعملاء ومنتجات غير محدودة</span></div>
      <div class="perk"><strong>${ico('whatsapp', 16)}</strong><span><strong>وكيل واتساب الذكي</strong> (${PRO_WA_QUOTA} رسالة في الشهر) + صوت + صور وPDF</span></div>
      <div class="perk"><strong>${ico('sparkles', 16)}</strong><span><strong>وكيل الفواتير والهوية بالذكاء الاصطناعي</strong></span></div>
      <div class="perk"><strong>${ico('chart', 16)}</strong><span>تقارير الأرباح والمصروفات + تصدير Excel + نسخ احتياطي</span></div>
    </div>

    <div class="upgrade-price">
      <div>
        <span style="display:block;font-size:12.5px">الشهري: <strong>${esc(S.SET.pro_price || '1,500 أوقية / شهر')}</strong></span>
        <span style="display:block;font-size:12.5px;margin-top:2px">السنوي: <strong>15,000 أوقية / سنة (شهران مجاناً)</strong></span>
      </div>
    </div>

    <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
      ${canTryNow
        ? `<button class="acc" onclick="runProTrialAction()">${st.started ? `متابعة التجربة (${esc(st.label)})` : 'جرّب Pro مجاناً 14 يوماً'}</button>`
        : ''
      }
      <a class="btn p" style="width:100%" target="_blank" rel="noopener" href="${esc(upgradeWaLink(featureTitle))}">${ico('whatsapp', 16)}<span>تفعيل Pro عبر التواصل المباشر مع الدعم</span></a>
      <button type="button" class="sm" onclick="proSubscribeModal('monthly')">اشترك وادفع داخل التطبيق</button>
      ${S.DEMO
        ? `<button type="button" class="sm" onclick="toggleDemoPlan('pro');dlg.close()">تفعيل Pro فورًا (في المعاينة)</button>`
        : ''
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
        <div>
          <strong style="font-size:15.5px">باقتك الحالية: الأساسية (مجانية)</strong>
          <div class="mut">25 فاتورة/شهر · 20 عميل · 20 منتج · أصناف وأقساط متعددة</div>
        </div>
        <button class="sm acc" onclick="plans()">ترقية لـ PRO</button>
      </div>

      <div class="trial-pill-bar ${st.active ? '' : 'ended'} mt-2">
        <div class="row" style="gap:8px">
          <span>${st.active
            ? `<strong>جرّب Pro مجاناً 14 يوماً</strong>${st.started ? ` — ${esc(st.label)}` : ' — بدون بطاقة وبدون دفع، تنتهي تلقائيًا'}`
            : `انتهت التجربة المجانية (14 يوماً) بدون أي خصم — اشترك الآن للمتابعة`
          }</span>
          ${st.active
            ? `<button type="button" class="sm acc" onclick="go(8)">جرّب Pro</button>`
            : `<a class="btn sm p" target="_blank" rel="noopener" href="${esc(supportWaLink('السلام عليكم، أريد تفعيل باقة Pro بعد انتهاء التجربة المجانية.'))}">تفعيل عبر الدعم</a>`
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
          <div class="row" style="font-size:12.5px"><span>المنتجات</span><strong class="${cls(svcC, LIMITS.services)}">${svcC}/${LIMITS.services}</strong></div>
          <div class="bar"><i style="width:${pct(svcC, LIMITS.services)}%;${svcC >= LIMITS.services ? 'background:var(--bad)' : ''}"></i></div>
        </div>
      </div>
    </div>
  `;
}

export function plansComparisonHTML(inModal = true) {
  const isAnnual = SELECTED_BILLING === 'annual';
  const rows = [
    ['عدد الفواتير شهريًا', `${LIMITS.invoicesPerMonth} فاتورة / شهر`, 'غير محدود (∞)'],
    ['عدد العملاء', `${LIMITS.clients} عميل`, 'غير محدود (∞)'],
    ['المنتجات والخدمات', `${LIMITS.services} منتج / خدمة`, 'غير محدود (∞)'],
    ['فواتير متعددة الأصناف', 'مسموحة ✓', 'متعددة + خصومات ✓'],
    ['دفعات جزئية متعددة لنفس الفاتورة', 'مسموحة ✓', 'بلا حدود ✓'],
    ['وكيل واتساب الذكي', 'جرّب Pro مجاناً 14 يوماً', `${PRO_WA_QUOTA} رسالة في الشهر`],
    ['وكيل الفواتير والهوية بالذكاء الاصطناعي', 'جرّب Pro مجاناً 14 يوماً', 'مفعّل بالكامل ✓'],
    ['تصدير Excel + نسخ احتياطي', 'جرّب Pro مجاناً 14 يوماً', 'مفعّل بالكامل ✓']
  ];
  const proWaUrl = supportWaLink(
    `السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${isAnnual ? '15,000 أوقية / سنة — شهران مجاناً' : (S.SET.pro_price || '1,500 أوقية / شهر')})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`
  );

  return `
    <div class="seg-tabs" style="max-width:380px;margin:0 auto 12px">
      <button type="button" data-bill-tab="monthly" class="${!isAnnual ? 'on' : ''}" onclick="setBillingCycle('monthly')">شهري · 1,500 أوقية</button>
      <button type="button" data-bill-tab="annual" class="${isAnnual ? 'on' : ''}" onclick="setBillingCycle('annual')">سنوي · 15,000 <span class="bill-save-badge">شهران مجاناً</span></button>
    </div>

    <div class="plans-grid">
      <div class="card plan ${!isPro() ? 'plan-cur' : ''}">
        <div class="row">
          <strong style="font-size:18px">الباقة الأساسية (Basic)</strong>
          <span class="tag paid">مجانية</span>
        </div>
        <p class="mut" style="margin:6px 0 10px">كل الأساسيات لإدارة محلك مجانًا، مع تجربة كاملة لمزايا Pro.</p>
        <ul class="plan-list">
          <li><strong>${LIMITS.invoicesPerMonth} فاتورة في الشهر</strong></li>
          <li><strong>${LIMITS.clients} عميل</strong> و <strong>${LIMITS.services} منتج / خدمة</strong></li>
          <li><strong>فاتورة متعددة الأصناف</strong> مسموحة مجانًا</li>
          <li><strong>دفعات جزئية متعددة</strong> لنفس الفاتورة مسموحة مجانًا</li>
          <li><strong>جرّب Pro مجاناً 14 يوماً</strong> — بدون بطاقة وبدون دفع، وتنتهي وحدها بلا أي خصم</li>
        </ul>
      </div>

      <div class="card plan pro">
        <div class="row">
          <div>
            <strong style="font-size:19px;display:block">الباقة الاحترافية (Pro)</strong>
            <div id="proPriceDisplay" style="color:var(--pri);font-weight:800;font-size:17px;margin-top:2px">${esc(isAnnual ? '15,000 أوقية / سنة' : (S.SET.pro_price || '1,500 أوقية / شهر'))}</div>
            <div id="proPriceNote" class="mut" style="font-size:12px">${isAnnual ? 'توفّر شهرين مجاناً مقارنة بالاشتراك الشهري' : 'أو 15,000 أوقية / سنة (شهران مجاناً)'}</div>
          </div>
          <span class="pro-pill lg">الأكثر طلبًا</span>
        </div>
        <p class="mut" style="margin:8px 0 10px">كل مزايا رواج بلا قيود — الدفع داخل التطبيق عبر Bankily أو Sedad أو Masrvi مع تفعيل فوري عبر الدعم.</p>
        <ul class="plan-list">
          <li><strong>فواتير وعملاء ومنتجات غير محدودة (∞)</strong></li>
          <li><strong>وكيل واتساب الذكي (${PRO_WA_QUOTA} رسالة في الشهر)</strong></li>
          <li><strong>وكيل الفواتير والهوية بالذكاء الاصطناعي</strong></li>
          <li><strong>تصدير Excel + نسخ احتياطي كامل للبيانات</strong></li>
          <li><strong>جرّب Pro مجاناً 14 يوماً</strong> — بدون بطاقة وتنتهي تلقائيًا بلا خصم</li>
        </ul>
        <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
          ${!isPro()
            ? `
              <a id="proSupportDirectBtn" class="btn acc" target="_blank" rel="noopener" href="${esc(proWaUrl)}">${ico('whatsapp', 16)}<span>تفعيل Pro عبر التواصل المباشر مع الدعم</span></a>
              <button type="button" id="proPayCycleBtn" class="p" onclick="proSubscribeModal('${SELECTED_BILLING}')">اشترك وادفع داخل التطبيق</button>
            `
            : isPro() && inModal
              ? '<span class="tag paid" style="justify-content:center;padding:8px">باقتك الاحترافية مفعّلة بالكامل ✓</span>'
              : ''
          }
          ${S.DEMO && !isPro()
            ? `<button type="button" class="sm" onclick="toggleDemoPlan('pro');${inModal ? 'dlg.close()' : ''}">تفعيل Pro في المعاينة</button>`
            : ''
          }
        </div>
      </div>
    </div>

    <div class="card mt-2" style="overflow-x:auto">
      <strong style="display:block;margin-bottom:8px">مقارنة سريعة بين الباقتين</strong>
      <table class="cmp-table">
        <thead><tr><th>الميزة</th><th>الأساسية (مجانية)</th><th>الاحترافية Pro</th></tr></thead>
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
    S.WA.monthly_limit = PRO_WA_QUOTA;
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.qr_status = 'idle';
  } else {
    S.WA.monthly_limit = PRO_WA_QUOTA;
  }
  window.updateDemoBanner?.();
  window.render();
  toast(S.PLAN === 'pro' ? 'تم التبديل إلى الباقة الاحترافية Pro' : 'تم التبديل إلى الباقة الأساسية — جرّب Pro مجاناً 14 يوماً');
}

