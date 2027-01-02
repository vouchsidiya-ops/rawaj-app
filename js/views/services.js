import { S, isPro, clientName, pst, run, persistInventoryMeta } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction } from '../offline.js';
import { esc, f, PS, CY, psLabel, cyLabel, day, open_, ok, opts, kv, toast, apiUrl, getApiBase, formatChatHTML } from '../utils.js';
import { LIMITS, canAddService, showUpgrade, hasProTrial, consumeProTrial, getTrialStatus } from '../plans.js';
import { t, tr } from '../i18n.js';

function getInvAiChips() {
  return [
    tr('كم إجمالي قيمة بضاعتي وصافي الربح المتوقع؟', 'Quelle est la valeur totale de mon stock et le bénéfice prévu ?', 'What is my total stock value and expected profit?'),
    tr('ما أكثر منتج مربح في مخزوني؟', 'Quel est le produit le plus rentable de mon stock ?', 'Which product in my stock is most profitable?'),
    tr('ما المنتجات التي نفدت أو قاربت على النفاد؟', 'Quels produits sont en rupture ou bientôt épuisés ?', 'Which products are out of stock or running low?'),
    tr('عندي 15 قطعة عطر ملكي، السعر الصافي 4000 وسعر البيع 6500', 'J’ai 15 parfums Royal, coût 4000 et vente 6500', 'I have 15 Royal perfumes, cost 4000 and sell 6500')
  ];
}

let FORM_PHOTO_DRAFT = '';

function hasConfiguredBackend() {
  return Boolean(getApiBase()) || !/\.github\.io$/i.test(location.hostname);
}

/** Compress uploaded/captured product image to crisp JPEG (<=1024px, quality ~0.75, strictly <500KB). */
function compressImageFile(file, maxDim = 1024, quality = 0.75, maxBytes = 480 * 1024) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const timer = setTimeout(() => done(reject, new Error(tr('استغرقت قراءة الصورة وقتًا طويلًا، حاول بصورة أخرى', 'Lecture de l’image trop longue, réessayez', 'Image loading timed out, try another photo'))), 15000);

    const encodeSource = (src, origW, origH) => {
      try {
        const attempts = [
          { edge: maxDim, q: quality },
          { edge: maxDim, q: Math.max(0.55, quality - 0.12) },
          { edge: Math.min(maxDim, 768), q: 0.62 },
          { edge: Math.min(maxDim, 640), q: 0.52 }
        ];
        const maxB64Len = Math.floor((maxBytes * 4) / 3) + 64;
        let out = '';
        for (const step of attempts) {
          const scale = Math.min(1, step.edge / Math.max(origW || 1, origH || 1));
          const w = Math.max(1, Math.round((origW || step.edge) * scale));
          const h = Math.max(1, Math.round((origH || step.edge) * scale));
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(src, 0, 0, w, h);
          out = cv.toDataURL('image/jpeg', step.q);
          if (out.length <= maxB64Len) break;
        }
        done(resolve, out);
      } catch (err) {
        done(reject, err);
      }
    };

    if (typeof createImageBitmap === 'function') {
      createImageBitmap(file).then(bmp => {
        try {
          encodeSource(bmp, bmp.width, bmp.height);
        } finally {
          bmp.close?.();
        }
      }).catch(() => fallbackRead());
      return;
    }

    function fallbackRead() {
      const reader = new FileReader();
      reader.onerror = () => done(reject, new Error(tr('تعذر قراءة الصورة', 'Impossible de lire l’image', 'Failed to read image')));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => done(reject, new Error(tr('ملف الصورة غير صالح', 'Fichier image invalide', 'Invalid image file')));
        img.onload = () => encodeSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }
    fallbackRead();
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
          <h2 style="margin:0">${tr('المنتجات والمخزون', 'Produits & Stock', 'Products & Stock')} (${S.P.length})</h2>
          <div class="mut">${stats.totalUnits} ${tr('قطعة بالمخزون · ربح متوقع', 'unités en stock · bénéfice prévu', 'units in stock · expected profit')} <strong class="paid">${f(stats.expectedProfit)}</strong></div>
        </div>
      </div>
      <button class="p" onclick="itemForm()">+ ${tr('منتج جديد', 'Nouveau produit', 'New product')}</button>
    </div>

    <div class="seg-tabs mt-1" id="invMainTabs">
      <button type="button" class="${tab === 'products' ? 'on' : ''}" onclick="setSvcTab('products')">${tr('المنتجات', 'Produits', 'Products')} (${S.P.length})</button>
      <button type="button" class="${tab === 'stock' ? 'on' : ''}" onclick="setSvcTab('stock')">${tr('المخزون والأرباح', 'Stock & Bénéfices', 'Stock & Profit')}</button>
      <button type="button" class="${tab === 'ai' ? 'on' : ''}" onclick="setSvcTab('ai')">${tr('وكيل المنتجات 📸', 'Agent Produits 📸', 'Product AI 📸')}</button>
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
      const matchQ = !q || String(p.name || '').toLowerCase().includes(q) || String(p.cat || '').toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q);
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
      <button class="filter-pill ${flt === 'all' ? 'on' : ''}" onclick="S.prodFilter='all';render()">${t('filter_all')} (${S.P.length})</button>
      <button class="filter-pill ${flt === 'ok' ? 'on' : ''}" onclick="S.prodFilter='ok';render()">${tr('متوفر', 'En stock', 'In stock')}</button>
      <button class="filter-pill ${flt === 'low' ? 'on' : ''}" onclick="S.prodFilter='low';render()">${tr('قارب النفاد', 'Stock faible', 'Low stock')} (${stats.lowCount})</button>
      <button class="filter-pill ${flt === 'out' ? 'on' : ''}" onclick="S.prodFilter='out';render()">${tr('نفد', 'Épuisé', 'Out')} (${stats.outCount})</button>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
      <input type="search" value="${esc(S.prodSearch)}" placeholder="${esc(tr('ابحث باسم المنتج أو التصنيف أو الباركود...', 'Rechercher par nom, catégorie ou code-barres...', 'Search by product, category, or barcode...'))}" oninput="S.prodSearch=this.value;render()">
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
          const stockLbl = qty <= 0
            ? tr('نفد المخزون', 'Rupture', 'Out of stock')
            : qty <= minQ
              ? tr(`قارب النفاد (${qty})`, `Faible (${qty})`, `Low (${qty})`)
              : tr(`بالمخزون: ${qty}`, `Stock : ${qty}`, `In stock: ${qty}`);
          const imgSrc = p.photo || 'assets/ico-services.jpg';

          return `
            <div class="fin-card prod-card">
              <div class="fin-row" onclick="itemForm(${i})">
                <div class="prod-thumb"><img src="${esc(imgSrc)}" alt="${esc(p.name)}"></div>
                <div class="fin-body">
                  <strong class="fin-title">${esc(p.name)}</strong>
                  <div class="fin-sub">${p.cat ? esc(p.cat) + ' · ' : ''}${p.barcode ? `<bdi dir="ltr">${esc(p.barcode)}</bdi> · ` : ''}${tr('مُباع', 'Vendu', 'Sold')}: ${Number(p.soldQty || 0)}</div>
                </div>
                <div class="fin-end">
                  <strong class="fin-amt"><bdi>${f(price)}</bdi></strong>
                  <div style="margin-top:3px"><span class="tag ${stockCls}">${stockLbl}</span></div>
                </div>
              </div>

              <div class="prod-metrics mt-1">
                <div class="prod-metric">
                  <span>${tr('الصافي (التكلفة)', 'Prix d’achat', 'Cost price')}</span>
                  <strong><bdi>${cost > 0 ? f(cost) : '—'}</bdi></strong>
                </div>
                <div class="prod-metric">
                  <span>${tr('الربح / قطعة', 'Bénéfice / unité', 'Profit / unit')}</span>
                  <strong class="${unitProfit >= 0 ? 'paid' : 'overdue'}"><bdi>${unitProfit >= 0 ? '+' : ''}${f(unitProfit)}</bdi>${cost > 0 ? ` (${margin}%)` : ''}</strong>
                </div>
                <div class="prod-metric">
                  <span>${tr('ربح الكمية', 'Bénéfice stock', 'Stock profit')}</span>
                  <strong class="${stockProfit >= 0 ? 'paid' : 'overdue'}"><bdi>${f(stockProfit)}</bdi></strong>
                </div>
              </div>

              <div class="fin-foot">
                <span class="fin-foot-meta">${tr('المخزون الحالي', 'Stock actuel', 'Current stock')}</span>
                <div class="fin-foot-btns">
                  <button type="button" class="sm" aria-label="${esc(tr('إنقاص الكمية', 'Diminuer la quantité', 'Decrease quantity'))}" onclick="stepProdQty(${i},-1)">−</button>
                  <strong style="min-width:24px;text-align:center">${qty}</strong>
                  <button type="button" class="sm p" aria-label="${esc(tr('زيادة الكمية', 'Augmenter la quantité', 'Increase quantity'))}" onclick="stepProdQty(${i},1)">+</button>
                  <button type="button" class="icon-pill-btn" onclick="itemForm(${i})" aria-label="${esc(t('btn_edit'))}" title="${esc(tr('تعديل وحذف', 'Modifier / Supprimer', 'Edit / Delete'))}">⋯</button>
                </div>
              </div>
            </div>
          `;
        }).join('')
      : `<div class="card empty">
           <img src="assets/empty.jpg" alt="">
           <b>${tr('لا توجد منتجات مطابقة', 'Aucun produit trouvé', 'No matching products')}</b>
           ${tr('أضف أول منتج بالتصوير المباشر أو دع وكيل المنتجات الذكي يرتبها لك.', 'Ajoutez votre premier produit en photo ou laissez l’Agent Produits l’organiser.', 'Add your first product with a photo or let Product AI organize it for you.')}
           <div class="row-start mt-2" style="justify-content:center">
             <button class="p sm" onclick="itemForm()">+ ${tr('إضافة منتج', 'Ajouter un produit', 'Add product')}</button>
             <button class="acc sm" onclick="setSvcTab('ai')">${tr('جرّب وكيل المنتجات 📸', 'Essayer l’Agent Produits 📸', 'Try Product AI 📸')}</button>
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
        <span class="pro-pill lg">${tr('مستقل عن فواتير الزبائن', 'Séparé des factures clients', 'Separate from client invoices')}</span>
        <p style="margin:8px 0 2px">${tr('صافي الربح المتوقع من بضاعتك الحالية', 'Bénéfice net prévu sur votre stock actuel', 'Expected net profit from current stock')}</p>
        <h2 style="margin:0"><bdi style="color:#ffca63">${f(stats.expectedProfit)}</bdi></h2>
        <p style="margin:6px 0 12px">${tr('رأس المال (الصافي)', 'Capital (coût)', 'Capital (cost)')}: <strong>${f(stats.totalCost)}</strong> · ${tr('قيمة البيع', 'Valeur de vente', 'Retail value')}: <strong>${f(stats.totalRetail)}</strong></p>
        <div class="row-start" style="flex-wrap:wrap">
          <button type="button" class="acc" onclick="stockSummaryInvoice()">🧾 ${tr('فاتورة البضاعة الكاملة', 'Facture globale du stock', 'Full Stock Invoice')}</button>
          <button type="button" class="sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.24);box-shadow:none" onclick="stockIntakeForm()">+ ${tr('توريد بضاعة جديدة', 'Nouvel arrivage', 'New stock intake')}</button>
        </div>
      </div>
      <div class="hero-art-stage">
        <img class="app-hero-img" src="assets/reports-art.jpg" alt="${esc(tr('المخزون والأرباح', 'Stock & Bénéfices', 'Stock & Profit'))}">
      </div>
    </section>

    <div class="grid">
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-services.jpg" alt=""></div>
        <span class="mut">${tr('إجمالي القطع بالمخزن', 'Unités en stock', 'Total stock units')}</span>
        <b>${stats.totalUnits} ${tr('قطعة', 'unités', 'units')}</b>
        <span class="mut">${tr(`عبر ${S.P.length} منتجات`, `Sur ${S.P.length} produits`, `Across ${S.P.length} products`)}</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-wallet.jpg" alt=""></div>
        <span class="mut">${tr('الربح المحقق (من المبيعات)', 'Bénéfice réalisé', 'Realized profit')}</span>
        <b class="paid">${f(stats.realizedProfit)}</b>
        <span class="mut">${tr('يُحسب تلقائيًا عند كل بيع', 'Calculé à chaque vente', 'Calculated automatically on sales')}</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-partial.jpg" alt=""></div>
        <span class="mut">${tr('رأس مال البضاعة (الصافي)', 'Capital stock (coût)', 'Stock capital (cost)')}</span>
        <b>${f(stats.totalCost)}</b>
        <span class="mut">${tr('تكلفة الشراء المخزّنة', 'Coût d’achat stocké', 'Stored purchase cost')}</span>
      </div>
      <div class="card kpi">
        <div class="tile-3d sm"><img src="assets/ico-clock.jpg" alt=""></div>
        <span class="mut">${tr('تنبيهات المخزون', 'Alertes de stock', 'Stock alerts')}</span>
        <b class="${(stats.outCount + stats.lowCount) > 0 ? 'overdue' : 'paid'}">${stats.outCount + stats.lowCount} ${tr('منتج', 'produits', 'items')}</b>
        <span class="mut">${stats.outCount} ${tr('نفد', 'épuisés', 'out')} · ${stats.lowCount} ${tr('قارب النفاد', 'faibles', 'low')}</span>
      </div>
    </div>

    ${alerts.length ? `
      <div class="card mt-2" style="border-color:color-mix(in srgb,var(--bad) 30%,var(--line))">
        <strong class="overdue">⚠️ ${tr(`بضاعة نفدت أو قاربت على النفاد (${alerts.length})`, `Produits épuisés ou stock faible (${alerts.length})`, `Low or out-of-stock items (${alerts.length})`)}</strong>
        ${alerts.map(({ p, i }) => `
          <div class="row" style="padding:8px 0;border-top:1px solid var(--line);margin-top:6px">
            <div>
              <strong>${esc(p.name)}</strong>
              <div class="mut">${tr('المتبقي', 'Restant', 'Left')}: <strong class="${p.qty <= 0 ? 'overdue' : ''}">${p.qty}</strong> · ${tr('الصافي', 'Coût', 'Cost')}: ${f(p.cost || 0)}</div>
            </div>
            <button type="button" class="sm p" onclick="quickRestockPrompt(${i})">+ ${tr('توريد', 'Réappro', 'Restock')}</button>
          </div>
        `).join('')}
      </div>
    ` : ''}

    <div class="card mt-2">
      <div class="row" style="margin-bottom:6px">
        <div>
          <strong>🧾 ${tr('فواتير البضاعة والتوريد', 'Factures d’achat & stock', 'Stock Purchase Invoices')} (${stockInvs.length})</strong>
          <div class="mut">${tr('خاصة بمخزونك وأسعار التكلفة — منفصلة تمامًا عن فواتير الزبائن', 'Dédiées à votre stock et coûts — séparées des factures clients', 'For your inventory & purchase costs — separate from customer invoices')}</div>
        </div>
        <button type="button" class="sm acc" onclick="stockIntakeForm()">+ ${tr('فاتورة بضاعة', 'Facture stock', 'Stock invoice')}</button>
      </div>
      ${stockInvs.length
        ? stockInvs.slice().reverse().map((inv, revIdx) => {
            const realIdx = stockInvs.length - 1 - revIdx;
            const expProf = Number(inv.totalRetail || 0) - Number(inv.totalCost || 0);
            return `
              <div class="row" style="padding:10px 0;border-top:1px solid var(--line)">
                <div>
                  <strong>${esc(inv.number)} · ${esc(inv.supplier || tr('توريد مخزون', 'Arrivage stock', 'Stock intake'))}</strong>
                  <div class="mut">${esc(inv.date)} · ${(inv.items || []).length} ${tr('أصناف', 'articles', 'items')} · ${tr('التكلفة', 'Coût', 'Cost')} ${f(inv.totalCost || 0)} · ${tr('الربح المتوقع', 'Bénéfice prévu', 'Expected profit')} <span class="paid">${f(expProf)}</span></div>
                </div>
                <div class="row-start" style="gap:6px">
                  <button type="button" class="sm" onclick="showStockInvoice(${realIdx})">${tr('فتح الفاتورة', 'Ouvrir', 'Open')}</button>
                  <button type="button" class="sm danger" onclick="delStockInvoice(${realIdx},this)">${t('btn_delete')}</button>
                </div>
              </div>
            `;
          }).join('')
        : `<p class="mut" style="margin:6px 0 0">${tr('لم تسجّل فاتورة توريد بعد. اضغط «+ فاتورة بضاعة» لتسجيل بضاعة جديدة أو «فاتورة البضاعة الكاملة» لجرد مخزونك الحالي.', 'Aucune facture d’arrivage enregistrée. Cliquez sur « + Facture stock » pour ajouter un arrivage.', 'No stock purchase invoices yet. Click "+ Stock invoice" to log new goods.')}</p>`
      }
    </div>
  `;
}

