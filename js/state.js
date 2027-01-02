import { day, ok, fail, toast, PAYK, payKeyLabel, logoURL, IMG_OK, hex, pal, esc } from './utils.js';
import { t, tr, applyLangToShell } from './i18n.js';
import { isOfflineNow, isNetworkError, saveOfflineSnapshot, loadOfflineSnapshot, getOfflineQueue, enqueueOfflineAction, mergePreservingLockedTransferKeys } from './offline.js';

export const S = {
  DEMO: false,
  ADM: false,
  OFFLINE: false,
  SYNCING: false,
  BIZ: 'رواج',
  USER: { email: '', phone: '', ownerName: '' },
  PLAN: 'basic',
  SET: { pro_price: '1,100 أوقية / شهر', whatsapp: '22227690914', has_key: false },
  WS: null,
  db: null,
  busy: false,
  tab: 0,
  prevTab: 0,
  newInvCfg: null,
  flt: 'all',
  invSort: 'newest',
  invSearch: '',
  clientSearch: '',
  clientSort: 'due_desc',
  svcFilter: 'all',
  svcTab: 'products',
  prodSearch: '',
  prodFilter: 'all',
  accSearch: '',
  accFilter: 'all',
  reportMonth: day(0).slice(0, 7),
  A: [],      // admin accounts
  C: [],      // clients: [name, whatsapp, business, notes, id]
  P: [],      // products / services_or_pages (with cost, qty, minQty, photo, soldQty)
  V: [],      // customer invoices (with items[] and pay[])
  EX: [],     // expenses
  STOCK_INVS: [], // goods / stock purchase invoices (separate from customer invoices)
  INV_AI: { chat: [], wait: false, pendingImg: null, pendingMime: 'image/jpeg' },
  BZ: {},     // transfer_accounts
  BR: null,   // brand
  CHAT: [],
  CHATID: null,
  CHATLOADED: false,
  IDN: undefined,
  WAIT: false,
  WAIT_MSG: '',
  LAST_Q: '',
  HIST: [],
  UP: null,
  pendingPay: null,
  posCart: [], // Quick POS cart items
  WA: {
    loaded: false,
    configured: false,
    server_checked: false,
    server_online: false,
    brand_agent_ready: false,
    connection_mode: 'qr',
    qr_connected: false,
    qr_anti_ban: true,
    auto_mark_paid: true,
    qr_status: 'idle',
    qr_data_url: null,
    qr_pairing_code: null,
    qr_error: '',
    phone_number_id: '',
    display_phone: '',
    has_token: false,
    admin_enabled: true,
    shop_enabled: false,
    auto_issue: false,
    greeting: '',
    monthly_used: 0,
    monthly_limit: 100,
    messages: [],
    alerts: [],
    direct_phone: '',
    direct_client_name: '',
    direct_img: '',
    direct_img_mime: 'image/jpeg',
    direct_sending: false,
    direct_result: null
  },
  WA_ADM: {}
};

export const isPro = () => S.ADM || S.PLAN === 'pro';
export const isStarter = () => !S.ADM && S.PLAN !== 'pro' && (S.PLAN === 'starter' || S.BZ?._plan_tier === 'starter');
export const hasBusinessTier = () => isPro() || isStarter();
export const getPlanTier = () => (isPro() ? 'pro' : isStarter() ? 'starter' : 'basic');

export const clientName = i => S.C[i]?.[0] || tr('زبون محذوف', 'Client supprimé', 'Deleted client');
export const clientWa = i => S.C[i]?.[1] || '';
export const clientNotes = i => S.C[i]?.[3] || '';

export const paid = v => (v.pay || []).reduce((s, p) => s + Number(p.a || 0), 0);
export const rem = v => Math.max(0, Number(v.t || 0) - paid(v));
export const st = v =>
  v.draft ? 'draft' : rem(v) <= 0 ? 'paid' : v.due < day(0) ? 'overdue' : paid(v) > 0 ? 'partial' : 'unpaid';

export const due = i => S.V.filter(v => v.c == i && !v.draft).reduce((a, v) => a + rem(v), 0);
export const pst = p => (p.status === 'rented' && p.end && p.end < day(0)) ? 'renewal' : p.status;
export const get = n => S.V.find(v => v.n === n);
export const pn = v => {
  if (v.items && v.items.length > 1) return `${v.items[0].description} (+${v.items.length - 1})`;
  return S.P[v.p] ? S.P[v.p].name : (v.desc || v.items?.[0]?.description || tr('خدمة', 'Service', 'Service'));
};

export const payLines = () =>
  Object.keys(PAYK).filter(k => S.BZ[k]).map(k => `${payKeyLabel(k)}: ${S.BZ[k]}`);

export function getGoal() {
  const k = `rawaj_goal_${S.WS || 'default'}`;
  return Number(localStorage.getItem(k) || (S.DEMO ? 50000 : 0));
}

export function setGoalVal(val) {
  const k = `rawaj_goal_${S.WS || 'default'}`;
  localStorage.setItem(k, String(Math.max(0, Number(val || 0))));
}

