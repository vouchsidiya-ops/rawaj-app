import { S, st, brand, load, resetApp, enterDemo, exitDemo, updateDemoBanner, refreshDemoLocale, persistOfflineState, restoreOfflineState, updateOfflineBanner } from './state.js';
import { isOfflineNow, isNetworkError, getLastOfflineSession, getOfflineQueue, syncOfflineQueue } from './offline.js';
import { fail, ok, day, cycleTheme, toast, open_, SITE_URL, APP_VERSION, esc, apiUrl, pwInput, togglePw, compressAvatarFile, IMG_OK } from './utils.js';
import { t, tr, setLang, applyLangToShell } from './i18n.js';
import { ico } from './icons.js';
import { showUpgrade, requireStarter, requirePro, plansComparisonHTML, toggleDemoPlan, runProTrialAction, startFreeTrialAndRender, setBillingCycle, proSubscribeModal, submitProPayment, supportWaLink, SUPPORT_PHONE_DISPLAY } from './plans.js';
import { dash, openNotifications, dismissOnboarding, cashboxAuditModal, updateCashboxAudit } from './views/dashboard.js';
import { list, setInvFilter, setInvSort, searchInv, quickPartialPicker, pickMethod, editDraft, newForm, newInvoiceView, toggleQuickClient, saveOnlyInv, saveAsDraft, setInvMode, setInitPct, stepLineQty, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal, addInv, dupInv, delDraft, doDelDraft, delInv, doDelInv, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, delPay, show, shareInvoice, printThermalReceipt, scanPayReceipt, sendReceiptWa, sendQuoteWa } from './views/invoices.js';
import { clients, clientSheet, waTemplates, statement, record, clientForm, confirmDelClient, delClient, doDelClient, saveClient } from './views/clients.js';
import { pages, setSvcTab, itemForm, delService, delStockInvoice, saveItem, pageForm, confirmDelPage, doDelPage, savePage, pickProdPhoto, clearFormPhoto, updateProdProfitPreview, stepProdQty, quickRestockPrompt, saveQuickRestock, stockIntakeForm, saveStockIntake, showStockInvoice, stockSummaryInvoice, pickInvAiChip, clearInvAiPhoto, clearInvAiChat, sendInvAi, retryInvAi, runInvAiAction } from './views/services.js';
import { reports, expForm, saveExp, delExp, csvInvoices, csvExpenses } from './views/reports.js';
import { assistantView, loadAssistant, chip, ask, retryAsk, copyAgentMsg, history_, openChat, delChat, newChat, runAgentAction } from './views/assistant.js';
import { more, ownerProfileForm, saveOwnerProfile, onProfileAvatarPick, setProfileAvatarFit, clearProfileAvatar, useLegacyBrandLogo, pickBrandPreset, onCustomBrandColor, siteLinkModal, exportBackup, backupHubModal, setCsvImportKind, onBackupFilePick, applyBackupRestore, onCsvImportPick, applyCsvImport, plans, bizForm, saveBiz, reloadSet, settings, testAgentSpeed, saveSettings, saveKey, loadAcc, toggleAdminWa, setAccountTrial, renameAccountForm, saveAccountName, accounts, setPlan, toggle, detail, accForm, resetForm, adminResetSubmit, invite, linkForm, adminCall, passForm, savePass, logout } from './views/settings.js';
import { quickPOS, posTap, posPrice, posQty, posCheckout, posSetSearch, posSearchKey, posSetCat, posBarcodeMatch, scanBarcode, stopBarcodeScan, paymentCardModal, copyPayCardText, downloadPayCardPNG, goalForm, saveGoal } from './views/pos.js';
import { whatsappView, loadWhatsApp, checkServerHealth, saveApiServer, previewQrFlow, setWaSubtab, setWaConnMode, setWaInvoiceMedia, toggleWaAntiBan, setWaAutoMarkPaid, clearWaOwnerAlert, openWaDirectForClient, onWaDirectClientSelect, pickWaDirectPhoto, clearWaDirectPhoto, sendWaDirect, startWaQr, startWaPairing, demoCompleteQr, disconnectWaQr, pickWaSimChip, setWaAutoIssue, toggleWaShop, saveWaConfig, runWaSim, pickWaTrainChip, sendWaTrain, addWaRuleForm, delWaRule, saveWaInstructions, sendInvViaAgent, sendSelectedInvViaAgent, toggleWaVoiceRec } from './views/whatsapp.js';

const VIEWS = [dash, list, pages, clients, accounts, assistantView, more, reports, whatsappView, newInvoiceView];
let AUTH_MODE = 'login';
let LOGIN_METHOD = 'password';
let LOGIN_OTP_PHONE = '';
let RESET_OTP_PHONE = '';
let DEFERRED_INSTALL_PROMPT = null;
let SIGNUP_AVATAR = { dataUrl: '', fit: 'contain' };

function isPwaInstalled() {
  return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true;
}

function syncInstallBtn() {
  const btn = document.getElementById('installAppBtn');
  if (!btn) return;
  btn.hidden = isPwaInstalled() || !DEFERRED_INSTALL_PROMPT;
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  DEFERRED_INSTALL_PROMPT = e;
  syncInstallBtn();
});

window.addEventListener('appinstalled', () => {
  DEFERRED_INSTALL_PROMPT = null;
  syncInstallBtn();
  toast(tr('تم تثبيت تطبيق رواج على هاتفك بنجاح ✓', 'Rawaj a été installé sur votre téléphone ✓', 'Rawaj has been installed on your phone ✓'));
});

export async function triggerNativeInstall() {
  if (!DEFERRED_INSTALL_PROMPT) return;
  try {
    document.getElementById('dlg')?.close();
    DEFERRED_INSTALL_PROMPT.prompt();
    const choice = await DEFERRED_INSTALL_PROMPT.userChoice;
    if (choice?.outcome === 'accepted') {
      toast(tr('جارٍ تثبيت تطبيق رواج على هاتفك…', 'Installation de Rawaj en cours…', 'Installing Rawaj on your phone…'));
    }
    DEFERRED_INSTALL_PROMPT = null;
    syncInstallBtn();
  } catch (_) {}
}

export async function copyInstallLink() {
  const url = SITE_URL;
  try {
    await navigator.clipboard.writeText(url);
    toast(tr('تم نسخ رابط رواج — افتحه في متصفح Chrome لتثبيت مباشر ✓', 'Lien copié — ouvrez-le dans Google Chrome pour installer ✓', 'Link copied — open in Google Chrome to install ✓'));
  } catch (_) {
    toast(url);
  }
}

export async function installApp() {
  if (isPwaInstalled()) {
    return toast(tr('تطبيق رواج مثبّت بالفعل على هاتفك ✓', 'Rawaj est déjà installé sur votre téléphone ✓', 'Rawaj is already installed on your phone ✓'));
  }
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);

  if (DEFERRED_INSTALL_PROMPT && !isSamsung) {
    return triggerNativeInstall();
  }

  open_(`
    <h2>📲 ${t('install_cta')}</h2>
    <p class="mut">${tr('يعمل رواج كتطبيق حقيقي سريع على شاشتك الرئيسية بدون الحاجة لمتجر التطبيقات:', 'Rawaj fonctionne comme une vraie application sur votre écran d’accueil :', 'Rawaj works like a fast native app on your home screen:')}</p>
    ${isIOS ? `
      <ol class="qr-steps" style="margin:10px 0">
        <li>${tr('اضغط زر <strong>المشاركة ⬆️</strong> في أسفل متصفح سفاري (Safari)', 'Touchez le bouton <strong>Partager ⬆️</strong> en bas de Safari', 'Tap the <strong>Share ⬆️</strong> button at the bottom of Safari')}</li>
        <li>${tr('مرّر للأسفل واختر <strong>إضافة إلى الصفحة الرئيسية</strong>', 'Choisissez <strong>Sur l’écran d’accueil</strong>', 'Select <strong>Add to Home Screen</strong>')}</li>
        <li>${tr('اضغط <strong>إضافة</strong> — وسيظهر تطبيق رواج على شاشتك فورًا!', 'Touchez <strong>Ajouter</strong> — Rawaj apparaîtra immédiatement !', 'Tap <strong>Add</strong> — Rawaj will appear right away!')}</li>
      </ol>
    ` : `
      ${isSamsung ? `
        <div class="qr-risk-box" style="margin:10px 0">
          <strong>⚠️ ${tr('ملاحظة هامة لمتصفح سامسونج (Samsung Internet)', 'Note importante pour Samsung Internet', 'Important note for Samsung Internet')}</strong>
          <p>${tr('نوصي بفتح الرابط في <strong>Google Chrome</strong> للتثبيت الفوري بدون تحذيرات.', 'Nous recommandons d’ouvrir le lien dans <strong>Google Chrome</strong> pour une installation directe.', 'We recommend opening this link in <strong>Google Chrome</strong> for instant installation.')}</p>
        </div>
      ` : ''}
      <ol class="qr-steps" style="margin:10px 0">
        <li>${tr('افتح الموقع في متصفح <strong>Google Chrome</strong> على هاتفك الأندرويد', 'Ouvrez le site dans <strong>Google Chrome</strong> sur Android', 'Open this site in <strong>Google Chrome</strong> on Android')}</li>
        <li>${tr('اضغط قائمة النقاط الثلاث <strong>⋮</strong> أعلى المتصفح', 'Touchez le menu <strong>⋮</strong> en haut du navigateur', 'Tap the <strong>⋮</strong> menu at the top')}</li>
        <li>${tr('اختر <strong>تثبيت التطبيق (Install app)</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong>', 'Choisissez <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>', 'Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>')}</li>
      </ol>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
        <button type="button" class="p" style="width:100%" onclick="copyInstallLink()">${tr('نسخ الرابط لفتحه في Chrome', 'Copier le lien pour Chrome', 'Copy link for Chrome')}</button>
        ${DEFERRED_INSTALL_PROMPT ? `<button type="button" class="acc" style="width:100%" onclick="triggerNativeInstall()">${tr('التثبيت من هنا الآن', 'Installer maintenant', 'Install now')}</button>` : ''}
      </div>
    `}
  `);
}

