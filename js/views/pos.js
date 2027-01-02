import { S, isPro, hasBusinessTier, payLines, run, getGoal, setGoalVal, deductStockForItems, getBrandIdentity } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction } from '../offline.js';
import { esc, f, day, open_, ok, pal, font, logoURL, toast } from '../utils.js';
import { t, tr } from '../i18n.js';
import { ico } from '../icons.js';
import { requireStarter, bizTag } from '../plans.js';
import { methodPillsHTML, nextInvoiceNumber } from './invoices.js';

let POS_SEARCH = '';
let POS_CAT = 'all';
let BARCODE_STREAM = null;

export function stopBarcodeScan() {
  if (BARCODE_STREAM) {
    try { BARCODE_STREAM.getTracks().forEach(tr => tr.stop()); } catch (_) {}
    BARCODE_STREAM = null;
  }
  const ov = document.getElementById('barcodeScanOverlay');
  if (ov) ov.remove();
}

export async function scanBarcode(mode = 'pos', targetInputId = '') {
  stopBarcodeScan();
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    toast(tr(
      'ماسح الكاميرا التلقائي يعمل على Chrome أندرويد — يمكنك كتابة الباركود أو استخدام قارئ USB/Bluetooth مباشرة في خانة البحث ✓',
      'Le scanner caméra fonctionne sur Chrome Android — vous pouvez saisir le code ou utiliser un lecteur USB/Bluetooth directement ✓',
      'Camera scanner works on Chrome Android — you can type or use a USB/Bluetooth barcode reader directly ✓'
    ));
    const el = targetInputId ? document.getElementById(targetInputId) : document.getElementById('posSearchInput');
    el?.focus();
    return;
  }
  try {
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'] });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    BARCODE_STREAM = stream;
    const ov = document.createElement('div');
    ov.id = 'barcodeScanOverlay';
    ov.className = 'barcode-overlay';
    ov.innerHTML = `
      <div class="barcode-box">
        <div class="row" style="margin-bottom:8px">
          <strong>📷 ${tr('وجّه الكاميرا نحو الباركود', 'Pointez la caméra vers le code-barres', 'Point camera at barcode')}</strong>
          <button type="button" class="sm danger" onclick="stopBarcodeScan()">✕</button>
        </div>
        <video id="barcodeVideo" autoplay playsinline muted></video>
      </div>
    `;
    document.body.appendChild(ov);
    const vid = document.getElementById('barcodeVideo');
    vid.srcObject = stream;
    await vid.play().catch(() => {});

    const tick = async () => {
      if (!BARCODE_STREAM || !document.getElementById('barcodeScanOverlay')) return;
      try {
        const codes = await detector.detect(vid);
        const val = String(codes?.[0]?.rawValue || '').trim();
        if (val) {
          stopBarcodeScan();
          if (mode === 'input' && targetInputId) {
            const inp = document.getElementById(targetInputId);
            if (inp) inp.value = val;
            toast(tr(`تم مسح الباركود: ${val} ✓`, `Code scanné : ${val} ✓`, `Barcode scanned: ${val} ✓`));
          } else {
            posBarcodeMatch(val);
          }
          return;
        }
      } catch (_) {}
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  } catch (_) {
    stopBarcodeScan();
    toast(tr('تعذّر فتح الكاميرا — امنح إذن الكاميرا أو اكتب الباركود يدويًا.', 'Impossible d’ouvrir la caméra — vérifiez la permission.', 'Could not open camera — check camera permission.'));
  }
}

export function posBarcodeMatch(rawCode) {
  const code = String(rawCode || '').trim().toLowerCase();
  if (!code) return false;
  const idx = S.P.findIndex(p => p.barcode && String(p.barcode).trim().toLowerCase() === code);
  if (idx >= 0) {
    POS_SEARCH = '';
    posTap(idx);
    toast(tr(`تمت إضافة «${S.P[idx].name}» بالباركود ✓`, `« ${S.P[idx].name} » ajouté par code-barres ✓`, `Added "${S.P[idx].name}" via barcode ✓`));
    return true;
  }
  toast(tr(`لا يوجد منتج بالباركود «${rawCode}»`, `Aucun produit avec le code « ${rawCode} »`, `No product with barcode "${rawCode}"`));
  return false;
}