export function resetApp() {
  S.CHATID = null;
  S.CHATLOADED = false;
  S.invSort = 'newest';
  S.BR = null;
  S.CHAT = [];
  S.IDN = undefined;
  S.WAIT = false;
  S.WAIT_MSG = '';
  S.LAST_Q = '';
  S.PLAN = 'basic';
  S.ADM = false;
  S.OFFLINE = false;
  S.SYNCING = false;
  S.BIZ = 'رواج';
  S.USER = { email: '', phone: '', ownerName: '' };
  S.A = [];
  S.C = [];
  S.P = [];
  S.V = [];
  S.EX = [];
  S.STOCK_INVS = [];
  S.INV_AI = { chat: [], wait: false, pendingImg: null, pendingMime: 'image/jpeg' };
  S.svcTab = 'products';
  S.prodSearch = '';
  S.prodFilter = 'all';
  S.BZ = {};
  S.posCart = [];
  S.WA = {
    loaded: false,
    configured: false,
    server_checked: false,
    server_online: false,
    brand_agent_ready: false,
    connection_mode: 'qr',
    qr_connected: false,
    qr_anti_ban: true,
    auto_mark_paid: true,
    qr_status: 'idle',
    qr_data_url: null,
    qr_pairing_code: null,
    qr_error: '',
    phone_number_id: '',
    display_phone: '',
    has_token: false,
    admin_enabled: true,
    shop_enabled: false,
    auto_issue: false,
    greeting: '',
    monthly_used: 0,
    monthly_limit: 100,
    messages: [],
    alerts: [],
    direct_phone: '',
    direct_client_name: '',
    direct_img: '',
    direct_img_mime: 'image/jpeg',
    direct_sending: false,
    direct_result: null
  };
  S.WA_ADM = {};
  S.tab = 0;
  S.flt = 'all';
}

function invStoreKey() {
  return `rawaj_inventory_${S.WS || 'demo'}`;
}

function readInvStore(bz) {
  const fromWs = bz && typeof bz._inventory === 'object' && bz._inventory ? bz._inventory : null;
  let fromLocal = null;
  try { fromLocal = JSON.parse(localStorage.getItem(invStoreKey()) || 'null'); } catch (_) {}
  const src = fromWs || fromLocal || {};
  return {
    items: src.items && typeof src.items === 'object' ? src.items : {},
    stock_invoices: Array.isArray(src.stock_invoices) ? src.stock_invoices : []
  };
}

export async function persistInventoryMeta() {
  const items = {};
  for (const p of S.P) {
    if (!p?.id) continue;
    items[p.id] = {
      cost: Math.max(0, Number(p.cost) || 0),
      qty: Math.max(0, Math.round(Number(p.qty) || 0)),
      minQty: Math.max(0, Math.round(Number(p.minQty ?? 3) || 0)),
      soldQty: Math.max(0, Math.round(Number(p.soldQty) || 0)),
      photo: typeof p.photo === 'string' ? p.photo : '',
      barcode: String(p.barcode || '').trim().slice(0, 64)
    };
  }
  const payload = {
    items,
    stock_invoices: (S.STOCK_INVS || []).slice(-40)
  };
  if (!S.BZ || typeof S.BZ !== 'object') S.BZ = {};
  S.BZ._inventory = payload;
  try { localStorage.setItem(invStoreKey(), JSON.stringify(payload)); } catch (_) {}
  if (!S.DEMO && S.WS) persistOfflineState();
  if (S.DEMO || !S.WS) return;
  if (!S.db || isOfflineNow() || S.OFFLINE) {
    enqueueOfflineAction(S.WS, 'update_inventory_meta', { inventory: payload });
    updateOfflineBanner();
    return;
  }
  try {
    const { data: wsRow } = await S.db.from('workspaces').select('transfer_accounts').eq('id', S.WS).maybeSingle();
    const safeTa = mergePreservingLockedTransferKeys(wsRow?.transfer_accounts || {}, S.BZ);
    S.BZ = safeTa;
    await S.db.from('workspaces').update({ transfer_accounts: safeTa }).eq('id', S.WS);
  } catch (_) {}
}

export async function deductStockForItems(items) {
  if (!Array.isArray(items) || !items.length) return;
  let changed = false;
  for (const it of items) {
    const prod = S.P.find(p =>
      (it.service_id && p.id === it.service_id) ||
      (it.description && p.name && String(it.description).startsWith(p.name))
    );
    if (!prod) continue;
    let q = Number(it.qty || 0);
    if (!(q > 0)) {
      const m = String(it.description || '').match(/×(\d+)/);
      q = m ? Number(m[1]) : 1;
    }
    q = Math.max(1, Math.round(q));
    if (Number(prod.qty || 0) > 0) {
      prod.qty = Math.max(0, Number(prod.qty || 0) - q);
      changed = true;
    }
    prod.soldQty = Math.max(0, Number(prod.soldQty || 0)) + q;
    changed = true;
  }
  if (changed) {
    await persistInventoryMeta();
  }
}

export async function restoreStockForItems(items) {
  if (!Array.isArray(items) || !items.length) return;
  let changed = false;
  for (const it of items) {
    const prod = S.P.find(p =>
      (it.service_id && p.id === it.service_id) ||
      (it.description && p.name && String(it.description).startsWith(p.name))
    );
    if (!prod) continue;
    let q = Number(it.qty || 0);
    if (!(q > 0)) {
      const m = String(it.description || '').match(/×(\d+)/);
      q = m ? Number(m[1]) : 1;
    }
    q = Math.max(1, Math.round(q));
    prod.qty = Math.max(0, Math.round(Number(prod.qty || 0) + q));
    prod.soldQty = Math.max(0, Math.round(Number(prod.soldQty || 0) - q));
    changed = true;
  }
  if (changed) {
    await persistInventoryMeta();
  }
}

export function getOwnerName() {
  return String(S.BZ?._owner_name || S.USER?.ownerName || '').trim();
}

export function getLoginWhatsApp() {
  const fromEmail = String(S.USER?.email || '').match(/^wa(\d{8,15})@rawaj\.app$/i)?.[1] || '';
  const raw = S.BZ?.phone || S.USER?.phone || fromEmail || '';
  const d = String(raw).replace(/\D/g, '').replace(/^00+/, '');
  return d.length === 8 ? '222' + d : d;
}