function syncTopbar(isLanding = false) {
  const topBrand = document.getElementById('topBrand');
  const topTitle = document.getElementById('topPageTitle');
  const heading = document.getElementById('pageHeading');
  const backBtn = document.getElementById('hdrBackBtn');
  const bellBtn = document.getElementById('bellBtn');
  const bellDot = document.getElementById('bellDot');
  const setBtn = document.getElementById('settingsHdrBtn');
  const langPills = document.getElementById('landingLangPills');

  if (isLanding) {
    if (topBrand) topBrand.hidden = false;
    if (topTitle) topTitle.hidden = true;
    if (backBtn) backBtn.hidden = true;
    if (bellBtn) bellBtn.hidden = true;
    if (setBtn) setBtn.hidden = true;
    if (langPills) langPills.hidden = false;
    applyLangToShell();
    return;
  }

  if (langPills) langPills.hidden = true;
  if (bellBtn) bellBtn.hidden = S.tab === 9;
  if (setBtn) setBtn.hidden = S.tab === 6 || S.tab === 9;

  if (bellDot) {
    const hasAlert = S.V.some(v => (!v.draft && st(v) === 'overdue') || v.draft);
    bellDot.hidden = !hasAlert;
  }

  const isHome = S.tab === 0;
  const isMainTab = [0, 1, 3, 7].includes(S.tab);
  if (topBrand) topBrand.hidden = !isHome;
  if (topTitle) topTitle.hidden = isHome;
  if (backBtn) backBtn.hidden = isMainTab;

  if (heading && !isHome) {
    const titleMap = {
      1: t('invoices_title'),
      2: t('nav_products'),
      3: t('clients_debts_title'),
      4: t('nav_accounts'),
      5: t('nav_assistant'),
      6: t('settings_title'),
      7: t('reports_title'),
      8: t('nav_whatsapp'),
      9: S.newInvCfg?.editNum ? `${t('edit_draft_title')} ${S.newInvCfg.editNum}` : t('new_invoice_title')
    };
    heading.textContent = titleMap[S.tab] || t('brand');
  }
}

export function goBack() {
  if (S.tab === 9) {
    const target = [0, 1, 3, 7].includes(S.prevTab) ? S.prevTab : 1;
    S.newInvCfg = null;
    go(target);
    return;
  }
  go(0);
}

export function render() {
  applyLangToShell();
  syncTopbar(false);
  updateOfflineBanner();
  const view = document.getElementById('view');
  view.innerHTML = VIEWS[S.tab]();
  syncInstallBtn();

  const onMobile = S.tab === 9 ? 1 : [0, 1, 3, 7].includes(S.tab) ? S.tab : -1;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', +b.dataset.t === onMobile));
  document.querySelectorAll('#sideNav button').forEach(b => b.classList.toggle('on', +b.dataset.t === (S.tab === 9 ? 1 : S.tab)));
}

export function go(i) {
  if (i !== S.tab && [0, 1, 3, 7].includes(S.tab)) S.prevTab = S.tab;
  S.tab = i;
  render();
  scrollTo(0, 0);
  if (i === 5) loadAssistant();
  if (i === 8) loadWhatsApp();
  if (i === 4 && S.ADM) loadAcc();
}

