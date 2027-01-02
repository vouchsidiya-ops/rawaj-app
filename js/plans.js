import { S, isPro, isStarter, hasBusinessTier, getPlanTier } from './state.js';
import { esc, ym, open_, toast, apiUrl } from './utils.js';
import { t, tr } from './i18n.js';
import { ico } from './icons.js';

export const TRIAL_DAYS = 30;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const PRO_WA_QUOTA = 100;
export const STARTER_MONTHLY_PRICE = 600;
export const STARTER_ANNUAL_PRICE = 6000;
export const PRO_ANNUAL_PRICE = '11,000 MRU / year';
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

function starterMonthlyText() {
  return tr('600 أوقية / شهر', '600 MRU / mois', '600 MRU / month');
}

function starterAnnualText() {
  return tr('6,000 أوقية / سنة', '6,000 MRU / an', '6,000 MRU / year');
}

function starterAnnualFullText() {
  return tr('6,000 أوقية (سنوي — شهران مجاناً)', '6,000 MRU (annuel — 2 mois offerts)', '6,000 MRU (annual — 2 months free)');
}

function proMonthlyText() {
  const custom = S.SET.pro_price && !/1[,.\s]?500/.test(String(S.SET.pro_price)) ? S.SET.pro_price : '';
  return tr(custom || '1,100 أوقية / شهر', '1,100 MRU / mois', '1,100 MRU / month');
}

function proAnnualText() {
  return tr('11,000 أوقية / سنة', '11,000 MRU / an', '11,000 MRU / year');
}

function proAnnualFullText() {
  return tr('11,000 أوقية (سنوي — شهران مجاناً)', '11,000 MRU (annuel — 2 mois offerts)', '11,000 MRU (annual — 2 months free)');
}

function trialStartKey() {
  return `rawaj_pro_trial_start_${S.WS || 'default'}`;
}

export function getTrialStartIso() {
  if (isPro()) return null;
  if (isStarter() || S.BZ?._trial_revoked) return '1970-01-01T00:00:00.000Z';
  const fromWs = typeof S.BZ?._trial_started_at === 'string' && S.BZ._trial_started_at ? S.BZ._trial_started_at : null;
  const fromLocal = localStorage.getItem(trialStartKey());
  if (fromWs && fromLocal) {
    return new Date(fromWs) <= new Date(fromLocal) ? fromWs : fromLocal;
  }
  return fromWs || fromLocal || null;
}