export const BRAND_PRESETS = [
  { id: 'petrol', label: ['بترولي رواج', 'Pétrole Rawaj', 'Rawaj Petrol'], dk: '#0B3A46', ac: '#F5A623' },
  { id: 'emerald', label: ['زمردي', 'Émeraude', 'Emerald'], dk: '#135D4B', ac: '#E5A93C' },
  { id: 'navy', label: ['كحلي ملكي', 'Bleu Royal', 'Royal Navy'], dk: '#1B365D', ac: '#F5A623' },
  { id: 'burgundy', label: ['عنابي فاخر', 'Bordeaux', 'Burgundy'], dk: '#6B1F3A', ac: '#E6B34B' },
  { id: 'charcoal', label: ['فحمي عصري', 'Anthracite', 'Charcoal'], dk: '#222B32', ac: '#F5A623' },
  { id: 'bronze', label: ['برونزي دافئ', 'Bronze', 'Warm Bronze'], dk: '#6E3B10', ac: '#F2B84B' }
];

export function getAccountAvatar() {
  if (S.BZ && Object.prototype.hasOwnProperty.call(S.BZ, '_avatar')) {
    const av = String(S.BZ._avatar || '').trim();
    return IMG_OK.test(av) ? av : '';
  }
  const legacyImg = String(S.BR?.logo_img || '').trim();
  return IMG_OK.test(legacyImg) ? legacyImg : '';
}

export function getAvatarFit() {
  return S.BZ?._avatar_fit === 'cover' ? 'cover' : 'contain';
}

export function getBrandIdentity() {
  const avatar = getAccountAvatar();
  const avatarFit = getAvatarFit();
  const customColor = /^#[0-9a-f]{6}$/i.test(String(S.BZ?._brand_color || '').trim())
    ? String(S.BZ._brand_color).trim().toUpperCase()
    : '';
  const preset = BRAND_PRESETS.find(p => p.dk.toUpperCase() === customColor);
  const customAccent = /^#[0-9a-f]{6}$/i.test(String(S.BZ?._brand_accent || '').trim())
    ? String(S.BZ._brand_accent).trim().toUpperCase()
    : (preset?.ac || '');
  const legacyPal = (S.BR && isPro()) ? pal(S.BR) : null;
  const primaryColor = customColor || (legacyPal?.dk ? hex(legacyPal.dk) : '#0B3A46');
  const accentColor = customAccent || (legacyPal?.ac ? hex(legacyPal.ac) : '#F5A623');
  const customSlogan = String(S.BZ?._brand_slogan ?? '').trim();
  const slogan = customSlogan || (S.BR?.slogan && isPro() ? String(S.BR.slogan).trim() : '');
  const legacyLogoUrl = (!avatar && S.BR && isPro() && (S.BR.logo_img || S.BR.logo_svg)) ? logoURL(S.BR) : '';
  const effectiveLogo = avatar || legacyLogoUrl;
  const hasCustomIdentity = Boolean(
    avatar ||
    customSlogan ||
    (customColor && customColor !== '#0B3A46')
  );
  return {
    avatar,
    avatarFit,
    effectiveLogo,
    slogan,
    primaryColor,
    accentColor,
    hasCustomAvatar: Boolean(avatar),
    hasCustomIdentity
  };
}

