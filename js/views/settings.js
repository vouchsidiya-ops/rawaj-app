import { S, isPro, run, resetApp } from '../state.js';
import { esc, f, L, PAYK, open_, fail, ok, sum, toast, SITE_URL, getApiBase, apiUrl, pwInput } from '../utils.js';
import { t, getLang } from '../i18n.js';
import { ico } from '../icons.js';
import { plansComparisonHTML, requirePro, proTag, supportWaLink, SUPPORT_PHONE_DISPLAY } from '../plans.js';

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
      <button type="button" onclick="navigator.clipboard.writeText('${esc(url)}');toast('✓')">نسخ / Copy</button>
    </div>
  `);
}

export function more() {
  const lang = getLang();
  const curTheme = localStorage.getItem('rawaj_theme') === 'dark' ? t('theme_dark') : localStorage.getItem('rawaj_theme') === 'light' ? t('theme_light') : t('theme_auto');
  const planBadge = S.ADM ? 'Admin' : isPro() ? 'PRO' : 'Basic';

  return `
    <div class="set-group-title" style="margin-top:2px">${t('set_grp_lang')}</div>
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
  `;
}

export function exportBackup() {
  if (!requirePro(
    'النسخ الاحتياطي الكامل (JSON)',
    'احفظ نسخة احتياطية كاملة من عملائك وفواتيرك ومصروفاتك على جهازك بضغطة زر في الباقة الاحترافية.'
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
  toast('تم تنزيل النسخة الاحتياطية');
}

export function plans() {
  open_(`
    <h2 style="margin-bottom:10px">اختر باقتك في رَواج</h2>
    ${plansComparisonHTML(true)}
  `);
}

export function bizForm() {
  open_(`
    <h2>بيانات المحل وحسابات الدفع</h2>
    <p class="mut">تظهر على الفاتورة وفي بطاقة الدفع الرقمية ورسائل واتساب.</p>
    <form onsubmit="saveBiz(event)">
      ${Object.entries(PAYK).map(([k, l]) => `<label>${l}<input name="${k}" maxlength="80" value="${esc(S.BZ[k] || '')}"></label>`).join('')}
      <button class="p mt-1" style="width:100%">حفظ</button>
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
        whatsapp: (row0.whatsapp && !/^22236000000$/.test(String(row0.whatsapp).replace(/\D/g, '')))
          ? row0.whatsapp
          : '22227690914'
      };
    }
  } catch (_) {}
}

export function settings() {
  open_(`
    <h2>إعدادات الباقة</h2>
    <form onsubmit="saveSettings(event)">
      <label>سعر الباقة الاحترافية <input name="price" value="${esc(S.SET.pro_price)}" placeholder="مثال: 1,500 أوقية شهريًا"></label>
      <label>رقم واتساب لطلبات الترقية <input name="wa" dir="ltr" inputmode="tel" value="${esc(S.SET.whatsapp || '22227690914')}"></label>
      <button class="p">حفظ</button>
    </form>
    <h2>مفتاح الذكاء الاصطناعي</h2>
    <p class="mut">${S.SET.has_key ? 'المفتاح الحالي محفوظ. لتحديثه، الصق مفتاح Google AI Studio (AQ. / AIza) أو Claude (sk-ant-) هنا:' : 'الصق مفتاح Google AI Studio (AQ. / AIza) أو Claude (sk-ant-) كاملًا بدون مسافات.'}</p>
    <form onsubmit="saveKey(event)">
      <label>مفتاح API ${pwInput({ name: 'k', minlength: 20, required: true, autocomplete: 'off', placeholder: 'AIza... / sk-ant-...' })}</label>
      <p id="err" class="overdue"></p>
      <div class="row-start">
        <button class="p">حفظ المفتاح</button>
        <button type="button" onclick="testAgentSpeed()">اختبار سرعة مساعد الفواتير ⚡</button>
      </div>
    </form>
    <p id="aiTestRes" class="mut mt-1"></p>
    <h2>رابط خادم رَواج الحي (QR + واتساب + المساعد)</h2>
    <p class="mut">عند النشر على Render أو Cloud Run، الصق الرابط هنا لتشغيل رمز QR الحي ومساعد الفواتير.</p>
    <form onsubmit="saveApiServer(event)">
      <label>رابط الخادم (HTTPS) <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app.onrender.com"></label>
      <button class="acc sm mt-1">حفظ واختبار الخادم</button>
    </form>
  `);
}

