import { S, isPro, clientName, pst, run, persistInventoryMeta } from '../state.js';
import { esc, f, PS, CY, day, open_, ok, opts, kv, toast, apiUrl, getApiBase, formatChatHTML } from '../utils.js';
import { LIMITS, canAddService, showUpgrade, hasProTrial, consumeProTrial } from '../plans.js';

const INV_AI_CHIPS = [
  'كم إجمالي قيمة بضاعتي وصافي الربح المتوقع؟',
  'ما أكثر منتج مربح في مخزوني؟',
  'ما المنتجات التي نفدت أو قاربت على النفاد؟',
  'عندي 15 قطعة عطر ملكي، السعر الصافي 4000 وسعر البيع 6500'
];

let FORM_PHOTO_DRAFT = '';

function hasConfiguredBackend() {
  return Boolean(getApiBase()) || !/\.github\.io$/i.test(location.hostname);
}

/** Compress uploaded/captured product image to lightweight crisp JPEG data URL (~15-25KB). */
function compressImageFile(file, maxDim = 320, quality = 0.74) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function calcInventoryTotals() {
  let totalUnits = 0;
  let totalCost = 0;
  let totalRetail = 0;
  let realizedProfit = 0;
  let lowCount = 0;
  let outCount = 0;
  for (const p of S.P) {
    const qty = Math.max(0, Number(p.qty) || 0);
    const cost = Math.max(0, Number(p.cost) || 0);
    const price = Math.max(0, Number(p.price) || 0);
    const minQty = Math.max(0, Number(p.minQty ?? 3) || 0);
    const sold = Math.max(0, Number(p.soldQty) || 0);
    totalUnits += qty;
    totalCost += qty * cost;
    totalRetail += qty * price;
    realizedProfit += sold * (price - cost);
    if (qty <= 0) outCount += 1;
    else if (qty <= minQty) lowCount += 1;
  }
  return {
    totalUnits,
    totalCost: Math.round(totalCost),
    totalRetail: Math.round(totalRetail),
    expectedProfit: Math.round(totalRetail - totalCost),
    realizedProfit: Math.round(realizedProfit),
    lowCount,
    outCount
  };
}

export function setSvcTab(tab) {
  S.svcTab = ['products', 'stock', 'ai'].includes(tab) ? tab : 'products';
  window.render();
}

