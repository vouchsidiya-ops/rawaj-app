import { S, isPro, run, resetApp } from '../state.js';
import { esc, f, L, FONTS, PAYK, IMG_OK, font, hex, logoURL, open_, fail, ok, sum, toast, SITE_URL, getApiBase, setApiBase, apiUrl } from '../utils.js';
import { plansComparisonHTML, requirePro, proTag } from '../plans.js';
import { applyBrand } from './studio.js';

const row = (t, fn, x = '‹') => `<button onclick="${fn}"><span>${t}</span><span class="mut">${x}</span></button>`;

export function siteLinkModal() {
  const url = SITE_URL;
  open_(`
    <h2>رابط موقع رواج</h2>
    <p class="mut">شارك رابط منصة <strong>رواج</strong> مع تجارك أو افتحه مباشرة:</p>
    <div class="row mt-1" style="background:var(--surface-2);padding:10px 12px;border-radius:12px">
      <a href="${esc(url)}" target="_blank" rel="noopener" style="font-weight:800;color:var(--pri);text-decoration:none;flex:1">رواج — <bdi dir="ltr" style="font-weight:600;font-size:13px">${esc(url)}</bdi></a>
    </div>
    <div class="row-start mt-2">
      <a class="btn p" target="_blank" rel="noopener" href="${esc(url)}">فتح موقع رواج</a>
      <button type="button" onclick="navigator.clipboard.writeText('${esc(url)}');toast('تم نسخ رابط رواج ✓')">نسخ الرابط</button>
    </div>
  `);
}