export function getOwnerInitials() {
  const src = getOwnerName() || String(S.BIZ || '').trim() || t('brand');
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

export function avatarBadgeHTML({ size = 48, radius = '50%', showEditDot = false, clickable = false, title = '' } = {}) {
  const id = getBrandIdentity();
  const fitCls = id.avatarFit === 'cover' ? 'fit-cover' : 'fit-contain';
  const inner = id.avatar
    ? `<img src="${id.avatar}" alt="${esc(S.BIZ || t('brand'))}" class="acct-avatar-img ${fitCls}">`
    : `<span class="acct-avatar-init" style="background:${esc(id.primaryColor)};font-size:${Math.max(13, Math.round(size * 0.36))}px">${esc(getOwnerInitials())}</span>`;
  const camBadge = showEditDot
    ? `<span class="acct-avatar-cam" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></span>`
    : '';
  const style = `width:${size}px;height:${size}px;border-radius:${radius};--av-ring:${esc(id.accentColor)}`;
  if (clickable) {
    const lbl = title || tr('صورة البروفايل والهوية البصرية', 'Photo de profil et identité visuelle', 'Profile photo & visual identity');
    return `<button type="button" class="acct-avatar-btn ${id.avatar ? 'has-img' : ''}" style="${style}" onclick="ownerProfileForm()" aria-label="${esc(lbl)}" title="${esc(lbl)}">${inner}${camBadge}</button>`;
  }
  return `<span class="acct-avatar-box ${id.avatar ? 'has-img' : ''}" style="${style}">${inner}${camBadge}</span>`;
}

export function brand(reset) {
  applyLangToShell();
  const inShop = !reset && Boolean(S.WS || S.DEMO) && !S.ADM;
  const shopTitle = inShop && S.BIZ && S.BIZ.trim() && S.BIZ.trim() !== t('brand') ? S.BIZ.trim() : '';
  const titleText = shopTitle || t('brand');
  const bi = inShop ? getBrandIdentity() : null;
  const subText = (inShop && bi?.slogan)
    ? bi.slogan
    : (shopTitle ? `${t('brand')} · ${t('slogan_short')}` : t('slogan_short'));
  const customAvatar = inShop && bi?.avatar ? bi.avatar : '';
  const fitCls = bi?.avatarFit === 'cover' ? 'fit-cover' : 'fit-contain';

  for (const id of ['topBrand', 'sideBrand']) {
    const b = document.getElementById(id);
    if (!b) continue;
    const imgEl = b.querySelector('img.brand-mark-img');
    if (imgEl) {
      if (customAvatar) {
        imgEl.src = customAvatar;
        imgEl.alt = titleText;
        imgEl.classList.add('brand-avatar-img', fitCls);
        imgEl.classList.remove(fitCls === 'fit-cover' ? 'fit-contain' : 'fit-cover');
      } else {
        imgEl.src = 'assets/rawaj-mark.png';
        imgEl.alt = t('brand');
        imgEl.classList.remove('brand-avatar-img', 'fit-cover', 'fit-contain');
      }
    }
    const nameEl = b.querySelector('h1, .brand-name');
    if (nameEl) nameEl.textContent = titleText;
    const subEl = b.querySelector('.brand-slogan, .mut');
    if (subEl) subEl.textContent = subText;
  }

  const accBtn = document.getElementById('sideAccBtn');
  if (accBtn) accBtn.hidden = !S.ADM;

  const planBadge = document.getElementById('planPillTop');
  if (planBadge) {
    if (reset || (!S.WS && !S.DEMO)) {
      planBadge.hidden = true;
    } else if (S.ADM) {
      planBadge.hidden = false;
      planBadge.className = 'pro-pill lg';
      planBadge.textContent = `${t('manage_accounts')} (${S.A.length})`;
      planBadge.onclick = () => window.go(4);
    } else {
      planBadge.hidden = true;
    }
  }
}

export function updateDemoBanner() {
  const b = document.getElementById('demoBanner');
  if (!b) return;
  if (!S.DEMO) {
    b.hidden = true;
    return;
  }
  b.hidden = false;
  const txt = document.getElementById('demoBannerTxt');
  const sw = document.getElementById('demoPlanSwitch');
  const ex = document.getElementById('demoExitBtn');
  if (txt) {
    txt.textContent = isPro()
      ? t('demo_pro_banner')
      : isStarter()
        ? tr('معاينة تجريبية: باقة التاجر (600 أوقية — بدون AI)', 'Mode démo : Forfait Commerçant (600 MRU — sans IA)', 'Demo: Merchant Starter (600 MRU — no AI)')
        : t('demo_basic_banner');
  }
  if (sw) {
    sw.textContent = isPro()
      ? tr('جرّب التاجر (600)', 'Tester Starter', 'Try Starter')
      : isStarter()
        ? t('demo_switch_basic')
        : t('demo_switch_pro');
  }
  if (ex) {
    ex.textContent = t('login_your_acc');
  }
  brand();
}

export function persistOfflineState() {
  if (S.DEMO || !S.WS) return false;
  return saveOfflineSnapshot(S.WS, {
    biz: S.BIZ,
    plan: S.PLAN,
    adm: S.ADM,
    user: S.USER,
    bz: S.BZ,
    br: S.BR,
    clients: S.C,
    products: S.P,
    invoices: S.V,
    expenses: S.EX,
    stockInvs: S.STOCK_INVS
  });
}

export function restoreOfflineState(wsId) {
  const snap = loadOfflineSnapshot(wsId);
  if (!snap || !snap.wsId) return false;
  S.WS = snap.wsId;
  S.BIZ = snap.biz || 'رواج';
  S.PLAN = snap.plan || 'basic';
  S.ADM = Boolean(snap.adm);
  S.USER = snap.user || { email: '', phone: '', ownerName: '' };
  S.BZ = snap.bz || {};
  S.BR = snap.br || null;
  S.C = Array.isArray(snap.clients) ? snap.clients : [];
  S.P = Array.isArray(snap.products) ? snap.products : [];
  S.V = Array.isArray(snap.invoices) ? snap.invoices : [];
  S.EX = Array.isArray(snap.expenses) ? snap.expenses : [];
  S.STOCK_INVS = Array.isArray(snap.stockInvs) ? snap.stockInvs : [];
  S.OFFLINE = isOfflineNow();
  return true;
}

export function updateOfflineBanner() {
  const b = document.getElementById('offlineBanner');
  if (!b) return;
  const txt = document.getElementById('offlineBannerTxt');
  const btn = document.getElementById('offlineSyncBtn');
  const qCount = (!S.DEMO && S.WS) ? getOfflineQueue(S.WS).length : 0;
  const offline = isOfflineNow() || S.OFFLINE;

  if (!offline && !qCount && !S.SYNCING) {
    b.hidden = true;
    b.classList.remove('is-pending', 'is-syncing');
    return;
  }

  b.hidden = false;
  b.classList.toggle('is-syncing', Boolean(S.SYNCING));
  b.classList.toggle('is-pending', !S.SYNCING && !offline && qCount > 0);

  if (S.SYNCING) {
    if (txt) txt.textContent = tr(
      '🔄 جارٍ مزامنة العمليات المحفوظة مع السحابة…',
      '🔄 Synchronisation des opérations enregistrées…',
      '🔄 Syncing saved changes to the cloud…'
    );
    if (btn) btn.hidden = true;
    return;
  }

  if (offline) {
    if (txt) {
      if (qCount > 0) {
        txt.textContent = tr(
          `📡 وضع بدون إنترنت — لديك ${qCount} عمليات محفوظة على جهازك وستُزامَن تلقائيًا عند عودة الشبكة`,
          `📡 Hors ligne — ${qCount} opération(s) enregistrée(s) localement, synchronisation auto dès le retour du réseau`,
          `📡 Offline mode — ${qCount} saved change(s) on your device; will auto-sync once back online`
        );
      } else if (S.WS && !S.DEMO) {
        txt.textContent = tr(
          '📡 وضع بدون إنترنت — بيانات متجرك متاحة، ويمكنك إضافة الفواتير والزبناء والدفعات وستُحفَظ تلقائيًا',
          '📡 Hors ligne — vos données sont disponibles ; factures, clients et paiements seront enregistrés et synchronisés',
          '📡 Offline mode — your shop data is ready; new invoices, clients & payments save locally and auto-sync'
        );
      } else {
        txt.textContent = tr(
          '📡 لا يوجد اتصال بالإنترنت — جرّب المعاينة التجريبية أو أعد المحاولة عند عودة الشبكة',
          '📡 Aucune connexion Internet — utilisez le mode démo ou réessayez une fois connecté',
          '📡 No internet connection — try Demo Mode or retry once back online'
        );
      }
    }
    if (btn) btn.hidden = true;
    return;
  }

  // Online with pending queued actions
  if (txt) {
    txt.textContent = tr(
      `✅ عاد الإنترنت — لديك ${qCount} عمليات محفوظة بانتظار المزامنة`,
      `✅ Connexion rétablie — ${qCount} opération(s) prête(s) à synchroniser`,
      `✅ Back online — ${qCount} saved change(s) ready to sync`
    );
  }
  if (btn) {
    btn.hidden = false;
    btn.textContent = tr('مزامنة الآن', 'Synchroniser', 'Sync now');
  }
}

export async function run(fn, msg = null) {
  if (S.busy) return;
  S.busy = true;
  try {
    await fn();
    const dlg = document.getElementById('dlg');
    if (dlg.open) dlg.close();
    if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
      persistOfflineState();
      updateOfflineBanner();
      brand();
      window.render();
    } else {
      try {
        await load();
      } catch (loadErr) {
        if (!S.DEMO && isNetworkError(loadErr)) {
          S.OFFLINE = true;
          persistOfflineState();
          updateOfflineBanner();
          brand();
          window.render();
        } else {
          throw loadErr;
        }
      }
    }
    toast(msg || tr('تم الحفظ', 'Enregistré ✓', 'Saved ✓'));
  } catch (e) {
    const dlg = document.getElementById('dlg');
    if (dlg.open) dlg.close();
    fail(e);
  } finally {
    S.busy = false;
  }
}

