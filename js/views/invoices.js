import { S, isPro, clientName, clientWa, paid, rem, st, pn, payLines, get, run, deductStockForItems } from '../state.js';
import { esc, f, M, L, day, wa, open_, ok, opts, pal, font, logoURL, useFonts, sum, toast } from '../utils.js';
import { LIMITS, monthlyInvoiceCount, canAddInvoice, requirePro, showUpgrade, proTag } from '../plans.js';

export function invHead() {
  if (!S.BR || !isPro()) {
    const svg = document.querySelector('header .brand svg')?.outerHTML || '';
    return `
      <div class="row" style="padding-bottom:10px;border-bottom:2px solid var(--line);margin-bottom:12px">
        <div class="brand">${svg}<div><h1 style="font-size:20px">${esc(S.BIZ)}</h1>${!isPro() ? '<div class="mut" style="font-size:11.5px">أُصدرت عبر منصة رَواج</div>' : ''}</div></div>
        ${!isPro() ? '<button class="sm acc noprint" onclick="showUpgrade(\'فواتير احترافية بلا حدود\',\'أزل علامة رَواج واستمتع بفواتير غير محدودة ومساعد الفواتير الذكي ووكيل واتساب في الباقة الاحترافية.\')">ترقية لـ PRO</button>' : ''}
      </div>
    `;
  }
  useFonts({ heading_font: S.BR.heading_font, body_font: S.BR.heading_font });
  const p = pal(S.BR);
  return `
    <div class="invh" style="background:${p.dk};color:${p.lt};border-bottom:6px solid ${p.ac}">
      <img alt="" src="${logoURL(S.BR)}">
      <div>
        <b style="font-family:'${font(S.BR.heading_font)}'">${esc(S.BR.name)}</b>
        <small>${esc(S.BR.slogan || '')}</small>
      </div>
    </div>
  `;
}

export function invCard(v) {
  const s = st(v);
  const pAmt = paid(v);
  const rAmt = rem(v);
  const pct = v.t > 0 ? Math.min(100, Math.round((pAmt / v.t) * 100)) : 0;

  let subMeta = '';
  if (v.draft) {
    subMeta = `<div class="mut">مسودة غير معتمدة · الاستحقاق ${v.due}</div>`;
  } else if (s === 'paid') {
    subMeta = `<div class="paid" style="font-size:13px;font-weight:700;margin:6px 0">✓ مدفوعة بالكامل · ${v.due}</div>`;
  } else {
    subMeta = `
      <div class="bar-wrap" style="margin:8px 0 6px">
        <div class="bar" style="height:7px"><i style="width:${pct}%"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="row" style="font-size:13px;margin-bottom:8px">
        <span class="mut">${pAmt > 0 ? `دُفع ${f(pAmt)} · ` : ''}الاستحقاق ${v.due}</span>
        <strong class="overdue">المتبقي ${f(rAmt)}</strong>
      </div>
    `;
  }

  return `
    <div class="card item inv-card">
      <div class="inv-card-top" onclick="show('${v.n}')">
        <div style="min-width:0;flex:1">
          <strong class="inv-client">${esc(clientName(v.c))}</strong>
          <div class="mut inv-desc">${esc(v.n)} · ${esc(pn(v))}</div>
        </div>
        <div style="text-align:end;flex-shrink:0">
          <strong class="inv-total">${f(v.t)}</strong>
          <div><span class="tag ${s}">${L[s]}</span></div>
        </div>
      </div>

      ${subMeta}

      <div class="inv-card-actions">
        ${v.draft
          ? `<button class="sm p" onclick="issue('${v.n}')">اعتماد</button>
             <button class="sm" onclick="editDraft('${v.n}')">تعديل</button>
             <button class="sm" onclick="show('${v.n}')">معاينة</button>
             <button class="sm danger" onclick="delDraft('${v.n}')">حذف</button>`
          : rAmt > 0
            ? `<button class="sm acc" onclick="payForm('${v.n}','partial')">دفع جزئي</button>
               <button class="sm p" onclick="payForm('${v.n}','full')">دفع كامل</button>
               <button class="sm" onclick="show('${v.n}')">معاينة</button>
               <button class="sm danger" onclick="delInv('${v.n}')">حذف</button>`
            : `<button class="sm" onclick="show('${v.n}')">معاينة الإيصال</button>
               <button class="sm p" onclick="sendReceiptWa('${v.n}')">إيصال واتساب ${proTag()}</button>
               <button class="sm danger" onclick="delInv('${v.n}')">حذف</button>`
        }
      </div>
    </div>
  `;
}

const SORT_RANK = { overdue: 0, unpaid: 1, partial: 2, draft: 3, paid: 4 };

function sortInvoices(arr) {
  const mode = S.invSort || 'newest';
  const copy = arr.slice();
  if (mode === 'due_soon') {
    return copy.sort((a, b) => {
      const aDone = st(a) === 'paid' ? 1 : 0;
      const bDone = st(b) === 'paid' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return String(a.due || '9999').localeCompare(String(b.due || '9999'));
    });
  }
  if (mode === 'highest_rem') return copy.sort((a, b) => rem(b) - rem(a));
  if (mode === 'highest_total') return copy.sort((a, b) => Number(b.t || 0) - Number(a.t || 0));
  if (mode === 'status') {
    return copy.sort((a, b) => {
      const ra = SORT_RANK[st(a)] ?? 9;
      const rb = SORT_RANK[st(b)] ?? 9;
      if (ra !== rb) return ra - rb;
      return rem(b) - rem(a);
    });
  }
  return copy.reverse();
}