export function posSetSearch(val) {
  POS_SEARCH = String(val || '');
  renderPOSModal(true);
}

export function posSearchKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = String(e.target?.value || '').trim();
  if (!q) return;
  if (posBarcodeMatch(q)) return;
  const low = q.toLowerCase();
  const exactIdx = S.P.findIndex(p => String(p.name || '').toLowerCase().includes(low));
  if (exactIdx >= 0) {
    POS_SEARCH = '';
    posTap(exactIdx);
  }
}

export function posSetCat(cat) {
  POS_CAT = cat || 'all';
  renderPOSModal();
}

/* --- 1. Quick POS (Instant Sale) [Starter / PRO] --- */
export function quickPOS(trialAllowed = false) {
  if (!trialAllowed && !requireStarter(
    tr('البيع السريع (نقطة البيع الفورية)', 'Caisse rapide (POS instantané)', 'Quick POS (Instant Sale)'),
    tr('أتمّ عمليات البيع وأصدر فاتورة وإيصالًا فوريًا خلال 5 ثوانٍ مع دعم Bankily وSedad وMasrvi — متاح في باقة التاجر (600 أوقية) وPro.', 'Encaissez vos ventes et créez un reçu en 5 secondes avec Bankily, Sedad et Masrvi — inclus dès Starter (600 MRU).', 'Complete sales and issue an instant receipt in 5 seconds — included in Merchant Plan (600 MRU) & Pro.'),
    () => quickPOS(true)
  )) return;

  if (!S.P.length) {
    return open_(`
      <h2>${tr('تجهيز البيع السريع', 'Configurer la caisse rapide', 'Setup Quick POS')}</h2>
      <p class="mut">${tr('أضف منتجًا واحدًا على الأقل لاستخدام البيع السريع.', 'Ajoutez au moins un produit pour utiliser la caisse rapide.', 'Add at least one product to use Quick POS.')}</p>
      <div class="row-start mt-2">
        <button class="p" onclick="dlg.close();go(2);itemForm()">+ ${t('nav_products')}</button>
      </div>
    `);
  }

  S.posCart = [];
  POS_SEARCH = '';
  POS_CAT = 'all';
  renderPOSModal();
}

