import { S, isPro } from './state.js';
import { esc, ym, open_, toast, apiUrl } from './utils.js';
import { t, tr } from './i18n.js';
import { ico } from './icons.js';

export const TRIAL_DAYS = 30;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const PRO_WA_QUOTA = 100;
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
  const days = customDays >= 1 && customDays <= 90 ? customDays : TRIAL_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

export function getTrialStatus() {
  if (isPro()) {
    return { active: false, started: false, expired: false, remainingMs: Infinity, hoursLeft: Infinity, days: TRIAL_DAYS, label: 'PRO' };
  }
  const durMs = getTrialDurationMs();
  const durDays = Math.round(durMs / (24 * 60 * 60 * 1000));
  if (S.BZ?._trial_revoked) {
    return { active: false, started: true, expired: true, remainingMs: 0, hoursLeft: 0, days: durDays, label: tr('تم إيقاف التجربة', 'Essai arrêté', 'Trial ended') };
  }
  const startIso = getTrialStartIso();
  const startLabel = durDays === TRIAL_DAYS
    ? t('trial_banner_cta')
    : tr(`جرّب Pro مجاناً ${durDays} يوماً`, `Essayer Pro gratuit ${durDays} jours`, `Try Pro free for ${durDays} days`);
  if (!startIso) {
    return { active: true, started: false, expired: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: startLabel };
  }
  const startedMs = Date.parse(startIso);
  if (!Number.isFinite(startedMs)) {
    return { active: true, started: false, expired: false, remainingMs: durMs, hoursLeft: durDays * 24, days: durDays, label: startLabel };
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

export function hasActiveStartedTrial() {
  if (isPro()) return false;
  const st = getTrialStatus();
  return Boolean(st.started && st.active && !st.expired);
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

export function consumeProTrial(featureLabel = 'PRO') {
  if (isPro()) return true;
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
  return isPro() || hasActiveStartedTrial() || monthlyInvoiceCount() < LIMITS.invoicesPerMonth;
}

export function canAddClient() {
  return isPro() || hasActiveStartedTrial() || S.C.length < LIMITS.clients;
}

export function canAddService() {
  return isPro() || hasActiveStartedTrial() || S.P.length < LIMITS.services;
}

export function proTag() {
  return isPro() ? '' : '<span class="pro-pill">PRO</span>';
}

export function supportWaLink(customText = '') {
  const text = customText || tr(
    `السلام عليكم، أحتاج مساعدة بخصوص تطبيق رواج${S.BIZ ? ` (حساب: ${S.BIZ})` : ''}.`,
    `Bonjour, j’ai besoin d’aide concernant Rawaj${S.BIZ ? ` (boutique : ${S.BIZ})` : ''}.`,
    `Hello, I need help with Rawaj${S.BIZ ? ` (shop: ${S.BIZ})` : ''}.`
  );
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

export function upgradeWaLink(feature = '') {
  const n = (S.SET.whatsapp || SUPPORT_WHATSAPP).replace(/\D/g, '') || SUPPORT_WHATSAPP;
  const num = n.length === 8 ? '222' + n : n;
  const text = tr(
    `السلام عليكم، أريد تفعيل الباقة الاحترافية Pro لحساب «${S.BIZ}» في تطبيق رواج.${feature ? '\nالتفاصيل: ' + feature : ''}`,
    `Bonjour, je souhaite activer Rawaj Pro pour « ${S.BIZ} ».${feature ? '\nDétails : ' + feature : ''}`,
    `Hello, I want to activate Rawaj Pro for "${S.BIZ}".${feature ? '\nDetails: ' + feature : ''}`
  );
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

export function setBillingCycle(cycle) {
  SELECTED_BILLING = cycle === 'annual' ? 'annual' : 'monthly';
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
    payBtn.setAttribute('onclick', `proSubscribeModal('${SELECTED_BILLING}')`);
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

export function proSubscribeModal(cycle = SELECTED_BILLING) {
  const isAnnual = cycle === 'annual';
  SELECTED_BILLING = isAnnual ? 'annual' : 'monthly';
  const amountText = isAnnual ? proAnnualFullText() : proMonthlyText();
  const payNum = '27690914';
  const myPhone = S.BZ?.phone || '';

  const tiles = [
    { key: 'bankily', label: 'Bankily', img: 'assets/bankily-logo-lockup.jpg' },
    { key: 'sedad', label: 'Sedad', img: 'assets/sedad-logo.jpg' },
    { key: 'masrvi', label: 'Masrvi', img: 'assets/masrvi-logo.jpg' }
  ];

  open_(`
    <div class="sheet-hero">
      <h2>${tr('الاشتراك في الباقة الاحترافية Pro', 'Abonnement Rawaj Pro', 'Subscribe to Rawaj Pro')}</h2>
      <div class="sheet-hero-sub">${tr('الدفع مباشر داخل التطبيق عبر Bankily أو Sedad أو Masrvi', 'Paiement direct dans l’app via Bankily, Sedad ou Masrvi', 'Pay directly in-app via Bankily, Sedad, or Masrvi')}</div>
    </div>

    <div class="seg-tabs" id="subCycleTabs">
      <button type="button" class="${!isAnnual ? 'on' : ''}" onclick="proSubscribeModal('monthly')">${tr('شهري · 1,100 أوقية', 'Mensuel · 1,100 MRU', 'Monthly · 1,100 MRU')}</button>
      <button type="button" class="${isAnnual ? 'on' : ''}" onclick="proSubscribeModal('annual')">${tr('سنوي · 11,000', 'Annuel · 11,000', 'Annual · 11,000')} <span class="bill-save-badge">${tr('شهران مجاناً', '2 mois offerts', '2 months free')}</span></button>
    </div>

    <div class="card mt-1" style="background:var(--surface-2);padding:12px 14px">
      <div class="row">
        <span class="mut">${tr('المبلغ المطلوب', 'Montant à payer', 'Amount due')}</span>
        <strong style="color:var(--pri);font-size:15.5px">${esc(amountText)}</strong>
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

      <button type="submit" class="acc mt-1" style="width:100%">${tr('تأكيد الدفع والتواصل مع الدعم لتفعيل Pro ✓', 'Confirmer le paiement et activer Pro via le support ✓', 'Confirm payment & activate Pro via support ✓')}</button>
    </form>

    <a class="btn p mt-1" style="width:100%" target="_blank" rel="noopener" href="${esc(supportWaLink(tr(`السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${amountText})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`, `Bonjour, je souhaite activer Rawaj Pro (${amountText})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`, `Hello, I want to activate Rawaj Pro (${amountText})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`)))}">
      ${ico('whatsapp', 16)}<span>${tr(`تفعيل Pro مباشرة عبر الدعم (${SUPPORT_PHONE_DISPLAY})`, `Activer Pro via le support (${SUPPORT_PHONE_DISPLAY})`, `Activate Pro via support (${SUPPORT_PHONE_DISPLAY})`)}</span>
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
  if (!ref) return toast(tr('أدخل رقم عملية التحويل أولًا', 'Entrez la référence de transfert', 'Enter the transfer reference first'));

  const amountLabel = cycle === 'annual' ? proAnnualFullText() : proMonthlyText();
  const methodLabel = method === 'sedad' ? 'Sedad' : method === 'masrvi' ? 'Masrvi' : 'Bankily';
  const waConfirm = supportWaLink(tr(
    `السلام عليكم، أريد تفعيل اشتراك رواج Pro:\n• المتجر: ${S.BIZ}\n• الخطة: ${amountLabel}\n• الوسيلة: ${methodLabel}\n• رقم العملية: ${ref}\n• رقم واتساب الحساب: +${phone}`,
    `Bonjour, je souhaite activer Rawaj Pro :\n• Boutique : ${S.BIZ}\n• Plan : ${amountLabel}\n• Paiement : ${methodLabel}\n• Référence : ${ref}\n• WhatsApp : +${phone}`,
    `Hello, I want to activate Rawaj Pro:\n• Shop: ${S.BIZ}\n• Plan: ${amountLabel}\n• Method: ${methodLabel}\n• Ref: ${ref}\n• WhatsApp: +${phone}`
  ));

  if (S.DEMO) {
    toggleDemoPlan('pro');
    open_(`
      <h2>${tr('تم تأكيد الاشتراك في المعاينة ✓', 'Abonnement confirmé en démo ✓', 'Subscription confirmed in Demo ✓')}</h2>
      <p class="paid">${tr(`تم تفعيل باقة Pro عبر ${methodLabel} (رقم العملية: ${ref}).`, `Rawaj Pro activé via ${methodLabel} (Réf : ${ref}).`, `Rawaj Pro activated via ${methodLabel} (Ref: ${ref}).`)}</p>
      <p class="mut">${tr(`في حسابك الحقيقي يتم توجيهك مباشرة لمحادثة الدعم (${SUPPORT_PHONE_DISPLAY}) لتفعيل Pro فورًا.`, `Dans un compte réel, vous êtes redirigé directement vers le support (${SUPPORT_PHONE_DISPLAY}).`, `In a live account, you are directed straight to support (${SUPPORT_PHONE_DISPLAY}) for instant activation.`)}</p>
      <a class="btn p mt-2" style="width:100%" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>${t('contact_support')} (${SUPPORT_PHONE_DISPLAY})</span></a>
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
    <h2>${tr('تم استلام بيانات الدفع بنجاح ✓', 'Paiement enregistré ✓', 'Payment received ✓')}</h2>
    <div class="card mt-1" style="background:var(--ok-bg);border-color:var(--ok);padding:12px 14px">
      <strong class="paid">${tr(`تم تسجيل طلب تفعيل Pro (${methodLabel} · ${ref})`, `Demande Pro enregistrée (${methodLabel} · ${ref})`, `Pro request recorded (${methodLabel} · ${ref})`)}</strong>
      <p class="mut" style="margin:6px 0 0;font-size:13px">${tr('تواصل مباشرة مع الدعم على واتساب ليتم تفعيل باقة Pro على حسابك فورًا.', 'Contactez directement le support sur WhatsApp pour activer Pro immédiatement.', 'Contact support directly on WhatsApp to activate Pro right away.')}</p>
    </div>
    <a class="btn p mt-2" style="width:100%" target="_blank" rel="noopener" href="${esc(waConfirm)}">${ico('whatsapp', 16)}<span>${t('contact_support')} (${SUPPORT_PHONE_DISPLAY})</span></a>
  `);
}

export function startFreeTrialAndRender(label = 'PRO') {
  if (consumeProTrial(label)) {
    window.render();
  }
}

export function showUpgrade(featureTitle = '', reasonText = '', onTrialAllow = null) {
  const title = featureTitle || tr('الباقة الاحترافية Pro', 'Plan Pro', 'Pro Plan');
  const st = getTrialStatus();
  const effectiveTrialCb = typeof onTrialAllow === 'function'
    ? onTrialAllow
    : (!st.started && st.active && !st.expired ? () => { window.render(); } : null);
  const canTryNow = !isPro() && st.active && typeof effectiveTrialCb === 'function';
  PENDING_TRIAL_CB = canTryNow ? effectiveTrialCb : null;

  open_(`
    <div class="sheet-hero">
      <span class="pro-pill lg">PRO</span>
      <h2 style="margin:8px 0 4px">${esc(title)}</h2>
      <div class="sheet-hero-sub">${esc(reasonText || tr('افتح جميع أدوات التاجر المحترف بدون قيود.', 'Débloquez tous les outils professionnels sans limites.', 'Unlock all professional shop tools with no limits.'))}</div>
    </div>

    ${!isPro() ? `
      <div class="trial-pill-bar ${st.active ? '' : 'ended'}">
        ${st.active
          ? `<strong>${t('trial_banner_cta')}</strong>${st.started ? ` (${esc(st.label)})` : ''} — ${t('trial_no_card_note')}`
          : tr('انتهى الشهر المجاني تلقائيًا بدون أي خصم — اشترك الآن للمتابعة في Pro.', 'Mois gratuit terminé sans frais — passez à Pro pour continuer.', 'Free month ended with zero charges — upgrade to Pro to continue.')
        }
      </div>
    ` : ''}

    <div class="upgrade-perks">
      <div class="perk"><strong>∞</strong><span>${tr('فواتير وعملاء ومنتجات غير محدودة', 'Factures, clients et produits illimités', 'Unlimited invoices, clients & products')}</span></div>
      <div class="perk"><strong>${ico('whatsapp', 16)}</strong><span><strong>${t('nav_whatsapp')}</strong> (${tr(`${PRO_WA_QUOTA} رسالة في الشهر`, `${PRO_WA_QUOTA} messages / mois`, `${PRO_WA_QUOTA} messages / month`)})</span></div>
      <div class="perk"><strong>${ico('sparkles', 16)}</strong><span><strong>${tr('مساعد الفواتير ووكيل المنتجات بالذكاء الاصطناعي', 'Assistant IA Factures & Produits', 'AI Invoice & Product Assistants')}</strong></span></div>
      <div class="perk"><strong>${ico('chart', 16)}</strong><span>${tr('تقارير الأرباح والمصروفات + تصدير Excel + نسخ احتياطي', 'Bénéfices, dépenses, export Excel et sauvegarde', 'Profit reports, expenses, Excel export & backup')}</span></div>
    </div>

    <div class="upgrade-price">
      <div>
        <span style="display:block;font-size:12.5px">${t('monthly_plan_lbl')}: <strong>${esc(proMonthlyText())}</strong></span>
        <span style="display:block;font-size:12.5px;margin-top:2px">${t('annual_plan_lbl')}: <strong>${esc(proAnnualText())}</strong></span>
      </div>
    </div>

    <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
      ${canTryNow
        ? `<button class="acc" onclick="runProTrialAction()">${st.started ? `${tr('متابعة الشهر المجاني', 'Continuer le mois gratuit', 'Continue free month')} (${esc(st.label)})` : t('trial_banner_cta')}</button>`
        : ''
      }
      <a class="btn p" style="width:100%" target="_blank" rel="noopener" href="${esc(upgradeWaLink(title))}">${ico('whatsapp', 16)}<span>${tr('تفعيل Pro عبر التواصل المباشر مع الدعم', 'Activer Pro via le support WhatsApp', 'Activate Pro via Support WhatsApp')}</span></a>
      <button type="button" class="sm" onclick="proSubscribeModal('monthly')">${t('pay_in_app_btn')}</button>
      ${S.DEMO
        ? `<button type="button" class="sm" onclick="toggleDemoPlan('pro');dlg.close()">${tr('تفعيل Pro فورًا (في المعاينة)', 'Activer Pro en mode démo', 'Switch to Pro in Demo')}</button>`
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
          <strong style="font-size:15.5px">${tr('باقتك الحالية: الأساسية (مجانية)', 'Plan actuel : Basic (Gratuit)', 'Current plan: Basic (Free)')}</strong>
          <div class="mut">${tr('25 فاتورة/شهر · 20 عميل · 20 منتج · أصناف وأقساط متعددة', '25 factures/mois · 20 clients · 20 produits · multi-articles & acomptes', '25 invoices/mo · 20 clients · 20 products · multi-item & partials')}</div>
        </div>
        <button class="sm acc" onclick="plans()">${tr('ترقية لـ PRO', 'Passer à PRO', 'Upgrade to PRO')}</button>
      </div>

      <div class="trial-pill-bar ${st.active ? '' : 'ended'} mt-2">
        <div class="row" style="gap:8px">
          <span>${st.active
            ? `<strong>${t('trial_banner_cta')}</strong>${st.started ? ` — ${esc(st.label)}` : ` — ${t('trial_no_card_note')}`}`
            : tr('انتهى الشهر المجاني بدون أي خصم — اشترك الآن للمتابعة', 'Mois gratuit terminé sans frais — passez à Pro', 'Free month ended with zero charges — upgrade to Pro')
          }</span>
          ${st.active
            ? `<button type="button" class="sm acc" onclick="go(8)">${tr('جرّب Pro', 'Essayer Pro', 'Try Pro')}</button>`
            : `<a class="btn sm p" target="_blank" rel="noopener" href="${esc(supportWaLink())}">${tr('تفعيل عبر الدعم', 'Activer via support', 'Activate via support')}</a>`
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
  const rows = [
    [tr('عدد الفواتير شهريًا', 'Factures par mois', 'Invoices per month'), tr(`${LIMITS.invoicesPerMonth} فاتورة / شهر`, `${LIMITS.invoicesPerMonth} factures / mois`, `${LIMITS.invoicesPerMonth} invoices / mo`), tr('غير محدود (∞)', 'Illimité (∞)', 'Unlimited (∞)')],
    [tr('عدد العملاء', 'Nombre de clients', 'Clients'), tr(`${LIMITS.clients} عميل`, `${LIMITS.clients} clients`, `${LIMITS.clients} clients`), tr('غير محدود (∞)', 'Illimité (∞)', 'Unlimited (∞)')],
    [tr('المنتجات والخدمات', 'Produits & services', 'Products & services'), tr(`${LIMITS.services} منتج / خدمة`, `${LIMITS.services} produits`, `${LIMITS.services} products`), tr('غير محدود (∞)', 'Illimité (∞)', 'Unlimited (∞)')],
    [tr('فواتير متعددة الأصناف', 'Factures multi-articles', 'Multi-item invoices'), tr('مسموحة ✓', 'Inclus ✓', 'Included ✓'), tr('متعددة + خصومات ✓', 'Multi + remises ✓', 'Multi + discounts ✓')],
    [tr('دفعات جزئية متعددة لنفس الفاتورة', 'Paiements partiels multiples', 'Multiple partial payments'), tr('مسموحة ✓', 'Inclus ✓', 'Included ✓'), tr('بلا حدود ✓', 'Illimité ✓', 'Unlimited ✓')],
    [t('nav_whatsapp'), t('trial_banner_cta'), tr(`${PRO_WA_QUOTA} رسالة في الشهر`, `${PRO_WA_QUOTA} messages / mois`, `${PRO_WA_QUOTA} messages / mo`)],
    [tr('مساعد الفواتير والذكاء الاصطناعي', 'Assistant IA Factures', 'AI Invoice Assistant'), t('trial_banner_cta'), tr('مفعّل بالكامل ✓', 'Complet ✓', 'Full access ✓')],
    [tr('تصدير Excel + نسخ احتياطي', 'Export Excel + sauvegarde', 'Excel export + backup'), t('trial_banner_cta'), tr('مفعّل بالكامل ✓', 'Complet ✓', 'Full access ✓')]
  ];
  const proWaUrl = supportWaLink(tr(
    `السلام عليكم، أريد تفعيل الباقة الاحترافية Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` لحساب «${S.BIZ}»` : ''}.`,
    `Bonjour, je souhaite activer Rawaj Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` pour « ${S.BIZ} »` : ''}.`,
    `Hello, I want to activate Rawaj Pro (${isAnnual ? proAnnualFullText() : proMonthlyText()})${S.BIZ ? ` for "${S.BIZ}"` : ''}.`
  ));

  return `
    <div class="seg-tabs" style="max-width:380px;margin:0 auto 12px">
      <button type="button" data-bill-tab="monthly" class="${!isAnnual ? 'on' : ''}" onclick="setBillingCycle('monthly')">${tr('شهري · 1,100 أوقية', 'Mensuel · 1,100 MRU', 'Monthly · 1,100 MRU')}</button>
      <button type="button" data-bill-tab="annual" class="${isAnnual ? 'on' : ''}" onclick="setBillingCycle('annual')">${tr('سنوي · 11,000', 'Annuel · 11,000', 'Annual · 11,000')} <span class="bill-save-badge">${tr('شهران مجاناً', '2 mois offerts', '2 months free')}</span></button>
    </div>

    <div class="plans-grid">
      <div class="card plan ${!isPro() ? 'plan-cur' : ''}">
        <div class="row">
          <strong style="font-size:18px">${tr('الباقة الأساسية (Basic)', 'Plan Basic (Gratuit)', 'Basic Plan (Free)')}</strong>
          <span class="tag paid">${tr('مجانية', 'Gratuit', 'Free')}</span>
        </div>
        <p class="mut" style="margin:6px 0 10px">${tr('كل الأساسيات لإدارة محلك مجانًا، مع شهر مجاني كامل لمزايا Pro.', 'Tout l’essentiel pour gérer votre boutique gratuitement, avec 1 mois gratuit complet de Pro.', 'All essentials to manage your shop for free, with 1 full free month of Pro.')}</p>
        <ul class="plan-list">
          <li><strong>${tr(`${LIMITS.invoicesPerMonth} فاتورة في الشهر`, `${LIMITS.invoicesPerMonth} factures par mois`, `${LIMITS.invoicesPerMonth} invoices per month`)}</strong></li>
          <li><strong>${tr(`${LIMITS.clients} عميل و ${LIMITS.services} منتج / خدمة`, `${LIMITS.clients} clients et ${LIMITS.services} produits / services`, `${LIMITS.clients} clients & ${LIMITS.services} products / services`)}</strong></li>
          <li><strong>${tr('فاتورة متعددة الأصناف مسموحة مجانًا', 'Factures multi-articles incluses', 'Multi-item invoices included')}</strong></li>
          <li><strong>${tr('دفعات جزئية متعددة لنفس الفاتورة مسموحة مجانًا', 'Paiements partiels multiples inclus', 'Multiple partial payments included')}</strong></li>
          <li><strong>${t('trial_banner_cta')}</strong> — ${t('trial_no_card_note')}</li>
        </ul>
      </div>

      <div class="card plan pro">
        <div class="row">
          <div>
            <strong style="font-size:19px;display:block">${tr('الباقة الاحترافية (Pro)', 'Plan Professionnel (Pro)', 'Pro Plan')}</strong>
            <div id="proPriceDisplay" style="color:var(--pri);font-weight:800;font-size:17px;margin-top:2px">${esc(isAnnual ? proAnnualText() : proMonthlyText())}</div>
            <div id="proPriceNote" class="mut" style="font-size:12px">${isAnnual
              ? tr('توفّر شهرين مجاناً مقارنة بالاشتراك الشهري', '2 mois offerts par rapport au tarif mensuel', 'Save 2 months free compared to monthly')
              : tr('أو 11,000 أوقية / سنة (شهران مجاناً)', 'Ou 11,000 MRU / an (2 mois offerts)', 'Or 11,000 MRU / year (2 months free)')}</div>
          </div>
          <span class="pro-pill lg">${tr('الأكثر طلبًا', 'Populaire', 'Popular')}</span>
        </div>
        <p class="mut" style="margin:8px 0 10px">${tr('كل مزايا رواج بلا قيود — الدفع داخل التطبيق عبر Bankily أو Sedad أو Masrvi مع تفعيل فوري عبر الدعم.', 'Toutes les fonctions sans limites — paiement dans l’app via Bankily, Sedad ou Masrvi avec activation directe par le support.', 'All features unlimited — pay in-app via Bankily, Sedad, or Masrvi with direct support activation.')}</p>
        <ul class="plan-list">
          <li><strong>${tr('فواتير وعملاء ومنتجات غير محدودة (∞)', 'Factures, clients et produits illimités (∞)', 'Unlimited invoices, clients & products (∞)')}</strong></li>
          <li><strong>${tr(`وكيل واتساب الذكي (${PRO_WA_QUOTA} رسالة في الشهر)`, `Agent WhatsApp IA (${PRO_WA_QUOTA} messages / mois)`, `WhatsApp AI Agent (${PRO_WA_QUOTA} messages / month)`)}</strong></li>
          <li><strong>${tr('وكيل الفواتير والهوية بالذكاء الاصطناعي', 'Assistant IA Factures & Boutique', 'AI Invoice & Shop Assistant')}</strong></li>
          <li><strong>${tr('تصدير Excel + نسخ احتياطي كامل للبيانات', 'Export Excel + sauvegarde complète', 'Excel export + full data backup')}</strong></li>
          <li><strong>${t('trial_banner_cta')}</strong> — ${t('trial_no_card_note')}</li>
        </ul>
        <div class="row-start mt-2" style="flex-direction:column;align-items:stretch">
          ${!isPro()
            ? `
              <a id="proSupportDirectBtn" class="btn acc" target="_blank" rel="noopener" href="${esc(proWaUrl)}">${ico('whatsapp', 16)}<span>${tr('تفعيل Pro عبر التواصل المباشر مع الدعم', 'Activer Pro via le support WhatsApp', 'Activate Pro via Support WhatsApp')}</span></a>
              <button type="button" id="proPayCycleBtn" class="p" onclick="proSubscribeModal('${SELECTED_BILLING}')">${t('pay_in_app_btn')}</button>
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
      <strong style="display:block;margin-bottom:8px">${tr('مقارنة سريعة بين الباقتين', 'Comparaison rapide', 'Quick comparison')}</strong>
      <table class="cmp-table">
        <thead><tr><th>${tr('الميزة', 'Fonctionnalité', 'Feature')}</th><th>${tr('الأساسية (مجانية)', 'Basic (Gratuit)', 'Basic (Free)')}</th><th>${tr('الاحترافية Pro', 'Pro', 'Pro')}</th></tr></thead>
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
  toast(S.PLAN === 'pro'
    ? tr('تم التبديل إلى الباقة الاحترافية Pro', 'Passé au plan Pro (démo)', 'Switched to Pro (demo)')
    : tr('تم التبديل إلى الباقة الأساسية — جرّب Pro مجاناً شهراً كاملاً', 'Passé au plan Basic — Essayez Pro gratuitement 1 mois complet', 'Switched to Basic — Try Pro free for 1 full month'));
}