export async function load() {
  if (S.DEMO) {
    brand();
    window.render();
    return;
  }
  if (isOfflineNow()) {
    if (S.C.length || S.V.length || S.P.length || restoreOfflineState(S.WS)) {
      S.OFFLINE = true;
      updateOfflineBanner();
      brand();
      window.render();
      return;
    }
  }
  let c, p, v, it, pay, ex, wsRows;
  try {
    [c, p, v, it, pay, ex, wsRows] = await Promise.all([
      ...([
        ['clients', 'created_at'],
        ['services_or_pages', 'name'],
        ['invoice_summary', 'number'],
        ['invoice_items', 'id'],
        ['payments', 'paid_at'],
        ['expenses', 'spent_on']
      ].map(async ([tbl, o]) => ok(await S.db.from(tbl).select('*').order(o)))),
      (async () => ok(await S.db.from('workspaces').select('name,plan,transfer_accounts,brand').eq('id', S.WS)))()
    ]);
  } catch (err) {
    if (isNetworkError(err) && (S.C.length || S.V.length || S.P.length || restoreOfflineState(S.WS))) {
      S.OFFLINE = true;
      updateOfflineBanner();
      brand();
      window.render();
      return;
    }
    throw err;
  }

  S.OFFLINE = false;
  const wsRow = wsRows?.[0];
  if (wsRow?.plan) S.PLAN = wsRow.plan;
  S.BR = wsRow?.brand || null;
  S.BZ = wsRow?.transfer_accounts || {};
  S.BIZ = (S.BR?.name && isPro()) ? S.BR.name : (S.ADM ? t('brand') : wsRow?.name || S.BIZ);
  if (!S.USER?.email && S.db?.auth?.getUser) {
    try {
      const { data: { user } } = await S.db.auth.getUser();
      if (user) {
        const meta = user.user_metadata || {};
        S.USER = {
          email: user.email || '',
          phone: meta.whatsapp || S.BZ?.phone || '',
          ownerName: S.BZ?._owner_name || meta.owner_name || ''
        };
      }
    } catch (_) {}
  } else if (S.BZ?._owner_name) {
    S.USER = { ...(S.USER || {}), ownerName: S.BZ._owner_name };
  }
  const invStore = readInvStore(S.BZ);
  S.STOCK_INVS = invStore.stock_invoices;

  S.C = c.map(x => [x.name, x.whatsapp || '', x.business || '', x.notes || '', x.id]);
  const ci = id => c.findIndex(x => x.id == id);

  S.P = p.map(x => {
    const meta = invStore.items[x.id] || {};
    return {
      id: x.id,
      name: x.name,
      url: x.url || '',
      cat: x.category || '',
      price: +x.default_price,
      cost: Math.max(0, Number(meta.cost) || 0),
      qty: Math.max(0, Math.round(Number(meta.qty) || 0)),
      minQty: Math.max(0, Math.round(Number(meta.minQty ?? 3) || 0)),
      soldQty: Math.max(0, Math.round(Number(meta.soldQty) || 0)),
      photo: typeof meta.photo === 'string' ? meta.photo : '',
      barcode: String(meta.barcode || '').trim().slice(0, 64),
      cycle: x.cycle,
      status: x.status,
      client: x.client_id ? ci(x.client_id) : '',
      end: x.period_end || ''
    };
  });

  S.V = v.map(x => {
    const items = it.filter(y => y.invoice_id == x.id);
    const first = items[0] || {};
    return {
      id: x.id,
      n: x.number,
      c: ci(x.client_id),
      p: p.findIndex(y => y.id == first.service_id),
      desc: first.description || '',
      items: items.map(y => ({
        id: y.id,
        service_id: y.service_id,
        description: y.description || '',
        unit_price: +y.unit_price
      })),
      t: +x.total,
      due: x.due_date,
      created_at: x.created_at || '',
      draft: x.is_draft,
      pay: pay
        .filter(y => y.invoice_id == x.id)
        .map(y => ({ id: y.id, a: +y.amount, m: y.method, d: y.paid_at, r: y.reference || '' }))
    };
  });

  S.EX = ex;
  persistOfflineState();
  updateOfflineBanner();
  brand();
  window.render();
}