function inventoryAiView() {
  const ai = S.INV_AI || { chat: [], wait: false, pendingImg: null };
  const chat = Array.isArray(ai.chat) ? ai.chat : [];
  const chips = getInvAiChips();

  return `
    <div class="card mt-1">
      <strong>🤖📸 ${tr('وكيل المنتجات والمخزون الذكي', 'Agent IA Produits & Stock', 'Smart Product & Stock AI')}</strong>
      <p class="mut" style="margin:4px 0 10px">${tr('صوّر أي منتج بالكاميرا واكتب له الكمية والسعر الصافي وسعر البيع — وهو يتعرّف عليه ويحسب أرباحك ويرتّبه لك في المخزون بضغطة زر!', 'Photographiez un produit avec quantité, coût et prix de vente — l’IA calcule vos marges et l’ajoute au stock en un clic !', 'Snap a photo of any product with quantity, cost, and selling price — AI computes profits and adds it to stock in one tap!')}</p>

      <div id="invAiLog">
        ${chat.length
          ? chat.map((m, mi) => `
              <div class="msg ${m.role === 'user' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:3px">${m.role === 'user' ? tr('أنت', 'Vous', 'You') : tr('وكيل المنتجات 🤖', 'Agent Produits 🤖', 'Product AI 🤖')}</div>
                ${m.photo ? `<img class="inv-ai-thumb" src="${esc(m.photo)}" alt="${esc(tr('صورة المنتج', 'Photo du produit', 'Product photo'))}">` : ''}
                ${m.role === 'user' ? `<div class="msg-txt">${esc(m.content)}</div>` : formatChatHTML(m.content)}
                ${Array.isArray(m.actions) && m.actions.length ? `
                  <div class="ag-actions">
                    ${m.actions.map((a, aiIdx) => {
                      const prof = (Number(a.price || 0) - Number(a.cost || 0));
                      const totProf = prof * Number(a.qty || 0);
                      const desc = a.type === 'add_product'
                        ? `<strong>${esc(a.name)}</strong> (${esc(a.cat || tr('منتجات', 'Produits', 'Products'))}) · ${t('qty_lbl')}: <strong>${a.qty}</strong> · ${tr('الصافي', 'Coût', 'Cost')}: ${f(a.cost)} · ${tr('البيع', 'Vente', 'Sell')}: ${f(a.price)} · ${tr('الربح المتوقع', 'Bénéfice prévu', 'Expected profit')}: <strong class="paid">${f(totProf)}</strong>`
                        : a.type === 'restock_product'
                          ? `${tr('توريد', 'Réappro', 'Restock')} <strong>+${a.add_qty}</strong> — <strong>${esc(a.name)}</strong>${a.cost !== undefined ? ` (${tr('الصافي', 'Coût', 'Cost')} ${f(a.cost)})` : ''}`
                          : `${tr('تحديث', 'Mise à jour', 'Update')} <strong>${esc(a.name)}</strong>${a.qty !== undefined ? ` · ${t('qty_lbl')} ${a.qty}` : ''}${a.cost !== undefined ? ` · ${tr('الصافي', 'Coût', 'Cost')} ${f(a.cost)}` : ''}${a.price !== undefined ? ` · ${tr('البيع', 'Vente', 'Sell')} ${f(a.price)}` : ''}`;
                      return `
                        <div class="ag-action ${a.done ? 'done' : ''}">
                          <span>${desc}</span>
                          ${a.done
                            ? `<span class="tag paid">${tr('تم الحفظ ✓', 'Enregistré ✓', 'Saved ✓')}</span>`
                            : `<button type="button" class="sm acc" onclick="runInvAiAction(${mi},${aiIdx})">${tr('حفظ في المخزون ✓', 'Ajouter au stock ✓', 'Save to Stock ✓')}</button>`
                          }
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
                ${m.isError ? `
                  <div class="row-start mt-1" style="margin-top:8px">
                    <button type="button" class="sm acc" onclick="retryInvAi()">${tr('إعادة المحاولة', 'Réessayer', 'Retry')}</button>
                  </div>
                ` : ''}
              </div>
            `).join('')
          : `<div class="msg">${tr('أهلًا بك! 👋 صوّر أي منتج عندك أو اكتب لي مثلًا: «عندي 20 عطر عود، شريته بـ 3500 وأبيعه بـ 5500» — وسأرتب لك اسمه وكميته وسعره الصافي وربحك تلقائيًا!', 'Bienvenue ! 👋 Prenez un produit en photo ou écrivez : « J’ai 20 parfums Oud, coût 3500, vente 5500 » — je calcule et j’organise tout automatiquement !', 'Welcome! 👋 Snap a product photo or type: "I have 20 Oud perfumes, cost 3500, sell 5500" — I’ll organize name, stock, cost & profit automatically!')}</div>`
        }
        ${ai.wait ? `<div class="msg msg-wait"><span id="invAiWaitTxt">${esc(ai.waitMsg || tr('جارٍ تحليل الصورة وحساب الأسعار والأرباح…', 'Analyse de l’image et calcul des marges…', 'Analyzing photo and calculating profits…'))}</span></div>` : ''}
      </div>

      <div class="chips">${chips.map((c, i) => `<button type="button" onclick="pickInvAiChip(${i})">${esc(c)}</button>`).join('')}</div>

      ${ai.pendingImg ? `
        <div class="inv-pending-photo mt-1">
          <img src="${esc(ai.pendingImg)}" alt="${esc(tr('معاينة المنتج', 'Aperçu', 'Preview'))}">
          <div style="flex:1">
            <strong>${tr('صورة المنتج جاهزة للإرسال ✓', 'Photo prête à envoyer ✓', 'Product photo ready ✓')}</strong>
            <div class="mut">${tr('اكتب الكمية والسعر الصافي وسعر البيع ثم اضغط إرسال', 'Saisissez quantité, coût et prix de vente puis envoyez', 'Enter quantity, cost, and selling price then send')}</div>
          </div>
          <button type="button" class="sm danger" onclick="clearInvAiPhoto()">${tr('إزالة', 'Retirer', 'Remove')}</button>
        </div>
      ` : ''}

      <form onsubmit="sendInvAi(event)" class="mt-1">
        <input type="file" id="invAiCamInp" accept="image/*" capture="environment" hidden onchange="pickProdPhoto(this,'ai')">
        <input type="file" id="invAiGalInp" accept="image/*" hidden onchange="pickProdPhoto(this,'ai')">
        <textarea id="invAiInput" name="msg" rows="2" maxlength="900" placeholder="${esc(tr('اكتب مثلًا: عندي 20 قطعة، السعر الصافي 1500 وسعر البيع 2200 (أو اسأل عن مخزونك وأرباحك)…', 'Ex : J’ai 20 pièces, coût 1500, vente 2200 (ou posez une question sur votre stock)…', 'e.g. I have 20 pcs, cost 1500, sell 2200 (or ask about your stock & profit)…'))}"></textarea>
        <div class="row-start mt-1" style="flex-wrap:wrap">
          <button type="button" class="mic-btn" onclick="document.getElementById('invAiCamInp').click()" ${ai.wait ? 'disabled' : ''}>📸 ${tr('صوّر منتج', 'Photo caméra', 'Take photo')}</button>
          <button type="button" class="sm" onclick="document.getElementById('invAiGalInp').click()" ${ai.wait ? 'disabled' : ''}>🖼️ ${tr('صورة', 'Galerie', 'Gallery')}</button>
          <button class="p" ${ai.wait ? 'disabled' : ''}>${tr('إرسال للوكيل', 'Envoyer', 'Send')}</button>
          ${chat.length ? `<button type="button" class="sm" onclick="clearInvAiChat()">${tr('مسح', 'Effacer', 'Clear')}</button>` : ''}
        </div>
      </form>
    </div>
  `;
}

export async function pickProdPhoto(input, target = 'form') {
  const file = input?.files?.[0];
  if (!file) return;
  try {
    toast(tr('جارٍ تجهيز الصورة…', 'Préparation de l’image…', 'Preparing image…'));
    const dataUrl = await compressImageFile(file, target === 'ai' ? 1024 : 360, 0.75, 480 * 1024);
    if (target === 'ai') {
      S.INV_AI.pendingImg = dataUrl;
      S.INV_AI.pendingMime = 'image/jpeg';
      window.render();
      toast(tr('الصورة جاهزة — اكتب السعر والكمية وأرسل للوكيل ✓', 'Image prête — saisissez prix & quantité puis envoyez ✓', 'Photo ready — enter price & qty and send ✓'));
    } else {
      FORM_PHOTO_DRAFT = dataUrl;
      const prev = document.getElementById('prodFormImgPreview');
      if (prev) {
        prev.src = dataUrl;
        prev.hidden = false;
      }
      const clr = document.getElementById('prodFormImgClear');
      if (clr) clr.hidden = false;
      toast(tr('تم التقاط صورة المنتج ✓', 'Photo du produit ajoutée ✓', 'Product photo captured ✓'));
    }
  } catch (err) {
    toast(err.message || tr('تعذر تجهيز الصورة', 'Impossible de préparer l’image', 'Failed to process image'));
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
  const chips = getInvAiChips();
  if (inp && chips[i]) {
    inp.value = chips[i];
    inp.focus();
  }
}

function localInventoryAiFallback(msg, hasPhoto) {
  const stats = calcInventoryTotals();
  const norm = String(msg || '').trim();
  const nums = (norm.match(/\d+(?:[.,]\d+)?/g) || []).map(x => Number(x.replace(',', '.'))).filter(Number.isFinite);

  const qtyM = norm.match(/(?:عندي|كميه|كمية|عدد|have|ai|qty|pièces?|pcs?)\s*(\d+)/i);
  const costM = norm.match(/(?:صافي|الصافي|تكلفه|تكلفة|شريت|شريته|شراء|جمله|جملة|coût|cout|achat|cost)[^\d]{0,16}(\d+(?:[.,]\d+)?)/i);
  const sellM = norm.match(/(?:بيع|البيع|ابيع|أبيع|ابيعة|أبيعه|للزبون|vente|sell|prix)[^\d]{0,16}(\d+(?:[.,]\d+)?)/i);

  if (costM || sellM || (hasPhoto && nums.length >= 2)) {
    const qty = qtyM ? Number(qtyM[1]) : (nums.length >= 3 ? nums[0] : 10);
    const cost = costM ? Number(costM[1].replace(',', '.')) : (nums.length >= 2 ? nums[nums.length - 2] : 0);
    const price = sellM ? Number(sellM[1].replace(',', '.')) : (nums.length >= 1 ? nums[nums.length - 1] : cost);
    let guessName = norm
      .replace(/(?:السعر\s*الصافي|سعر\s*الصافي|الصافي|صافي|التكلفة|تكلفة|سعر\s*الشراء|الشراء|شريت(?:ه)?|جمل[ةه]|coût|cout|achat|cost)\s*[:\-]?\s*\d+(?:[.,]\d+)?\s*(?:أوقية|اوقية|mru|um)?/gi, ' ')
      .replace(/(?:سعر\s*البيع|البيع|بيع|أبيعه|ابيعه|للزبون|prix\s*de\s*vente|vente|sell(?:\s*price)?|prix)\s*[:\-]?\s*\d+(?:[.,]\d+)?\s*(?:أوقية|اوقية|mru|um)?/gi, ' ')
      .replace(/(?:الكمية|كمية|كميه|العدد|عدد|عندي|لد[يّ]|qty|quantity|quantité|j['’]ai|have)\s*[:\-]?\s*\d+\s*(?:قطعة|قطع|حبة|حبات|علبة|pièces?|pcs?)?/gi, ' ')
      .replace(/\b(?:قطعة|قطع|حبة|حبات|أوقية|اوقية|mru|um|pièces?|pcs?)\b/gi, ' ')
      .replace(/(?:^|[\s،,.;:])(?:و|في|من|بـ|هو|السعر|سعر|الكمية|كمية)(?=$|[\s،,.;:])/gi, ' ')
      .replace(/[،,.:؛\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50);
    if (guessName.length < 2) guessName = hasPhoto ? tr('منتج جديد (مصوّر)', 'Nouveau produit (photo)', 'New product (photo)') : tr('منتج جديد', 'Nouveau produit', 'New product');
    const unitProfit = price - cost;
    return {
      text: tr(
        `جهّزت لك بيانات **${guessName}** ✓\n• الكمية: **${qty} قطعة**\n• السعر الصافي: **${f(cost)}** · سعر البيع: **${f(price)}**\n• الربح للقطعة: **${f(unitProfit)}** · إجمالي الربح المتوقع: **${f(unitProfit * qty)}**\nاضغط «حفظ في المخزون ✓» لإضافته فورًا.`,
        `Fiche prête pour **${guessName}** ✓\n• Quantité : **${qty}**\n• Coût : **${f(cost)}** · Vente : **${f(price)}**\n• Bénéfice/unité : **${f(unitProfit)}** · Bénéfice total prévu : **${f(unitProfit * qty)}**\nCliquez sur « Ajouter au stock ✓ » ci-dessous.`,
        `Prepared **${guessName}** ✓\n• Quantity: **${qty}**\n• Cost: **${f(cost)}** · Sell: **${f(price)}**\n• Profit/unit: **${f(unitProfit)}** · Expected total profit: **${f(unitProfit * qty)}**\nTap "Save to Stock ✓" below.`
      ),
      actions: [{ type: 'add_product', name: guessName, cat: tr('منتجات', 'Produits', 'Products'), qty, cost, price, min_qty: 3 }]
    };
  }

  if (/(نفد|قارب|نقص|قليل|rupture|épuisé|faible|low|out)/i.test(norm)) {
    const low = S.P.filter(p => Number(p.qty || 0) <= Number(p.minQty ?? 3));
    return {
      text: low.length
        ? `${tr(`المنتجات التي نفدت أو قاربت على النفاد (${low.length})`, `Produits épuisés ou stock faible (${low.length})`, `Low or out-of-stock products (${low.length})`)}:\n` + low.map(p => `• **${p.name}**: ${tr('متبقي', 'restant', 'left')} **${p.qty}**`).join('\n')
        : tr('ممتاز! جميع منتجاتك متوفرة بكميات جيدة في المخزون حاليًا ✓', 'Parfait ! Tous vos produits sont bien en stock actuellement ✓', 'Great! All your products are well stocked right now ✓'),
      actions: []
    };
  }

  if (/(اكثر|أكثر|مربح|ربح|قيمة|بضاع|مخزون|راس المال|رأس المال|valeur|bénéfice|rentable|stock|profit|value)/i.test(norm)) {
    const sorted = [...S.P].sort((a, b) => (b.price - b.cost) - (a.price - a.cost));
    const top = sorted[0];
    return {
      text: tr(
        `ملخص مخزون **${S.BIZ}**:\n• إجمالي القطع: **${stats.totalUnits} قطعة** (${S.P.length} منتجات)\n• رأس المال (الصافي): **${f(stats.totalCost)}**\n• قيمة البيع المتوقعة: **${f(stats.totalRetail)}**\n• **صافي الربح المتوقع:** **${f(stats.expectedProfit)}**\n${top ? `• أعلى منتج ربحًا للقطعة: **${top.name}** (+${f(top.price - top.cost)})` : ''}`,
        `Résumé du stock — **${S.BIZ}** :\n• Unités totales : **${stats.totalUnits}** (${S.P.length} produits)\n• Capital (coût) : **${f(stats.totalCost)}**\n• Valeur de vente prévue : **${f(stats.totalRetail)}**\n• **Bénéfice net prévu :** **${f(stats.expectedProfit)}**\n${top ? `• Produit le plus rentable : **${top.name}** (+${f(top.price - top.cost)})` : ''}`,
        `Stock summary — **${S.BIZ}**:\n• Total units: **${stats.totalUnits}** (${S.P.length} products)\n• Capital (cost): **${f(stats.totalCost)}**\n• Expected retail value: **${f(stats.totalRetail)}**\n• **Expected net profit:** **${f(stats.expectedProfit)}**\n${top ? `• Top profit product: **${top.name}** (+${f(top.price - top.cost)})` : ''}`
      ),
      actions: []
    };
  }

  return {
    text: hasPhoto
      ? tr('رأيت صورة المنتج ✓ اكتب لي الكمية والسعر الصافي وسعر البيع (مثال: «عندي 15 قطعة، الصافي 2000 والبيع 3200») وسأحفظه لك مع صورته فورًا!', 'Photo bien reçue ✓ Indiquez la quantité, le coût et le prix de vente (ex : 15 pièces, coût 2000, vente 3200) !', 'Photo received ✓ Type the quantity, cost, and selling price (e.g. 15 pcs, cost 2000, sell 3200) to save it!')
      : tr('أهلًا بك! يمكنك تصوير أي منتج بالكاميرا 📸 وكتابة الكمية والسعر الصافي وسعر البيع وسأرتب لك كل شيء، أو اسألني عن قيمة بضاعتك وأرباحك.', 'Bienvenue ! Prenez un produit en photo 📸 avec quantité, coût et prix de vente, ou demandez la valeur de votre stock.', 'Welcome! Snap a product photo 📸 with quantity, cost & selling price, or ask about your stock value and profit.'),
    actions: []
  };
}

async function executeInvAi(userContent, photoDataUrl, imageMime, isRetry = false) {
  if (S.INV_AI.wait) return;
  if (!isPro() && !hasProTrial()) {
    const trSt = getTrialStatus();
    return showUpgrade(
      trSt.isStarter
        ? tr('وكيل المنتجات بالذكاء الاصطناعي (Pro)', 'Agent Produits IA (Pro)', 'Product Vision AI (Pro)')
        : tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      trSt.isStarter
        ? tr('باقة التاجر (600 أوقية) تشمل منتجات ومخزون بلا حدود ✓. تحليل الصور بالذكاء الاصطناعي متاح حصريًا في باقة Pro (1,100 أوقية).', 'Le Forfait Commerçant (600 MRU) inclut des produits illimités ✓. L’analyse photo IA est réservée à Pro (1,100 MRU).', 'Merchant Plan (600 MRU) includes unlimited products ✓. Photo AI analysis is exclusive to Pro (1,100 MRU).')
        : tr('انتهت مدة التجربة المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!'),
      null,
      'pro'
    );
  }

  S.INV_AI.lastReq = { userContent, photoDataUrl, imageMime };
  const prevHistory = S.INV_AI.chat.filter(m => !m.isError).slice(-6).map(m => ({ role: m.role, content: m.content }));
  if (!isRetry) {
    S.INV_AI.chat.push({ role: 'user', content: userContent, photo: photoDataUrl });
  } else if (S.INV_AI.chat.length && S.INV_AI.chat[S.INV_AI.chat.length - 1]?.isError) {
    S.INV_AI.chat.pop();
  }

  const startTs = Date.now();
  const baseWait = photoDataUrl
    ? tr('جارٍ تحليل الصورة وحساب الأسعار والأرباح…', 'Analyse de l’image et calcul des marges…', 'Analyzing photo and calculating profits…')
    : tr('جارٍ تجهيز رد وكيل المنتجات…', 'Préparation de la réponse…', 'Preparing Product AI reply…');
  S.INV_AI.wait = true;
  S.INV_AI.waitMsg = baseWait;
  window.render();

  const waitTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - startTs) / 1000);
    const busyNote = sec >= 10
      ? tr(`يوجد ضغط بسيط — جارٍ إتمام التحليل… (${sec} ثانية)`, `Forte demande — finalisation en cours… (${sec}s)`, `High load — finishing analysis… (${sec}s)`)
      : `${baseWait} (${sec}s)`;
    S.INV_AI.waitMsg = busyNote;
    const el = document.getElementById('invAiWaitTxt');
    if (el) el.textContent = busyNote;
  }, 1000);

  try {
    if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
      if (photoDataUrl) {
        S.INV_AI.chat.push({
          role: 'assistant',
          content: tr(
            '📡 تحليل صور المنتجات بالذكاء الاصطناعي يتطلب اتصالًا بالإنترنت.\nيمكنك إضافة المنتج وصورته يدويًا الآن من زر «+ إضافة منتج» وسيُحفظ ويُزامَن تلقائيًا عند عودة الشبكة ✓',
            '📡 L’analyse photo par IA nécessite Internet.\nVous pouvez ajouter le produit et sa photo manuellement via « + Ajouter produit » — il sera enregistré et synchronisé automatiquement ✓',
            '📡 AI photo analysis requires internet.\nYou can add the product and photo manually via "+ Add Product" right now — it will save offline and auto-sync ✓'
          ),
          actions: []
        });
        return;
      }
      const local = localInventoryAiFallback(userContent, false);
      S.INV_AI.chat.push({
        role: 'assistant',
        content: local.text + `\n\n*(${tr('وضع بدون إنترنت — تحليل محلي مباشر لمخزونك', 'Mode hors ligne — analyse locale directe', 'Offline mode — instant local stock analysis')})*`,
        actions: local.actions
      });
      return;
    }

    if (!S.DEMO && hasConfiguredBackend()) {
      const { data: { session } } = await S.db.auth.getSession();
      const imageBase64 = photoDataUrl && photoDataUrl.includes(',') ? photoDataUrl.split(',')[1] : '';
      const payload = {
        workspace_id: S.WS,
        message: userContent,
        messages: prevHistory,
        image_base64: imageBase64,
        image_mime: imageMime || 'image/jpeg',
        context: {
          business: S.BIZ,
          products: S.P.slice(0, 50).map(p => ({ name: p.name, cat: p.cat, qty: p.qty, cost: p.cost, price: p.price }))
        }
      };
      const ctrl = new AbortController();
      const hardTimeout = setTimeout(() => ctrl.abort(), 58000);
      let resp;
      try {
        resp = await fetch(apiUrl('/api/inventory-agent'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
          body: JSON.stringify(payload),
          signal: ctrl.signal
        });
      } catch (fetchErr) {
        if (fetchErr?.name === 'AbortError') {
          const te = new Error(tr('تعذّر تحليل الصورة ضمن المهلة الزمنية، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.', 'Délai dépassé pour l’analyse — vérifiez la connexion et la clé IA puis réessayez.', 'Photo analysis timed out — check connection and AI key, then retry.'));
          te.status = 504;
          throw te;
        }
        throw fetchErr;
      } finally {
        clearTimeout(hardTimeout);
      }
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 403) throw new Error(data.error || tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'));
      if (!resp.ok) {
        const detailParts = [];
        if (data.gemini_status) detailParts.push(`HTTP ${data.gemini_status}`);
        if (data.model) detailParts.push(data.model);
        const realErr = data.error || tr('تعذّر تحليل الصورة، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.', 'Impossible d’analyser la photo — vérifiez la connexion et la clé IA puis réessayez.', 'Could not analyze image — check connection and AI key, then retry.');
        const err = new Error(detailParts.length && !realErr.includes(String(data.gemini_status)) ? `${realErr} [${detailParts.join(' · ')}]` : realErr);
        err.status = resp.status;
        err.isRealServerErr = resp.status !== 504;
        throw err;
      }
      if (!isPro()) consumeProTrial(tr('وكيل المنتجات الذكي', 'Agent Produits', 'Product AI'));
      S.INV_AI.chat.push({
        role: 'assistant',
        content: data.text || tr('تم.', 'Fait.', 'Done.'),
        actions: Array.isArray(data.actions) ? data.actions.map(a => ({ ...a, photo: photoDataUrl })) : []
      });
      return;
    }

    const local = localInventoryAiFallback(userContent, Boolean(photoDataUrl));
    if (!isPro()) consumeProTrial(tr('وكيل المنتجات الذكي', 'Agent Produits', 'Product AI'));
    S.INV_AI.chat.push({
      role: 'assistant',
      content: local.text,
      actions: local.actions.map(a => ({ ...a, photo: photoDataUrl }))
    });
  } catch (err) {
    const rawMsg = String(err?.message || '').trim();
    const friendly = tr(
      'تعذّر تحليل الصورة، تحقق من الاتصال ومفتاح الذكاء الاصطناعي وحاول مجدداً.',
      'Impossible d’analyser l’image — vérifiez votre connexion et la clé IA puis réessayez.',
      'Could not analyze the image — check your connection and AI key, then try again.'
    );
    const displayMsg = err?.isRealServerErr && rawMsg
      ? rawMsg
      : (rawMsg && !/^Failed to fetch|NetworkError|Load failed/i.test(rawMsg)
          ? (rawMsg.includes('تعذّر تحليل الصورة') ? rawMsg : `${friendly}\n(${rawMsg})`)
          : friendly);
    S.INV_AI.chat.push({ role: 'assistant', content: displayMsg, actions: [], isError: true });
  } finally {
    clearInterval(waitTimer);
    S.INV_AI.wait = false;
    S.INV_AI.waitMsg = '';
    window.render();
  }
}

export async function sendInvAi(e) {
  e.preventDefault();
  if (S.INV_AI.wait) return;
  const msg = (e.target.msg?.value || '').trim();
  const photoDataUrl = S.INV_AI.pendingImg || '';
  const imageMime = S.INV_AI.pendingMime || 'image/jpeg';
  if (!msg && !photoDataUrl) return toast(tr('اكتب رسالة أو التقط صورة للمنتج أولًا', 'Écrivez un message ou prenez une photo d’abord', 'Type a message or take a product photo first'));

  e.target.msg.value = '';
  S.INV_AI.pendingImg = null;
  const userContent = msg || tr('تعرّف على هذا المنتج من الصورة وجهّز بياناته للمخزون', 'Identifie ce produit sur la photo et prépare sa fiche stock', 'Identify this product from the photo and prepare stock details');
  await executeInvAi(userContent, photoDataUrl, imageMime, false);
}

export async function retryInvAi() {
  const last = S.INV_AI.lastReq;
  if (!last || S.INV_AI.wait) return;
  await executeInvAi(last.userContent, last.photoDataUrl, last.imageMime, true);
}

export async function runInvAiAction(msgIdx, actIdx) {
  const m = S.INV_AI.chat?.[msgIdx];
  const a = m?.actions?.[actIdx];
  if (!a || a.done) return;

  if (a.type === 'add_product') {
    if (!canAddService()) {
      return showUpgrade(
        tr(`وصلت للحد الأقصى (${LIMITS.services} منتجات)`, `Limite atteinte (${LIMITS.services} produits)`, `Limit reached (${LIMITS.services} products)`),
        tr('اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لإضافة منتجات ومخزون بلا حدود.', 'Passez à Starter (600 MRU) ou Pro pour des produits illimités.', 'Upgrade to Starter (600 MRU) or Pro for unlimited products.'),
        null,
        'starter'
      );
    }
    const row = { workspace_id: S.WS, name: a.name, default_price: +a.price || 0, category: a.cat || tr('منتجات', 'Produits', 'Products') };
    try {
      let newId = 'p-' + Date.now();
      const offlineAdd = !S.DEMO && (isOfflineNow() || S.OFFLINE);
      if (offlineAdd) {
        newId = makeTempId('tmp_p');
        enqueueOfflineAction(S.WS, 'add_product', {
          tempId: newId,
          name: row.name,
          cat: row.category || 'منتجات',
          price: row.default_price,
          cost: +a.cost || 0,
          qty: Math.max(0, Math.round(+a.qty || 0)),
          minQty: Math.max(0, Math.round(+a.min_qty || 3)),
          photo: a.photo || ''
        });
      } else if (!S.DEMO && S.db && S.WS) {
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
      toast(offlineAdd
        ? tr(`تم حفظ «${a.name}» بدون إنترنت وسيُزامَن تلقائيًا ✓`, `« ${a.name} » enregistré hors ligne (sync auto) ✓`, `"${a.name}" saved offline (auto-sync ready) ✓`)
        : tr(`تم حفظ «${a.name}» في المخزون ✓`, `« ${a.name} » ajouté au stock ✓`, `"${a.name}" saved to stock ✓`));
    } catch (err) {
      toast(err.message || tr('تعذر حفظ المنتج', 'Échec de l’enregistrement', 'Failed to save product'));
    }
  } else if (a.type === 'update_product' || a.type === 'restock_product') {
    const idx = S.P.findIndex(p => p.name.trim().toLowerCase() === String(a.name || '').trim().toLowerCase() || p.name.includes(a.name));
    if (idx < 0) return toast(tr(`لم أجد منتجًا باسم «${a.name}»`, `Produit « ${a.name} » introuvable`, `Product "${a.name}" not found`));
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
      toast(tr(`تم تحديث «${p.name}» في المخزون ✓`, `« ${p.name} » mis à jour ✓`, `"${p.name}" updated ✓`));
    } catch (err) {
      toast(err.message || tr('تعذر التحديث', 'Échec de mise à jour', 'Update failed'));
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
    <h2>${tr('توريد سريع', 'Réappro rapide', 'Quick Restock')}: ${esc(p.name)}</h2>
    <p class="mut">${tr('الكمية الحالية', 'Stock actuel', 'Current qty')}: <strong>${p.qty}</strong> · ${tr('السعر الصافي الحالي', 'Coût actuel', 'Current cost')}: <strong>${f(p.cost || 0)}</strong></p>
    <form onsubmit="saveQuickRestock(event,${i})">
      <label>${tr('الكمية المضافة للمخزون', 'Quantité ajoutée', 'Quantity added')}
        <input name="add_qty" type="number" min="1" step="1" required value="10">
      </label>
      <label>${tr('السعر الصافي للقطعة (التكلفة)', 'Prix d’achat unitaire', 'Unit cost price')}
        <input name="cost" type="number" min="0" step="0.01" required value="${p.cost || 0}">
      </label>
      <label>${tr('المورد / المصدر (اختياري)', 'Fournisseur (optionnel)', 'Supplier (optional)')}
        <input name="supplier" placeholder="${esc(tr('مثال: سوق الجملة', 'Ex : Grossiste central', 'e.g. Wholesale market'))}">
      </label>
      <button class="p mt-1" style="width:100%">${tr('إضافة للمخزون وتسجيل فاتورة توريد', 'Ajouter au stock & créer facture', 'Add to stock & log purchase')}</button>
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
    supplier: (x.supplier || tr('توريد مخزون', 'Arrivage stock', 'Stock intake')).trim(),
    notes: '',
    items: [{ name: p.name, qty: addQty, cost, price: p.price }],
    totalCost: Math.round(addQty * cost),
    totalRetail: Math.round(addQty * p.price)
  });
  document.getElementById('dlg')?.close();
  await persistInventoryMeta();
  window.render();
  toast(tr(`تم توريد +${addQty} لـ «${p.name}» وتسجيل فاتورة ${nextNum} ✓`, `+${addQty} ajouté pour « ${p.name} » (${nextNum}) ✓`, `Restocked +${addQty} for "${p.name}" (${nextNum}) ✓`));
}

/* ---------- Stock / Goods Invoices (Separate from Customer Invoices!) ---------- */
export function stockIntakeForm() {
  if (!S.P.length) {
    return open_(`
      <h2>${tr('أضف منتجاتك أولًا', 'Ajoutez d’abord vos produits', 'Add your products first')}</h2>
      <p class="mut">${tr('أضف منتجًا واحدًا على الأقل لتسجيل فاتورة توريد بضاعة.', 'Ajoutez au moins un produit pour enregistrer une facture d’arrivage.', 'Add at least one product to record a stock purchase invoice.')}</p>
      <button class="p mt-1" onclick="dlg.close();itemForm()">+ ${tr('إضافة منتج', 'Ajouter un produit', 'Add product')}</button>
    `);
  }
  open_(`
    <h2>🧾 ${tr('فاتورة توريد بضاعة جديدة', 'Nouvelle facture d’arrivage', 'New Stock Purchase Invoice')}</h2>
    <p class="mut">${tr('سجّل بضاعة اشتريتها لمتجرك؛ تُضاف الكمية تلقائيًا للمخزون وتحفظ في سجل فواتير البضاعة بعيدًا عن فواتير الزبائن.', 'Enregistrez un achat de stock ; les quantités sont ajoutées automatiquement et séparées des factures clients.', 'Log goods purchased for your shop; stock updates automatically, separate from customer invoices.')}</p>
    <form onsubmit="saveStockIntake(event)">
      <label>${tr('اسم المورد أو التاجر (الجملة)', 'Nom du fournisseur', 'Supplier name')}
        <input name="supplier" required maxlength="80" placeholder="${esc(tr('مثال: مؤسسة النور للجملة', 'Ex : Grossiste El Nour', 'e.g. Al-Noor Wholesale'))}">
      </label>
      <label>${t('product_lbl')}
        <select name="prod_idx">
          ${S.P.map((p, idx) => `<option value="${idx}">${esc(p.name)} (${tr('المتوفر', 'Stock', 'In stock')}: ${p.qty})</option>`).join('')}
        </select>
      </label>
      <div class="grid" style="margin-top:0">
        <label>${tr('الكمية المشتراة', 'Quantité achetée', 'Purchased qty')}
          <input name="qty" type="number" min="1" step="1" required value="10">
        </label>
        <label>${tr('السعر الصافي للقطعة', 'Coût unitaire', 'Unit cost')}
          <input name="cost" type="number" min="0" step="0.01" required value="${S.P[0]?.cost || 0}">
        </label>
      </div>
      <label>${tr('ملاحظة (اختياري)', 'Note (optionnel)', 'Note (optional)')}
        <input name="notes" maxlength="140" placeholder="${esc(tr('مثال: دفعة بداية الشهر', 'Ex : Arrivage début du mois', 'e.g. Start of month batch'))}">
      </label>
      <button class="p mt-1" style="width:100%">${tr('حفظ فاتورة البضاعة وتحديث المخزون ✓', 'Enregistrer et mettre à jour le stock ✓', 'Save & update stock ✓')}</button>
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
    supplier: (x.supplier || tr('مورد بضاعة', 'Fournisseur', 'Supplier')).trim(),
    notes: (x.notes || '').trim(),
    items: [{ name: p.name, qty, cost, price: p.price }],
    totalCost: Math.round(qty * cost),
    totalRetail: Math.round(qty * p.price)
  });
  document.getElementById('dlg')?.close();
  await persistInventoryMeta();
  window.render();
  toast(tr(`تم حفظ فاتورة البضاعة ${nextNum} وتحديث المخزون ✓`, `Facture stock ${nextNum} enregistrée ✓`, `Stock invoice ${nextNum} saved ✓`));
}

export function showStockInvoice(idx) {
  const inv = S.STOCK_INVS?.[idx];
  if (!inv) return;
  const expProf = Number(inv.totalRetail || 0) - Number(inv.totalCost || 0);
  const waTxt = [
    `🧾 ${tr('فاتورة بضاعة وتوريد رقم', 'Facture d’arrivage n°', 'Stock purchase invoice')} ${inv.number} — ${S.BIZ}`,
    `${tr('التاريخ', 'Date', 'Date')}: ${inv.date} | ${tr('المورد', 'Fournisseur', 'Supplier')}: ${inv.supplier}`,
    ...(inv.items || []).map(it => `• ${it.name} (×${it.qty}) — ${tr('الصافي', 'Coût', 'Cost')}: ${f(it.cost)} | ${tr('البيع', 'Vente', 'Sell')}: ${f(it.price)}`),
    `${tr('إجمالي التكلفة (رأس المال)', 'Coût total', 'Total cost')}: ${f(inv.totalCost)}`,
    `${tr('قيمة البيع المتوقعة', 'Valeur de vente prévue', 'Expected retail')}: ${f(inv.totalRetail)}`,
    `${tr('صافي الربح المتوقع', 'Bénéfice net prévu', 'Expected profit')}: ${f(expProf)}`
  ].join('\n');

  open_(`
    <div class="row" style="margin-bottom:8px">
      <div>
        <span class="tag unpaid">${tr('فاتورة بضاعة (خاصة بالمتجر)', 'Facture stock (interne)', 'Stock invoice (internal)')}</span>
        <h2 style="margin:6px 0 0">${esc(inv.number)}</h2>
      </div>
      <span class="mut">${esc(inv.date)}</span>
    </div>
    <p class="mut" style="margin:0 0 10px">${tr('المورد', 'Fournisseur', 'Supplier')}: <strong>${esc(inv.supplier || '—')}</strong>${inv.notes ? ` · ${esc(inv.notes)}` : ''}</p>
    <table>
      <thead><tr><th>${t('product_lbl')}</th><th>${t('qty_lbl')}</th><th>${tr('الصافي', 'Coût', 'Cost')}</th><th style="text-align:end">${t('total_lbl')}</th></tr></thead>
      <tbody>
        ${(inv.items || []).map(it => `
          <tr>
            <td><strong>${esc(it.name)}</strong><div class="mut">${tr('البيع', 'Vente', 'Sell')}: ${f(it.price)}</div></td>
            <td>×${it.qty}</td>
            <td>${f(it.cost)}</td>
            <td style="text-align:end">${f(it.qty * it.cost)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>${tr('إجمالي التكلفة (الصافي)', 'Coût total', 'Total cost')}</span><strong>${f(inv.totalCost)}</strong></div>
      <div class="row"><span>${tr('قيمة البيع المتوقعة', 'Valeur de vente prévue', 'Expected retail')}</span><strong>${f(inv.totalRetail)}</strong></div>
      <div class="row"><span>${tr('صافي الربح المتوقع', 'Bénéfice net prévu', 'Expected profit')}</span><strong class="paid">${f(expProf)}</strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <button class="p" onclick="print()">${t('btn_print_pdf')}</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waTxt)}">${tr('مشاركة واتساب', 'Partager WhatsApp', 'Share WhatsApp')}</a>
    </div>
  `);
}

export function stockSummaryInvoice() {
  const stats = calcInventoryTotals();
  const waTxt = [
    `📦 ${tr('فاتورة وجرد البضاعة الكامل', 'Inventaire complet du stock', 'Full Stock Summary')} — ${S.BIZ} (${day(0)})`,
    ...S.P.map(p => `• ${p.name}: ${p.qty} | ${tr('الصافي', 'Coût', 'Cost')} ${f(p.cost || 0)} | ${tr('البيع', 'Vente', 'Sell')} ${f(p.price)} | ${tr('ربح/قطعة', 'Bénéf./u', 'Profit/u')} ${f((p.price || 0) - (p.cost || 0))}`),
    `— ${tr('إجمالي القطع', 'Unités totales', 'Total units')}: ${stats.totalUnits}`,
    `— ${tr('رأس المال (الصافي)', 'Capital (coût)', 'Capital (cost)')}: ${f(stats.totalCost)}`,
    `— ${tr('قيمة البيع المتوقعة', 'Valeur de vente', 'Retail value')}: ${f(stats.totalRetail)}`,
    `— ${tr('صافي الربح المتوقع', 'Bénéfice prévu', 'Expected profit')}: ${f(stats.expectedProfit)}`
  ].join('\n');

  open_(`
    <div class="row" style="margin-bottom:8px">
      <div>
        <span class="pro-pill">${tr('فاتورة البضاعة وجرد المخزون', 'Inventaire global du stock', 'Full Stock Valuation')}</span>
        <h2 style="margin:6px 0 0">${esc(S.BIZ)}</h2>
      </div>
      <span class="mut">${day(0)}</span>
    </div>
    <p class="mut" style="margin:0 0 10px">${tr('تقرير خاص بصاحب المتجر (مستقل عن فواتير الزبائن):', 'Rapport interne du commerçant (séparé des factures clients) :', 'Merchant internal report (separate from client invoices):')}</p>
    <div style="overflow-x:auto">
      <table>
        <thead><tr><th>${t('product_lbl')}</th><th>${t('qty_lbl')}</th><th>${tr('الصافي', 'Coût', 'Cost')}</th><th>${tr('البيع', 'Vente', 'Sell')}</th><th style="text-align:end">${tr('ربح الكمية', 'Bénéfice', 'Profit')}</th></tr></thead>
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
          }).join('') || `<tr><td colspan="5">${tr('لا توجد منتجات بعد', 'Aucun produit', 'No products yet')}</td></tr>`}
        </tbody>
      </table>
    </div>
    <div class="card mt-2" style="background:var(--surface-2)">
      <div class="row"><span>${tr('إجمالي القطع في المخزن', 'Unités en stock', 'Total stock units')}</span><strong>${stats.totalUnits}</strong></div>
      <div class="row"><span>${tr('رأس المال (إجمالي الصافي)', 'Capital (coût total)', 'Capital (total cost)')}</span><strong>${f(stats.totalCost)}</strong></div>
      <div class="row"><span>${tr('قيمة البيع المتوقعة', 'Valeur de vente prévue', 'Expected retail value')}</span><strong>${f(stats.totalRetail)}</strong></div>
      <div class="row"><span>${tr('صافي الربح المتوقع', 'Bénéfice net prévu', 'Expected net profit')}</span><strong class="paid">${f(stats.expectedProfit)}</strong></div>
      <div class="row"><span>${tr('الربح المحقق من المبيعات', 'Bénéfice réalisé', 'Realized profit')}</span><strong class="paid">${f(stats.realizedProfit)}</strong></div>
    </div>
    <div class="row-start mt-2 noprint">
      <button class="p" onclick="print()">${t('btn_print_pdf')}</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waTxt)}">${tr('إرسال لنفسي واتساب', 'M’envoyer sur WhatsApp', 'Send to my WhatsApp')}</a>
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
    <div class="row"><span>${tr('الربح الصافي للقطعة:', 'Bénéfice net / unité :', 'Net profit / unit:')}</span><strong class="${unitP >= 0 ? 'paid' : 'overdue'}">${unitP >= 0 ? '+' : ''}${f(unitP)}${price > 0 ? ` (${margin}%)` : ''}</strong></div>
    <div class="row"><span>${tr('إجمالي رأس المال (الصافي × الكمية):', 'Capital total (coût × qté) :', 'Total capital (cost × qty):')}</span><strong>${f(cost * qty)}</strong></div>
    <div class="row"><span>${tr('إجمالي الربح المتوقع للكمية:', 'Bénéfice total prévu :', 'Total expected profit:')}</span><strong class="${totP >= 0 ? 'paid' : 'overdue'}">${totP >= 0 ? '+' : ''}${f(totP)}</strong></div>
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
      tr(`وصلت للحد الأقصى للمنتجات (${LIMITS.services} منتج)`, `Limite de produits atteinte (${LIMITS.services})`, `Product limit reached (${LIMITS.services})`),
      tr(`الباقة الأساسية تسمح بحفظ ${LIMITS.services} منتج. اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لمخزون غير محدود!`, `Le forfait Basic inclut ${LIMITS.services} produits. Passez à Starter (600 MRU) ou Pro pour un stock illimité !`, `Basic plan allows ${LIMITS.services} products. Upgrade to Starter (600 MRU) or Pro for unlimited stock!`),
      null,
      'starter'
    );
  }
  const p = S.P[i] || { name: '', price: '', cost: '', qty: 1, minQty: 3, cat: '', photo: '' };
  FORM_PHOTO_DRAFT = p.photo || '';
  open_(`
    <h2>${S.P[i] ? tr('تعديل المنتج والمخزون', 'Modifier produit & stock', 'Edit Product & Stock') : tr('إضافة منتج جديد للمخزون', 'Ajouter un nouveau produit', 'Add New Product')}</h2>
    <form id="prodEditForm" onsubmit="saveItem(event,${i ?? -1})">
      <div class="prod-photo-picker">
        <img id="prodFormImgPreview" src="${esc(FORM_PHOTO_DRAFT)}" alt="" ${FORM_PHOTO_DRAFT ? '' : 'hidden'}>
        <div class="row-start" style="flex-wrap:wrap">
          <input type="file" id="prodCamInp" accept="image/*" capture="environment" hidden onchange="pickProdPhoto(this,'form')">
          <input type="file" id="prodGalInp" accept="image/*" hidden onchange="pickProdPhoto(this,'form')">
          <button type="button" class="sm acc" onclick="document.getElementById('prodCamInp').click()">📸 ${tr('صوّر المنتج بالكاميرا', 'Prendre une photo', 'Take photo')}</button>
          <button type="button" class="sm" onclick="document.getElementById('prodGalInp').click()">🖼️ ${tr('اختر صورة', 'Choisir image', 'Pick photo')}</button>
          <button type="button" id="prodFormImgClear" class="sm danger" onclick="clearFormPhoto()" ${FORM_PHOTO_DRAFT ? '' : 'hidden'}>${tr('حذف الصورة', 'Supprimer', 'Remove')}</button>
        </div>
      </div>

      <label>${tr('اسم المنتج', 'Nom du produit', 'Product name')} <input name="name" required maxlength="80" placeholder="${esc(tr('مثال: عطر عود فاخر', 'Ex : Parfum Oud Royal', 'e.g. Royal Oud Perfume'))}" value="${esc(p.name)}"></label>
      <div class="grid" style="margin-top:0">
        <label>${tr('التصنيف (اختياري)', 'Catégorie (optionnel)', 'Category (optional)')} <input name="cat" maxlength="40" placeholder="${esc(tr('عطور، ملابس، إلكترونيات...', 'Parfums, mode, tech...', 'Perfumes, fashion, tech...'))}" value="${esc(p.cat || '')}"></label>
        <label>${tr('الكمية المتوفرة بالمخزون', 'Quantité en stock', 'Quantity in stock')} <input name="qty" type="number" min="0" step="1" required value="${p.qty ?? 1}" oninput="updateProdProfitPreview()"></label>
      </div>
      <div class="grid" style="margin-top:0">
        <label>${tr('السعر الصافي (التكلفة)', 'Prix d’achat (coût)', 'Cost price')} <input name="cost" type="number" min="0" step="0.01" required value="${p.cost ?? 0}" oninput="updateProdProfitPreview()"></label>
        <label>${tr('سعر البيع للزبون', 'Prix de vente', 'Selling price')} <input name="price" type="number" min="0" step="0.01" required value="${p.price}" oninput="updateProdProfitPreview()"></label>
      </div>
      <div class="grid" style="margin-top:0">
        <label>${tr('تنبيه نفاد المخزون عند أقل من', 'Alerte stock faible sous', 'Low stock alert below')} <input name="minQty" type="number" min="0" step="1" value="${p.minQty ?? 3}"></label>
        <label>${tr('الباركود / الرمز (اختياري)', 'Code-barres / SKU (optionnel)', 'Barcode / SKU (optional)')}
          <div class="row" style="gap:5px;flex-wrap:nowrap;margin-top:6px">
            <input id="prodBarcodeInput" name="barcode" dir="ltr" maxlength="64" placeholder="6123456789" value="${esc(p.barcode || '')}" style="margin:0;flex:1;min-width:0">
            <button type="button" class="sm p" onclick="scanBarcode('input','prodBarcodeInput')" title="${esc(tr('مسح بالكاميرا', 'Scanner', 'Scan'))}">📷</button>
          </div>
        </label>
      </div>

      <div id="prodProfitBox" class="card mt-1" style="background:var(--surface-2);padding:10px 12px;font-size:13px"></div>

      <button class="p mt-2" style="width:100%">${tr('حفظ المنتج في المخزون ✓', 'Enregistrer le produit ✓', 'Save Product ✓')}</button>
    </form>
    ${!isNew ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="delService(${i},this)">${tr('حذف المنتج', 'Supprimer le produit', 'Delete product')}</button>` : ''}
  `);
  updateProdProfitPreview();
}

export function delService(i, btn) {
  if (!btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = tr('تأكيد الحذف؟', 'Confirmer la suppression ?', 'Confirm delete?');
    return;
  }
  const id = S.P[i]?.id;
  run(async () => {
    if (S.DEMO) {
      S.P.splice(i, 1);
      await persistInventoryMeta();
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف منتج يتطلب اتصالًا بالإنترنت.', 'La suppression d’un produit nécessite Internet.', 'Deleting a product requires internet.'));
    }
    if (id) {
      try {
        await S.db.from('invoice_items').update({ service_id: null }).eq('service_id', id);
      } catch (_) {}
      ok(await S.db.from('services_or_pages').delete().eq('id', id));
    }
    S.P.splice(i, 1);
    await persistInventoryMeta();
  }, tr('تم حذف المنتج ✓', 'Produit supprimé ✓', 'Product deleted ✓'));
}

export function delStockInvoice(idx, btn) {
  if (!Array.isArray(S.STOCK_INVS) || !S.STOCK_INVS[idx]) return;
  if (btn && !btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = tr('تأكيد الحذف؟', 'Confirmer ?', 'Confirm?');
    return;
  }
  run(async () => {
    S.STOCK_INVS.splice(idx, 1);
    await persistInventoryMeta();
  }, tr('تم حذف فاتورة البضاعة ✓', 'Facture stock supprimée ✓', 'Stock invoice deleted ✓'));
}

export function saveItem(e, i) {
  e.preventDefault();
  if (i < 0 && !canAddService()) {
    return showUpgrade(
      tr(`وصلت للحد الأقصى (${LIMITS.services} منتجات)`, `Limite atteinte (${LIMITS.services} produits)`, `Limit reached (${LIMITS.services} products)`),
      tr('اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لإضافة منتجات ومخزون بلا حدود.', 'Passez à Starter (600 MRU) ou Pro pour des produits illimités.', 'Upgrade to Starter (600 MRU) or Pro for unlimited products.'),
      null,
      'starter'
    );
  }
  const x = Object.fromEntries(new FormData(e.target));
  const row = { workspace_id: S.WS, name: x.name.trim(), default_price: +x.price, category: (x.cat || '').trim() };
  const extra = {
    cost: Math.max(0, +x.cost || 0),
    qty: Math.max(0, Math.round(+x.qty || 0)),
    minQty: Math.max(0, Math.round(+x.minQty || 0)),
    photo: FORM_PHOTO_DRAFT || '',
    barcode: String(x.barcode || '').trim().slice(0, 64)
  };
  const offlineNew = !S.DEMO && i < 0 && (isOfflineNow() || S.OFFLINE);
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
    if (isOfflineNow() || S.OFFLINE) {
      if (i < 0) {
        const tempId = makeTempId('tmp_p');
        S.P.push({
          id: tempId,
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
        await persistInventoryMeta();
        enqueueOfflineAction(S.WS, 'add_product', {
          tempId,
          name: row.name,
          cat: row.category || 'منتجات',
          price: row.default_price,
          ...extra
        });
        return;
      }
      throw new Error(tr(
        'تعديل منتج محفوظ يتطلب اتصالًا بالإنترنت — يمكنك إضافة منتجات جديدة بدون إنترنت.',
        'La modification d’un produit existant nécessite Internet — vous pouvez ajouter de nouveaux produits hors ligne.',
        'Editing an existing product requires internet — you can add new products offline.'
      ));
    }
    if (i < 0) {
      const inserted = ok(await S.db.from('services_or_pages').insert(row).select('id').single());
      S.P.push({ id: inserted.id, name: row.name, price: row.default_price, cat: row.category, ...extra, soldQty: 0 });
    } else {
      ok(await S.db.from('services_or_pages').update(row).eq('id', S.P[i].id));
      Object.assign(S.P[i], { name: row.name, price: row.default_price, cat: row.category, ...extra });
    }
    await persistInventoryMeta();
  }, offlineNew
    ? tr('تم حفظ المنتج بدون إنترنت وسيُزامَن تلقائيًا ✓', 'Produit enregistré hors ligne (sync auto) ✓', 'Product saved offline (auto-sync ready) ✓')
    : tr('تم حفظ المنتج في المخزون ✓', 'Produit enregistré dans le stock ✓', 'Product saved to stock ✓'));
}

/* ---------- Admin Pages Mode (Preserved for Admin) ---------- */
function adminPagesView() {
  const filtered = S.P.map((p, i) => ({ p, i })).filter(({ p }) => S.svcFilter === 'all' || pst(p) === S.svcFilter);
  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-services.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">${tr('الصفحات', 'Pages', 'Pages')} (${S.P.length})</h2>
          <div class="mut">${tr('متابعة حالة التأجير والتجديد', 'Suivi des locations et renouvellements', 'Track rentals and renewals')}</div>
        </div>
      </div>
      <button class="p" onclick="pageForm()">+ ${tr('صفحة جديدة', 'Nouvelle page', 'New page')}</button>
    </div>
    <div class="filter-bar">
      <button class="filter-pill ${S.svcFilter === 'all' ? 'on' : ''}" onclick="S.svcFilter='all';render()">${t('filter_all')} (${S.P.length})</button>
      ${Object.keys(PS).map(k => `
        <button class="filter-pill ${S.svcFilter === k ? 'on' : ''}" onclick="S.svcFilter='${k}';render()">${psLabel(k)}</button>
      `).join('')}
    </div>
    ${filtered.length
      ? filtered.map(({ p, i }) => `
          <div class="card item">
            <div class="row">
              <strong style="font-size:17px">${esc(p.name)}</strong>
              <span class="tag ${pst(p) === 'renewal' ? 'overdue' : pst(p) === 'rented' ? 'paid' : ''}">${psLabel(pst(p))}</span>
            </div>
            <div class="mut">${esc(p.cat)} · ${f(p.price)} · ${cyLabel(p.cycle) || ''}${p.client !== '' ? ' · ' + esc(clientName(p.client)) : ''}${p.end ? ' · ' + tr('تنتهي ', 'Fin ', 'Ends ') + p.end : ''}</div>
            <div class="row mt-2">
              <span>${/^https:\/\//.test(p.url) ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(p.url)}">${tr('فتح الصفحة', 'Ouvrir', 'Open')}</a>` : ''}</span>
              <div class="row-start" style="gap:6px">
                <button class="sm" onclick="pageForm(${i})">${t('btn_edit')}</button>
                <button class="sm danger" onclick="confirmDelPage(${i})">${t('btn_delete')}</button>
              </div>
            </div>
          </div>
        `).join('')
      : `<div class="card empty"><img src="assets/empty.jpg" alt=""><b>${tr('لا توجد صفحات مطابقة', 'Aucune page', 'No matching pages')}</b></div>`
    }
  `;
}

export function confirmDelPage(i) {
  const p = S.P[i];
  if (!p) return;
  const linkedInvs = (S.V || []).filter(v =>
    (v.items || []).some(it => it.service_id && p.id && it.service_id === p.id) ||
    (v.p === i && !v.items?.length)
  );
  const linkedClient = p.client !== '' ? clientName(p.client) : '';
  const hasLinks = linkedInvs.length > 0 || Boolean(linkedClient);

  open_(`
    <h2>${tr('هل أنت متأكد من الحذف؟', 'Êtes-vous sûr de vouloir supprimer ?', 'Are you sure you want to delete?')}</h2>
    <p style="margin:8px 0">
      <strong>${esc(p.name)}</strong> — ${f(p.price)} · ${cyLabel(p.cycle) || ''} · <span class="tag">${psLabel(pst(p))}</span>
    </p>
    ${hasLinks ? `
      <div class="mro-warn" style="margin:10px 0">
        <strong>⚠️ ${tr('تنبيه: هذا السجل مرتبط ببيانات موجودة', 'Attention : lié à des données existantes', 'Warning: linked to existing data')}</strong><br>
        ${linkedInvs.length ? `${tr(`مرتبط بـ ${linkedInvs.length} فاتورة (${linkedInvs.slice(0, 3).map(v => v.n).join('، ')}).`, `Lié à ${linkedInvs.length} facture(s) (${linkedInvs.slice(0, 3).map(v => v.n).join(', ')}).`, `Linked to ${linkedInvs.length} invoice(s) (${linkedInvs.slice(0, 3).map(v => v.n).join(', ')}).`)} ` : ''}
        ${linkedClient ? `${tr(`مرتبط بالزبون: ${esc(linkedClient)}.`, `Lié au client : ${esc(linkedClient)}.`, `Linked to client: ${esc(linkedClient)}.`)} ` : ''}
        ${tr('عند الحذف ستبقى الفواتير السابقة محفوظة دون مسح، وسيُزال السجل من قائمة الصفحات فقط.', 'Les factures existantes seront conservées ; seule la page sera retirée.', 'Existing invoices will remain intact; only this page entry will be removed.')}
      </div>
    ` : `<p class="mut" style="margin:6px 0">${tr('هذا السجل غير مرتبط بأي فاتورة أو زبون، ويمكن حذفه بأمان.', 'Cette page n’est liée à aucune facture ni client et peut être supprimée en toute sécurité.', 'This page is not linked to any invoice or client and can be safely deleted.')}</p>`}
    <div class="row-start mt-2" style="gap:8px">
      <button type="button" class="danger" style="flex:1" onclick="doDelPage(${i})">${tr('تأكيد الحذف', 'Confirmer la suppression', 'Confirm Delete')}</button>
      <button type="button" style="flex:1" onclick="dlg.close()">${t('btn_cancel')}</button>
    </div>
  `);
}

export function doDelPage(i) {
  const p = S.P[i];
  if (!p) return;
  const id = p.id;
  run(async () => {
    if (S.DEMO) {
      S.P.splice(i, 1);
      return;
    }
    if (id) {
      try {
        await S.db.from('invoice_items').update({ service_id: null }).eq('service_id', id);
      } catch (_) {}
      ok(await S.db.from('services_or_pages').delete().eq('id', id));
    }
    S.P.splice(i, 1);
  }, tr('تم حذف الصفحة بنجاح ✓', 'Page supprimée avec succès ✓', 'Page deleted ✓'));
}

export function pageForm(i) {
  const p = S.P[i] || { name: '', url: '', cat: '', price: '', cycle: 'monthly', status: 'available', client: '', end: '' };
  open_(`
    <h2>${S.P[i] ? tr('تعديل الصفحة', 'Modifier la page', 'Edit Page') : tr('صفحة جديدة', 'Nouvelle page', 'New Page')}</h2>
    <form onsubmit="savePage(event,${i ?? -1})">
      <label>${t('name_lbl')} <input name="name" required value="${esc(p.name)}"></label>
      <label>${tr('الرابط', 'Lien', 'URL')} <input name="url" type="url" dir="ltr" value="${esc(p.url)}"></label>
      <label>${tr('التصنيف', 'Catégorie', 'Category')} <input name="cat" value="${esc(p.cat)}"></label>
      <label>${tr('السعر الافتراضي', 'Prix par défaut', 'Default price')} <input name="price" type="number" min="0" required value="${p.price}"></label>
      <label>${tr('دورة الفوترة', 'Cycle', 'Billing cycle')} <select name="cycle">${Object.keys(CY).map(k => `<option value="${k}"${k === p.cycle ? ' selected' : ''}>${cyLabel(k)}</option>`).join('')}</select></label>
      <label>${t('status_lbl')} <select name="status">${Object.keys(PS).map(k => `<option value="${k}"${k === p.status ? ' selected' : ''}>${psLabel(k)}</option>`).join('')}</select></label>
      <label>${t('client_name_lbl')} <select name="client"><option value="">${tr('بلا زبون', 'Aucun client', 'No client')}</option>${opts(S.C.map(c => c[0]), p.client)}</select></label>
      <label>${tr('نهاية الفترة', 'Fin de période', 'Period end')} <input name="end" type="date" value="${p.end}"></label>
      <p id="err" class="overdue"></p>
      <button class="p mt-1" style="width:100%">${t('btn_save')}</button>
    </form>
    ${S.P[i] ? `<button type="button" class="danger sm mt-2" style="width:100%" onclick="confirmDelPage(${i})">${tr('حذف الصفحة', 'Supprimer la page', 'Delete page')}</button>` : ''}
  `);
}

export function savePage(e, i) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  x.price = +x.price;
  if ((x.status === 'rented' || x.status === 'renewal') && x.client === '') {
    e.target.querySelector('#err').textContent = tr('اختر الزبون لصفحة مؤجرة.', 'Choisissez un client pour une page louée.', 'Choose a client for a rented page.');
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