export function pages() {
  if (S.ADM) return adminPagesView();

  const tab = S.svcTab || 'products';
  const stats = calcInventoryTotals();

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-services.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">المنتجات والمخزون (${S.P.length})</h2>
          <div class="mut">${stats.totalUnits} قطعة بالمخزون · ربح متوقع <strong class="paid">${f(stats.expectedProfit)}</strong></div>
        </div>
      </div>
      <button class="p" onclick="itemForm()">+ منتج جديد</button>
    </div>

    <div class="seg-tabs mt-1" id="invMainTabs">
      <button type="button" class="${tab === 'products' ? 'on' : ''}" onclick="setSvcTab('products')">المنتجات (${S.P.length})</button>
      <button type="button" class="${tab === 'stock' ? 'on' : ''}" onclick="setSvcTab('stock')">المخزون والأرباح</button>
      <button type="button" class="${tab === 'ai' ? 'on' : ''}" onclick="setSvcTab('ai')">وكيل المنتجات 📸</button>
    </div>

    ${tab === 'stock' ? stockProfitView(stats) : tab === 'ai' ? inventoryAiView() : productsListView(stats)}
  `;
}

function productsListView(stats) {
  const q = (S.prodSearch || '').trim().toLowerCase();
  const flt = S.prodFilter || 'all';
  const filtered = S.P
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => {
      const matchQ = !q || String(p.name || '').toLowerCase().includes(q) || String(p.cat || '').toLowerCase().includes(q);
      if (!matchQ) return false;
      const qty = Number(p.qty || 0);
      const minQ = Number(p.minQty ?? 3);
      if (flt === 'ok') return qty > minQ;
      if (flt === 'low') return qty > 0 && qty <= minQ;
      if (flt === 'out') return qty <= 0;
      return true;
    });

  return `
    <div class="filter-bar">
      <button class="filter-pill ${flt === 'all' ? 'on' : ''}" onclick="S.prodFilter='all';render()">الكل (${S.P.length})</button>
      <button class="filter-pill ${flt === 'ok' ? 'on' : ''}" onclick="S.prodFilter='ok';render()">متوفر</button>
      <button class="filter-pill ${flt === 'low' ? 'on' : ''}" onclick="S.prodFilter='low';render()">قارب النفاد (${stats.lowCount})</button>
      <button class="filter-pill ${flt === 'out' ? 'on' : ''}" onclick="S.prodFilter='out';render()">نفد (${stats.outCount})</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.prodSearch)}" placeholder="ابحث باسم المنتج أو التصنيف..." oninput="S.prodSearch=this.value;render()">
    </div>

    ${filtered.length
      ? filtered.map(({ p, i }) => {
          const qty = Math.max(0, Number(p.qty) || 0);
          const cost = Math.max(0, Number(p.cost) || 0);
          const price = Math.max(0, Number(p.price) || 0);
          const minQ = Math.max(0, Number(p.minQty ?? 3) || 0);
          const unitProfit = price - cost;
          const margin = price > 0 ? Math.round((unitProfit / price) * 100) : 0;
          const stockProfit = qty * unitProfit;
          const stockCls = qty <= 0 ? 'overdue' : qty <= minQ ? 'unpaid' : 'paid';
          const stockLbl = qty <= 0 ? 'نفد المخزون' : qty <= minQ ? `قارب النفاد (${qty})` : `بالمخزون: ${qty}`;
          const imgSrc = p.photo || 'assets/ico-services.jpg';

          return `
            <div class="card item prod-card">
              <div class="row" style="align-items:flex-start;gap:10px">
                <div class="row-start" style="align-items:flex-start;flex:1;min-width:0">
                  <div class="prod-thumb"><img src="${esc(imgSrc)}" alt="${esc(p.name)}"></div>
                  <div style="min-width:0;flex:1">
                    <strong style="font-size:16.5px;display:block">${esc(p.name)}</strong>
                    <div class="mut">${p.cat ? esc(p.cat) + ' · ' : ''}مُباع: ${Number(p.soldQty || 0)}</div>
                  </div>
                </div>
                <span class="tag ${stockCls}">${stockLbl}</span>
              </div>

              <div class="prod-metrics mt-1">
                <div class="prod-metric">
                  <span>الصافي (التكلفة)</span>
                  <strong>${cost > 0 ? f(cost) : '—'}</strong>
                </div>
                <div class="prod-metric">
                  <span>سعر البيع</span>
                  <strong style="color:var(--pri)">${f(price)}</strong>
                </div>
                <div class="prod-metric">
                  <span>الربح / قطعة</span>
                  <strong class="${unitProfit >= 0 ? 'paid' : 'overdue'}">${unitProfit >= 0 ? '+' : ''}${f(unitProfit)}${cost > 0 ? ` (${margin}%)` : ''}</strong>
                </div>
              </div>

              <div class="row mt-2" style="padding-top:8px;border-top:1px solid var(--line)">
                <div class="mut" style="font-size:12.5px">ربح الكمية: <strong class="${stockProfit >= 0 ? 'paid' : 'overdue'}">${f(stockProfit)}</strong></div>
                <div class="row-start" style="gap:6px">
                  <button type="button" class="sm" aria-label="إنقاص الكمية" onclick="stepProdQty(${i},-1)">−</button>
                  <strong style="min-width:24px;text-align:center">${qty}</strong>
                  <button type="button" class="sm p" aria-label="زيادة الكمية" onclick="stepProdQty(${i},1)">+</button>
                  <button type="button" class="sm" onclick="itemForm(${i})">تعديل</button>
                  <button type="button" class="sm danger" onclick="delService(${i},this)">حذف</button>
                </div>
              </div>
            </div>
          `;
        }).join('')
      : `<div class="card empty">
           <img src="assets/empty.jpg" alt="">
           <b>لا توجد منتجات مطابقة</b>
           أضف أول منتج بالتصوير المباشر أو دع وكيل المنتجات الذكي يرتبها لك.
           <div class="row-start mt-2" style="justify-content:center">
             <button class="p sm" onclick="itemForm()">+ إضافة منتج</button>
             <button class="acc sm" onclick="setSvcTab('ai')">جرّب وكيل المنتجات 📸</button>
           </div>
         </div>`
    }
  `;
}

function stockProfitView(stats) {
  const alerts = S.P.map((p, i) => ({ p, i })).filter(({ p }) => Number(p.qty || 0) <= Number(p.minQty ?? 3));
  const stockInvs = Array.isArray(S.STOCK_INVS) ? S.STOCK_INVS : [];

  return `
    <section class="app-hero mt-1">
      <div>
        <span class="pro-pill lg">مستقل عن فواتير الزبائن</span>
        <p style="margin:8px 0 2px">صافي الربح المتوقع من بضاعتك الحالية</p>
        <h2 style="margin:0"><bdi style="color:#ffca63">${f(stats.expectedProfit)}</bdi></h2>
        <p style="margin:6px 0 12px">رأس المال (الصافي): <strong>${f(stats.totalCost)}</strong> · قيمة البيع: <strong>${f(stats.totalRetail)}</strong></p>
        <div class="row-start" style="flex-wrap:wrap">
          <button type="button" class="acc" onclick="stockSummaryInvoice()">🧾 فاتورة البضاعة الكاملة</button>
          <button type="button" class="sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.24);box-shadow:none" onclick="stockIntakeForm()">+ توريد بضاعة جديدة</button>
        </div>
      </div>
      <div class="hero-art-stage">
        <img class="app-hero-img" src="assets/reports-art.jpg" alt="المخزون والأرباح">
      </div>
    </section>

    <div class="grid">
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-services.jpg" alt=""></div>
        <span class="mut">إجمالي القطع بالمخزن</span>
        <b>${stats.totalUnits} قطعة</b>
        <span class="mut">عبر ${S.P.length} منتجات</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-wallet.jpg" alt=""></div>
        <span class="mut">الربح المحقق (من المبيعات)</span>
        <b class="paid">${f(stats.realizedProfit)}</b>
        <span class="mut">يُحسب تلقائيًا عند كل بيع</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-partial.jpg" alt=""></div>
        <span class="mut">رأس مال البضاعة (الصافي)</span>
        <b>${f(stats.totalCost)}</b>
        <span class="mut">تكلفة الشراء المخزّنة</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-clock.jpg" alt=""></div>
        <span class="mut">تنبيهات المخزون</span>
        <b class="${(stats.outCount + stats.lowCount) > 0 ? 'overdue' : 'paid'}">${stats.outCount + stats.lowCount} منتج</b>
        <span class="mut">${stats.outCount} نفد · ${stats.lowCount} قارب النفاد</span>
      </div>
    </div>

    ${alerts.length ? `
      <div class="card mt-2" style="border-color:color-mix(in srgb,var(--bad) 30%,var(--line))">
        <strong class="overdue">⚠️ بضاعة نفدت أو قاربت على النفاد (${alerts.length})</strong>
        ${alerts.map(({ p, i }) => `
          <div class="row" style="padding:8px 0;border-top:1px solid var(--line);margin-top:6px">
            <div>
              <strong>${esc(p.name)}</strong>
              <div class="mut">المتبقي: <strong class="${p.qty <= 0 ? 'overdue' : ''}">${p.qty}</strong> · الصافي: ${f(p.cost || 0)}</div>
            </div>
            <button type="button" class="sm p" onclick="quickRestockPrompt(${i})">+ توريد</button>
          </div>
        `).join('')}
      </div>
    ` : ''}

    <div class="card mt-2">
      <div class="row" style="margin-bottom:6px">
        <div>
          <strong>🧾 فواتير البضاعة والتوريد (${stockInvs.length})</strong>
          <div class="mut">خاصة بمخزونك وأسعار التكلفة — منفصلة تمامًا عن فواتير الزبائن</div>
        </div>
        <button type="button" class="sm acc" onclick="stockIntakeForm()">+ فاتورة بضاعة</button>
      </div>
      ${stockInvs.length
        ? stockInvs.slice().reverse().map((inv, revIdx) => {
            const realIdx = stockInvs.length - 1 - revIdx;
            const expProf = Number(inv.totalRetail || 0) - Number(inv.totalCost || 0);
            return `
              <div class="row" style="padding:10px 0;border-top:1px solid var(--line)">
                <div>
                  <strong>${esc(inv.number)} · ${esc(inv.supplier || 'توريد مخزون')}</strong>
                  <div class="mut">${esc(inv.date)} · ${(inv.items || []).length} أصناف · التكلفة ${f(inv.totalCost || 0)} · الربح المتوقع <span class="paid">${f(expProf)}</span></div>
                </div>
                <div class="row-start" style="gap:6px">
                  <button type="button" class="sm" onclick="showStockInvoice(${realIdx})">فتح الفاتورة</button>
                  <button type="button" class="sm danger" onclick="delStockInvoice(${realIdx},this)">حذف</button>
                </div>
              </div>
            `;
          }).join('')
        : '<p class="mut" style="margin:6px 0 0">لم تسجّل فاتورة توريد بعد. اضغط «+ فاتورة بضاعة» لتسجيل بضاعة جديدة أو «فاتورة البضاعة الكاملة» لجرد مخزونك الحالي.</p>'
      }
    </div>
  `;
}

function inventoryAiView() {
  const ai = S.INV_AI || { chat: [], wait: false, pendingImg: null };
  const chat = Array.isArray(ai.chat) ? ai.chat : [];

  return `
    <div class="card mt-1">
      <strong>🤖📸 وكيل المنتجات والمخزون الذكي</strong>
      <p class="mut" style="margin:4px 0 10px">صوّر أي منتج بالكاميرا واكتب له الكمية والسعر الصافي وسعر البيع — وهو يتعرّف عليه ويحسب أرباحك ويرتّبه لك في المخزون بضغطة زر!</p>

      <div id="invAiLog">
        ${chat.length
          ? chat.map((m, mi) => `
              <div class="msg ${m.role === 'user' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:3px">${m.role === 'user' ? 'أنت' : 'وكيل المنتجات 🤖'}</div>
                ${m.photo ? `<img class="inv-ai-thumb" src="${esc(m.photo)}" alt="صورة المنتج">` : ''}
                ${m.role === 'user' ? `<div class="msg-txt">${esc(m.content)}</div>` : formatChatHTML(m.content)}
                ${Array.isArray(m.actions) && m.actions.length ? `
                  <div class="ag-actions">
                    ${m.actions.map((a, aiIdx) => {
                      const prof = (Number(a.price || 0) - Number(a.cost || 0));
                      const totProf = prof * Number(a.qty || 0);
                      const desc = a.type === 'add_product'
                        ? `<strong>${esc(a.name)}</strong> (${esc(a.cat || 'منتجات')}) · الكمية: <strong>${a.qty}</strong> · الصافي: ${f(a.cost)} · البيع: ${f(a.price)} · الربح المتوقع: <strong class="paid">${f(totProf)}</strong>`
                        : a.type === 'restock_product'
                          ? `توريد <strong>+${a.add_qty}</strong> لـ <strong>${esc(a.name)}</strong>${a.cost !== undefined ? ` (الصافي ${f(a.cost)})` : ''}`
                          : `تحديث <strong>${esc(a.name)}</strong>${a.qty !== undefined ? ` · الكمية ${a.qty}` : ''}${a.cost !== undefined ? ` · الصافي ${f(a.cost)}` : ''}${a.price !== undefined ? ` · البيع ${f(a.price)}` : ''}`;
                      return `
                        <div class="ag-action ${a.done ? 'done' : ''}">
                          <span>${desc}</span>
                          ${a.done
                            ? '<span class="tag paid">تم الحفظ ✓</span>'
                            : `<button type="button" class="sm acc" onclick="runInvAiAction(${mi},${aiIdx})">حفظ في المخزون ✓</button>`
                          }
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
            `).join('')
          : '<div class="msg">أهلًا بك! 👋 صوّر أي منتج عندك أو اكتب لي مثلًا: «عندي 20 عطر عود، شريته بـ 3500 وأبيعه بـ 5500» — وسأرتب لك اسمه وكميته وسعره الصافي وربحك تلقائيًا!</div>'
        }
        ${ai.wait ? '<div class="msg msg-wait">جارٍ تحليل الصورة وحساب الأسعار والأرباح…</div>' : ''}
      </div>

      <div class="chips">${INV_AI_CHIPS.map((c, i) => `<button type="button" onclick="pickInvAiChip(${i})">${esc(c)}</button>`).join('')}</div>

      ${ai.pendingImg ? `
        <div class="inv-pending-photo mt-1">
          <img src="${esc(ai.pendingImg)}" alt="معاينة المنتج">
          <div style="flex:1">
            <strong>صورة المنتج جاهزة للإرسال ✓</strong>
            <div class="mut">اكتب الكمية والسعر الصافي وسعر البيع ثم اضغط إرسال</div>
          </div>
          <button type="button" class="sm danger" onclick="clearInvAiPhoto()">إزالة</button>
        </div>
      ` : ''}

      <form onsubmit="sendInvAi(event)" class="mt-1">
        <input type="file" id="invAiCamInp" accept="image/*" capture="environment" hidden onchange="pickProdPhoto(this,'ai')">
        <input type="file" id="invAiGalInp" accept="image/*" hidden onchange="pickProdPhoto(this,'ai')">
        <textarea id="invAiInput" name="msg" rows="2" maxlength="900" placeholder="اكتب مثلًا: عندي 20 قطعة، السعر الصافي 1500 وسعر البيع 2200 (أو اسأل عن مخزونك وأرباحك)…"></textarea>
        <div class="row-start mt-1" style="flex-wrap:wrap">
          <button type="button" class="mic-btn" onclick="document.getElementById('invAiCamInp').click()" ${ai.wait ? 'disabled' : ''}>📸 صوّر منتج</button>
          <button type="button" class="sm" onclick="document.getElementById('invAiGalInp').click()" ${ai.wait ? 'disabled' : ''}>🖼️ صورة</button>
          <button class="p" ${ai.wait ? 'disabled' : ''}>إرسال للوكيل</button>
          ${chat.length ? '<button type="button" class="sm" onclick="clearInvAiChat()">مسح</button>' : ''}
        </div>
      </form>
    </div>
  `;
}

export async function pickProdPhoto(input, target = 'form') {
  const file = input?.files?.[0];
  if (!file) return;
  try {
    toast('جارٍ تجهيز الصورة…');
    const dataUrl = await compressImageFile(file, target === 'ai' ? 512 : 300, 0.76);
    if (target === 'ai') {
      S.INV_AI.pendingImg = dataUrl;
      S.INV_AI.pendingMime = 'image/jpeg';
      window.render();
      toast('الصورة جاهزة — اكتب السعر والكمية وأرسل للوكيل ✓');
    } else {
      FORM_PHOTO_DRAFT = dataUrl;
      const prev = document.getElementById('prodFormImgPreview');
      if (prev) {
        prev.src = dataUrl;
        prev.hidden = false;
      }
      const clr = document.getElementById('prodFormImgClear');
      if (clr) clr.hidden = false;
      toast('تم التقاط صورة المنتج ✓');
    }
  } catch (err) {
    toast(err.message || 'تعذر تجهيز الصورة');
  } finally {
    input.value = '';
  }
}

export function clearInvAiPhoto() {
  S.INV_AI.pendingImg = null;
  window.render();
}

export function clearInvAiChat() {
  S.INV_AI.chat = [];
  S.INV_AI.pendingImg = null;
  window.render();
}

export function pickInvAiChip(i) {
  const inp = document.getElementById('invAiInput');
  if (inp && INV_AI_CHIPS[i]) {
    inp.value = INV_AI_CHIPS[i];
    inp.focus();
  }
}

function localInventoryAiFallback(msg, hasPhoto) {
  const stats = calcInventoryTotals();
  const norm = String(msg || '').trim();
  const nums = (norm.match(/\d+(?:[.,]\d+)?/g) || []).map(x => Number(x.replace(',', '.'))).filter(Number.isFinite);

  // Try to parse "عندي X قطعة ... الصافي Y ... البيع Z"
  const qtyM = norm.match(/(?:عندي|كميه|كمية|عدد)\s*(\d+)/);
  const costM = norm.match(/(?:صافي|الصافي|تكلفه|تكلفة|شريت|شريته|شراء|جمله|جملة)[^\d]{0,16}(\d+(?:[.,]\d+)?)/);
  const sellM = norm.match(/(?:بيع|البيع|ابيع|أبيع|ابيعة|أبيعه|للزبون)[^\d]{0,16}(\d+(?:[.,]\d+)?)/);

  if (costM || sellM || (hasPhoto && nums.length >= 2)) {
    const qty = qtyM ? Number(qtyM[1]) : (nums.length >= 3 ? nums[0] : 10);
    const cost = costM ? Number(costM[1].replace(',', '.')) : (nums.length >= 2 ? nums[nums.length - 2] : 0);
    const price = sellM ? Number(sellM[1].replace(',', '.')) : (nums.length >= 1 ? nums[nums.length - 1] : cost);
    let guessName = norm
      .replace(/(?:عندي|كمية|كميه|قطعة|قطع|حبة|حبات|السعر|الصافي|التكلفة|تكلفة|سعر|البيع|أبيعه|ابيعه|شريته|شريت|بـ|هو|و|في|من|أوقية|\d+)/g, ' ')
      .replace(/[،,.:؛\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 45);
    if (guessName.length < 2) guessName = hasPhoto ? 'منتج جديد (مصوّر)' : 'منتج جديد';
    const unitProfit = price - cost;
    return {
      text: `جهّزت لك بيانات **${guessName}** ✓\n• الكمية: **${qty} قطعة**\n• السعر الصافي: **${f(cost)}** · سعر البيع: **${f(price)}**\n• الربح للقطعة: **${f(unitProfit)}** · إجمالي الربح المتوقع: **${f(unitProfit * qty)}**\nاضغط «حفظ في المخزون ✓» لإضافته فورًا.`,
      actions: [{ type: 'add_product', name: guessName, cat: 'منتجات', qty, cost, price, min_qty: 3 }]
    };
  }

  if (/(نفد|قارب|نقص|قليل)/.test(norm)) {
    const low = S.P.filter(p => Number(p.qty || 0) <= Number(p.minQty ?? 3));
    return {
      text: low.length
        ? `المنتجات التي نفدت أو قاربت على النفاد (${low.length}):\n` + low.map(p => `• **${p.name}**: متبقي **${p.qty}**`).join('\n')
        : 'ممتاز! جميع منتجاتك متوفرة بكميات جيدة في المخزون حاليًا ✓',
      actions: []
    };
  }

  if (/(اكثر|أكثر|مربح|ربح|قيمة|بضاع|مخزون|راس المال|رأس المال)/.test(norm)) {
    const sorted = [...S.P].sort((a, b) => (b.price - b.cost) - (a.price - a.cost));
    const top = sorted[0];
    return {
      text: `ملخص مخزون **${S.BIZ}**:\n• إجمالي القطع: **${stats.totalUnits} قطعة** (${S.P.length} منتجات)\n• رأس المال (الصافي): **${f(stats.totalCost)}**\n• قيمة البيع المتوقعة: **${f(stats.totalRetail)}**\n• **صافي الربح المتوقع:** **${f(stats.expectedProfit)}**\n${top ? `• أعلى منتج ربحًا للقطعة: **${top.name}** (+${f(top.price - top.cost)})` : ''}`,
      actions: []
    };
  }

  return {
    text: hasPhoto
      ? 'رأيت صورة المنتج ✓ اكتب لي الكمية والسعر الصافي وسعر البيع (مثال: «عندي 15 قطعة، الصافي 2000 والبيع 3200») وسأحفظه لك مع صورته فورًا!'
      : 'أهلًا بك! يمكنك تصوير أي منتج بالكاميرا 📸 وكتابة الكمية والسعر الصافي وسعر البيع وسأرتب لك كل شيء، أو اسألني عن قيمة بضاعتك وأرباحك.',
    actions: []
  };
}

export async function sendInvAi(e) {
  e.preventDefault();
  if (S.INV_AI.wait) return;
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد اليومين. اشترك في PRO للمتابعة!');
  }

  const msg = (e.target.msg?.value || '').trim();
  const photoDataUrl = S.INV_AI.pendingImg || '';
  if (!msg && !photoDataUrl) return toast('اكتب رسالة أو التقط صورة للمنتج أولًا');

  e.target.msg.value = '';
  S.INV_AI.pendingImg = null;
  const userContent = msg || 'تعرّف على هذا المنتج من الصورة وجهّز بياناته للمخزون';
  const prevHistory = S.INV_AI.chat.slice(-8).map(m => ({ role: m.role, content: m.content }));
  S.INV_AI.chat.push({ role: 'user', content: userContent, photo: photoDataUrl });
  S.INV_AI.wait = true;
  window.render();

  try {
    if (!S.DEMO && hasConfiguredBackend()) {
      const { data: { session } } = await S.db.auth.getSession();
      const imageBase64 = photoDataUrl.includes(',') ? photoDataUrl.split(',')[1] : '';
      const payload = {
        workspace_id: S.WS,
        message: userContent,
        messages: prevHistory,
        image_base64: imageBase64,
        image_mime: S.INV_AI.pendingMime || 'image/jpeg',
        context: { business: S.BIZ, products: S.P.map(p => ({ name: p.name, cat: p.cat, qty: p.qty, cost: p.cost, price: p.price, minQty: p.minQty, soldQty: p.soldQty })) }
      };
      const attempt = () => fetch(apiUrl('/api/inventory-agent'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify(payload)
      });
      let resp;
      try { resp = await attempt(); } catch (_) {
        await new Promise(r => setTimeout(r, 2500));
        resp = await attempt();
      }
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 403) throw new Error(data.error || 'انتهت التجربة المجانية (يومان)');
      if (!resp.ok) throw new Error(data.error || 'تعذر الاتصال بوكيل المنتجات');
      if (!isPro()) consumeProTrial('وكيل المنتجات الذكي');
      S.INV_AI.chat.push({
        role: 'assistant',
        content: data.text || 'تم.',
        actions: Array.isArray(data.actions) ? data.actions.map(a => ({ ...a, photo: photoDataUrl })) : []
      });
      return;
    }

    const local = localInventoryAiFallback(userContent, Boolean(photoDataUrl));
    if (!isPro()) consumeProTrial('وكيل المنتجات الذكي');
    S.INV_AI.chat.push({
      role: 'assistant',
      content: local.text,
      actions: local.actions.map(a => ({ ...a, photo: photoDataUrl }))
    });
  } catch (err) {
    S.INV_AI.chat.push({ role: 'assistant', content: `تنبيه: ${err.message || 'تعذر الاتصال بالوكيل، أعد المحاولة.'}`, actions: [] });
  } finally {
    S.INV_AI.wait = false;
    window.render();
  }
}

export async function runInvAiAction(msgIdx, actIdx) {
  const m = S.INV_AI.chat?.[msgIdx];
  const a = m?.actions?.[actIdx];
  if (!a || a.done) return;

  if (a.type === 'add_product') {
    if (!canAddService()) {
      return showUpgrade(`وصلت للحد الأقصى (${LIMITS.services} منتجات)`, 'ارتقِ للاحترافية لإضافة منتجات ومخزون بلا حدود.');
    }
    const row = { workspace_id: S.WS, name: a.name, default_price: +a.price || 0, category: a.cat || 'منتجات' };
    try {
      let newId = 'p-' + Date.now();
      if (!S.DEMO && S.db && S.WS) {
        const res = ok(await S.db.from('services_or_pages').insert(row).select('id').single());
        newId = res.id;
      }
      S.P.push({
        id: newId,
        name: row.name,
        cat: row.category,
        price: row.default_price,
        cost: +a.cost || 0,
        qty: Math.max(0, Math.round(+a.qty || 0)),
        minQty: Math.max(0, Math.round(+a.min_qty || 3)),
        soldQty: 0,
        photo: a.photo || '',
        url: '',
        cycle: 'campaign',
        status: 'available',
        client: '',
        end: ''
      });
      await persistInventoryMeta();
      a.done = true;
      window.render();
      toast(`تم حفظ «${a.name}» في المخزون ✓`);
    } catch (err) {
      toast(err.message || 'تعذر حفظ المنتج');
    }
  } else if (a.type === 'update_product' || a.type === 'restock_product') {
    const idx = S.P.findIndex(p => p.name.trim().toLowerCase() === String(a.name || '').trim().toLowerCase() || p.name.includes(a.name));
    if (idx < 0) return toast(`لم أجد منتجًا باسم «${a.name}»`);
    const p = S.P[idx];
    if (a.type === 'restock_product') {
      p.qty = Math.max(0, Number(p.qty || 0) + Math.max(1, Math.round(+a.add_qty || 1)));
      if (a.cost !== undefined) p.cost = Math.max(0, +a.cost || 0);
    } else {
      if (a.qty !== undefined) p.qty = Math.max(0, Math.round(+a.qty || 0));
      if (a.cost !== undefined) p.cost = Math.max(0, +a.cost || 0);
      if (a.price !== undefined) p.price = Math.max(0, +a.price || 0);
      if (a.cat) p.cat = a.cat;
      if (a.photo) p.photo = a.photo;
    }
    try {
      if (!S.DEMO && S.db && p.id) {
        await S.db.from('services_or_pages').update({ default_price: p.price, category: p.cat }).eq('id', p.id);
      }
      await persistInventoryMeta();
      a.done = true;
      window.render();
      toast(`تم تحديث «${p.name}» في المخزون ✓`);
    } catch (err) {
      toast(err.message || 'تعذر التحديث');
    }
  }
}

export async function stepProdQty(i, delta) {
  const p = S.P[i];
  if (!p) return;
  p.qty = Math.max(0, Math.round(Number(p.qty || 0) + delta));
  window.render();
  await persistInventoryMeta();
}

export function quickRestockPrompt(i) {
  const p = S.P[i];
  if (!p) return;
  open_(`
    <h2>توريد سريع: ${esc(p.name)}</h2>
    <p class="mut">الكمية الحالية: <strong>${p.qty}</strong> · السعر الصافي الحالي: <strong>${f(p.cost || 0)}</strong></p>
    <form onsubmit="saveQuickRestock(event,${i})">
      <label>الكمية المضافة للمخزون
        <input name="add_qty" type="number" min="1" step="1" required value="10">
      </label>
      <label>السعر الصافي للقطعة (التكلفة)
        <input name="cost" type="number" min="0" step="0.01" required value="${p.cost || 0}">
      </label>
      <label>المورد / المصدر (اختياري)
        <input name="supplier" placeholder="مثال: سوق الجملة">
      </label>
      <button class="p mt-1" style="width:100%">إضافة للمخزون وتسجيل فاتورة توريد</button>
    </form>
  `);
}

export async function saveQuickRestock(e, i) {
  e.preventDefault();
  const p = S.P[i];
  if (!p) return;
  const x = Object.fromEntries(new FormData(e.target));
  const addQty = Math.max(1, Math.round(+x.add_qty || 1));
  const cost = Math.max(0, +x.cost || 0);
  p.qty = Math.max(0, Number(p.qty || 0) + addQty);
  p.cost = cost;
  const nextNum = 'STK-' + (101 + (S.STOCK_INVS?.length || 0));
  S.STOCK_INVS = Array.isArray(S.STOCK_INVS) ? S.STOCK_INVS : [];
  S.STOCK_INVS.push({
    number: nextNum,
    date: day(0),
    supplier: (x.supplier || 'توريد مخزون').trim(),
    notes: '',
    items: [{ name: p.name, qty: addQty, cost, price: p.price }],
    totalCost: Math.round(addQty * cost),
    totalRetail: Math.round(addQty * p.price)
  });
  document.getElementById('dlg')?.close();
  await persistInventoryMeta();
  window.render();
  toast(`تم توريد +${addQty} لـ «${p.name}» وتسجيل فاتورة ${nextNum} ✓`);
}

/* ---------- Stock / Goods Invoices (Separate from Customer Invoices!) ---------- */
export function stockIntakeForm() {
  if (!S.P.length) {
    return open_(`
      <h2>أضف منتجاتك أولًا</h2>
      <p class="mut">أضف منتجًا واحدًا على الأقل لتسجيل فاتورة توريد بضاعة.</p>
      <button class="p mt-1" onclick="dlg.close();itemForm()">+ إضافة منتج</button>
    `);
  }
  open_(`
    <h2>🧾 فاتورة توريد بضاعة جديدة</h2>
    <p class="mut">سجّل بضاعة اشتريتها لمتجرك؛ تُضاف الكمية تلقائيًا للمخزون وتحفظ في سجل فواتير البضاعة بعيدًا عن فواتير الزبائن.</p>
    <form onsubmit="saveStockIntake(event)">
      <label>اسم المورد أو التاجر (الجملة)
        <input name="supplier" required maxlength="80" placeholder="مثال: مؤسسة النور للجملة">
      </label>
      <label>المنتج
        <select name="prod_idx">
          ${S.P.map((p, idx) => `<option value="${idx}">${esc(p.name)} (المتوفر: ${p.qty})</option>`).join('')}
        </select>
      </label>
      <div class="grid" style="margin-top:0">
        <label>الكمية المشتراة
          <input name="qty" type="number" min="1" step="1" required value="10">
        </label>
        <label>السعر الصافي للقطعة
          <input name="cost" type="number" min="0" step="0.01" required value="${S.P[0]?.cost || 0}">
        </label>
      </div>
      <label>ملاحظة (اختياري)
        <input name="notes" maxlength="140" placeholder="مثال: دفعة بداية الشهر">
      </label>
      <button class="p mt-1" style="width:100%">حفظ فاتورة البضاعة وتحديث المخزون ✓</button>
    </form>
  `);
}

export async function saveStockIntake(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const p = S.P[+x.prod_idx];
  if (!p) return;
  const qty = Math.max(1, Math.round(+x.qty || 1));
  const cost = Math.max(0, +x.cost || 0);
  p.qty = Math.max(0, Number(p.qty || 0) + qty);
  if (cost > 0) p.cost = cost;

  const nextNum = 'STK-' + (101 + (S.STOCK_INVS?.length || 0));
  S.STOCK_INVS = Array.isArray(S.STOCK_INVS) ? S.STOCK_INVS : [];
  S.STOCK_INVS.push({
    number: nextNum,
    date: day(0),
    supplier: (x.supplier || 'مورد بضاعة').trim(),
    notes: (x.notes || '').trim(),
    items: [{ name: p.name, qty, cost, price: p.price }],
    totalCost: Math.round(qty * cost),
    totalRetail: Math.round(qty * p.price)
  });
  document.getElementById('dlg')?.close();
  await persistInventoryMeta();
  window.render();
  toast(`تم حفظ فاتورة البضاعة ${nextNum} وتحديث المخزون ✓`);
}

export function showStockInvoice(idx) {
  const inv = S.STOCK_INVS?.[idx];
  if (!inv) return;
  const expProf = Number(inv.totalRetail || 0) - Number(inv.totalCost || 0);
  const waTxt = [
    `🧾 فاتورة بضاعة وتوريد رقم ${inv.number} — ${S.BIZ}`,
    `التاريخ: ${inv.date} | المورد: ${inv.supplier}`,
    ...(inv.items || []).map(it => `• ${it.name} (×${it.qty}) — الصافي: ${f(it.cost)} | البيع: ${f(it.price)}`),
    `إجمالي التكلفة (رأس المال): ${f(inv.totalCost)}`,
    `قيمة البيع المتوقعة: ${f(inv.totalRetail)}`,
    `صافي الربح المتوقع: ${f(expProf)}`
  ].join('\n');

  open_(`
    <div class="row" style="margin-bottom:8px">
      <div>
        <span class="tag unpaid">فاتورة بضاعة (خاصة بالمتجر)</span>
        <h2 style="margin:6px 0 0">${esc(inv.number)}</h2>
      </div>
      <span class="mut">${esc(inv.date)}</span>
    </div>
    <p class="mut" style="margin:0 0 10px">المورد: <strong>${esc(inv.supplier || '—')}</strong>${inv.notes ? ` · ${esc(inv.notes)}` : ''}</p>
    <table>
      <thead><tr><th>المنتج</th><th>الكمية</th><th>الصافي</th><th style="text-align:end">الإجمالي</th></tr></thead>
      <tbody>
        ${(inv.items || []).map(it => `
          <tr>
            <td><strong>${esc(it.name)}</strong><div class="mut">البيع: ${f(it.price)}</div></td>
            <td>×${it.qty}</td>
            <td>${f(it.cost)}</td>
            <td style="text-align:end">${f(it.qty * it.cost)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>إجمالي التكلفة (الصافي)</span><strong>${f(inv.totalCost)}</strong></div>
      <div class="row"><span>قيمة البيع المتوقعة</span><strong>${f(inv.totalRetail)}</strong></div>
      <div class="row"><span>صافي الربح المتوقع</span><strong class="paid">${f(expProf)}</strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <button class="p" onclick="print()">طباعة / PDF</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waTxt)}">مشاركة واتساب</a>
    </div>
  `);
}

export function stockSummaryInvoice() {
  const stats = calcInventoryTotals();
  const waTxt = [
    `📦 فاتورة وجرد البضاعة الكامل — ${S.BIZ} (${day(0)})`,
    ...S.P.map(p => `• ${p.name}: ${p.qty} قطعة | الصافي ${f(p.cost || 0)} | البيع ${f(p.price)} | ربح/قطعة ${f((p.price || 0) - (p.cost || 0))}`),
    `— إجمالي القطع: ${stats.totalUnits}`,
    `— رأس المال (الصافي): ${f(stats.totalCost)}`,
    `— قيمة البيع المتوقعة: ${f(stats.totalRetail)}`,
    `— صافي الربح المتوقع: ${f(stats.expectedProfit)}`
  ].join('\n');

  open_(`
    <div class="row" style="margin-bottom:8px">
      <div>
        <span class="pro-pill">فاتورة البضاعة وجرد المخزون</span>
        <h2 style="margin:6px 0 0">${esc(S.BIZ)}</h2>
      </div>
      <span class="mut">${day(0)}</span>
    </div>
    <p class="mut" style="margin:0 0 10px">تقرير خاص بصاحب المتجر (مستقل عن فواتير الزبائن):</p>
    <div style="overflow-x:auto">
      <table>
        <thead><tr><th>المنتج</th><th>العدد</th><th>الصافي</th><th>البيع</th><th style="text-align:end">ربح الكمية</th></tr></thead>
        <tbody>
          ${S.P.map(p => {
            const prof = (Number(p.price || 0) - Number(p.cost || 0)) * Number(p.qty || 0);
            return `
              <tr>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${p.qty}</td>
                <td>${f(p.cost || 0)}</td>
                <td>${f(p.price || 0)}</td>
                <td style="text-align:end" class="${prof >= 0 ? 'paid' : 'overdue'}">${f(prof)}</td>
              </tr>
            `;
          }).join('') || '<tr><td colspan="5">لا توجد منتجات بعد</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>إجمالي القطع في المخزن</span><strong>${stats.totalUnits} قطعة</strong></div>
      <div class="row"><span>رأس المال (إجمالي الصافي)</span><strong>${f(stats.totalCost)}</strong></div>
      <div class="row"><span>قيمة البيع المتوقعة</span><strong>${f(stats.totalRetail)}</strong></div>
      <div class="row"><span>صافي الربح المتوقع</span><strong class="paid">${f(stats.expectedProfit)}</strong></div>
      <div class="row"><span>الربح المحقق من المبيعات</span><strong class="paid">${f(stats.realizedProfit)}</strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <button class="p" onclick="print()">طباعة / PDF</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waTxt)}">إرسال لنفسي واتساب</a>
    </div>
  `);
}

/* ---------- Add / Edit Product Modal (with Camera + Live Profit Preview) ---------- */
export function updateProdProfitPreview() {
  const form = document.getElementById('prodEditForm');
  const box = document.getElementById('prodProfitBox');
  if (!form || !box) return;
  const qty = Math.max(0, Number(form.qty?.value || 0));
  const cost = Math.max(0, Number(form.cost?.value || 0));
  const price = Math.max(0, Number(form.price?.value || 0));
  const unitP = price - cost;
  const margin = price > 0 ? Math.round((unitP / price) * 100) : 0;
  const totP = unitP * qty;
  box.innerHTML = `
    <div class="row"><span>الربح الصافي للقطعة:</span><strong class="${unitP >= 0 ? 'paid' : 'overdue'}">${unitP >= 0 ? '+' : ''}${f(unitP)}${price > 0 ? ` (${margin}%)` : ''}</strong></div>
    <div class="row"><span>إجمالي رأس المال (الصافي × الكمية):</span><strong>${f(cost * qty)}</strong></div>
    <div class="row"><span>إجمالي الربح المتوقع للكمية:</span><strong class="${totP >= 0 ? 'paid' : 'overdue'}">${totP >= 0 ? '+' : ''}${f(totP)}</strong></div>
  `;
}

export function clearFormPhoto() {
  FORM_PHOTO_DRAFT = '';
  const prev = document.getElementById('prodFormImgPreview');
  if (prev) { prev.src = ''; prev.hidden = true; }
  const clr = document.getElementById('prodFormImgClear');
  if (clr) clr.hidden = true;
}

export function itemForm(i) {
  const isNew = i === undefined || i === null || i < 0;
  if (isNew && !canAddService()) {
    return showUpgrade(
      `وصلت للحد الأقصى للمنتجات (${LIMITS.services} منتجات)`,
      'الباقة الأساسية تسمح بحفظ 6 منتجات فقط. ارتقِ إلى الباقة الاحترافية لمخزون غير محدود مع الكاشير ووكيل المنتجات الذكي!'
    );
  }
  const p = S.P[i] || { name: '', price: '', cost: '', qty: 1, minQty: 3, cat: '', photo: '' };
  FORM_PHOTO_DRAFT = p.photo || '';
  open_(`
    <h2>${S.P[i] ? 'تعديل المنتج والمخزون' : 'إضافة منتج جديد للمخزون'}</h2>
    <form id="prodEditForm" onsubmit="saveItem(event,${i ?? -1})">
      <div class="prod-photo-picker">
        <img id="prodFormImgPreview" src="${esc(FORM_PHOTO_DRAFT)}" alt="" ${FORM_PHOTO_DRAFT ? '' : 'hidden'}>
        <div class="row-start" style="flex-wrap:wrap">
          <input type="file" id="prodCamInp" accept="image/*" capture="environment" hidden onchange="pickProdPhoto(this,'form')">
          <input type="file" id="prodGalInp" accept="image/*" hidden onchange="pickProdPhoto(this,'form')">
          <button type="button" class="sm acc" onclick="document.getElementById('prodCamInp').click()">📸 صوّر المنتج بالكاميرا</button>
          <button type="button" class="sm" onclick="document.getElementById('prodGalInp').click()">🖼️ اختر صورة</button>
          <button type="button" id="prodFormImgClear" class="sm danger" onclick="clearFormPhoto()" ${FORM_PHOTO_DRAFT ? '' : 'hidden'}>حذف الصورة</button>
        </div>
      </div>

      <label>اسم المنتج <input name="name" required maxlength="80" placeholder="مثال: عطر عود فاخر" value="${esc(p.name)}"></label>
      <div class="grid" style="margin-top:0">
        <label>التصنيف (اختياري) <input name="cat" maxlength="40" placeholder="عطور، ملابس، إلكترونيات..." value="${esc(p.cat || '')}"></label>
        <label>الكمية المتوفرة بالمخزون <input name="qty" type="number" min="0" step="1" required value="${p.qty ?? 1}" oninput="updateProdProfitPreview()"></label>
      </div>
      <div class="grid" style="margin-top:0">
        <label>السعر الصافي (التكلفة) <input name="cost" type="number" min="0" step="0.01" required value="${p.cost ?? 0}" oninput="updateProdProfitPreview()"></label>
        <label>سعر البيع للزبون <input name="price" type="number" min="0" step="0.01" required value="${p.price}" oninput="updateProdProfitPreview()"></label>
      </div>
      <label>تنبيه نفاد المخزون عند أقل من <input name="minQty" type="number" min="0" step="1" value="${p.minQty ?? 3}"></label>

      <div id="prodProfitBox" class="card mt-1" style="background:var(--surface-2);padding:10px 12px;font-size:13px"></div>

      <button class="p mt-2" style="width:100%">حفظ المنتج في المخزون ✓</button>
    </form>
    ${!isNew ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="delService(${i},this)">حذف المنتج</button>` : ''}
  `);
  updateProdProfitPreview();
}

export function delService(i, btn) {
  if (!btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = 'تأكيد الحذف؟';
    return;
  }
  const id = S.P[i]?.id;
  run(async () => {
    if (S.DEMO) {
      S.P.splice(i, 1);
      await persistInventoryMeta();
      return;
    }
    if (id) {
      try {
        await S.db.from('invoice_items').update({ service_id: null }).eq('service_id', id);
      } catch (_) {}
      ok(await S.db.from('services_or_pages').delete().eq('id', id));
    }
    S.P.splice(i, 1);
    await persistInventoryMeta();
  }, 'تم حذف المنتج ✓');
}

export function delStockInvoice(idx, btn) {
  if (!Array.isArray(S.STOCK_INVS) || !S.STOCK_INVS[idx]) return;
  if (btn && !btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = 'تأكيد الحذف؟';
    return;
  }
  run(async () => {
    S.STOCK_INVS.splice(idx, 1);
    await persistInventoryMeta();
  }, 'تم حذف فاتورة البضاعة ✓');
}

export function saveItem(e, i) {
  e.preventDefault();
  if (i < 0 && !canAddService()) {
    return showUpgrade(`وصلت للحد الأقصى (${LIMITS.services} منتجات)`, 'ارتقِ للاحترافية لإضافة منتجات ومخزون بلا حدود.');
  }
  const x = Object.fromEntries(new FormData(e.target));
  const row = { workspace_id: S.WS, name: x.name.trim(), default_price: +x.price, category: (x.cat || '').trim() };
  const extra = {
    cost: Math.max(0, +x.cost || 0),
    qty: Math.max(0, Math.round(+x.qty || 0)),
    minQty: Math.max(0, Math.round(+x.minQty || 0)),
    photo: FORM_PHOTO_DRAFT || ''
  };
  run(async () => {
    if (S.DEMO) {
      if (i < 0) {
        S.P.push({
          id: 'p-' + Date.now(),
          name: row.name,
          price: row.default_price,
          cat: row.category,
          ...extra,
          soldQty: 0,
          url: '',
          cycle: 'campaign',
          status: 'available',
          client: '',
          end: ''
        });
      } else {
        Object.assign(S.P[i], { name: row.name, price: row.default_price, cat: row.category, ...extra });
      }
      await persistInventoryMeta();
      return;
    }
    if (i < 0) {
      const inserted = ok(await S.db.from('services_or_pages').insert(row).select('id').single());
      S.P.push({ id: inserted.id, name: row.name, price: row.default_price, cat: row.category, ...extra, soldQty: 0 });
    } else {
      ok(await S.db.from('services_or_pages').update(row).eq('id', S.P[i].id));
      Object.assign(S.P[i], { name: row.name, price: row.default_price, cat: row.category, ...extra });
    }
    await persistInventoryMeta();
  }, 'تم حفظ المنتج في المخزون ✓');
}

/* ---------- Admin Pages Mode (Preserved for Admin) ---------- */
function adminPagesView() {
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
