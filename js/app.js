import { S, st, brand, load, resetApp, enterDemo, exitDemo, updateDemoBanner } from './state.js';
import { fail, ok, day, cycleTheme, toast, open_, SITE_URL, esc, apiUrl, pwInput, togglePw } from './utils.js';
import { t, setLang, applyLangToShell } from './i18n.js';
import { ico } from './icons.js';
import { showUpgrade, requirePro, plansComparisonHTML, toggleDemoPlan, runProTrialAction, setBillingCycle, proSubscribeModal, submitProPayment, supportWaLink, SUPPORT_PHONE_DISPLAY } from './plans.js';
import { dash, openNotifications, dismissOnboarding } from './views/dashboard.js';
import { list, setInvFilter, setInvSort, searchInv, quickPartialPicker, pickMethod, editDraft, newForm, newInvoiceView, toggleQuickClient, saveOnlyInv, saveAsDraft, setInvMode, setInitPct, stepLineQty, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal, addInv, dupInv, delDraft, doDelDraft, delInv, doDelInv, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, delPay, show, shareInvoice, sendReceiptWa, sendQuoteWa } from './views/invoices.js';
import { clients, clientSheet, waTemplates, statement, record, clientForm, confirmDelClient, delClient, doDelClient, saveClient } from './views/clients.js';
import { pages, setSvcTab, itemForm, delService, delStockInvoice, saveItem, pageForm, savePage, pickProdPhoto, clearFormPhoto, updateProdProfitPreview, stepProdQty, quickRestockPrompt, saveQuickRestock, stockIntakeForm, saveStockIntake, showStockInvoice, stockSummaryInvoice, pickInvAiChip, clearInvAiPhoto, clearInvAiChat, sendInvAi, runInvAiAction } from './views/services.js';
import { reports, expForm, saveExp, delExp, csvInvoices, csvExpenses } from './views/reports.js';
import { assistantView, loadAssistant, chip, ask, retryAsk, copyAgentMsg, history_, openChat, delChat, newChat, runAgentAction } from './views/assistant.js';
import { more, siteLinkModal, exportBackup, plans, bizForm, saveBiz, reloadSet, settings, testAgentSpeed, saveSettings, saveKey, loadAcc, toggleAdminWa, setAccountTrial, renameAccountForm, saveAccountName, accounts, setPlan, toggle, detail, accForm, resetForm, invite, linkForm, adminCall, passForm, savePass, logout } from './views/settings.js';
import { quickPOS, posTap, posPrice, posQty, posCheckout, paymentCardModal, copyPayCardText, downloadPayCardPNG, goalForm, saveGoal } from './views/pos.js';
import { whatsappView, loadWhatsApp, checkServerHealth, saveApiServer, previewQrFlow, setWaSubtab, setWaConnMode, setWaInvoiceMedia, startWaQr, startWaPairing, demoCompleteQr, disconnectWaQr, pickWaSimChip, setWaAutoIssue, toggleWaShop, saveWaConfig, runWaSim, pickWaTrainChip, sendWaTrain, addWaRuleForm, delWaRule, saveWaInstructions, sendInvViaAgent, sendSelectedInvViaAgent, toggleWaVoiceRec } from './views/whatsapp.js';

const VIEWS = [dash, list, pages, clients, accounts, assistantView, more, reports, whatsappView, newInvoiceView];
let AUTH_MODE = 'login';
let LOGIN_METHOD = 'otp';
let LOGIN_OTP_PHONE = '';
let RESET_OTP_PHONE = '';
let DEFERRED_INSTALL_PROMPT = null;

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
  toast('تم تثبيت تطبيق رَواج على هاتفك بنجاح ✓');
});

export async function triggerNativeInstall() {
  if (!DEFERRED_INSTALL_PROMPT) return;
  try {
    document.getElementById('dlg')?.close();
    DEFERRED_INSTALL_PROMPT.prompt();
    const choice = await DEFERRED_INSTALL_PROMPT.userChoice;
    if (choice?.outcome === 'accepted') {
      toast('جارٍ تثبيت تطبيق رَواج على هاتفك…');
    }
    DEFERRED_INSTALL_PROMPT = null;
    syncInstallBtn();
  } catch (_) {}
}

