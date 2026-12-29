import { S, isPro, run, resetApp, brand, getOwnerName, getLoginWhatsApp } from '../state.js';
import { esc, f, L, PAYK, payKeyLabel, open_, fail, ok, sum, toast, SITE_URL, APP_VERSION, getApiBase, apiUrl, pwInput } from '../utils.js';
import { t, tr, getLang, statusLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { plansComparisonHTML, requirePro, proTag, supportWaLink, SUPPORT_PHONE_DISPLAY, getTrialStatus, getTrialStartIso, TRIAL_DAYS } from '../plans.js';

function setRow(iconName, label, fn, endHtml = '', icoTone = '') {
  return `
    <button type="button" class="set-row" onclick="${fn}">
      <span class="set-row-start">
        <span class="set-ico${icoTone ? ' ' + icoTone : ''}">${ico(iconName, 17)}</span>
        <span>${label}</span>
      </span>
      <span class="set-row-end">
        ${endHtml ? `<span>${endHtml}</span>` : ''}
        ${ico('chevron', 16)}
      </span>
    </button>
  `;
}

function getSubscriptionExpiryLabel() {
  if (S.ADM) return tr('حساب إدارة دائم', 'Compte Admin', 'Admin account');
  if (S.BZ?._pro_expires_at) {
    const dt = String(S.BZ._pro_expires_at).slice(0, 10);
    if (dt) return dt;
  }
  if (isPro()) return tr('مفعّل (بدون تاريخ انتهاء محدد)', 'Actif (sans date limite)', 'Active (no fixed expiry)');
  const trial = getTrialStatus();
  const startIso = getTrialStartIso();
  if (trial.active && trial.started && startIso) {
    const startMs = Date.parse(startIso);
    if (Number.isFinite(startMs)) {
      const days = Number(S.BZ?._trial_days || TRIAL_DAYS) || TRIAL_DAYS;
      const endDate = new Date(startMs + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return `${endDate} (${tr('الشهر المجاني', 'mois gratuit', 'free month')})`;
    }
  }
  if (trial.active && !trial.started) {
    return tr('شهر مجاني متاح (30 يوماً)', '1 mois gratuit disponible', '1 free month available');
  }
  return tr('باقة مجانية دائمة', 'Forfait gratuit illimité', 'Free forever plan');
}

function ownerProfileSectionHTML() {
  const ownerName = getOwnerName();
  const loginWa = getLoginWhatsApp();
  const rawEmail = String(S.USER?.email || '').trim();
  const isLegacyEmail = rawEmail && !/^wa\d+@rawaj\.app$/i.test(rawEmail);
  const trial = getTrialStatus();
  const planName = S.ADM
    ? tr('إدارة رواج (Admin)', 'Admin Rawaj', 'Rawaj Admin')
    : isPro()
      ? tr('الباقة الاحترافية (Pro ✦)', 'Forfait Pro ✦', 'Pro Plan ✦')
      : (trial.active && trial.started)
        ? tr('الأساسية + شهر Pro مجاني', 'Basic + mois Pro gratuit', 'Basic + Free Pro Month')
        : tr('الباقة الأساسية (مجانية)', 'Forfait Basic (Gratuit)', 'Basic Plan (Free)');
  const expiryLbl = getSubscriptionExpiryLabel();

  return `
    <div class="set-group-title" style="margin-top:2px">${tr('بيانات صاحب المحل', 'Profil du propriétaire', 'Shop Owner Profile')}</div>
    <div class="card" id="ownerProfileCard" style="margin-top:0;margin-bottom:14px;padding:14px">
      <div class="row" style="margin-bottom:10px">
        <div class="row-start" style="gap:10px;min-width:0;flex:1">
          <span class="set-ico acc">${ico('store', 18)}</span>
          <div style="min-width:0">
            <strong style="display:block;font-size:15.5px;line-height:1.25">${esc(ownerName || tr('صاحب المحل', 'Propriétaire', 'Shop Owner'))}</strong>
            <span class="mut" style="font-size:12.5px">${esc(S.BIZ || t('brand'))}</span>
          </div>
        </div>
        <button type="button" class="sm p" onclick="ownerProfileForm()">${t('btn_edit')}</button>
      </div>
      <div style="display:grid;gap:7px;font-size:13.5px;border-top:1px solid var(--line);padding-top:10px">
        <div class="row">
          <span class="mut">${tr('اسم صاحب المحل', 'Nom du propriétaire', 'Owner name')}</span>
          <strong>${ownerName ? esc(ownerName) : `<span class="mut">${tr('غير محدد', 'Non défini', 'Not set')}</span>`}</strong>
        </div>
        <div class="row">
          <span class="mut">${tr('اسم المحل', 'Nom de la boutique', 'Shop name')}</span>
          <strong>${esc(S.BIZ || t('brand'))}</strong>
        </div>
        <div class="row">
          <span class="mut">${tr('واتساب المحل / الدخول', 'WhatsApp (connexion)', 'Shop / Login WhatsApp')}</span>
          <strong dir="ltr">${loginWa ? `+${esc(loginWa)}` : `<span class="mut">—</span>`}</strong>
        </div>
        ${isLegacyEmail ? `
          <div class="row">
            <span class="mut">${tr('البريد الإلكتروني للدخول', 'E-mail de connexion', 'Login email')}</span>
            <strong dir="ltr" style="font-size:12.5px">${esc(rawEmail)}</strong>
          </div>
        ` : ''}
        <div class="row">
          <span class="mut">${tr('نوع الحساب', 'Type de compte', 'Account plan')}</span>
          <strong class="${isPro() ? 'paid' : ''}">${planName}</strong>
        </div>
        <div class="row">
          <span class="mut">${tr('انتهاء الاشتراك', 'Fin d’abonnement', 'Subscription expiry')}</span>
          <strong style="font-size:12.5px">${esc(expiryLbl)}</strong>
        </div>
      </div>
    </div>
  `;
}

export function ownerProfileForm() {
  const ownerName = getOwnerName();
  const loginWa = getLoginWhatsApp();
  open_(`
    <h2>${tr('بيانات صاحب المحل', 'Profil du propriétaire', 'Shop Owner Profile')}</h2>
    <p class="mut">${tr('يظهر اسمك في تحية الشاشة الرئيسية، واسم محلك أعلى التطبيق وعلى الفواتير.', 'Votre nom apparaît sur l’accueil, et le nom de votre boutique en haut de l’application.', 'Your name appears in the Home greeting, and your shop name at the top of the app.')}</p>
    <form onsubmit="saveOwnerProfile(event)">
      <label>${tr('اسم صاحب المحل', 'Nom du propriétaire', 'Owner name')}
        <input name="owner_name" maxlength="80" required placeholder="${esc(tr('مثال: محمد ولد أحمد', 'Ex : Mohamed Ould Ahmed', 'e.g. Mohamed Ould Ahmed'))}" value="${esc(ownerName)}">
      </label>
      <label>${tr('اسم المحل', 'Nom de la boutique', 'Shop name')}
        <input name="shop_name" maxlength="80" required placeholder="${esc(tr('مثال: متجر النور', 'Ex : Boutique Al-Nour', 'e.g. Al-Nour Shop'))}" value="${esc(S.BIZ || '')}">
      </label>
      <label>${tr('رقم واتساب المحل', 'Numéro WhatsApp de la boutique', 'Shop WhatsApp number')}
        <input name="phone" dir="ltr" inputmode="tel" maxlength="20" placeholder="22246123456" value="${esc(loginWa)}">
      </label>
      <button class="p mt-1" style="width:100%">${tr('حفظ البيانات ✓', 'Enregistrer ✓', 'Save Profile ✓')}</button>
    </form>
  `);
}

export function saveOwnerProfile(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const cleanOwner = String(x.owner_name || '').trim().slice(0, 80);
  const cleanShop = String(x.shop_name || '').trim().slice(0, 80) || S.BIZ;
  const rawPhone = String(x.phone || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/\D/g, '').replace(/^00+/, '');
  const cleanPhone = rawPhone.length === 8 ? '222' + rawPhone : rawPhone;

  const nextBz = {
    ...(S.BZ || {}),
    _owner_name: cleanOwner,
    ...(cleanPhone ? { phone: cleanPhone } : {})
  };

  run(async () => {
    S.BIZ = cleanShop;
    S.BZ = nextBz;
    S.USER = { ...(S.USER || {}), ownerName: cleanOwner, ...(cleanPhone ? { phone: cleanPhone } : {}) };
    if (S.DEMO) {
      brand();
      return;
    }
    const upd = { transfer_accounts: nextBz };
    if (!S.ADM && cleanShop) upd.name = cleanShop;
    ok(await S.db.from('workspaces').update(upd).eq('id', S.WS));
    try {
      await S.db.auth.updateUser({
        data: { owner_name: cleanOwner, shop_name: cleanShop, ...(cleanPhone ? { whatsapp: cleanPhone } : {}) }
      });
    } catch (_) {}
    brand();
  }, tr('تم حفظ بيانات صاحب المحل ✓', 'Profil enregistré ✓', 'Owner profile saved ✓'));
}

export function siteLinkModal() {
  const url = SITE_URL;
  open_(`
    <h2>${t('brand')}</h2>
    <p class="mut">${t('slogan')}</p>
    <div class="row mt-1" style="background:var(--surface-2);padding:10px 12px;border-radius:12px">
      <a href="${esc(url)}" target="_blank" rel="noopener" style="font-weight:800;color:var(--pri);text-decoration:none;flex:1">${t('brand')} — <bdi dir="ltr" style="font-weight:600;font-size:13px">${esc(url)}</bdi></a>
    </div>
    <div class="row-start mt-2">
      <a class="btn p" target="_blank" rel="noopener" href="${esc(url)}">${t('brand')}</a>
      <button type="button" onclick="navigator.clipboard.writeText('${esc(url)}');toast('✓')">${tr('نسخ', 'Copier', 'Copy')}</button>
    </div>
  `);
}

export function more() {
  const lang = getLang();
  const curTheme = localStorage.getItem('rawaj_theme') === 'dark' ? t('theme_dark') : localStorage.getItem('rawaj_theme') === 'light' ? t('theme_light') : t('theme_auto');
  const planBadge = S.ADM ? 'Admin' : isPro() ? 'PRO' : 'Basic';

  return `
    ${ownerProfileSectionHTML()}

    <div class="set-group-title">${t('set_grp_lang')}</div>
    <div class="set-group">
      <div style="padding:13px 14px;border-bottom:1px solid var(--line)">
        <div class="row-start" style="gap:10px">
          <span class="set-ico">${ico('globe', 18)}</span>
          <div>
            <strong style="font-family:'Cairo','Tajawal',sans-serif;font-size:15px;display:block;line-height:1.25">${t('language_lbl')}</strong>
            <span class="mut" style="font-size:12px">${t('language_hint')}</span>
          </div>
        </div>
        <div class="lang-switcher">
          <button type="button" class="${lang === 'ar' ? 'on' : ''}" onclick="setLang('ar')">العربية</button>
          <button type="button" class="${lang === 'fr' ? 'on' : ''}" onclick="setLang('fr')">Français</button>
          <button type="button" class="${lang === 'en' ? 'on' : ''}" onclick="setLang('en')">English</button>
        </div>
      </div>
      ${setRow('moon', t('theme_lbl'), 'cycleTheme();render()', curTheme)}
      ${setRow('download', t('install_app'), 'installApp()', '', 'acc')}
    </div>

    <div class="set-group-title">${t('set_grp_tools')}</div>
    <div class="set-group">
      ${setRow('box', t('nav_products'), 'go(2)')}
      ${setRow('bolt', t('quick_pos'), 'quickPOS()', isPro() ? '' : proTag(), 'acc')}
      ${setRow('card', t('pay_card'), 'paymentCardModal()')}
      ${setRow('sparkles', t('nav_assistant'), 'go(5)', isPro() ? '' : proTag())}
      ${setRow('whatsapp', t('nav_whatsapp'), 'go(8)', isPro() ? '' : proTag(), 'ok')}
      ${setRow('chart', t('nav_reports'), 'go(7)', isPro() ? '' : proTag())}
    </div>

    <div class="set-group-title">${t('set_grp_account')}</div>
    <div class="set-group">
      ${setRow('store', t('shop_info'), 'bizForm()')}
      ${setRow('star', t('plans_lbl'), 'plans()', `<span class="${isPro() ? 'pro-pill' : 'mut'}">${planBadge}</span>`, 'acc')}
      ${setRow('headset', t('contact_support'), "window.open(supportWaLink(),'_blank','noopener')", `<bdi dir="ltr">${SUPPORT_PHONE_DISPLAY}</bdi>`, 'ok')}
      ${setRow('backup', t('backup_lbl'), 'exportBackup()', isPro() ? '' : proTag())}
      ${setRow('link', t('brand'), 'siteLinkModal()', '<bdi dir="ltr">rawaj-app.onrender.com</bdi>')}
      ${S.ADM ? setRow('shield', t('nav_accounts'), 'go(4)') + setRow('settings', t('admin_panel'), 'settings()') : ''}
      ${!S.DEMO ? setRow('key', t('change_pass'), 'passForm()') : ''}
      ${setRow('logout', S.DEMO ? t('exit_demo_lbl') : t('logout_lbl'), S.DEMO ? 'exitDemo()' : 'logout()', '', 'bad')}
    </div>

    <div id="appVersionFooter" class="mut" style="text-align:center;font-size:12.5px;font-weight:700;padding:16px 8px 6px">
      ${t('brand')} · ${tr(`الإصدار ${APP_VERSION}`, `Version ${APP_VERSION}`, `Version ${APP_VERSION}`)}
    </div>
  `;
}

export function exportBackup() {
  if (!requirePro(
    tr('النسخ الاحتياطي الكامل (JSON)', 'Sauvegarde complète (JSON)', 'Full Backup (JSON)'),
    tr('احفظ نسخة احتياطية كاملة من عملائك وفواتيرك ومصروفاتك على جهازك بضغطة زر في الباقة الاحترافية.', 'Sauvegardez tous vos clients, factures et dépenses en un clic avec Pro.', 'Save a full backup of your clients, invoices, and expenses in one click with Pro.')
  )) return;

  const data = {
    exported_at: new Date().toISOString(),
    business: S.BIZ,
    transfer_accounts: S.BZ,
    clients: S.C,
    services: S.P,
    invoices: S.V,
    expenses: S.EX
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `rawaj-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  toast(tr('تم تنزيل النسخة الاحتياطية', 'Sauvegarde téléchargée ✓', 'Backup downloaded ✓'));
}

export function plans() {
  open_(`
    <h2 style="margin-bottom:10px">${tr('اختر باقتك في رواج', 'Choisissez votre plan Rawaj', 'Choose your Rawaj plan')}</h2>
    ${plansComparisonHTML(true)}
  `);
}

export function bizForm() {
  open_(`
    <h2>${t('shop_info')}</h2>
    <p class="mut">${tr('تظهر على الفاتورة وفي بطاقة الدفع الرقمية ورسائل واتساب.', 'Affichées sur vos factures, la carte de paiement et les messages WhatsApp.', 'Displayed on your invoices, payment card, and WhatsApp messages.')}</p>
    <form onsubmit="saveBiz(event)">
      ${Object.keys(PAYK).map(k => `<label>${payKeyLabel(k)}<input name="${k}" maxlength="80" value="${esc(S.BZ[k] || '')}"></label>`).join('')}
      <button class="p mt-1" style="width:100%">${tr('حفظ', 'Enregistrer', 'Save')}</button>
    </form>
  `);
}

export function saveBiz(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  for (const [k, v] of Object.entries(S.BZ || {})) {
    if (k.startsWith('_')) x[k] = v;
  }
  run(async () => {
    if (S.DEMO) {
      S.BZ = x;
      return;
    }
    ok(await S.db.from('workspaces').update({ transfer_accounts: x }).eq('id', S.WS));
  });
}

/* Admin Panel */
export async function reloadSet() {
  try {
    const r = await S.db.from('app_settings').select('*');
    if (!r.error && r.data?.[0]) {
      const row0 = r.data[0];
      S.SET = {
        ...S.SET,
        ...row0,
        pro_price: (row0.pro_price && !/1[,.\s]?500/.test(String(row0.pro_price)))
          ? row0.pro_price
          : '1,100 أوقية / شهر',
        whatsapp: (row0.whatsapp && !/^22236000000$/.test(String(row0.whatsapp).replace(/\D/g, '')))
          ? row0.whatsapp
          : '22227690914'
      };
    }
  } catch (_) {}
}

export function settings() {
  open_(`
    <h2>${tr('إعدادات الباقة', 'Paramètres du plan', 'Plan settings')}</h2>
    <form onsubmit="saveSettings(event)">
      <label>${tr('سعر الباقة الاحترافية', 'Prix du plan Pro', 'Pro plan price')} <input name="price" value="${esc(S.SET.pro_price)}" placeholder="1,100 MRU / mois"></label>
      <label>${tr('رقم واتساب لطلبات الترقية', 'WhatsApp pour les demandes Pro', 'Support WhatsApp number')} <input name="wa" dir="ltr" inputmode="tel" value="${esc(S.SET.whatsapp || '22227690914')}"></label>
      <button class="p">${tr('حفظ', 'Enregistrer', 'Save')}</button>
    </form>
    <h2>${tr('مفتاح الذكاء الاصطناعي', 'Clé API IA', 'AI API Key')}</h2>
    <p class="mut">${S.SET.has_key
      ? tr('المفتاح الحالي محفوظ. لتحديثه، الصق مفتاح Google AI Studio (AQ. / AIza) أو Claude (sk-ant-) هنا:', 'Clé enregistrée. Pour la mettre à jour, collez votre clé Gemini ou Claude :', 'Key saved. To update, paste your Gemini or Claude key:')
      : tr('الصق مفتاح Google AI Studio (AQ. / AIza) أو Claude (sk-ant-) كاملًا بدون مسافات.', 'Collez votre clé Google AI Studio ou Claude sans espaces.', 'Paste your Google AI Studio or Claude key with no spaces.')}</p>
    <form onsubmit="saveKey(event)">
      <label>${tr('مفتاح API', 'Clé API', 'API Key')} ${pwInput({ name: 'k', minlength: 20, required: true, autocomplete: 'off', placeholder: 'AIza... / sk-ant-...' })}</label>
      <p id="err" class="overdue"></p>
      <div class="row-start">
        <button class="p">${tr('حفظ المفتاح', 'Enregistrer la clé', 'Save key')}</button>
        <button type="button" onclick="testAgentSpeed()">${tr('اختبار سرعة مساعد الفواتير ⚡', 'Tester la vitesse de l’assistant ⚡', 'Test Invoice Assistant speed ⚡')}</button>
      </div>
    </form>
    <p id="aiTestRes" class="mut mt-1"></p>
    <h2>${tr('رابط خادم رواج الحي (QR + واتساب + المساعد)', 'Serveur Live Rawaj (QR + WhatsApp + IA)', 'Live Rawaj Server (QR + WhatsApp + AI)')}</h2>
    <p class="mut">${tr('عند النشر على Render أو Cloud Run، الصق الرابط هنا لتشغيل رمز QR الحي ومساعد الفواتير.', 'URL du serveur Render pour WhatsApp QR et l’assistant IA.', 'Render server URL for live WhatsApp QR and AI assistant.')}</p>
    <form onsubmit="saveApiServer(event)">
      <label>${tr('رابط الخادم (HTTPS)', 'URL du serveur (HTTPS)', 'Server URL (HTTPS)')} <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app.onrender.com"></label>
      <button class="acc sm mt-1">${tr('حفظ واختبار الخادم', 'Enregistrer et tester', 'Save & test server')}</button>
    </form>
  `);
}

export async function testAgentSpeed() {
  const out = document.getElementById('aiTestRes');
  if (out) out.textContent = tr('جارٍ قياس سرعة الاستجابة…', 'Test de vitesse en cours…', 'Measuring response speed…');
  const t0 = performance.now();
  try {
    const { data: { session } } = await S.db.auth.getSession();
    const resp = await fetch(apiUrl('/api/invoice-agent'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({
        workspace_id: S.WS,
        messages: [{ role: 'user', content: 'لخّص وضع الفواتير في سطر واحد' }],
        context: { business: S.BIZ, today: new Date().toISOString().slice(0, 10), invoices: [], clients: [], services: [] }
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    const ms = Math.round(performance.now() - t0);
    if (out) out.innerHTML = `<span class="paid">${tr(`نجح الاختبار في ${(ms / 1000).toFixed(1)} ثانية ✓`, `Test réussi en ${(ms / 1000).toFixed(1)} s ✓`, `Test succeeded in ${(ms / 1000).toFixed(1)}s ✓`)} (${esc(data.model || 'AI')})</span>`;
  } catch (e) {
    if (out) out.innerHTML = `<span class="overdue">${tr('فشل', 'Échec', 'Failed')}: ${esc(e?.message || e)}</span>`;
  }
}

export async function saveSettings(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  try {
    ok(await S.db.rpc('admin_save_settings', x));
    await reloadSet();
    open_(`<p class="paid">${tr('تم الحفظ.', 'Enregistré ✓', 'Saved ✓')}</p>`);
  } catch (err) {
    document.getElementById('dlg').close();
    fail(err);
  }
}

export async function saveKey(e) {
  e.preventDefault();
  const k = e.target.k.value.trim();
  const box = e.target.querySelector('#err');
  const err = m => { if (box) box.textContent = m; else fail(m); };
  if (/\s/.test(k)) return err(tr('المفتاح فيه مسافات أو سطور — انسخه كاملًا بدون مسافات.', 'La clé contient des espaces.', 'Key contains spaces.'));
  if (!/^(AQ\.|AIza|sk-ant-)/.test(k) || k.length < 30) return err(tr('المفتاح غير مكتمل أو غير صالح.', 'Clé invalide ou incomplète.', 'Invalid or incomplete key.'));
  try {
    ok(await S.db.rpc('admin_set_ai_key', { k }));
    await reloadSet();
    window.render();
    open_(`<p class="paid">${tr('حُفظ المفتاح. جرّب المساعد من تبويب «مساعد الفواتير».', 'Clé enregistrée ✓', 'Key saved ✓')}</p>`);
  } catch (err2) {
    document.getElementById('dlg').close();
    fail(err2);
  }
}

function calcAccTrial(a) {
  if (a.plan === 'pro') return { state: 'pro', label: 'PRO ✦' };
  const ta = a.transfer_accounts || {};
  const days = Number(ta._trial_days || 0) >= 1 ? Number(ta._trial_days) : 30;
  const durMs = days * 24 * 60 * 60 * 1000;
  if (ta._trial_revoked) return { state: 'revoked', label: tr('التجربة مسحوبة', 'Essai révoqué', 'Trial revoked') };
  if (!ta._trial_started_at) return { state: 'eligible', label: tr(`مؤهل لشهر مجاني (${days} يوم)`, `Éligible ${days}j`, `Eligible ${days}d`) };
  const startMs = Date.parse(ta._trial_started_at);
  if (!Number.isFinite(startMs)) return { state: 'eligible', label: tr(`مؤهل لشهر مجاني (${days} يوم)`, `Éligible ${days}j`, `Eligible ${days}d`) };
  const rem = (startMs + durMs) - Date.now();
  if (rem <= 0) return { state: 'expired', label: tr(`انتهى الشهر المجاني (${days} يوم)`, `Expiré (${days}j)`, `Expired (${days}d)`) };
  const hrs = Math.max(1, Math.ceil(rem / 3600000));
  const d = Math.floor(hrs / 24);
  const h = hrs % 24;
  return {
    state: 'active',
    label: d >= 1
      ? tr(`شهر مجاني نشط (متبقي ${d}ي ${h}س)`, `Mois gratuit actif (${d}j ${h}h)`, `Free month (${d}d ${h}h)`)
      : tr(`شهر مجاني نشط (متبقي ${hrs}س)`, `Mois gratuit actif (${hrs}h)`, `Free month (${hrs}h)`)
  };
}

function isNewSignup(a) {
  const ta = a.transfer_accounts || {};
  const ts = Date.parse(ta._signup_at || a.created_at || '');
  if (!Number.isFinite(ts)) return false;
  return (Date.now() - ts) < 72 * 3600 * 1000;
}

export async function loadAcc() {
  if (S.DEMO) return;
  let baseList = [];
  try {
    baseList = ok(await S.db.rpc('admin_accounts')) || [];
  } catch (_) {}

  let wsMeta = [];
  try {
    const r1 = await S.db.rpc('admin_workspaces_meta');
    if (!r1.error && Array.isArray(r1.data)) wsMeta = r1.data;
  } catch (_) {}
  if (!wsMeta.length) {
    try {
      const r2 = await S.db.from('workspaces').select('id,name,plan,active,transfer_accounts,created_at').order('created_at', { ascending: false });
      if (!r2.error && Array.isArray(r2.data)) {
        wsMeta = r2.data.map(w => ({ workspace_id: w.id, ...w }));
      }
    } catch (_) {}
  }

  const metaById = new Map(wsMeta.map(m => [m.workspace_id, m]));
  const merged = baseList.map(a => {
    const m = metaById.get(a.workspace_id);
    if (m) metaById.delete(a.workspace_id);
    return {
      ...a,
      plan: m?.plan || a.plan || 'basic',
      active: m?.active ?? a.active ?? true,
      transfer_accounts: m?.transfer_accounts || {},
      created_at: m?.created_at || a.created_at || ''
    };
  });

  for (const m of metaById.values()) {
    if (m.workspace_id === S.WS) continue;
    const ta = m.transfer_accounts || {};
    merged.unshift({
      workspace_id: m.workspace_id,
      name: m.name || tr('متجر جديد', 'Nouvelle boutique', 'New shop'),
      email: ta._signup_email || tr('مسجّل من الموقع', 'Inscrit en ligne', 'Web signup'),
      plan: m.plan || 'basic',
      active: m.active !== false,
      clients: 0,
      invoices: 0,
      collected: 0,
      remaining: 0,
      transfer_accounts: ta,
      created_at: m.created_at || ta._signup_at || ''
    });
  }

  S.A = merged;

  try {
    const wr = await S.db.rpc('admin_whatsapp_list');
    if (!wr.error && Array.isArray(wr.data)) {
      S.WA_ADM = Object.fromEntries(wr.data.map(x => [x.workspace_id, x]));
    }
  } catch (_) {}

  window.render();
}

export async function toggleAdminWa(i) {
  const a = S.A[i];
  if (!a) return;
  const cur = S.WA_ADM[a.workspace_id]?.admin_enabled ?? true;
  try {
    ok(await S.db.rpc('admin_set_whatsapp_enabled', { w: a.workspace_id, enabled: !cur }));
    await loadAcc();
    toast(!cur
      ? tr(`تم تفعيل وكيل واتساب لـ ${a.name} ✓`, `Agent WhatsApp activé pour ${a.name} ✓`, `WhatsApp agent enabled for ${a.name} ✓`)
      : tr(`تم إيقاف وكيل واتساب لـ ${a.name}`, `Agent WhatsApp désactivé pour ${a.name}`, `WhatsApp agent disabled for ${a.name}`));
  } catch (e) {
    fail(e);
  }
}

export async function setAccountTrial(i, action = 'grant', days = 30) {
  const a = S.A[i];
  if (!a) return;
  try {
    let done = false;
    try {
      const r = await S.db.rpc('admin_set_trial', { w: a.workspace_id, p_action: action, p_days: days });
      if (!r.error) done = true;
    } catch (_) {}

    if (!done) {
      const curTa = { ...(a.transfer_accounts || {}) };
      if (action === 'revoke') {
        curTa._trial_revoked = true;
      } else {
        curTa._trial_started_at = new Date().toISOString();
        curTa._trial_days = days;
        curTa._trial_revoked = false;
      }
      ok(await S.db.from('workspaces').update({ transfer_accounts: curTa }).eq('id', a.workspace_id));
    }

    await loadAcc();
    if (document.getElementById('dlg')?.open) detail(i);
    toast(action === 'revoke'
      ? tr(`تم سحب التجربة المجانية عن «${a.name}»`, `Essai révoqué pour « ${a.name} »`, `Trial revoked for "${a.name}"`)
      : tr(`تم تفعيل العرض المجاني (${days} يوم) لحساب «${a.name}» ✓`, `Essai (${days}j) activé pour « ${a.name} » ✓`, `${days}-day trial enabled for "${a.name}" ✓`));
  } catch (e) {
    fail(e);
  }
}

export function renameAccountForm(i) {
  const a = S.A[i];
  if (!a) return;
  open_(`
    <h2>${tr('تعديل اسم المتجر', 'Renommer la boutique', 'Rename Shop')}</h2>
    <form onsubmit="saveAccountName(event, ${i})">
      <label>${tr('الاسم الجديد للمتجر', 'Nouveau nom', 'New shop name')}
        <input name="name" required maxlength="80" value="${esc(a.name)}">
      </label>
      <button class="p mt-1" style="width:100%">${t('btn_save')}</button>
    </form>
  `);
}

export async function saveAccountName(e, i) {
  e.preventDefault();
  const a = S.A[i];
  if (!a) return;
  const name = e.target.name.value.trim();
  if (!name) return;
  try {
    let done = false;
    try {
      const r = await S.db.rpc('admin_rename_workspace', { w: a.workspace_id, p_name: name });
      if (!r.error) done = true;
    } catch (_) {}
    if (!done) {
      ok(await S.db.from('workspaces').update({ name }).eq('id', a.workspace_id));
    }
    document.getElementById('dlg')?.close();
    await loadAcc();
    toast(tr('تم تحديث اسم المتجر ✓', 'Nom mis à jour ✓', 'Shop name updated ✓'));
  } catch (err) {
    fail(err);
  }
}

export function accounts() {
  const q = (S.accSearch || '').trim().toLowerCase();
  const flt = S.accFilter || 'all';

  const enriched = S.A.map((a, i) => ({
    a,
    i,
    trialInfo: calcAccTrial(a),
    isNew: isNewSignup(a),
    phone: a.transfer_accounts?.phone || ''
  }));

  const list = enriched.filter(({ a, trialInfo, isNew, phone }) => {
    const matchQ = !q ||
      String(a.name || '').toLowerCase().includes(q) ||
      String(a.email || '').toLowerCase().includes(q) ||
      String(phone).includes(q);
    if (!matchQ) return false;
    if (flt === 'pro') return a.plan === 'pro';
    if (flt === 'trial') return a.plan !== 'pro' && trialInfo.state === 'active';
    if (flt === 'basic') return a.plan !== 'pro';
    if (flt === 'new') return isNew || a.transfer_accounts?._signup_source === 'self';
    if (flt === 'off') return !a.active;
    return true;
  });

  const proCount = enriched.filter(x => x.a.plan === 'pro').length;
  const trialCount = enriched.filter(x => x.trialInfo.state === 'active').length;
  const newCount = enriched.filter(x => x.isNew || x.a.transfer_accounts?._signup_source === 'self').length;
  const totalVol = sum(S.A.map(a => +a.collected || 0));

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">${tr('إدارة حسابات العملاء', 'Gestion des comptes', 'Client Accounts')} (${S.A.length})</h2>
          <div class="mut">${proCount} PRO · ${trialCount} ${tr('عرض مجاني', 'essais', 'trials')} · ${newCount} ${tr('تسجيل جديد', 'nouveaux', 'new')} · ${f(totalVol)}</div>
        </div>
      </div>
      <button class="p" onclick="accForm()">+ ${tr('حساب عميل', 'Nouveau compte', 'New account')}</button>
    </div>

    <div class="filter-bar">
      <button class="filter-pill ${flt === 'all' ? 'on' : ''}" onclick="S.accFilter='all';render()">${t('filter_all')} (${S.A.length})</button>
      <button class="filter-pill ${flt === 'new' ? 'on' : ''}" onclick="S.accFilter='new';render()">${tr('تسجيل جديد', 'Nouveaux', 'New')} (${newCount})</button>
      <button class="filter-pill ${flt === 'pro' ? 'on' : ''}" onclick="S.accFilter='pro';render()">PRO ✦ (${proCount})</button>
      <button class="filter-pill ${flt === 'trial' ? 'on' : ''}" onclick="S.accFilter='trial';render()">${tr('عرض مجاني', 'Essai', 'Trial')} (${trialCount})</button>
      <button class="filter-pill ${flt === 'basic' ? 'on' : ''}" onclick="S.accFilter='basic';render()">Basic</button>
      <button class="filter-pill ${flt === 'off' ? 'on' : ''}" onclick="S.accFilter='off';render()">${tr('موقوف', 'Suspendus', 'Suspended')}</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.accSearch)}" placeholder="${esc(tr('ابحث باسم المحل أو البريد أو رقم الهاتف...', 'Rechercher boutique, email ou téléphone...', 'Search shop, email, or phone...'))}" oninput="S.accSearch=this.value;render()">
    </div>

    ${list.map(({ a, i, trialInfo, isNew, phone }) => {
      const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0, has_token: false };
      const selfTag = a.transfer_accounts?._signup_source === 'self'
        ? `<span class="tag paid">${tr('سجّل من الموقع 🆕', 'Inscrit web 🆕', 'Web signup 🆕')}</span>`
        : isNew ? `<span class="tag unpaid">${tr('جديد', 'Nouveau', 'New')}</span>` : '';
      const payReq = a.transfer_accounts?._pro_payment_request;
      return `
      <div class="card item">
        <div class="row">
          <div class="row-start" style="gap:6px;flex-wrap:wrap">
            <strong style="font-size:17px">${esc(a.name)}</strong>
            ${a.plan === 'pro' ? '<span class="pro-pill">PRO ✦</span>' : '<span class="tag draft">Basic</span>'}
            ${a.plan !== 'pro' ? `<span class="tag ${trialInfo.state === 'active' ? 'paid' : trialInfo.state === 'revoked' || trialInfo.state === 'expired' ? 'overdue' : 'unpaid'}">${esc(trialInfo.label)}</span>` : ''}
            ${selfTag}
          </div>
          <span class="tag ${a.active ? 'paid' : 'overdue'}">${a.active ? tr('مفعّل', 'Actif', 'Active') : tr('موقوف', 'Suspendu', 'Suspended')}</span>
        </div>
        <div class="mut mt-1">
          <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
          ${t('nav_clients')} ${a.clients} · ${t('nav_invoices')} ${a.invoices} · ${f(+a.collected || 0)} · WA: ${waInfo.admin_enabled ? `${waInfo.monthly_used}/100` : tr('موقوف', 'Off', 'Off')}
        </div>
        ${payReq && a.plan !== 'pro' ? `
          <div class="mro-warn" style="margin-top:8px">
            ${tr('طلب تفعيل Pro', 'Demande Pro', 'Pro request')} (${esc(payReq.method || '')} · ${esc(payReq.amount || '')} · Ref: <bdi dir="ltr">${esc(payReq.ref || '')}</bdi>)
          </div>
        ` : ''}
        <div class="row-start mt-2" style="flex-wrap:wrap">
          <button class="sm ${a.plan === 'pro' ? '' : 'acc'}" onclick="setPlan(${i})">${a.plan === 'pro' ? tr('إرجاع للأساسية', 'Passer Basic', 'Set Basic') : tr('✦ تفعيل PRO', '✦ Activer PRO', '✦ Enable PRO')}</button>
          ${a.plan !== 'pro' ? `
            <button class="sm p" onclick="setAccountTrial(${i},'grant',30)">${tr('شهر مجاني (30 يوماً)', '1 mois gratuit', '1-month free')}</button>
            <button class="sm" onclick="setAccountTrial(${i},'grant',60)">${tr('تمديد شهرين', '+60 jours', '+60 days')}</button>
            ${trialInfo.state !== 'revoked' ? `<button class="sm danger" onclick="setAccountTrial(${i},'revoke')">${tr('إيقاف التجربة', 'Révoquer', 'Revoke')}</button>` : ''}
          ` : ''}
          <button class="sm ${waInfo.admin_enabled ? 'danger' : 'p'}" onclick="toggleAdminWa(${i})">${waInfo.admin_enabled ? tr('إيقاف الوكيل', 'Couper WA', 'Stop WA') : tr('تفعيل الوكيل', 'Activer WA', 'Start WA')}</button>
          <button class="sm" onclick="detail(${i})">${tr('إدارة ومعاينة', 'Détails', 'Details')}</button>
          <button class="sm" onclick="resetForm(${i})">${tr('كلمة سر', 'Mot de passe', 'Password')}</button>
          <button class="sm ${a.active ? 'danger' : 'p'}" onclick="toggle(${i})">${a.active ? tr('إيقاف الحساب', 'Suspendre', 'Suspend') : tr('تفعيل الحساب', 'Activer', 'Activate')}</button>
        </div>
      </div>
    `;
    }).join('') || `<p class="mut">${tr('لا توجد حسابات مطابقة.', 'Aucun compte trouvé.', 'No matching accounts.')}</p>`}
  `;
}

export async function setPlan(i) {
  const a = S.A[i];
  if (!a) return;
  const nextPlan = a.plan === 'pro' ? 'basic' : 'pro';
  try {
    let done = false;
    try {
      const r = await S.db.rpc('admin_set_plan', { w: a.workspace_id, p: nextPlan });
      if (!r.error) done = true;
    } catch (_) {}
    if (!done) {
      ok(await S.db.from('workspaces').update({ plan: nextPlan }).eq('id', a.workspace_id));
    }
    await loadAcc();
    if (document.getElementById('dlg')?.open) detail(i);
    toast(nextPlan === 'pro'
      ? tr(`تم تفعيل باقة PRO لحساب «${a.name}» بنجاح ✦`, `PRO activé pour « ${a.name} » ✦`, `PRO activated for "${a.name}" ✦`)
      : tr(`تم تحويل «${a.name}» إلى الباقة الأساسية`, `« ${a.name} » passé en Basic`, `"${a.name}" switched to Basic`));
  } catch (e) {
    fail(e);
  }
}

export async function toggle(i) {
  const a = S.A[i];
  if (!a) return;
  const nextActive = !a.active;
  try {
    let done = false;
    try {
      const r = await S.db.rpc('admin_set_active', { w: a.workspace_id, a: nextActive });
      if (!r.error) done = true;
    } catch (_) {}
    if (!done) {
      ok(await S.db.from('workspaces').update({ active: nextActive }).eq('id', a.workspace_id));
    }
    await loadAcc();
    if (document.getElementById('dlg')?.open) detail(i);
    toast(nextActive
      ? tr(`تم تفعيل حساب «${a.name}» ✓`, `Compte « ${a.name} » activé ✓`, `"${a.name}" activated ✓`)
      : tr(`تم إيقاف حساب «${a.name}»`, `Compte « ${a.name} » suspendu`, `"${a.name}" suspended`));
  } catch (e) {
    fail(e);
  }
}

export async function detail(i) {
  const a = S.A[i];
  if (!a) return;
  const trialInfo = calcAccTrial(a);
  const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0 };
  const phone = a.transfer_accounts?.phone || '';
  try {
    let d = { clients: [], invoices: [], services: [], payments: [] };
    try {
      d = ok(await S.db.rpc('admin_account_detail', { w: a.workspace_id })) || d;
    } catch (_) {}

    open_(`
      <h2>${tr('إدارة حساب', 'Compte', 'Account')}: ${esc(a.name)}</h2>
      <div class="mut" style="margin-bottom:10px">
        <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
        ${tr('الباقة', 'Forfait', 'Plan')}: <strong>${a.plan === 'pro' ? 'PRO ✦' : `Basic (${esc(trialInfo.label)})`}</strong> · ${t('status_lbl')}: <strong>${a.active ? tr('مفعّل', 'Actif', 'Active') : tr('موقوف', 'Suspendu', 'Suspended')}</strong>
      </div>

      <div class="card" style="background:var(--surface-2);padding:12px;margin-bottom:12px">
        <strong style="display:block;margin-bottom:8px">${tr('التحكم السريع بالحساب', 'Actions rapides', 'Quick Controls')}</strong>
        <div class="row-start" style="flex-wrap:wrap;gap:6px">
          <button class="sm ${a.plan === 'pro' ? '' : 'acc'}" onclick="setPlan(${i})">${a.plan === 'pro' ? tr('تحويل للأساسية', 'Passer Basic', 'Set Basic') : tr('✦ تفعيل باقة PRO', '✦ Activer PRO', '✦ Activate PRO')}</button>
          ${a.plan !== 'pro' ? `
            <button class="sm p" onclick="setAccountTrial(${i},'grant',30)">${tr('تفعيل شهر مجاني (30 يوماً)', '1 mois gratuit', '1-month free')}</button>
            <button class="sm" onclick="setAccountTrial(${i},'grant',60)">${tr('تمديد شهرين', '+60 jours', '+60 days')}</button>
            <button class="sm danger" onclick="setAccountTrial(${i},'revoke')">${tr('إيقاف التجربة', 'Révoquer', 'Revoke')}</button>
          ` : ''}
          <button class="sm ${waInfo.admin_enabled ? 'danger' : 'p'}" onclick="toggleAdminWa(${i})">${waInfo.admin_enabled ? tr('إيقاف وكيل واتساب', 'Couper WA', 'Stop WA') : tr('تفعيل وكيل واتساب', 'Activer WA', 'Start WA')}</button>
          <button class="sm" onclick="renameAccountForm(${i})">${tr('تعديل الاسم', 'Renommer', 'Rename')}</button>
          <button class="sm" onclick="linkForm(${i})">${tr('إرسال رابط دخول', 'Lien de connexion', 'Send login link')}</button>
          <button class="sm" onclick="resetForm(${i})">${t('change_pass')}</button>
          <button class="sm ${a.active ? 'danger' : 'p'}" onclick="toggle(${i})">${a.active ? tr('إيقاف الحساب', 'Suspendre', 'Suspend') : tr('تفعيل الحساب', 'Activer', 'Activate')}</button>
        </div>
      </div>

      <h3>${t('nav_clients')} (${(d.clients || []).length})</h3>
      <table>${(d.clients || []).map(c => `<tr><td>${esc(c.name)}</td><td><bdi>${esc(c.whatsapp || '')}</bdi></td></tr>`).join('') || `<tr><td>—</td></tr>`}</table>
      <h3>${t('nav_invoices')} (${(d.invoices || []).length})</h3>
      <table>${(d.invoices || []).map(v => `<tr><td>${esc(v.number)} · ${esc(v.client)}<div class="mut">${esc(statusLabel(v.status))}</div></td><td>${f(+v.total)}<div class="mut">${t('remaining_lbl')} ${f(+v.remaining)}</div></td></tr>`).join('') || `<tr><td>—</td></tr>`}</table>
      <h3>${t('nav_products')} (${(d.services || []).length})</h3>
      <table>${(d.services || []).map(x => `<tr><td>${esc(x.name)}</td><td>${f(+x.price)}</td></tr>`).join('') || `<tr><td>—</td></tr>`}</table>
      <h3>${tr('الدفعات', 'Paiements', 'Payments')} (${(d.payments || []).length})</h3>
      <table>${(d.payments || []).map(x => `<tr><td>${esc(x.number)} · ${x.date}</td><td>${f(+x.amount)}</td></tr>`).join('') || `<tr><td>—</td></tr>`}</table>
    `);
  } catch (e) { fail(e); }
}

function pwBlock() {
  return `<label>${tr('كلمة السر (6 أحرف أو أرقام على الأقل)', 'Mot de passe (min. 6 caractères)', 'Password (min. 6 chars)')}${pwInput({ name: 'password', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><p id="err" class="overdue"></p>`;
}

export function accForm() {
  open_(`<h2>${tr('حساب عميل جديد', 'Nouveau compte client', 'New Client Account')}</h2><form onsubmit="adminCall(event,{action:'create'})"><label>${t('shop_name_lbl')}<input name="name" required></label><label>${t('phone_lbl')}<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required></label><label>${tr('البريد الإلكتروني (اختياري)', 'E-mail (optionnel)', 'Email (optional)')}<input name="email" type="email" dir="ltr" placeholder="${esc(tr('اختياري', 'Optionnel', 'Optional'))}"></label>${pwBlock()}<button class="p">${tr('إنشاء الحساب', 'Créer le compte', 'Create Account')}</button></form>`);
}

function normAdminWa(raw) {
  const ascii = String(raw || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  let d = ascii.replace(/\D/g, '').replace(/^00+/, '');
  if (d.length === 8) d = '222' + d;
  return d;
}

export function resetForm(i) {
  const a = S.A[i];
  const phone = a?.transfer_accounts?.phone || '';
  const safeEmail = a?.email && String(a.email).includes('@') ? a.email : '';
  open_(`<h2>${tr('كلمة سر جديدة', 'Nouveau mot de passe', 'New Password')}: ${esc(a.name)}</h2><form onsubmit="adminCall(event,{action:'password',workspace_id:'${a.workspace_id || ''}',user_id:'${a.user_id || ''}',email:'${esc(safeEmail)}'})"><label>${t('phone_lbl')}<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩ ]{8,16}" value="${esc(phone)}" required></label>${pwBlock()}<button class="p">${tr('حفظ وإرسال عبر واتساب', 'Enregistrer & envoyer WhatsApp', 'Save & send via WhatsApp')}</button></form>`);
}

export async function invite(email, waNumStr, password, opts = {}) {
  const n = normAdminWa(waNumStr);
  const link = SITE_URL;
  const isReset = Boolean(opts.isReset);

  // When changing password or creating an account with a password:
  // Send a clean, direct WhatsApp message with Render link + account number + password (no GitHub URL, no hidden password).
  if (password) {
    const msg = isReset
      ? tr(
          `السلام عليكم، تم تغيير كلمة سر حسابك في رواج.\nرابط الدخول: ${link}\nرقم الحساب (واتساب): +${n}\nكلمة السر الجديدة: ${password}`,
          `Bonjour, le mot de passe de votre compte Rawaj a été mis à jour.\nLien de connexion : ${link}\nNuméro du compte (WhatsApp) : +${n}\nNouveau mot de passe : ${password}`,
          `Hello, your Rawaj account password has been updated.\nLogin link: ${link}\nAccount number (WhatsApp): +${n}\nNew password: ${password}`
        )
      : tr(
          `السلام عليكم، حسابك في رواج جاهز.\nرابط الدخول: ${link}\nرقم الحساب (واتساب): +${n}\nكلمة السر: ${password}`,
          `Bonjour, votre compte Rawaj est prêt.\nLien de connexion : ${link}\nNuméro du compte (WhatsApp) : +${n}\nMot de passe : ${password}`,
          `Hello, your Rawaj account is ready.\nLogin link: ${link}\nAccount number (WhatsApp): +${n}\nPassword: ${password}`
        );
    return open_(`
      <p class="paid">${isReset ? tr('تم تحديث كلمة السر ✓ جاهز للإرسال عبر واتساب.', 'Mot de passe mis à jour ✓ Prêt à envoyer.', 'Password updated ✓ Ready to send.') : tr('تم إنشاء الحساب ✓ جاهز للإرسال عبر واتساب.', 'Compte créé ✓ Prêt à envoyer.', 'Account created ✓ Ready to send.')}</p>
      <pre class="card" style="background:var(--surface-2);padding:10px 12px;white-space:pre-wrap;font-family:inherit;font-size:13.5px;margin:8px 0">${esc(msg)}</pre>
      <p><a class="btn p" style="width:100%;justify-content:center" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg)}">${tr('إرسال عبر واتساب', 'Envoyer par WhatsApp', 'Send via WhatsApp')}</a></p>
    `);
  }

  // Direct one-time login link flow (from "إرسال رابط دخول")
  const targetEmail = email && String(email).includes('@') ? String(email).trim().toLowerCase() : (n ? `wa${n}@rawaj.app` : '');
  const r = await S.db.functions.invoke('admin-users', { body: { action: 'link', email: targetEmail, wa: n } });
  if (r.error || r.data?.error) {
    const msg0 = tr(
      `السلام عليكم، حسابك في رواج جاهز.\nرابط الدخول: ${link}\nرقم الحساب (واتساب): +${n}`,
      `Bonjour, votre compte Rawaj est prêt.\nLien de connexion : ${link}\nNuméro du compte (WhatsApp) : +${n}`,
      `Hello, your Rawaj account is ready.\nLogin link: ${link}\nAccount number (WhatsApp): +${n}`
    );
    return open_(`<p class="overdue">${tr('تعذّر إنشاء الرابط المباشر. ستحوي الرسالة رابط الدخول ورقم الحساب.', 'Lien direct indisponible.', 'Direct link unavailable.')}</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg0)}">${tr('إرسال عبر واتساب', 'Envoyer par WhatsApp', 'Send via WhatsApp')}</a></p>`);
  }
  const tok = r.data && r.data.token;
  const msg = tr(
    `السلام عليكم، حسابك في رواج جاهز.` + (tok ? `\nادخل مباشرة:\n${link}#t=${tok}\n` : '') + `\nرابط الدخول في أي وقت: ${link}\nرقم الحساب (واتساب): +${n}`,
    `Bonjour, votre compte Rawaj est prêt.` + (tok ? `\nAccès direct :\n${link}#t=${tok}\n` : '') + `\nLien : ${link}\nNuméro du compte (WhatsApp) : +${n}`,
    `Hello, your Rawaj account is ready.` + (tok ? `\nDirect login:\n${link}#t=${tok}\n` : '') + `\nLink: ${link}\nAccount number (WhatsApp): +${n}`
  );
  open_(`<p class="paid">${tr('جاهز للإرسال.', 'Prêt à envoyer.', 'Ready to send.')}</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg)}">${tr('إرسال عبر واتساب', 'Envoyer par WhatsApp', 'Send via WhatsApp')}</a></p>`);
}

export function linkForm(i) {
  const a = S.A[i];
  const phone = a?.transfer_accounts?.phone || '';
  open_(`<h2>${tr('إرسال رابط دخول', 'Envoyer lien de connexion', 'Send Login Link')}: ${esc(a.name)}</h2><form onsubmit="event.preventDefault();invite(S.A[${i}].email,this.wa.value)"><label>${t('phone_lbl')}<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩ ]{8,16}" value="${esc(phone)}" required></label><button class="p">${tr('تجهيز الرابط', 'Préparer le lien', 'Generate link')}</button></form>`);
}

export async function adminCall(e, extra) {
  e.preventDefault();
  if (S.busy) return;
  S.busy = true;
  const form = e.target;
  const box = form.querySelector('#err');
  box.textContent = tr('جارٍ الحفظ…', 'Enregistrement…', 'Saving…');
  try {
    const x = { ...Object.fromEntries(new FormData(form)), ...extra };
    const digits = normAdminWa(x.wa || '');
    if (digits) x.wa = digits;
    if ((!x.email || !String(x.email).includes('@')) && digits) {
      x.email = `wa${digits}@rawaj.app`;
    } else if (x.email) {
      x.email = String(x.email).trim().toLowerCase();
    }
    const r = await S.db.functions.invoke('admin-users', { body: x });
    if (r.error || r.data?.error || r.data?.ok === false) {
      let m = r.data?.error || r.error?.message || tr('تعذر تحديث الحساب', 'Échec de la mise à jour', 'Account update failed');
      try { if (r.error?.context) m = (await r.error.context.json()).error || m; } catch (_) {}
      box.textContent = m;
      return;
    }
    const resolvedEmail = (r.data && r.data.email) ? r.data.email : x.email;
    try {
      await loadAcc();
      await invite(String(resolvedEmail || '').trim(), x.wa, x.password, { isReset: x.action === 'password' });
    } catch (err) {
      box.textContent = tr('تم حفظ التغيير، لكن تعذّر تجهيز الرابط: ', 'Enregistré, erreur lien : ', 'Saved, link error: ') + (err.message || err);
    }
  } finally {
    S.busy = false;
  }
}

export function passForm() {
  open_(`<h2>${t('change_pass')}</h2><form onsubmit="savePass(event)"><label>${tr('كلمة السر الجديدة', 'Nouveau mot de passe', 'New password')}${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><label>${tr('أعد كتابتها', 'Confirmer le mot de passe', 'Confirm password')}${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><p id="err" class="overdue"></p><button class="p">${tr('حفظ', 'Enregistrer', 'Save')}</button></form>`);
}

export async function savePass(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const box = e.target.querySelector('#err');
  if (x.a !== x.b) { box.textContent = tr('الكلمتان غير متطابقتين.', 'Les mots de passe ne correspondent pas.', 'Passwords do not match.'); return; }
  const r = await S.db.auth.updateUser({ password: x.a });
  if (r.error) { box.textContent = r.error.message; return; }
  open_(`<p class="paid">${tr('تم تغيير كلمة السر ✓', 'Mot de passe mis à jour ✓', 'Password updated ✓')}</p>`);
}

export async function logout() {
  if (S.db) await S.db.auth.signOut();
  resetApp();
  window.login();
}