export function more() {
  const curTheme = localStorage.getItem('rawaj_theme') === 'dark' ? 'داكن' : localStorage.getItem('rawaj_theme') === 'light' ? 'فاتح' : 'تلقائي';
  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-pro.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">الإعدادات والمزيد</h2>
          <div class="mut">${S.ADM ? 'وضع إدارة المنصة' : isPro() ? 'الباقة الاحترافية مفعّلة بلا قيود ✦' : 'الباقة الأساسية — ارتقِ لإزالة القيود'}</div>
        </div>
      </div>
      ${!isPro() ? '<button class="acc sm" onclick="plans()">ترقية لـ PRO</button>' : ''}
    </div>

    <div class="menu">
      ${row('رابط الموقع: رواج 🌐', 'siteLinkModal()', 'فتح / نسخ')}
      ${row('وكيل واتساب الذكي ' + proTag(), 'go(8)')}
      ${row('كاشير البيع السريع ⚡ ' + proTag(), 'quickPOS()')}
      ${row('بطاقة الدفع الرقمية (بنكيلي / سداد)', 'paymentCardModal()')}
      ${row('التقارير والمصروفات ' + proTag(), 'go(7)')}
      ${row('شعار المتجر والهوية البصرية ' + proTag(), 'brandForm()')}
      ${row('بيانات المحل وحسابات الدفع', 'bizForm()')}
      ${row(S.ADM ? 'الصفحات' : 'الخدمات والمنتجات', 'go(2)')}
      ${row('الباقات والمقارنة', 'plans()', S.ADM ? 'إدارة' : isPro() ? 'احترافية PRO' : 'أساسية · ترقية')}
      ${row('المظهر (فاتح / داكن)', 'cycleTheme();render()', curTheme)}
      ${row('نسخ احتياطي للبيانات (JSON) ' + proTag(), 'exportBackup()')}
      ${S.ADM ? row('حسابات العملاء (التجار)', 'go(4)') + row('إعدادات المنصة ومفتاح الذكاء الاصطناعي', 'settings()') : ''}
      ${!S.DEMO ? row('تغيير كلمة السر', 'passForm()') : ''}
      ${row(S.DEMO ? 'الخروج من المعاينة التجريبية' : 'تسجيل الخروج', S.DEMO ? 'exitDemo()' : 'logout()')}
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
    brand: S.BR,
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
    ${S.BR && isPro() ? '<p class="mt-2"><button class="danger" onclick="applyBrand(null)">إزالة الهوية من الحساب والفواتير</button></p>' : ''}
  `);
}

export function saveBiz(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  run(async () => {
    if (S.DEMO) {
      S.BZ = x;
      return;
    }
    ok(await S.db.from('workspaces').update({ transfer_accounts: x }).eq('id', S.WS));
  });
}

export function brandForm() {
  if (!requirePro(
    'شعارك وهويتك الخاصة على الفواتير',
    'في الباقة الاحترافية، ارفع شعار متجرك واختر ألوانك وخطك الخاص ليظهر على كل فاتورة وكشف حساب بدل علامة رَواج!'
  )) return;

  const c = (S.BR?.colors || []).map(x => hex(x.hex));
  S.UP = IMG_OK.test(S.BR?.logo_img || '') ? S.BR.logo_img : null;
  open_(`
    <h2>صورة الحساب والهوية البصرية</h2>
    <p class="mut">تظهر في حسابك وعلى فواتيرك وبطاقة الدفع الرقمية.</p>
    <form onsubmit="saveBrand(event)">
      <p style="text-align:center"><img id="pv" class="pv" alt="معاينة الشعار" src="${S.BR ? logoURL(S.BR) : ''}" ${S.BR ? '' : 'hidden'}></p>
      <label>الشعار أو صورة الحساب <input type="file" accept="image/png,image/jpeg,image/webp" onchange="pickLogo(this)"></label>
      <label>اسم البراند <input name="name" required maxlength="40" value="${esc(S.BR?.name || S.BIZ)}"></label>
      <label>العبارة التعريفية (اختياري) <input name="slogan" maxlength="60" value="${esc(S.BR?.slogan || '')}"></label>
      <div class="grid grid-2" style="margin-top:0">
        <label>اللون الرئيسي <input name="c1" type="color" value="${c[0] || '#0b3a46'}"></label>
        <label>اللون الثانوي <input name="c2" type="color" value="${c[1] || '#f5a623'}"></label>
      </div>
      <label>الخط <select name="font">${FONTS.map(x => `<option ${x === font(S.BR?.heading_font) ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <p id="err" class="overdue"></p>
      <button class="p mt-1" style="width:100%">حفظ</button>
    </form>
    ${S.BR ? '<p class="mt-2"><button class="danger" onclick="applyBrand(null)">إزالة الهوية</button></p>' : ''}
  `);
}

export async function pickLogo(input) {
  const file = input.files[0];
  if (!file) return;
  const box = input.form.querySelector('#err');
  const u = URL.createObjectURL(file);
  const im = new Image();
  im.src = u;
  try {
    await im.decode();
    const k = Math.min(1, 400 / Math.max(im.width, im.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * k));
    c.height = Math.max(1, Math.round(im.height * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    let d = c.toDataURL('image/png');
    if (d.length > 250000) {
      const g = c.getContext('2d');
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      d = c.toDataURL('image/jpeg', 0.85);
    }
    S.UP = d;
    const pv = input.form.querySelector('#pv');
    pv.src = d;
    pv.hidden = false;
    box.textContent = '';
  } catch (_) {
    box.textContent = 'تعذّر قراءة الصورة. اختر صورة PNG أو JPG.';
  } finally {
    URL.revokeObjectURL(u);
  }
}

export function saveBrand(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const box = e.target.querySelector('#err');
  if (!S.UP && !S.BR?.logo_svg) {
    box.textContent = 'اختر صورة الشعار أولًا.';
    return;
  }
  applyBrand({
    name: x.name.trim(),
    slogan: x.slogan.trim(),
    logo_svg: S.UP ? '' : S.BR.logo_svg,
    logo_img: S.UP || '',
    colors: [{ hex: x.c1 }, { hex: x.c2 }, { hex: '#ffffff' }],
    heading_font: x.font,
    body_font: x.font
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
    <h2>مفتاح الذكاء الاصطناعي (لإزالة الازدحام)</h2>
    <p class="mut">${S.SET.has_key ? 'المفتاح الحالي محفوظ في Vault. لإزالة ازدحام الطبقة المجانية، الصق مفتاح Google AI Studio مدفوعًا أو مفتاح Claude (sk-ant-) هنا:' : 'الصق مفتاح Google AI Studio (AQ. / AIza) أو Claude (sk-ant-) كاملًا بدون مسافات.'}</p>
    <form onsubmit="saveKey(event)">
      <label>مفتاح API <input name="k" type="password" dir="ltr" minlength="20" autocomplete="off" required></label>
      <p id="err" class="overdue"></p>
      <div class="row-start">
        <button class="p">حفظ المفتاح</button>
        <button type="button" onclick="testBrandSpeed()">اختبار سرعة الوكيل الآن ⚡</button>
      </div>
    </form>
    <p id="aiTestRes" class="mut mt-1"></p>
    <h2>رابط خادم رَواج الحي (QR + واتساب)</h2>
    <p class="mut">عند النشر على Cloud Run أو Render، الصق الرابط هنا لتشغيل رمز QR الحي حتى من GitHub Pages.</p>
    <form onsubmit="saveApiServer(event)">
      <label>رابط الخادم (HTTPS) <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app-xxxx.a.run.app"></label>
      <button class="acc sm mt-1">حفظ واختبار الخادم</button>
    </form>
  `);
}

export async function testBrandSpeed() {
  const out = document.getElementById('aiTestRes');
  if (out) out.textContent = 'جارٍ قياس سرعة الاستجابة…';
  const t0 = performance.now();
  try {
    let r;
    if (S.WA.server_online && S.WA.brand_agent_ready) {
      const { data: { session } } = await S.db.auth.getSession();
      const resp = await fetch(apiUrl('/api/brand-agent'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ workspace_id: S.WS, messages: [{ role: 'user', content: 'قل أهلًا في 3 كلمات فقط' }] })
      });
      r = { error: resp.ok ? null : new Error(`HTTP ${resp.status}`), data: await resp.json().catch(() => ({})) };
    } else {
      r = await S.db.functions.invoke('brand-agent', { body: { messages: [{ role: 'user', content: 'قل أهلًا في 3 كلمات فقط' }] } });
    }
    const ms = Math.round(performance.now() - t0);
    if (r.error) throw r.error;
    const liteWarn = r.data?.lite ? ' (استُخدم الاحتياطي — يُنصح بمفتاح مدفوع أو Claude)' : ' (استجابة مباشرة سريعة ✓)';
    if (out) out.innerHTML = `<span class="paid">نجح الاختبار في ${(ms / 1000).toFixed(1)} ثانية${liteWarn}</span>`;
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
    open_('<p class="paid">حُفظ المفتاح. جرّب الوكيل من تبويب «الهوية».</p>');
  } catch (err) {
    document.getElementById('dlg').close();
    fail(err);
  }
}

export async function loadAcc() {
  S.A = ok(await S.db.rpc('admin_accounts'));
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
  const cur = S.WA_ADM[a.workspace_id]?.admin_enabled ?? true;
  try {
    ok(await S.db.rpc('admin_set_whatsapp_enabled', { w: a.workspace_id, enabled: !cur }));
    await loadAcc();
    toast(!cur ? `تم تفعيل وكيل واتساب لـ ${a.name}` : `تم إيقاف وكيل واتساب لـ ${a.name}`);
  } catch (e) {
    fail(e);
  }
}

export function accounts() {
  const q = (S.accSearch || '').trim().toLowerCase();
  const list = S.A
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q));

  const proCount = S.A.filter(a => a.plan === 'pro').length;
  const totalVol = sum(S.A.map(a => +a.collected || 0));

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-clients.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">حسابات التجار (${S.A.length})</h2>
          <div class="mut">${proCount} احترافية PRO · إجمالي تحصيل التجار ${f(totalVol)}</div>
        </div>
      </div>
      <button class="p" onclick="accForm()">+ حساب تاجر</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.accSearch)}" placeholder="ابحث باسم المحل أو البريد الإلكتروني..." oninput="S.accSearch=this.value;render()">
    </div>

    ${list.map(({ a, i }) => {
      const waInfo = S.WA_ADM[a.workspace_id] || { admin_enabled: true, monthly_used: 0, has_token: false };
      return `
      <div class="card item">
        <div class="row">
          <div class="row-start" style="gap:8px">
            <strong style="font-size:17px">${esc(a.name)}</strong>
            ${a.plan === 'pro' ? '<span class="pro-pill">PRO ✦</span>' : '<span class="tag draft">أساسية</span>'}
            ${a.plan === 'pro' ? `<span class="tag ${waInfo.admin_enabled ? 'paid' : 'overdue'}">واتساب: ${waInfo.admin_enabled ? `${waInfo.monthly_used}/40` : 'موقوف'}</span>` : ''}
          </div>
          <span class="tag ${a.active ? 'paid' : 'overdue'}">${a.active ? 'مفعّل' : 'موقوف'}</span>
        </div>
        <div class="mut mt-1"><bdi>${esc(a.email)}</bdi><br>العملاء ${a.clients} · الفواتير ${a.invoices} · المحصّل ${f(+a.collected || 0)} · المتبقي ${f(+a.remaining || 0)}</div>
        <div class="row-start mt-2">
          <button class="sm" onclick="detail(${i})">معاينة</button>
          <button class="sm" onclick="linkForm(${i})">إرسال رابط</button>
          <button class="sm ${a.plan === 'pro' ? '' : 'acc'}" onclick="setPlan(${i})">${a.plan === 'pro' ? 'إرجاع للأساسية' : 'ترقية لـ PRO'}</button>
          ${a.plan === 'pro' ? `<button class="sm ${waInfo.admin_enabled ? 'danger' : 'p'}" onclick="toggleAdminWa(${i})">${waInfo.admin_enabled ? 'إيقاف واتساب' : 'تفعيل واتساب'}</button>` : ''}
          <button class="sm" onclick="resetForm(${i})">كلمة سر</button>
          <button class="sm ${a.active ? 'danger' : 'p'}" onclick="toggle(${i})">${a.active ? 'إيقاف' : 'تفعيل'}</button>
        </div>
      </div>
    `;
    }).join('') || '<p class="mut">لا توجد حسابات مطابقة.</p>'}
  `;
}

export async function setPlan(i) {
  try {
    ok(await S.db.rpc('admin_set_plan', { w: S.A[i].workspace_id, p: S.A[i].plan === 'pro' ? 'basic' : 'pro' }));
    await loadAcc();
  } catch (e) { fail(e); }
}

export async function toggle(i) {
  try {
    ok(await S.db.rpc('admin_set_active', { w: S.A[i].workspace_id, a: !S.A[i].active }));
    await loadAcc();
  } catch (e) { fail(e); }
}

export async function detail(i) {
  try {
    const d = ok(await S.db.rpc('admin_account_detail', { w: S.A[i].workspace_id }));
    open_(`
      <h2>${esc(S.A[i].name)}</h2>
      <h3>العملاء</h3>
      <table>${(d.clients || []).map(c => `<tr><td>${esc(c.name)}</td><td><bdi>${esc(c.whatsapp || '')}</bdi></td></tr>`).join('') || '<tr><td>لا يوجد</td></tr>'}</table>
      <h3>الفواتير</h3>
      <table>${(d.invoices || []).map(v => `<tr><td>${esc(v.number)} · ${esc(v.client)}<div class="mut">${L[v.status]}</div></td><td>${f(+v.total)}<div class="mut">المتبقي ${f(+v.remaining)}</div></td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
      <h3>الخدمات</h3>
      <table>${(d.services || []).map(x => `<tr><td>${esc(x.name)}</td><td>${f(+x.price)}</td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
      <h3>الدفعات</h3>
      <table>${(d.payments || []).map(x => `<tr><td>${esc(x.number)} · ${x.date}</td><td>${f(+x.amount)}</td></tr>`).join('') || '<tr><td>لا توجد</td></tr>'}</table>
    `);
  } catch (e) { fail(e); }
}

const pw = '<label>كلمة السر (8 أحرف على الأقل)<input name="password" type="password" dir="ltr" minlength="8" autocomplete="off" required></label><p id="err" class="overdue"></p>';

export function accForm() {
  open_(`<h2>حساب عميل جديد</h2><form onsubmit="adminCall(event,{action:'create'})"><label>اسم المحل<input name="name" required></label><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required></label><label>البريد<input name="email" type="email" dir="ltr" required></label>${pw}<button class="p">إنشاء الحساب</button></form>`);
}

export function resetForm(i) {
  open_(`<h2>كلمة سر جديدة: ${esc(S.A[i].name)}</h2><form onsubmit="adminCall(event,{action:'password',user_id:'${S.A[i].user_id}',email:'${esc(S.A[i].email)}'})"><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required></label>${pw}<button class="p">حفظ</button></form>`);
}

export async function invite(email, waNumStr, password) {
  const r = await S.db.functions.invoke('admin-users', { body: { action: 'link', email } });
  const link = location.origin + location.pathname;
  let n = waNumStr.replace(/\D/g, '');
  if (n.length === 8) n = '222' + n;
  if (r.error) {
    const msg0 = `السلام عليكم، حسابك في رواج جاهز.\nادخل من هنا: ${link}\nالبريد: ${email}` + (password ? `\nكلمة السر: ${password}\nغيّرها بعد الدخول.` : '');
    return open_(`<p class="overdue">تعذّر إنشاء الرابط المباشر. ستحوي الرسالة بيانات الدخول فقط.</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg0)}">إرسال عبر واتساب</a></p>`);
  }
  const t = r.data && r.data.token;
  const msg = `السلام عليكم، حسابك في رواج جاهز.` + (t ? `\nادخل مباشرة:\n${link}#t=${t}\n` : '') + `\nوفي أي وقت: ${link}\nالبريد: ${email}` + (password && !t ? `\nكلمة السر: ${password}` : '');
  open_(`<p class="paid">جاهز للإرسال.</p><p><a class="btn p" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msg)}">إرسال عبر واتساب</a></p>`);
}

export function linkForm(i) {
  open_(`<h2>إرسال رابط دخول: ${esc(S.A[i].name)}</h2><form onsubmit="event.preventDefault();invite(S.A[${i}].email,this.wa.value)"><label>رقم واتساب العميل<input name="wa" inputmode="tel" dir="ltr" pattern="[+0-9 ]{8,16}" required></label><button class="p">تجهيز الرابط</button></form>`);
}

export async function adminCall(e, extra) {
  e.preventDefault();
  if (S.busy) return;
  S.busy = true;
  const form = e.target;
  const box = form.querySelector('#err');
  box.textContent = 'جارٍ التنفيذ…';
  try {
    const x = { ...Object.fromEntries(new FormData(form)), ...extra };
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
  open_(`<h2>تغيير كلمة السر</h2><form onsubmit="savePass(event)"><label>كلمة السر الجديدة<input name="a" type="password" dir="ltr" minlength="8" autocomplete="new-password" required></label><label>أعد كتابتها<input name="b" type="password" dir="ltr" minlength="8" autocomplete="new-password" required></label><p id="err" class="overdue"></p><button class="p">حفظ</button></form>`);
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