export function list() {
  const counts = { all: S.V.length };
  Object.keys(L).forEach(k => {
    counts[k] = S.V.filter(v => st(v) === k).length;
  });

  const q = (S.invSearch || '').trim().toLowerCase();
  const r = sortInvoices(
    S.V
      .filter(v => S.flt === 'all' || st(v) === S.flt)
      .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
  );

  const live = S.V.filter(v => !v.draft);
  const totCollected = sum(live.map(paid));
  const totRem = sum(live.map(rem));
  const used = monthlyInvoiceCount();
  const filterOrder = ['overdue', 'unpaid', 'partial', 'paid', 'draft'];
  const curSort = S.invSort || 'newest';

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-invoice.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">الفواتير (${S.V.length})</h2>
          <div class="mut">${isPro() ? 'فواتير غير محدودة · دفع كامل وجزئي' : `استهلاك الشهر: ${used} من ${LIMITS.invoicesPerMonth} فواتير`}</div>
        </div>
      </div>
      <button class="p" onclick="newForm()">+ فاتورة جديدة</button>
    </div>

    ${live.length ? `
      <div class="inv-strip">
        <div class="inv-strip-box"><span>المحصّل</span><strong class="paid">${f(totCollected)}</strong></div>
        <div class="inv-strip-box"><span>المتبقي</span><strong class="${totRem > 0 ? 'overdue' : ''}">${f(totRem)}</strong></div>
        <div class="inv-strip-box"><span>المتأخرة</span><strong class="${counts.overdue > 0 ? 'overdue' : ''}">${counts.overdue}</strong></div>
      </div>
    ` : ''}

    <div class="filter-bar">
      <button class="filter-pill ${S.flt === 'all' ? 'on' : ''}" onclick="setInvFilter('all')">الكل (${counts.all})</button>
      ${filterOrder.map(k => `
        <button class="filter-pill ${S.flt === k ? 'on' : ''}" onclick="setInvFilter('${k}')">${L[k]} (${counts[k]})</button>
      `).join('')}
    </div>

    <div class="row" style="gap:8px;margin-bottom:10px">
      <div class="search-box" style="flex:1;margin:0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
        <input type="search" value="${esc(S.invSearch)}" placeholder="ابحث باسم العميل أو رقم الفاتورة..." aria-label="بحث في الفواتير" oninput="searchInv(this.value)">
      </div>
      <select aria-label="ترتيب الفواتير" onchange="setInvSort(this.value)" style="width:auto;min-width:140px;margin:0">
        <option value="newest" ${curSort === 'newest' ? 'selected' : ''}>ترتيب: الأحدث</option>
        <option value="status" ${curSort === 'status' ? 'selected' : ''}>ترتيب: حسب الحالة</option>
        <option value="due_soon" ${curSort === 'due_soon' ? 'selected' : ''}>ترتيب: الأقرب استحقاقًا</option>
        <option value="highest_rem" ${curSort === 'highest_rem' ? 'selected' : ''}>ترتيب: الأعلى دينًا</option>
        <option value="highest_total" ${curSort === 'highest_total' ? 'selected' : ''}>ترتيب: الأعلى مبلغًا</option>
      </select>
    </div>

    <div id="invRes">
      ${r.length ? r.map(invCard).join('') : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد فواتير</b>اضغط "+ فاتورة جديدة" للبدء.</div>'}
    </div>
  `;
}

export function setInvFilter(k) {
  S.flt = k;
  window.render();
}

export function setInvSort(mode) {
  S.invSort = mode || 'newest';
  window.render();
}

export function searchInv(val) {
  S.invSearch = val;
  const q = val.trim().toLowerCase();
  const r = sortInvoices(
    S.V
      .filter(v => S.flt === 'all' || st(v) === S.flt)
      .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
  );
  const box = document.getElementById('invRes');
  if (box) box.innerHTML = r.length ? r.map(invCard).join('') : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد نتائج مطابقة</b></div>';
}

export function quickPartialPicker() {
  const openInvs = S.V.filter(v => !v.draft && rem(v) > 0).slice().reverse();
  open_(`
    <div class="row-start" style="margin-bottom:10px">
      <div class="tile-3d sm"><img src="assets/ico-partial.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">تسجيل دفع جزئي</h2>
        <div class="mut">اختر الفاتورة التي دفع العميل جزءًا منها</div>
      </div>
    </div>
    ${openInvs.length
      ? openInvs.map(v => `
          <div class="card item" style="padding:12px 14px">
            <div class="row">
              <div>
                <strong>${esc(clientName(v.c))}</strong>
                <div class="mut">${esc(v.n)} · المتبقي <strong class="overdue">${f(rem(v))}</strong></div>
              </div>
              <button class="sm acc" onclick="payForm('${v.n}','partial')">دفع جزئي</button>
            </div>
          </div>
        `).join('')
      : `<div class="empty" style="padding:18px 8px">
           <img src="assets/empty.jpg" alt="" style="width:88px;height:88px">
           <b>لا توجد فواتير مفتوحة حاليًا</b>
           <p class="mut">يمكنك إنشاء فاتورة جديدة بدفع جزئي مباشرة.</p>
           <button class="acc mt-1" onclick="newForm(0,null,'partial')">+ فاتورة جديدة بدفع جزئي</button>
         </div>`
    }
  `);
}

function methodPillsHTML(inputId, selected = 'bankily', onChangeExpr = '') {
  return `
    <input type="hidden" id="${inputId}" name="${inputId === 'payMethodVal' ? 'm' : 'init_method'}" value="${selected}">
    <div class="method-pills" data-for="${inputId}">
      ${Object.entries(M).map(([k, lbl]) => `
        <button type="button" class="method-pill ${k === selected ? 'on' : ''}" onclick="pickMethod('${inputId}','${k}',this);${onChangeExpr}">${lbl}</button>
      `).join('')}
    </div>
  `;
}

export function pickMethod(inputId, val, btn) {
  const inp = document.getElementById(inputId);
  if (inp) inp.value = val;
  const wrap = btn?.closest('.method-pills');
  if (wrap) wrap.querySelectorAll('button').forEach(b => b.classList.remove('on'));
  if (btn) btn.classList.add('on');
}

export function editDraft(n) {
  const v = get(n);
  if (!v || !v.draft) return;
  const items = (v.items && v.items.length)
    ? v.items.map(it => ({
        serviceIdx: Math.max(0, S.P.findIndex(p => p.id === it.service_id)),
        desc: it.description,
        qty: 1,
        price: it.unit_price
      }))
    : [{ serviceIdx: Math.max(0, v.p), desc: pn(v), qty: 1, price: v.t }];
  newForm(Math.max(0, v.c), items, 'draft', n);
}

export function newForm(preClientIdx = 0, preItems = null, preStatus = 'unpaid', editNum = '') {
  if (!editNum && !canAddInvoice()) {
    return showUpgrade(
      `وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فواتير)`,
      'الباقة الأساسية تسمح بـ 10 فواتير شهريًا فقط. ارتقِ إلى الباقة الاحترافية لإصدار فواتير غير محدودة!'
    );
  }

  if (!S.C.length || !S.P.length) {
    return open_(`
      <h2>تنبيه سريع</h2>
      <p class="mut">أضف عميلًا وخدمة واحدة أولًا لتصدر فواتيرك في 3 ثوانٍ.</p>
      <div class="row-start mt-2">
        ${!S.C.length ? `<button class="p" onclick="dlg.close();go(3);clientForm()">+ إضافة عميل</button>` : ''}
        ${!S.P.length ? `<button class="p" onclick="dlg.close();go(2);${S.ADM ? 'pageForm()' : 'itemForm()'}">+ إضافة ${S.ADM ? 'صفحة' : 'خدمة'}</button>` : ''}
      </div>
    `);
  }

  const editInv = editNum ? get(editNum) : null;
  const initialItems = preItems && preItems.length
    ? (isPro() ? preItems : [preItems[0]])
    : [{ serviceIdx: 0, desc: S.P[0].name, qty: 1, price: S.P[0].price || '' }];

  const svcOptions = S.P.map((p, i) => `<option value="${i}">${esc(p.name)} — ${f(p.price)}</option>`).join('');
  const uiMode = preStatus === 'draft' ? 'unpaid' : preStatus;

  open_(`
    <div class="row-start" style="margin-bottom:10px">
      <div class="tile-3d sm"><img src="assets/ico-invoice.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">${editNum ? 'تعديل المسودة ' + esc(editNum) : 'فاتورة جديدة'}</h2>
        <div class="mut">${editNum ? 'عدّل البيانات ثم احفظها أو اعتمدها' : (!isPro() ? `متبقي ${LIMITS.invoicesPerMonth - monthlyInvoiceCount()} فواتير هذا الشهر` : 'اختر العميل والخدمة واحفظ في ثوانٍ')}</div>
      </div>
    </div>

    <form onsubmit="addInv(event)" id="newInvForm">
      <input type="hidden" name="edit_num" value="${esc(editNum)}">
      <input type="hidden" name="inv_mode" id="invModeVal" value="${esc(preStatus)}">

      <div class="row" style="margin-bottom:4px">
        <strong style="font-size:14px">1. العميل</strong>
        <button type="button" class="sm" style="min-height:30px;padding:3px 10px" onclick="clientForm()">+ عميل جديد</button>
      </div>
      <select name="c" style="width:100%;margin-bottom:12px">${opts(S.C.map(c => c[0]), preClientIdx)}</select>

      <div class="row" style="margin-bottom:6px">
        <strong style="font-size:14px">2. الخدمة أو المنتج</strong>
        <button type="button" class="sm" style="min-height:30px;padding:3px 10px" onclick="addInvLine()">+ إضافة بند ${proTag()}</button>
      </div>

      <div class="inv-items-list" id="invLines">
        ${initialItems.map((it, idx) => renderInvLine(idx, svcOptions, it.serviceIdx, it.desc, it.qty || 1, it.price, initialItems.length > 1)).join('')}
      </div>

      <details class="extra-opts">
        <summary>خيارات إضافية: خصم % ${proTag()} · تاريخ الاستحقاق</summary>
        <div class="grid" style="margin-top:8px">
          <label style="margin:0">خصم % ${proTag()}
            <input id="invDiscPct" name="disc" type="number" min="0" max="90" step="1" value="0" ${isPro() ? 'oninput="recalcInvTotal()"' : 'readonly onclick="requirePro(\'الخصومات على الفواتير\',\'أضف نسب خصم فورية لعملائك المميزين مع الباقة الاحترافية.\')"'}>
          </label>
          <label style="margin:0">تاريخ الاستحقاق
            <input name="due" type="date" value="${editInv ? editInv.due : day(7)}" required>
          </label>
        </div>
      </details>

      ${!editNum ? `
        <strong style="display:block;font-size:14px;margin:12px 0 4px">3. حالة الدفع الآن</strong>
        <div class="seg-tabs seg-3" id="invModeTabs">
          <button type="button" class="${uiMode === 'unpaid' ? 'on' : ''}" onclick="setInvMode('unpaid',this)">لم يُدفع بعد</button>
          <button type="button" class="${uiMode === 'partial' ? 'on' : ''}" onclick="setInvMode('partial',this)">دفع جزئي</button>
          <button type="button" class="${uiMode === 'paid' ? 'on' : ''}" onclick="setInvMode('paid',this)">مدفوعة بالكامل</button>
        </div>

        <div id="invInitPayBox" class="card" style="background:var(--surface-2);margin:10px 0;padding:12px" ${uiMode === 'partial' || uiMode === 'paid' ? '' : 'hidden'}>
          <div id="invPartialAmtWrap" ${uiMode === 'partial' ? '' : 'hidden'}>
            <label style="margin-top:0">المبلغ المدفوع الآن
              <input id="initPayAmt" name="init_pay" type="number" min="0.01" step="0.01" placeholder="أدخل المبلغ المدفوع" oninput="recalcInvTotal()">
            </label>
            <div class="row-start" style="margin:6px 0">
              <button type="button" class="sm" onclick="setInitPct(0.25)">25%</button>
              <button type="button" class="sm" onclick="setInitPct(0.5)">50%</button>
              <button type="button" class="sm" onclick="setInitPct(0.75)">75%</button>
            </div>
            <p id="initPayRemHint" class="mut" style="margin:4px 0 10px"></p>
          </div>
          <strong style="display:block;font-size:13px;margin-bottom:6px">طريقة الدفع</strong>
          ${methodPillsHTML('initMethodVal', 'bankily')}
          <input name="init_ref" placeholder="رقم الإشعار أو المرجع (اختياري)" style="width:100%;margin-top:8px">
        </div>
      ` : ''}

      <button type="submit" id="invSubmitBtn" class="p mt-2" style="width:100%">حفظ الفاتورة</button>
      ${!editNum ? `<button type="button" class="sm" style="width:100%;margin-top:8px;box-shadow:none" onclick="saveAsDraft()">حفظ كمسودة (عرض سعر)</button>` : ''}
    </form>
  `);
  recalcInvTotal();
}

export function saveAsDraft() {
  const hid = document.getElementById('invModeVal');
  const amtIn = document.getElementById('initPayAmt');
  if (hid) hid.value = 'draft';
  if (amtIn) amtIn.required = false;
  const form = document.getElementById('newInvForm');
  if (form) form.requestSubmit();
}

export function setInvMode(mode, btn) {
  const hid = document.getElementById('invModeVal');
  if (hid) hid.value = mode;
  document.querySelectorAll('#invModeTabs button').forEach(b => b.classList.remove('on'));
  if (btn) btn.classList.add('on');
  const box = document.getElementById('invInitPayBox');
  const partialWrap = document.getElementById('invPartialAmtWrap');
  const amtIn = document.getElementById('initPayAmt');
  if (box) box.hidden = !(mode === 'partial' || mode === 'paid');
  if (partialWrap) partialWrap.hidden = mode !== 'partial';
  if (amtIn) {
    amtIn.required = mode === 'partial';
    if (mode === 'partial') amtIn.focus();
  }
  recalcInvTotal();
}

export function setInitPct(pct) {
  const tot = getInvBuilderTotal();
  const amtIn = document.getElementById('initPayAmt');
  if (!amtIn || !(tot > 0)) return;
  amtIn.value = Math.round(tot * pct * 100) / 100;
  recalcInvTotal();
}

function getInvBuilderTotal() {
  const box = document.getElementById('invLines');
  if (!box) return 0;
  let sub = 0;
  box.querySelectorAll('[data-line]').forEach(row => {
    const qty = Math.max(1, Number(row.querySelector('input[name^="qty_"]')?.value || 1));
    const price = Math.max(0, Number(row.querySelector('input[name^="price_"]')?.value || 0));
    sub += qty * price;
  });
  const disc = isPro() ? Math.min(90, Math.max(0, Number(document.getElementById('invDiscPct')?.value || 0))) : 0;
  return Math.round(sub * (1 - disc / 100) * 100) / 100;
}

function renderInvLine(idx, svcOptions, selIdx = 0, desc = '', qty = 1, price = '', showDel = false) {
  return `
    <div class="inv-line-card" data-line>
      <div class="row" style="gap:6px;flex-wrap:nowrap">
        <select onchange="pickInvSvc(this)" style="flex:1;min-width:0">
          ${svcOptions.replace(`value="${selIdx}"`, `value="${selIdx}" selected`)}
        </select>
        ${showDel ? `<button type="button" class="sm danger" onclick="removeInvLine(this)" title="حذف البند">✕</button>` : ''}
      </div>
      <input type="hidden" name="desc_${idx}" value="${esc(desc)}">
      <div class="inv-line-nums">
        <label style="margin:0;flex:1.4">
          <span class="mut" style="font-size:12px">السعر (أوقية)</span>
          <input name="price_${idx}" type="number" min="1" step="0.01" placeholder="السعر" value="${price}" oninput="recalcInvTotal()" required>
        </label>
        <label style="margin:0;flex:0.8">
          <span class="mut" style="font-size:12px">الكمية</span>
          <div class="qty-box">
            <button type="button" class="sm" onclick="stepLineQty(this,-1)">−</button>
            <input name="qty_${idx}" type="number" min="1" step="1" value="${qty}" oninput="recalcInvTotal()" required>
            <button type="button" class="sm" onclick="stepLineQty(this,1)">+</button>
          </div>
        </label>
      </div>
    </div>
  `;
}

export function stepLineQty(btn, delta) {
  const inp = btn.closest('.qty-box')?.querySelector('input');
  if (!inp) return;
  inp.value = Math.max(1, (Number(inp.value) || 1) + delta);
  recalcInvTotal();
}

export function addInvLine() {
  if (!requirePro(
    'الفواتير متعددة البنود',
    'الباقة الأساسية تسمح ببند واحد فقط في الفاتورة. ارتقِ إلى الباقة الاحترافية لإضافة عدد غير محدود من البنود والخصومات!'
  )) return;
  const box = document.getElementById('invLines');
  if (!box) return;
  const idx = box.children.length + Date.now();
  const svcOptions = S.P.map((p, i) => `<option value="${i}">${esc(p.name)} — ${f(p.price)}</option>`).join('');
  box.insertAdjacentHTML('beforeend', renderInvLine(idx, svcOptions, 0, S.P[0].name, 1, S.P[0].price || '', true));
  recalcInvTotal();
}

export function removeInvLine(btn) {
  const box = document.getElementById('invLines');
  if (box.children.length <= 1) return toast('يجب أن تحتوي الفاتورة على بند واحد على الأقل');
  btn.closest('[data-line]').remove();
  recalcInvTotal();
}

export function pickInvSvc(sel) {
  const row = sel.closest('[data-line]');
  const svc = S.P[+sel.value];
  if (!svc || !row) return;
  const descIn = row.querySelector('input[name^="desc_"]');
  const priceIn = row.querySelector('input[name^="price_"]');
  if (descIn) descIn.value = svc.name;
  if (priceIn) priceIn.value = svc.price || '';
  recalcInvTotal();
}

export function recalcInvTotal() {
  const tot = getInvBuilderTotal();
  const btn = document.getElementById('invSubmitBtn');
  const editNum = document.querySelector('#newInvForm input[name="edit_num"]')?.value;
  if (btn) btn.textContent = `${editNum ? 'حفظ التعديلات' : 'حفظ الفاتورة'} (${f(tot)})`;

  const mode = document.getElementById('invModeVal')?.value;
  const amtIn = document.getElementById('initPayAmt');
  const hint = document.getElementById('initPayRemHint');
  if (amtIn && tot > 0) amtIn.max = String(tot);
  if (hint && mode === 'partial') {
    const val = Math.max(0, Number(amtIn?.value || 0));
    const left = Math.max(0, tot - val);
    hint.innerHTML = val > 0
      ? `سيُدفع الآن <strong class="paid">${f(val)}</strong> · المتبقي <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>`
      : `أدخل جزءًا من الإجمالي (${f(tot)})`;
  }
}

export function addInv(e) {
  e.preventDefault();
  const form = e.target;
  const editNum = form.edit_num?.value || '';
  if (!editNum && !canAddInvoice()) {
    return showUpgrade(`وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فواتير)`, 'ارتقِ للاحترافية لإصدار فواتير غير محدودة.');
  }

  const clientIdx = +form.c.value;
  const dueDate = form.due?.value || day(7);
  const mode = editNum ? 'draft' : (form.inv_mode?.value || 'unpaid');
  const initMethod = form.init_method?.value || 'bankily';
  const initRef = (form.init_ref?.value || '').trim();
  const disc = isPro() ? Math.min(90, Math.max(0, Number(form.disc?.value || 0))) : 0;

  const lines = [...document.querySelectorAll('#invLines [data-line]')].map(row => {
    const svcIdx = +row.querySelector('select').value;
    const baseDesc = (row.querySelector('input[name^="desc_"]')?.value || S.P[svcIdx]?.name || 'خدمة').trim();
    const qty = Math.max(1, Number(row.querySelector('input[name^="qty_"]')?.value || 1));
    const unit = +row.querySelector('input[name^="price_"]').value;
    const lineFinal = Math.round(qty * unit * (1 - disc / 100) * 100) / 100;
    const desc = `${baseDesc}${qty > 1 ? ` (×${qty})` : ''}${disc > 0 ? ` — خصم ${disc}%` : ''}`;
    return { svcIdx, desc, price: lineFinal };
  }).filter(x => x.price > 0 && x.desc);

  if (!lines.length) return toast('أضف بندًا واحدًا بمبلغ صحيح على الأقل');

  const total = Math.round(lines.reduce((a, b) => a + b.price, 0) * 100) / 100;
  let initPay = 0;
  if (mode === 'partial') {
    initPay = +form.init_pay.value;
    if (!(initPay > 0) || initPay > total) {
      return toast(`أدخل مبلغ دفعة جزئية بين 1 و ${total}`);
    }
  } else if (mode === 'paid') {
    initPay = total;
  }

  run(async () => {
    // Editing an existing draft invoice
    if (editNum) {
      const v = get(editNum);
      if (!v) return;
      if (S.DEMO) {
        v.c = clientIdx;
        v.due = dueDate;
        v.p = lines[0].svcIdx;
        v.desc = lines[0].desc;
        v.t = total;
        v.items = lines.map((l, idx) => ({
          id: 'i-' + Date.now() + '-' + idx,
          service_id: S.P[l.svcIdx].id,
          description: l.desc,
          unit_price: l.price
        }));
        return;
      }
      ok(await S.db.from('invoices').update({ client_id: S.C[clientIdx][4], due_date: dueDate }).eq('id', v.id));
      ok(await S.db.from('invoice_items').delete().eq('invoice_id', v.id));
      ok(await S.db.from('invoice_items').insert(lines.map(l => ({
        workspace_id: S.WS,
        invoice_id: v.id,
        service_id: S.P[l.svcIdx].id,
        description: l.desc,
        unit_price: l.price
      }))));
      return;
    }

    const nextNum = () =>
      'RW-' + (Math.max(100, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);

    if (S.DEMO) {
      const initialPayments = initPay > 0
        ? [{ id: 'pay-' + Date.now(), a: initPay, m: initMethod, d: day(0), r: initRef }]
        : [];
      const newItems = lines.map((l, idx) => ({
        id: 'i-' + Date.now() + '-' + idx,
        service_id: S.P[l.svcIdx].id,
        description: l.desc,
        qty: l.qty || 1,
        unit_price: l.price
      }));
      S.V.push({
        id: 'v-' + Date.now(),
        n: nextNum(),
        c: clientIdx,
        p: lines[0].svcIdx,
        desc: lines[0].desc,
        items: newItems,
        t: total,
        due: dueDate,
        created_at: day(0),
        draft: mode === 'draft',
        pay: initialPayments
      });
      if (mode !== 'draft') await deductStockForItems(newItems);
      S.tab = 1;
      S.flt = 'all';
      return;
    }

    let dbMax = 0;
    try {
      const latest = await S.db.from('invoices').select('number').order('number', { ascending: false }).limit(1);
      dbMax = latest.data?.[0] ? +String(latest.data[0].number).slice(3) || 0 : 0;
    } catch (_) {}
    const n = 'RW-' + (Math.max(100, dbMax, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);

    const inv = ok(
      await S.db.from('invoices')
        .insert({ workspace_id: S.WS, client_id: S.C[clientIdx][4], number: n, due_date: dueDate })
        .select()
        .single()
    );

    const rows = lines.map(l => ({
      workspace_id: S.WS,
      invoice_id: inv.id,
      service_id: S.P[l.svcIdx].id,
      description: l.desc,
      unit_price: l.price
    }));
    const r = await S.db.from('invoice_items').insert(rows);
    if (r.error) {
      await S.db.from('invoices').delete().eq('id', inv.id);
      throw r.error;
    }

    if (mode !== 'draft') {
      ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', inv.id));
      await deductStockForItems(lines.map(l => ({ service_id: S.P[l.svcIdx].id, description: l.desc, qty: l.qty || 1 })));
    }

    if (initPay > 0) {
      ok(await S.db.from('payments').insert({
        workspace_id: S.WS,
        invoice_id: inv.id,
        amount: initPay,
        method: initMethod,
        reference: initRef,
        paid_at: day(0)
      }));
    }

    S.tab = 1;
    S.flt = 'all';
  }, editNum ? 'تم تحديث المسودة' : mode === 'partial' ? 'تم حفظ الفاتورة وتسجيل الدفعة الجزئية' : mode === 'draft' ? 'تم حفظ المسودة' : 'تم حفظ الفاتورة');
}

export function dupInv(n) {
  if (!requirePro(
    'تكرار الفواتير بضغطة واحدة',
    'وفر وقتك وكرّر فواتير عملائك المتكررين بضغطة واحدة مع الباقة الاحترافية.'
  )) return;
  const v = get(n);
  if (!v) return;
  const items = (v.items && v.items.length)
    ? v.items.map(it => ({
        serviceIdx: Math.max(0, S.P.findIndex(p => p.id === it.service_id)),
        desc: it.description,
        qty: 1,
        price: it.unit_price
      }))
    : [{ serviceIdx: Math.max(0, v.p), desc: pn(v), qty: 1, price: v.t }];
  newForm(Math.max(0, v.c), items);
}

export function delDraft(n) {
  const v = get(n);
  if (!v || !v.draft) return;
  open_(`
    <h2>حذف المسودة ${esc(n)}؟</h2>
    <p class="mut">سيتم حذف هذه المسودة نهائيًا.</p>
    <button class="danger" style="width:100%" onclick="doDelDraft('${n}')">نعم، احذفها</button>
  `);
}

export function doDelDraft(n) {
  const v = get(n);
  if (!v) return;
  run(async () => {
    if (S.DEMO) {
      S.V = S.V.filter(x => x.n !== n);
      return;
    }
    try {
      const rpcRes = await S.db.rpc('delete_invoice_cascade', { p_invoice_id: v.id });
      if (!rpcRes.error) return;
    } catch (_) {}
    try { await S.db.from('payments').delete().eq('invoice_id', v.id); } catch (_) {}
    try { await S.db.from('invoice_items').delete().eq('invoice_id', v.id); } catch (_) {}
    ok(await S.db.from('invoices').delete().eq('id', v.id));
  }, 'تم حذف المسودة');
}

export function delInv(n) {
  const v = get(n);
  if (!v) return;
  if (v.draft) return delDraft(n);
  const payCount = (v.pay || []).length;
  open_(`
    <h2>حذف الفاتورة ${esc(n)}؟</h2>
    <div class="card mt-1" style="background:var(--bad-bg);border-color:color-mix(in srgb,var(--bad) 30%,var(--line));padding:12px 14px">
      <strong class="overdue">العميل: ${esc(clientName(v.c))} · الإجمالي: ${f(v.t)}</strong>
      <p class="mut" style="margin:6px 0 0;font-size:13px">سيتم حذف هذه الفاتورة${payCount > 0 ? ` وجميع دفعاتها المسجّلة (${payCount})` : ''} نهائيًا ولا يمكن التراجع.</p>
    </div>
    <div class="grid mt-2">
      <button type="button" class="danger" onclick="doDelInv('${esc(n)}')">نعم، احذف الفاتورة</button>
      <button type="button" onclick="dlg.close()">إلغاء</button>
    </div>
  `);
}

export function doDelInv(n) {
  const v = get(n);
  if (!v) return;
  run(async () => {
    if (S.DEMO) {
      S.V = S.V.filter(x => x.n !== n);
      return;
    }
    try {
      const rpcRes = await S.db.rpc('delete_invoice_cascade', { p_invoice_id: v.id });
      if (!rpcRes.error) return;
    } catch (_) {}

    try { await S.db.from('payments').delete().eq('invoice_id', v.id); } catch (_) {}
    try { await S.db.from('invoice_items').delete().eq('invoice_id', v.id); } catch (_) {}
    let delRes = await S.db.from('invoices').delete().eq('id', v.id).select('id');
    if (delRes.error || (Array.isArray(delRes.data) && delRes.data.length === 0)) {
      try {
        await S.db.from('invoices').update({ is_draft: true }).eq('id', v.id);
        delRes = await S.db.from('invoices').delete().eq('id', v.id).select('id');
      } catch (_) {}
    }
    if (delRes.error) {
      if (/foreign key|23503|policy|violates/i.test(String(delRes.error.message || ''))) {
        throw new Error('تعذر حذف الفاتورة المعتمدة من قاعدة البيانات. شغّل ملف supabase/admin_and_auth.sql مرة واحدة في Supabase SQL Editor لتفعيل حذف الفواتير المعتمدة.');
      }
      throw delRes.error;
    }
    if (Array.isArray(delRes.data) && delRes.data.length === 0) {
      throw new Error('قاعدة البيانات منعت حذف الفاتورة المعتمدة. شغّل ملف supabase/admin_and_auth.sql مرة واحدة في Supabase SQL Editor لتفعيل الحذف الفوري.');
    }
  }, 'تم حذف الفاتورة نهائيًا ✓');
}

export function issue(n) {
  open_(`
    <h2>اعتماد الفاتورة ${esc(n)}؟</h2>
    <p class="mut">ستُحتسب ضمن المستحقات وتصبح جاهزة للدفع الكامل أو الجزئي.</p>
    <button class="p" style="width:100%" onclick="doIssue('${n}')">نعم، اعتمدها الآن</button>
  `);
}

export function doIssue(n) {
  const v = get(n);
  if (!v || !(v.t > 0)) {
    return open_('<p class="overdue">لا يمكن اعتماد فاتورة فارغة.</p>');
  }
  run(async () => {
    if (S.DEMO) {
      v.draft = false;
      return;
    }
    ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', v.id));
  }, 'تم اعتماد الفاتورة');
}

export function payForm(n, initialMode = 'partial') {
  const v = get(n);
  if (!v) return;
  if (!isPro() && initialMode === 'partial' && (v.pay?.length || 0) >= LIMITS.partialPaysPerInvoice) {
    return showUpgrade(
      'الأقساط المتعددة بلا حدود',
      'الباقة الأساسية تسمح بدفعة جزئية واحدة فقط لكل فاتورة (يمكنك سداد كامل المتبقي الآن أو الترقية للاحترافية لفتح الأقساط المتعددة بلا حدود).'
    );
  }

  const r = rem(v);
  const alreadyPaid = paid(v);
  const tot = v.t || r;
  const allowMorePartial = isPro() || (v.pay?.length || 0) < LIMITS.partialPaysPerInvoice;
  const isPartial = initialMode === 'partial' && allowMorePartial;
  const defaultVal = isPartial ? '' : r;

  open_(`
    <div class="row-start" style="margin-bottom:10px">
      <div class="tile-3d sm"><img src="assets/ico-partial.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">تسجيل دفعة · ${esc(n)}</h2>
        <div class="mut">${esc(clientName(v.c))}</div>
      </div>
    </div>

    <div class="inv-strip" style="margin-bottom:10px">
      <div class="inv-strip-box"><span>الإجمالي</span><strong>${f(tot)}</strong></div>
      <div class="inv-strip-box"><span>المدفوع</span><strong class="paid">${f(alreadyPaid)}</strong></div>
      <div class="inv-strip-box"><span>المتبقي</span><strong class="overdue">${f(r)}</strong></div>
    </div>

    <div class="seg-tabs" id="payModeTabs">
      <button type="button" class="${isPartial ? 'on' : ''}" onclick="${allowMorePartial ? `setPayMode('partial',${r},${tot},${alreadyPaid},this)` : `showUpgrade('الأقساط المتعددة بلا حدود','الباقة الأساسية تسمح بدفعة جزئية واحدة فقط لكل فاتورة. ارتقِ للاحترافية لفتح الأقساط المتعددة بلا حدود.')`}">دفع جزئي ${allowMorePartial ? '' : proTag()}</button>
      <button type="button" class="${!isPartial ? 'on' : ''}" onclick="setPayMode('full',${r},${tot},${alreadyPaid},this)">دفع كامل المتبقي</button>
    </div>

    <form onsubmit="addPay(event,'${n}')">
      <label style="margin-top:8px">المبلغ المدفوع الآن (أوقية)
        <input id="payAmtInput" name="a" type="number" min="${allowMorePartial ? '0.01' : r}" max="${r}" step="0.01" value="${defaultVal}" placeholder="أدخل المبلغ (حتى ${r})" oninput="updatePayRem(${r},${tot},${alreadyPaid})" ${allowMorePartial ? '' : 'readonly'} required>
      </label>

      ${allowMorePartial ? `
        <div class="row-start" style="margin-bottom:8px">
          <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 25) / 100},${r},${tot},${alreadyPaid})">25%</button>
          <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 50) / 100},${r},${tot},${alreadyPaid})">50%</button>
          <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 75) / 100},${r},${tot},${alreadyPaid})">75%</button>
          <button type="button" class="sm" onclick="setPayAmt(${r},${r},${tot},${alreadyPaid})">الكل</button>
        </div>
      ` : ''}

      <div class="bar-dual">
        <i class="paid-seg" style="width:${Math.min(100, (alreadyPaid / tot) * 100)}%"></i>
        <i class="new-seg" id="payNewSeg" style="width:${isPartial ? 0 : Math.min(100, (r / tot) * 100)}%"></i>
      </div>
      <div class="row" style="font-size:13px;margin:6px 0 12px">
        <span id="payAfterRem" class="mut"></span>
        <strong id="payPctPreview">${Math.round((alreadyPaid / tot) * 100)}%</strong>
      </div>

      <strong style="display:block;font-size:13.5px;margin-bottom:6px">طريقة الدفع</strong>
      ${methodPillsHTML('payMethodVal', 'bankily', `updatePayRem(${r},${tot},${alreadyPaid})`)}

      <details class="extra-opts mt-2">
        <summary>تاريخ الدفع ورقم العملية (اختياري)</summary>
        <div class="grid" style="margin-top:8px">
          <label style="margin:0">رقم العملية
            <input name="r" placeholder="مثال: رقم إشعار بنكيلي">
          </label>
          <label style="margin:0">التاريخ
            <input name="d" type="date" value="${day(0)}" max="${day(0)}" required>
          </label>
        </div>
      </details>

      <button type="submit" id="paySubmitBtn" class="p mt-2" style="width:100%">تأكيد تسجيل الدفعة</button>
    </form>
  `);
  updatePayRem(r, tot, alreadyPaid);
  if (isPartial) document.getElementById('payAmtInput')?.focus();
}

export function setPayAmt(val, r, tot, alreadyPaid) {
  const inp = document.getElementById('payAmtInput');
  if (!inp) return;
  inp.value = val;
  updatePayRem(r, tot, alreadyPaid);
}

export function setPayMode(mode, r, tot, alreadyPaid, btn) {
  document.querySelectorAll('#payModeTabs button').forEach(b => b.classList.remove('on'));
  if (btn) btn.classList.add('on');
  const inp = document.getElementById('payAmtInput');
  if (!inp) return;
  if (mode === 'full') {
    inp.value = r;
  } else {
    inp.value = '';
    inp.placeholder = `أدخل جزءًا من ${r}`;
    inp.focus();
  }
  updatePayRem(r, tot, alreadyPaid);
}

export function updatePayRem(r, tot = r, alreadyPaid = 0) {
  const inp = document.getElementById('payAmtInput');
  const out = document.getElementById('payAfterRem');
  const seg = document.getElementById('payNewSeg');
  const pctEl = document.getElementById('payPctPreview');
  const btn = document.getElementById('paySubmitBtn');
  if (!inp || !out) return;
  const val = Math.min(r, Math.max(0, Number(inp.value || 0)));
  const left = Math.max(0, r - val);
  const newPct = tot > 0 ? Math.min(100, Math.round(((alreadyPaid + val) / tot) * 100)) : 0;
  const methodKey = document.getElementById('payMethodVal')?.value || 'bankily';
  if (seg) seg.style.width = `${tot > 0 ? Math.min(100 - (alreadyPaid / tot) * 100, (val / tot) * 100) : 0}%`;
  if (pctEl) pctEl.textContent = `${newPct}%`;
  out.innerHTML = val > 0
    ? `المتبقي بعدها: <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>${left > 0 ? ' (جزئي)' : ' (مكتمل)'}`
    : `المتبقي الحالي: <strong class="overdue">${f(r)}</strong>`;
  if (btn) {
    btn.textContent = val > 0
      ? `تسجيل ${f(val)} عبر ${M[methodKey] || methodKey} ✓`
      : 'أدخل المبلغ للتسجيل';
  }
}

export function addPay(e, n) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  x.a = +x.a;
  x.d = x.d || day(0);
  x.r = (x.r || '').trim();
  const v = get(n);
  if (!v || !(x.a > 0) || x.a > rem(v)) return toast('أدخل مبلغًا صحيحًا');
  S.pendingPay = x;
  doPay(n);
}

export function doPay(n) {
  const v = get(n);
  const x = S.pendingPay;
  const left = Math.max(0, rem(v) - x.a);
  run(async () => {
    if (S.DEMO) {
      v.pay.push({ id: 'pay-' + Date.now(), a: x.a, m: x.m, d: x.d, r: x.r || '' });
    } else {
      ok(await S.db.from('payments').insert({
        workspace_id: S.WS,
        invoice_id: v.id,
        amount: x.a,
        method: x.m,
        reference: x.r,
        paid_at: x.d
      }));
    }
  }, left > 0 ? 'تم تسجيل الدفعة الجزئية بنجاح ✓' : 'تم سداد الفاتورة بالكامل 🎉');
}

export function delPay(n, payIdx, btn) {
  if (!btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = 'تأكيد؟';
    return;
  }
  const v = get(n);
  const p = v?.pay?.[payIdx];
  if (!p) return;
  run(async () => {
    if (S.DEMO) {
      v.pay.splice(payIdx, 1);
    } else if (p.id) {
      ok(await S.db.from('payments').delete().eq('id', p.id));
    }
  }, 'تم حذف الدفعة').then(() => {
    setTimeout(() => show(n), 150);
  });
}

export function sendReceiptWa(n) {
  if (!requirePro(
    'إرسال إيصال استلام رسمي عبر واتساب',
    'أرسل إيصالات استلام احترافية لعملائك فور كل دفعة لزيادة الثقة — متاحة في الباقة الاحترافية.'
  )) return;
  const v = get(n);
  const receiptMsg = [
    `السلام عليكم ${clientName(v.c)}،`,
    `✅ إيصال استلام رسمي من ${S.BIZ}`,
    `رقم الفاتورة: ${n}`,
    `إجمالي المدفوع: ${f(paid(v))}`,
    `المتبقي: ${f(rem(v))}`,
    'شكرًا لثقتكم وتعاملُكم معنا!'
  ].join('\n');
  window.open(wa(clientWa(v.c), receiptMsg), '_blank', 'noopener');
}

export function sendQuoteWa(n) {
  if (!requirePro(
    'إرسال عرض سعر عبر واتساب',
    'حوّل مسوداتك إلى عروض أسعار أنيقة جاهزة للإرسال لعملائك عبر واتساب في الباقة الاحترافية.'
  )) return;
  const v = get(n);
  const items = (v.items && v.items.length) ? v.items : [{ description: pn(v), unit_price: v.t }];
  const quoteMsg = [
    `السلام عليكم ${clientName(v.c)}،`,
    `📋 عرض سعر من ${S.BIZ} (${n}):`,
    ...items.map(it => `• ${it.description}: ${f(it.unit_price)}`),
    `الإجمالي المقترح: ${f(v.t)}`,
    'نحن جاهزون للبدء فور تأكيدكم!'
  ].join('\n');
  window.open(wa(clientWa(v.c), quoteMsg), '_blank', 'noopener');
}

export function show(n) {
  const v = get(n);
  if (!v) return;
  const s = st(v);
  const items = (v.items && v.items.length)
    ? v.items
    : [{ description: (S.ADM ? 'إدارة ' : '') + pn(v), unit_price: v.t }];

  const msg = [
    `السلام عليكم ${clientName(v.c)}،`,
    `فاتورة ${S.BIZ} رقم ${n}`,
    ...items.map(it => `• ${it.description}: ${f(it.unit_price)}`),
    `الإجمالي: ${f(v.t)}`,
    `المدفوع: ${f(paid(v))}`,
    `المتبقي: ${f(rem(v))}`,
    `الاستحقاق: ${v.due}`,
    ...payLines(),
    ...(!isPro() ? ['', '— أُصدرت عبر منصة رَواج للفواتير'] : [])
  ].join('\n');

  open_(`
    ${invHead()}
    <div class="row">
      <div>
        <strong style="font-size:18px">فاتورة ${esc(n)}</strong>
        <div class="mut">${esc(clientName(v.c))} · <bdi>${esc(clientWa(v.c))}</bdi></div>
        <div class="mut">الاستحقاق: ${v.due}</div>
      </div>
      <span class="tag ${s}">${L[s]}</span>
    </div>

    ${s === 'paid' ? '<div class="inv-stamp paid">مدفوعة بالكامل ✓</div>' : ''}

    <table class="mt-2">
      <thead>
        <tr><th>البند / الدفعة</th><th style="text-align:end">المبلغ</th></tr>
      </thead>
      <tbody>
        ${items.map(it => `<tr><td>${esc(it.description)}</td><td style="text-align:end">${f(it.unit_price)}</td></tr>`).join('')}
        <tr><td><strong>الإجمالي</strong></td><td style="text-align:end"><strong>${f(v.t)}</strong></td></tr>
        ${v.pay.map((p, idx) => `
          <tr>
            <td class="paid">
              دفعة ${p.d} · ${M[p.m] || p.m} ${esc(p.r)}
              <button type="button" class="del-inline noprint" onclick="delPay('${n}',${idx},this)">حذف</button>
            </td>
            <td class="paid" style="text-align:end">- ${f(p.a)}</td>
          </tr>
        `).join('')}
        <tr><td><strong>المتبقي</strong></td><td style="text-align:end"><strong class="${rem(v) > 0 && !v.draft ? 'overdue' : 'paid'}">${f(rem(v))}</strong></td></tr>
      </tbody>
    </table>

    ${payLines().length ? `<div class="card mt-2" style="background:var(--surface-2);font-size:13px;padding:10px 12px"><strong>بيانات الدفع:</strong> ${payLines().map(esc).join(' · ')}</div>` : ''}

    ${!isPro() ? `<p class="mut noprint" style="text-align:center;font-size:12px;margin:10px 0 0">أُصدرت عبر منصة رَواج · <a href="#" onclick="event.preventDefault();showUpgrade('إزالة علامة رَواج','اجعل فواتيرك باسم متجرك وشعارك فقط في الباقة الاحترافية.')">أزل العلامة في PRO</a></p>` : ''}

    <div class="mt-2 noprint">
      ${v.draft ? `
        <div class="grid" style="margin-top:0">
          <button class="p" onclick="issue('${n}')">اعتماد الفاتورة</button>
          <button class="acc" onclick="sendQuoteWa('${n}')">عرض سعر واتساب ${proTag()}</button>
        </div>
      ` : rem(v) > 0 ? `
        <div class="grid" style="margin-top:0">
          <button class="acc" onclick="payForm('${n}','partial')">+ دفع جزئي</button>
          <button class="p" onclick="payForm('${n}','full')">دفع كامل المتبقي</button>
        </div>
      ` : `
        <button class="p" style="width:100%" onclick="sendReceiptWa('${n}')">إرسال إيصال استلام واتساب ${proTag()}</button>
      `}

      <div class="inv-tools-grid mt-2">
        ${!v.draft ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), msg))}">واتساب</a>` : `<button class="sm" onclick="editDraft('${n}')">تعديل</button>`}
        ${!v.draft ? `<button class="sm" onclick="shareInvoice('${n}')">صورة ${proTag()}</button>` : `<button class="sm danger" onclick="delDraft('${n}')">حذف</button>`}
        <button class="sm" onclick="print()">PDF</button>
        <button class="sm" onclick="dupInv('${n}')">تكرار ${proTag()}</button>
      </div>
      ${(S.WA.qr_connected || S.DEMO) ? `
        <div class="grid mt-1" style="margin-top:8px">
          <button type="button" class="sm p" onclick="sendInvViaAgent('${n}','image')">إرسال صورة عبر الوكيل</button>
          <button type="button" class="sm acc" onclick="sendInvViaAgent('${n}','pdf')">إرسال PDF عبر الوكيل</button>
        </div>
      ` : ''}
      ${!v.draft ? `<button type="button" class="sm danger mt-1" style="width:100%;margin-top:8px" onclick="delInv('${n}')">حذف الفاتورة نهائيًا</button>` : ''}
    </div>
  `);
}

export async function shareInvoice(n) {
  if (!requirePro(
    'مشاركة الفاتورة كصورة PNG فاخرة',
    'حوّل فواتيرك إلى صور احترافية جاهزة للمشاركة الفورية على واتساب بشعار متجرك وألوانك — حصريًا في الباقة الاحترافية.'
  )) return;

  const v = get(n);
  const p = (S.BR && isPro()) ? pal(S.BR) : { dk: '#0b3a46', lt: '#f7f4ee', ac: '#f5a623' };
  const items = (v.items && v.items.length) ? v.items : [{ description: pn(v), unit_price: v.t }];
  const rows = [
    ['العميل', clientName(v.c)],
    ...items.map(it => [it.description, f(it.unit_price)]),
    ...v.pay.map(x => ['دفعة ' + x.d, '- ' + f(x.a)]),
    ['المتبقي', f(rem(v))],
    ['الاستحقاق', v.due]
  ];
  const pl = payLines();
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 540 + rows.length * 88 + pl.length * 54;
  const g = c.getContext('2d');
  const ft = (S.BR && isPro()) ? font(S.BR.heading_font) : 'Tajawal';
  await document.fonts.load(`700 60px "${ft}"`, 'فاتورة');
  g.direction = 'rtl';

  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = p.dk;
  g.fillRect(0, 0, 1080, 260);
  g.fillStyle = p.ac;
  g.fillRect(0, 260, 1080, 14);

  let x = 1020;
  if (S.BR && isPro()) {
    const im = new Image();
    im.src = logoURL(S.BR);
    try {
      await im.decode();
      g.fillStyle = '#fff';
      g.fillRect(850, 45, 170, 170);
      g.drawImage(im, 865, 60, 140, 140);
      x = 820;
    } catch (_) {}
  }

  g.textAlign = 'right';
  g.fillStyle = p.lt;
  g.font = `700 68px "${ft}",Tajawal`;
  g.fillText(S.BIZ, x, 140, x - 60);
  if (S.BR) {
    g.font = `36px "${ft}",Tajawal`;
    g.fillText(S.BR.slogan || '', x, 200, x - 60);
  }

  g.fillStyle = '#13232a';
  g.font = '700 50px Tajawal';
  g.fillText('فاتورة ' + n, 1020, 365);

  let y = 465;
  for (const [k, val] of rows) {
    g.font = '38px Tajawal';
    g.textAlign = 'right';
    g.fillText(k, 1020, y, 540);
    g.textAlign = 'left';
    g.font = '700 38px Tajawal';
    g.fillText(val, 60, y, 420);
    g.fillStyle = '#e5e5e5';
    g.fillRect(60, y + 26, 960, 2);
    g.fillStyle = '#13232a';
    y += 88;
  }

  g.textAlign = 'right';
  g.font = '32px Tajawal';
  g.fillStyle = '#4a5a60';
  for (const l of pl) {
    g.fillText(l, 1020, y, 960);
    y += 54;
  }

  c.toBlob(async b => {
    const file = new File([b], n + '.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = file.name;
    a.click();
  });
}
