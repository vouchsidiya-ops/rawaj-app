import { S, isPro, isStarter, hasBusinessTier, run, resetApp, brand, getOwnerName, getLoginWhatsApp, getBrandIdentity, getOwnerInitials, avatarBadgeHTML, BRAND_PRESETS, persistInventoryMeta } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction, clearOfflineWorkspace, mergePreservingLockedTransferKeys } from '../offline.js';
import { esc, f, L, PAYK, payKeyLabel, open_, fail, ok, sum, toast, SITE_URL, APP_VERSION, getApiBase, apiUrl, pwInput, IMG_OK, compressAvatarFile, svgToPngDataUrl } from '../utils.js';
import { t, tr, getLang, statusLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { LIMITS, plansComparisonHTML, requireStarter, requirePro, proTag, bizTag, supportWaLink, SUPPORT_PHONE_DISPLAY, getTrialStatus, getTrialStartIso, TRIAL_DAYS } from '../plans.js';

let PROF_DRAFT = {
  avatar: '',
  avatarFit: 'contain',
  rawFile: null,
  brandColor: '#0B3A46',
  brandAccent: '#F5A623'
};
let RESTORE_DRAFT = null;
let CSV_DRAFT = { kind: 'products', rows: [] };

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
    if (dt) return `\u2066${dt}\u2069`;
  }
  if (isPro() || isStarter()) return tr('مفعّل (بدون تاريخ انتهاء محدد)', 'Actif (sans date limite)', 'Active (no fixed expiry)');
  const trial = getTrialStatus();
  const startIso = getTrialStartIso();
  if (trial.active && trial.started && startIso) {
    const startMs = Date.parse(startIso);
    if (Number.isFinite(startMs)) {
      const days = Number(S.BZ?._trial_days || TRIAL_DAYS) || TRIAL_DAYS;
      const endDate = new Date(startMs + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return `\u2066${endDate}\u2069 (${tr('الشهر المجاني', 'mois gratuit', 'free month')})`;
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
  const bi = getBrandIdentity();
  const trial = getTrialStatus();
  const planName = S.ADM
    ? tr('إدارة رواج (Admin)', 'Admin Rawaj', 'Rawaj Admin')
    : isPro()
      ? tr('الباقة الاحترافية (Pro ✦)', 'Forfait Pro ✦', 'Pro Plan ✦')
      : isStarter()
        ? tr('باقة التاجر (600 أوقية — بدون AI)', 'Forfait Commerçant (600 MRU — sans IA)', 'Merchant Plan (600 MRU — no AI)')
        : (trial.active && trial.started)
          ? tr('الأساسية + شهر Pro مجاني', 'Basic + mois Pro gratuit', 'Basic + Free Pro Month')
          : tr('الباقة الأساسية (مجانية)', 'Forfait Basic (Gratuit)', 'Basic Plan (Free)');
  const expiryLbl = getSubscriptionExpiryLabel();

  return `
    <div class="set-group-title" style="margin-top:2px">${tr('بيانات صاحب المحل والهوية البصرية', 'Profil & identité visuelle', 'Shop Owner Profile & Visual Identity')}</div>
    <div class="card" id="ownerProfileCard" style="margin-top:0;margin-bottom:14px;padding:14px">
      <div class="row" style="margin-bottom:12px;gap:10px">
        <div class="row-start" style="gap:12px;min-width:0;flex:1">
          ${avatarBadgeHTML({ size: 58, radius: '16px', showEditDot: true, clickable: true })}
          <div style="min-width:0;flex:1">
            <strong style="display:block;font-size:15.5px;line-height:1.25">${esc(ownerName || tr('صاحب المحل', 'Propriétaire', 'Shop Owner'))}</strong>
            <span class="mut" style="display:block;font-size:12.5px">${esc(S.BIZ || t('brand'))}</span>
            ${bi.slogan ? `<span class="prof-card-slogan">${esc(bi.slogan)}</span>` : ''}
          </div>
        </div>
        <button type="button" class="sm p" onclick="ownerProfileForm()">${t('btn_edit')}</button>
      </div>
      <div style="display:grid;gap:7px;font-size:13.5px;border-top:1px solid var(--line);padding-top:10px">
        <div class="row">
          <span class="mut">${tr('صورة البروفايل والهوية', 'Photo & identité', 'Profile & identity')}</span>
          ${bi.hasCustomIdentity
            ? `<button type="button" class="link-btn" style="font-size:12.5px;display:inline-flex;align-items:center;gap:6px;text-decoration:none" onclick="ownerProfileForm()">
                 <span class="brand-dot-mini" style="background:${esc(bi.primaryColor)}"></span>
                 <span class="paid">${bi.hasCustomAvatar
                   ? tr('شعار / صورة مفعّلة ✓', 'Logo / photo active ✓', 'Logo / photo active ✓')
                   : tr('هوية مخصّصة مفعّلة ✓', 'Identité active ✓', 'Custom identity active ✓')}</span>
               </button>`
            : `<button type="button" class="link-btn" style="font-size:12.5px" onclick="ownerProfileForm()">+ ${tr('إضافة صورة أو شعار محلك', 'Ajouter photo ou logo', 'Add photo or shop logo')}</button>`
          }
        </div>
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
          <strong class="${hasBusinessTier() ? 'paid' : ''}">${planName}</strong>
        </div>
        <div class="row">
          <span class="mut">${tr('انتهاء الاشتراك', 'Fin d’abonnement', 'Subscription expiry')}</span>
          <strong style="font-size:12.5px">${esc(expiryLbl)}</strong>
        </div>
      </div>
    </div>
  `;
}

function renderProfileAvatarPreview() {
  const prev = document.getElementById('profAvatarPrev');
  const fitRow = document.getElementById('profAvatarFitRow');
  const clearBtn = document.getElementById('profAvatarClearBtn');
  if (!prev) return;
  const fitCls = PROF_DRAFT.avatarFit === 'cover' ? 'fit-cover' : 'fit-contain';
  prev.style.setProperty('--av-ring', PROF_DRAFT.brandAccent || '#F5A623');
  if (PROF_DRAFT.avatar) {
    prev.classList.add('has-img');
    prev.innerHTML = `<img src="${PROF_DRAFT.avatar}" alt="${esc(S.BIZ || t('brand'))}" class="acct-avatar-img ${fitCls}">`;
  } else {
    prev.classList.remove('has-img');
    prev.innerHTML = `<span class="acct-avatar-init" style="background:${esc(PROF_DRAFT.brandColor || '#0B3A46')};font-size:28px">${esc(getOwnerInitials())}</span>`;
  }
  if (fitRow) {
    fitRow.hidden = !PROF_DRAFT.avatar;
    fitRow.querySelectorAll('button[data-fit]').forEach(b => {
      b.classList.toggle('on', b.dataset.fit === PROF_DRAFT.avatarFit);
    });
  }
  if (clearBtn) clearBtn.hidden = !PROF_DRAFT.avatar;
  const swatchBar = document.getElementById('profBrandPreviewStrip');
  if (swatchBar) {
    swatchBar.style.background = PROF_DRAFT.brandColor || '#0B3A46';
    swatchBar.style.borderBottomColor = PROF_DRAFT.brandAccent || '#F5A623';
  }
}

export async function onProfileAvatarPick(input) {
  const file = input?.files?.[0];
  if (!file) return;
  try {
    const res = await compressAvatarFile(file, 'auto', 256);
    PROF_DRAFT.avatar = res.dataUrl;
    PROF_DRAFT.avatarFit = res.fit;
    PROF_DRAFT.rawFile = file;
    renderProfileAvatarPreview();
    toast(tr('تم تجهيز الصورة ✓ اضغط «حفظ البيانات والهوية» للتثبيت', 'Image prête ✓ Cliquez sur Enregistrer', 'Image ready ✓ Tap Save to apply'));
  } catch (err) {
    toast(err?.message || tr('تعذر قراءة الصورة', 'Impossible de lire l’image', 'Could not read image'));
  } finally {
    if (input) input.value = '';
  }
}

export async function setProfileAvatarFit(fit) {
  const nextFit = fit === 'cover' ? 'cover' : 'contain';
  PROF_DRAFT.avatarFit = nextFit;
  if (PROF_DRAFT.rawFile) {
    try {
      const res = await compressAvatarFile(PROF_DRAFT.rawFile, nextFit, 256);
      PROF_DRAFT.avatar = res.dataUrl;
    } catch (_) {}
  }
  renderProfileAvatarPreview();
}

export function clearProfileAvatar() {
  PROF_DRAFT.avatar = '';
  PROF_DRAFT.rawFile = null;
  renderProfileAvatarPreview();
}

export async function useLegacyBrandLogo() {
  if (!S.BR?.logo_svg && !S.BR?.logo_img) return;
  try {
    if (S.BR.logo_img && IMG_OK.test(S.BR.logo_img)) {
      PROF_DRAFT.avatar = S.BR.logo_img;
    } else if (S.BR.logo_svg) {
      PROF_DRAFT.avatar = await svgToPngDataUrl(S.BR.logo_svg, 256);
    }
    PROF_DRAFT.avatarFit = 'contain';
    PROF_DRAFT.rawFile = null;
    renderProfileAvatarPreview();
    toast(tr('تم تحميل شعار الهوية المحفوظ ✓', 'Logo enregistré chargé ✓', 'Saved brand logo loaded ✓'));
  } catch (_) {
    toast(tr('تعذر تحويل الشعار المحفوظ', 'Impossible de charger le logo', 'Could not load saved logo'));
  }
}

export function pickBrandPreset(dk, ac) {
  PROF_DRAFT.brandColor = dk;
  PROF_DRAFT.brandAccent = ac || '#F5A623';
  const picker = document.getElementById('profColorPicker');
  if (picker) picker.value = dk;
  document.querySelectorAll('#profSwatches .swatch-btn').forEach(btn => {
    btn.classList.toggle('on', (btn.dataset.dk || '').toUpperCase() === dk.toUpperCase());
  });
  renderProfileAvatarPreview();
}

export function onCustomBrandColor(val) {
  if (!/^#[0-9a-f]{6}$/i.test(val || '')) return;
  PROF_DRAFT.brandColor = val.toUpperCase();
  PROF_DRAFT.brandAccent = '#F5A623';
  document.querySelectorAll('#profSwatches .swatch-btn').forEach(btn => {
    btn.classList.toggle('on', (btn.dataset.dk || '').toUpperCase() === val.toUpperCase());
  });
  renderProfileAvatarPreview();
}

export function ownerProfileForm() {
  const ownerName = getOwnerName();
  const loginWa = getLoginWhatsApp();
  const bi = getBrandIdentity();
  const langIdx = getLang() === 'fr' ? 1 : getLang() === 'en' ? 2 : 0;

  PROF_DRAFT = {
    avatar: bi.avatar || '',
    avatarFit: bi.avatarFit || 'contain',
    rawFile: null,
    brandColor: bi.primaryColor || '#0B3A46',
    brandAccent: bi.accentColor || '#F5A623'
  };

  const hasLegacySvg = Boolean(!PROF_DRAFT.avatar && (S.BR?.logo_svg || S.BR?.logo_img));

  open_(`
    <h2>${tr('بيانات صاحب المحل والهوية البصرية', 'Profil & identité visuelle', 'Owner Profile & Visual Identity')}</h2>
    <p class="mut">${tr('أضف صورة بروفايل أو شعار محلك ولون هويتك البصرية ليظهر في التطبيق وعلى الفواتير وبطاقة الدفع.', 'Ajoutez votre photo de profil ou le logo et la couleur de votre boutique pour l’application, vos factures et votre carte de paiement.', 'Add a profile photo or your shop logo and brand color to appear across the app, invoices, and payment card.')}</p>

    <div class="prof-id-box">
      <div id="profBrandPreviewStrip" class="prof-id-strip" style="background:${esc(PROF_DRAFT.brandColor)};border-bottom:4px solid ${esc(PROF_DRAFT.brandAccent)}">
        <span>${tr('معاينة الهوية البصرية', 'Aperçu de l’identité visuelle', 'Visual identity preview')}</span>
        <strong>${esc(S.BIZ || t('brand'))}</strong>
      </div>
      <div class="prof-avatar-editor">
        <div id="profAvatarPrev" class="acct-avatar-box ${PROF_DRAFT.avatar ? 'has-img' : ''}" style="width:82px;height:82px;border-radius:20px;--av-ring:${esc(PROF_DRAFT.brandAccent)}">
          ${PROF_DRAFT.avatar
            ? `<img src="${PROF_DRAFT.avatar}" alt="${esc(S.BIZ || t('brand'))}" class="acct-avatar-img ${PROF_DRAFT.avatarFit === 'cover' ? 'fit-cover' : 'fit-contain'}">`
            : `<span class="acct-avatar-init" style="background:${esc(PROF_DRAFT.brandColor)};font-size:28px">${esc(getOwnerInitials())}</span>`
          }
        </div>
        <div style="flex:1;min-width:0">
          <strong style="display:block;font-size:14px;margin-bottom:4px">${tr('صورة البروفايل أو شعار المحل', 'Photo de profil ou logo', 'Profile photo or shop logo')}</strong>
          <div class="mut" style="font-size:12px;margin-bottom:8px">${tr('يدعم PNG وJPG وWebP وSVG (شعارات شفافة أو صورة شخصية)', 'PNG, JPG, WebP ou SVG (logos transparents ou photo)', 'Supports PNG, JPG, WebP & SVG (logos or portrait)')}</div>
          <input type="file" id="profAvatarFile" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*" hidden onchange="onProfileAvatarPick(this)">
          <div class="row-start" style="flex-wrap:wrap;gap:6px">
            <button type="button" class="sm acc" onclick="document.getElementById('profAvatarFile').click()">${tr('اختيار صورة / شعار', 'Choisir image / logo', 'Choose photo / logo')}</button>
            <button type="button" id="profAvatarClearBtn" class="sm" ${PROF_DRAFT.avatar ? '' : 'hidden'} onclick="clearProfileAvatar()">${tr('حذف الصورة', 'Supprimer', 'Remove')}</button>
            ${hasLegacySvg ? `<button type="button" class="sm" onclick="useLegacyBrandLogo()">${tr('استخدام الشعار المحفوظ', 'Utiliser le logo enregistré', 'Use saved logo')}</button>` : ''}
          </div>
        </div>
      </div>

      <div id="profAvatarFitRow" class="seg-tabs" style="margin:10px 0 0" ${PROF_DRAFT.avatar ? '' : 'hidden'}>
        <button type="button" data-fit="contain" class="${PROF_DRAFT.avatarFit === 'contain' ? 'on' : ''}" onclick="setProfileAvatarFit('contain')">${tr('شعار هوية (كامل بدون قص)', 'Logo complet (sans rognage)', 'Brand logo (fit full)')}</button>
        <button type="button" data-fit="cover" class="${PROF_DRAFT.avatarFit === 'cover' ? 'on' : ''}" onclick="setProfileAvatarFit('cover')">${tr('صورة شخصية (ملء الإطار)', 'Photo portrait (remplir)', 'Portrait photo (fill)')}</button>
      </div>
    </div>

    <form onsubmit="saveOwnerProfile(event)">
      <label>${tr('اسم صاحب المحل', 'Nom du propriétaire', 'Owner name')}
        <input name="owner_name" maxlength="80" required placeholder="${esc(tr('مثال: محمد ولد أحمد', 'Ex : Mohamed Ould Ahmed', 'e.g. Mohamed Ould Ahmed'))}" value="${esc(ownerName)}">
      </label>
      <label>${tr('اسم المحل', 'Nom de la boutique', 'Shop name')}
        <input name="shop_name" maxlength="80" required placeholder="${esc(tr('مثال: متجر النور', 'Ex : Boutique Al-Nour', 'e.g. Al-Nour Shop'))}" value="${esc(S.BIZ || '')}">
      </label>
      <label>${tr('عبارة الهوية البصرية / وصف قصير للمحل (اختياري)', 'Slogan / description courte (optionnel)', 'Shop visual identity slogan (optional)')}
        <input name="brand_slogan" maxlength="80" placeholder="${esc(tr('مثال: جودة وأناقة · التوصيل متاح بنواكشوط', 'Ex : Qualité & élégance · Livraison Nouakchott', 'e.g. Quality & elegance · Nouakchott delivery'))}" value="${esc(bi.slogan || '')}">
      </label>

      <div style="margin:10px 0 12px">
        <span style="display:block;font-size:13px;font-weight:700;color:var(--ink);margin-bottom:7px">${tr('لون الهوية البصرية (للفواتير وبطاقة الدفع)', 'Couleur d’identité visuelle (factures & carte)', 'Visual identity color (invoices & payment card)')}</span>
        <div id="profSwatches" class="brand-swatches">
          ${BRAND_PRESETS.map(p => `
            <button type="button" class="swatch-btn ${p.dk.toUpperCase() === PROF_DRAFT.brandColor.toUpperCase() ? 'on' : ''}" data-dk="${p.dk}" style="background:${p.dk}" title="${esc(p.label[langIdx])}" aria-label="${esc(p.label[langIdx])}" onclick="pickBrandPreset('${p.dk}','${p.ac}')">
              <span class="swatch-check" aria-hidden="true">✓</span>
            </button>
          `).join('')}
          <label class="swatch-custom" title="${esc(tr('لون مخصّص', 'Couleur personnalisée', 'Custom color'))}">
            <input type="color" id="profColorPicker" value="${esc(PROF_DRAFT.brandColor)}" oninput="onCustomBrandColor(this.value)">
            <span>+</span>
          </label>
        </div>
      </div>

      <label>${tr('رقم واتساب المحل', 'Numéro WhatsApp de la boutique', 'Shop WhatsApp number')}
        <input name="phone" dir="ltr" inputmode="tel" maxlength="20" placeholder="22246123456" value="${esc(loginWa)}">
      </label>
      <button class="p mt-1" style="width:100%">${tr('حفظ البيانات والهوية ✓', 'Enregistrer le profil et l’identité ✓', 'Save Profile & Identity ✓')}</button>
    </form>
  `);
}

export function saveOwnerProfile(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const cleanOwner = String(x.owner_name || '').trim().slice(0, 80);
  const cleanShop = String(x.shop_name || '').trim().slice(0, 80) || S.BIZ;
  const cleanSlogan = String(x.brand_slogan || '').trim().slice(0, 80);
  const rawPhone = String(x.phone || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/\D/g, '').replace(/^00+/, '');
  const cleanPhone = rawPhone.length === 8 ? '222' + rawPhone : rawPhone;
  const cleanAvatar = IMG_OK.test(PROF_DRAFT.avatar || '') ? PROF_DRAFT.avatar : '';
  const cleanFit = PROF_DRAFT.avatarFit === 'cover' ? 'cover' : 'contain';
  const cleanColor = /^#[0-9a-f]{6}$/i.test(PROF_DRAFT.brandColor || '') ? PROF_DRAFT.brandColor.toUpperCase() : '#0B3A46';
  const cleanAccent = /^#[0-9a-f]{6}$/i.test(PROF_DRAFT.brandAccent || '') ? PROF_DRAFT.brandAccent.toUpperCase() : '#F5A623';

  const nextBz = {
    ...(S.BZ || {}),
    _owner_name: cleanOwner,
    _avatar: cleanAvatar,
    _avatar_fit: cleanFit,
    _brand_slogan: cleanSlogan,
    _brand_color: cleanColor,
    _brand_accent: cleanAccent,
    ...(cleanPhone ? { phone: cleanPhone } : {})
  };

  const offlineMode = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  run(async () => {
    S.BIZ = cleanShop;
    S.BZ = nextBz;
    S.USER = { ...(S.USER || {}), ownerName: cleanOwner, ...(cleanPhone ? { phone: cleanPhone } : {}) };
    if (S.DEMO) {
      brand();
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      enqueueOfflineAction(S.WS, 'update_owner_profile', {
        transferAccounts: nextBz,
        shopName: cleanShop,
        ownerName: cleanOwner,
        phone: cleanPhone
      });
      brand();
      return;
    }
    const { data: freshWs } = await S.db.from('workspaces').select('transfer_accounts').eq('id', S.WS).single();
    const safeTa = mergePreservingLockedTransferKeys(freshWs?.transfer_accounts, nextBz);
    const upd = { transfer_accounts: safeTa };
    if (!S.ADM && cleanShop) upd.name = cleanShop;
    ok(await S.db.from('workspaces').update(upd).eq('id', S.WS));
    S.BZ = safeTa;
    try {
      await S.db.auth.updateUser({
        data: { owner_name: cleanOwner, shop_name: cleanShop, ...(cleanPhone ? { whatsapp: cleanPhone } : {}) }
      });
    } catch (_) {}
    brand();
  }, offlineMode
    ? tr('تم حفظ بيانات صاحب المحل بدون إنترنت وستُزامَن تلقائيًا ✓', 'Profil enregistré hors ligne (sync auto) ✓', 'Profile saved offline (auto-sync ready) ✓')
    : tr('تم حفظ بيانات صاحب المحل والهوية البصرية ✓', 'Profil et identité enregistrés ✓', 'Profile & visual identity saved ✓'));
}

export function siteLinkModal() {
  const url = SITE_URL;
  open_(`
    <h2>${t('brand')}</h2>
    <p class="mut">${t('slogan')}</p>
    <div class="row mt-1" style="background:var(--surface-2);padding:10px 12px;border-radius:12px">
      <a href="${esc(url)}" target="_blank" rel="noopener" class="pri-val" style="font-weight:800;text-decoration:none;flex:1">${t('brand')} — <bdi dir="ltr" style="font-weight:600;font-size:13px">${esc(url)}</bdi></a>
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
  const planBadge = S.ADM ? 'Admin' : isPro() ? 'PRO' : isStarter() ? tr('التاجر 600', 'Starter 600', 'Starter 600') : 'Basic';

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
      ${setRow('bolt', t('quick_pos'), 'quickPOS()', hasBusinessTier() ? '' : bizTag(), 'acc')}
      ${setRow('card', t('pay_card'), 'paymentCardModal()')}
      ${setRow('sparkles', t('nav_assistant'), 'go(5)', isPro() ? '' : proTag())}
      ${setRow('whatsapp', t('nav_whatsapp'), 'go(8)', isPro() ? '' : proTag(), 'ok')}
      ${setRow('chart', t('nav_reports'), 'go(7)', hasBusinessTier() ? '' : bizTag())}
    </div>

    <div class="set-group-title">${t('set_grp_account')}</div>
    <div class="set-group">
      ${setRow('store', t('shop_info'), 'bizForm()')}
      ${setRow('star', t('plans_lbl'), 'plans()', `<span class="${isPro() ? 'pro-pill' : isStarter() ? 'starter-pill' : 'mut'}">${planBadge}</span>`, 'acc')}
      ${setRow('headset', t('contact_support'), "window.open(supportWaLink(),'_blank','noopener')", `<bdi dir="ltr">${SUPPORT_PHONE_DISPLAY}</bdi>`, 'ok')}
      ${setRow('backup', tr('النسخ الاحتياطي والاستيراد (JSON / Excel)', 'Sauvegarde & Import (JSON / Excel)', 'Backup & Import (JSON / Excel)'), 'backupHubModal()', `<span class="tag paid">${tr('مجاني', 'Gratuit', 'Free')}</span>`)}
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
  const safeAccounts = Object.fromEntries(
    Object.entries(S.BZ || {}).filter(([k]) => !String(k).startsWith('_'))
  );
  const data = {
    version: APP_VERSION,
    exported_at: new Date().toISOString(),
    business: S.BIZ,
    transfer_accounts: safeAccounts,
    clients: S.C,
    services: S.P,
    invoices: S.V,
    expenses: S.EX,
    stock_invoices: S.STOCK_INVS || []
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `rawaj-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  toast(tr('تم تنزيل النسخة الاحتياطية الكاملة (JSON) ✓', 'Sauvegarde JSON complète téléchargée ✓', 'Full JSON backup downloaded ✓'));
}

export function parseCsvRows(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = (text.split('\n').find(l => l.trim()) || '');
  const sep = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === sep) {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n') {
      row.push(cur.trim());
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
}

function renderBackupHubBody() {
  const restorePreview = RESTORE_DRAFT ? `
    <div class="card mt-1" style="background:var(--surface-2);padding:10px 12px;font-size:13px">
      <strong>${tr('معاينة النسخة الجاهزة للاستعادة:', 'Aperçu de la sauvegarde :', 'Backup ready to restore:')}</strong>
      <div class="mut mt-1">
        ${t('nav_clients')}: <strong>${RESTORE_DRAFT.clients.length}</strong> ·
        ${t('nav_products')}: <strong>${RESTORE_DRAFT.services.length}</strong> ·
        ${tr('فواتير البضاعة', 'Achats stock', 'Stock invoices')}: <strong>${RESTORE_DRAFT.stock_invoices.length}</strong> ·
        ${tr('المصروفات', 'Dépenses', 'Expenses')}: <strong>${RESTORE_DRAFT.expenses.length}</strong>
      </div>
      <div class="mut" style="font-size:12px;margin-top:4px">${tr('تُدمج السجلات الجديدة فقط بأمان دون حذف بياناتك الحالية أو تكرارها.', 'Fusionne uniquement les éléments manquants sans rien supprimer ni dupliquer.', 'Safely merges missing items without deleting or duplicating existing records.')}</div>
      <button type="button" class="acc mt-1" style="width:100%" onclick="applyBackupRestore()">${tr('تأكيد استعادة البيانات الآن ✓', 'Confirmer la restauration ✓', 'Confirm restore now ✓')}</button>
    </div>
  ` : '';

  const csvPreview = CSV_DRAFT.rows.length ? `
    <div class="card mt-1" style="background:var(--surface-2);padding:10px 12px;font-size:12.5px">
      <strong>${tr(`تمت قراءة ${CSV_DRAFT.rows.length} صف جاهز للاستيراد`, `${CSV_DRAFT.rows.length} lignes prêtes à importer`, `${CSV_DRAFT.rows.length} rows ready to import`)}</strong>
      <div class="mut" style="margin-top:4px">
        ${CSV_DRAFT.rows.slice(0, 4).map(r => `• ${esc(r.name)}${CSV_DRAFT.kind === 'products' ? ` — ${f(r.price)} (${tr('الكمية', 'Qté', 'Qty')}: ${r.qty})${r.barcode ? ` · ${esc(r.barcode)}` : ''}` : (r.whatsapp ? ` · ${esc(r.whatsapp)}` : '')}`).join('<br>')}
        ${CSV_DRAFT.rows.length > 4 ? `<br>… +${CSV_DRAFT.rows.length - 4}` : ''}
      </div>
      <button type="button" class="p mt-1" style="width:100%" onclick="applyCsvImport()">${tr('استيراد القائمة الآن ✓', 'Importer maintenant ✓', 'Import list now ✓')}</button>
    </div>
  ` : '';

  return `
    <h2>🛡️ ${tr('بياناتك ملكك 100% — نسخ احتياطي واستيراد', 'Vos données à 100 % — Sauvegarde & Import', 'Your Data 100% — Backup & Import')}</h2>
    <p class="mut" style="margin-top:0">${tr('تصدير واستعادة مجانًا في كل الباقات (بما فيها المجانية). نصيحة: نزّل نسخة كل جمعة واحفظها في واتسابك.', 'Gratuit sur tous les forfaits. Astuce : téléchargez une sauvegarde chaque vendredi.', 'Free on every plan. Tip: download a Friday backup and keep it in your WhatsApp.')}</p>

    <div class="card" style="padding:12px">
      <strong style="display:block;margin-bottom:8px">1) ${tr('تصدير فوري (مجاني لكل الباقات)', 'Export instantané (gratuit)', 'Instant export (free)')}</strong>
      <div class="grid" style="margin-top:0;gap:8px">
        <button type="button" class="p sm" onclick="exportBackup()">${tr('نسخة كاملة (JSON)', 'Sauvegarde (JSON)', 'Full Backup (JSON)')}</button>
        <button type="button" class="sm" onclick="csvInvoices()">${tr('الفواتير (Excel CSV)', 'Factures (Excel)', 'Invoices (Excel)')}</button>
        <button type="button" class="sm" onclick="csvExpenses()" style="grid-column:1/-1">${tr('المصروفات (Excel CSV)', 'Dépenses (Excel)', 'Expenses (Excel)')}</button>
      </div>
    </div>

    <div class="card mt-2" style="padding:12px">
      <strong style="display:block;margin-bottom:6px">2) ${tr('استعادة نسخة احتياطية (JSON Restore)', 'Restaurer une sauvegarde (JSON)', 'Restore Backup (JSON)')}</strong>
      <input type="file" accept=".json,application/json" onchange="onBackupFilePick(event)" style="width:100%">
      ${restorePreview}
    </div>

    <div class="card mt-2" style="padding:12px">
      <strong style="display:block;margin-bottom:6px">3) ${tr('استيراد جماعي من Excel / CSV (من برنامج آخر)', 'Import massif Excel / CSV', 'Bulk Import from Excel / CSV')}</strong>
      <div class="seg-tabs" style="margin:6px 0 8px">
        <button type="button" class="${CSV_DRAFT.kind === 'products' ? 'on' : ''}" onclick="setCsvImportKind('products')">${t('nav_products')}</button>
        <button type="button" class="${CSV_DRAFT.kind === 'clients' ? 'on' : ''}" onclick="setCsvImportKind('clients')">${t('nav_clients')}</button>
      </div>
      <div class="mut" style="font-size:12px;margin-bottom:6px">
        ${CSV_DRAFT.kind === 'products'
          ? tr('الأعمدة المدعومة: الاسم، سعر البيع، التكلفة، الكمية، التصنيف، الباركود (بفاصلة , أو ;)', 'Colonnes : Nom, Prix, Coût, Quantité, Catégorie, Code-barres (, ou ;)', 'Columns: Name, Price, Cost, Qty, Category, Barcode (, or ;)')
          : tr('الأعمدة المدعومة: الاسم، رقم واتساب، النشاط، ملاحظات (بفاصلة , أو ;)', 'Colonnes : Nom, WhatsApp/Téléphone, Activité, Notes (, ou ;)', 'Columns: Name, WhatsApp/Phone, Business, Notes (, or ;)')}
      </div>
      <input type="file" accept=".csv,text/csv,text/plain" onchange="onCsvImportPick(event)" style="width:100%">
      ${csvPreview}
    </div>
  `;
}

export function backupHubModal() {
  RESTORE_DRAFT = null;
  CSV_DRAFT = { kind: 'products', rows: [] };
  open_(renderBackupHubBody());
}

export function setCsvImportKind(kind) {
  CSV_DRAFT = { kind: kind === 'clients' ? 'clients' : 'products', rows: [] };
  open_(renderBackupHubBody());
}

export function onBackupFilePick(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || '{}'));
      if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.clients) && !Array.isArray(parsed.services))) {
        throw new Error(tr('ملف النسخة الاحتياطية غير صالح.', 'Fichier de sauvegarde invalide.', 'Invalid backup JSON file.'));
      }
      RESTORE_DRAFT = {
        clients: Array.isArray(parsed.clients) ? parsed.clients : [],
        services: Array.isArray(parsed.services) ? parsed.services : [],
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
        stock_invoices: Array.isArray(parsed.stock_invoices) ? parsed.stock_invoices : [],
        transfer_accounts: parsed.transfer_accounts && typeof parsed.transfer_accounts === 'object' ? parsed.transfer_accounts : {}
      };
      open_(renderBackupHubBody());
    } catch (err) {
      toast(err.message || tr('تعذّر قراءة ملف JSON', 'Impossible de lire le fichier JSON', 'Could not parse JSON file'));
    }
  };
  reader.readAsText(file);
}