function renderPOSModal(keepFocus = false) {
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  const mroTxt = total > 0 ? `≈ ${(Math.round(total * 10)).toLocaleString('en-US')} ${t('mro_equiv')}` : '';
  const clientOpts = [
    ...S.C.map((c, i) => `<option value="${i}">${esc(c[0])}</option>`),
    `<option value="__walkin__" ${S.C.length ? '' : 'selected'}>${tr('زبون نقدي عابر', 'Client de passage', 'Walk-in customer')}</option>`
  ].join('');
  const cats = [...new Set(S.P.map(p => String(p.cat || '').trim()).filter(Boolean))];
  const qLow = POS_SEARCH.trim().toLowerCase();
  const filteredProds = S.P.map((p, i) => ({ p, i })).filter(({ p }) => {
    if (POS_CAT !== 'all' && String(p.cat || '').trim() !== POS_CAT) return false;
    if (!qLow) return true;
    return String(p.name || '').toLowerCase().includes(qLow)
      || String(p.cat || '').toLowerCase().includes(qLow)
      || String(p.barcode || '').toLowerCase().includes(qLow);
  });

  open_(`
    <div class="row-start" style="gap:10px;margin-bottom:10px">
      <span class="set-ico acc">${ico('bolt', 20)}</span>
      <div>
        <h2 style="margin:0">${t('quick_pos')}</h2>
        <div class="mut">${tr('ابحث أو امسح الباركود أو اضغط على المنتج لإضافته فورًا', 'Recherchez, scannez le code-barres ou touchez un produit', 'Search, scan barcode, or tap a product to add')}</div>
      </div>
    </div>

    <div class="row" style="gap:6px;flex-wrap:nowrap;margin-bottom:8px">
      <input id="posSearchInput" type="search" value="${esc(POS_SEARCH)}" placeholder="${esc(tr('ابحث بالاسم أو امسح الباركود…', 'Rechercher nom ou code-barres…', 'Search name or barcode…'))}" oninput="posSetSearch(this.value)" onkeydown="posSearchKey(event)" style="flex:1;min-width:0;min-height:40px">
      <button type="button" class="sm p" onclick="scanBarcode('pos')" title="${esc(tr('مسح الباركود بالكاميرا', 'Scanner code-barres', 'Scan barcode'))}">📷 ${tr('باركود', 'Scan', 'Scan')}</button>
    </div>

    ${cats.length > 1 ? `
      <div class="filter-bar" style="margin-bottom:8px">
        <button type="button" class="filter-pill ${POS_CAT === 'all' ? 'on' : ''}" onclick="posSetCat('all')">${t('filter_all')} (${S.P.length})</button>
        ${cats.map(c => `<button type="button" class="filter-pill ${POS_CAT === c ? 'on' : ''}" onclick="posSetCat('${esc(c).replace(/'/g, "\\'")}')">${esc(c)}</button>`).join('')}
      </div>
    ` : ''}

    <div class="pos-grid">
      ${filteredProds.length ? filteredProds.map(({ p, i }) => {
        const inCart = S.posCart.find(x => x.idx === i);
        return `
          <button type="button" class="pos-chip ${inCart ? 'on' : ''}" onclick="posTap(${i})">
            <span class="pos-name">${esc(p.name)}</span>
            <strong class="pos-price"><bdi>${f(p.price)}</bdi></strong>
            ${p.barcode ? `<span class="mut" style="font-size:10.5px"><bdi dir="ltr">${esc(p.barcode)}</bdi></span>` : ''}
            ${inCart ? `<span class="pos-qty">×${inCart.qty}</span>` : ''}
          </button>
        `;
      }).join('') : `<p class="mut" style="grid-column:1/-1;text-align:center;margin:8px 0">${tr('لا توجد منتجات مطابقة للبحث.', 'Aucun produit correspondant.', 'No matching products.')}</p>`}
    </div>

    <div class="card mt-2" style="background:var(--surface-2);padding:12px">
      ${S.posCart.length
        ? S.posCart.map((it, idx) => `
            <div class="row" style="padding:6px 0;border-bottom:1px solid var(--line);gap:6px">
              <div style="flex:1;min-width:0">
                <strong style="font-size:13.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.name)}</strong>
                <input type="number" min="1" step="1" value="${it.price}" aria-label="price" onchange="posPrice(${idx},this.value)" style="width:94px;min-height:30px;padding:3px 7px;font-size:12.5px;margin-top:3px">
              </div>
              <div class="row-start" style="gap:5px">
                <button type="button" class="sm" onclick="posQty(${idx},-1)">−</button>
                <strong style="min-width:20px;text-align:center">${it.qty}</strong>
                <button type="button" class="sm" onclick="posQty(${idx},1)">+</button>
              </div>
            </div>
          `).join('')
        : `<p class="mut" style="margin:0;text-align:center">${tr('اختر منتجًا من الأعلى للبدء', 'Sélectionnez un produit ci-dessus', 'Tap a product above to begin')}</p>`
      }
      <div class="row mt-1" style="padding-top:6px">
        <div>
          <strong>${t('total_lbl')}</strong>
          ${mroTxt ? `<span class="mro-hint" style="margin:0">${mroTxt}</span>` : ''}
        </div>
        <strong class="pri-val" style="font-size:19px"><bdi>${f(total)}</bdi></strong>
      </div>
    </div>

    <form onsubmit="posCheckout(event)" class="mt-2">
      <label>${t('client_name_lbl')}
        <select name="c">${clientOpts}</select>
      </label>
      <strong style="display:block;font-size:13.5px;margin:8px 0 6px">${t('payment_method_lbl')}</strong>
      ${methodPillsHTML('posMethodVal', 'bankily', '', 'm')}
      <label>${t('payment_state_lbl')}
        <select name="pmode" onchange="document.getElementById('posPartWrap').hidden=this.value!=='partial'">
          <option value="full">${t('pay_state_paid')}</option>
          <option value="partial">${t('pay_state_partial')}</option>
          <option value="credit">${tr('آجل (كريدي / دين)', 'Crédit / À payer', 'Credit / Unpaid')}</option>
        </select>
      </label>
      <div id="posPartWrap" hidden>
        <label>${t('paid_now_lbl')}
          <input name="part_amt" type="number" min="1" max="${Math.max(1, total)}" step="0.01" placeholder="${esc(t('paid_now_lbl'))}">
        </label>
      </div>
      <button class="acc mt-1" style="width:100%" ${total > 0 ? '' : 'disabled'}>${tr('إتمام البيع وإصدار الإيصال', 'Valider la vente et créer le reçu', 'Complete sale & issue receipt')} (${f(total)})</button>
    </form>
  `);
  if (keepFocus) {
    const inp = document.getElementById('posSearchInput');
    if (inp) { inp.focus({ preventScroll: true }); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }
}

export function posTap(svcIdx) {
  const p = S.P[svcIdx];
  if (!p) return;
  const ex = S.posCart.find(x => x.idx === svcIdx);
  if (ex) ex.qty += 1;
  else S.posCart.push({ idx: svcIdx, id: p.id, name: p.name, price: p.price, qty: 1 });
  renderPOSModal();
}

export function posPrice(cartIdx, val) {
  const it = S.posCart[cartIdx];
  const n = Number(val);
  if (!it || !(n > 0)) return;
  it.price = n;
  renderPOSModal();
}

export function posQty(cartIdx, delta) {
  const it = S.posCart[cartIdx];
  if (!it) return;
  it.qty += delta;
  if (it.qty <= 0) S.posCart.splice(cartIdx, 1);
  renderPOSModal();
}

export function posCheckout(e) {
  e.preventDefault();
  if (!S.posCart.length) return toast(tr('اختر منتجًا أولًا', 'Choisissez un produit d’abord', 'Select a product first'));
  const form = e.target;
  const rawC = form.c.value;
  const method = form.m.value;
  const pmode = form.pmode.value;
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  const payAmt = pmode === 'credit' ? 0 : (pmode === 'partial' ? +form.part_amt.value : total);
  if (pmode !== 'credit' && (!(payAmt > 0) || payAmt > total)) {
    return toast(tr('أدخل مبلغ دفع صحيح', 'Entrez un montant valide', 'Enter a valid payment amount'));
  }

  const walkinName = tr('زبون نقدي', 'Client comptant', 'Walk-in client');
  let createdNum = '';
  const offlineMode = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  run(async () => {
    let clientIdx = rawC === '__walkin__' ? S.C.findIndex(c => c[0] === walkinName || c[0] === 'زبون نقدي' || c[0] === 'عميل نقدي') : +rawC;
    let dbClientId = clientIdx >= 0 ? S.C[clientIdx]?.[4] : null;
    if (clientIdx < 0) {
      if (S.DEMO) {
        const cid = 'c-walkin-' + Date.now();
        S.C.push([walkinName, '', '', '', cid]);
        clientIdx = S.C.length - 1;
        dbClientId = cid;
      } else if (isOfflineNow() || S.OFFLINE) {
        const cid = makeTempId('tmp_c');
        S.C.push([walkinName, '', '', '', cid]);
        clientIdx = S.C.length - 1;
        dbClientId = cid;
        enqueueOfflineAction(S.WS, 'add_client', { tempId: cid, name: walkinName, whatsapp: '', business: '', notes: '' });
      } else {
        const ins = ok(await S.db.from('clients').insert({ workspace_id: S.WS, name: walkinName, whatsapp: '', business: '', notes: '' }).select('id').single());
        dbClientId = ins.id;
        S.C.push([walkinName, '', '', '', dbClientId]);
        clientIdx = S.C.length - 1;
      }
    }

    createdNum = await nextInvoiceNumber();
    const lines = S.posCart.map(it => ({
      service_id: it.id,
      description: it.qty > 1 ? `${it.name} (×${it.qty})` : it.name,
      unit_price: it.qty * it.price
    }));
    const cartSnapshot = S.posCart.map(it => ({ service_id: it.id, description: it.name, qty: it.qty }));
    const dueStr = pmode === 'credit' ? day(7) : day(0);

    if (S.DEMO) {
      S.V.push({
        id: 'v-' + Date.now(),
        n: createdNum,
        c: clientIdx,
        p: S.posCart[0].idx,
        desc: lines[0].description,
        items: lines.map((l, idx) => ({ id: 'i-' + Date.now() + '-' + idx, ...l })),
        t: total,
        due: dueStr,
        created_at: day(0),
        draft: false,
        pay: payAmt > 0 ? [{ id: 'pay-' + Date.now(), a: payAmt, m: method, d: day(0), r: 'POS' }] : []
      });
      await deductStockForItems(cartSnapshot);
      S.posCart = [];
      return;
    }

    if (isOfflineNow() || S.OFFLINE) {
      const tempInvId = makeTempId('tmp_v');
      S.V.push({
        id: tempInvId,
        n: createdNum,
        c: clientIdx,
        p: S.posCart[0].idx,
        desc: lines[0].description,
        items: lines.map((l, idx) => ({ id: makeTempId('tmp_i') + idx, ...l })),
        t: total,
        due: dueStr,
        created_at: day(0),
        draft: false,
        pay: payAmt > 0 ? [{ id: makeTempId('tmp_pay'), a: payAmt, m: method, d: day(0), r: 'POS' }] : []
      });
      await deductStockForItems(cartSnapshot);
      enqueueOfflineAction(S.WS, 'add_invoice', {
        tempId: tempInvId,
        number: createdNum,
        clientId: dbClientId,
        clientTempId: String(dbClientId || '').startsWith('tmp_') ? dbClientId : '',
        clientName: S.C[clientIdx]?.[0] || walkinName,
        clientWa: S.C[clientIdx]?.[1] || '',
        dueDate: dueStr,
        isDraft: false,
        items: lines,
        initPayment: payAmt > 0 ? { amount: payAmt, method, ref: 'POS', paidAt: day(0) } : null
      });
      S.posCart = [];
      return;
    }

    const inv = ok(
      await S.db.from('invoices')
        .insert({ workspace_id: S.WS, client_id: dbClientId, number: createdNum, due_date: dueStr })
        .select()
        .single()
    );
    const r = await S.db.from('invoice_items').insert(lines.map(l => ({ workspace_id: S.WS, invoice_id: inv.id, ...l })));
    if (r.error) {
      await S.db.from('invoices').delete().eq('id', inv.id);
      throw r.error;
    }
    ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', inv.id));
    if (payAmt > 0) {
      ok(await S.db.from('payments').insert({
        workspace_id: S.WS,
        invoice_id: inv.id,
        amount: payAmt,
        method,
        reference: 'POS',
        paid_at: day(0)
      }));
    }
    await deductStockForItems(cartSnapshot);
    S.posCart = [];
  }, offlineMode
    ? tr('تم تسجيل البيع بدون إنترنت وسيُزامَن تلقائيًا ✓', 'Vente enregistrée hors ligne (sync auto) ✓', 'Sale saved offline (auto-sync ready) ✓')
    : pmode === 'credit'
      ? tr('تم تسجيل الفاتورة الآجلة ✓', 'Facture à crédit enregistrée ✓', 'Credit invoice saved ✓')
      : tr('تم إتمام البيع وإصدار الإيصال ✓', 'Vente validée et reçu créé ✓', 'Sale completed & receipt issued ✓')).then(() => {
    if (createdNum && window.show) setTimeout(() => window.show(createdNum), 180);
  });
}

export function copyPayCardText() {
  const shareTxt = [
    tr(`حسابات الدفع لـ ${S.BIZ}:`, `Comptes de paiement — ${S.BIZ} :`, `Payment accounts — ${S.BIZ}:`),
    ...payLines(),
    tr('يرجى إرسال رقم العملية بعد التحويل للتأكيد السريع. شكرًا لتعاملكم معنا!', 'Merci d’envoyer la référence après le transfert. Merci pour votre confiance !', 'Please send the transfer reference after payment. Thank you!')
  ].join('\n');
  navigator.clipboard.writeText(shareTxt)
    .then(() => toast(tr('تم نسخ حسابات الدفع ✓', 'Comptes copiés ✓', 'Accounts copied ✓')))
    .catch(() => toast(tr('تعذر النسخ', 'Copie impossible', 'Copy failed')));
}

/* --- 2. Digital Payment Card (Bankily / Sedad / Masrvi) --- */
export function paymentCardModal() {
  const bi = getBrandIdentity();
  const accounts = [
    ['Bankily', S.BZ.bankily],
    ['Sedad', S.BZ.sedad],
    ['Masrvi', S.BZ.masrvi],
    [tr('الهاتف', 'Téléphone', 'Phone'), S.BZ.phone]
  ].filter(([, v]) => v);

  const shareTxt = [
    tr(`حسابات الدفع لـ ${S.BIZ}:`, `Comptes de paiement — ${S.BIZ} :`, `Payment accounts — ${S.BIZ}:`),
    ...payLines(),
    tr('يرجى إرسال رقم العملية بعد التحويل للتأكيد السريع. شكرًا لتعاملكم معنا!', 'Merci d’envoyer la référence après le transfert. Merci pour votre confiance !', 'Please send the transfer reference after payment. Thank you!')
  ].join('\n');

  open_(`
    <div class="row-start" style="gap:10px;margin-bottom:10px">
      <span class="set-ico acc">${ico('card', 20)}</span>
      <div>
        <h2 style="margin:0">${t('pay_card')}</h2>
        <div class="mut">${tr('شارك حسابات Bankily وSedad وMasrvi بضغطة واحدة', 'Partagez vos comptes Bankily, Sedad et Masrvi en un clic', 'Share Bankily, Sedad & Masrvi numbers in one tap')}</div>
      </div>
    </div>

    <div class="pay-card-3d" style="background:${esc(bi.primaryColor)};border-bottom:5px solid ${esc(bi.accentColor)}">
      <div class="row" style="gap:10px">
        <div class="row-start" style="gap:10px;min-width:0;flex:1">
          ${bi.effectiveLogo ? `<span class="acct-avatar-box has-img" style="width:44px;height:44px;border-radius:12px;--av-ring:${esc(bi.accentColor)}"><img src="${bi.effectiveLogo}" alt="${esc(S.BIZ)}" class="acct-avatar-img ${bi.avatarFit === 'cover' ? 'fit-cover' : 'fit-contain'}"></span>` : ''}
          <div style="min-width:0">
            <strong style="font-size:20px;color:#fff;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(S.BIZ)}</strong>
            <div style="color:#cfe2e6;font-size:12.5px">${esc(bi.slogan || S.BZ.address || tr('موريتانيا · حسابات التحويل الرسمية', 'Mauritanie · Comptes de transfert officiels', 'Mauritania · Official transfer accounts'))}</div>
          </div>
        </div>
        <span class="chip-gold"></span>
      </div>

      ${accounts.length
        ? `<div class="pay-card-nums">
            ${accounts.map(([lbl, num]) => `
              <button type="button" class="pay-num-row" onclick="navigator.clipboard.writeText('${esc(num)}');toast('${esc(tr(`تم نسخ رقم ${lbl}`, `Numéro ${lbl} copié`, `${lbl} number copied`))}')">
                <span>${esc(lbl)}</span>
                <strong dir="ltr">${esc(num)}</strong>
              </button>
            `).join('')}
          </div>`
        : `<p style="color:#cfe2e6;margin:18px 0">${tr('لم تُضف أرقام Bankily أو Sedad بعد.', 'Aucun compte Bankily ou Sedad ajouté.', 'No Bankily or Sedad numbers added yet.')}</p>`
      }
    </div>

    <div class="row-start mt-2">
      ${accounts.length
        ? `<button class="p" onclick="copyPayCardText()">${tr('نسخ الكل', 'Tout copier', 'Copy all')}</button>
           <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(shareTxt)}">${tr('مشاركة واتساب', 'Partager WhatsApp', 'Share WhatsApp')}</a>
           <button class="acc" onclick="downloadPayCardPNG()">${tr('تنزيل PNG', 'Télécharger PNG', 'Download PNG')} ${bizTag()}</button>`
        : ''
      }
      <button onclick="bizForm()">${tr('تعديل الحسابات', 'Modifier les comptes', 'Edit accounts')}</button>
    </div>
  `);
}