export async function testAgentSpeed() {
  const out = document.getElementById('aiTestRes');
  if (out) out.textContent = 'جارٍ قياس سرعة الاستجابة…';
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
    if (out) out.innerHTML = `<span class="paid">نجح الاختبار في ${(ms / 1000).toFixed(1)} ثانية ✓ (${esc(data.model || 'AI')})</span>`;
  } catch (e) {
    if (out) out.innerHTML = `<span class="overdue">فشل: ${esc(e?.message || e)}</span>`;
  }
}

export async function saveSettings(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  try {
    ok(await S.db.rpc('admin_save_settings', x));
    await reloadSet();
    open_('<p class="paid">تم الحفظ.</p>');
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
  if (/\s/.test(k)) return err('المفتاح فيه مسافات أو سطور — انسخه كاملًا بدون مسافات.');
  if (!/^(AQ\.|AIza|sk-ant-)/.test(k) || k.length < 30) return err('المفتاح غير مكتمل أو غير صالح.');
  try {
    ok(await S.db.rpc('admin_set_ai_key', { k }));
    await reloadSet();
    window.render();
    open_('<p class="paid">حُفظ المفتاح. جرّب المساعد من تبويب «مساعد الفواتير».</p>');
  } catch (err) {
    document.getElementById('dlg').close();
    fail(err);
  }
}

function calcAccTrial(a) {
  if (a.plan === 'pro') return { state: 'pro', label: 'PRO ✦' };
  const ta = a.transfer_accounts || {};
  const days = Number(ta._trial_days || 0) >= 1 ? Number(ta._trial_days) : 14;
  const durMs = days * 24 * 60 * 60 * 1000;
  if (ta._trial_revoked) return { state: 'revoked', label: 'التجربة مسحوبة' };
  if (!ta._trial_started_at) return { state: 'eligible', label: `مؤهل لعرض ${days} يوم` };
  const startMs = Date.parse(ta._trial_started_at);
  if (!Number.isFinite(startMs)) return { state: 'eligible', label: `مؤهل لعرض ${days} يوم` };
  const rem = (startMs + durMs) - Date.now();
  if (rem <= 0) return { state: 'expired', label: `انتهى العرض (${days} يوم)` };
  const hrs = Math.max(1, Math.ceil(rem / 3600000));
  const d = Math.floor(hrs / 24);
  const h = hrs % 24;
  return {
    state: 'active',
    label: d >= 1 ? `عرض نشط (متبقي ${d}ي ${h}س)` : `عرض نشط (متبقي ${hrs}س)`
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

  // Also fetch workspace metadata (trial state, signup source, phone, newly self-registered accounts)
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

  // Include any newly self-registered workspaces not yet returned by admin_accounts RPC
  for (const m of metaById.values()) {
    if (m.workspace_id === S.WS) continue;
    const ta = m.transfer_accounts || {};
    merged.unshift({
      workspace_id: m.workspace_id,
      name: m.name || 'متجر جديد',
      email: ta._signup_email || 'مسجّل من الموقع',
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
    toast(!cur ? `تم تفعيل وكيل واتساب لـ ${a.name} ✓` : `تم إيقاف وكيل واتساب لـ ${a.name}`);
  } catch (e) {
    fail(e);
  }
}

export async function setAccountTrial(i, action = 'grant', days = 2) {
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
      ? `تم سحب التجربة المجانية عن «${a.name}»`
      : `تم تفعيل العرض المجاني (${days} يوم) لحساب «${a.name}» ✓`);
  } catch (e) {
    fail(e);
  }
}

export function renameAccountForm(i) {
  const a = S.A[i];
  if (!a) return;
  open_(`
    <h2>تعديل اسم المتجر</h2>
    <form onsubmit="saveAccountName(event, ${i})">
      <label>الاسم الجديد للمتجر
        <input name="name" required maxlength="80" value="${esc(a.name)}">
      </label>
      <button class="p mt-1" style="width:100%">حفظ الاسم</button>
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
    toast('تم تحديث اسم المتجر ✓');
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
    tr: calcAccTrial(a),
    isNew: isNewSignup(a),
    phone: a.transfer_accounts?.phone || ''
  }));

  const list = enriched.filter(({ a, tr, isNew, phone }) => {
    const matchQ = !q ||
      String(a.name || '').toLowerCase().includes(q) ||
      String(a.email || '').toLowerCase().includes(q) ||
      String(phone).includes(q);
    if (!matchQ) return false;
    if (flt === 'pro') return a.plan === 'pro';
    if (flt === 'trial') return a.plan !== 'pro' && tr.state === 'active';
    if (flt === 'basic') return a.plan !== 'pro';
    if (flt === 'new') return isNew || a.transfer_accounts?._signup_source === 'self';
    if (flt === 'off') return !a.active;
    return true;
  });

  const proCount = enriched.filter(x => x.a.plan === 'pro').length;
  const trialCount = enriched.filter(x => x.tr.state === 'active').length;
  const newCount = enriched.filter(x => x.isNew || x.a.transfer_accounts?._signup_source === 'self').length;
  const totalVol = sum(S.A.map(a => +a.collected || 0));

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">إدارة حسابات العملاء (${S.A.length})</h2>
          <div class="mut">${proCount} PRO · ${trialCount} عرض مجاني · ${newCount} تسجيل جديد · تحصيل ${f(totalVol)}</div>
        </div>
      </div>
      <button class="p" onclick="accForm()">+ حساب عميل</button>
    </div>

    <div class="filter-bar">
      <button class="filter-pill ${flt === 'all' ? 'on' : ''}" onclick="S.accFilter='all';render()">الكل (${S.A.length})</button>
      <button class="filter-pill ${flt === 'new' ? 'on' : ''}" onclick="S.accFilter='new';render()">تسجيل جديد (${newCount})</button>
      <button class="filter-pill ${flt === 'pro' ? 'on' : ''}" onclick="S.accFilter='pro';render()">PRO ✦ (${proCount})</button>
      <button class="filter-pill ${flt === 'trial' ? 'on' : ''}" onclick="S.accFilter='trial';render()">عرض مجاني (${trialCount})</button>
      <button class="filter-pill ${flt === 'basic' ? 'on' : ''}" onclick="S.accFilter='basic';render()">الأساسية</button>
      <button class="filter-pill ${flt === 'off' ? 'on' : ''}" onclick="S.accFilter='off';render()">موقوف</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.accSearch)}" placeholder="ابحث باسم المحل أو البريد أو رقم الهاتف..." oninput="S.accSearch=this.value;render()">
    </div>

    ${list.map(({ a, i, tr, isNew, phone }) => {
      const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0, has_token: false };
      const selfTag = a.transfer_accounts?._signup_source === 'self'
        ? '<span class="tag paid">سجّل من الموقع 🆕</span>'
        : isNew ? '<span class="tag unpaid">جديد</span>' : '';
      const payReq = a.transfer_accounts?._pro_payment_request;
      return `
      <div class="card item">
        <div class="row">
          <div class="row-start" style="gap:6px;flex-wrap:wrap">
            <strong style="font-size:17px">${esc(a.name)}</strong>
            ${a.plan === 'pro' ? '<span class="pro-pill">PRO ✦</span>' : '<span class="tag draft">أساسية</span>'}
            ${a.plan !== 'pro' ? `<span class="tag ${tr.state === 'active' ? 'paid' : tr.state === 'revoked' || tr.state === 'expired' ? 'overdue' : 'unpaid'}">${esc(tr.label)}</span>` : ''}
            ${selfTag}
          </div>
          <span class="tag ${a.active ? 'paid' : 'overdue'}">${a.active ? 'مفعّل' : 'موقوف'}</span>
        </div>
        <div class="mut mt-1">
          <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
          العملاء ${a.clients} · الفواتير ${a.invoices} · المحصّل ${f(+a.collected || 0)} · واتساب: ${waInfo.admin_enabled ? `${waInfo.monthly_used}/100` : 'موقوف'}
        </div>
        ${payReq && a.plan !== 'pro' ? `
          <div class="mro-warn" style="margin-top:8px">
            طلب تفعيل Pro (${esc(payReq.method || '')} · ${esc(payReq.amount || '')} · رقم العملية: <bdi dir="ltr">${esc(payReq.ref || '')}</bdi>)
          </div>
        ` : ''}
        <div class="row-start mt-2" style="flex-wrap:wrap">
          <button class="sm ${a.plan === 'pro' ? '' : 'acc'}" onclick="setPlan(${i})">${a.plan === 'pro' ? 'إرجاع للأساسية' : '✦ تفعيل PRO'}</button>
          ${a.plan !== 'pro' ? `
            <button class="sm p" onclick="setAccountTrial(${i},'grant',14)">تجربة مجانية (14 يوماً)</button>
            <button class="sm" onclick="setAccountTrial(${i},'grant',30)">تمديد 30 يوماً</button>
            ${tr.state !== 'revoked' ? `<button class="sm danger" onclick="setAccountTrial(${i},'revoke')">إيقاف التجربة</button>` : ''}
          ` : ''}
          <button class="sm ${waInfo.admin_enabled ? 'danger' : 'p'}" onclick="toggleAdminWa(${i})">${waInfo.admin_enabled ? 'إيقاف الوكيل' : 'تفعيل الوكيل'}</button>
          <button class="sm" onclick="detail(${i})">إدارة ومعاينة</button>
          <button class="sm" onclick="resetForm(${i})">كلمة سر</button>
          <button class="sm ${a.active ? 'danger' : 'p'}" onclick="toggle(${i})">${a.active ? 'إيقاف الحساب' : 'تفعيل الحساب'}</button>
        </div>
      </div>
    `;
    }).join('') || '<p class="mut">لا توجد حسابات مطابقة. اضغط «+ حساب عميل» أو حدّث الصفحة.</p>'}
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
    toast(nextPlan === 'pro' ? `تم تفعيل باقة PRO لحساب «${a.name}» بنجاح ✦` : `تم تحويل «${a.name}» إلى الباقة الأساسية`);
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
    toast(nextActive ? `تم تفعيل حساب «${a.name}» ✓` : `تم إيقاف حساب «${a.name}»`);
  } catch (e) {
    fail(e);
  }
}

export async function detail(i) {
  const a = S.A[i];
  if (!a) return;
  const tr = calcAccTrial(a);
  const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0 };
  const phone = a.transfer_accounts?.phone || '';
  try {
    let d = { clients: [], invoices: [], services: [], payments: [] };
    try {
      d = ok(await S.db.rpc('admin_account_detail', { w: a.workspace_id })) || d;
    } catch (_) {}

    open_(`
      <h2>إدارة حساب: ${esc(a.name)}</h2>
      <div class="mut" style="margin-bottom:10px">
        <bdi>${esc(a.email)}</bdi>${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}<br>
        الباقة: <strong>${a.plan === 'pro' ? 'الاحترافية PRO ✦' : `الأساسية (${esc(tr.label)})`}</strong> · الحالة: <strong>${a.active ? 'مفعّل' : 'موقوف'}</strong>
      </div>

      <div class="card" style="background:var(--surface-2);padding:12px;margin-bottom:12px">
        <strong style="display:block;margin-bottom:8px">التحكم السريع بالحساب</strong>
        <div class="row-start" style="flex-wrap:wrap;gap:6px">
          <button class="sm ${a.plan === 'pro' ? '' : 'acc'}" onclick="setPlan(${i})">${a.plan === 'pro' ? 'تحويل للأساسية' : '✦ تفعيل باقة PRO'}</button>
          ${a.plan !== 'pro' ? `
            <button class="sm p" onclick="setAccountTrial(${i},'grant',14)">تفعيل تجربة 14 يوماً</button>
            <button class="sm" onclick="setAccountTrial(${i},'grant',30)">تمديد 30 يوماً</button>
            <button class="sm danger" onclick="setAccountTrial(${i},'revoke')">إيقاف التجربة</button>
          ` : ''}
          <button class="sm ${waInfo.admin_enabled ? 'danger' : 'p'}" onclick="toggleAdminWa(${i})">${waInfo.admin_enabled ? 'إيقاف وكيل واتساب' : 'تفعيل وكيل واتساب'}</button>
          <button class="sm" onclick="renameAccountForm(${i})">تعديل الاسم</button>
          <button class="sm" onclick="linkForm(${i})">إرسال رابط دخول</button>
          <button class="sm" onclick="resetForm(${i})">تغيير كلمة السر</button>
          <button class="sm ${a.active ? 'danger' : 'p'}" onclick="toggle(${i})">${a.active ? 'إيقاف الحساب' : 'تفعيل الحساب'}</button>
        </div>
      </div>

      <h3>العملاء (${(d.clients || []).length})</h3>
      <table>${(d.clients || []).map(c => `<tr><td>${esc(c.name)}</td><td><bdi>${esc(c.whatsapp || '')}</bdi></td></tr>`).join('') || '<tr><td>لا يوجد</td></tr>'}</table>
      <h3>الفواتير (${(d.invoices || []).length})</h3>
      <table>${(d.invoices || []).map(v => `<tr><td>${esc(v.number)} · ${esc(v.client)}<div class="mut">${L[v.status] || v.status}</div></td><td>${f(+v.total)}<div class="mut">المتبقي ${f(+v.remaining)}</div></td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
      <h3>الخدمات (${(d.services || []).length})</h3>
      <table>${(d.services || []).map(x => `<tr><td>${esc(x.name)}</td><td>${f(+x.price)}</td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
      <h3>الدفعات (${(d.payments || []).length})</h3>
      <table>${(d.payments || []).map(x => `<tr><td>${esc(x.number)} · ${x.date}</td><td>${f(+x.amount)}</td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
    `);
  } catch (e) { fail(e); }
}

function pwBlock() {
  return `<label>كلمة السر (6 أحرف أو أرقام على الأقل)${pwInput({ name: 'password', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><p id="err" class="overdue"></p>`;
}

export function accForm() {
  open_(`<h2>حساب عميل جديد</h2><form onsubmit="adminCall(event,{action:'create'})"><label>اسم المحل<input name="name" required></label><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required></label><label>البريد الإلكتروني (اختياري)<input name="email" type="email" dir="ltr" placeholder="اختياري"></label>${pwBlock()}<button class="p">إنشاء الحساب</button></form>`);
}

export function resetForm(i) {
  const a = S.A[i];
  const phone = a?.transfer_accounts?.phone || '';
  open_(`<h2>كلمة سر جديدة: ${esc(a.name)}</h2><form onsubmit="adminCall(event,{action:'password',user_id:'${a.user_id || ''}',email:'${esc(a.email)}'})"><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" value="${esc(phone)}" required></label>${pwBlock()}<button class="p">حفظ وإرسال عبر واتساب</button></form>`);
}

export async function invite(email, waNumStr, password) {
  const r = await S.db.functions.invoke('admin-users', { body: { action: 'link', email } });
  const link = location.origin + location.pathname;
  let n = waNumStr.replace(/\D/g, '');
  if (n.length === 8) n = '222' + n;
  if (r.error) {
    const msg0 = `السلام عليكم، حسابك في رواج جاهز.\nادخل من هنا: ${link}\nرقم الواتساب: +${n}` + (password ? `\nكلمة السر: ${password}\nغيّرها بعد الدخول.` : '');
    return open_(`<p class="overdue">تعذّر إنشاء الرابط المباشر. ستحوي الرسالة بيانات الدخول فقط.</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg0)}">إرسال عبر واتساب</a></p>`);
  }
  const t = r.data && r.data.token;
  const msg = `السلام عليكم، حسابك في رواج جاهز.` + (t ? `\nادخل مباشرة:\n${link}#t=${t}\n` : '') + `\nوفي أي وقت: ${link}\nرقم الواتساب: +${n}` + (password && !t ? `\nكلمة السر: ${password}` : '');
  open_(`<p class="paid">جاهز للإرسال.</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg)}">إرسال عبر واتساب</a></p>`);
}

export function linkForm(i) {
  const a = S.A[i];
  const phone = a?.transfer_accounts?.phone || '';
  open_(`<h2>إرسال رابط دخول: ${esc(a.name)}</h2><form onsubmit="event.preventDefault();invite(S.A[${i}].email,this.wa.value)"><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" value="${esc(phone)}" required></label><button class="p">تجهيز الرابط</button></form>`);
}

export async function adminCall(e, extra) {
  e.preventDefault();
  if (S.busy) return;
  S.busy = true;
  const form = e.target;
  const box = form.querySelector('#err');
  box.textContent = 'جارٍ الحفظ…';
  try {
    const x = { ...Object.fromEntries(new FormData(form)), ...extra };
    if (!x.email && x.wa) {
      let digits = String(x.wa).replace(/\D/g, '');
      if (digits.length === 8) digits = '222' + digits;
      x.email = `wa${digits}@rawaj.app`;
    }
    const r = await S.db.functions.invoke('admin-users', { body: x });
    if (r.error) {
      let m = r.error.message;
      try { m = (await r.error.context.json()).error || m; } catch (_) {}
      box.textContent = m;
      return;
    }
    try {
      await loadAcc();
      await invite(x.email.trim(), x.wa, x.password);
    } catch (err) {
      box.textContent = 'تم إنشاء الحساب، لكن تعذّر إرسال الرابط: ' + (err.message || err);
    }
  } finally {
    S.busy = false;
  }
}

export function passForm() {
  open_(`<h2>تغيير كلمة السر</h2><form onsubmit="savePass(event)"><label>كلمة السر الجديدة${pwInput({ name: 'a', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><label>أعد كتابتها${pwInput({ name: 'b', minlength: 6, required: true, autocomplete: 'new-password', placeholder: '••••••' })}</label><p id="err" class="overdue"></p><button class="p">حفظ</button></form>`);
}

export async function savePass(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const box = e.target.querySelector('#err');
  if (x.a !== x.b) { box.textContent = 'الكلمتان غير متطابقتين.'; return; }
  const r = await S.db.auth.updateUser({ password: x.a });
  if (r.error) { box.textContent = r.error.message; return; }
  open_('<p class="paid">تم تغيير كلمة السر.</p>');
}

export async function logout() {
  if (S.db) await S.db.auth.signOut();
  resetApp();
  window.login();
}
