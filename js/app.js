import { S, brand, load, resetApp, enterDemo, exitDemo } from './state.js';
import { fail, ok, cycleTheme, toast } from './utils.js';
import { dash } from './views/dashboard.js';
import { list, setInvFilter, searchInv, quickPartialPicker, newForm, setInvMode, setInitPct, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal, addInv, dupInv, delDraft, doDelDraft, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, show, shareInvoice } from './views/invoices.js';
import { clients, statement, record, clientForm, saveClient } from './views/clients.js';
import { pages, itemForm, saveItem, pageForm, savePage } from './views/services.js';
import { reports, expForm, saveExp, delExp, csvInvoices, csvExpenses } from './views/reports.js';
import { studio, loadIdentity, board, printBoard, logoPNG, chip, ask, history_, openChat, delChat, newChat, applyBrand, useIdentity } from './views/studio.js';
import { more, exportBackup, plans, bizForm, saveBiz, brandForm, pickLogo, saveBrand, reloadSet, settings, saveSettings, saveKey, loadAcc, accounts, setPlan, toggle, detail, accForm, resetForm, invite, linkForm, adminCall, passForm, savePass, logout } from './views/settings.js';

const VIEWS = [dash, list, pages, clients, accounts, studio, more, reports];

export function render() {
  const view = document.getElementById('view');
  view.innerHTML = VIEWS[S.tab]();

  const onMobile = [2, 4, 7].includes(S.tab) ? 6 : S.tab;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', +b.dataset.t === onMobile));
  document.querySelectorAll('#sideNav button').forEach(b => b.classList.toggle('on', +b.dataset.t === S.tab));
}

export function go(i) {
  S.tab = i;
  render();
  scrollTo(0, 0);
  if (i === 5) loadIdentity();
}

export function login() {
  brand(true);
  document.getElementById('nav').hidden = true;
  document.getElementById('sidebar').hidden = true;
  document.getElementById('quickInvBtn').hidden = true;
  document.getElementById('view').innerHTML = `
    <div class="auth-wrap">
      <section class="app-hero" style="margin-bottom:16px">
        <div>
          <h2>مرحبًا بك في رَواج</h2>
          <p>تطبيقك لإدارة الفواتير والتحصيل والهوية البصرية</p>
        </div>
        <img class="app-hero-img" src="assets/hero.jpg" alt="رَواج">
      </section>
      <div class="card">
        <h2>تسجيل الدخول</h2>
        <form onsubmit="auth(event)">
          <label>البريد الإلكتروني
            <input name="email" type="email" dir="ltr" required placeholder="name@example.com">
          </label>
          <label>كلمة السر
            <input name="password" type="password" dir="ltr" minlength="8" required placeholder="••••••••">
          </label>
          <button class="p mt-1" style="width:100%">دخول</button>
        </form>
        <div style="border-top:1px solid var(--line);margin-top:16px;padding-top:14px;text-align:center">
          <p class="mut" style="margin:0 0 10px">تريد استكشاف المنصة أولاً؟</p>
          <button type="button" class="acc" style="width:100%" onclick="enterDemo()">تجربة المنصة (معاينة تفاعلية)</button>
        </div>
      </div>
    </div>
  `;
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
    `<div class="auth-wrap hero" style="margin-bottom:0"><div><h2>أهلًا بك</h2><p id="werr">حسابك جاهز.</p><button class="acc" onclick="enterLink('${t}')">ادخل إلى حسابي</button></div></div>`
  );
}

async function enterLink(t) {
  const r = await S.db.auth.verifyOtp({ token_hash: t, type: 'email' });
  history.replaceState(null, '', location.pathname);
  if (r.error) {
    const werr = document.getElementById('werr');
    if (werr) werr.textContent = 'انتهت صلاحية الرابط أو استُعمل. ادخل بالبريد وكلمة السر.';
    return;
  }
  resetApp();
  enter();
}

async function auth(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const r = await S.db.auth.signInWithPassword(x);
  if (r.error) return fail(r.error);
  enter();
}

async function enter() {
  try {
    const m = ok(await S.db.from('workspace_members').select('workspace_id').limit(1));
    if (!m.length) throw 'لا توجد مساحة عمل لهذا الحساب. تأكد أنك شغّلت ملف SQL قبل إنشائه.';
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
    S.tab = 0;
    await load();
    if (S.ADM) await loadAcc();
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

// Expose handlers globally for inline HTML event attributes
Object.assign(window, {
  S, render, go, login, auth, enterLink, saveCfg, enterDemo, exitDemo, cycleTheme, toast,
  setInvFilter, searchInv, quickPartialPicker, newForm, setInvMode, setInitPct, addInvLine, removeInvLine, pickInvSvc, recalcInvTotal,
  addInv, dupInv, delDraft, doDelDraft, issue, doIssue, payForm, setPayAmt, setPayMode, updatePayRem, addPay, doPay, show, shareInvoice,
  statement, record, clientForm, saveClient,
  itemForm, saveItem, pageForm, savePage,
  expForm, saveExp, delExp, csvInvoices, csvExpenses,
  board, printBoard, logoPNG, chip, ask, history_, openChat, delChat, newChat, applyBrand, useIdentity,
  exportBackup, plans, bizForm, saveBiz, brandForm, pickLogo, saveBrand,
  settings, saveSettings, saveKey, setPlan, toggle, detail, accForm, resetForm, invite, linkForm, adminCall, passForm, savePass, logout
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
  const { data } = await S.db.auth.getSession();
  const t = location.hash.match(/^#t=([\w-]+)$/);
  t ? welcome(t[1]) : data.session ? enter() : login();
})();