export function applyBackupRestore() {
  const d = RESTORE_DRAFT;
  if (!d) return;
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('الاستعادة الكاملة تتطلب اتصالًا بالإنترنت للمزامنة الآمنة.', 'La restauration complète nécessite Internet.', 'Full restore requires internet.'));
  }
  run(async () => {
    const existingClients = new Set(S.C.map(c => String(c[0] || '').trim().toLowerCase()));
    const existingProds = new Set(S.P.map(p => String(p.name || '').trim().toLowerCase()));
    let addedC = 0;
    let addedP = 0;

    for (const c of d.clients) {
      const name = String(Array.isArray(c) ? c[0] : c?.name || '').trim().slice(0, 80);
      if (!name || existingClients.has(name.toLowerCase())) continue;
      if (!hasBusinessTier() && S.C.length + addedC >= LIMITS.clients) break;
      const waVal = String(Array.isArray(c) ? c[1] : c?.whatsapp || '').trim();
      const bizVal = String(Array.isArray(c) ? c[2] : c?.business || '').trim();
      const noteVal = String(Array.isArray(c) ? c[3] : c?.notes || '').trim();
      existingClients.add(name.toLowerCase());
      if (S.DEMO) {
        S.C.push([name, waVal, bizVal, noteVal, makeTempId('c')]);
      } else {
        ok(await S.db.from('clients').insert({ workspace_id: S.WS, name, whatsapp: waVal, business: bizVal, notes: noteVal }));
      }
      addedC++;
    }

    for (const p of d.services) {
      const name = String(p?.name || '').trim().slice(0, 80);
      if (!name || existingProds.has(name.toLowerCase())) continue;
      if (!hasBusinessTier() && S.P.length + addedP >= LIMITS.services) break;
      const price = Math.max(0, Number(p?.price ?? p?.default_price ?? 0));
      const cat = String(p?.cat ?? p?.category ?? 'منتجات').trim().slice(0, 40);
      const extra = {
        cost: Math.max(0, Number(p?.cost) || 0),
        qty: Math.max(0, Math.round(Number(p?.qty) || 0)),
        minQty: Math.max(0, Math.round(Number(p?.minQty ?? 3) || 0)),
        soldQty: Math.max(0, Math.round(Number(p?.soldQty) || 0)),
        photo: typeof p?.photo === 'string' && p.photo.length <= 95000 ? p.photo : '',
        barcode: String(p?.barcode || '').trim().slice(0, 64)
      };
      existingProds.add(name.toLowerCase());
      if (S.DEMO) {
        S.P.push({ id: makeTempId('p'), name, price, cat, ...extra, url: '', cycle: 'campaign', status: 'available', client: '', end: '' });
      } else {
        const res = ok(await S.db.from('services_or_pages').insert({ workspace_id: S.WS, name, default_price: price, category: cat, cycle: 'campaign', status: 'available' }).select('id').single());
        S.P.push({ id: res?.id || makeTempId('p'), name, price, cat, ...extra, url: '', cycle: 'campaign', status: 'available', client: '', end: '' });
      }
      addedP++;
    }

    if (d.stock_invoices.length) {
      const seenStk = new Set((S.STOCK_INVS || []).map(x => x.number));
      S.STOCK_INVS = [...(S.STOCK_INVS || []), ...d.stock_invoices.filter(x => x?.number && !seenStk.has(x.number))].slice(-40);
    }

    const safeIncomingTa = Object.fromEntries(
      Object.entries(d.transfer_accounts || {}).filter(([k]) => !String(k).startsWith('_'))
    );
    if (Object.keys(safeIncomingTa).length) {
      S.BZ = { ...(S.BZ || {}), ...safeIncomingTa };
    }
    await persistInventoryMeta();
    RESTORE_DRAFT = null;
  }, tr('تمت استعادة النسخة الاحتياطية بنجاح ✓', 'Sauvegarde restaurée avec succès ✓', 'Backup restored successfully ✓'));
}