export async function copyInstallLink() {
  const url = SITE_URL;
  try {
    await navigator.clipboard.writeText(url);
    toast('تم نسخ رابط رَواج — افتحه في متصفح Chrome لتثبيت مباشر ✓');
  } catch (_) {
    toast(url);
  }
}

export async function installApp() {
  if (isPwaInstalled()) {
    return toast('تطبيق رَواج مثبّت بالفعل على هاتفك ✓');
  }
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);

  // On Google Chrome / Edge Android, trigger the native instant installer directly
  if (DEFERRED_INSTALL_PROMPT && !isSamsung) {
    return triggerNativeInstall();
  }

  open_(`
    <h2>📲 تنزيل تطبيق رَواج على هاتفك</h2>
    <p class="mut">يعمل رَواج كتطبيق حقيقي سريع على شاشتك الرئيسية بدون الحاجة لمتجر التطبيقات:</p>
    ${isIOS ? `
      <ol class="qr-steps" style="margin:10px 0">
        <li>اضغط زر <strong>المشاركة ⬆️</strong> في أسفل متصفح سفاري (Safari)</li>
        <li>مرّر للأسفل واختر <strong>إضافة إلى الصفحة الرئيسية (Add to Home Screen)</strong></li>
        <li>اضغط <strong>إضافة</strong> — وسيظهر تطبيق <strong>رَواج</strong> على شاشتك فورًا!</li>
      </ol>
    ` : `
      ${isSamsung ? `
        <div class="qr-risk-box" style="margin:10px 0">
          <strong>⚠️ ملاحظة هامة لمتصفح سامسونج (Samsung Internet)</strong>
          <p>متصفح سامسونج أحيانًا يُظهر رسالة <em>«تم إنشاء هذا التطبيق لإصدار قديم من Android»</em> أثناء التثبيت — هذا تنبيه من متصفح سامسونج نفسه وليس من تطبيق رَواج.</p>
          <p style="margin-top:6px"><strong>الحل الأسرع:</strong> افتح الرابط في متصفح <strong>Google Chrome</strong> للتثبيت الفوري بدون أي تحذير، أو اضغط في رسالة سامسونج على <strong>«مزيد من التفاصيل ← التثبيت على أي حال»</strong>.</p>
        </div>
      ` : ''}
      <ol class="qr-steps" style="margin:10px 0">
        <li>افتح الموقع في متصفح <strong>Google Chrome</strong> على هاتفك الأندرويد (الأفضل والأسرع بدون أي تحذيرات)</li>
        <li>اضغط قائمة النقاط الثلاث <strong>⋮</strong> أعلى المتصفح</li>
        <li>اختر <strong>تثبيت التطبيق (Install app)</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong></li>
      </ol>
      ${!isSamsung ? `
        <div class="card" style="background:var(--surface-2);padding:10px 12px;font-size:12.5px;margin:8px 0">
          💡 <strong>إذا كنت تستخدم متصفح سامسونج (Samsung Internet):</strong> قد يظهر تنبيه Google Play Protect بخصوص إصدار أندرويد قديم؛ نوصي بالتثبيت عبر <strong>Chrome</strong> أو الضغط على <strong>«مزيد من التفاصيل ← التثبيت على أي حال»</strong>.
        </div>
      ` : ''}
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
        <button type="button" class="p" style="width:100%" onclick="copyInstallLink()">نسخ الرابط لفتحه في Chrome</button>
        ${DEFERRED_INSTALL_PROMPT ? `<button type="button" class="acc" style="width:100%" onclick="triggerNativeInstall()">التثبيت من هنا الآن</button>` : ''}
      </div>
    `}
    ${isIOS ? `<button class="p mt-1" style="width:100%" onclick="dlg.close()">فهمت ✓</button>` : ''}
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
  const d = String(raw || '').replace(/\D/g, '');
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
  document.getElementById('nav').hidden = true;
  document.getElementById('sidebar').hidden = true;
  document.getElementById('quickInvBtn').hidden = true;
  document.getElementById('demoBanner').hidden = true;

  const isSignup = AUTH_MODE === 'signup';
  const isOtpLogin = LOGIN_METHOD !== 'password';

  document.getElementById('view').innerHTML = `
    <div class="landing-wrap">
      <div class="landing-top">
        <section class="app-hero landing-hero">
          <div>
            <div class="row-start" style="margin-bottom:10px">
              <img src="assets/rawaj-mark.png" alt="رواج" style="height:36px;width:auto;object-fit:contain">
              <span class="pro-pill lg">${t('trial_banner_cta')}</span>
            </div>
            <h2 style="margin-top:6px;font-size:clamp(22px,4.5vw,30px)">${t('slogan')}</h2>
            <p>فواتير فورية، تتبّع العملاء والديون، طرق الدفع Bankily وSedad وMasrvi ونقداً، المخزون والأرباح، والتقارير في مكان واحد. ${t('trial_no_card_note')}</p>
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
              <label>${t('shop_name_lbl')}
                <input name="shop_name" required maxlength="80" placeholder="متجر النور">
              </label>
              <label>${t('field_whatsapp')}
                <input name="whatsapp" dir="ltr" inputmode="tel" pattern="[+0-9 ]{8,16}" required placeholder="46123456">
              </label>
              <label>${t('simple_pass_lbl')}
                ${pwInput({ name: 'password', minlength: 6, required: true, autocomplete: 'new-password', placeholder: 'مثال: 123456' })}
              </label>
              <label>${t('email_optional_lbl')}
                <input name="email" type="email" dir="ltr" placeholder="اختياري — اتركه فارغًا إن شئت">
              </label>
              <p id="authErr" class="overdue" style="margin:4px 0"></p>
              <button class="acc mt-1" id="signupBtn" style="width:100%">${t('signup_btn')}</button>
              <p class="mut" style="text-align:center;font-size:12px;margin:6px 0 0">${t('trial_no_card_note')}</p>
            </form>
          ` : `
            <div class="seg-tabs" id="loginMethodTabs" style="margin-bottom:10px">
              <button type="button" class="${isOtpLogin ? 'on' : ''}" onclick="setLoginMethod('otp')">${t('login_otp_tab')}</button>
              <button type="button" class="${!isOtpLogin ? 'on' : ''}" onclick="setLoginMethod('password')">${t('login_pass_tab')}</button>
            </div>

            ${isOtpLogin ? (
              !LOGIN_OTP_PHONE ? `
                <form onsubmit="sendWaLoginOtp(event)">
                  <label>${t('field_whatsapp')}
                    <input name="whatsapp" dir="ltr" inputmode="tel" pattern="[+0-9 ]{8,16}" required placeholder="46123456">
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
                    تم إرسال رمز تحقق من 6 أرقام على واتساب إلى <strong dir="ltr">+${esc(LOGIN_OTP_PHONE)}</strong>
                  </div>
                  <input type="hidden" name="whatsapp" value="${esc(LOGIN_OTP_PHONE)}">
                  <label>${t('otp_code_lbl')}
                    <input name="code" dir="ltr" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="123456" style="letter-spacing:4px;font-weight:800;text-align:center">
                  </label>
                  <p id="otpLoginErr" class="overdue" style="margin:4px 0"></p>
                  <button class="acc mt-1" id="verifyOtpBtn" style="width:100%">${t('verify_otp_btn')}</button>
                  <div class="row mt-1" style="margin-top:8px">
                    <button type="button" class="link-btn" onclick="resetWaOtpFlow()">تغيير الرقم</button>
                    <button type="button" class="link-btn" onclick="setLoginMethod('password')">الدخول بكلمة السر</button>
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
        <a href="${SITE_URL}" target="_blank" rel="noopener" style="font-weight:800;color:var(--pri);text-decoration:none">${t('brand')} · <bdi dir="ltr" style="font-weight:700">rawaj-app.onrender.com</bdi></a>
        <div class="mut" style="margin-top:6px">
          ${t('contact_support')}: <a href="${esc(supportWaLink())}" target="_blank" rel="noopener" dir="ltr" style="font-weight:700;color:var(--pri);text-decoration:none">${SUPPORT_PHONE_DISPLAY}</a>
        </div>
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
  if (phone.length < 8) {
    if (errEl) errEl.textContent = 'أدخل رقم واتساب صحيحًا (8 أرقام على الأقل).';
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
      toast('تم إرسال رمز التحقق على واتساب ✓');
      login();
      return;
    }
    if (errEl) errEl.textContent = data.error || 'تعذر إرسال الرمز عبر واتساب حاليًا.';
    if (fbBox) {
      fbBox.innerHTML = `
        <div class="grid" style="margin-top:4px">
          <button type="button" class="sm acc" onclick="setLoginMethod('password')">الدخول بكلمة السر الآن</button>
          <a class="btn sm p" target="_blank" rel="noopener" href="${esc(data.wa_support_url || supportWaLink('أريد الدخول لحسابي في رواج برقم +' + phone))}">${t('contact_support')}</a>
        </div>
      `;
      fbBox.hidden = false;
    }
  } catch (_) {
    if (errEl) errEl.textContent = 'تعذر الاتصال بخادم إرسال رموز واتساب. يمكنك الدخول بكلمة السر الآن.';
    if (fbBox) {
      fbBox.innerHTML = `<button type="button" class="sm acc" style="width:100%" onclick="setLoginMethod('password')">الدخول بكلمة السر الآن</button>`;
      fbBox.hidden = false;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function verifyWaLoginOtp(e) {
  e.preventDefault();
  const phone = normWaDigits(e.target.whatsapp?.value || LOGIN_OTP_PHONE);
  const code = String(e.target.code?.value || '').replace(/\D/g, '');
  const errEl = document.getElementById('otpLoginErr');
  const btn = document.getElementById('verifyOtpBtn');
  if (errEl) errEl.textContent = '';
  if (code.length !== 6) {
    if (errEl) errEl.textContent = 'أدخل الرمز المكوّن من 6 أرقام.';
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
      throw new Error(data.error || 'رمز التحقق غير صحيح');
    }
    const r = await S.db.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
    if (r.error) throw r.error;
    LOGIN_OTP_PHONE = '';
    resetApp();
    await enter();
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || 'تعذر التحقق من الرمز، حاول مرة أخرى.';
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function forgotPassForm(stepPhone = '') {
  RESET_OTP_PHONE = stepPhone ? normWaDigits(stepPhone) : '';
  if (!RESET_OTP_PHONE) {
    open_(`
      <h2>استعادة كلمة السر عبر واتساب</h2>
      <p class="mut">أدخل رقم الواتساب الخاص بحسابك وسنرسل لك رمز تحقق (كود) على واتساب لاختيار كلمة سر جديدة:</p>
      <form onsubmit="sendWaResetOtp(event)">
        <label>${t('field_whatsapp')}
          <input name="whatsapp" type="tel" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required placeholder="46123456">
        </label>
        <p id="resetErr" class="overdue"></p>
        <div id="resetFallbackBox" hidden style="margin:8px 0"></div>
        <button class="p mt-1" id="resetSendBtn" style="width:100%">${ico('whatsapp', 17)}<span>إرسال رمز التحقق على واتساب</span></button>
      </form>
    `);
    return;
  }

  open_(`
    <h2>أدخل رمز واتساب وكلمة السر الجديدة</h2>
    <div class="card" style="background:var(--ok-bg);border-color:var(--ok);padding:9px 12px;margin-bottom:10px;font-size:13px">
      تم إرسال رمز التحقق على واتساب إلى <strong dir="ltr">+${esc(RESET_OTP_PHONE)}</strong>
    </div>
    <form onsubmit="submitWaResetPass(event)">
      <input type="hidden" name="whatsapp" value="${esc(RESET_OTP_PHONE)}">
      <label>${t('otp_code_lbl')}
        <input name="code" dir="ltr" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="123456" style="letter-spacing:4px;font-weight:800;text-align:center">
      </label>
      <label>كلمة السر الجديدة (6 أحرف أو أرقام على الأقل)
        ${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <label>أعد كتابة كلمة السر الجديدة
        ${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <p id="resetErr" class="overdue"></p>
      <button class="acc mt-1" id="resetSaveBtn" style="width:100%">حفظ كلمة السر الجديدة ✓</button>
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
  if (phone.length < 8) {
    if (errEl) errEl.textContent = 'أدخل رقم واتساب صحيحًا (8 أرقام على الأقل).';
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
      toast('تم إرسال رمز استعادة كلمة السر على واتساب ✓');
      forgotPassForm(phone);
      return;
    }
    if (errEl) errEl.textContent = data.error || 'تعذر إرسال الرمز على واتساب حاليًا.';
    if (fbBox) {
      fbBox.innerHTML = `<a class="btn acc" style="width:100%" target="_blank" rel="noopener" href="${esc(data.wa_support_url || supportWaLink('السلام عليكم، نسيت كلمة سر حسابي في رواج ورقمي هو +' + phone))}">${ico('whatsapp', 16)}<span>استعادة فورية عبر الدعم (${SUPPORT_PHONE_DISPLAY})</span></a>`;
      fbBox.hidden = false;
    }
  } catch (_) {
    if (errEl) errEl.textContent = 'تعذر الاتصال بالخادم — تواصل مع الدعم عبر واتساب للاستعادة الفورية.';
    if (fbBox) {
      fbBox.innerHTML = `<a class="btn acc" style="width:100%" target="_blank" rel="noopener" href="${esc(supportWaLink('السلام عليكم، نسيت كلمة سر حسابي في رواج ورقمي هو +' + phone))}">${ico('whatsapp', 16)}<span>تواصل مع الدعم (${SUPPORT_PHONE_DISPLAY})</span></a>`;
      fbBox.hidden = false;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function submitWaResetPass(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const errEl = document.getElementById('resetErr');
  const btn = document.getElementById('resetSaveBtn');
  if (errEl) errEl.textContent = '';
  if (x.a !== x.b) {
    if (errEl) errEl.textContent = 'كلمتا السر غير متطابقتين.';
    return;
  }
  if (String(x.a || '').length < 6) {
    if (errEl) errEl.textContent = 'اختر كلمة سر من 6 أحرف أو أرقام على الأقل.';
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const resp = await fetch(apiUrl('/api/auth/whatsapp/reset-password'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsapp: x.whatsapp, code: x.code, new_password: x.a })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || 'تعذر تحديث كلمة السر');
    RESET_OTP_PHONE = '';
    open_(`
      <h2>تم تحديث كلمة السر بنجاح ✓</h2>
      <p class="paid">يمكنك الآن تسجيل الدخول بكلمة السر الجديدة.</p>
      <button class="p mt-1" style="width:100%" onclick="dlg.close();setLoginMethod('password')">تسجيل الدخول الآن</button>
    `);
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || 'تعذر تحديث كلمة السر، تأكد من الرمز.';
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function recoveryPassForm() {
  open_(`
    <h2>تعيين كلمة سر جديدة</h2>
    <p class="mut">أدخل كلمة السر الجديدة لحسابك في رواج (6 أحرف أو أرقام على الأقل):</p>
    <form onsubmit="saveRecoveryPass(event)">
      <label>كلمة السر الجديدة
        ${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <label>أعد كتابة كلمة السر
        ${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}
      </label>
      <p id="recErr" class="overdue"></p>
      <button class="p mt-1" style="width:100%">حفظ كلمة السر الجديدة</button>
    </form>
  `);
}

export async function saveRecoveryPass(e) {
  e.preventDefault();
  const a = e.target.a.value;
  const b = e.target.b.value;
  const errEl = e.target.querySelector('#recErr');
  if (a !== b) {
    if (errEl) errEl.textContent = 'كلمتا السر غير متطابقتين.';
    return;
  }
  const { error } = await S.db.auth.updateUser({ password: a });
  if (error) {
    if (errEl) errEl.textContent = error.message;
    return;
  }
  history.replaceState(null, '', location.pathname);
  open_('<p class="paid">تم تحديث كلمة السر بنجاح ✓ يمكنك الآن استخدام حسابك.</p><button class="p mt-1" onclick="dlg.close()">دخول</button>');
  enter();
}

async function provisionSelfWorkspace(shopName, whatsapp) {
  const cleanName = String(shopName || '').trim().slice(0, 80) || 'متجري الجديد';
  const cleanWa = normWaDigits(whatsapp);

  try {
    const r = await S.db.rpc('self_register_workspace', { p_name: cleanName, p_whatsapp: cleanWa });
    if (!r.error && r.data?.workspace_id) return r.data.workspace_id;
  } catch (_) {}

  try {
    const { data: { user } } = await S.db.auth.getUser();
    if (!user) return null;
    const ta = {
      phone: cleanWa,
      _signup_source: 'self',
      _signup_at: new Date().toISOString(),
      _signup_email: user.email || '',
      _trial_days: 14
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

export async function signup(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const errEl = document.getElementById('authErr');
  const btn = document.getElementById('signupBtn');
  if (errEl) errEl.textContent = '';

  const shopName = String(x.shop_name || '').trim();
  const phone = normWaDigits(x.whatsapp || '');
  const optEmail = String(x.email || '').trim().toLowerCase();
  const password = String(x.password || '');

  if (!shopName || phone.length < 8 || password.length < 6) {
    if (errEl) errEl.textContent = 'أدخل اسم المحل ورقم واتساب صحيح وكلمة سر بسيطة من 6 أحرف أو أرقام.';
    return;
  }

  const authEmail = optEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(optEmail) ? optEmail : waSynthEmail(phone);
  if (btn) btn.disabled = true;

  try {
    // 1. Preferred: Instant WhatsApp-only backend signup (no email verification needed)
    let serverCreated = false;
    try {
      const regResp = await fetch(apiUrl('/api/auth/whatsapp/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shop_name: shopName, whatsapp: phone, password, email: optEmail })
      });
      const regData = await regResp.json().catch(() => ({}));
      if (regResp.status === 409) {
        throw new Error(regData.error || 'رقم الواتساب هذا مسجّل بالفعل.');
      }
      if (regResp.ok && regData.ok) {
        serverCreated = true;
        const signRes = await S.db.auth.signInWithPassword({ email: regData.auth_email || authEmail, password });
        if (signRes.error) throw signRes.error;
        toast('مرحبًا بك في رواج! بدأت تجربتك المجانية لـ Pro لمدة 14 يوماً ✓');
        await enter();
        return;
      }
    } catch (srvErr) {
      if (String(srvErr?.message || '').includes('مسجّل بالفعل')) throw srvErr;
    }

    // 2. Fallback: Direct Supabase client signup using WhatsApp-mapped identifier (email remains optional)
    if (!serverCreated) {
      const redirectTo = location.origin + location.pathname;
      const { data, error } = await S.db.auth.signUp({
        email: authEmail,
        password,
        options: {
          emailRedirectTo: redirectTo,
          data: { shop_name: shopName, whatsapp: phone, self_signup: true }
        }
      });
      if (error) throw error;

      if (data?.session) {
        await provisionSelfWorkspace(shopName, phone);
        toast('مرحبًا بك في رواج! جرّب Pro مجاناً 14 يوماً ✓');
        await enter();
        return;
      }

      open_(`
        <h2>تم إنشاء حسابك بنجاح ✓</h2>
        <p class="paid">أهلًا بمتجر <strong>${esc(shopName)}</strong> — رقم الواتساب: <bdi dir="ltr">+${esc(phone)}</bdi></p>
        <p class="mut">حسابك جاهز بتجربة مجانية لـ Pro لمدة 14 يوماً (بدون بطاقة وبدون دفع).${optEmail ? ` إذا وصلك رابط تفعيل على ${esc(optEmail)} اضغطه ثم سجّل دخولك.` : ' سجّل دخولك الآن برقم واتساب وكلمة السر.'}</p>
        <button class="p mt-1" style="width:100%" onclick="dlg.close();setLoginMethod('password');setAuthMode('login')">الانتقال لتسجيل الدخول</button>
      `);
    }
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (errEl) {
      errEl.textContent = /already registered/i.test(msg)
        ? 'هذا الرقم أو البريد مسجّل بالفعل — اضغط «تسجيل الدخول» أو «نسيت كلمة السر؟».'
        : (msg || 'تعذر إنشاء الحساب، حاول مرة أخرى.');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setup() {
  document.getElementById('view').innerHTML = `
    <div class="auth-wrap card">
      <h2>ربط Supabase</h2>
      <form onsubmit="saveCfg(event)">
        <label>Project URL <input name="u" type="url" dir="ltr" required></label>
        <label>المفتاح العام (anon / publishable) <input name="k" dir="ltr" required></label>
        <button class="p mt-1" style="width:100%">ربط</button>
      </form>
    </div>
  `;
}

function saveCfg(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const k = x.k.trim();
  const u = x.u.trim();
  if (!u || !k) return fail('أدخل رابط المشروع والمفتاح العام.');
  if (k.startsWith('sb_secret_') || k.includes('service_role')) return fail('هذا مفتاح سري، لا تضعه هنا أبدًا.');
  localStorage.rawaj_cfg = JSON.stringify({ u, k });
  location.reload();
}

function welcome(t) {
  login();
  document.getElementById('view').insertAdjacentHTML(
    'afterbegin',
    `<div class="auth-wrap app-hero" style="margin-bottom:14px;grid-template-columns:1fr"><div><h2>أهلًا بك في رَواج</h2><p id="werr">حسابك جاهز للدخول المباشر.</p><button class="acc" onclick="enterLink('${t}')">ادخل إلى حسابي الآن</button></div></div>`
  );
}

async function enterLink(t) {
  const r = await S.db.auth.verifyOtp({ token_hash: t, type: 'email' });
  history.replaceState(null, '', location.pathname);
  if (r.error) {
    const werr = document.getElementById('werr');
    if (werr) werr.textContent = 'انتهت صلاحية الرابط أو استُعمل. ادخل برقم الواتساب أو البريد وكلمة السر.';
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

  const loginEmail = rawId.includes('@') ? rawId.toLowerCase() : waSynthEmail(rawId);
  if (!loginEmail) {
    if (errEl) errEl.textContent = 'أدخل رقم واتساب أو بريدًا إلكترونيًا صحيحًا.';
    return;
  }

  const r = await S.db.auth.signInWithPassword({ email: loginEmail, password });
  if (r.error) {
    if (errEl) errEl.textContent = 'بيانات الدخول غير صحيحة — تأكد من الرقم/البريد وكلمة السر أو اضغط «نسيت كلمة السر؟».';
    else fail(r.error);
    return;
  }
  enter();
}

async function enter() {
  try {
    let m = ok(await S.db.from('workspace_members').select('workspace_id').limit(1));
    if (!m.length) {
      const { data: { user } } = await S.db.auth.getUser();
      const meta = user?.user_metadata || {};
      const newWsId = await provisionSelfWorkspace(meta.shop_name || user?.email?.split('@')[0] || 'متجري', meta.whatsapp || '');
      if (newWsId) {
        m = [{ workspace_id: newWsId }];
      }
    }
    if (!m.length) {
      throw 'تم تسجيل دخولك بنجاح، وبانتظار تفعيل مساحة متجرك من إدارة رواج (تواصل عبر واتساب +222 27 69 09 14).';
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
      document.getElementById('view').innerHTML = '<div class="card"><p>هذا الحساب موقوف. تواصل مع رواج.</p><button onclick="logout()">خروج</button></div>';
      return;
    }
    S.ADM = ok(await S.db.rpc('is_admin')) === true;
    S.BIZ = S.ADM ? 'رَواج' : w[0].name;
    S.PLAN = w[0].plan;
    brand();
    await reloadSet();
    checkServerHealth().catch(() => {});
    S.tab = 0;
    await load();
    if (S.ADM) {
      await loadAcc();
      brand();
    }
    document.getElementById('nav').hidden = false;
    document.getElementById('sidebar').hidden = false;
    document.getElementById('quickInvBtn').hidden = false;
  } catch (e) {
    fail(e);
    login();
    try {
      const s = await S.db.auth.getSession();
      if (s?.data?.session) {
        document.getElementById('view').insertAdjacentHTML('beforeend', '<p style="text-align:center"><button onclick="logout()">تسجيل الخروج من الجلسة الحالية</button></p>');
      }
    } catch (_) {}
  }
}

Object.assign(window, {
  S, brand, setLang, render, go, goBack, openNotifications, dismissOnboarding, togglePw, supportWaLink,
  login, setAuthMode, setLoginMethod, resetWaOtpFlow, sendWaLoginOtp, verifyWaLoginOtp,
  installApp, triggerNativeInstall, copyInstallLink, auth, signup, forgotPassForm, sendWaResetOtp, submitWaResetPass, recoveryPassForm, saveRecoveryPass, enterLink, saveCfg, enterDemo, exitDemo, updateDemoBanner, cycleTheme, toast, day,
  showUpgrade, requirePro, toggleDemoPlan, runProTrialAction, setBillingCycle, proSubscribeModal, submitProPayment,
  setInvFilter, setInvSort, searchInv, quickPartialPicker, pickMethod, editDraft, newForm, newInvoiceView, toggleQuickClient, saveOnlyInv, saveAsDraft, setInvMode, setInitPct, stepLineQty, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal,
  addInv, dupInv, delDraft, doDelDraft, delInv, doDelInv, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, delPay, show, shareInvoice, sendReceiptWa, sendQuoteWa,
  clients, clientSheet, waTemplates, statement, record, clientForm, confirmDelClient, delClient, doDelClient, saveClient,
  setSvcTab, itemForm, delService, delStockInvoice, saveItem, pageForm, savePage, pickProdPhoto, clearFormPhoto, updateProdProfitPreview, stepProdQty, quickRestockPrompt, saveQuickRestock, stockIntakeForm, saveStockIntake, showStockInvoice, stockSummaryInvoice, pickInvAiChip, clearInvAiPhoto, clearInvAiChat, sendInvAi, runInvAiAction,
  expForm, saveExp, delExp, csvInvoices, csvExpenses,
  chip, ask, retryAsk, copyAgentMsg, history_, openChat, delChat, newChat, runAgentAction,
  siteLinkModal, exportBackup, plans, bizForm, saveBiz,
  settings, testAgentSpeed, saveSettings, saveKey, setPlan, toggle, toggleAdminWa, setAccountTrial, renameAccountForm, saveAccountName, detail, accForm, resetForm, invite, linkForm, adminCall, passForm, savePass, logout,
  quickPOS, posTap, posPrice, posQty, posCheckout, paymentCardModal, copyPayCardText, downloadPayCardPNG, goalForm, saveGoal,
  saveApiServer, previewQrFlow, setWaSubtab, setWaConnMode, setWaInvoiceMedia, startWaQr, startWaPairing, demoCompleteQr, disconnectWaQr, pickWaSimChip, setWaAutoIssue, toggleWaShop, saveWaConfig, runWaSim, pickWaTrainChip, sendWaTrain, addWaRuleForm, delWaRule, saveWaInstructions, sendInvViaAgent, sendSelectedInvViaAgent, toggleWaVoiceRec
});

(async () => {
  let c = { u: 'https://gjqexlwpmqvdsdjjahzy.supabase.co', k: 'sb_publishable_jqgPVq5yiQgBd_kesC1CkQ_Y8px5sVx' };
  try {
    const s = JSON.parse(localStorage.rawaj_cfg || 'null');
    if (s && s.u && s.k) c = s;
  } catch (_) {}
  if (location.hash === '#setup') {
    setup();
    return;
  }
  if (!window.supabase) {
    login();
    toast('تعذر تحميل مكتبة Supabase — يمكنك استخدام المعاينة التجريبية.');
    return;
  }
  S.db = window.supabase.createClient(c.u, c.k);
  S.db.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryPassForm();
    }
  });
  checkServerHealth().catch(() => {});
  const isRecovery = /type=recovery/i.test(location.hash || '');
  const { data } = await S.db.auth.getSession();
  const t = location.hash.match(/^#t=([\w-]+)$/);
  if (isRecovery && data.session) {
    await enter();
    recoveryPassForm();
  } else if (t) {
    welcome(t[1]);
  } else if (data.session) {
    enter();
  } else {
    login();
  }
})();