export async function downloadPayCardPNG() {
  if (!requireStarter(
    tr('تنزيل بطاقة الدفع الرقمية كصورة PNG', 'Télécharger la carte de paiement PNG', 'Download Payment Card PNG'),
    tr('حمّل بطاقة دفع فاخرة بشعارك وأرقام Bankily وSedad وMasrvi لإرسالها في واتساب — متاحة في باقة التاجر (600 أوقية) وPro.', 'Téléchargez votre carte de paiement avec vos comptes Bankily, Sedad et Masrvi — inclus dès Starter (600 MRU).', 'Download a branded payment card with your Bankily, Sedad & Masrvi numbers — included in Starter (600 MRU) & Pro.')
  )) return;

  const bi = getBrandIdentity();
  const p = { dk: bi.primaryColor || '#0B3A46', lt: '#F7F4EE', ac: bi.accentColor || '#F5A623' };
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 680;
  const g = c.getContext('2d');
  const ft = (S.BR && hasBusinessTier()) ? font(S.BR.heading_font) : 'Cairo';
  await document.fonts.load(`700 54px "${ft}"`, S.BIZ);

  const grad = g.createLinearGradient(0, 0, 1080, 680);
  grad.addColorStop(0, p.dk);
  grad.addColorStop(1, '#061f26');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1080, 680);

  g.fillStyle = p.ac;
  g.fillRect(0, 0, 1080, 18);
  g.fillRect(0, 662, 1080, 18);

  const isRtl = document.documentElement.dir === 'rtl';
  g.direction = isRtl ? 'rtl' : 'ltr';
  g.textAlign = isRtl ? 'right' : 'left';
  let x = isRtl ? 1000 : 80;
  if (bi.effectiveLogo) {
    const im = new Image();
    im.src = bi.effectiveLogo;
    try {
      await im.decode();
      g.fillStyle = '#fff';
      if (isRtl) {
        g.fillRect(855, 65, 145, 145);
        if (bi.avatarFit === 'cover') g.drawImage(im, 855, 65, 145, 145);
        else g.drawImage(im, 870, 80, 115, 115);
        x = 825;
      } else {
        g.fillRect(80, 65, 145, 145);
        if (bi.avatarFit === 'cover') g.drawImage(im, 80, 65, 145, 145);
        else g.drawImage(im, 95, 80, 115, 115);
        x = 255;
      }
    } catch (_) {}
  }

  g.fillStyle = '#ffffff';
  g.font = `700 60px "${ft}",Tajawal`;
  g.fillText(S.BIZ, x, 138, 740);
  g.fillStyle = '#cfe2e6';
  g.font = `400 32px "${ft}",Tajawal`;
  g.fillText(bi.slogan || tr('حسابات الدفع والتحويل الرسمية', 'Comptes de paiement officiels', 'Official Payment Accounts'), x, 195, 740);

  const lines = payLines();
  let y = 310;
  for (const line of lines.slice(0, 5)) {
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.fillRect(70, y - 48, 940, 68);
    g.fillStyle = '#ffca63';
    g.font = '700 36px Tajawal';
    g.fillText(line, isRtl ? 980 : 100, y, 880);
    y += 82;
  }

  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = 'rawaj-payment-card.png';
  a.click();
  toast(tr('تم تنزيل بطاقة الدفع الرقمية', 'Carte de paiement téléchargée', 'Payment card downloaded'));
}