export function onCsvImportPick(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const rawRows = parseCsvRows(String(reader.result || ''));
    if (!rawRows.length) return toast(tr('الملف فارغ.', 'Fichier vide.', 'File is empty.'));
    const hdr = rawRows[0].map(h => h.toLowerCase());
    const hasHeader = hdr.some(h => /name|nom|اسم|produit|منتج|prix|price|سعر|phone|tel|واتساب|هاتف|client|زبون/.test(h));
    const dataRows = hasHeader ? rawRows.slice(1) : rawRows;
    const findCol = (re, fallbackIdx) => {
      if (!hasHeader) return fallbackIdx;
      const idx = hdr.findIndex(h => re.test(h));
      return idx >= 0 ? idx : fallbackIdx;
    };

    const parsed = [];
    if (CSV_DRAFT.kind === 'products') {
      const iName = findCol(/name|nom|اسم|منتج|produit|article|designation/, 0);
      const iPrice = findCol(/sell|vente|prix|price|بيع|سعر(?!.*صافي|.*شراء|.*تكلف)/, 1);
      const iCost = findCol(/cost|achat|co[uû]t|صافي|تكلف|شراء/, 2);
      const iQty = findCol(/qty|quant|stock|كمي|مخزون/, 3);
      const iCat = findCol(/cat|تصنيف|فئة|famille/, 4);
      const iBar = findCol(/bar|code|sku|باركود|رمز/, 5);
      for (const r of dataRows) {
        const name = String(r[iName] || '').trim().slice(0, 80);
        if (!name) continue;
        const cleanNum = v => Number(String(v || '0').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[^\d.]/g, '')) || 0;
        parsed.push({
          name,
          price: Math.max(0, cleanNum(r[iPrice])),
          cost: Math.max(0, cleanNum(r[iCost])),
          qty: Math.max(0, Math.round(cleanNum(r[iQty] ?? 1))),
          cat: String(r[iCat] || '').trim().slice(0, 40),
          barcode: String(r[iBar] || '').trim().slice(0, 64)
        });
      }
    } else {
      const iName = findCol(/name|nom|اسم|زبون|client/, 0);
      const iPhone = findCol(/phone|tel|wa|whats|واتساب|هاتف|رقم/, 1);
      const iBiz = findCol(/biz|business|shop|soci|محل|نشاط|شركة/, 2);
      const iNotes = findCol(/note|remarque|ملاحظ/, 3);
      for (const r of dataRows) {
        const name = String(r[iName] || '').trim().slice(0, 80);
        if (!name) continue;
        parsed.push({
          name,
          whatsapp: String(r[iPhone] || '').trim().slice(0, 24),
          business: String(r[iBiz] || '').trim().slice(0, 60),
          notes: String(r[iNotes] || '').trim().slice(0, 120)
        });
      }
    }
    CSV_DRAFT = { kind: CSV_DRAFT.kind, rows: parsed.slice(0, 250) };
    open_(renderBackupHubBody());
  };
  reader.readAsText(file);
}