function normWaDigits(raw) {
  const ascii = String(raw || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const d = ascii.replace(/\D/g, '').replace(/^00+/, '');
  return d.length === 8 ? '222' + d : d;
}

function waSynthEmail(rawPhone) {
  const d = normWaDigits(rawPhone);
  return d ? `wa${d}@rawaj.app` : '';
}

export function setAuthMode(mode) {
  AUTH_MODE = mode === 'signup' ? 'signup' : 'login';
  LOGIN_OTP_PHONE = '';
  login();
}

export function setLoginMethod(method) {
  LOGIN_METHOD = method === 'password' ? 'password' : 'otp';
  LOGIN_OTP_PHONE = '';
  login();
}

export function resetWaOtpFlow() {
  LOGIN_OTP_PHONE = '';
  login();
}

export function login() {
  brand(true);
  syncTopbar(true);
  syncInstallBtn();
  updateOfflineBanner();
  document.getElementById('nav').hidden = true;
  document.getElementById('sidebar').hidden = true;
  document.getElementById('quickInvBtn').hidden = true;
  document.getElementById('demoBanner').hidden = true;

  const isSignup = AUTH_MODE === 'signup';
  const otpAvailable = Boolean(S.WA?.otp_configured);
  const isOtpLogin = otpAvailable && LOGIN_METHOD !== 'password';

  document.getElementById('view').innerHTML = `
    <div class="landing-wrap">
      <div class="landing-top">
        <section class="app-hero landing-hero">
          <div>
            <div class="row-start" style="margin-bottom:10px">
              <img src="assets/rawaj-mark.png" alt="${esc(t('brand'))}" style="height:36px;width:auto;object-fit:contain">
              <span class="pro-pill lg">${t('trial_banner_cta')}</span>
            </div>
            <h2 style="margin-top:6px;font-size:clamp(22px,4.5vw,30px)">${t('slogan')}</h2>
            <p>${tr(
              `فواتير فورية، تتبّع الزبناء والديون، طرق الدفع Bankily وSedad وMasrvi ونقداً، المخزون والأرباح، والتقارير في مكان واحد. ${t('trial_no_card_note')}`,
              `Factures instantanées, suivi des clients et dettes, paiements Bankily, Sedad, Masrvi et espèces, stock et rapports au même endroit. ${t('trial_no_card_note')}`,
              `Instant invoices, clients & debts tracking, Bankily, Sedad, Masrvi & cash payments, inventory, and reports in one place. ${t('trial_no_card_note')}`
            )}</p>
            <div class="row-start" style="flex-wrap:wrap">
              <button type="button" class="acc" onclick="setAuthMode('signup');document.getElementById('authCard')?.scrollIntoView({behavior:'smooth'})">${t('signup_btn')}</button>
              <button type="button" class="sm" style="background:#144B59;color:#FFFFFF;border-color:#266373" onclick="installApp()">${ico('download', 16)}<span>${t('install_cta')}</span></button>
            </div>
          </div>
          <div class="landing-logo-wrap">
            <img class="landing-logo-img" src="assets/rawaj-logo.png" alt="${esc(t('brand'))}">
          </div>
        </section>

        <div class="card landing-login" id="authCard">
          <div style="margin-bottom:10px">
            <h2 style="margin:0">${isSignup ? t('signup_heading') : t('login_heading')}</h2>
            <div class="mut">${isSignup ? t('signup_sub') : t('login_sub')}</div>
          </div>

          <div class="seg-tabs" id="authModeTabs">
            <button type="button" class="${!isSignup ? 'on' : ''}" onclick="setAuthMode('login')">${t('login_tab')}</button>
            <button type="button" class="${isSignup ? 'on' : ''}" onclick="setAuthMode('signup')">${t('signup_tab')}</button>
          </div>

          ${isSignup ? `
            <form onsubmit="signup(event)">
              <div class="signup-avatar-row">
                <div id="signupAvatarPrev" class="acct-avatar-box ${SIGNUP_AVATAR.dataUrl ? 'has-img' : ''}" style="width:48px;height:48px;border-radius:14px">
                  ${SIGNUP_AVATAR.dataUrl
                    ? `<img src="${SIGNUP_AVATAR.dataUrl}" alt="${esc(t('brand'))}" class="acct-avatar-img ${SIGNUP_AVATAR.fit === 'cover' ? 'fit-cover' : 'fit-contain'}">`
                    : `<span class="acct-avatar-init" style="background:#0B3A46;font-size:18px">${ico('store', 20)}</span>`
                  }
                </div>
                <div style="flex:1;min-width:0">
                  <strong style="display:block;font-size:13px">${tr('صورة البروفايل أو شعار المحل (اختياري)', 'Photo de profil ou logo (optionnel)', 'Profile photo or shop logo (optional)')}</strong>
                  <span class="mut" style="font-size:11.5px">${tr('يمكنك إضافتها الآن أو لاحقًا من الإعدادات', 'Ajoutez maintenant ou plus tard', 'Add now or later in Settings')}</span>
                </div>
                <input type="file" id="signupAvatarFile" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*" hidden onchange="onSignupAvatarPick(this)">
                <div class="row-start" style="gap:5px;flex-shrink:0">
                  <button type="button" class="sm" onclick="document.getElementById('signupAvatarFile').click()">${tr('اختيار', 'Choisir', 'Pick')}</button>
                  <button type="button" id="signupAvatarClr" class="sm" ${SIGNUP_AVATAR.dataUrl ? '' : 'hidden'} onclick="clearSignupAvatar()" aria-label="${esc(tr('حذف', 'Supprimer', 'Remove'))}">×</button>
                </div>
              </div>
              <label>${tr('اسم صاحب المحل', 'Nom du propriétaire', 'Shop owner name')}
                <input name="owner_name" required maxlength="80" placeholder="${esc(tr('مثال: محمد ولد أحمد', 'Ex : Mohamed Ould Ahmed', 'e.g. Mohamed Ould Ahmed'))}">
              </label>
              <label>${t('shop_name_lbl')}
                <input name="shop_name" required maxlength="80" placeholder="${esc(tr('متجر النور', 'Boutique Al-Nour', 'Al-Nour Shop'))}">
              </label>
              <label>${t('field_whatsapp')}
                <input name="whatsapp" dir="ltr" inputmode="tel" pattern="[+0-9٠-٩۰-۹ ]{8,16}" required placeholder="46123456">
              </label>
              <label>${t('simple_pass_lbl')}
                ${pwInput({ name: 'password', minlength: 6, required: true, autocomplete: 'new-password', placeholder: tr('مثال: 123456', 'Ex : 123456', 'e.g. 123456') })}
              </label>
              <label>${t('email_optional_lbl')}
                <input name="email" type="email" dir="ltr" placeholder="${esc(tr('اختياري — اتركه فارغًا إن شئت', 'Optionnel — laissez vide si souhaité', 'Optional — leave blank if desired'))}">
              </label>
              <p id="authErr" class="overdue" style="margin:4px 0"></p>
              <button class="acc mt-1" id="signupBtn" style="width:100%">${t('signup_btn')}</button>
              <p class="mut" style="text-align:center;font-size:12px;margin:6px 0 0">${t('trial_no_card_note')}</p>
            </form>
          ` : `
            ${otpAvailable ? `
              <div class="seg-tabs" id="loginMethodTabs" style="margin-bottom:10px">
                <button type="button" class="${isOtpLogin ? 'on' : ''}" onclick="setLoginMethod('otp')">${t('login_otp_tab')}</button>
                <button type="button" class="${!isOtpLogin ? 'on' : ''}" onclick="setLoginMethod('password')">${t('login_pass_tab')}</button>
              </div>
            ` : ''}

            ${isOtpLogin ? (
              !LOGIN_OTP_PHONE ? `
                <form onsubmit="sendWaLoginOtp(event)">
                  <label>${t('field_whatsapp')}
                    <input name="whatsapp" dir="ltr" inputmode="tel" pattern="[+0-9٠-٩۰-۹ ]{8,16}" required placeholder="46123456">
                  </label>
                  <p id="otpLoginErr" class="overdue" style="margin:4px 0"></p>
                  <div id="otpFallbackBox" hidden style="margin:8px 0"></div>
                  <button class="p mt-1" id="sendOtpBtn" style="width:100%">${ico('whatsapp', 17)}<span>${t('send_otp_btn')}</span></button>
                  <div style="text-align:end;margin-top:8px">
                    <button type="button" class="link-btn" onclick="forgotPassForm()">${t('forgot_pass')}</button>
                  </div>
                </form>
              ` : `
                <form onsubmit="verifyWaLoginOtp(event)">
                  <div class="card" style="background:var(--ok-bg);border-color:var(--ok);padding:9px 12px;margin-bottom:10px;font-size:13px">
                    ${tr('تم إرسال رمز تحقق من 6 أرقام على واتساب إلى', 'Code à 6 chiffres envoyé sur WhatsApp au', '6-digit code sent on WhatsApp to')} <strong dir="ltr">+${esc(LOGIN_OTP_PHONE)}</strong>
                  </div>
                  <input type="hidden" name="whatsapp" value="${esc(LOGIN_OTP_PHONE)}">
                  <label>${t('otp_code_lbl')}
                    <input name="code" dir="ltr" inputmode="numeric" pattern="[0-9٠-٩۰-۹]{6}" maxlength="6" required placeholder="123456" style="letter-spacing:4px;font-weight:800;text-align:center">
                  </label>
                  <p id="otpLoginErr" class="overdue" style="margin:4px 0"></p>
                  <button class="acc mt-1" id="verifyOtpBtn" style="width:100%">${t('verify_otp_btn')}</button>
                  <div class="row mt-1" style="margin-top:8px">
                    <button type="button" class="link-btn" onclick="resetWaOtpFlow()">${tr('تغيير الرقم', 'Changer de numéro', 'Change number')}</button>
                    <button type="button" class="link-btn" onclick="setLoginMethod('password')">${tr('الدخول بكلمة السر', 'Connexion par mot de passe', 'Sign in with password')}</button>
                  </div>
                </form>
              `
            ) : `
              <form onsubmit="auth(event)">
                <label>${t('wa_or_email_lbl')}
                  <input name="identifier" type="text" dir="ltr" required placeholder="46123456">
                </label>
                <label>${t('password_lbl')}
                  ${pwInput({ name: 'password', minlength: 6, required: true, autocomplete: 'current-password', placeholder: '••••••' })}
                </label>
                <div style="text-align:end;margin:-4px 0 8px">
                  <button type="button" class="link-btn" onclick="forgotPassForm()">${t('forgot_pass')}</button>
                </div>
                <p id="authErr" class="overdue" style="margin:4px 0"></p>
                <button class="p mt-1" style="width:100%">${t('login_btn')}</button>
              </form>
            `}
          `}

          <div class="landing-demo-split">
            <span class="mut">${t('demo_prompt')}</span>
            <div class="grid" style="margin-top:8px">
              <button type="button" class="sm acc" onclick="enterDemo('pro')">${t('demo_pro_btn')}</button>
              <button type="button" class="sm" onclick="enterDemo('basic')">${t('demo_basic_btn')}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="card mt-2">
        <div class="row">
          <div class="row-start" style="gap:10px">
            <span class="set-ico acc">${ico('download', 18)}</span>
            <div>
              <strong>${t('install_cta')}</strong>
              <div class="mut">${t('slogan')}</div>
            </div>
          </div>
          <button type="button" class="acc sm" onclick="installApp()">${t('install_app')}</button>
        </div>
      </div>

      <h2 style="text-align:center;font-size:20px;margin-top:24px">${t('plans_lbl')}</h2>
      ${plansComparisonHTML(false)}

      <div class="card mt-2" style="text-align:center">
        <a href="${SITE_URL}" target="_blank" rel="noopener" class="pri-val" style="font-weight:800;text-decoration:none">${t('brand')} · <bdi dir="ltr" style="font-weight:700">rawaj-app.onrender.com</bdi></a>
        <div class="mut" style="margin-top:6px">
          ${t('contact_support')}: <a href="${esc(supportWaLink())}" target="_blank" rel="noopener" class="pri-val" dir="ltr" style="font-weight:700;text-decoration:none;white-space:nowrap">${SUPPORT_PHONE_DISPLAY}</a>
        </div>
        <div class="mut" style="margin-top:4px;font-size:12px">${tr(`الإصدار ${APP_VERSION}`, `Version ${APP_VERSION}`, `Version ${APP_VERSION}`)}</div>
      </div>
    </div>
  `;
}

export async function sendWaLoginOtp(e) {
  e.preventDefault();
  const raw = e.target.whatsapp?.value || '';
  const phone = normWaDigits(raw);
  const errEl = document.getElementById('otpLoginErr');
  const fbBox = document.getElementById('otpFallbackBox');
  const btn = document.getElementById('sendOtpBtn');
  if (errEl) errEl.textContent = '';
  if (fbBox) fbBox.hidden = true;
  if (isOfflineNow()) {
    if (errEl) errEl.textContent = tr('إرسال رمز واتساب يتطلب اتصالًا بالإنترنت.', 'L’envoi du code WhatsApp nécessite Internet.', 'Sending a WhatsApp code requires internet.');
    return;
  }
  if (phone.length < 8) {
    if (errEl) errEl.textContent = tr('أدخل رقم واتساب صحيحًا (8 أرقام على الأقل).', 'Entrez un numéro WhatsApp valide (8 chiffres min.).', 'Enter a valid WhatsApp number (min 8 digits).');
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const resp = await fetch(apiUrl('/api/auth/whatsapp/send-otp'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsapp: phone, purpose: 'login' })
    });
    const data = await resp.json().catch(() => ({}));
    if (data.ok) {
      LOGIN_OTP_PHONE = phone;
      toast(tr('تم إرسال رمز التحقق على واتساب ✓', 'Code de vérification envoyé sur WhatsApp ✓', 'Verification code sent via WhatsApp ✓'));
      login();
      return;
    }
    const fallbackErr = data.code === 'otp_sender_unconfigured'
      ? tr('خدمة إرسال رموز واتساب التلقائية غير مربوطة بالخادم بعد. يمكنك الدخول فورًا بكلمة السر أو التواصل مع الدعم (+222 27 69 09 14).', 'L’envoi automatique des codes WhatsApp n’est pas encore activé sur le serveur. Connectez-vous avec votre mot de passe ou contactez le support (+222 27 69 09 14).', 'Automated WhatsApp OTP is not configured on the server yet. Sign in with password or contact support (+222 27 69 09 14).')
      : (data.error || tr('تعذر إرسال الرمز عبر واتساب حاليًا.', 'Impossible d’envoyer le code WhatsApp pour le moment.', 'Could not send WhatsApp code right now.'));
    if (errEl) errEl.textContent = fallbackErr;
    if (fbBox) {
      fbBox.innerHTML = `
        <div class="grid" style="margin-top:4px">
          <button type="button" class="sm acc" onclick="setLoginMethod('password')">${tr('الدخول بكلمة السر الآن', 'Connexion par mot de passe', 'Sign in with password')}</button>
          <a class="btn sm p" target="_blank" rel="noopener" href="${esc(data.wa_support_url || supportWaLink())}">${t('contact_support')}</a>
        </div>
      `;
      fbBox.hidden = false;
    }
  } catch (_) {
    if (errEl) errEl.textContent = tr('تعذر الاتصال بخادم إرسال رموز واتساب. يمكنك الدخول بكلمة السر الآن.', 'Serveur OTP indisponible. Connectez-vous avec votre mot de passe.', 'Could not reach OTP server. You can sign in with password.');
    if (fbBox) {
      fbBox.innerHTML = `<button type="button" class="sm acc" style="width:100%" onclick="setLoginMethod('password')">${tr('الدخول بكلمة السر الآن', 'Connexion par mot de passe', 'Sign in with password')}</button>`;
      fbBox.hidden = false;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function verifyWaLoginOtp(e) {
  e.preventDefault();
  const phone = normWaDigits(e.target.whatsapp?.value || LOGIN_OTP_PHONE);
  const code = String(e.target.code?.value || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\D/g, '');
  const errEl = document.getElementById('otpLoginErr');
  const btn = document.getElementById('verifyOtpBtn');
  if (errEl) errEl.textContent = '';
  if (code.length !== 6) {
    if (errEl) errEl.textContent = tr('أدخل الرمز المكوّن من 6 أرقام.', 'Entrez le code à 6 chiffres.', 'Enter the 6-digit code.');
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const resp = await fetch(apiUrl('/api/auth/whatsapp/verify-otp'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsapp: phone, code })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok || !data.token_hash) {
      throw new Error(data.error || tr('رمز التحقق غير صحيح', 'Code incorrect', 'Invalid verification code'));
    }
    const r = await S.db.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
    if (r.error) throw r.error;
    LOGIN_OTP_PHONE = '';
    resetApp();
    await enter();
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || tr('تعذر التحقق من الرمز، حاول مرة أخرى.', 'Impossible de vérifier le code.', 'Verification failed, try again.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function openWaSupportReset(e) {
  e.preventDefault();
  const phone = normWaDigits(e.target.whatsapp?.value || '');
  const errEl = document.getElementById('resetErr');
  if (errEl) errEl.textContent = '';
  if (phone.length < 8) {
    if (errEl) errEl.textContent = tr('أدخل رقم واتساب صحيحًا (8 أرقام على الأقل).', 'Entrez un numéro WhatsApp valide (8 chiffres min.).', 'Enter a valid WhatsApp number (min 8 digits).');
    return;
  }
  const msg = tr(
    `السلام عليكم، نسيت كلمة سر حسابي في رواج.\nرقم حسابي: +${phone}\nأرجو إرسال كلمة سر جديدة أو رابط دخول.`,
    `Bonjour, j’ai oublié le mot de passe de mon compte Rawaj.\nMon numéro : +${phone}\nMerci de m’aider à le réinitialiser.`,
    `Hello, I forgot my Rawaj account password.\nMy number: +${phone}\nPlease help me reset it.`
  );
  window.open(supportWaLink(msg), '_blank', 'noopener');
}

export function forgotPassForm(stepPhone = '') {
  RESET_OTP_PHONE = stepPhone ? normWaDigits(stepPhone) : '';
  if (!S.WA?.otp_configured && !RESET_OTP_PHONE) {
    open_(`
      <h2>${tr('استعادة كلمة السر عبر واتساب', 'Réinitialisation via WhatsApp', 'Reset password via WhatsApp')}</h2>
      <p class="mut">${tr('أدخل رقم الواتساب الخاص بحسابك وسنفتح لك محادثة واتساب مباشرة مع فريق دعم رواج لتعيين كلمة سر جديدة فورًا:', 'Entrez votre numéro WhatsApp pour ouvrir directement WhatsApp avec le support Rawaj et réinitialiser votre mot de passe immédiatement :', 'Enter your account WhatsApp number to contact Rawaj support directly on WhatsApp for an instant reset:')}</p>
      <form onsubmit="openWaSupportReset(event)">
        <label>${t('field_whatsapp')}
          <input name="whatsapp" type="tel" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩۰-۹ ]{8,16}" required placeholder="46123456">
        </label>
        <p id="resetErr" class="overdue"></p>
        <button class="acc mt-1" style="width:100%;flex-wrap:wrap;white-space:normal">${ico('whatsapp', 17)}<span>${tr('استعادة عبر واتساب الدعم', 'Réinitialiser via WhatsApp', 'Reset via WhatsApp support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span></button>
      </form>
    `);
    return;
  }
  if (!RESET_OTP_PHONE) {
    open_(`
      <h2>${tr('استعادة كلمة السر عبر واتساب', 'Réinitialisation via WhatsApp', 'Reset password via WhatsApp')}</h2>
      <p class="mut">${tr('أدخل رقم الواتساب الخاص بحسابك وسنرسل لك رمز تحقق (كود) على واتساب لاختيار كلمة سر جديدة:', 'Entrez le numéro WhatsApp de votre compte pour recevoir un code sur WhatsApp et choisir un nouveau mot de passe :', 'Enter your account WhatsApp number to receive a code on WhatsApp and set a new password:')}</p>
      <form onsubmit="sendWaResetOtp(event)">
        <label>${t('field_whatsapp')}
          <input name="whatsapp" type="tel" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩۰-۹ ]{8,16}" required placeholder="46123456">
        </label>
        <p id="resetErr" class="overdue"></p>
        <div id="resetFallbackBox" hidden style="margin:8px 0"></div>
        <button class="p mt-1" id="resetSendBtn" style="width:100%">${ico('whatsapp', 17)}<span>${t('send_otp_btn')}</span></button>
      </form>
    `);
    return;
  }

  open_(`
    <h2>${tr('أدخل رمز واتساب وكلمة السر الجديدة', 'Code WhatsApp & nouveau mot de passe', 'Enter WhatsApp code & new password')}</h2>
    <div class="card" style="background:var(--ok-bg);border-color:var(--ok);padding:9px 12px;margin-bottom:10px;font-size:13px">
      ${tr('تم إرسال رمز التحقق على واتساب إلى', 'Code envoyé sur WhatsApp au', 'Code sent on WhatsApp to')} <strong dir="ltr">+${esc(RESET_OTP_PHONE)}</strong>
    </div>
    <form onsubmit="submitWaResetPass(event)">
      <input type="hidden" name="whatsapp" value="${esc(RESET_OTP_PHONE)}">
      <label>${t('otp_code_lbl')}
        <input name="code" dir="ltr" inputmode="numeric" pattern="[0-9٠-٩۰-۹]{6}" maxlength="6" required placeholder="123456" style="letter-spacing:4px;font-weight:800;text-align:center">
      </label>
      <label>${tr('كلمة السر الجديدة (6 أحرف أو أرقام على الأقل)', 'Nouveau mot de passe (6 car. min.)', 'New password (min 6 chars)')}
        ${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <label>${tr('أعد كتابة كلمة السر الجديدة', 'Confirmez le nouveau mot de passe', 'Confirm new password')}
        ${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <p id="resetErr" class="overdue"></p>
      <button class="acc mt-1" id="resetSaveBtn" style="width:100%">${tr('حفظ كلمة السر الجديدة ✓', 'Enregistrer le mot de passe ✓', 'Save new password ✓')}</button>
    </form>
  `);
}

export async function sendWaResetOtp(e) {
  e.preventDefault();
  const phone = normWaDigits(e.target.whatsapp?.value || '');
  const errEl = document.getElementById('resetErr');
  const fbBox = document.getElementById('resetFallbackBox');
  const btn = document.getElementById('resetSendBtn');
  if (errEl) errEl.textContent = '';
  if (fbBox) fbBox.hidden = true;
  if (isOfflineNow()) {
    if (errEl) errEl.textContent = tr('استعادة كلمة السر تتطلب اتصالًا بالإنترنت.', 'La réinitialisation du mot de passe nécessite Internet.', 'Password reset requires internet.');
    return;
  }
  if (phone.length < 8) {
    if (errEl) errEl.textContent = tr('أدخل رقم واتساب صحيحًا (8 أرقام على الأقل).', 'Entrez un numéro WhatsApp valide (8 chiffres min.).', 'Enter a valid WhatsApp number (min 8 digits).');
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const resp = await fetch(apiUrl('/api/auth/whatsapp/send-otp'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsapp: phone, purpose: 'reset' })
    });
    const data = await resp.json().catch(() => ({}));
    if (data.ok) {
      toast(tr('تم إرسال رمز استعادة كلمة السر على واتساب ✓', 'Code de réinitialisation envoyé sur WhatsApp ✓', 'Reset code sent on WhatsApp ✓'));
      forgotPassForm(phone);
      return;
    }
    const fallbackErr = data.code === 'otp_sender_unconfigured'
      ? tr('خدمة إرسال رموز واتساب التلقائية غير مربوطة بالخادم بعد. تواصل مع الدعم (+222 27 69 09 14) لاستعادة كلمة السر فورًا عبر واتساب.', 'L’envoi automatique des codes WhatsApp n’est pas encore activé. Contactez le support (+222 27 69 09 14) sur WhatsApp pour réinitialiser immédiatement.', 'Automated WhatsApp OTP is not configured yet. Contact support (+222 27 69 09 14) on WhatsApp for instant reset.')
      : (data.error || tr('تعذر إرسال الرمز على واتساب حاليًا.', 'Impossible d’envoyer le code WhatsApp.', 'Could not send WhatsApp code.'));
    if (errEl) errEl.textContent = fallbackErr;
    if (fbBox) {
      fbBox.innerHTML = `<a class="btn acc" style="width:100%;flex-wrap:wrap;white-space:normal" target="_blank" rel="noopener" href="${esc(data.wa_support_url || supportWaLink())}">${ico('whatsapp', 16)}<span>${t('contact_support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span></a>`;
      fbBox.hidden = false;
    }
  } catch (_) {
    if (errEl) errEl.textContent = tr('تعذر الاتصال بالخادم — تواصل مع الدعم عبر واتساب للاستعادة الفورية.', 'Serveur indisponible — contactez le support sur WhatsApp.', 'Server unavailable — contact support on WhatsApp.');
    if (fbBox) {
      fbBox.innerHTML = `<a class="btn acc" style="width:100%;flex-wrap:wrap;white-space:normal" target="_blank" rel="noopener" href="${esc(supportWaLink())}">${ico('whatsapp', 16)}<span>${t('contact_support')} <bdi dir="ltr" style="white-space:nowrap">(${SUPPORT_PHONE_DISPLAY})</bdi></span></a>`;
      fbBox.hidden = false;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function submitWaResetPass(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const cleanCode = String(x.code || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\D/g, '');
  const errEl = document.getElementById('resetErr');
  const btn = document.getElementById('resetSaveBtn');
  if (errEl) errEl.textContent = '';
  if (x.a !== x.b) {
    if (errEl) errEl.textContent = tr('كلمتا السر غير متطابقتين.', 'Les mots de passe ne correspondent pas.', 'Passwords do not match.');
    return;
  }
  if (String(x.a || '').length < 6) {
    if (errEl) errEl.textContent = tr('اختر كلمة سر من 6 أحرف أو أرقام على الأقل.', 'Choisissez au moins 6 caractères.', 'Choose at least 6 characters.');
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const resp = await fetch(apiUrl('/api/auth/whatsapp/reset-password'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsapp: x.whatsapp, code: cleanCode, new_password: x.a })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || tr('تعذر تحديث كلمة السر', 'Échec de la mise à jour', 'Could not update password'));
    RESET_OTP_PHONE = '';
    open_(`
      <h2>${tr('تم تحديث كلمة السر بنجاح ✓', 'Mot de passe mis à jour ✓', 'Password updated ✓')}</h2>
      <p class="paid">${tr('يمكنك الآن تسجيل الدخول بكلمة السر الجديدة.', 'Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.', 'You can now sign in with your new password.')}</p>
      <button class="p mt-1" style="width:100%" onclick="dlg.close();setLoginMethod('password')">${t('login_tab')}</button>
    `);
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || tr('تعذر تحديث كلمة السر، تأكد من الرمز.', 'Échec — vérifiez le code.', 'Failed — please check the code.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function recoveryPassForm() {
  open_(`
    <h2>${tr('تعيين كلمة سر جديدة', 'Nouveau mot de passe', 'Set new password')}</h2>
    <p class="mut">${tr('أدخل كلمة السر الجديدة لحسابك في رواج (6 أحرف أو أرقام على الأقل):', 'Entrez un nouveau mot de passe pour votre compte (6 car. min.) :', 'Enter a new password for your Rawaj account (min 6 chars):')}</p>
    <form onsubmit="saveRecoveryPass(event)">
      <label>${tr('كلمة السر الجديدة', 'Nouveau mot de passe', 'New password')}
        ${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <label>${tr('أعد كتابة كلمة السر', 'Confirmer le mot de passe', 'Confirm password')}
        ${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <p id="recErr" class="overdue"></p>
      <button class="p mt-1" style="width:100%">${tr('حفظ كلمة السر الجديدة', 'Enregistrer', 'Save new password')}</button>
    </form>
  `);
}

export async function saveRecoveryPass(e) {
  e.preventDefault();
  const a = e.target.a.value;
  const b = e.target.b.value;
  const errEl = e.target.querySelector('#recErr');
  if (a !== b) {
    if (errEl) errEl.textContent = tr('كلمتا السر غير متطابقتين.', 'Les mots de passe ne correspondent pas.', 'Passwords do not match.');
    return;
  }
  const { error } = await S.db.auth.updateUser({ password: a });
  if (error) {
    if (errEl) errEl.textContent = error.message;
    return;
  }
  history.replaceState(null, '', location.pathname);
  open_(`<p class="paid">${tr('تم تحديث كلمة السر بنجاح ✓ يمكنك الآن استخدام حسابك.', 'Mot de passe mis à jour ✓', 'Password updated ✓')}</p><button class="p mt-1" onclick="dlg.close()">${t('login_tab')}</button>`);
  enter();
}

export async function onSignupAvatarPick(input) {
  const file = input?.files?.[0];
  if (!file) return;
  try {
    const res = await compressAvatarFile(file, 'auto', 256);
    SIGNUP_AVATAR = { dataUrl: res.dataUrl, fit: res.fit };
    const prev = document.getElementById('signupAvatarPrev');
    if (prev) {
      prev.classList.add('has-img');
      prev.innerHTML = `<img src="${res.dataUrl}" alt="${esc(t('brand'))}" class="acct-avatar-img ${res.fit === 'cover' ? 'fit-cover' : 'fit-contain'}">`;
    }
    const clr = document.getElementById('signupAvatarClr');
    if (clr) clr.hidden = false;
  } catch (err) {
    toast(err?.message || tr('تعذر قراءة الصورة', 'Impossible de lire l’image', 'Could not read image'));
  } finally {
    if (input) input.value = '';
  }
}

export function clearSignupAvatar() {
  SIGNUP_AVATAR = { dataUrl: '', fit: 'contain' };
  const prev = document.getElementById('signupAvatarPrev');
  if (prev) {
    prev.classList.remove('has-img');
    prev.innerHTML = `<span class="acct-avatar-init" style="background:#0B3A46;font-size:18px">${ico('store', 20)}</span>`;
  }
  const clr = document.getElementById('signupAvatarClr');
  if (clr) clr.hidden = true;
}

async function provisionSelfWorkspace(shopName, whatsapp, ownerName = '', avatar = '', avatarFit = 'contain') {
  const cleanName = String(shopName || '').trim().slice(0, 80) || tr('متجري الجديد', 'Ma boutique', 'My Shop');
  const cleanOwner = String(ownerName || '').trim().slice(0, 80);
  const cleanWa = normWaDigits(whatsapp);
  const cleanAvatar = IMG_OK.test(avatar || '') ? avatar : '';
  const cleanFit = avatarFit === 'cover' ? 'cover' : 'contain';

  try {
    let r = await S.db.rpc('self_register_workspace', { p_name: cleanName, p_whatsapp: cleanWa, p_owner_name: cleanOwner });
    if (r.error && /p_owner_name|function|signature/i.test(String(r.error.message || ''))) {
      r = await S.db.rpc('self_register_workspace', { p_name: cleanName, p_whatsapp: cleanWa });
    }
    if (!r.error && r.data?.workspace_id) {
      try {
        const { data: wsRow } = await S.db.from('workspaces').select('transfer_accounts').eq('id', r.data.workspace_id).maybeSingle();
        const curTa = wsRow?.transfer_accounts || {};
        const needsOwner = Boolean(cleanOwner && !curTa._owner_name);
        const needsAvatar = Boolean(cleanAvatar);
        if (needsOwner || needsAvatar) {
          const patch = {
            ...curTa,
            ...(needsOwner ? { _owner_name: cleanOwner } : {}),
            ...(needsAvatar ? { _avatar: cleanAvatar, _avatar_fit: cleanFit } : {})
          };
          await S.db.from('workspaces').update({ transfer_accounts: patch }).eq('id', r.data.workspace_id);
        }
      } catch (_) {}
      return r.data.workspace_id;
    }
  } catch (_) {}

  try {
    const { data: { user } } = await S.db.auth.getUser();
    if (!user) return null;
    const nowIso = new Date().toISOString();
    const ta = {
      phone: cleanWa,
      ...(cleanOwner ? { _owner_name: cleanOwner } : {}),
      ...(cleanAvatar ? { _avatar: cleanAvatar, _avatar_fit: cleanFit } : {}),
      _signup_source: 'self',
      _signup_at: nowIso,
      _signup_email: user.email || '',
      _trial_days: 30,
      _trial_started_at: nowIso
    };
    const wsRes = await S.db.from('workspaces').insert({
      name: cleanName,
      plan: 'basic',
      active: true,
      transfer_accounts: ta
    }).select('id').single();
    if (!wsRes.error && wsRes.data?.id) {
      await S.db.from('workspace_members').insert({
        workspace_id: wsRes.data.id,
        user_id: user.id,
        role: 'owner'
      });
      return wsRes.data.id;
    }
  } catch (_) {}
  return null;
}

let SB_CFG = { u: 'https://gjqexlwpmqvdsdjjahzy.supabase.co', k: 'sb_publishable_jqgPVq5yiQgBd_kesC1CkQ_Y8px5sVx' };

async function isSupabaseAutoConfirmEnabled() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const resp = await fetch(`${SB_CFG.u.replace(/\/+$/, '')}/auth/v1/settings`, {
        headers: { apikey: SB_CFG.k },
        signal: ctrl.signal
      });
      if (!resp.ok) return false;
      const j = await resp.json().catch(() => ({}));
      return j?.mailer_autoconfirm === true;
    } finally {
      clearTimeout(timer);
    }
  } catch (_) {
    return false;
  }
}

export async function signup(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const errEl = document.getElementById('authErr');
  const btn = document.getElementById('signupBtn');
  if (errEl) errEl.textContent = '';

  if (isOfflineNow()) {
    if (errEl) errEl.textContent = tr(
      'إنشاء حساب جديد يتطلب اتصالًا بالإنترنت. بعد التسجيل يعمل التطبيق بدون إنترنت.',
      'La création d’un compte nécessite Internet. Une fois inscrit, l’application fonctionne hors ligne.',
      'Creating a new account requires internet. Once registered, the app works offline.'
    );
    return;
  }

  const ownerName = String(x.owner_name || '').trim().slice(0, 80);
  const shopName = String(x.shop_name || '').trim();
  const phone = normWaDigits(x.whatsapp || '');
  const optEmail = String(x.email || '').trim().toLowerCase();
  const password = String(x.password || '');
  const avatar = IMG_OK.test(SIGNUP_AVATAR.dataUrl || '') ? SIGNUP_AVATAR.dataUrl : '';
  const avatarFit = SIGNUP_AVATAR.fit === 'cover' ? 'cover' : 'contain';

  if (!ownerName || !shopName || phone.length < 8 || password.length < 6) {
    if (errEl) errEl.textContent = tr('أدخل اسم صاحب المحل واسم المحل ورقم واتساب صحيح وكلمة سر بسيطة من 6 أحرف أو أرقام.', 'Entrez votre nom, le nom de la boutique, un numéro WhatsApp valide et un mot de passe (6 car. min.).', 'Enter owner name, shop name, a valid WhatsApp number, and a simple password (6+ chars).');
    return;
  }

  const isRealOptEmail = Boolean(optEmail && /^[^\s@'"<>\\]+@[^\s@'"<>\\]+\.[^\s@'"<>\\]+$/.test(optEmail) && !/@rawaj\.app$/i.test(optEmail));
  const authEmail = isRealOptEmail ? optEmail : waSynthEmail(phone);
  const isSynthWaEmail = /@rawaj\.app$/i.test(authEmail);
  if (btn) btn.disabled = true;

  try {
    let serverCreated = false;
    try {
      const regResp = await fetch(apiUrl('/api/auth/whatsapp/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner_name: ownerName, shop_name: shopName, whatsapp: phone, password, email: isRealOptEmail ? optEmail : '', avatar, avatar_fit: avatarFit })
      });
      const regData = await regResp.json().catch(() => ({}));
      if (regResp.status === 409) {
        throw new Error(regData.error || tr('رقم الواتساب هذا مسجّل بالفعل.', 'Ce numéro WhatsApp est déjà inscrit.', 'This WhatsApp number is already registered.'));
      }
      if (regResp.ok && regData.ok) {
        serverCreated = true;
        SIGNUP_AVATAR = { dataUrl: '', fit: 'contain' };
        const signRes = await S.db.auth.signInWithPassword({ email: regData.auth_email || authEmail, password });
        if (signRes.error) throw signRes.error;
        S.USER = { email: regData.auth_email || authEmail, phone, ownerName };
        toast(tr('مرحبًا بك في رواج! بدأت فترة الشهر المجاني لـ Pro ✓', 'Bienvenue sur Rawaj ! Votre mois gratuit Pro a démarré ✓', 'Welcome to Rawaj! Your 1-month free Pro trial started ✓'));
        await enter();
        return;
      }
    } catch (srvErr) {
      if (/مسجّل بالفعل|déjà inscrit|already registered/i.test(String(srvErr?.message || ''))) throw srvErr;
    }

    if (!serverCreated) {
      const activateSupportUrl = supportWaLink(tr(
        `السلام عليكم، أريد إنشاء وتفعيل حسابي في رواج (${ownerName} - ${shopName}) برقم +${phone}.`,
        `Bonjour, je souhaite créer et activer mon compte Rawaj (${ownerName} - ${shopName}) avec le +${phone}.`,
        `Hello, I would like to create and activate my Rawaj account (${ownerName} - ${shopName}) with +${phone}.`
      ));

      // Zero-bounce protection: NEVER invoke Supabase signUp with synthetic wa...@rawaj.app
      // while "Confirm email" (mailer_autoconfirm=false) is still enabled on Supabase Auth.
      if (isSynthWaEmail) {
        const autoConfirm = await isSupabaseAutoConfirmEnabled();
        if (!autoConfirm) {
          open_(`
            <h2>${tr('تفعيل الحساب عبر واتساب', 'Activation via WhatsApp', 'WhatsApp Account Activation')}</h2>
            <p class="paid">${esc(ownerName)} · ${esc(shopName)} — <bdi dir="ltr">+${esc(phone)}</bdi></p>
            <p class="mut">${tr('التفعيل التلقائي الفوري لحسابات واتساب قيد الإعداد — اضغط الزر أدناه لتفعيل حسابك فورًا عبر واتساب الدعم (+222 27 69 09 14).', 'L’activation automatique est en cours de finalisation — cliquez ci-dessous pour activer immédiatement via WhatsApp (+222 27 69 09 14).', 'Instant automatic activation is being finalized — tap below to activate immediately via WhatsApp support (+222 27 69 09 14).')}</p>
            <a class="btn ok mt-1" style="width:100%" target="_blank" rel="noopener" href="${esc(activateSupportUrl)}">${tr('تفعيل الحساب فورًا عبر واتساب', 'Activer via WhatsApp', 'Activate via WhatsApp')}</a>
          `);
          return;
        }
      }

      const signUpOpts = {
        data: { owner_name: ownerName, shop_name: shopName, whatsapp: phone, self_signup: true }
      };
      if (!isSynthWaEmail) {
        signUpOpts.emailRedirectTo = SITE_URL;
      }
      const { data, error } = await S.db.auth.signUp({
        email: authEmail,
        password,
        options: signUpOpts
      });
      if (error) throw error;

      if (data?.session) {
        S.USER = { email: authEmail, phone, ownerName };
        await provisionSelfWorkspace(shopName, phone, ownerName, avatar, avatarFit);
        SIGNUP_AVATAR = { dataUrl: '', fit: 'contain' };
        toast(tr('مرحبًا بك في رواج! جرّب Pro مجاناً شهراً كاملاً ✓', 'Bienvenue sur Rawaj ! Essayez Pro gratuitement 1 mois complet ✓', 'Welcome to Rawaj! Try Pro free for 1 full month ✓'));
        await enter();
        return;
      }

      open_(`
        <h2>${tr('تم استلام تسجيلك ✓', 'Inscription enregistrée ✓', 'Registration received ✓')}</h2>
        <p class="paid">${esc(ownerName)} · ${esc(shopName)} — <bdi dir="ltr">+${esc(phone)}</bdi></p>
        <p class="mut">${isRealOptEmail
          ? tr('تحقق من رسالة التفعيل في بريدك الإلكتروني لتأكيد الدخول، أو تواصل مع الدعم للتفعيل الفوري عبر واتساب.', 'Vérifiez votre e-mail pour activer votre compte, ou contactez le support WhatsApp.', 'Check your email to confirm your account, or contact WhatsApp support for instant activation.')
          : tr('اضغط الزر أدناه لتفعيل حسابك فورًا عبر واتساب الدعم (+222 27 69 09 14).', 'Cliquez ci-dessous pour activer votre compte immédiatement via WhatsApp (+222 27 69 09 14).', 'Tap below to activate your account immediately via WhatsApp support (+222 27 69 09 14).')
        }</p>
        <a class="btn ok mt-1" style="width:100%" target="_blank" rel="noopener" href="${esc(activateSupportUrl)}">${tr('تفعيل الحساب فورًا عبر واتساب', 'Activer via WhatsApp', 'Activate via WhatsApp')}</a>
        <button class="mt-1" style="width:100%" onclick="dlg.close();setLoginMethod('password');setAuthMode('login')">${t('login_tab')}</button>
      `);
    }
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (errEl) {
      errEl.textContent = /already registered/i.test(msg)
        ? tr('هذا الرقم أو البريد مسجّل بالفعل — اضغط «تسجيل الدخول» أو «نسيت كلمة السر؟».', 'Ce compte existe déjà — cliquez sur « Connexion » ou « Mot de passe oublié ? ».', 'This account is already registered — tap "Sign In" or "Forgot password?".')
        : (msg || tr('تعذر إنشاء الحساب، حاول مرة أخرى.', 'Impossible de créer le compte.', 'Could not create account.'));
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setup() {
  document.getElementById('view').innerHTML = `
    <div class="auth-wrap card">
      <h2>Supabase</h2>
      <form onsubmit="saveCfg(event)">
        <label>Project URL <input name="u" type="url" dir="ltr" required></label>
        <label>Anon / Publishable Key <input name="k" dir="ltr" required></label>
        <button class="p mt-1" style="width:100%">${tr('ربط', 'Connecter', 'Connect')}</button>
      </form>
    </div>
  `;
}

function saveCfg(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const k = x.k.trim();
  const u = x.u.trim();
  if (!u || !k) return fail(tr('أدخل رابط المشروع والمفتاح العام.', 'Entrez l’URL et la clé publique.', 'Enter project URL and public key.'));
  if (k.startsWith('sb_secret_') || k.includes('service_role')) return fail(tr('هذا مفتاح سري، لا تضعه هنا أبدًا.', 'Ne jamais saisir une clé secrète ici.', 'Never paste a secret key here.'));
  localStorage.rawaj_cfg = JSON.stringify({ u, k });
  location.reload();
}

function welcome(tok) {
  login();
  document.getElementById('view').insertAdjacentHTML(
    'afterbegin',
    `<div class="auth-wrap app-hero" style="margin-bottom:14px;grid-template-columns:1fr"><div><h2>${tr('أهلًا بك في رواج', 'Bienvenue sur Rawaj', 'Welcome to Rawaj')}</h2><p id="werr">${tr('حسابك جاهز للدخول المباشر.', 'Votre compte est prêt.', 'Your account is ready.')}</p><button class="acc" onclick="enterLink('${tok}')">${t('login_btn')}</button></div></div>`
  );
}

async function enterLink(tok) {
  const r = await S.db.auth.verifyOtp({ token_hash: tok, type: 'email' });
  history.replaceState(null, '', location.pathname);
  if (r.error) {
    const werr = document.getElementById('werr');
    if (werr) werr.textContent = tr('انتهت صلاحية الرابط أو استُعمل. ادخل برقم الواتساب أو البريد وكلمة السر.', 'Lien expiré. Connectez-vous avec votre WhatsApp ou e-mail.', 'Link expired. Sign in with WhatsApp or email.');
    return;
  }
  resetApp();
  enter();
}

async function auth(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const rawId = String(x.identifier || x.email || '').trim();
  const password = String(x.password || '');
  const errEl = document.getElementById('authErr');
  if (errEl) errEl.textContent = '';

  if (isOfflineNow()) {
    if (errEl) errEl.textContent = tr(
      'تسجيل الدخول لأول مرة يتطلب اتصالًا بالإنترنت. بعد الدخول مرة واحدة يعمل التطبيق بدون إنترنت.',
      'La première connexion nécessite Internet. Une fois connecté, l’application fonctionne hors ligne.',
      'First-time sign-in requires internet. Once signed in, the app works offline.'
    );
    return;
  }

  const loginEmail = rawId.includes('@') ? rawId.toLowerCase() : waSynthEmail(rawId);
  if (!loginEmail) {
    if (errEl) errEl.textContent = tr('أدخل رقم واتساب أو بريدًا إلكترونيًا صحيحًا.', 'Entrez un numéro WhatsApp ou un e-mail valide.', 'Enter a valid WhatsApp number or email.');
    return;
  }

  let r = await S.db.auth.signInWithPassword({ email: loginEmail, password });
  if (r.error && !rawId.includes('@')) {
    try {
      const digits = normWaDigits(rawId);
      const resRpc = await S.db.rpc('resolve_login_email', { p_whatsapp: digits });
      const resolved = typeof resRpc?.data === 'string' ? resRpc.data.trim().toLowerCase() : '';
      if (resolved && resolved.includes('@') && resolved !== loginEmail) {
        r = await S.db.auth.signInWithPassword({ email: resolved, password });
      }
    } catch (_) {}
  }
  if (r.error) {
    if (errEl) errEl.textContent = tr('بيانات الدخول غير صحيحة — تأكد من الرقم/البريد وكلمة السر أو اضغط «نسيت كلمة السر؟».', 'Identifiants incorrects — vérifiez ou cliquez sur « Mot de passe oublié ? ».', 'Invalid credentials — check your details or tap "Forgot password?".');
    else fail(r.error);
    return;
  }
  enter();
}

function openOfflineWorkspace(last) {
  if (!last?.wsId || !restoreOfflineState(last.wsId)) return false;
  S.OFFLINE = isOfflineNow();
  S.tab = 0;
  document.getElementById('nav').hidden = false;
  document.getElementById('sidebar').hidden = false;
  document.getElementById('quickInvBtn').hidden = false;
  updateOfflineBanner();
  brand();
  render();
  return true;
}

export async function syncOfflineNow(silentIfEmpty = false) {
  if (S.DEMO || !S.WS || !S.db) return;
  if (isOfflineNow()) {
    S.OFFLINE = true;
    updateOfflineBanner();
    if (!silentIfEmpty) {
      toast(tr('لا يوجد اتصال بالإنترنت حاليًا — ستتم المزامنة تلقائيًا فور عودة الشبكة', 'Hors ligne — synchronisation automatique dès le retour du réseau', 'Still offline — will auto-sync once internet returns'));
    }
    return;
  }
  const pending = getOfflineQueue(S.WS);
  if (!pending.length) {
    S.OFFLINE = false;
    updateOfflineBanner();
    if (!silentIfEmpty) {
      toast(tr('كل البيانات متزامنة مع السحابة ✓', 'Toutes les données sont synchronisées ✓', 'All data is synced to the cloud ✓'));
    }
    return;
  }
  S.SYNCING = true;
  updateOfflineBanner();
  try {
    const res = await syncOfflineQueue({ db: S.db, wsId: S.WS, isAdmin: S.ADM });
    S.SYNCING = false;
    if (res.synced > 0) {
      await load();
      toast(tr(
        `تمت مزامنة ${res.synced} عملية مع السحابة بنجاح ✓`,
        `${res.synced} opération(s) synchronisée(s) avec succès ✓`,
        `Synced ${res.synced} saved change(s) to the cloud ✓`
      ));
    } else if (res.errors?.length) {
      toast(tr(
        `تعذرت مزامنة بعض العمليات: ${res.errors[0].message}`,
        `Erreur de synchronisation : ${res.errors[0].message}`,
        `Sync issue: ${res.errors[0].message}`
      ));
    }
  } catch (err) {
    S.SYNCING = false;
    if (isNetworkError(err)) S.OFFLINE = true;
    else fail(err);
  } finally {
    S.SYNCING = false;
    updateOfflineBanner();
  }
}

window.addEventListener('online', () => {
  S.OFFLINE = false;
  updateOfflineBanner();
  if (!S.DEMO && S.WS && S.db) {
    if (getOfflineQueue(S.WS).length > 0) {
      syncOfflineNow(true);
    } else {
      load().catch(() => {});
    }
  }
});

window.addEventListener('offline', () => {
  S.OFFLINE = true;
  if (!S.DEMO && S.WS) persistOfflineState();
  updateOfflineBanner();
  if (!S.DEMO && S.WS) {
    toast(tr(
      'انقطع الإنترنت — يعمل رواج الآن بدون إنترنت وستُزامَن عملياتك تلقائيًا عند العودة ✓',
      'Mode hors ligne activé — vos opérations se synchroniseront automatiquement ✓',
      'Offline mode active — your changes will auto-sync once back online ✓'
    ));
  }
});

async function enter() {
  if (isOfflineNow()) {
    const last = getLastOfflineSession();
    if (openOfflineWorkspace(last)) return;
  }
  try {
    try {
      const { data: { user } } = await S.db.auth.getUser();
      if (user) {
        const meta = user.user_metadata || {};
        S.USER = {
          email: user.email || '',
          phone: meta.whatsapp || S.USER?.phone || '',
          ownerName: meta.owner_name || S.USER?.ownerName || ''
        };
      }
    } catch (_) {}
    let m = ok(await S.db.from('workspace_members').select('workspace_id').limit(1));
    if (!m.length) {
      const { data: { user } } = await S.db.auth.getUser();
      const meta = user?.user_metadata || {};
      const newWsId = await provisionSelfWorkspace(meta.shop_name || user?.email?.split('@')[0] || tr('متجري', 'Ma boutique', 'My Shop'), meta.whatsapp || '', meta.owner_name || '');
      if (newWsId) {
        m = [{ workspace_id: newWsId }];
      }
    }
    if (!m.length) {
      throw tr('تم تسجيل دخولك بنجاح، وبانتظار تفعيل مساحة متجرك من إدارة رواج (+222 27 69 09 14).', 'Connecté — en attente d’activation par le support Rawaj (+222 27 69 09 14).', 'Signed in — awaiting workspace activation by Rawaj support (+222 27 69 09 14).');
    }
    S.WS = m[0].workspace_id;
    let w;
    try {
      w = ok(await S.db.from('workspaces').select('name,plan,active').eq('id', S.WS));
    } catch (_) {
      w = ok(await S.db.from('workspaces').select('name,plan').eq('id', S.WS));
    }
    if (!w.length || w[0].active === false) {
      document.getElementById('nav').hidden = true;
      document.getElementById('sidebar').hidden = true;
      document.getElementById('view').innerHTML = `<div class="card"><p>${tr('هذا الحساب موقوف. تواصل مع رواج.', 'Ce compte est suspendu. Contactez Rawaj.', 'This account is suspended. Contact Rawaj.')}</p><button onclick="logout()">${t('logout_lbl')}</button></div>`;
      return;
    }
    S.ADM = ok(await S.db.rpc('is_admin')) === true;
    S.BIZ = S.ADM ? t('brand') : w[0].name;
    S.PLAN = w[0].plan;
    S.OFFLINE = false;
    brand();
    await reloadSet();
    checkServerHealth().catch(() => {});
    S.tab = 0;
    if (getOfflineQueue(S.WS).length > 0) {
      S.SYNCING = true;
      updateOfflineBanner();
      const syncRes = await syncOfflineQueue({ db: S.db, wsId: S.WS, isAdmin: S.ADM }).catch(() => ({ synced: 0 }));
      S.SYNCING = false;
      if (syncRes?.synced > 0) {
        toast(tr(
          `تمت مزامنة ${syncRes.synced} عملية كانت محفوظة بدون إنترنت ✓`,
          `${syncRes.synced} opération(s) hors ligne synchronisée(s) ✓`,
          `Synced ${syncRes.synced} offline change(s) ✓`
        ));
      }
    }
    await load();
    if (S.ADM) {
      await loadAcc();
      brand();
    }
    document.getElementById('nav').hidden = false;
    document.getElementById('sidebar').hidden = false;
    document.getElementById('quickInvBtn').hidden = false;
  } catch (e) {
    if (isNetworkError(e)) {
      const last = getLastOfflineSession();
      if (openOfflineWorkspace(last)) {
        toast(tr('تم فتح بيانات متجرك المحفوظة في الوضع بدون إنترنت ✓', 'Données locales ouvertes en mode hors ligne ✓', 'Opened your saved shop data in offline mode ✓'));
        return;
      }
    }
    fail(e);
    login();
    try {
      const s = await S.db.auth.getSession();
      if (s?.data?.session) {
        document.getElementById('view').insertAdjacentHTML('beforeend', `<p style="text-align:center"><button onclick="logout()">${t('logout_lbl')}</button></p>`);
      }
    } catch (_) {}
  }
}

Object.assign(window, {
  S, brand, setLang, render, go, goBack, openNotifications, dismissOnboarding, cashboxAuditModal, updateCashboxAudit, togglePw, supportWaLink, refreshDemoLocale, syncOfflineNow,
  login, setAuthMode, setLoginMethod, resetWaOtpFlow, sendWaLoginOtp, verifyWaLoginOtp, openWaSupportReset,
  installApp, triggerNativeInstall, copyInstallLink, auth, signup, onSignupAvatarPick, clearSignupAvatar, forgotPassForm, sendWaResetOtp, submitWaResetPass, recoveryPassForm, saveRecoveryPass, enterLink, saveCfg, enterDemo, exitDemo, updateDemoBanner, cycleTheme, toast, day,
  showUpgrade, requireStarter, requirePro, toggleDemoPlan, runProTrialAction, startFreeTrialAndRender, setBillingCycle, proSubscribeModal, submitProPayment,
  setInvFilter, setInvSort, searchInv, quickPartialPicker, pickMethod, editDraft, newForm, newInvoiceView, toggleQuickClient, saveOnlyInv, saveAsDraft, setInvMode, setInitPct, stepLineQty, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal,
  addInv, dupInv, delDraft, doDelDraft, delInv, doDelInv, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, delPay, show, shareInvoice, printThermalReceipt, scanPayReceipt, sendReceiptWa, sendQuoteWa,
  clients, clientSheet, waTemplates, statement, record, clientForm, confirmDelClient, delClient, doDelClient, saveClient,
  setSvcTab, itemForm, delService, delStockInvoice, saveItem, pageForm, confirmDelPage, doDelPage, savePage, pickProdPhoto, clearFormPhoto, updateProdProfitPreview, stepProdQty, quickRestockPrompt, saveQuickRestock, stockIntakeForm, saveStockIntake, showStockInvoice, stockSummaryInvoice, pickInvAiChip, clearInvAiPhoto, clearInvAiChat, sendInvAi, retryInvAi, runInvAiAction,
  expForm, saveExp, delExp, csvInvoices, csvExpenses,
  chip, ask, retryAsk, copyAgentMsg, history_, openChat, delChat, newChat, runAgentAction,
  ownerProfileForm, saveOwnerProfile, onProfileAvatarPick, setProfileAvatarFit, clearProfileAvatar, useLegacyBrandLogo, pickBrandPreset, onCustomBrandColor, siteLinkModal, exportBackup, backupHubModal, setCsvImportKind, onBackupFilePick, applyBackupRestore, onCsvImportPick, applyCsvImport, plans, bizForm, saveBiz,
  settings, testAgentSpeed, saveSettings, saveKey, setPlan, toggle, toggleAdminWa, setAccountTrial, renameAccountForm, saveAccountName, detail, accForm, resetForm, adminResetSubmit, invite, linkForm, adminCall, passForm, savePass, logout,
  quickPOS, posTap, posPrice, posQty, posCheckout, posSetSearch, posSearchKey, posSetCat, posBarcodeMatch, scanBarcode, stopBarcodeScan, paymentCardModal, copyPayCardText, downloadPayCardPNG, goalForm, saveGoal,
  saveApiServer, previewQrFlow, setWaSubtab, setWaConnMode, setWaInvoiceMedia, toggleWaAntiBan, setWaAutoMarkPaid, clearWaOwnerAlert, openWaDirectForClient, onWaDirectClientSelect, pickWaDirectPhoto, clearWaDirectPhoto, sendWaDirect, startWaQr, startWaPairing, demoCompleteQr, disconnectWaQr, pickWaSimChip, setWaAutoIssue, toggleWaShop, saveWaConfig, runWaSim, pickWaTrainChip, sendWaTrain, addWaRuleForm, delWaRule, saveWaInstructions, sendInvViaAgent, sendSelectedInvViaAgent, toggleWaVoiceRec
});

(async () => {
  let c = { ...SB_CFG };
  try {
    const s = JSON.parse(localStorage.rawaj_cfg || 'null');
    if (s && s.u && s.k) c = s;
  } catch (_) {}
  SB_CFG = c;
  if (location.hash === '#setup') {
    setup();
    return;
  }
  if (!window.supabase) {
    const last = getLastOfflineSession();
    if (openOfflineWorkspace(last)) return;
    login();
    toast(tr('تعذر تحميل مكتبة Supabase — يمكنك استخدام المعاينة التجريبية.', 'Supabase indisponible — utilisez le mode démo.', 'Supabase unavailable — you can use Demo Mode.'));
    return;
  }
  S.db = window.supabase.createClient(c.u, c.k);
  S.db.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryPassForm();
    }
  });
  if (isOfflineNow()) {
    const last = getLastOfflineSession();
    if (openOfflineWorkspace(last)) return;
  }
  checkServerHealth().catch(() => {});
  const isRecovery = /type=recovery/i.test(location.hash || '');
  let session = null;
  try {
    const { data } = await S.db.auth.getSession();
    session = data?.session || null;
  } catch (_) {
    session = null;
  }
  const tok = location.hash.match(/^#t=([\w-]+)$/);
  if (isRecovery && session) {
    await enter();
    recoveryPassForm();
  } else if (tok) {
    welcome(tok[1]);
  } else if (session) {
    enter();
  } else if (isOfflineNow() && openOfflineWorkspace(getLastOfflineSession())) {
    return;
  } else {
    login();
  }
})();
