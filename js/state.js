import { day, ok, fail, toast, PAYK, logoURL } from './utils.js';

export const S = {
  DEMO: false,
  ADM: false,
  BIZ: 'رَواج',
  PLAN: 'basic',
  SET: { pro_price: '1,500 أوقية / شهر', whatsapp: '22227690914', has_key: false },
  WS: null,
  db: null,
  busy: false,
  tab: 0,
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
    monthly_limit: 40,
    messages: []
  },
  WA_ADM: {}
};

export const isPro = () => S.ADM || S.PLAN === 'pro';

export const clientName = i => S.C[i]?.[0] || 'عميل محذوف';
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
  return S.P[v.p] ? S.P[v.p].name : (v.desc || v.items?.[0]?.description || 'خدمة');
};

export const payLines = () =>
  Object.entries(PAYK).filter(([k]) => S.BZ[k]).map(([k, l]) => `${l}: ${S.BZ[k]}`);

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
  S.BIZ = 'رَواج';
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
    monthly_limit: 40,
    messages: []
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
      photo: typeof p.photo === 'string' ? p.photo : ''
    };
  }
  const payload = {
    items,
    stock_invoices: (S.STOCK_INVS || []).slice(-40)
  };
  if (!S.BZ || typeof S.BZ !== 'object') S.BZ = {};
  S.BZ._inventory = payload;
  try { localStorage.setItem(invStoreKey(), JSON.stringify(payload)); } catch (_) {}
  if (S.DEMO || !S.db || !S.WS) return;
  try {
    await S.db.from('workspaces').update({ transfer_accounts: S.BZ }).eq('id', S.WS);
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

let LOGO_HTML = null;

export function brand(reset) {
  const b1 = document.getElementById('topBrand');
  const b2 = document.getElementById('sideBrand');
  for (const b of [b1, b2]) {
    if (!b) continue;
    if (!LOGO_HTML) LOGO_HTML = b1.innerHTML;
    b.innerHTML = LOGO_HTML;
    if (!reset && (!S.ADM || S.BR)) {
      const svg = b.querySelector('svg');
      if (svg) {
        svg.outerHTML = (S.BR && isPro())
          ? `<img class="badge" alt="" src="${logoURL(S.BR)}">`
          : `<span class="badge">${(S.BIZ || 'ر')[0]}</span>`;
      }
      const titleEl = b.querySelector('h1, .brand-name');
      if (titleEl) titleEl.textContent = S.BIZ;
    }
  }
  const svcLbl = document.getElementById('navSvcLabel');
  if (svcLbl) svcLbl.textContent = S.ADM ? 'الصفحات' : 'المنتجات والمخزون';
  const accBtn = document.getElementById('sideAccBtn');
  if (accBtn) accBtn.hidden = !S.ADM;

  const planBadge = document.getElementById('planPillTop');
  if (planBadge) {
    if (reset || (!S.WS && !S.DEMO)) {
      planBadge.hidden = true;
    } else {
      planBadge.hidden = false;
      planBadge.className = isPro() ? 'pro-pill lg' : 'basic-pill';
      planBadge.textContent = S.ADM ? `إدارة التجار (${S.A.length})` : isPro() ? 'PRO ✦' : 'أساسية · ترقية';
      planBadge.onclick = () => (S.ADM ? window.go(4) : window.plans());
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
  if (txt) {
    txt.textContent = S.PLAN === 'pro'
      ? 'معاينة تفاعلية: الباقة الاحترافية (بلا قيود)'
      : 'معاينة تفاعلية: الباقة الأساسية (محدودة — جرّب القيود!)';
  }
  if (sw) {
    sw.textContent = S.PLAN === 'pro' ? 'جرّب الباقة الأساسية' : 'جرّب الاحترافية PRO';
  }
  brand();
}

export async function run(fn, msg = 'تم الحفظ') {
  if (S.busy) return;
  S.busy = true;
  try {
    await fn();
    const dlg = document.getElementById('dlg');
    if (dlg.open) dlg.close();
    await load();
    toast(msg);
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
  const [c, p, v, it, pay, ex, wsRows] = await Promise.all([
    ...([
      ['clients', 'created_at'],
      ['services_or_pages', 'name'],
      ['invoice_summary', 'number'],
      ['invoice_items', 'id'],
      ['payments', 'paid_at'],
      ['expenses', 'spent_on']
    ].map(async ([t, o]) => ok(await S.db.from(t).select('*').order(o)))),
    (async () => ok(await S.db.from('workspaces').select('name,transfer_accounts,brand').eq('id', S.WS)))()
  ]);

  const wsRow = wsRows?.[0];
  S.BR = wsRow?.brand || null;
  S.BIZ = (S.BR?.name && isPro()) ? S.BR.name : (S.ADM ? 'رَواج' : wsRow?.name || S.BIZ);
  S.BZ = wsRow?.transfer_accounts || {};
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
  brand();
  window.render();
}

export function enterDemo(startPlan = 'pro') {
  resetApp();
  S.DEMO = true;
  S.PLAN = startPlan;
  S.WS = 'demo-ws';
  S.BIZ = 'متجر الشنقيطي';
  S.BZ = {
    phone: '22246123456',
    address: 'تفرغ زينة، نواكشوط',
    bankily: '46123456',
    sedad: '46123456',
    masrvi: '46123456'
  };
  S.BR = {
    name: 'متجر الشنقيطي',
    slogan: 'جودة وأناقة بأسعار واضحة',
    logo_svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#0b3a46"/><path d="M28 68 L50 26 L72 68 Z" fill="none" stroke="#f5a623" stroke-width="8" stroke-linejoin="round"/><circle cx="50" cy="56" r="7" fill="#f7f4ee"/></svg>`,
    colors: [
      { name: 'أزرق بترولي', hex: '#0b3a46' },
      { name: 'ذهبي دافئ', hex: '#f5a623' },
      { name: 'عاجي نقي', hex: '#f7f4ee' }
    ],
    heading_font: 'Cairo',
    body_font: 'Tajawal'
  };
  S.C = [
    ['أحمد ولد محمد', '22245112233', 'متجر واحة العطور', 'عميل VIP - يفضل الدفع عبر بنكيلي', 'c1'],
    ['فاطمة بنت سالم', '22236445566', 'مخبز النخيل', 'تجديد شهري كل 5 في الشهر', 'c2'],
    ['شركة الساحل للخدمات', '22222778899', 'لوجستيك ونقل', '', 'c3'],
    ['مريم منت الشيخ', '22241990011', 'بوتيك أناقة', '', 'c4'],
    ['سيدي ولد عبد الله', '22248332211', 'مطعم الأصالة', 'دفع منتظم عبر سداد', 'c5']
  ];
  S.P = [
    { id: 'p1', name: 'عطر عود فاخر 100مل', url: '', cat: 'عطور', price: 15000, cost: 9500, qty: 18, minQty: 5, soldQty: 6, photo: 'assets/ico-services.jpg', cycle: 'campaign', status: 'available', client: '', end: '' },
    { id: 'p2', name: 'محفظة جلدية رجالية', url: '', cat: 'إكسسوارات', price: 8000, cost: 4800, qty: 12, minQty: 4, soldQty: 5, photo: 'assets/ico-wallet.jpg', cycle: 'monthly', status: 'available', client: '', end: '' },
    { id: 'p3', name: 'ساعة مكتب نحاسية أنيقة', url: '', cat: 'هدايا', price: 4500, cost: 2800, qty: 2, minQty: 4, soldQty: 8, photo: 'assets/ico-clock.jpg', cycle: 'weekly', status: 'available', client: '', end: '' },
    { id: 'p4', name: 'طقم هدايا فاخر (بوكس)', url: '', cat: 'هدايا', price: 6000, cost: 3600, qty: 10, minQty: 3, soldQty: 4, photo: 'assets/ico-pro.jpg', cycle: 'campaign', status: 'available', client: '', end: '' },
    { id: 'p5', name: 'دفتر ملاحظات جلدي وقلم', url: '', cat: 'مكتبية', price: 3500, cost: 1900, qty: 0, minQty: 3, soldQty: 9, photo: 'assets/ico-invoice.jpg', cycle: 'campaign', status: 'available', client: '', end: '' }
  ];
  S.STOCK_INVS = [
    {
      number: 'STK-101',
      date: day(-5),
      supplier: 'مؤسسة التوريد المركزية - نواكشوط',
      notes: 'دفعة بضاعة بداية الشهر',
      items: [
        { name: 'عطر عود فاخر 100مل', qty: 20, cost: 9500, price: 15000 },
        { name: 'محفظة جلدية رجالية', qty: 15, cost: 4800, price: 8000 }
      ],
      totalCost: 262000,
      totalRetail: 420000
    }
  ];
  S.V = [
    {
      id: 'v1', n: 'RW-101', c: 0, p: 0, desc: 'تصميم هوية بصرية متكاملة',
      items: [{ id: 'i1', service_id: 'p1', description: 'تصميم هوية بصرية متكاملة', unit_price: 15000 }],
      t: 15000, due: day(-12), created_at: day(-14), draft: false,
      pay: [{ id: 'pay1', a: 15000, m: 'bankily', d: day(-10), r: 'BNK-9921' }]
    },
    {
      id: 'v2', n: 'RW-102', c: 1, p: 1, desc: 'إدارة حسابات التواصل (شهري)',
      items: [
        { id: 'i2', service_id: 'p2', description: 'إدارة حسابات التواصل (شهري)', unit_price: 8000 },
        { id: 'i3', service_id: 'p3', description: 'إعلان ممول وحملة إطلاق', unit_price: 4500 }
      ],
      t: 12500, due: day(-3), created_at: day(-10), draft: false,
      pay: [{ id: 'pay2', a: 6000, m: 'sedad', d: day(-5), r: 'SD-4410' }]
    },
    {
      id: 'v3', n: 'RW-103', c: 2, p: 3, desc: 'تصوير منتجات احترافي',
      items: [{ id: 'i4', service_id: 'p4', description: 'تصوير منتجات احترافي', unit_price: 6000 }],
      t: 6000, due: day(4), created_at: day(-2), draft: false,
      pay: []
    },
    {
      id: 'v4', n: 'RW-104', c: 4, p: 4, desc: 'طباعة كروت وبانرات محل',
      items: [
        { id: 'i5', service_id: 'p5', description: 'طباعة كروت وبانرات محل', unit_price: 3500 },
        { id: 'i6', service_id: 'p3', description: 'إعلان ممول وحملة إطلاق', unit_price: 4500 }
      ],
      t: 8000, due: day(2), created_at: day(-1), draft: false,
      pay: [{ id: 'pay3', a: 4000, m: 'masrvi', d: day(-1), r: 'MSR-210' }]
    },
    {
      id: 'v5', n: 'RW-105', c: 3, p: 1, desc: 'إدارة حسابات التواصل (شهري)',
      items: [{ id: 'i7', service_id: 'p2', description: 'إدارة حسابات التواصل (شهري)', unit_price: 8000 }],
      t: 8000, due: day(10), created_at: day(0), draft: true,
      pay: []
    }
  ];
  S.EX = [
    { id: 'e1', title: '[إيجار] إيجار المكتب الشهري', amount: 4500, spent_on: day(-8) },
    { id: 'e2', title: '[إنترنت وفواتير] اشتراك الألياف البصرية', amount: 1200, spent_on: day(-4) },
    { id: 'e3', title: '[تسويق] إعلانات ممولة للمكتب', amount: 1800, spent_on: day(-2) },
    { id: 'e4', title: '[مشتريات] مستلزمات طباعة وأوراق', amount: 950, spent_on: day(-1) }
  ];
  S.CHAT = [
    { role: 'user', content: 'لخّص لي وضع الفواتير والديون' },
    {
      role: 'assistant',
      content: 'ملخص سريع لفواتير **استوديو الشنقيطي**:\n• إجمالي الفواتير: **5** (تشمل فاتورة متأخرة ومسودة).\n• المتبقي للتحصيل: **16,500 أوقية**.\nاضغط «رتّب الآن» لترتيب الفواتير حسب الأولوية.',
      actions: [{ type: 'sort_invoices', by: 'status' }, { type: 'filter', status: 'overdue' }]
    }
  ];
  if (startPlan === 'basic') {
    localStorage.removeItem('rawaj_pro_trial_start_demo-ws');
    localStorage.removeItem('rawaj_pro_trial_demo-ws');
  }
  S.WA = {
    loaded: true,
    configured: true,
    server_checked: true,
    server_online: true,
    brand_agent_ready: false,
    connection_mode: 'qr',
    qr_connected: false,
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
    greeting: 'مرحبًا بك في استوديو الشنقيطي! التوصيل والتسليم متاح داخل نواكشوط.',
    trial_used: 0,
    monthly_used: startPlan === 'basic' ? 0 : 4,
    monthly_limit: 40,
    messages: [
      { direction: 'out', body: 'أهلًا بك في استوديو الشنقيطي! خدمة تصوير المنتجات الاحترافي سعرها 6,000 أوقية. هل ترغب بتأكيد الطلب؟', customer_name: 'سيدي', created_at: new Date().toISOString() },
      { direction: 'in', body: 'السلام عليكم، بكم تصوير المنتجات؟', customer_name: 'سيدي', created_at: new Date().toISOString() }
    ]
  };
  document.getElementById('sidebar').hidden = false;
  document.getElementById('nav').hidden = false;
  document.getElementById('quickInvBtn').hidden = false;
  updateDemoBanner();
  S.tab = 0;
  window.render();
  toast(startPlan === 'pro' ? 'مرحبًا بك في المعاينة (الباقة الاحترافية PRO)' : 'مرحبًا بك في المعاينة (الباقة الأساسية)');
}

export function exitDemo() {
  S.DEMO = false;
  document.getElementById('demoBanner').hidden = true;
  resetApp();
  window.login();
}