export function applyCsvImport() {
  const { kind, rows } = CSV_DRAFT;
  if (!rows.length) return;
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('الاستيراد الجماعي يتطلب اتصالًا بالإنترنت.', 'L’import massif nécessite Internet.', 'Bulk import requires internet.'));
  }
  run(async () => {
    if (kind === 'products') {
      const seen = new Set(S.P.map(p => String(p.name || '').trim().toLowerCase()));
      let added = 0;
      for (const item of rows) {
        if (seen.has(item.name.toLowerCase())) continue;
        if (!hasBusinessTier() && S.P.length + added >= LIMITS.services) break;
        seen.add(item.name.toLowerCase());
        const extra = { cost: item.cost, qty: item.qty, minQty: 3, soldQty: 0, photo: '', barcode: item.barcode };
        if (S.DEMO) {
          S.P.push({ id: makeTempId('p'), name: item.name, price: item.price, cat: item.cat, ...extra, url: '', cycle: 'campaign', status: 'available', client: '', end: '' });
        } else {
          const res = ok(await S.db.from('services_or_pages').insert({ workspace_id: S.WS, name: item.name, default_price: item.price, category: item.cat || 'منتجات', cycle: 'campaign', status: 'available' }).select('id').single());
          S.P.push({ id: res?.id || makeTempId('p'), name: item.name, price: item.price, cat: item.cat, ...extra, url: '', cycle: 'campaign', status: 'available', client: '', end: '' });
        }
        added++;
      }
      if (added > 0) await persistInventoryMeta();
    } else {
      const seen = new Set(S.C.map(c => String(c[0] || '').trim().toLowerCase()));
      let added = 0;
      for (const item of rows) {
        if (seen.has(item.name.toLowerCase())) continue;
        if (!hasBusinessTier() && S.C.length + added >= LIMITS.clients) break;
        seen.add(item.name.toLowerCase());
        if (S.DEMO) {
          S.C.push([item.name, item.whatsapp, item.business, item.notes, makeTempId('c')]);
        } else {
          ok(await S.db.from('clients').insert({ workspace_id: S.WS, name: item.name, whatsapp: item.whatsapp, business: item.business, notes: item.notes }));
        }
        added++;
      }
    }
    CSV_DRAFT = { kind, rows: [] };
  }, tr('تم استيراد القائمة بنجاح ✓', 'Liste importée avec succès ✓', 'List imported successfully ✓'));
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
      <details class="extra-opts mt-1" ${(S.BZ?.nif || S.BZ?.rc) ? 'open' : ''}>
        <summary>${tr('بيانات رسمية اختيارية على الفاتورة (NIF / RC)', 'Infos légales optionnelles (NIF / RC)', 'Optional legal IDs on invoices (NIF / RC)')}</summary>
        <div class="grid" style="margin-top:8px">
          <label style="margin:0">${tr('الرقم الضريبي (NIF)', 'NIF (Fiscal)', 'Tax ID (NIF)')}
            <input name="nif" dir="ltr" maxlength="40" placeholder="00123456" value="${esc(S.BZ?.nif || '')}">
          </label>
          <label style="margin:0">${tr('السجل التجاري (RC)', 'Registre (RC)', 'Commercial Reg (RC)')}
            <input name="rc" dir="ltr" maxlength="40" placeholder="RC 12345" value="${esc(S.BZ?.rc || '')}">
          </label>
        </div>
      </details>
      <button class="p mt-2" style="width:100%">${tr('حفظ', 'Enregistrer', 'Save')}</button>
    </form>
  `);
}

export function saveBiz(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  x.nif = String(x.nif || '').trim().slice(0, 40);
  x.rc = String(x.rc || '').trim().slice(0, 40);
  for (const [k, v] of Object.entries(S.BZ || {})) {
    if (k.startsWith('_')) x[k] = v;
  }
  const offlineMode = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  run(async () => {
    if (S.DEMO) {
      S.BZ = x;
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      S.BZ = x;
      enqueueOfflineAction(S.WS, 'update_biz', { transferAccounts: x });
      return;
    }
    const { data: freshWs } = await S.db.from('workspaces').select('transfer_accounts').eq('id', S.WS).single();
    const safeTa = mergePreservingLockedTransferKeys(freshWs?.transfer_accounts, x);
    ok(await S.db.from('workspaces').update({ transfer_accounts: safeTa }).eq('id', S.WS));
    S.BZ = safeTa;
  }, offlineMode ? tr('تم حفظ حسابات الدفع بدون إنترنت وستُزامَن تلقائيًا ✓', 'Comptes enregistrés hors ligne (sync auto) ✓', 'Payment accounts saved offline (auto-sync ready) ✓') : null);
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

function accTier(a) {
  if (a?.plan === 'pro') return 'pro';
  if (a?.plan === 'starter' || a?.transfer_accounts?._plan_tier === 'starter') return 'starter';
  return 'basic';
}

export function accounts() {
  const q = (S.accSearch || '').trim().toLowerCase();
  const flt = S.accFilter || 'all';

  const enriched = S.A.map((a, i) => ({
    a,
    i,
    tier: accTier(a),
    trialInfo: calcAccTrial(a),
    isNew: isNewSignup(a),
    phone: a.transfer_accounts?.phone || ''
  }));

  const list = enriched.filter(({ a, tier, trialInfo, isNew, phone }) => {
    const matchQ = !q ||
      String(a.name || '').toLowerCase().includes(q) ||
      String(a.email || '').toLowerCase().includes(q) ||
      String(phone).includes(q);
    if (!matchQ) return false;
    if (flt === 'pro') return tier === 'pro';
    if (flt === 'starter') return tier === 'starter';
    if (flt === 'trial') return tier === 'basic' && trialInfo.state === 'active';
    if (flt === 'basic') return tier === 'basic';
    if (flt === 'new') return isNew || a.transfer_accounts?._signup_source === 'self';
    if (flt === 'off') return !a.active;
    return true;
  });

  const proCount = enriched.filter(x => x.tier === 'pro').length;
  const starterCount = enriched.filter(x => x.tier === 'starter').length;
  const trialCount = enriched.filter(x => x.tier === 'basic' && x.trialInfo.state === 'active').length;
  const newCount = enriched.filter(x => x.isNew || x.a.transfer_accounts?._signup_source === 'self').length;
  const totalVol = sum(S.A.map(a => +a.collected || 0));

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">${tr('إدارة حسابات الزبناء', 'Gestion des comptes', 'Client Accounts')} (${S.A.length})</h2>
          <div class="mut">${proCount} PRO · ${starterCount} ${tr('تاجر (600)', 'Starter', 'Starter')} · ${trialCount} ${tr('عرض مجاني', 'essais', 'trials')} · ${newCount} ${tr('تسجيل جديد', 'nouveaux', 'new')} · ${f(totalVol)}</div>
        </div>
      </div>
      <button class="p" onclick="accForm()">+ ${tr('حساب زبون', 'Nouveau compte', 'New account')}</button>
    </div>

    <div class="filter-bar">
      <button class="filter-pill ${flt === 'all' ? 'on' : ''}" onclick="S.accFilter='all';render()">${t('filter_all')} (${S.A.length})</button>
      <button class="filter-pill ${flt === 'new' ? 'on' : ''}" onclick="S.accFilter='new';render()">${tr('تسجيل جديد', 'Nouveaux', 'New')} (${newCount})</button>
      <button class="filter-pill ${flt === 'pro' ? 'on' : ''}" onclick="S.accFilter='pro';render()">PRO ✦ (${proCount})</button>
      <button class="filter-pill ${flt === 'starter' ? 'on' : ''}" onclick="S.accFilter='starter';render()">${tr('التاجر 600', 'Starter 600', 'Starter 600')} (${starterCount})</button>
      <button class="filter-pill ${flt === 'trial' ? 'on' : ''}" onclick="S.accFilter='trial';render()">${tr('عرض مجاني', 'Essai', 'Trial')} (${trialCount})</button>
      <button class="filter-pill ${flt === 'basic' ? 'on' : ''}" onclick="S.accFilter='basic';render()">Basic</button>
      <button class="filter-pill ${flt === 'off' ? 'on' : ''}" onclick="S.accFilter='off';render()">${tr('موقوف', 'Suspendus', 'Suspended')}</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.accSearch)}" placeholder="${esc(tr('ابحث باسم المحل أو البريد أو رقم الهاتف...', 'Rechercher boutique, email ou téléphone...', 'Search shop, email, or phone...'))}" oninput="S.accSearch=this.value;render()">
    </div>

    ${list.map(({ a, i, tier, trialInfo, isNew, phone }) => {
      const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0, has_token: false };
      const selfTag = a.transfer_accounts?._signup_source === 'self'
        ? `<span class="tag paid">${tr('سجّل من الموقع 🆕', 'Inscrit web 🆕', 'Web signup 🆕')}</span>`
        : isNew ? `<span class="tag unpaid">${tr('جديد', 'Nouveau', 'New')}</span>` : '';
      const payReq = a.transfer_accounts?._pro_payment_request;
      const reqIsStarter = payReq?.tier === 'starter';
      const showPayReq = payReq && ((reqIsStarter && tier === 'basic') || (!reqIsStarter && tier !== 'pro'));
      return `
      <div class="card item">
        <div class="row">
          <div class="row-start" style="gap:6px;flex-wrap:wrap">
            <strong style="font-size:17px">${esc(a.name)}</strong>
            ${tier === 'pro'
              ? '<span class="pro-pill">PRO ✦</span>'
              : tier === 'starter'
                ? `<span class="starter-pill">${tr('التاجر 600', 'Starter 600', 'Starter 600')}</span>`
                : '<span class="tag draft">Basic</span>'}
            ${tier === 'basic' ? `<span class="tag ${trialInfo.state === 'active' ? 'paid' : trialInfo.state === 'revoked' || trialInfo.state === 'expired' ? 'overdue' : 'unpaid'}">${esc(trialInfo.label)}</span>` : ''}
            ${selfTag}
          </div>
          <span class="tag ${a.active ? 'paid' : 'overdue'}">${a.active ? tr('مفعّل', 'Actif', 'Active') : tr('موقوف', 'Suspendu', 'Suspended')}</span>
        </div>
        <div class="mut mt-1">
          <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
          ${t('nav_clients')} ${a.clients} · ${t('nav_invoices')} ${a.invoices} · ${f(+a.collected || 0)} · WA: ${waInfo.admin_enabled ? `${waInfo.monthly_used}/100` : tr('موقوف', 'Off', 'Off')}
        </div>
        ${showPayReq ? `
          <div class="mro-warn" style="margin-top:8px">
            ${reqIsStarter ? tr('طلب تفعيل باقة التاجر (600)', 'Demande Starter (600)', 'Starter (600) request') : tr('طلب تفعيل Pro (1,100)', 'Demande Pro (1,100)', 'Pro (1,100) request')} (${esc(payReq.method || '')} · ${esc(payReq.amount || '')} · Ref: <bdi dir="ltr">${esc(payReq.ref || '')}</bdi>)
          </div>
        ` : ''}
        <div class="row-start mt-2" style="flex-wrap:wrap">
          ${tier !== 'starter' ? `<button class="sm p" onclick="setPlan(${i},'starter')">${tr('تفعيل التاجر (600)', 'Activer Starter (600)', 'Set Starter (600)')}</button>` : ''}
          ${tier !== 'pro' ? `<button class="sm acc" onclick="setPlan(${i},'pro')">${tr('✦ تفعيل PRO', '✦ Activer PRO', '✦ Enable PRO')}</button>` : ''}
          ${tier !== 'basic' ? `<button class="sm" onclick="setPlan(${i},'basic')">${tr('إرجاع للأساسية', 'Passer Basic', 'Set Basic')}</button>` : ''}
          ${tier === 'basic' ? `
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

export async function setPlan(i, targetTier = null) {
  const a = S.A[i];
  if (!a) return;
  const cur = accTier(a);
  const nextTier = targetTier || (cur === 'pro' ? 'basic' : 'pro');
  const dbPlan = nextTier === 'pro' ? 'pro' : 'basic';
  try {
    let done = false;
    try {
      const { data: { session } } = await S.db.auth.getSession();
      if (session?.access_token) {
        const resp = await fetch(apiUrl('/api/admin/set-plan'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ workspace_id: a.workspace_id, tier: nextTier })
        });
        if (resp.ok) done = true;
      }
    } catch (_) {}

    if (!done) {
      let planSaved = false;
      try {
        const r = await S.db.rpc('admin_set_plan', { w: a.workspace_id, p: dbPlan });
        if (!r.error) planSaved = true;
      } catch (_) {}
      const nextTa = { ...(a.transfer_accounts || {}) };
      if (nextTier === 'starter') {
        nextTa._plan_tier = 'starter';
        nextTa._trial_revoked = true;
      } else {
        delete nextTa._plan_tier;
        if (nextTier === 'pro') delete nextTa._trial_revoked;
      }
      if (!planSaved) {
        ok(await S.db.from('workspaces').update({ plan: dbPlan, transfer_accounts: nextTa }).eq('id', a.workspace_id));
      } else {
        try {
          await S.db.from('workspaces').update({ transfer_accounts: nextTa }).eq('id', a.workspace_id);
        } catch (_) {}
      }
    }
    await loadAcc();
    if (document.getElementById('dlg')?.open) detail(i);
    toast(nextTier === 'pro'
      ? tr(`تم تفعيل باقة PRO (1,100) لحساب «${a.name}» بنجاح ✦`, `PRO activé pour « ${a.name} » ✦`, `PRO activated for "${a.name}" ✦`)
      : nextTier === 'starter'
        ? tr(`تم تفعيل باقة التاجر (600 أوقية — بدون AI) لحساب «${a.name}» ✓`, `Forfait Commerçant Starter (600) activé pour « ${a.name} » ✓`, `Merchant Starter (600) activated for "${a.name}" ✓`)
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
  const tier = accTier(a);
  const trialInfo = calcAccTrial(a);
  const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0 };
  const phone = a.transfer_accounts?.phone || '';
  const tierDisplay = tier === 'pro'
    ? 'PRO ✦ (1,100)'
    : tier === 'starter'
      ? tr('باقة التاجر (600 — بدون AI)', 'Starter (600 — sans IA)', 'Starter (600 — no AI)')
      : `Basic (${esc(trialInfo.label)})`;
  try {
    let d = { clients: [], invoices: [], services: [], payments: [] };
    try {
      d = ok(await S.db.rpc('admin_account_detail', { w: a.workspace_id })) || d;
    } catch (_) {}

    open_(`
      <h2>${tr('إدارة حساب', 'Compte', 'Account')}: ${esc(a.name)}</h2>
      <div class="mut" style="margin-bottom:10px">
        <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
        ${tr('الباقة', 'Forfait', 'Plan')}: <strong>${tierDisplay}</strong> · ${t('status_lbl')}: <strong>${a.active ? tr('مفعّل', 'Actif', 'Active') : tr('موقوف', 'Suspendu', 'Suspended')}</strong>
      </div>

      <div class="card" style="background:var(--surface-2);padding:12px;margin-bottom:12px">
        <strong style="display:block;margin-bottom:8px">${tr('التحكم السريع بالحساب', 'Actions rapides', 'Quick Controls')}</strong>
        <div class="row-start" style="flex-wrap:wrap;gap:6px">
          ${tier !== 'starter' ? `<button class="sm p" onclick="setPlan(${i},'starter')">${tr('تفعيل باقة التاجر (600)', 'Activer Starter (600)', 'Activate Starter (600)')}</button>` : ''}
          ${tier !== 'pro' ? `<button class="sm acc" onclick="setPlan(${i},'pro')">${tr('✦ تفعيل باقة PRO', '✦ Activer PRO', '✦ Activate PRO')}</button>` : ''}
          ${tier !== 'basic' ? `<button class="sm" onclick="setPlan(${i},'basic')">${tr('تحويل للأساسية', 'Passer Basic', 'Set Basic')}</button>` : ''}
          ${tier === 'basic' ? `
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
  open_(`<h2>${tr('حساب زبون جديد', 'Nouveau compte client', 'New Client Account')}</h2><form onsubmit="adminCall(event,{action:'create'})"><label>${t('shop_name_lbl')}<input name="name" required></label><label>${t('phone_lbl')}<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩۰-۹ ]{8,16}" required></label><label>${tr('البريد الإلكتروني (اختياري)', 'E-mail (optionnel)', 'Email (optional)')}<input name="email" type="email" dir="ltr" placeholder="${esc(tr('اختياري', 'Optionnel', 'Optional'))}"></label>${pwBlock()}<button class="p">${tr('إنشاء الحساب', 'Créer le compte', 'Create Account')}</button></form>`);
}