/* --- 3. Monthly Revenue Goal Modal --- */
export function goalForm() {
  const cur = getGoal();
  open_(`
    <h2>${tr('هدف المبيعات الشهري 🎯', 'Objectif mensuel 🎯', 'Monthly Sales Goal 🎯')}</h2>
    <p class="mut">${tr('حدد المبلغ الذي تطمح لجمعه هذا الشهر ليتابع رواج تقدمك يوميًا.', 'Définissez votre objectif mensuel pour suivre vos progrès chaque jour.', 'Set your monthly collection target to track progress daily.')}</p>
    <form onsubmit="saveGoal(event)">
      <label>${tr('الهدف الشهري (بالأوقية)', 'Objectif mensuel (MRU)', 'Monthly target (MRU)')}
        <input name="g" type="number" min="0" step="100" value="${cur || 50000}" required>
      </label>
      <div class="row-start mt-1">
        <button type="button" class="sm" onclick="this.form.g.value=30000">30,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=50000">50,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=100000">100,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=250000">250,000</button>
      </div>
      <button class="p mt-2" style="width:100%">${tr('حفظ الهدف', 'Enregistrer l’objectif', 'Save goal')}</button>
    </form>
  `);
}

export function saveGoal(e) {
  e.preventDefault();
  setGoalVal(+e.target.g.value);
  document.getElementById('dlg').close();
  window.render();
  toast(tr('تم تحديث هدف المبيعات الشهري', 'Objectif mensuel mis à jour', 'Monthly goal updated'));
}
