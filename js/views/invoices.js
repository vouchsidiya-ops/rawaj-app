import { S, isPro, clientName, clientWa, paid, rem, st, pn, payLines, get, run } from '../state.js';
import { esc, f, M, L, day, wa, open_, ok, opts, pal, font, logoURL, useFonts, toast } from '../utils.js';
import { LIMITS, monthlyInvoiceCount, canAddInvoice, requirePro, showUpgrade, proTag } from '../plans.js';

export function invHead() {
  if (!S.BR || !isPro()) {
    const svg = document.querySelector('header .brand svg')?.outerHTML || '';
    return `
      <div class="row" style="padding-bottom:10px;border-bottom:2px solid var(--line);margin-bottom:10px">
        <div class="brand">${svg}<div><h1 style="font-size:20px">${esc(S.BIZ)}</h1>${!isPro() ? '<div class="mut" style="font-size:11.5px">أُصدرت عبر منصة رَواج</div>' : ''}</div></div>
        ${!isPro() ? '<button class="sm acc noprint" onclick="showUpgrade(\'أضف شعارك وألوانك الخاصة\',\'أزل علامة رَواج واطبع شعار متجرك وهويتك الكاملة على كل فاتورة مع الباقة الاحترافية.\')">أضف شعارك PRO</button>' : ''}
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
  return `
    <div class="card item">
      <div class="row">
        <div>
          <strong style="font-size:16.5px">${esc(v.n)} · ${esc(clientName(v.c))}</strong>
          <div class="mut">${esc(pn(v))} · الاستحقاق ${v.due}</div>
        </div>
        <span class="tag ${s}">${L[s]}</span>
      </div>
      <div class="bar-wrap">
        <div class="bar"><i style="width:${pct}%"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="row">
        <span style="font-size:13.5px">
          الإجمالي <strong>${f(v.t)}</strong> · المدفوع <span class="paid">${f(pAmt)}</span> ·
          <strong class="${rAmt > 0 && !v.draft ? 'overdue' : ''}">المتبقي ${f(rAmt)}</strong>
        </span>
        <div class="row-start">
          ${v.draft
            ? `<button class="sm p" onclick="issue('${v.n}')">اعتماد</button>
               <button class="sm danger" onclick="delDraft('${v.n}')">حذف</button>`
            : rAmt > 0
              ? `<button class="sm acc" onclick="payForm('${v.n}','partial')">دفع جزئي</button>
                 <button class="sm p" onclick="payForm('${v.n}','full')">دفع كامل</button>`
              : ''}
          <button class="sm" onclick="show('${v.n}')">معاينة</button>
        </div>
      </div>
    </div>
  `;
}

export function list() {
  const counts = { all: S.V.length };
  Object.keys(L).forEach(k => {
    counts[k] = S.V.filter(v => st(v) === k).length;
  });

  const q = (S.invSearch || '').trim().toLowerCase();
  const r = S.V
    .filter(v => S.flt === 'all' || st(v) === S.flt)
    .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
    .slice()
    .reverse();

  const used = monthlyInvoiceCount();
  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-invoice.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">الفواتير (${S.V.length})</h2>
          <div class="mut">${isPro() ? 'فواتير غير محدودة · دفع كامل وجزئي' : `استهلاك الشهر: ${used} من ${LIMITS.invoicesPerMonth} فواتير (الأساسية)`}</div>
        </div>
      </div>
      <button class="p" onclick="newForm()">+ فاتورة جديدة</button>
    </div>

    <div class="filter-bar">
      <button class="filter-pill ${S.flt === 'all' ? 'on' : ''}" onclick="setInvFilter('all')">الكل (${counts.all})</button>
      ${Object.entries(L).map(([k, label]) => `
        <button class="filter-pill ${S.flt === k ? 'on' : ''}" onclick="setInvFilter('${k}')">${label} (${counts[k]})</button>
      `).join('')}
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.invSearch)}" placeholder="ابحث برقم الفاتورة أو اسم العميل أو الخدمة..." aria-label="بحث في الفواتير" oninput="searchInv(this.value)">
    </div>

    <div id="invRes">
      ${r.length ? r.map(invCard).join('') : '<div class="card empty"><img src="assets/empty.jpg" alt=""><b>لا توجد فواتير</b>أنشئ فاتورتك الأولى في ثوانٍ.</div>'}
    </div>
  `;
}

export function setInvFilter(k) {
  S.flt = k;
  window.render();
}

export function searchInv(val) {
  S.invSearch = val;
  const q = val.trim().toLowerCase();
  const r = S.V
    .filter(v => S.flt === 'all' || st(v) === S.flt)
    .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
    .slice()
    .reverse();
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
                <strong>${esc(v.n)} · ${esc(clientName(v.c))}</strong>
                <div class="mut">المتبقي: <strong class="overdue">${f(rem(v))}</strong> من أصل ${f(v.t)}</div>
              </div>
              <button class="sm acc" onclick="payForm('${v.n}','partial')">إضافة دفعة جزئية</button>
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

export function newForm(preClientIdx = 0, preItems = null, preStatus = 'unpaid') {
  if (!canAddInvoice()) {
    return showUpgrade(
      `وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فواتير)`,
      'الباقة الأساسية تسمح بـ 10 فواتير شهريًا فقط. ارتقِ إلى الباقة الاحترافية لإصدار فواتير غير محدودة مع خصومات وبنود متعددة!'
    );
  }

  if (!S.C.length || !S.P.length) {
    return open_(`
      <h2>تنبيه</h2>
      <p>أضف عميلًا، ثم ${S.ADM ? 'صفحة' : 'خدمة أو منتجًا'}، أولًا قبل إنشاء الفاتورة.</p>
      <div class="row-start mt-2">
        ${!S.C.length ? `<button class="p" onclick="dlg.close();go(3);clientForm()">+ إضافة عميل</button>` : ''}
        ${!S.P.length ? `<button class="p" onclick="dlg.close();go(2);${S.ADM ? 'pageForm()' : 'itemForm()'}">+ إضافة ${S.ADM ? 'صفحة' : 'خدمة'}</button>` : ''}
      </div>
    `);
  }

  const initialItems = preItems && preItems.length
    ? (isPro() ? preItems : [preItems[0]])
    : [{ serviceIdx: 0, desc: S.P[0].name, qty: 1, price: S.P[0].price || '' }];

  const svcOptions = S.P.map((p, i) => `<option value="${i}">${esc(p.name)} (${f(p.price)})</option>`).join('');

  open_(`
    <div class="row-start" style="margin-bottom:8px">
      <div class="tile-3d sm"><img src="assets/ico-invoice.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">فاتورة جديدة</h2>
        ${!isPro() ? `<div class="mut">متبقي لك ${LIMITS.invoicesPerMonth - monthlyInvoiceCount()} فواتير هذا الشهر في الأساسية</div>` : ''}
      </div>
    </div>
    <form onsubmit="addInv(event)" id="newInvForm">
      <input type="hidden" name="inv_mode" id="invModeVal" value="${esc(preStatus)}">

      <label>العميل
        <select name="c">${opts(S.C.map(c => c[0]), preClientIdx)}</select>
      </label>

      <div class="row mt-2">
        <strong style="font-size:14px">بنود الفاتورة</strong>
        <button type="button" class="sm" onclick="addInvLine()">+ إضافة بند ${proTag()}</button>
      </div>

      <div class="inv-items-list" id="invLines">
        ${initialItems.map((it, idx) => renderInvLine(idx, svcOptions, it.serviceIdx, it.desc, it.qty || 1, it.price)).join('')}
      </div>

      <div class="row" style="gap:8px;margin:8px 0">
        <label style="flex:1;margin:0">خصم % ${proTag()}
          <input id="invDiscPct" name="disc" type="number" min="0" max="90" step="1" value="0" ${isPro() ? 'oninput="recalcInvTotal()"' : 'readonly onclick="requirePro(\'الخصومات على الفواتير\',\'أضف نسب خصم فورية لعملائك المميزين مع الباقة الاحترافية.\')"'}>
        </label>
        <div class="card" style="flex:1.4;padding:10px 14px;background:var(--surface-2);margin:0">
          <div class="mut" style="font-size:12px">إجمالي الفاتورة</div>
          <strong id="invTotalPreview" style="font-size:18px;color:var(--pri)">0 أوقية</strong>
        </div>
      </div>

      <label style="margin-bottom:4px">حالة الدفع عند الحفظ</label>
      <div class="seg-tabs seg-4" id="invModeTabs">
        <button type="button" class="${preStatus === 'draft' ? 'on' : ''}" onclick="setInvMode('draft',this)">مسودة</button>
        <button type="button" class="${preStatus === 'unpaid' ? 'on' : ''}" onclick="setInvMode('unpaid',this)">مستحقة</button>
        <button type="button" class="${preStatus === 'partial' ? 'on' : ''}" onclick="setInvMode('partial',this)">دفع جزئي</button>
        <button type="button" class="${preStatus === 'paid' ? 'on' : ''}" onclick="setInvMode('paid',this)">مدفوعة</button>
      </div>

      <div id="invInitPayBox" class="card" style="background:var(--surface-2);margin:10px 0" ${preStatus === 'partial' || preStatus === 'paid' ? '' : 'hidden'}>
        <div id="invPartialAmtWrap" ${preStatus === 'partial' ? '' : 'hidden'}>
          <label style="margin-top:0">المبلغ المدفوع الآن (دفعة جزئية)
            <div class="row-start" style="margin-top:6px">
              <input id="initPayAmt" name="init_pay" type="number" min="0.01" step="0.01" placeholder="أدخل المبلغ المدفوع" oninput="recalcInvTotal()" style="flex:1">
              <button type="button" class="sm" onclick="setInitPct(0.25)">25%</button>
              <button type="button" class="sm" onclick="setInitPct(0.5)">50%</button>
              <button type="button" class="sm" onclick="setInitPct(0.75)">75%</button>
            </div>
          </label>
          <p id="initPayRemHint" class="mut" style="margin:4px 0 8px"></p>
        </div>
        <label style="margin-top:4px">طريقة الدفع
          <select name="init_method">${Object.entries(M).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        </label>
        <label style="margin-bottom:0">رقم العملية / المرجع (اختياري)
          <input name="init_ref" placeholder="مثال: رقم إشعار بنكيلي أو سداد">
        </label>
      </div>

      <label>تاريخ الاستحقاق
        <input name="due" type="date" value="${day(7)}" required>
      </label>

      <button class="p mt-2" style="width:100%">حفظ الفاتورة</button>
    </form>
  `);
  recalcInvTotal();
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

function renderInvLine(idx, svcOptions, selIdx = 0, desc = '', qty = 1, price = '') {
  return `
    <div class="inv-item-row" data-line>
      <div>
        <select onchange="pickInvSvc(this)" style="width:100%;margin-bottom:4px">
          ${svcOptions.replace(`value="${selIdx}"`, `value="${selIdx}" selected`)}
        </select>
        <input name="desc_${idx}" placeholder="وصف البند" value="${esc(desc)}" required style="width:100%">
      </div>
      <input name="qty_${idx}" type="number" min="1" step="1" value="${qty}" title="الكمية" oninput="recalcInvTotal()" required style="width:62px;text-align:center">
      <input name="price_${idx}" type="number" min="1" step="0.01" placeholder="السعر" value="${price}" oninput="recalcInvTotal()" required>
      <button type="button" class="sm danger" onclick="removeInvLine(this)" title="حذف البند">✕</button>
    </div>
  `;
}

export function addInvLine() {
  if (!requirePro(
    'الفواتير متعددة البنود',
    'الباقة الأساسية تسمح ببند واحد فقط في الفاتورة. ارتقِ إلى الباقة الاحترافية لإضافة عدد غير محدود من البنود والكميات والخصومات!'
  )) return;
  const box = document.getElementById('invLines');
  if (!box) return;
  const idx = box.children.length + Date.now();
  const svcOptions = S.P.map((p, i) => `<option value="${i}">${esc(p.name)} (${f(p.price)})</option>`).join('');
  box.insertAdjacentHTML('beforeend', renderInvLine(idx, svcOptions, 0, S.P[0].name, 1, S.P[0].price || ''));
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
  const out = document.getElementById('invTotalPreview');
  if (out) out.textContent = f(tot);

  const mode = document.getElementById('invModeVal')?.value;
  const amtIn = document.getElementById('initPayAmt');
  const hint = document.getElementById('initPayRemHint');
  if (amtIn && tot > 0) amtIn.max = String(tot);
  if (hint && mode === 'partial') {
    const val = Math.max(0, Number(amtIn?.value || 0));
    const left = Math.max(0, tot - val);
    hint.innerHTML = val > 0
      ? `سيُدفع الآن <strong class="paid">${f(val)}</strong> · المتبقي على العميل <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>`
      : `أدخل جزءًا من الإجمالي (${f(tot)}) لتسجيله كدفعة جزئية`;
  }
}

export function addInv(e) {
  e.preventDefault();
  if (!canAddInvoice()) {
    return showUpgrade(`وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فواتير)`, 'ارتقِ للاحترافية لإصدار فواتير غير محدودة.');
  }

  const form = e.target;
  const clientIdx = +form.c.value;
  const dueDate = form.due.value;
  const mode = form.inv_mode?.value || 'draft';
  const initMethod = form.init_method?.value || 'bankily';
  const initRef = (form.init_ref?.value || '').trim();
  const disc = isPro() ? Math.min(90, Math.max(0, Number(form.disc?.value || 0))) : 0;

  const lines = [...document.querySelectorAll('#invLines [data-line]')].map(row => {
    const svcIdx = +row.querySelector('select').value;
    const baseDesc = row.querySelector('input[name^="desc_"]').value.trim();
    const qty = Math.max(1, Number(row.querySelector('input[name^="qty_"]')?.value || 1));
    const unit = +row.querySelector('input[name^="price_"]').value;
    const lineRaw = qty * unit;
    const lineFinal = Math.round(lineRaw * (1 - disc / 100) * 100) / 100;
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
    const nextNum = () =>
      'RW-' + (Math.max(100, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);

    if (S.DEMO) {
      const initialPayments = initPay > 0
        ? [{ a: initPay, m: initMethod, d: day(0), r: initRef }]
        : [];
      S.V.push({
        id: 'v-' + Date.now(),
        n: nextNum(),
        c: clientIdx,
        p: lines[0].svcIdx,
        desc: lines[0].desc,
        items: lines.map((l, idx) => ({
          id: 'i-' + Date.now() + '-' + idx,
          service_id: S.P[l.svcIdx].id,
          description: l.desc,
          unit_price: l.price
        })),
        t: total,
        due: dueDate,
        created_at: day(0),
        draft: mode === 'draft',
        pay: initialPayments
      });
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
  }, mode === 'partial' ? 'تم حفظ الفاتورة وتسجيل الدفعة الجزئية' : 'تم حفظ الفاتورة');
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
    <button class="danger" onclick="doDelDraft('${n}')">نعم، احذفها</button>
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
    ok(await S.db.from('invoices').delete().eq('id', v.id));
  }, 'تم حذف المسودة');
}

export function issue(n) {
  open_(`
    <h2>اعتماد ${esc(n)}؟</h2>
    <p>ستُحتسب الفاتورة ضمن المستحقات وتصبح جاهزة للدفع الكامل أو الجزئي.</p>
    <button class="p" onclick="doIssue('${n}')">نعم، اعتمدها</button>
  `);
}

export function doIssue(n) {
  const v = get(n);
  if (!v || !(v.t > 0)) {
    return open_('<p class="overdue">لا يمكن اعتماد فاتورة فارغة: أضف بندًا بمبلغ أكبر من صفر أولاً.</p>');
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
      'الباقة الأساسية تسمح بدفعة جزئية واحدة فقط لكل فاتورة (يمكنك الآن سداد كامل المتبقي أو الترقية للاحترافية لتسجيل أقساط جزئية بلا حدود).'
    );
  }

  const r = rem(v);
  const alreadyPaid = paid(v);
  const tot = v.t || r;
  const allowMorePartial = isPro() || (v.pay?.length || 0) < LIMITS.partialPaysPerInvoice;
  const isPartial = initialMode === 'partial' && allowMorePartial;
  const defaultVal = isPartial ? '' : r;

  open_(`
    <div class="row-start" style="margin-bottom:8px">
      <div class="tile-3d sm"><img src="assets/ico-partial.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">تسجيل دفعة على ${esc(n)}</h2>
        <div class="mut">${esc(clientName(v.c))} · المتبقي: <strong>${f(r)}</strong></div>
      </div>
    </div>

    <div class="seg-tabs" id="payModeTabs">
      <button type="button" class="${isPartial ? 'on' : ''}" onclick="${allowMorePartial ? `setPayMode('partial',${r},${tot},${alreadyPaid},this)` : `showUpgrade('الأقساط المتعددة بلا حدود','الباقة الأساسية تسمح بدفعة جزئية واحدة فقط لكل فاتورة. ارتقِ للاحترافية لفتح الأقساط المتعددة بلا حدود.')`}">دفع جزئي ${allowMorePartial ? '' : proTag()}</button>
      <button type="button" class="${!isPartial ? 'on' : ''}" onclick="setPayMode('full',${r},${tot},${alreadyPaid},this)">دفع كامل المتبقي</button>
    </div>

    <div class="card" style="background:var(--surface-2);padding:12px 14px;margin-bottom:10px">
      <div class="row" style="font-size:13px;margin-bottom:6px">
        <span>تقدّم سداد الفاتورة</span>
        <strong id="payPctPreview">${Math.round((alreadyPaid / tot) * 100)}%</strong>
      </div>
      <div class="bar-dual">
        <i class="paid-seg" style="width:${Math.min(100, (alreadyPaid / tot) * 100)}%"></i>
        <i class="new-seg" id="payNewSeg" style="width:${isPartial ? 0 : Math.min(100, (r / tot) * 100)}%"></i>
      </div>
      <p id="payAfterRem" class="mut" style="margin:6px 0 0"></p>
    </div>

    <form onsubmit="addPay(event,'${n}')">
      <label>المبلغ المدفوع الآن
        <div class="row-start" style="margin-top:6px">
          <input id="payAmtInput" name="a" type="number" min="${allowMorePartial ? '0.01' : r}" max="${r}" step="0.01" value="${defaultVal}" placeholder="أدخل المبلغ المدفوع من ${r}" oninput="updatePayRem(${r},${tot},${alreadyPaid})" ${allowMorePartial ? '' : 'readonly'} required style="flex:1">
        </div>
        ${allowMorePartial ? `
          <div class="row-start mt-1">
            <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 25) / 100},${r},${tot},${alreadyPaid})">25%</button>
            <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 50) / 100},${r},${tot},${alreadyPaid})">50%</button>
            <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 75) / 100},${r},${tot},${alreadyPaid})">75%</button>
            <button type="button" class="sm" onclick="setPayAmt(${r},${r},${tot},${alreadyPaid})">كامل المتبقي</button>
          </div>
        ` : ''}
      </label>

      <label>طريقة الدفع
        <select name="m">${Object.entries(M).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
      </label>
      <label>رقم العملية / المرجع (اختياري)
        <input name="r" placeholder="مثال: رقم إشعار بنكيلي أو سداد">
      </label>
      <label>تاريخ الدفع
        <input name="d" type="date" value="${day(0)}" max="${day(0)}" required>
      </label>
      <button class="p mt-1" style="width:100%">مراجعة الدفعة</button>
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
  if (!inp || !out) return;
  const val = Math.min(r, Math.max(0, Number(inp.value || 0)));
  const left = Math.max(0, r - val);
  const newPct = tot > 0 ? Math.min(100, Math.round(((alreadyPaid + val) / tot) * 100)) : 0;
  if (seg) seg.style.width = `${tot > 0 ? Math.min(100 - (alreadyPaid / tot) * 100, (val / tot) * 100) : 0}%`;
  if (pctEl) pctEl.textContent = `${newPct}%`;
  out.innerHTML = val > 0
    ? `المتبقي بعد الدفعة: <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>${left > 0 ? ' (دفعة جزئية)' : ' (سداد كامل)'}`
    : `المتبقي الحالي: <strong class="overdue">${f(r)}</strong>`;
}

export function addPay(e, n) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  x.a = +x.a;
  S.pendingPay = x;
  const v = get(n);
  const left = Math.max(0, rem(v) - x.a);
  open_(`
    <h2>تأكيد ${left > 0 ? 'الدفعة الجزئية' : 'سداد الفاتورة'}</h2>
    <div class="card" style="background:var(--surface-2)">
      <p style="margin:0;font-size:18px"><strong>${f(x.a)}</strong> عبر <strong>${M[x.m]}</strong></p>
      <p class="mut" style="margin:6px 0 0">الفاتورة ${esc(n)} · بتاريخ ${x.d}${x.r ? ' · مرجع: ' + esc(x.r) : ''}</p>
      <p style="margin:6px 0 0">المتبقي بعد التسجيل: <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong></p>
    </div>
    <button class="p mt-2" style="width:100%" onclick="doPay('${n}')">تأكيد التسجيل</button>
  `);
}

export function doPay(n) {
  const v = get(n);
  const x = S.pendingPay;
  const left = Math.max(0, rem(v) - x.a);
  run(async () => {
    if (S.DEMO) {
      v.pay.push({ a: x.a, m: x.m, d: x.d, r: x.r || '' });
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
  }, left > 0 ? 'تم تسجيل الدفعة الجزئية بنجاح' : 'تم سداد الفاتورة بالكامل');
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
        <div class="mut">العميل: ${esc(clientName(v.c))} · <bdi>${esc(clientWa(v.c))}</bdi></div>
        <div class="mut">تاريخ الاستحقاق: ${v.due}</div>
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
        ${v.pay.map(p => `<tr><td class="paid">دفعة ${p.d} · ${M[p.m] || p.m} ${esc(p.r)}</td><td class="paid" style="text-align:end">- ${f(p.a)}</td></tr>`).join('')}
        <tr><td><strong>المتبقي</strong></td><td style="text-align:end"><strong>${f(rem(v))}</strong></td></tr>
      </tbody>
    </table>

    ${payLines().length ? `<div class="card mt-2" style="background:var(--surface-2);font-size:13.5px"><strong>بيانات الدفع:</strong><br>${payLines().map(esc).join(' · ')}</div>` : ''}

    ${!isPro() ? `<p class="mut" style="text-align:center;font-size:12px;margin:10px 0 0">أُصدرت عبر منصة رَواج · <a href="#" onclick="event.preventDefault();showUpgrade('إزالة علامة رَواج','اجعل فواتيرك باسم متجرك وشعارك فقط في الباقة الاحترافية.')">أزل العلامة في PRO</a></p>` : ''}

    ${!v.draft && rem(v) > 0 ? `
      <div class="row-start mt-2 noprint">
        <button class="acc" onclick="payForm('${n}','partial')">+ إضافة دفع جزئي</button>
        <button class="p" onclick="payForm('${n}','full')">تسجيل دفع كامل</button>
      </div>
    ` : ''}

    <div class="row-start mt-2 noprint">
      ${!v.draft ? `<a class="btn p" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), msg))}">إرسال الفاتورة واتساب</a>` : `<button class="acc" onclick="sendQuoteWa('${n}')">إرسال كعرض سعر ${proTag()}</button>`}
      ${paid(v) > 0 && !v.draft ? `<button onclick="sendReceiptWa('${n}')">إيصال استلام ${proTag()}</button>` : ''}
      <button onclick="print()">طباعة / PDF</button>
      ${!v.draft ? `<button onclick="shareInvoice('${n}')">صورة PNG ${proTag()}</button>` : ''}
      <button onclick="dupInv('${n}')">تكرار ${proTag()}</button>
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