function populateDemoData(startPlan) {
  const shopName = tr('متجر الشنقيطي', 'Boutique Chinguetti', 'Chinguetti Shop');
  const p1Name = tr('عطر عود فاخر 100مل', 'Parfum Oud 100ml', 'Luxury Oud Perfume 100ml');
  const p2Name = tr('محفظة جلدية رجالية', 'Portefeuille en cuir', 'Leather Wallet');
  const p3Name = tr('ساعة مكتب نحاسية أنيقة', 'Horloge de bureau', 'Brass Desk Clock');
  const p4Name = tr('طقم هدايا فاخر (بوكس)', 'Coffret cadeau luxe', 'Luxury Gift Box');
  const p5Name = tr('دفتر ملاحظات جلدي وقلم', 'Carnet cuir & stylo', 'Leather Notebook & Pen');

  const demoOwner = tr('محمد ولد الشنقيطي', 'Mohamed Ould Chinguetti', 'Mohamed Ould Chinguetti');
  const prevOwner = String(S.BZ?._owner_name || '').trim();
  const isDefaultDemoOwner = !prevOwner || prevOwner === 'محمد ولد الشنقيطي' || prevOwner === 'Mohamed Ould Chinguetti';
  S.BIZ = shopName;
  S.BZ = {
    ...(S.BZ || {}),
    _owner_name: isDefaultDemoOwner ? demoOwner : prevOwner,
    phone: '22246123456',
    address: tr('تفرغ زينة، نواكشوط', 'Tevragh Zeina, Nouakchott', 'Tevragh Zeina, Nouakchott'),
    bankily: '46123456',
    sedad: '46123456',
    masrvi: '46123456'
  };
  S.USER = {
    email: 'wa22246123456@rawaj.app',
    phone: '22246123456',
    ownerName: S.BZ._owner_name
  };
  S.BR = {
    name: shopName,
    slogan: tr('جودة وأناقة بأسعار واضحة', 'Qualité et élégance à prix clair', 'Quality & elegance at clear prices'),
    logo_svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#0b3a46"/><path d="M28 68 L50 26 L72 68 Z" fill="none" stroke="#f5a623" stroke-width="8" stroke-linejoin="round"/><circle cx="50" cy="56" r="7" fill="#f7f4ee"/></svg>`,
    colors: [
      { name: tr('أزرق بترولي', 'Bleu pétrole', 'Deep Teal'), hex: '#0b3a46' },
      { name: tr('ذهبي دافئ', 'Ambre doré', 'Warm Amber'), hex: '#f5a623' },
      { name: tr('عاجي نقي', 'Ivoire', 'Ivory'), hex: '#f7f4ee' }
    ],
    heading_font: 'Cairo',
    body_font: 'Tajawal'
  };
  S.C = [
    [tr('أحمد ولد محمد', 'Ahmed Ould Mohamed', 'Ahmed Ould Mohamed'), '22245112233', tr('متجر واحة العطور', 'Oasis Parfums', 'Oasis Perfumes'), tr('زبون VIP - يفضل الدفع عبر Bankily', 'Client VIP - préfère Bankily', 'VIP Client - prefers Bankily'), 'c1'],
    [tr('فاطمة بنت سالم', 'Fatima Mint Salem', 'Fatima Mint Salem'), '22236445566', tr('مخبز النخيل', 'Boulangerie Al-Nakheel', 'Al-Nakheel Bakery'), tr('تجديد شهري كل 5 في الشهر', 'Renouvellement le 5 du mois', 'Monthly renewal on the 5th'), 'c2'],
    [tr('شركة الساحل للخدمات', 'Sahel Services SARL', 'Sahel Services Ltd'), '22222778899', tr('لوجستيك ونقل', 'Logistique & Transport', 'Logistics & Transport'), '', 'c3'],
    [tr('مريم منت الشيخ', 'Mariem Mint Cheikh', 'Mariem Mint Cheikh'), '22241990011', tr('بوتيك أناقة', 'Boutique Élégance', 'Elegance Boutique'), '', 'c4'],
    [tr('سيدي ولد عبد الله', 'Sidi Ould Abdallah', 'Sidi Ould Abdallah'), '22248332211', tr('مطعم الأصالة', 'Restaurant Al-Assala', 'Al-Assala Restaurant'), tr('دفع منتظم عبر Sedad', 'Paiement régulier via Sedad', 'Regular Sedad payer'), 'c5']
  ];
  S.P = [
    { id: 'p1', name: p1Name, url: '', cat: tr('عطور', 'Parfums', 'Perfumes'), price: 15000, cost: 9500, qty: 18, minQty: 5, soldQty: 6, photo: 'assets/ico-services.jpg', cycle: 'campaign', status: 'available', client: '', end: '' },
    { id: 'p2', name: p2Name, url: '', cat: tr('إكسسوارات', 'Accessoires', 'Accessories'), price: 8000, cost: 4800, qty: 12, minQty: 4, soldQty: 5, photo: 'assets/ico-wallet.jpg', cycle: 'monthly', status: 'available', client: '', end: '' },
    { id: 'p3', name: p3Name, url: '', cat: tr('هدايا', 'Cadeaux', 'Gifts'), price: 4500, cost: 2800, qty: 2, minQty: 4, soldQty: 8, photo: 'assets/ico-clock.jpg', cycle: 'weekly', status: 'available', client: '', end: '' },
    { id: 'p4', name: p4Name, url: '', cat: tr('هدايا', 'Cadeaux', 'Gifts'), price: 6000, cost: 3600, qty: 10, minQty: 3, soldQty: 4, photo: 'assets/ico-pro.jpg', cycle: 'campaign', status: 'available', client: '', end: '' },
    { id: 'p5', name: p5Name, url: '', cat: tr('مكتبية', 'Papeterie', 'Stationery'), price: 3500, cost: 1900, qty: 0, minQty: 3, soldQty: 9, photo: 'assets/ico-invoice.jpg', cycle: 'campaign', status: 'available', client: '', end: '' }
  ];
  S.STOCK_INVS = [
    {
      number: 'STK-101',
      date: day(-5),
      supplier: tr('مؤسسة التوريد المركزية - نواكشوط', 'Centrale Distribution - Nouakchott', 'Central Supply - Nouakchott'),
      notes: tr('دفعة بضاعة بداية الشهر', 'Lot début de mois', 'Start-of-month stock batch'),
      items: [
        { name: p1Name, qty: 20, cost: 9500, price: 15000 },
        { name: p2Name, qty: 15, cost: 4800, price: 8000 }
      ],
      totalCost: 262000,
      totalRetail: 420000
    }
  ];
  S.V = [
    {
      id: 'v1', n: 'RW-101', c: 0, p: 0, desc: p1Name,
      items: [{ id: 'i1', service_id: 'p1', description: p1Name, unit_price: 15000 }],
      t: 15000, due: day(-2), created_at: day(-4), draft: false,
      pay: [{ id: 'pay1', a: 15000, m: 'bankily', d: day(-1), r: 'BNK-9921' }]
    },
    {
      id: 'v2', n: 'RW-102', c: 1, p: 1, desc: p2Name,
      items: [
        { id: 'i2', service_id: 'p2', description: p2Name, unit_price: 8000 },
        { id: 'i3', service_id: 'p3', description: p3Name, unit_price: 4500 }
      ],
      t: 12500, due: day(-3), created_at: day(-10), draft: false,
      pay: [{ id: 'pay2', a: 6000, m: 'sedad', d: day(-5), r: 'SD-4410' }]
    },
    {
      id: 'v3', n: 'RW-103', c: 2, p: 3, desc: p4Name,
      items: [{ id: 'i4', service_id: 'p4', description: p4Name, unit_price: 6000 }],
      t: 6000, due: day(4), created_at: day(-2), draft: false,
      pay: []
    },
    {
      id: 'v4', n: 'RW-104', c: 4, p: 4, desc: p5Name,
      items: [
        { id: 'i5', service_id: 'p5', description: p5Name, unit_price: 3500 },
        { id: 'i6', service_id: 'p3', description: p3Name, unit_price: 4500 }
      ],
      t: 8000, due: day(2), created_at: day(-1), draft: false,
      pay: [{ id: 'pay3', a: 4000, m: 'masrvi', d: day(-1), r: 'MSR-210' }]
    },
    {
      id: 'v5', n: 'RW-105', c: 3, p: 1, desc: p2Name,
      items: [{ id: 'i7', service_id: 'p2', description: p2Name, unit_price: 8000 }],
      t: 8000, due: day(10), created_at: day(0), draft: true,
      pay: []
    }
  ];
  S.EX = [
    { id: 'e1', title: tr('[إيجار] إيجار المحل الشهري', '[Loyer] Loyer mensuel boutique', '[Rent] Monthly shop rent'), amount: 4500, spent_on: day(-8) },
    { id: 'e2', title: tr('[إنترنت وفواتير] فاتورة الكهرباء والإنترنت', '[Factures] Électricité & Internet', '[Utilities] Electricity & Internet'), amount: 1200, spent_on: day(-4) },
    { id: 'e3', title: tr('[مشتريات] تغليف وأكياس هدايا للمحل', '[Achats] Emballages & sacs cadeaux', '[Supplies] Gift bags & packaging'), amount: 1800, spent_on: day(-2) },
    { id: 'e4', title: tr('[مشتريات] مستلزمات فواتير وطباعة', '[Achats] Fournitures & impression', '[Supplies] Receipt paper & printing'), amount: 950, spent_on: day(-1) }
  ];
  S.CHAT = [
    { role: 'user', content: tr('لخّص لي وضع الفواتير والديون', 'Résume mes factures et créances', 'Summarize my invoices and debts') },
    {
      role: 'assistant',
      content: tr(
        `ملخص سريع لفواتير **${shopName}**:\n• إجمالي الفواتير: **5** (تشمل فاتورة متأخرة ومسودة).\n• المتبقي غير المسدد: **16,500 أوقية**.\nاضغط «رتّب الآن» لترتيب الفواتير حسب الأولوية.`,
        `Résumé rapide pour **${shopName}** :\n• Total des factures : **5** (dont 1 en retard et 1 brouillon).\n• Reste à encaisser : **16,500 MRU**.\nCliquez pour trier les factures par priorité.`,
        `Quick summary for **${shopName}**:\n• Total invoices: **5** (including 1 overdue and 1 draft).\n• Remaining to collect: **16,500 MRU**.\nClick below to sort invoices by priority.`
      ),
      actions: [{ type: 'sort_invoices', by: 'status' }, { type: 'filter', status: 'overdue' }]
    }
  ];
  S.WA = {
    loaded: true,
    configured: true,
    server_checked: true,
    server_online: true,
    brand_agent_ready: false,
    connection_mode: 'qr',
    qr_connected: false,
    qr_anti_ban: true,
    auto_mark_paid: true,
    qr_status: 'idle',
    qr_data_url: null,
    qr_pairing_code: null,
    qr_error: '',
    phone_number_id: '109876543210987',
    display_phone: '22246123456',
    has_token: true,
    admin_enabled: true,
    shop_enabled: true,
    auto_issue: false,
    alerts: [],
    direct_phone: '',
    direct_client_name: '',
    direct_img: '',
    direct_img_mime: 'image/jpeg',
    direct_sending: false,
    direct_result: null,
    greeting: tr(
      `مرحبًا بك في ${shopName}! التوصيل والتسليم متاح داخل نواكشوط.`,
      `Bienvenue chez ${shopName} ! Livraison disponible à Nouakchott.`,
      `Welcome to ${shopName}! Delivery available across Nouakchott.`
    ),
    trial_used: 0,
    monthly_used: startPlan === 'basic' ? 0 : 4,
    monthly_limit: 100,
    messages: [
      {
        direction: 'out',
        body: tr(
          `أهلًا بك في ${shopName}! ${p4Name} سعره 6,000 أوقية. هل ترغب بتأكيد الطلب؟`,
          `Bienvenue chez ${shopName} ! ${p4Name} coûte 6,000 MRU. Souhaitez-vous confirmer la commande ?`,
          `Welcome to ${shopName}! ${p4Name} is 6,000 MRU. Would you like to confirm the order?`
        ),
        customer_name: 'Sidi',
        created_at: new Date().toISOString()
      },
      {
        direction: 'in',
        body: tr(
          `السلام عليكم، بكم ${p4Name}؟`,
          `Bonjour, quel est le prix de ${p4Name} ?`,
          `Hello, how much is ${p4Name}?`
        ),
        customer_name: 'Sidi',
        created_at: new Date().toISOString()
      }
    ]
  };
}

