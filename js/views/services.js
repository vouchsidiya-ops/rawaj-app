import { S, isPro, clientName, pst, run } from '../state.js';
import { esc, f, PS, CY, open_, ok, opts, kv } from '../utils.js';
import { LIMITS, canAddService, showUpgrade } from '../plans.js';

export function pages() {
  if (!S.ADM) {
    return `
      <div class="page-head-3d">
        <div class="row-start">
          <div class="tile-3d"><img src="assets/ico-services.jpg" alt=""></div>
          <div>
            <h2 style="margin:0">الخدمات والمنتجات (${S.P.length})</h2>
            <div class="mut">${isPro() ? 'كتالوج أسعار غير محدود للفوترة والكاشير' : `الحد في الأساسية: ${S.P.length} من ${LIMITS.services} خدمات`}</div>
          </div>
        </div>
        <button class="p" onclick="itemForm()">+ إضافة خدمة</button>
      </div>
      ${S.P.length
        ? S.P.map((p, i) => `
            <div class="card item">
              <div class="row">
                <div>
                  <strong style="font-size:17px">${esc(p.name)}</strong>
                  ${p.cat ? `<div class="mut">${esc(p.cat)}</div>` : ''}
                </div>
                <div class="row-start">
                  <strong style="color:var(--pri)">${f(p.price)}</strong>
                  <button class="sm" onclick="itemForm(${i})">تعديل</button>
                </div>
              </div>
            </div>
          `).join('')
        : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد خدمات أو منتجات</b>أضف خدماتك لتسهيل إنشاء الفواتير بسرعة.</div>'
      }
    `;
  }

  const filtered = S.P.map((p, i) => ({ p, i })).filter(({ p }) => S.svcFilter === 'all' || pst(p) === S.svcFilter);
  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-services.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">الصفحات (${S.P.length})</h2>
          <div class="mut">متابعة حالة التأجير والتجديد</div>
        </div>
      </div>
      <button class="p" onclick="pageForm()">+ صفحة جديدة</button>
    </div>
    <div class="filter-bar">
      <button class="filter-pill ${S.svcFilter === 'all' ? 'on' : ''}" onclick="S.svcFilter='all';render()">الكل (${S.P.length})</button>
      ${Object.entries(PS).map(([k, label]) => `
        <button class="filter-pill ${S.svcFilter === k ? 'on' : ''}" onclick="S.svcFilter='${k}';render()">${label}</button>
      `).join('')}
    </div>
    ${filtered.length
      ? filtered.map(({ p, i }) => `
          <div class="card item">
            <div class="row">
              <strong style="font-size:17px">${esc(p.name)}</strong>
              <span class="tag ${pst(p) === 'renewal' ? 'overdue' : pst(p) === 'rented' ? 'paid' : ''}">${PS[pst(p)]}</span>
            </div>
            <div class="mut">${esc(p.cat)} · ${f(p.price)} · ${CY[p.cycle] || ''}${p.client !== '' ? ' · ' + esc(clientName(p.client)) : ''}${p.end ? ' · تنتهي ' + p.end : ''}</div>
            <div class="row mt-2">
              <span>${/^https:\/\//.test(p.url) ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(p.url)}">فتح الصفحة</a>` : ''}</span>
              <button class="sm" onclick="pageForm(${i})">تعديل</button>
            </div>
          </div>
        `).join('')
      : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد صفحات مطابقة</b></div>'
    }
  `;
}

export function itemForm(i) {
  const isNew = i === undefined || i === null || i < 0;
  if (isNew && !canAddService()) {
    return showUpgrade(
      `وصلت للحد الأقصى للخدمات (${LIMITS.services} خدمات)`,
      'الباقة الأساسية تسمح بحفظ 6 خدمات أو منتجات فقط. ارتقِ إلى الباقة الاحترافية لكتالوج غير محدود مع الكاشير السريع!'
    );
  }
  const p = S.P[i] || { name: '', price: '', cat: '' };
  open_(`
    <h2>${S.P[i] ? 'تعديل الخدمة / المنتج' : 'خدمة أو منتج جديد'}</h2>
    <form onsubmit="saveItem(event,${i ?? -1})">
      <label>الاسم <input name="name" required value="${esc(p.name)}"></label>
      <label>السعر الافتراضي <input name="price" type="number" min="0" step="0.01" required value="${p.price}"></label>
      <label>التصنيف (اختياري) <input name="cat" placeholder="مثال: تصميم، تسويق، استشارة" value="${esc(p.cat || '')}"></label>
      <button class="p mt-1" style="width:100%">حفظ</button>
    </form>
    ${!isNew ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="delService(${i},this)">حذف الخدمة</button>` : ''}
  `);
}

export function delService(i, btn) {
  if (!btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = 'تأكيد حذف الخدمة نهائيًا';
    return;
  }
  const id = S.P[i]?.id;
  run(async () => {
    if (S.DEMO) {
      S.P.splice(i, 1);
      return;
    }
    if (id) ok(await S.db.from('services_or_pages').delete().eq('id', id));
  }, 'تم حذف الخدمة');
}

export function saveItem(e, i) {
  e.preventDefault();
  if (i < 0 && !canAddService()) {
    return showUpgrade(`وصلت للحد الأقصى (${LIMITS.services} خدمات)`, 'ارتقِ للاحترافية لإضافة خدمات ومنتجات بلا حدود.');
  }
  const x = Object.fromEntries(new FormData(e.target));
  const row = { workspace_id: S.WS, name: x.name.trim(), default_price: +x.price, category: (x.cat || '').trim() };
  run(async () => {
    if (S.DEMO) {
      if (i < 0) S.P.push({ id: 'p-' + Date.now(), name: row.name, price: row.default_price, cat: row.category, url: '', cycle: 'campaign', status: 'available', client: '', end: '' });
      else Object.assign(S.P[i], { name: row.name, price: row.default_price, cat: row.category });
      return;
    }
    ok(await (i < 0 ? S.db.from('services_or_pages').insert(row) : S.db.from('services_or_pages').update(row).eq('id', S.P[i].id)));
  });
}

export function pageForm(i) {
  const p = S.P[i] || { name: '', url: '', cat: '', price: '', cycle: 'monthly', status: 'available', client: '', end: '' };
  open_(`
    <h2>${S.P[i] ? 'تعديل الصفحة' : 'صفحة جديدة'}</h2>
    <form onsubmit="savePage(event,${i ?? -1})">
      <label>الاسم <input name="name" required value="${esc(p.name)}"></label>
      <label>الرابط <input name="url" type="url" dir="ltr" value="${esc(p.url)}"></label>
      <label>التصنيف <input name="cat" value="${esc(p.cat)}"></label>
      <label>السعر الافتراضي <input name="price" type="number" min="0" required value="${p.price}"></label>
      <label>دورة الفوترة <select name="cycle">${kv(CY, p.cycle)}</select></label>
      <label>الحالة <select name="status">${kv(PS, p.status)}</select></label>
      <label>العميل <select name="client"><option value="">بلا عميل</option>${opts(S.C.map(c => c[0]), p.client)}</select></label>
      <label>نهاية الفترة <input name="end" type="date" value="${p.end}"></label>
      <p id="err" class="overdue"></p>
      <button class="p mt-1" style="width:100%">حفظ الصفحة</button>
    </form>
  `);
}

export function savePage(e, i) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  x.price = +x.price;
  if ((x.status === 'rented' || x.status === 'renewal') && x.client === '') {
    e.target.querySelector('#err').textContent = 'اختر العميل لصفحة مؤجرة.';
    return;
  }
  if (x.status === 'available') {
    x.client = '';
    x.end = '';
  } else if (x.client !== '') {
    x.client = +x.client;
  }
  const row = {
    workspace_id: S.WS,
    name: x.name,
    url: x.url,
    category: x.cat,
    default_price: x.price,
    cycle: x.cycle,
    status: x.status,
    client_id: x.client === '' ? null : S.C[x.client][4],
    period_end: x.end || null
  };
  run(async () => ok(await (i < 0 ? S.db.from('services_or_pages').insert(row) : S.db.from('services_or_pages').update(row).eq('id', S.P[i].id))));
}