function getTrialDurationMs() {
  const customDays = Number(S.BZ?._trial_days || 0);
  const days = customDays >= 1 && customDays <= 90 ? customDays : TRIAL_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

export function getTrialStatus() {
  if (isPro()) {
    return { active: false, started: false, expired: false, isStarter: false, remainingMs: Infinity, hoursLeft: Infinity, days: TRIAL_DAYS, label: 'PRO' };
  }
  if (isStarter()) {
    return {
      active: false,
      started: true,
      expired: true,
      isStarter: true,
      remainingMs: 0,
      hoursLeft: 0,
      days: TRIAL_DAYS,
      label: tr('باقة التاجر (بدون ذكاء اصطناعي)', 'Forfait Commerçant (sans IA)', 'Merchant Plan (no AI)')
    };
  }
  const durMs = getTrialDurationMs();
  const durDays = Math.round(durMs / (24 * 60 * 60 * 1000));
  if (S.BZ?._trial_revoked) {
    return { active: false, started: true, expired: true, isStarter: false, remainingMs: 0, hoursLeft: 0, days: durDays, label: tr('تم إيقاف التجربة', 'Essai arrêté', 'Trial ended') };
  }
  const startIso = getTrialStartIso();
  const startLabel = durDays === TRIAL_DAYS
    ? t('trial_banner_cta')
    : tr(`جرّب Pro مجاناً ${durDays} يوماً`, `Essayer Pro gratuit ${durDays} jours`, `Try Pro free for ${durDays} days`);
  if (!startIso) {
    return { active: true, started: false, expired: false, isStarter: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: startLabel };
  }
  const startedMs = Date.parse(startIso);
  if (!Number.isFinite(startedMs)) {
    return { active: true, started: false, expired: false, isStarter: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: startLabel };
  }
  const remainingMs = Math.max(0, (startedMs + durMs) - Date.now());
  const expired = remainingMs <= 0;
  const totalMins = Math.ceil(remainingMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;

  let label = tr('انتهى الشهر المجاني تلقائياً بدون أي خصم', 'Mois gratuit terminé sans frais', 'Free month ended with zero charges');
  if (!expired) {
    if (days >= 1 && remHours > 0) {
      label = tr(`متبقي ${days} ${days <= 10 && days >= 3 ? 'أيام' : 'يوماً'} و${remHours} ساعة`, `${days}j ${remHours}h restants`, `${days}d ${remHours}h left`);
    } else if (days >= 1) {
      label = tr(`متبقي ${days} ${days <= 10 && days >= 3 ? 'أيام' : 'يوماً'}`, `${days} jours restants`, `${days} days left`);
    } else if (hours >= 1) {
      label = tr(`متبقي ${hours} ساعة${mins ? ` و${mins} دقيقة` : ''}`, `${hours}h${mins ? ` ${mins}m` : ''} restantes`, `${hours}h${mins ? ` ${mins}m` : ''} left`);
    } else {
      label = tr(`متبقي ${Math.max(1, mins)} دقيقة`, `${Math.max(1, mins)} min restantes`, `${Math.max(1, mins)} min left`);
    }
  }

  return { active: !expired, started: true, expired, isStarter: false, remainingMs, hoursLeft: Math.ceil(remainingMs / 3600000), days: durDays, label };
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
  return !isPro() && !isStarter() && getTrialStatus().active;
}

export function hasActiveStartedTrial() {
  if (isPro() || isStarter()) return false;
  const st = getTrialStatus();
  return Boolean(st.started && st.active && !st.expired);
}

async function persistTrialStart(iso) {
  localStorage.setItem(trialStartKey(), iso);
  if (!S.BZ || typeof S.BZ !== 'object') S.BZ = {};
  if (S.DEMO) {
    S.BZ._trial_started_at = iso;
    return;
  }
  if (!S.db || !S.WS) return;
  try {
    const { data: { session } } = await S.db.auth.getSession();
    if (!session?.access_token) return;
    const resp = await fetch(apiUrl('/api/trial/start'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ workspace_id: S.WS })
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      if (data?.trial_started_at) {
        S.BZ._trial_started_at = data.trial_started_at;
        localStorage.setItem(trialStartKey(), data.trial_started_at);
      }
    }
  } catch (_) {}
}

export function consumeProTrial(featureLabel = 'PRO') {
  if (isPro()) return true;
  if (isStarter()) return false;
  const st = getTrialStatus();
  if (st.expired) return false;
  if (!st.started) {
    const nowIso = new Date().toISOString();
    persistTrialStart(nowIso);
    toast(tr(
      `بدأت فترة الشهر المجاني لـ ${featureLabel} — بدون بطاقة وتنتهي تلقائياً بدون أي خصم ✓`,
      `1 mois gratuit démarré pour ${featureLabel} — sans carte et fin automatique ✓`,
      `1-month free trial started for ${featureLabel} — no card required, ends automatically ✓`
    ));
  }
  return true;
}

export function runProTrialAction() {
  const cb = PENDING_TRIAL_CB;
  PENDING_TRIAL_CB = null;
  document.getElementById('dlg')?.close();
  if (!consumeProTrial('PRO')) {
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
  return hasBusinessTier() || hasActiveStartedTrial() || monthlyInvoiceCount() < LIMITS.invoicesPerMonth;
}

export function canAddClient() {
  return hasBusinessTier() || hasActiveStartedTrial() || S.C.length < LIMITS.clients;
}

export function canAddService() {
  return hasBusinessTier() || hasActiveStartedTrial() || S.P.length < LIMITS.services;
}

export function proTag() {
  return isPro() ? '' : '<span class="pro-pill">PRO</span>';
}

export function bizTag() {
  return hasBusinessTier() ? '' : `<span class="starter-pill">${tr('التاجر+', 'Starter+', 'Starter+')}</span>`;
}

export function supportWaLink(customText = '') {
  const text = customText || tr(
    `السلام عليكم، أحتاج مساعدة بخصوص تطبيق رواج${S.BIZ ? ` (حساب: ${S.BIZ})` : ''}.`,
    `Bonjour, j’ai besoin d’aide concernant Rawaj${S.BIZ ? ` (boutique : ${S.BIZ})` : ''}.`,
    `Hello, I need help with Rawaj${S.BIZ ? ` (shop: ${S.BIZ})` : ''}.`
  );
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

export function upgradeWaLink(feature = '', tier = 'pro') {
  const n = (S.SET.whatsapp || SUPPORT_WHATSAPP).replace(/\D/g, '') || SUPPORT_WHATSAPP;
  const num = n.length === 8 ? '222' + n : n;
  const planTitle = tier === 'starter'
    ? tr('باقة التاجر (600 أوقية/شهر)', 'Forfait Commerçant Starter (600 MRU/mois)', 'Merchant Starter Plan (600 MRU/mo)')
    : tr('الباقة الاحترافية Pro (1,100 أوقية/شهر)', 'Forfait Pro (1,100 MRU/mois)', 'Pro Plan (1,100 MRU/mo)');
  const text = tr(
    `السلام عليكم، أريد تفعيل ${planTitle} لحساب «${S.BIZ}» في تطبيق رواج.${feature ? '\nالتفاصيل: ' + feature : ''}`,
    `Bonjour, je souhaite activer ${planTitle} pour « ${S.BIZ} ».${feature ? '\nDétails : ' + feature : ''}`,
    `Hello, I want to activate ${planTitle} for "${S.BIZ}".${feature ? '\nDetails: ' + feature : ''}`
  );
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

export function setBillingCycle(cycle) {
  SELECTED_BILLING = cycle === 'annual' ? 'annual' : 'monthly';
  const starterPriceEl = document.getElementById('starterPriceDisplay');
  const starterNoteEl = document.getElementById('starterPriceNote');
  const starterPayBtn = document.getElementById('starterPayCycleBtn');
  const starterWaBtn = document.getElementById('starterSupportDirectBtn');
  if (starterPriceEl) {
    starterPriceEl.textContent = SELECTED_BILLING === 'annual' ? starterAnnualText() : starterMonthlyText();
  }
  if (starterNoteEl) {
    starterNoteEl.textContent = SELECTED_BILLING === 'annual'
      ? tr('توفّر شهرين مجاناً مقارنة بالاشتراك الشهري', '2 mois offerts par rapport au tarif mensuel', 'Save 2 months free compared to monthly')
      : tr('أو 6,000 أوقية / سنة (شهران مجاناً)', 'Ou 6,000 MRU / an (2 mois offerts)', 'Or 6,000 MRU / year (2 months free)');
  }
  if (starterPayBtn) {
    starterPayBtn.setAttribute('onclick', `proSubscribeModal('${SELECTED_BILLING}','starter')`);
  }
  if (starterWaBtn) {
    const label = SELECTED_BILLING === 'annual' ? starterAnnualFullText() : starterMonthlyText();
    starterWaBtn.setAttribute('href', supportWaLink(tr(
      `السلام عليكم، أريد تفعيل باقة التاجر Starter (${label})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`,
      `Bonjour, je souhaite activer le Forfait Commerçant Starter (${label})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`,
      `Hello, I want to activate Merchant Starter Plan (${label})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`
    )));
  }

  const priceEl = document.getElementById('proPriceDisplay');
  const subEl = document.getElementById('proPriceNote');
  const payBtn = document.getElementById('proPayCycleBtn');
  if (priceEl) {
    priceEl.textContent = SELECTED_BILLING === 'annual' ? proAnnualText() : proMonthlyText();
  }
  if (subEl) {
    subEl.textContent = SELECTED_BILLING === 'annual'
      ? tr('توفّر شهرين مجاناً مقارنة بالاشتراك الشهري', '2 mois offerts par rapport au tarif mensuel', 'Save 2 months free compared to monthly')
      : tr('أو 11,000 أوقية / سنة (شهران مجاناً)', 'Ou 11,000 MRU / an (2 mois offerts)', 'Or 11,000 MRU / year (2 months free)');
  }
  if (payBtn) {
    payBtn.setAttribute('onclick', `proSubscribeModal('${SELECTED_BILLING}','pro')`);
  }
  const waBtn = document.getElementById('proSupportDirectBtn');
  if (waBtn) {
    const planLabel = SELECTED_BILLING === 'annual' ? proAnnualFullText() : proMonthlyText();
    waBtn.setAttribute('href', supportWaLink(tr(
      `السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${planLabel})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`,
      `Bonjour, je souhaite activer Rawaj Pro (${planLabel})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`,
      `Hello, I want to activate Rawaj Pro (${planLabel})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`
    )));
  }
  document.querySelectorAll('[data-bill-tab]').forEach(b => {
    b.classList.toggle('on', b.getAttribute('data-bill-tab') === SELECTED_BILLING);
  });
}

export function proSubscribeModal(cycle = SELECTED_BILLING, tier = 'pro') {
  const isAnnual = cycle === 'annual';
  const isStarterTier = tier === 'starter';
  SELECTED_BILLING = isAnnual ? 'annual' : 'monthly';
  const planName = isStarterTier
    ? tr('باقة التاجر (Starter)', 'Forfait Commerçant (Starter)', 'Merchant Plan (Starter)')
    : tr('الباقة الاحترافية (Pro)', 'Forfait Professionnel (Pro)', 'Pro Plan');
  const amountText = isStarterTier
    ? (isAnnual ? starterAnnualFullText() : starterMonthlyText())
    : (isAnnual ? proAnnualFullText() : proMonthlyText());
  const payNum = '27690914';
  const myPhone = S.BZ?.phone || '';

  const tiles = [
    { key: 'bankily', label: 'Bankily', img: 'assets/bankily-logo-lockup.jpg' },
    { key: 'sedad', label: 'Sedad', img: 'assets/sedad-logo.jpg' },
    { key: 'masrvi', label: 'Masrvi', img: 'assets/masrvi-logo.jpg' }
  ];

  open_(`
    <div class="sheet-hero">
      <h2>${tr(`الاشتراك في ${planName}`, `Abonnement ${planName}`, `Subscribe to ${planName}`)}</h2>
      <div class="sheet-hero-sub">${tr('الدفع مباشر داخل التطبيق عبر Bankily أو Sedad أو Masrvi', 'Paiement direct dans l’app via Bankily, Sedad ou Masrvi', 'Pay directly in-app via Bankily, Sedad, or Masrvi')}</div>
    </div>

    <div class="seg-tabs" id="subTierTabs" style="margin-bottom:8px">
      <button type="button" class="${isStarterTier ? 'on' : ''}" onclick="proSubscribeModal('${SELECTED_BILLING}','starter')">${tr('باقة التاجر · 600', 'Commerçant · 600', 'Starter · 600')}</button>
      <button type="button" class="${!isStarterTier ? 'on' : ''}" onclick="proSubscribeModal('${SELECTED_BILLING}','pro')">${tr('Pro + ذكاء اصطناعي · 1,100', 'Pro + IA · 1,100', 'Pro + AI · 1,100')}</button>
    </div>

    <div class="seg-tabs" id="subCycleTabs">
      <button type="button" class="${!isAnnual ? 'on' : ''}" onclick="proSubscribeModal('monthly','${isStarterTier ? 'starter' : 'pro'}')">${isStarterTier ? tr('شهري · 600 أوقية', 'Mensuel · 600 MRU', 'Monthly · 600 MRU') : tr('شهري · 1,100 أوقية', 'Mensuel · 1,100 MRU', 'Monthly · 1,100 MRU')}</button>
      <button type="button" class="${isAnnual ? 'on' : ''}" onclick="proSubscribeModal('annual','${isStarterTier ? 'starter' : 'pro'}')">${isStarterTier ? tr('سنوي · 6,000', 'Annuel · 6,000', 'Annual · 6,000') : tr('سنوي · 11,000', 'Annuel · 11,000', 'Annual · 11,000')} <span class="bill-save-badge">${tr('شهران مجاناً', '2 mois offerts', '2 months free')}</span></button>
    </div>

    <div class="card mt-1" style="background:var(--surface-2);padding:12px 14px">
      <div class="row">
        <span class="mut">${tr('المبلغ المطلوب', 'Montant à payer', 'Amount due')}</span>
        <strong class="pri-val" style="font-size:15.5px">${esc(amountText)}</strong>
      </div>
      <div class="row mt-1" style="padding-top:8px;border-top:1px solid var(--line)">
        <div>
          <span class="mut" style="display:block;font-size:12px">${tr('رقم حساب الاستلام (Bankily / Sedad / Masrvi)', 'Numéro de réception (Bankily / Sedad / Masrvi)', 'Receiver account (Bankily / Sedad / Masrvi)')}</span>
          <strong dir="ltr" style="font-size:17px;color:var(--ink)">${payNum}</strong>
        </div>
        <button type="button" class="sm p" onclick="navigator.clipboard.writeText('${payNum}');toast('${esc(tr(`تم نسخ الرقم ${payNum} ✓`, `Numéro ${payNum} copié ✓`, `Copied ${payNum} ✓`))}')">${tr('نسخ الرقم', 'Copier', 'Copy')}</button>
      </div>
    </div>

    <form onsubmit="submitProPayment(event)" class="mt-2">
      <input type="hidden" name="tier" value="${isStarterTier ? 'starter' : 'pro'}">
      <input type="hidden" name="cycle" value="${isAnnual ? 'annual' : 'monthly'}">
      <input type="hidden" id="subPayMethod" name="method" value="bankily">

      <strong style="display:block;font-size:13.5px;margin-bottom:4px">${t('payment_method_lbl')}</strong>
      <div class="pay-3-grid" data-for="subPayMethod">
        ${tiles.map(item => `
          <button type="button" class="pay-tile ${item.key === 'bankily' ? 'on' : ''}" data-method="${item.key}" onclick="pickMethod('subPayMethod','${item.key}',this)">
            <span class="pay-check" aria-hidden="true">✓</span>
            <div class="pay-logo-box"><img src="${item.img}" alt="${esc(item.label)}"></div>
            <span class="pay-tile-lbl">${esc(item.label)}</span>
          </button>
        `).join('')}
      </div>

      <label>${tr('رقم عملية التحويل (بعد التحويل)', 'Référence de transfert (après paiement)', 'Transfer reference (after transfer)')}
        <input name="ref" required minlength="4" maxlength="60" dir="ltr" placeholder="48291045">
      </label>
      <label>${tr('رقم واتساب حسابك', 'Numéro WhatsApp de votre compte', 'Your account WhatsApp number')}
        <input name="phone" inputmode="tel" dir="ltr" required placeholder="46123456" value="${esc(myPhone)}">
      </label>

      <button type="submit" class="acc mt-1" style="width:100%">${isStarterTier ? tr('تأكيد الدفع وتفعيل باقة التاجر عبر الدعم ✓', 'Confirmer et activer Starter via le support ✓', 'Confirm payment & activate Starter via support ✓') : tr('تأكيد الدفع والتواصل مع الدعم لتفعيل Pro ✓', 'Confirmer le paiement et activer Pro via le support ✓', 'Confirm payment & activate Pro via support ✓')}</button>
    </form>

    <a class="btn p mt-1" style="width:100%;flex-wrap:wrap;white-space:normal" target="_blank" rel="noopener" href="${esc(supportWaLink(tr(`السلام عليكم، أريد تفعيل ${planName} (${amountText})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`, `Bonjour, je souhaite activer ${planName} (${amountText})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`, `Hello, I want to activate ${planName} (${amountText})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`)))}">
      ${ico('whatsapp', 16)}<span>${tr('تفعيل عبر الدعم مباشرة', 'Activer via le support', 'Activate via support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span>
    </a>
  `);
}

export async function submitProPayment(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const tier = x.tier === 'starter' ? 'starter' : 'pro';
  const cycle = x.cycle === 'annual' ? 'annual' : 'monthly';
  const method = x.method || 'bankily';
  const ref = String(x.ref || '').trim();
  let phone = String(x.phone || '').replace(/\D/g, '');
  if (phone.length === 8) phone = '222' + phone;
  if (!ref) return toast(tr('أدخل رقم عملية التحويل أولًا', 'Entrez la référence de transfert', 'Enter the transfer reference first'));

  const tierLabel = tier === 'starter'
    ? tr('باقة التاجر (Starter)', 'Forfait Commerçant (Starter)', 'Merchant Plan (Starter)')
    : tr('الباقة الاحترافية Pro', 'Rawaj Pro', 'Rawaj Pro');
  const amountLabel = tier === 'starter'
    ? (cycle === 'annual' ? starterAnnualFullText() : starterMonthlyText())
    : (cycle === 'annual' ? proAnnualFullText() : proMonthlyText());
  const methodLabel = method === 'sedad' ? 'Sedad' : method === 'masrvi' ? 'Masrvi' : 'Bankily';
  const waConfirm = supportWaLink(tr(
    `السلام عليكم، أريد تفعيل اشتراك رواج (${tierLabel}):\n• المتجر: ${S.BIZ}\n• الخطة: ${amountLabel}\n• الوسيلة: ${methodLabel}\n• رقم العملية: ${ref}\n• رقم واتساب الحساب: +${phone}`,
    `Bonjour, je souhaite activer Rawaj (${tierLabel}) :\n• Boutique : ${S.BIZ}\n• Plan : ${amountLabel}\n• Paiement : ${methodLabel}\n• Référence : ${ref}\n• WhatsApp : +${phone}`,
    `Hello, I want to activate Rawaj (${tierLabel}):\n• Shop: ${S.BIZ}\n• Plan: ${amountLabel}\n• Method: ${methodLabel}\n• Ref: ${ref}\n• WhatsApp: +${phone}`
  ));

  if (S.DEMO) {
    toggleDemoPlan(tier);
    open_(`
      <h2>${tr('تم تأكيد الاشتراك في المعاينة ✓', 'Abonnement confirmé en démo ✓', 'Subscription confirmed in Demo ✓')}</h2>
      <p class="paid">${tr(`تم تفعيل ${tierLabel} عبر ${methodLabel} (رقم العملية: ${ref}).`, `${tierLabel} activé via ${methodLabel} (Réf : ${ref}).`, `${tierLabel} activated via ${methodLabel} (Ref: ${ref}).`)}</p>
      <p class="mut">${tr('في حسابك الحقيقي يتم توجيهك مباشرة لمحادثة الدعم لتفعيل الباقة فورًا:', 'Dans un compte réel, vous êtes redirigé directement vers le support :', 'In a live account, you are directed straight to support for instant activation:')} <bdi dir="ltr" style="white-space:nowrap">${SUPPORT_PHONE_DISPLAY}</bdi></p>
      <a class="btn p mt-2" style="width:100%;flex-wrap:wrap;white-space:normal" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>${t('contact_support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span></a>
    `);
    return;
  }

  const reqPayload = {
    tier,
    cycle,
    amount: amountLabel,
    method: methodLabel,
    ref,
    phone,
    submitted_at: new Date().toISOString()
  };

  try {
    const { data: { session } } = await S.db.auth.getSession();
    if (session?.access_token && S.WS) {
      const resp = await fetch(apiUrl('/api/billing/submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ workspace_id: S.WS, ...reqPayload })
      }).catch(() => null);
      if (resp?.ok) {
        S.BZ = { ...(S.BZ || {}), _pro_payment_request: reqPayload };
      }
    }
  } catch (_) {}

  try { window.open(waConfirm, '_blank', 'noopener'); } catch (_) {}

  open_(`
    <h2>${tr('تم استلام بيانات الدفع بنجاح ✓', 'Paiement enregistré ✓', 'Payment received ✓')}</h2>
    <div class="card mt-1" style="background:var(--ok-bg);border-color:var(--ok);padding:12px 14px">
      <strong class="paid">${tr(`تم تسجيل طلب تفعيل ${tierLabel} (${methodLabel} · ${ref})`, `Demande enregistrée (${tierLabel} · ${methodLabel} · ${ref})`, `Request recorded (${tierLabel} · ${methodLabel} · ${ref})`)}</strong>
      <p class="mut" style="margin:6px 0 0;font-size:13px">${tr('تواصل مباشرة مع الدعم على واتساب ليتم تفعيل الباقة على حسابك فورًا.', 'Contactez directement le support sur WhatsApp pour activer votre forfait immédiatement.', 'Contact support directly on WhatsApp to activate your plan right away.')}</p>
    </div>
    <a class="btn p mt-2" style="width:100%;flex-wrap:wrap;white-space:normal" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>${t('contact_support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span></a>
  `);
}

export function startFreeTrialAndRender(label = 'PRO') {
  if (consumeProTrial(label)) {
    window.render();
  }
}

export function showUpgrade(featureTitle = '', reasonText = '', onTrialAllow = null, targetTier = 'pro') {
  const isStarterTarget = targetTier === 'starter';
  const curIsStarter = isStarter();
  const title = featureTitle || (isStarterTarget
    ? tr('باقة التاجر (600 أوقية/شهر)', 'Forfait Commerçant (600 MRU/mois)', 'Merchant Plan (600 MRU/mo)')
    : tr('الباقة الاحترافية Pro', 'Plan Pro', 'Pro Plan'));
  const st = getTrialStatus();
  const effectiveTrialCb = typeof onTrialAllow === 'function'
    ? onTrialAllow
    : (!curIsStarter && !st.started && st.active && !st.expired ? () => { window.render(); } : null);
  const canTryNow = !isPro() && !curIsStarter && st.active && typeof effectiveTrialCb === 'function';
  PENDING_TRIAL_CB = canTryNow ? effectiveTrialCb : null;

  open_(`
    <div class="sheet-hero">
      <span class="${isStarterTarget ? 'starter-pill lg' : 'pro-pill lg'}">${isStarterTarget ? tr('باقة التاجر 600', 'Starter 600', 'Starter 600') : 'PRO'}</span>
      <h2 style="margin:8px 0 4px">${esc(title)}</h2>
      <div class="sheet-hero-sub">${esc(reasonText || (isStarterTarget
        ? tr('فواتير وزبناء ومنتجات بلا حدود + التقارير والنسخ الاحتياطي بـ 600 أوقية فقط في الشهر.', 'Factures, clients et produits illimités + rapports et sauvegarde dès 600 MRU/mois.', 'Unlimited invoices, clients & products + reports and backup from 600 MRU/month.')
        : tr('افتح الذكاء الاصطناعي ووكيل واتساب التلقائي وجميع أدوات التاجر المحترف بدون قيود.', 'Débloquez l’IA, l’Agent WhatsApp et tous les outils professionnels sans limites.', 'Unlock AI assistants, WhatsApp Agent, and all professional tools with no limits.')))}</div>
    </div>

    ${curIsStarter && !isStarterTarget ? `
      <div class="trial-pill-bar ended">
        ${tr('أنت حاليًا على <strong>باقة التاجر (600 أوقية)</strong> ✓ — كل أدوات المحل والتقارير بلا حدود مفعّلة. مزايا الذكاء الاصطناعي ووكيل واتساب متاحة في باقة <strong>Pro (1,100 أوقية)</strong>.', 'Vous êtes sur le <strong>Forfait Commerçant (600 MRU)</strong> ✓ — tout est illimité sauf l’IA et l’Agent WhatsApp, inclus dans <strong>Pro (1,100 MRU)</strong>.', 'You are on the <strong>Merchant Plan (600 MRU)</strong> ✓ — all core shop tools are unlimited. AI & WhatsApp Agent are included in <strong>Pro (1,100 MRU)</strong>.')}
      </div>
    ` : !isPro() && !curIsStarter ? `
      <div class="trial-pill-bar ${st.active ? '' : 'ended'}">
        ${st.active
          ? `<strong>${t('trial_banner_cta')}</strong>${st.started ? ` (${esc(st.label)})` : ''} — ${t('trial_no_card_note')}`
          : tr('انتهى الشهر المجاني تلقائيًا بدون أي خصم — اختر باقة التاجر (600) أو Pro (1,100) للمتابعة.', 'Mois gratuit terminé sans frais — choisissez Starter (600) ou Pro (1,100).', 'Free month ended with zero charges — choose Starter (600) or Pro (1,100).')
        }
      </div>
    ` : ''}

    <div class="upgrade-perks">
      <div class="perk"><strong>∞</strong><span>${tr('فواتير وزبناء ومنتجات غير محدودة', 'Factures, clients et produits illimités', 'Unlimited invoices, clients & products')}</span></div>
      <div class="perk"><strong>${ico('chart', 16)}</strong><span>${tr('تقارير الأرباح والمصروفات + تصدير Excel + نسخ احتياطي + إزالة العلامة', 'Bénéfices, dépenses, Excel, sauvegarde et retrait de la marque', 'Profit reports, expenses, Excel, backup & watermark removal')}</span></div>
      ${!isStarterTarget ? `
        <div class="perk"><strong>${ico('whatsapp', 16)}</strong><span><strong>${t('nav_whatsapp')}</strong> (${tr(`${PRO_WA_QUOTA} رسالة في الشهر`, `${PRO_WA_QUOTA} messages / mois`, `${PRO_WA_QUOTA} messages / month`)})</span></div>
        <div class="perk"><strong>${ico('sparkles', 16)}</strong><span><strong>${tr('مساعد الفواتير ووكيل المنتجات بالذكاء الاصطناعي', 'Assistant IA Factures & Produits', 'AI Invoice & Product Assistants')}</strong></span></div>
      ` : ''}
    </div>

    <div class="upgrade-price">
      <div>
        ${isStarterTarget ? `
          <span style="display:block;font-size:13px"><strong>${tr('باقة التاجر (بدون ذكاء اصطناعي)', 'Forfait Commerçant (sans IA)', 'Merchant Plan (no AI)')}:</strong> <strong>${esc(starterMonthlyText())}</strong> · ${tr('أو 6,000/سنة', 'ou 6,000/an', 'or 6,000/yr')}</span>
          <span style="display:block;font-size:12px;margin-top:4px;opacity:0.85">${tr('أو Pro مع الذكاء الاصطناعي ووكيل واتساب', 'Ou Pro avec IA & Agent WhatsApp', 'Or Pro with AI & WhatsApp Agent')}: <strong>${esc(proMonthlyText())}</strong></span>
        ` : `
          <span style="display:block;font-size:12.5px">${t('monthly_plan_lbl')}: <strong>${esc(proMonthlyText())}</strong></span>
          <span style="display:block;font-size:12.5px;margin-top:2px">${t('annual_plan_lbl')}: <strong>${esc(proAnnualText())}</strong></span>
        `}
      </div>
    </div>

    <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
      ${canTryNow
        ? `<button class="acc" onclick="runProTrialAction()">${st.started ? `${tr('متابعة الشهر المجاني', 'Continuer le mois gratuit', 'Continue free month')} (${esc(st.label)})` : t('trial_banner_cta')}</button>`
        : ''
      }
      <a class="btn p" style="width:100%" target="_blank" rel="noopener" href="${esc(upgradeWaLink(title, isStarterTarget ? 'starter' : 'pro'))}">${ico('whatsapp', 16)}<span>${isStarterTarget ? tr('تفعيل باقة التاجر (600) عبر الدعم', 'Activer Starter (600) via support', 'Activate Starter (600) via support') : tr('تفعيل Pro عبر التواصل المباشر مع الدعم', 'Activer Pro via le support WhatsApp', 'Activate Pro via Support WhatsApp')}</span></a>
      <button type="button" class="sm" onclick="proSubscribeModal('monthly','${isStarterTarget ? 'starter' : 'pro'}')">${t('pay_in_app_btn')}</button>
      ${S.DEMO
        ? `<button type="button" class="sm" onclick="toggleDemoPlan('${isStarterTarget ? 'starter' : 'pro'}');dlg.close()">${isStarterTarget ? tr('تجربة باقة التاجر (في المعاينة)', 'Tester Starter (démo)', 'Try Starter in Demo') : tr('تفعيل Pro فورًا (في المعاينة)', 'Activer Pro en mode démo', 'Switch to Pro in Demo')}</button>`
        : ''
      }
    </div>
  `);
}

export function requireStarter(featureTitle, reasonText, onTrialAllow = null) {
  if (hasBusinessTier()) return true;
  const st = getTrialStatus();
  if (st.active && st.started && !onTrialAllow) return true;
  showUpgrade(featureTitle, reasonText, onTrialAllow, 'starter');
  return false;
}

export function requirePro(featureTitle, reasonText, onTrialAllow = null) {
  if (isPro()) return true;
  const st = getTrialStatus();
  if (st.active && st.started && !onTrialAllow) return true;
  showUpgrade(featureTitle, reasonText, onTrialAllow, 'pro');
  return false;
}

export function planUsageCard() {
  if (isPro()) return '';
  if (isStarter()) {
    return `
      <div class="card usage-card mt-2">
        <div class="row">
          <div>
            <strong style="font-size:15.5px">${tr('باقتك الحالية: باقة التاجر (600 أوقية/شهر)', 'Forfait actuel : Commerçant Starter (600 MRU/mois)', 'Current plan: Merchant Starter (600 MRU/mo)')}</strong>
            <div class="mut">${tr('فواتير وزبناء ومنتجات غير محدودة · التقارير والأرباح · نسخ احتياطي · بدون علامة رواج', 'Factures, clients & produits illimités · Rapports · Sauvegarde · Sans marque Rawaj', 'Unlimited invoices, clients & products · Reports · Backup · No watermark')}</div>
          </div>
          <button class="sm acc" onclick="plans()">${tr('ترقية لـ PRO', 'Passer à PRO', 'Upgrade to PRO')}</button>
        </div>
      </div>
    `;
  }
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
          <strong style="font-size:15.5px">${tr('باقتك الحالية: الأساسية (مجانية)', 'Plan actuel : Basic (Gratuit)', 'Current plan: Basic (Free)')}</strong>
          <div class="mut">${tr('25 فاتورة/شهر · 20 زبون · 20 منتج · أصناف وأقساط متعددة', '25 factures/mois · 20 clients · 20 produits · multi-articles & acomptes', '25 invoices/mo · 20 clients · 20 products · multi-item & partials')}</div>
        </div>
        <button class="sm acc" onclick="plans()">${tr('الباقات (من 600)', 'Offres (dès 600)', 'Plans (from 600)')}</button>
      </div>

      <div class="trial-pill-bar ${st.active ? '' : 'ended'} mt-2">
        <div class="row" style="gap:8px">
          <span>${st.active
            ? `<strong>${t('trial_banner_cta')}</strong>${st.started ? ` — ${esc(st.label)}` : ` — ${t('trial_no_card_note')}`}`
            : tr('انتهى الشهر المجاني بدون أي خصم — اختر باقة التاجر (600) أو Pro (1,100)', 'Mois gratuit terminé sans frais — choisissez Starter (600) ou Pro (1,100)', 'Free month ended — choose Starter (600) or Pro (1,100)')
          }</span>
          ${st.active
            ? `<button type="button" class="sm acc" onclick="go(8)">${tr('جرّب Pro', 'Essayer Pro', 'Try Pro')}</button>`
            : `<button type="button" class="sm p" onclick="plans()">${tr('عرض الباقات', 'Voir offres', 'View plans')}</button>`
          }
        </div>
      </div>

      <div class="usage-grid mt-2">
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>${t('nav_invoices')}</span><strong class="${cls(invC, LIMITS.invoicesPerMonth)}">${invC}/${LIMITS.invoicesPerMonth}</strong></div>
          <div class="bar"><i style="width:${pct(invC, LIMITS.invoicesPerMonth)}%;${invC >= LIMITS.invoicesPerMonth ? 'background:var(--bad)' : ''}"></i></div>
        </div>
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>${t('nav_clients')}</span><strong class="${cls(cliC, LIMITS.clients)}">${cliC}/${LIMITS.clients}</strong></div>
          <div class="bar"><i style="width:${pct(cliC, LIMITS.clients)}%;${cliC >= LIMITS.clients ? 'background:var(--bad)' : ''}"></i></div>
        </div>
        <div class="usage-item">
          <div class="row" style="font-size:12.5px"><span>${t('nav_products')}</span><strong class="${cls(svcC, LIMITS.services)}">${svcC}/${LIMITS.services}</strong></div>
          <div class="bar"><i style="width:${pct(svcC, LIMITS.services)}%;${svcC >= LIMITS.services ? 'background:var(--bad)' : ''}"></i></div>
        </div>
      </div>
    </div>
  `;
}

export function plansComparisonHTML(inModal = true) {
  const isAnnual = SELECTED_BILLING === 'annual';
  const curTier = getPlanTier();
  const rows = [
    [tr('الفواتير شهريًا', 'Factures / mois', 'Invoices / mo'), `${LIMITS.invoicesPerMonth}`, tr('بلا حدود (∞)', 'Illimité (∞)', 'Unlimited (∞)'), tr('بلا حدود (∞)', 'Illimité (∞)', 'Unlimited (∞)')],
    [tr('الزبناء والمنتجات', 'Clients & produits', 'Clients & products'), `${LIMITS.clients} / ${LIMITS.services}`, tr('بلا حدود (∞)', 'Illimité (∞)', 'Unlimited (∞)'), tr('بلا حدود (∞)', 'Illimité (∞)', 'Unlimited (∞)')],
    [tr('التقارير والأرباح', 'Rapports & profits', 'Profit reports'), '—', '✓', '✓'],
    [tr('Excel + نسخ احتياطي واستعادة', 'Excel + sauvegarde & restauration', 'Excel + backup & restore'), '✓', '✓', '✓'],
    [tr('تذكير واتساب اليدوي', 'Rappel WhatsApp manuel', 'Manual WA reminder'), '✓', '✓', '✓'],
    [tr('إزالة علامة رواج', 'Sans marque Rawaj', 'No Rawaj watermark'), '—', '✓', '✓'],
    [t('nav_whatsapp'), tr('شهر تجربة', '1 mois essai', '1-mo trial'), '—', tr(`${PRO_WA_QUOTA} رسالة/شهر`, `${PRO_WA_QUOTA} msg/mois`, `${PRO_WA_QUOTA} msg/mo`)],
    [tr('مساعد الفواتير ووكيل الصور AI', 'Assistants IA Factures & Photos', 'Invoice & Vision AI'), tr('شهر تجربة', '1 mois essai', '1-mo trial'), '—', '✓']
  ];
  const starterWaUrl = supportWaLink(tr(
    `السلام عليكم، أريد تفعيل باقة التاجر Starter (${isAnnual ? starterAnnualFullText() : starterMonthlyText()})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`,
    `Bonjour, je souhaite activer le Forfait Commerçant Starter (${isAnnual ? starterAnnualFullText() : starterMonthlyText()})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`,
    `Hello, I want to activate Merchant Starter Plan (${isAnnual ? starterAnnualFullText() : starterMonthlyText()})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`
  ));
  const proWaUrl = supportWaLink(tr(
    `السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`,
    `Bonjour, je souhaite activer Rawaj Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`,
    `Hello, I want to activate Rawaj Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`
  ));

  return `
    <div class="seg-tabs" style="max-width:380px;margin:0 auto 12px">
      <button type="button" data-bill-tab="monthly" class="${!isAnnual ? 'on' : ''}" onclick="setBillingCycle('monthly')">${t('monthly_plan_lbl')}</button>
      <button type="button" data-bill-tab="annual" class="${isAnnual ? 'on' : ''}" onclick="setBillingCycle('annual')">${tr('سنوي', 'Annuel', 'Annual')} <span class="bill-save-badge">${tr('شهران مجاناً', '2 mois offerts', '2 months free')}</span></button>
    </div>

    <div class="plans-grid plans-grid-3">
      <div class="card plan ${curTier === 'basic' ? 'plan-cur' : ''}">
        <div class="row">
          <strong style="font-size:17px">${tr('الأساسية (Basic)', 'Basic (Gratuit)', 'Basic (Free)')}</strong>
          <span class="tag paid">${tr('مجانية', 'Gratuit', 'Free')}</span>
        </div>
        <p class="mut" style="margin:6px 0 10px">${tr('للبدء وتجربة التطبيق مجانًا، مع شهر مجاني كامل لمزايا Pro.', 'Pour démarrer gratuitement, avec 1 mois gratuit complet de Pro.', 'Start free with all essentials plus 1 full free month of Pro.')}</p>
        <ul class="plan-list">
          <li><strong>${tr(`${LIMITS.invoicesPerMonth} فاتورة في الشهر`, `${LIMITS.invoicesPerMonth} factures / mois`, `${LIMITS.invoicesPerMonth} invoices / month`)}</strong></li>
          <li><strong>${tr(`${LIMITS.clients} زبون و ${LIMITS.services} منتج`, `${LIMITS.clients} clients et ${LIMITS.services} produits`, `${LIMITS.clients} clients & ${LIMITS.services} products`)}</strong></li>
          <li><strong>${tr('فواتير متعددة الأصناف + دفع جزئي متعدد', 'Multi-articles + paiements partiels multiples', 'Multi-item + multiple partial payments')}</strong></li>
          <li><strong>${tr('نسخ احتياطي واستعادة (JSON) + تصدير Excel مجانًا', 'Sauvegarde/restauration (JSON) + export Excel gratuit', 'Free JSON backup/restore + Excel export')}</strong></li>
          <li><strong>${t('trial_banner_cta')}</strong></li>
        </ul>
      </div>

      <div class="card plan starter ${curTier === 'starter' ? 'plan-cur' : ''}">
        <div class="row">
          <div>
            <strong style="font-size:18px;display:block">${tr('باقة التاجر (Starter)', 'Forfait Commerçant (Starter)', 'Merchant Plan (Starter)')}</strong>
            <div id="starterPriceDisplay" class="pri-val" style="font-weight:800;font-size:16.5px;margin-top:2px">${esc(isAnnual ? starterAnnualText() : starterMonthlyText())}</div>
            <div id="starterPriceNote" class="mut" style="font-size:12px">${isAnnual
              ? tr('توفّر شهرين مجاناً مقارنة بالاشتراك الشهري', '2 mois offerts par rapport au tarif mensuel', 'Save 2 months free compared to monthly')
              : tr('أو 6,000 أوقية / سنة (شهران مجاناً)', 'Ou 6,000 MRU / an (2 mois offerts)', 'Or 6,000 MRU / year (2 months free)')}</div>
          </div>
          <span class="starter-pill lg">${tr('توفير', 'Éco', 'Value')}</span>
        </div>
        <p class="mut" style="margin:8px 0 10px">${tr('كل أدوات إدارة المحل والحسابات بلا قيود بسعر مناسب — بدون ذكاء اصطناعي.', 'Tous les outils boutique sans limites à petit prix — sans IA.', 'All unlimited shop & accounting tools at a budget price — without AI.')}</p>
        <ul class="plan-list">
          <li><strong>${tr('فواتير وزبناء ومنتجات غير محدودة (∞)', 'Factures, clients et produits illimités (∞)', 'Unlimited invoices, clients & products (∞)')}</strong></li>
          <li><strong>${tr('التقارير والأرباح والمصروفات', 'Rapports, bénéfices et dépenses', 'Reports, profits & expenses')}</strong></li>
          <li><strong>${tr('تصدير Excel + نسخ احتياطي (JSON)', 'Export Excel + sauvegarde (JSON)', 'Excel export + backup (JSON)')}</strong></li>
          <li><strong>${tr('تذكير واتساب اليدوي + إزالة علامة رواج', 'Rappel WhatsApp manuel + retrait marque Rawaj', 'Manual WhatsApp reminder + remove Rawaj watermark')}</strong></li>
          <li class="locked">${tr('وكيل واتساب التلقائي ومزايا الذكاء الاصطناعي (في Pro)', 'Agent WhatsApp auto & outils IA (inclus dans Pro)', 'WhatsApp AI Agent & AI assistants (in Pro)')}</li>
        </ul>
        <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
          ${curTier === 'starter'
            ? `<span class="tag paid" style="justify-content:center;padding:8px">${tr('أنت على باقة التاجر حاليًا ✓', 'Forfait Commerçant actif ✓', 'Merchant Plan active ✓')}</span>`
            : !isPro()
              ? `
                <a id="starterSupportDirectBtn" class="btn p" target="_blank" rel="noopener" href="${esc(starterWaUrl)}">${ico('whatsapp', 16)}<span>${tr('تفعيل باقة التاجر عبر الدعم', 'Activer Starter via support', 'Activate Starter via support')}</span></a>
                <button type="button" id="starterPayCycleBtn" class="sm" onclick="proSubscribeModal('${SELECTED_BILLING}','starter')">${t('pay_in_app_btn')}</button>
              `
              : ''
          }
          ${S.DEMO && curTier !== 'starter'
            ? `<button type="button" class="sm" onclick="toggleDemoPlan('starter');${inModal ? 'dlg.close()' : ''}">${tr('تجربة باقة التاجر (في المعاينة)', 'Tester Starter (démo)', 'Try Starter in Demo')}</button>`
            : ''
          }
        </div>
      </div>

      <div class="card plan pro ${curTier === 'pro' ? 'plan-cur' : ''}">
        <div class="row">
          <div>
            <strong style="font-size:19px;display:block">${tr('الباقة الاحترافية (Pro)', 'Plan Professionnel (Pro)', 'Pro Plan')}</strong>
            <div id="proPriceDisplay" class="pri-val" style="font-weight:800;font-size:17px;margin-top:2px">${esc(isAnnual ? proAnnualText() : proMonthlyText())}</div>
            <div id="proPriceNote" class="mut" style="font-size:12px">${isAnnual
              ? tr('توفّر شهرين مجاناً مقارنة بالاشتراك الشهري', '2 mois offerts par rapport au tarif mensuel', 'Save 2 months free compared to monthly')
              : tr('أو 11,000 أوقية / سنة (شهران مجاناً)', 'Ou 11,000 MRU / an (2 mois offerts)', 'Or 11,000 MRU / year (2 months free)')}</div>
          </div>
          <span class="pro-pill lg">${tr('الأكثر طلبًا', 'Populaire', 'Popular')}</span>
        </div>
        <p class="mut" style="margin:8px 0 10px">${tr('كل مزايا باقة التاجر + الذكاء الاصطناعي ووكيل واتساب التلقائي.', 'Tout le forfait Commerçant + IA et Agent WhatsApp automatique.', 'Everything in Starter + AI assistants & automated WhatsApp Agent.')}</p>
        <ul class="plan-list">
          <li><strong>${tr('كل مزايا باقة التاجر بلا حدود (∞)', 'Tout le forfait Commerçant illimité (∞)', 'All unlimited Merchant Plan features (∞)')}</strong></li>
          <li><strong>${tr(`وكيل واتساب الذكي (${PRO_WA_QUOTA} رسالة في الشهر)`, `Agent WhatsApp IA (${PRO_WA_QUOTA} messages / mois)`, `WhatsApp AI Agent (${PRO_WA_QUOTA} messages / month)`)}</strong></li>
          <li><strong>${tr('مساعد الفواتير + وكيل المنتجات بالصورة (AI)', 'Assistant Factures + Agent Produits photo (IA)', 'Invoice AI + Photo Product Agent (AI)')}</strong></li>
          <li><strong>${t('trial_banner_cta')}</strong> — ${t('trial_no_card_note')}</li>
        </ul>
        <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
          ${!isPro()
            ? `
              <a id="proSupportDirectBtn" class="btn acc" target="_blank" rel="noopener" href="${esc(proWaUrl)}">${ico('whatsapp', 16)}<span>${tr('تفعيل Pro عبر التواصل المباشر مع الدعم', 'Activer Pro via le support WhatsApp', 'Activate Pro via Support WhatsApp')}</span></a>
              <button type="button" id="proPayCycleBtn" class="p" onclick="proSubscribeModal('${SELECTED_BILLING}','pro')">${t('pay_in_app_btn')}</button>
            `
            : isPro() && inModal
              ? `<span class="tag paid" style="justify-content:center;padding:8px">${tr('باقتك الاحترافية مفعّلة بالكامل ✓', 'Votre plan Pro est actif ✓', 'Your Pro plan is active ✓')}</span>`
              : ''
          }
          ${S.DEMO && !isPro()
            ? `<button type="button" class="sm" onclick="toggleDemoPlan('pro');${inModal ? 'dlg.close()' : ''}">${tr('تفعيل Pro في المعاينة', 'Tester Pro en démo', 'Switch to Pro in Demo')}</button>`
            : ''
          }
        </div>
      </div>
    </div>

    <div class="card mt-2" style="overflow-x:auto">
      <strong style="display:block;margin-bottom:8px">${tr('مقارنة سريعة بين الباقات الثلاث', 'Comparaison des 3 forfaits', 'Quick comparison of all 3 plans')}</strong>
      <table class="cmp-table">
        <thead>
          <tr>
            <th>${tr('الميزة', 'Fonctionnalité', 'Feature')}</th>
            <th>${tr('الأساسية', 'Basic', 'Basic')}</th>
            <th>${tr('التاجر (600)', 'Starter (600)', 'Starter (600)')}</th>
            <th>${tr('Pro (1,100)', 'Pro (1,100)', 'Pro (1,100)')}</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(([feat, b, s, p]) => `<tr><td>${feat}</td><td class="mut">${b}</td><td><strong>${s}</strong></td><td><strong class="paid">${p}</strong></td></tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function toggleDemoPlan(plan) {
  if (!S.DEMO) return;
  const curTier = getPlanTier();
  const next = plan || (curTier === 'pro' ? 'starter' : curTier === 'starter' ? 'basic' : 'pro');
  if (!S.BZ || typeof S.BZ !== 'object') S.BZ = {};

  if (next === 'starter') {
    S.PLAN = 'basic';
    S.BZ._plan_tier = 'starter';
    S.BZ._trial_revoked = true;
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.qr_status = 'idle';
  } else if (next === 'basic') {
    S.PLAN = 'basic';
    delete S.BZ._plan_tier;
    localStorage.removeItem(trialStartKey());
    delete S.BZ._trial_started_at;
    delete S.BZ._trial_revoked;
    S.WA.monthly_used = 0;
    S.WA.monthly_limit = PRO_WA_QUOTA;
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.qr_status = 'idle';
  } else {
    S.PLAN = 'pro';
    delete S.BZ._plan_tier;
    delete S.BZ._trial_revoked;
    S.WA.monthly_limit = PRO_WA_QUOTA;
  }
  window.updateDemoBanner?.();
  window.render();
  toast(next === 'pro'
    ? tr('تم التبديل إلى الباقة الاحترافية Pro (1,100 أوقية)', 'Passé au plan Pro (démo)', 'Switched to Pro (demo)')
    : next === 'starter'
      ? tr('تم التبديل إلى باقة التاجر (600 أوقية — بدون ذكاء اصطناعي)', 'Passé au Forfait Commerçant Starter (600 MRU — sans IA)', 'Switched to Merchant Starter Plan (600 MRU — no AI)')
      : tr('تم التبديل إلى الباقة الأساسية — جرّب Pro مجاناً شهراً كاملاً', 'Passé au plan Basic — Essayez Pro gratuitement 1 mois complet', 'Switched to Basic — Try Pro free for 1 full month'));
}