export function refreshDemoLocale() {
  if (!S.DEMO) return;
  const defaultShops = ['متجر الشنقيطي', 'Boutique Chinguetti', 'Chinguetti Shop', 'رواج', 'Rawaj'];
  const defaultOwners = ['محمد ولد الشنقيطي', 'Mohamed Ould Chinguetti'];
  const curShop = String(S.BIZ || '').trim();
  const curOwner = String(S.BZ?._owner_name || '').trim();
  const hasCustomEdits =
    (curShop && !defaultShops.includes(curShop)) ||
    (curOwner && !defaultOwners.includes(curOwner)) ||
    Boolean(S.BZ?._avatar || S.BZ?._brand_slogan || S.BZ?._brand_color) ||
    S.V.length !== 5 ||
    S.P.length !== 5 ||
    S.C.length !== 5;
  if (hasCustomEdits) {
    if (!curShop || defaultShops.includes(curShop)) {
      S.BIZ = tr('متجر الشنقيطي', 'Boutique Chinguetti', 'Chinguetti Shop');
    }
    if (!curOwner || defaultOwners.includes(curOwner)) {
      const nextOwner = tr('محمد ولد الشنقيطي', 'Mohamed Ould Chinguetti', 'Mohamed Ould Chinguetti');
      S.BZ._owner_name = nextOwner;
      S.USER = { ...(S.USER || {}), ownerName: nextOwner };
    }
    return;
  }
  const wasStarter = isStarter();
  populateDemoData(S.PLAN);
  if (wasStarter) {
    S.BZ._plan_tier = 'starter';
    S.BZ._trial_revoked = true;
  }
}