function normAdminWa(raw) {
  const ascii = String(raw || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  let d = ascii.replace(/\D/g, '').replace(/^00+/, '');
  if (d.length === 8) d = '222' + d;
  return d;
}

export function adminResetSubmit(e, idx) {
  const a = S.A[idx];
  if (!a) {
    e.preventDefault();
    return;
  }
  const safeEmail = a.email && String(a.email).includes('@') ? String(a.email).trim() : '';
  return adminCall(e, {
    action: 'password',
    workspace_id: a.workspace_id || '',
    user_id: a.user_id || '',
    email: safeEmail
  });
}

export function resetForm(i) {
  const a = S.A[i];
  if (!a) return;
  const phone = a?.transfer_accounts?.phone || '';
  open_(`<h2>${tr('كلمة سر جديدة', 'Nouveau mot de passe', 'New Password')}: ${esc(a.name)}</h2><form onsubmit="adminResetSubmit(event,${Number(i)})"><label>${t('phone_lbl')}<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9٠-٩۰-۹ ]{8,16}" value="${esc(phone)}" required></label>${pwBlock()}<button class="p">${tr('حفظ وإرسال عبر واتساب', 'Enregistrer & envoyer WhatsApp', 'Save & send via WhatsApp')}</button></form>`);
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
  const prevWs = S.WS;
  clearOfflineWorkspace(prevWs);
  try {
    if (S.db && !isOfflineNow()) await S.db.auth.signOut();
  } catch (_) {}
  resetApp();
  window.login();
}