export function enterDemo(startPlan = 'pro') {
  resetApp();
  S.DEMO = true;
  S.PLAN = startPlan === 'pro' ? 'pro' : 'basic';
  S.WS = 'demo-ws';
  if (startPlan === 'basic') {
    localStorage.removeItem('rawaj_pro_trial_start_demo-ws');
    localStorage.removeItem('rawaj_pro_trial_demo-ws');
  }
  populateDemoData(S.PLAN);
  if (startPlan === 'starter') {
    S.BZ._plan_tier = 'starter';
    S.BZ._trial_revoked = true;
  }
  document.getElementById('sidebar').hidden = false;
  document.getElementById('nav').hidden = false;
  document.getElementById('quickInvBtn').hidden = false;
  updateDemoBanner();
  S.tab = 0;
  window.render();
  scrollTo(0, 0);
  toast(startPlan === 'pro'
    ? tr('مرحبًا بك في المعاينة — الباقة الاحترافية ✦', 'Bienvenue en mode démo — Pro ✦', 'Welcome to Demo Mode — Pro ✦')
    : startPlan === 'starter'
      ? tr('مرحبًا بك في المعاينة — باقة التاجر (600 أوقية)', 'Bienvenue en mode démo — Starter (600 MRU)', 'Welcome to Demo Mode — Starter (600 MRU)')
      : tr('مرحبًا بك في المعاينة — الباقة الأساسية', 'Bienvenue en mode démo — Basic', 'Welcome to Demo Mode — Basic'));
}

export function exitDemo() {
  S.DEMO = false;
  document.getElementById('demoBanner').hidden = true;
  resetApp();
  window.login();
}
