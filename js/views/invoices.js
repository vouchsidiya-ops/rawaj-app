import { S, isPro, hasBusinessTier, clientName, clientWa, paid, rem, st, pn, payLines, get, run, deductStockForItems, restoreStockForItems, getBrandIdentity } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction } from '../offline.js';
import { esc, f, M, L, day, wa, open_, ok, opts, pal, font, logoURL, useFonts, sum, toast, SITE_URL, apiUrl } from '../utils.js';
import { t, tr, statusLabel, payMethodLabel } from '../i18n.js';
import { ico } from '../icons.js';
import { LIMITS, monthlyInvoiceCount, canAddInvoice, requireStarter, showUpgrade, bizTag, hasProTrial, consumeProTrial } from '../plans.js';

export function invHead() {
  const bi = getBrandIdentity();
  const taxMeta = [S.BZ?.nif ? `NIF: ${esc(S.BZ.nif)}` : '', S.BZ?.rc ? `RC: ${esc(S.BZ.rc)}` : ''].filter(Boolean).join(' · ');
  if (!bi.hasCustomIdentity && (!S.BR || !hasBusinessTier())) {
    return `
      <div class="row" style="padding-bottom:10px;border-bottom:2px solid var(--line);margin-bottom:12px">
        <div class="brand">
          <div style="width:40px;height:40px;border-radius:10px;background:#0B3A46;display:flex;align-items:center;justify-content:center;padding:5px">
            <img src="assets/rawaj-mark.png" alt="${esc(t('brand'))}" style="height:28px;width:auto;object-fit:contain">
          </div>
          <div>
            <h1 style="font-size:19px">${esc(S.BIZ)}</h1>
            <div class="mut" style="font-size:11.5px">${t('slogan')}</div>
            ${taxMeta ? `<div class="mut" style="font-size:11px"><bdi dir="ltr">${taxMeta}</bdi></div>` : ''}
          </div>
        </div>
      </div>
    `;
  }
  if (S.BR?.heading_font) useFonts({ heading_font: S.BR.heading_font, body_font: S.BR.heading_font });
  const headingFont = S.BR?.heading_font ? font(S.BR.heading_font) : 'Cairo';
  const fitStyle = bi.avatarFit === 'cover' ? 'object-fit:cover;padding:0' : 'object-fit:contain;padding:4px';
  const logoSrc = bi.effectiveLogo || 'assets/rawaj-mark.png';
  return `
    <div class="invh" style="background:${esc(bi.primaryColor)};color:#FFFFFF;border-bottom:6px solid ${esc(bi.accentColor)}">
      <img alt="${esc(S.BIZ)}" src="${logoSrc}" style="background:${bi.effectiveLogo ? '#FFFFFF' : 'rgba(255,255,255,.12)'};${fitStyle}">
      <div>
        <b style="font-family:'${headingFont}','Cairo','Tajawal',sans-serif">${esc(S.BIZ)}</b>
        <small>${esc(bi.slogan || t('slogan'))}</small>
        ${taxMeta ? `<small style="opacity:.85"><bdi dir="ltr">${taxMeta}</bdi></small>` : ''}
      </div>
    </div>
  `;
}

export async function nextInvoiceNumber() {
  let maxN = Math.max(100, ...S.V.map(v => parseInt(String(v.n || '').replace(/^\D+/, ''), 10) || 0));
  if (!S.DEMO && S.db && !isOfflineNow() && !S.OFFLINE) {
    try {
      const { data } = await S.db.from('invoices').select('number').order('created_at', { ascending: false }).limit(60);
      if (Array.isArray(data)) {
        for (const row of data) {
          const num = parseInt(String(row.number || '').replace(/^\D+/, ''), 10) || 0;
          if (num > maxN) maxN = num;
        }
      }
    } catch (_) {}
  }
  return 'RW-' + (maxN + 1);
}

export function findDuplicateRef(refStr) {
  const norm = String(refStr || '').trim().toLowerCase().replace(/\s+/g, '');
  if (norm.length < 4 || norm === 'pos') return null;
  for (const v of S.V) {
    for (const p of (v.pay || [])) {
      const pr = String(p.r || '').trim().toLowerCase().replace(/\s+/g, '');
      if (pr && pr === norm) return v.n;
    }
  }
  return null;
}

function mroLine(mruAmount) {
  const val = Math.max(0, Number(mruAmount) || 0);
  if (!(val > 0)) return '';
  return `≈ ${(Math.round(val * 10)).toLocaleString('en-US')} ${t('mro_equiv')}`;
}

function matchInvFilter(v, flt) {
  if (flt === 'all') return true;
  const s = st(v);
  if (flt === 'pending') return s === 'unpaid' || s === 'partial' || s === 'draft';
  return s === flt;
}

export function invCard(v) {
  const s = st(v);
  const pAmt = paid(v);
  const rAmt = rem(v);
  const pct = v.t > 0 ? Math.min(100, Math.round((pAmt / v.t) * 100)) : 0;

  let footMeta = '';
  let primaryBtn = '';
  if (v.draft) {
    footMeta = `${t('status_draft')} · <bdi dir="ltr">${v.due}</bdi>`;
    primaryBtn = `<button type="button" class="sm p" onclick="issue('${esc(v.n)}')">${t('btn_issue')}</button>`;
  } else if (rAmt > 0) {
    footMeta = `${t('remaining_lbl')}: <strong class="overdue"><bdi>${f(rAmt)}</bdi></strong> · <bdi dir="ltr">${v.due}</bdi>`;
    primaryBtn = `<button type="button" class="sm acc" onclick="payForm('${esc(v.n)}','partial')">${t('btn_collect')}</button>`;
  } else {
    footMeta = `<span class="paid" style="font-weight:700">${t('status_paid')}</span> · <bdi dir="ltr">${v.due}</bdi>`;
    primaryBtn = `<button type="button" class="sm" onclick="show('${esc(v.n)}')">${t('btn_receipt')}</button>`;
  }

  return `
    <div class="fin-card">
      <div class="fin-row" onclick="show('${esc(v.n)}')">
        <div class="fin-avatar ${s}">${ico(s === 'paid' ? 'check' : 'receipt', 19)}</div>
        <div class="fin-body">
          <strong class="fin-title">${esc(clientName(v.c))}</strong>
          <div class="fin-sub"><bdi dir="ltr">${esc(v.n)}</bdi> · ${esc(pn(v))}</div>
        </div>
        <div class="fin-end">
          <strong class="fin-amt"><bdi>${f(v.t)}</bdi></strong>
          <div style="margin-top:3px"><span class="tag ${s}">${statusLabel(s)}</span></div>
        </div>
      </div>

      ${!v.draft && pAmt > 0 && rAmt > 0 ? `
        <div class="bar-wrap" style="margin:8px 0 0">
          <div class="bar" style="height:5px"><i style="width:${pct}%"></i></div>
          <span class="bar-pct">${pct}%</span>
        </div>
      ` : ''}

      <div class="fin-foot">
        <span class="fin-foot-meta">${footMeta}</span>
        <div class="fin-foot-btns">
          ${primaryBtn}
          <button type="button" class="icon-pill-btn" onclick="show('${esc(v.n)}')" aria-label="${esc(t('btn_more_actions'))}" title="${esc(t('btn_more_actions'))}">${ico('dots', 17)}</button>
        </div>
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
  const counts = {
    all: S.V.length,
    paid: S.V.filter(v => st(v) === 'paid').length,
    overdue: S.V.filter(v => st(v) === 'overdue').length,
    pending: S.V.filter(v => matchInvFilter(v, 'pending')).length
  };

  const q = (S.invSearch || '').trim().toLowerCase();
  const r = sortInvoices(
    S.V
      .filter(v => matchInvFilter(v, S.flt || 'all'))
      .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
  );

  const curSort = S.invSort || 'newest';
  const curFlt = S.flt || 'all';
  const filters = [
    ['all', t('filter_all'), counts.all],
    ['paid', t('filter_paid'), counts.paid],
    ['overdue', t('filter_overdue'), counts.overdue],
    ['pending', t('filter_pending'), counts.pending]
  ];

  return `
    <div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:nowrap">
      <div class="search-box" style="flex:1;margin:0;min-width:0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
        <input type="search" value="${esc(S.invSearch)}" placeholder="${esc(t('search_inv_or_client'))}" aria-label="${esc(t('search_inv_or_client'))}" oninput="searchInv(this.value)">
      </div>
      <select aria-label="${esc(tr('ترتيب', 'Trier', 'Sort'))}" onchange="setInvSort(this.value)" style="width:auto;min-width:108px;max-width:140px;margin:0;background:var(--surface);flex-shrink:0">
        <option value="newest" ${curSort === 'newest' ? 'selected' : ''}>${t('sort_newest')}</option>
        <option value="status" ${curSort === 'status' ? 'selected' : ''}>${t('sort_status')}</option>
        <option value="due_soon" ${curSort === 'due_soon' ? 'selected' : ''}>${t('sort_due_soon')}</option>
        <option value="highest_rem" ${curSort === 'highest_rem' ? 'selected' : ''}>${t('sort_highest_rem')}</option>
        <option value="highest_total" ${curSort === 'highest_total' ? 'selected' : ''}>${t('sort_highest_total')}</option>
      </select>
    </div>

    <div class="filter-bar" style="margin-bottom:12px">
      ${filters.map(([k, lbl, cnt]) => `
        <button type="button" class="filter-pill ${curFlt === k ? 'on' : ''}" onclick="setInvFilter('${k}')">${lbl} (${cnt})</button>
      `).join('')}
    </div>

    <div id="invRes">
      ${r.length ? r.map(invCard).join('') : `<div class="card empty"><b>${t('no_invoices_yet')}</b>${t('no_invoices_hint')}</div>`}
    </div>

    <button type="button" class="fab-acc" onclick="newForm()" aria-label="${esc(t('new_invoice'))}" title="${esc(t('new_invoice'))}">+</button>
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
      .filter(v => matchInvFilter(v, S.flt || 'all'))
      .filter(v => !q || v.n.toLowerCase().includes(q) || clientName(v.c).toLowerCase().includes(q) || pn(v).toLowerCase().includes(q))
  );
  const box = document.getElementById('invRes');
  if (box) box.innerHTML = r.length ? r.map(invCard).join('') : `<div class="card empty"><b>${t('no_invoices_yet')}</b></div>`;
}

export function quickPartialPicker() {
  const openInvs = S.V.filter(v => !v.draft && rem(v) > 0).slice().reverse();
  open_(`
    <h2>${t('btn_partial_pay')}</h2>
    ${openInvs.length
      ? openInvs.map(v => `
          <div class="fin-card" style="padding:11px 13px">
            <div class="fin-row" onclick="payForm('${esc(v.n)}','partial')">
              <div class="fin-body">
                <strong class="fin-title">${esc(clientName(v.c))}</strong>
                <div class="fin-sub">${esc(v.n)} · ${t('remaining_lbl')} <strong class="overdue">${f(rem(v))}</strong></div>
              </div>
              <button class="sm acc" onclick="payForm('${esc(v.n)}','partial')">${t('btn_collect')}</button>
            </div>
          </div>
        `).join('')
      : `<div class="empty" style="padding:18px 8px">
           <b>${t('no_invoices_yet')}</b>
           <button class="acc mt-1" onclick="dlg.close();newForm(0,null,'partial')">+ ${t('new_invoice')}</button>
         </div>`
    }
  `);
}

export function methodPillsHTML(inputId, selected = 'bankily', onChangeExpr = '', fieldName = null) {
  const tiles = [
    { key: 'bankily', label: 'Bankily', img: 'assets/bankily-logo-lockup.jpg' },
    { key: 'sedad', label: 'Sedad', img: 'assets/sedad-logo.jpg' },
    { key: 'masrvi', label: 'Masrvi', img: 'assets/masrvi-logo.jpg' },
    { key: 'cash', label: t('pay_cash'), img: null }
  ];
  const inpName = fieldName || (inputId === 'payMethodVal' || inputId === 'posMethodVal' ? 'm' : 'init_method');
  return `
    <input type="hidden" id="${inputId}" name="${inpName}" value="${selected}">
    <div class="pay-logo-grid" data-for="${inputId}">
      ${tiles.map(item => `
        <button type="button" class="pay-tile ${item.key === selected ? 'on' : ''}" data-method="${item.key}" onclick="pickMethod('${inputId}','${item.key}',this);${onChangeExpr}">
          <span class="pay-check" aria-hidden="true">✓</span>
          ${item.img ? `
            <div class="pay-logo-box">
              <img src="${item.img}" alt="${esc(item.label)}">
            </div>
          ` : `
            <div class="pay-cash-ico" aria-hidden="true">
              ${ico('banknote', 28)}
            </div>
          `}
          <span class="pay-tile-lbl">${esc(item.label)}</span>
        </button>
      `).join('')}
    </div>
  `;
}

export function pickMethod(inputId, val, btn) {
  const inp = document.getElementById(inputId);
  if (inp) inp.value = val;
  const wrap = btn?.closest('.pay-logo-grid, .method-pills');
  if (wrap) wrap.querySelectorAll('button').forEach(b => b.classList.remove('on'));
  if (btn) btn.classList.add('on');
}

export function editDraft(n) {
  const v = get(n);
  if (!v || !v.draft) return;
  const items = (v.items && v.items.length)
    ? v.items.map(it => {
        const idx = S.P.findIndex(p => p.id === it.service_id);
        return {
          serviceIdx: idx >= 0 ? idx : '__custom__',
          desc: it.description,
          qty: 1,
          price: it.unit_price
        };
      })
    : [{ serviceIdx: v.p >= 0 && S.P[v.p] ? v.p : '__custom__', desc: pn(v), qty: 1, price: v.t }];
  newForm(Math.max(0, v.c), items, 'draft', n);
}

export function newForm(preClientIdx = 0, preItems = null, preStatus = 'unpaid', editNum = '') {
  if (!editNum && !canAddInvoice()) {
    return showUpgrade(
      tr(`وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فاتورة)`, `Limite mensuelle atteinte (${LIMITS.invoicesPerMonth} factures)`, `Monthly limit reached (${LIMITS.invoicesPerMonth} invoices)`),
      tr(`الباقة الأساسية تسمح بـ ${LIMITS.invoicesPerMonth} فاتورة شهريًا. ارتقِ إلى الباقة الاحترافية لإصدار فواتير غير محدودة!`, `Le plan Basic inclut ${LIMITS.invoicesPerMonth} factures/mois. Passez à Pro pour facturer sans limite !`, `Basic includes ${LIMITS.invoicesPerMonth} invoices/month. Upgrade to Pro for unlimited invoices!`)
    );
  }

  const dlg = document.getElementById('dlg');
  if (dlg?.open) dlg.close();

  const safeClient = S.C.length
    ? Math.max(0, Math.min(S.C.length - 1, Number(preClientIdx) || 0))
    : '__new__';

  S.newInvCfg = {
    preClientIdx: safeClient,
    preItems,
    preStatus: preStatus || 'unpaid',
    editNum: editNum || ''
  };
  if (S.tab !== 9) S.prevTab = S.tab;
  window.go(9);
}

function buildSvcOptionsHTML() {
  return [
    ...S.P.map((p, i) => `<option value="${i}">${esc(p.name)} — ${f(p.price)}</option>`),
    `<option value="__custom__">${esc(t('custom_item_opt'))}</option>`
  ].join('');
}

export function newInvoiceView() {
  const cfg = S.newInvCfg || { preClientIdx: S.C.length ? 0 : '__new__', preItems: null, preStatus: 'unpaid', editNum: '' };
  const editNum = cfg.editNum || '';
  const editInv = editNum ? get(editNum) : null;
  const hasClients = S.C.length > 0;
  const preClientVal = (cfg.preClientIdx === '__new__' || !hasClients)
    ? '__new__'
    : String(Math.max(0, Math.min(S.C.length - 1, Number(cfg.preClientIdx) || 0)));

  const initialItems = cfg.preItems && cfg.preItems.length
    ? cfg.preItems
    : S.P.length
      ? [{ serviceIdx: 0, desc: S.P[0].name, qty: 1, price: S.P[0].price || '' }]
      : [{ serviceIdx: '__custom__', desc: '', qty: 1, price: '' }];

  const svcOptions = buildSvcOptionsHTML();
  const uiMode = cfg.preStatus === 'draft' ? 'unpaid' : (cfg.preStatus || 'unpaid');
  const openAdv = uiMode === 'partial' || uiMode === 'paid';
  const initTotal = initialItems.reduce((a, it) => a + (Math.max(1, Number(it.qty || 1)) * Math.max(0, Number(it.price || 0))), 0);

  const clientOptions = [
    ...S.C.map((c, i) => `<option value="${i}" ${preClientVal === String(i) ? 'selected' : ''}>${esc(c[0])}${c[1] ? ' · ' + esc(c[1]) : ''}</option>`),
    `<option value="__new__" ${preClientVal === '__new__' ? 'selected' : ''}>${esc(t('quick_client_opt'))}</option>`
  ].join('');

  return `
    <form onsubmit="addInv(event)" id="newInvForm">
      <input type="hidden" name="edit_num" value="${esc(editNum)}">
      <input type="hidden" name="inv_mode" id="invModeVal" value="${esc(cfg.preStatus || 'unpaid')}">
      <input type="hidden" name="send_wa" id="invSendWaVal" value="1">

      <div class="new-inv-card">
        <div class="new-inv-sec-title">
          <span class="row-start" style="gap:7px"><span class="step-badge">1</span>${t('client_name_lbl')}</span>
          ${hasClients ? `<button type="button" class="sm" style="min-height:30px;padding:2px 10px" onclick="const s=document.getElementById('invClientSel');if(s){s.value='__new__';toggleQuickClient(s);}">+ ${t('new_client')}</button>` : ''}
        </div>
        <select name="c" id="invClientSel" onchange="toggleQuickClient(this)" style="width:100%;margin-bottom:${preClientVal === '__new__' ? '8px' : '14px'}">
          ${clientOptions}
        </select>

        <div id="quickClientBox" ${preClientVal === '__new__' ? '' : 'hidden'} style="background:var(--surface-2);border:1px solid var(--line);border-radius:12px;padding:10px;margin-bottom:14px">
          <input name="qc_name" id="qcNameInp" placeholder="${esc(t('quick_client_name_ph'))}" style="width:100%;margin-bottom:8px" ${preClientVal === '__new__' ? 'required' : ''}>
          <input name="qc_phone" id="qcPhoneInp" inputmode="tel" dir="ltr" placeholder="${esc(t('quick_client_phone_ph'))}" style="width:100%">
        </div>

        <div class="new-inv-sec-title">
          <span class="row-start" style="gap:7px"><span class="step-badge">2</span>${t('product_lbl')}</span>
          <button type="button" class="sm" style="min-height:30px;padding:2px 10px" onclick="addInvLine()">${t('add_item_btn')}</button>
        </div>

        <div class="inv-items-list" id="invLines">
          ${initialItems.map((it, idx) => renderInvLine(idx, svcOptions, it.serviceIdx, it.desc, it.qty || 1, it.price, initialItems.length > 1)).join('')}
        </div>
      </div>

      <div class="total-summary-card">
        <div>
          <span style="display:block">${t('total_lbl')}</span>
          <small id="invTotalMro" class="mro-hint" style="margin:2px 0 0">${mroLine(initTotal)}</small>
        </div>
        <strong id="invTotalDisplay"><bdi>${f(initTotal)}</bdi></strong>
      </div>

      <div class="new-inv-card">
        <div class="new-inv-sec-title">
          <span class="row-start" style="gap:7px"><span class="step-badge">3</span>${t('payment_method_lbl')}</span>
        </div>
        ${methodPillsHTML('initMethodVal', 'bankily')}

        ${!editNum ? `
          <div style="margin-top:12px">
            <div class="mut" style="font-weight:700;margin-bottom:6px">${t('payment_state_lbl')}</div>
            <div class="seg-tabs seg-3" id="invModeTabs">
              <button type="button" class="${uiMode === 'paid' ? 'on' : ''}" onclick="setInvMode('paid',this)">${t('pay_state_paid')}</button>
              <button type="button" class="${uiMode === 'partial' ? 'on' : ''}" onclick="setInvMode('partial',this)">${t('pay_state_partial')}</button>
              <button type="button" class="${uiMode === 'unpaid' ? 'on' : ''}" onclick="setInvMode('unpaid',this)">${t('pay_state_unpaid')}</button>
            </div>
          </div>

          <div id="invInitPayBox" style="margin-top:10px" ${uiMode === 'partial' || uiMode === 'paid' ? '' : 'hidden'}>
            <div id="invPartialAmtWrap" ${uiMode === 'partial' ? '' : 'hidden'}>
              <label style="margin-top:0">${t('paid_now_lbl')}
                <input id="initPayAmt" name="init_pay" type="number" min="0.01" step="0.01" placeholder="${esc(t('paid_now_lbl'))}" oninput="recalcInvTotal()">
              </label>
              <div class="row-start" style="margin:6px 0">
                <button type="button" class="sm" onclick="setInitPct(0.25)">25%</button>
                <button type="button" class="sm" onclick="setInitPct(0.5)">50%</button>
                <button type="button" class="sm" onclick="setInitPct(0.75)">75%</button>
              </div>
              <p id="initPayRemHint" class="mut" style="margin:4px 0 8px"></p>
            </div>
            <input name="init_ref" placeholder="${esc(t('pay_ref_placeholder'))}" style="width:100%">
          </div>
        ` : ''}

        <details class="extra-opts mt-2" ${openAdv ? 'open' : ''}>
          <summary>${t('advanced_inv_opts')}</summary>
          <div class="grid" style="margin-top:10px">
            <label style="margin:0">${t('discount_lbl')}
              <input id="invDiscPct" name="disc" type="number" min="0" max="90" step="1" value="0" ${hasBusinessTier() ? 'oninput="recalcInvTotal()"' : `readonly onclick="requireStarter('${esc(tr('الخصومات على الفواتير', 'Remises sur factures', 'Invoice discounts'))}','${esc(tr('أضف نسب خصم فورية في باقة التاجر (600 أوقية) أو Pro.', 'Ajoutez des remises instantanées dès Starter (600 MRU).', 'Add instant discounts starting from Starter (600 MRU).'))}')"`}>
            </label>
            <label style="margin:0">${t('due_date_lbl')}
              <input name="due" type="date" value="${editInv ? editInv.due : day(7)}" required>
            </label>
          </div>
          ${!editNum ? `<button type="button" class="sm mt-2" style="width:100%" onclick="saveAsDraft()">${t('btn_save_draft')}</button>` : ''}
        </details>
      </div>

      <div id="invDupWarn" class="mro-warn" hidden style="margin-bottom:10px"></div>

      <button type="submit" id="invSubmitBtn" class="btn-wa-big" onclick="const w=document.getElementById('invSendWaVal');if(w)w.value='1'">
        ${ico('whatsapp', 20)}
        <span>${editNum ? t('btn_save_only') : t('btn_save_wa')}</span>
      </button>

      ${!editNum ? `
        <button type="button" class="sm mt-1" style="width:100%;margin-top:8px;background:var(--surface)" onclick="saveOnlyInv()">${t('btn_save_only')}</button>
      ` : ''}
    </form>
  `;
}

export function toggleQuickClient(sel) {
  const isNew = sel?.value === '__new__';
  const box = document.getElementById('quickClientBox');
  const nameIn = document.getElementById('qcNameInp');
  if (box) box.hidden = !isNew;
  if (sel) sel.style.marginBottom = isNew ? '8px' : '14px';
  if (nameIn) {
    nameIn.required = isNew;
    if (isNew) nameIn.focus();
  }
}

export function saveOnlyInv() {
  const sw = document.getElementById('invSendWaVal');
  if (sw) sw.value = '0';
  const form = document.getElementById('newInvForm');
  if (form) form.requestSubmit();
}

export function saveAsDraft() {
  const sw = document.getElementById('invSendWaVal');
  if (sw) sw.value = '0';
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
  const disc = hasBusinessTier() ? Math.min(90, Math.max(0, Number(document.getElementById('invDiscPct')?.value || 0))) : 0;
  return Math.round(sub * (1 - disc / 100) * 100) / 100;
}

function renderInvLine(idx, svcOptions, selIdx = 0, desc = '', qty = 1, price = '', showDel = false) {
  const isCustom = selIdx === '__custom__' || !S.P[selIdx];
  const selVal = isCustom ? '__custom__' : String(selIdx);
  const selHtml = svcOptions.replace(`value="${selVal}"`, `value="${selVal}" selected`);
  return `
    <div class="inv-line-card" data-line>
      <div class="row" style="gap:6px;flex-wrap:nowrap">
        <select onchange="pickInvSvc(this)" style="flex:1;min-width:0">
          ${selHtml}
        </select>
        ${showDel ? `<button type="button" class="sm danger" onclick="removeInvLine(this)" title="${esc(t('btn_delete'))}">✕</button>` : ''}
      </div>
      <input name="desc_${idx}" class="line-custom-desc" type="text" placeholder="${esc(t('custom_item_ph'))}" value="${esc(desc)}" style="width:100%;margin-top:6px" ${isCustom ? 'required' : 'hidden'}>
      <div class="inv-line-nums">
        <label style="margin:0;flex:1.4">
          <span class="mut" style="font-size:12px">${t('price_lbl')} (${t('currency')})</span>
          <input name="price_${idx}" type="number" min="1" step="0.01" placeholder="${esc(t('price_lbl'))}" value="${price}" oninput="recalcInvTotal()" required>
        </label>
        <label style="margin:0;flex:0.85">
          <span class="mut" style="font-size:12px">${t('qty_lbl')}</span>
          <div class="qty-box">
            <button type="button" class="sm" onclick="stepLineQty(this,-1)">−</button>
            <input name="qty_${idx}" type="number" min="1" step="1" value="${qty}" oninput="recalcInvTotal()" required>
            <button type="button" class="sm" onclick="stepLineQty(this,1)">+</button>
          </div>
        </label>
      </div>
      <span class="mro-hint line-mro-hint">${mroLine(Number(price || 0) * Number(qty || 1))}</span>
      <div class="mro-warn line-mro-warn" hidden>${t('mro_warn_10x')}</div>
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
  const box = document.getElementById('invLines');
  if (!box) return;
  if (!hasBusinessTier() && box.children.length >= LIMITS.itemsPerInvoice) {
    return showUpgrade(tr('بنود غير محدودة', 'Articles illimités', 'Unlimited items'), tr('اشترك في باقة التاجر (600 أوقية) أو Pro لإضافة بنود غير محدودة.', 'Passez à Starter (600 MRU) ou Pro pour des articles illimités.', 'Upgrade to Starter (600 MRU) or Pro for unlimited items.'), null, 'starter');
  }
  const idx = box.children.length + Date.now();
  const svcOptions = buildSvcOptionsHTML();
  const defIdx = S.P.length ? 0 : '__custom__';
  const defName = S.P.length ? S.P[0].name : '';
  const defPrice = S.P.length ? (S.P[0].price || '') : '';
  box.insertAdjacentHTML('beforeend', renderInvLine(idx, svcOptions, defIdx, defName, 1, defPrice, true));
  recalcInvTotal();
}

export function removeInvLine(btn) {
  const box = document.getElementById('invLines');
  if (box.children.length <= 1) return toast(tr('يجب أن تحتوي الفاتورة على بند واحد على الأقل', 'La facture doit contenir au moins un article', 'Invoice must contain at least one item'));
  btn.closest('[data-line]').remove();
  recalcInvTotal();
}

export function pickInvSvc(sel) {
  const row = sel.closest('[data-line]');
  if (!row) return;
  const descIn = row.querySelector('input[name^="desc_"]');
  const priceIn = row.querySelector('input[name^="price_"]');
  if (sel.value === '__custom__') {
    if (descIn) {
      descIn.hidden = false;
      descIn.required = true;
      descIn.value = '';
      descIn.focus();
    }
    if (priceIn) priceIn.value = '';
    recalcInvTotal();
    return;
  }
  const svc = S.P[+sel.value];
  if (!svc) return;
  if (descIn) {
    descIn.hidden = true;
    descIn.required = false;
    descIn.value = svc.name;
  }
  if (priceIn) priceIn.value = svc.price || '';
  recalcInvTotal();
}

export function recalcInvTotal() {
  const box = document.getElementById('invLines');
  if (box) {
    box.querySelectorAll('[data-line]').forEach(row => {
      const selVal = row.querySelector('select')?.value;
      const qty = Math.max(1, Number(row.querySelector('input[name^="qty_"]')?.value || 1));
      const unit = Math.max(0, Number(row.querySelector('input[name^="price_"]')?.value || 0));
      const hintEl = row.querySelector('.line-mro-hint');
      const warnEl = row.querySelector('.line-mro-warn');
      if (hintEl) hintEl.textContent = mroLine(qty * unit);
      if (warnEl) {
        const svc = selVal !== '__custom__' ? S.P[+selVal] : null;
        const catPrice = Number(svc?.price || 0);
        const looks10x = catPrice >= 50 && unit >= catPrice * 8 && unit <= catPrice * 12;
        warnEl.hidden = !looks10x;
      }
    });
  }

  const tot = getInvBuilderTotal();
  const disp = document.getElementById('invTotalDisplay');
  const mroDisp = document.getElementById('invTotalMro');
  if (disp) disp.innerHTML = `<bdi>${f(tot)}</bdi>`;
  if (mroDisp) mroDisp.textContent = mroLine(tot);

  const mode = document.getElementById('invModeVal')?.value;
  const amtIn = document.getElementById('initPayAmt');
  const hint = document.getElementById('initPayRemHint');
  if (amtIn && tot > 0) amtIn.max = String(tot);
  if (hint && mode === 'partial') {
    const val = Math.max(0, Number(amtIn?.value || 0));
    const left = Math.max(0, tot - val);
    hint.innerHTML = val > 0
      ? `${t('paid_lbl')}: <strong class="paid">${f(val)}</strong> · ${t('remaining_lbl')}: <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>`
      : `${t('total_lbl')}: ${f(tot)}`;
  }
}

export function addInv(e) {
  e.preventDefault();
  const form = e.target;
  const editNum = form.edit_num?.value || '';
  if (!editNum && !canAddInvoice()) {
    return showUpgrade(
      tr(`وصلت للحد الشهري (${LIMITS.invoicesPerMonth} فاتورة)`, `Limite atteinte (${LIMITS.invoicesPerMonth} factures)`, `Monthly limit reached (${LIMITS.invoicesPerMonth} invoices)`),
      tr('اشترك في باقة التاجر (600 أوقية/شهر) أو Pro لإصدار فواتير غير محدودة.', 'Passez à Starter (600 MRU/mois) ou Pro pour facturer sans limite.', 'Upgrade to Starter (600 MRU/mo) or Pro for unlimited invoices.'),
      null,
      'starter'
    );
  }

  const rawClient = form.c.value;
  const isQuickClient = rawClient === '__new__';
  const qcName = (form.qc_name?.value || '').trim();
  let qcPhone = (form.qc_phone?.value || '').replace(/\D/g, '');
  if (qcPhone.length === 8) qcPhone = '222' + qcPhone;
  if (isQuickClient && !qcName) return toast(tr('اكتب اسم الزبون أولًا', 'Entrez le nom du client d’abord', 'Enter the client name first'));

  const dueDate = form.due?.value || day(7);
  const mode = editNum ? 'draft' : (form.inv_mode?.value || 'unpaid');
  const initMethod = form.init_method?.value || 'bankily';
  const initRef = (form.init_ref?.value || '').trim();
  const sendWa = !editNum && mode !== 'draft' && (form.send_wa?.value === '1');
  const disc = hasBusinessTier() ? Math.min(90, Math.max(0, Number(form.disc?.value || 0))) : 0;

  if (initRef) {
    const dupInvNum = findDuplicateRef(initRef);
    const warnBox = document.getElementById('invDupWarn');
    if (dupInvNum && form.dataset.dupConfirmed !== initRef) {
      form.dataset.dupConfirmed = initRef;
      if (warnBox) {
        warnBox.textContent = `${t('dup_ref_warn')} (${dupInvNum})`;
        warnBox.hidden = false;
      }
      return toast(`${t('dup_ref_warn')} (${dupInvNum})`);
    }
    if (warnBox) warnBox.hidden = true;
  }

  const lines = [...document.querySelectorAll('#invLines [data-line]')].map(row => {
    const selVal = row.querySelector('select').value;
    const isCustom = selVal === '__custom__';
    const svcIdx = isCustom ? -1 : +selVal;
    const baseDesc = (row.querySelector('input[name^="desc_"]')?.value || (!isCustom ? S.P[svcIdx]?.name : '') || tr('منتج', 'Produit', 'Product')).trim();
    const qty = Math.max(1, Number(row.querySelector('input[name^="qty_"]')?.value || 1));
    const unit = +row.querySelector('input[name^="price_"]').value;
    const lineFinal = Math.round(qty * unit * (1 - disc / 100) * 100) / 100;
    const desc = `${baseDesc}${qty > 1 ? ` (×${qty})` : ''}${disc > 0 ? ` — ${t('discount_lbl')} ${disc}%` : ''}`;
    return { svcIdx, baseDesc, unit, desc, qty, price: lineFinal };
  }).filter(x => x.price > 0 && x.desc);

  if (!lines.length) return toast(tr('أضف بندًا واحدًا بمبلغ صحيح على الأقل', 'Ajoutez au moins un article valide', 'Add at least one valid item'));

  const total = Math.round(lines.reduce((a, b) => a + b.price, 0) * 100) / 100;
  let initPay = 0;
  if (mode === 'partial') {
    initPay = +form.init_pay.value;
    if (!(initPay > 0) || initPay > total) {
      return toast(tr(`أدخل مبلغ دفعة جزئية بين 1 و ${total}`, `Entrez un acompte entre 1 et ${total}`, `Enter a partial amount between 1 and ${total}`));
    }
  } else if (mode === 'paid') {
    initPay = total;
  }

  let createdInvNum = editNum;
  let finalClientIdx = isQuickClient ? -1 : +rawClient;
  let waTargetPhone = isQuickClient ? qcPhone : clientWa(finalClientIdx);
  let waTargetName = isQuickClient ? qcName : clientName(finalClientIdx);
  let savedOk = false;

  const offlineNew = !S.DEMO && !editNum && (isOfflineNow() || S.OFFLINE);

  const openWaAfterSave = () => {
    if (!savedOk || !sendWa || !createdInvNum) return;
    const chosenMethodLbl = payMethodLabel(initMethod);
    const chosenAcc = S.BZ?.[initMethod] ? ` (${S.BZ[initMethod]})` : '';
    const msg = [
      tr(`السلام عليكم ${waTargetName}،`, `Bonjour ${waTargetName},`, `Hello ${waTargetName},`),
      tr(`فاتورة ${S.BIZ} رقم ${createdInvNum}`, `Facture ${S.BIZ} n° ${createdInvNum}`, `${S.BIZ} Invoice #${createdInvNum}`),
      ...lines.map(l => `• ${l.desc}: ${f(l.price)}`),
      `${t('total_lbl')}: ${f(total)}`,
      ...(initPay > 0 ? [`${t('paid_lbl')}: ${f(initPay)}`, `${t('remaining_lbl')}: ${f(Math.max(0, total - initPay))}`] : []),
      `${t('payment_method_lbl')}: ${chosenMethodLbl}${chosenAcc}`,
      `${t('due_lbl')}: ${dueDate}`,
      ...payLines(),
      ...(!hasBusinessTier() ? ['', tr(`— أُصدرت عبر منصة رواج: ${SITE_URL}`, `— Émis via Rawaj : ${SITE_URL}`, `— Issued via Rawaj: ${SITE_URL}`)] : [])
    ].join('\n');
    const url = waTargetPhone ? wa(waTargetPhone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    const remAfter = Math.max(0, total - initPay);
    open_(`
      <div style="text-align:center;padding:4px 0 6px">
        <div style="width:52px;height:52px;border-radius:50%;background:var(--ok-bg);color:var(--ok);display:inline-flex;align-items:center;justify-content:center;font-size:26px;font-weight:900;margin-bottom:8px">✓</div>
        <h2 style="margin:0 0 4px">${tr(`تم حفظ الفاتورة ${esc(createdInvNum)}`, `Facture ${esc(createdInvNum)} enregistrée`, `Invoice ${esc(createdInvNum)} saved`)}</h2>
        <p class="mut" style="margin:0;font-size:13.5px">${esc(waTargetName)} · <strong><bdi>${f(total)}</bdi></strong>${initPay > 0 ? ` · ${t('remaining_lbl')}: <bdi>${f(remAfter)}</bdi>` : ''}</p>
      </div>
      <a class="btn acc mt-2" style="width:100%;justify-content:center;min-height:48px;font-size:15px" target="_blank" rel="noopener" href="${esc(url)}" onclick="setTimeout(()=>dlg.close(),180)">
        ${ico('whatsapp', 19)}
        <span>${tr('إرسال الفاتورة عبر واتساب الآن', 'Envoyer sur WhatsApp maintenant', 'Send Invoice on WhatsApp Now')}</span>
      </a>
      <div class="grid mt-1" style="margin-top:8px">
        <button type="button" class="sm" onclick="show('${esc(createdInvNum)}')">${t('btn_preview')}</button>
        <button type="button" class="sm" onclick="dlg.close()">${t('btn_close')}</button>
      </div>
    `);
  };

  run(async () => {
    // Auto-create quick client if user chose "+ زبون جديد سريع"
    let dbClientId = !isQuickClient ? S.C[finalClientIdx]?.[4] : null;
    if (isQuickClient) {
      if (S.DEMO) {
        const cid = 'c-' + Date.now();
        S.C.push([qcName, qcPhone, '', '', cid]);
        finalClientIdx = S.C.length - 1;
        dbClientId = cid;
      } else if (isOfflineNow() || S.OFFLINE) {
        const cid = makeTempId('tmp_c');
        S.C.push([qcName, qcPhone || '', '', '', cid]);
        finalClientIdx = S.C.length - 1;
        dbClientId = cid;
        enqueueOfflineAction(S.WS, 'add_client', { tempId: cid, name: qcName, whatsapp: qcPhone || '', business: '', notes: '' });
      } else {
        const insertedC = ok(
          await S.db.from('clients')
            .insert({ workspace_id: S.WS, name: qcName, whatsapp: qcPhone || '', business: '', notes: '' })
            .select('id')
            .single()
        );
        dbClientId = insertedC.id;
        S.C.push([qcName, qcPhone || '', '', '', dbClientId]);
        finalClientIdx = S.C.length - 1;
      }
    }

    // Helper for Supabase invoice_items insert (handles nullable or NOT NULL service_id safely)
    const insertDbItems = async (invoiceId) => {
      const makeRows = (resolvedIds) => lines.map((l, idx) => ({
        workspace_id: S.WS,
        invoice_id: invoiceId,
        service_id: l.svcIdx >= 0 && S.P[l.svcIdx] ? S.P[l.svcIdx].id : (resolvedIds[idx] ?? null),
        description: l.desc,
        unit_price: l.price
      }));
      let res = await S.db.from('invoice_items').insert(makeRows({}));
      if (res.error && lines.some(l => l.svcIdx < 0)) {
        const resolved = {};
        for (let idx = 0; idx < lines.length; idx++) {
          const l = lines[idx];
          if (l.svcIdx < 0) {
            const ins = ok(
              await S.db.from('services_or_pages')
                .insert({ workspace_id: S.WS, name: l.baseDesc, default_price: l.unit, category: 'عام' })
                .select('id')
                .single()
            );
            resolved[idx] = ins.id;
          }
        }
        res = await S.db.from('invoice_items').insert(makeRows(resolved));
      }
      return res;
    };

    // Editing an existing draft invoice
    if (editNum) {
      const v = get(editNum);
      if (!v) return;
      if (S.DEMO) {
        v.c = finalClientIdx;
        v.due = dueDate;
        v.p = lines[0].svcIdx;
        v.desc = lines[0].desc;
        v.t = total;
        v.items = lines.map((l, idx) => ({
          id: 'i-' + Date.now() + '-' + idx,
          service_id: l.svcIdx >= 0 && S.P[l.svcIdx] ? S.P[l.svcIdx].id : null,
          description: l.desc,
          unit_price: l.price
        }));
        S.tab = 1;
        savedOk = true;
        return;
      }
      if (isOfflineNow() || S.OFFLINE) {
        throw new Error(tr('تعديل مسودة محفوظة يتطلب اتصالًا بالإنترنت — يمكنك إنشاء فاتورة جديدة بدون إنترنت.', 'La modification d’un brouillon nécessite Internet — vous pouvez créer une nouvelle facture hors ligne.', 'Editing an existing draft requires internet — you can create a new invoice offline.'));
      }
      ok(await S.db.from('invoices').update({ client_id: dbClientId, due_date: dueDate }).eq('id', v.id));
      ok(await S.db.from('invoice_items').delete().eq('invoice_id', v.id));
      ok(await insertDbItems(v.id));
      S.tab = 1;
      savedOk = true;
      return;
    }

    createdInvNum = await nextInvoiceNumber();

    if (S.DEMO) {
      const initialPayments = initPay > 0
        ? [{ id: 'pay-' + Date.now(), a: initPay, m: initMethod, d: day(0), r: initRef }]
        : [];
      const newItems = lines.map((l, idx) => ({
        id: 'i-' + Date.now() + '-' + idx,
        service_id: l.svcIdx >= 0 && S.P[l.svcIdx] ? S.P[l.svcIdx].id : null,
        description: l.desc,
        qty: l.qty || 1,
        unit_price: l.price
      }));
      S.V.push({
        id: 'v-' + Date.now(),
        n: createdInvNum,
        c: finalClientIdx,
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
      S.newInvCfg = null;
      savedOk = true;
      return;
    }

    if (isOfflineNow() || S.OFFLINE) {
      const tempInvId = makeTempId('tmp_v');
      const initialPayments = initPay > 0
        ? [{ id: makeTempId('tmp_pay'), a: initPay, m: initMethod, d: day(0), r: initRef }]
        : [];
      const newItems = lines.map((l, idx) => ({
        id: makeTempId('tmp_i') + idx,
        service_id: l.svcIdx >= 0 && S.P[l.svcIdx] ? S.P[l.svcIdx].id : null,
        description: l.desc,
        qty: l.qty || 1,
        unit_price: l.price
      }));
      S.V.push({
        id: tempInvId,
        n: createdInvNum,
        c: finalClientIdx,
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
      enqueueOfflineAction(S.WS, 'add_invoice', {
        tempId: tempInvId,
        number: createdInvNum,
        clientId: dbClientId,
        clientTempId: String(dbClientId || '').startsWith('tmp_') ? dbClientId : '',
        clientName: waTargetName,
        clientWa: waTargetPhone,
        dueDate,
        isDraft: mode === 'draft',
        items: newItems.map(it => ({ service_id: it.service_id, description: it.description, unit_price: it.unit_price })),
        initPayment: initPay > 0 ? { amount: initPay, method: initMethod, ref: initRef, paidAt: day(0) } : null
      });
      S.tab = 1;
      S.flt = 'all';
      S.newInvCfg = null;
      savedOk = true;
      return;
    }

    const inv = ok(
      await S.db.from('invoices')
        .insert({ workspace_id: S.WS, client_id: dbClientId, number: createdInvNum, due_date: dueDate })
        .select()
        .single()
    );

    const r = await insertDbItems(inv.id);
    if (r.error) {
      await S.db.from('invoices').delete().eq('id', inv.id);
      throw r.error;
    }

    if (mode !== 'draft') {
      ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', inv.id));
      await deductStockForItems(
        lines
          .filter(l => l.svcIdx >= 0 && S.P[l.svcIdx])
          .map(l => ({ service_id: S.P[l.svcIdx].id, description: l.desc, qty: l.qty || 1 }))
      );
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
    S.newInvCfg = null;
    savedOk = true;
  }, offlineNew
    ? tr('تم حفظ الفاتورة بدون إنترنت وستُزامَن تلقائيًا ✓', 'Facture enregistrée hors ligne (sync auto) ✓', 'Invoice saved offline (auto-sync ready) ✓')
    : sendWa ? t('saved_and_wa') : editNum ? t('saved_inv') : mode === 'partial' ? t('saved_partial') : mode === 'draft' ? t('saved_draft') : t('saved_inv')).then(() => {
    openWaAfterSave();
  });
}

export function dupInv(n) {
  if (!requireStarter(
    tr('تكرار الفواتير بضغطة واحدة', 'Dupliquer une facture en 1 clic', 'Duplicate invoices in 1 tap'),
    tr('وفر وقتك وكرّر فواتير زبنائك المتكررين بضغطة واحدة في باقة التاجر (600 أوقية) أو Pro.', 'Dupliquez vos factures récurrentes en un clic dès Starter (600 MRU).', 'Duplicate recurring invoices in one tap starting from Starter (600 MRU).')
  )) return;
  const v = get(n);
  if (!v) return;
  const items = (v.items && v.items.length)
    ? v.items.map(it => {
        const idx = S.P.findIndex(p => p.id === it.service_id);
        return {
          serviceIdx: idx >= 0 ? idx : '__custom__',
          desc: it.description,
          qty: 1,
          price: it.unit_price
        };
      })
    : [{ serviceIdx: v.p >= 0 && S.P[v.p] ? v.p : '__custom__', desc: pn(v), qty: 1, price: v.t }];
  newForm(Math.max(0, v.c), items);
}

export function delDraft(n) {
  const v = get(n);
  if (!v || !v.draft) return;
  open_(`
    <h2>${tr(`حذف المسودة ${esc(n)}؟`, `Supprimer le brouillon ${esc(n)} ?`, `Delete draft ${esc(n)}?`)}</h2>
    <p class="mut">${tr('سيتم حذف هذه المسودة نهائيًا.', 'Ce brouillon sera supprimé définitivement.', 'This draft will be permanently deleted.')}</p>
    <button class="danger" style="width:100%" onclick="doDelDraft('${n}')">${t('confirm_delete')}</button>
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
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف مسودة يتطلب اتصالًا بالإنترنت.', 'La suppression d’un brouillon nécessite Internet.', 'Deleting a draft requires internet.'));
    }
    try {
      const rpcRes = await S.db.rpc('delete_invoice_cascade', { p_invoice_id: v.id });
      if (!rpcRes.error) return;
    } catch (_) {}
    try { await S.db.from('payments').delete().eq('invoice_id', v.id); } catch (_) {}
    try { await S.db.from('invoice_items').delete().eq('invoice_id', v.id); } catch (_) {}
    ok(await S.db.from('invoices').delete().eq('id', v.id));
  }, tr('تم حذف المسودة', 'Brouillon supprimé', 'Draft deleted'));
}

export function delInv(n) {
  const v = get(n);
  if (!v) return;
  if (v.draft) return delDraft(n);
  const payCount = (v.pay || []).length;
  open_(`
    <h2>${tr(`حذف الفاتورة ${esc(n)}؟`, `Supprimer la facture ${esc(n)} ?`, `Delete invoice ${esc(n)}?`)}</h2>
    <div class="card mt-1" style="background:var(--bad-bg);border-color:color-mix(in srgb,var(--bad) 30%,var(--line));padding:12px 14px">
      <strong class="overdue">${t('client_name_lbl')}: ${esc(clientName(v.c))} · ${t('total_lbl')}: ${f(v.t)}</strong>
      <p class="mut" style="margin:6px 0 0;font-size:13px">${tr(`سيتم حذف هذه الفاتورة${payCount > 0 ? ` وجميع دفعاتها المسجّلة (${payCount})` : ''} نهائيًا ولا يمكن التراجع.`, `Cette facture${payCount > 0 ? ` et ses ${payCount} paiements` : ''} seront supprimés définitivement.`, `This invoice${payCount > 0 ? ` and its ${payCount} payment(s)` : ''} will be permanently deleted.`)}</p>
    </div>
    <div class="grid mt-2">
      <button type="button" class="danger" onclick="doDelInv('${esc(n)}')">${t('confirm_delete')}</button>
      <button type="button" onclick="dlg.close()">${t('btn_cancel')}</button>
    </div>
  `);
}

export function doDelInv(n) {
  const v = get(n);
  if (!v) return;
  const shouldRestoreStock = !v.draft && Array.isArray(v.items) && v.items.length > 0;
  const itemsToRestore = shouldRestoreStock ? v.items.slice() : [];
  run(async () => {
    if (S.DEMO) {
      S.V = S.V.filter(x => x.n !== n);
      if (shouldRestoreStock) await restoreStockForItems(itemsToRestore);
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف فاتورة يتطلب اتصالًا بالإنترنت.', 'La suppression d’une facture nécessite Internet.', 'Deleting an invoice requires internet.'));
    }
    try {
      const rpcRes = await S.db.rpc('delete_invoice_cascade', { p_invoice_id: v.id });
      if (!rpcRes.error) {
        if (shouldRestoreStock) await restoreStockForItems(itemsToRestore);
        return;
      }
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
        throw new Error(tr('تعذر حذف الفاتورة المؤكدة من قاعدة البيانات.', 'Impossible de supprimer cette facture validée.', 'Cannot delete this confirmed invoice.'));
      }
      throw delRes.error;
    }
    if (Array.isArray(delRes.data) && delRes.data.length === 0) {
      throw new Error(tr('قاعدة البيانات منعت حذف الفاتورة المؤكدة.', 'La base de données a refusé la suppression.', 'Database permission prevented deletion.'));
    }
    if (shouldRestoreStock) await restoreStockForItems(itemsToRestore);
  }, tr('تم حذف الفاتورة واسترجاع المخزون ✓', 'Facture supprimée et stock rétabli ✓', 'Invoice deleted & stock restored ✓'));
}

export function issue(n) {
  open_(`
    <h2>${tr(`تأكيد الفاتورة ${esc(n)}؟`, `Valider la facture ${esc(n)} ?`, `Confirm invoice ${esc(n)}?`)}</h2>
    <p class="mut">${tr('ستُحتسب ضمن الديون والمبيعات وتصبح جاهزة لتسجيل الدفع الكامل أو الجزئي.', 'Elle sera comptabilisée et prête pour paiement complet ou partiel.', 'It will be marked active and ready for full or partial payments.')}</p>
    <button class="p" style="width:100%" onclick="doIssue('${n}')">${t('btn_issue')}</button>
  `);
}

export function doIssue(n) {
  const v = get(n);
  if (!v || !(v.t > 0)) {
    return open_(`<p class="overdue">${tr('لا يمكن تأكيد فاتورة فارغة.', 'Impossible de valider une facture vide.', 'Cannot confirm an empty invoice.')}</p>`);
  }
  run(async () => {
    if (S.DEMO) {
      v.draft = false;
      await deductStockForItems(v.items || []);
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('تأكيد مسودة محفوظة يتطلب اتصالًا بالإنترنت.', 'La validation d’un brouillon nécessite Internet.', 'Confirming an existing draft requires internet.'));
    }
    ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', v.id));
    await deductStockForItems(v.items || []);
  }, tr('تم تأكيد الفاتورة ✓', 'Facture validée ✓', 'Invoice confirmed ✓'));
}

export function payForm(n, initialMode = 'partial') {
  const v = get(n);
  if (!v) return;
  if (!hasBusinessTier() && initialMode === 'partial' && (v.pay?.length || 0) >= LIMITS.partialPaysPerInvoice) {
    return showUpgrade(
      tr('الأقساط المتعددة بلا حدود', 'Acomptes multiples illimités', 'Unlimited partial payments'),
      tr('اشترك في باقة التاجر (600 أوقية) أو Pro لفتح الأقساط المتعددة بلا حدود.', 'Passez à Starter (600 MRU) ou Pro pour des acomptes illimités.', 'Upgrade to Starter (600 MRU) or Pro for unlimited partial payments.'),
      null,
      'starter'
    );
  }

  const r = rem(v);
  const alreadyPaid = paid(v);
  const tot = v.t || r;
  const allowMorePartial = hasBusinessTier() || (v.pay?.length || 0) < LIMITS.partialPaysPerInvoice;
  const isPartial = initialMode === 'partial' && allowMorePartial;
  const defaultVal = isPartial ? '' : r;

  open_(`
    <div class="row-start" style="gap:10px;margin-bottom:10px">
      <span class="set-ico acc">${ico('wallet', 20)}</span>
      <div>
        <h2 style="margin:0">${t('btn_collect')} · <bdi dir="ltr">${esc(n)}</bdi></h2>
        <div class="mut">${esc(clientName(v.c))}</div>
      </div>
    </div>

    <div class="inv-strip" style="margin-bottom:10px">
      <div class="inv-strip-box"><span>${t('total_lbl')}</span><strong><bdi>${f(tot)}</bdi></strong></div>
      <div class="inv-strip-box"><span>${t('paid_lbl')}</span><strong class="paid"><bdi>${f(alreadyPaid)}</bdi></strong></div>
      <div class="inv-strip-box"><span>${t('remaining_lbl')}</span><strong class="overdue"><bdi>${f(r)}</bdi></strong></div>
    </div>

    <div class="seg-tabs" id="payModeTabs">
      <button type="button" class="${isPartial ? 'on' : ''}" onclick="setPayMode('partial',${r},${tot},${alreadyPaid},this)">${t('pay_state_partial')}</button>
      <button type="button" class="${!isPartial ? 'on' : ''}" onclick="setPayMode('full',${r},${tot},${alreadyPaid},this)">${t('pay_state_paid')}</button>
    </div>

    <form onsubmit="addPay(event,'${n}')">
      <label style="margin-top:8px">${t('paid_now_lbl')} (${t('currency')})
        <input id="payAmtInput" name="a" type="number" min="0.01" max="${r}" step="0.01" value="${defaultVal}" placeholder="${esc(tr(`أدخل المبلغ (حتى ${r})`, `Montant (max ${r})`, `Amount (up to ${r})`))}" oninput="updatePayRem(${r},${tot},${alreadyPaid})" required>
      </label>
      <span id="payMroHint" class="mro-hint" style="margin-bottom:6px">${mroLine(defaultVal || 0)}</span>

      <div class="row-start" style="margin-bottom:8px">
        <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 25) / 100},${r},${tot},${alreadyPaid})">25%</button>
        <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 50) / 100},${r},${tot},${alreadyPaid})">50%</button>
        <button type="button" class="sm" onclick="setPayAmt(${Math.round(r * 75) / 100},${r},${tot},${alreadyPaid})">75%</button>
        <button type="button" class="sm" onclick="setPayAmt(${r},${r},${tot},${alreadyPaid})">100%</button>
      </div>

      <div class="bar-dual">
        <i class="paid-seg" style="width:${Math.min(100, (alreadyPaid / tot) * 100)}%"></i>
        <i class="new-seg" id="payNewSeg" style="width:${isPartial ? 0 : Math.min(100, (r / tot) * 100)}%"></i>
      </div>
      <div class="row" style="font-size:13px;margin:6px 0 12px">
        <span id="payAfterRem" class="mut"></span>
        <strong id="payPctPreview">${Math.round((alreadyPaid / tot) * 100)}%</strong>
      </div>

      <strong style="display:block;font-size:13.5px;margin-bottom:6px">${t('payment_method_lbl')}</strong>
      ${methodPillsHTML('payMethodVal', 'bankily', `updatePayRem(${r},${tot},${alreadyPaid})`)}

      <div class="card mt-2" style="background:var(--surface-2);padding:10px 12px">
        <div class="row" style="gap:8px">
          <div style="flex:1;min-width:0">
            <strong style="font-size:13px;display:block">📷 ${tr('فحص صورة إيصال بنكيلي / سداد / مصرفي (AI)', 'Vérifier reçu Bankily / Sedad / Masrvi (IA)', 'Verify Bankily / Sedad / Masrvi receipt (AI)')}</strong>
            <span class="mut" style="font-size:11.5px">${tr('يقرأ المبلغ والمرجع ويتحقق من التكرار ورقم المحل تلقائيًا', 'Lit montant/référence et vérifie doublon & destinataire', 'Extracts amount/ref & checks duplicate/recipient')}</span>
          </div>
          <input id="payReceiptFile" type="file" accept="image/*" hidden onchange="scanPayReceipt(event,'${n}',${r},${tot},${alreadyPaid})">
          <button type="button" id="payScanBtn" class="sm acc" onclick="document.getElementById('payReceiptFile').click()">${tr('فحص إيصال', 'Scanner', 'Scan')}</button>
        </div>
        <div id="payScanResult" class="wa-direct-result" hidden></div>
      </div>

      <details id="payRefDetails" class="extra-opts mt-2">
        <summary>${t('pay_ref_placeholder')} · ${t('pay_date_lbl')}</summary>
        <div class="grid" style="margin-top:8px">
          <label style="margin:0">${t('pay_ref_placeholder')}
            <input id="payRefInput" name="r" placeholder="${esc(tr('مثال: رقم إشعار Bankily', 'Ex : Référence Bankily', 'e.g. Bankily reference'))}" oninput="updatePayRem(${r},${tot},${alreadyPaid})">
          </label>
          <label style="margin:0">${t('pay_date_lbl')}
            <input name="d" type="date" value="${day(0)}" max="${day(0)}" required>
          </label>
        </div>
      </details>

      <div id="payDupWarn" class="mro-warn" hidden></div>

      <button type="submit" id="paySubmitBtn" class="p mt-2" style="width:100%">${t('btn_collect')}</button>
    </form>
  `);
  updatePayRem(r, tot, alreadyPaid);
  const dlgEl = document.getElementById('dlg');
  if (dlgEl) dlgEl.scrollTop = 0;
  if (isPartial) document.getElementById('payAmtInput')?.focus({ preventScroll: true });
}

async function compressReceiptFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tr('تعذّرت قراءة الصورة', 'Lecture image échouée', 'Image read failed')));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve({ base64: String(reader.result || '').split(',')[1] || '', mime: file.type || 'image/jpeg' });
      img.onload = () => {
        const maxEdge = 1024;
        const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = cv.toDataURL('image/jpeg', 0.78);
        resolve({ base64: dataUrl.split(',')[1] || '', mime: 'image/jpeg' });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function scanPayReceipt(e, invNum, r, tot, alreadyPaid) {
  const file = e.target?.files?.[0];
  if (e.target) e.target.value = '';
  if (!file) return;

  const box = document.getElementById('payScanResult');
  const btn = document.getElementById('payScanBtn');
  const showBox = (cls, html) => {
    if (!box) return;
    box.className = `wa-direct-result ${cls}`;
    box.innerHTML = html;
    box.hidden = false;
  };

  if (S.DEMO) {
    const demoRef = 'BK-' + String(Date.now()).slice(-6);
    const amtInp = document.getElementById('payAmtInput');
    const refInp = document.getElementById('payRefInput');
    const det = document.getElementById('payRefDetails');
    if (amtInp) amtInp.value = r;
    if (refInp) refInp.value = demoRef;
    if (det) det.open = true;
    const bankBtn = document.querySelector('[data-for="payMethodVal"] button[data-method="bankily"]');
    if (bankBtn) pickMethod('payMethodVal', 'bankily', bankBtn);
    updatePayRem(r, tot, alreadyPaid);
    showBox('ok', esc(tr(`معاينة تجريبية: تم التحقق من إيصال Bankily ✓ — ${f(r)} · مرجع ${demoRef}`, `Démo : reçu Bankily vérifié ✓ — ${f(r)} · Réf ${demoRef}`, `Demo: Bankily receipt verified ✓ — ${f(r)} · Ref ${demoRef}`)));
    return;
  }

  if (isOfflineNow() || S.OFFLINE) {
    return showBox('err', esc(tr('فحص صور الإيصالات بالذكاء الاصطناعي يتطلب اتصالًا بالإنترنت.', 'La vérification IA des reçus nécessite Internet.', 'AI receipt verification requires internet.')));
  }
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('فحص إيصالات بنكيلي/سداد/مصرفي بالذكاء الاصطناعي', 'Vérification IA des reçus Bankily/Sedad/Masrvi', 'AI Receipt Verification'),
      tr('ميزة Pro: افحص لقطات شاشة بنكيلي وسداد ومصرفي تلقائيًا لكشف التكرار والتحقق من رقم المحل والمبلغ.', 'Fonction Pro : scannez les captures Bankily/Sedad/Masrvi pour détecter les doublons et vérifier le bénéficiaire.', 'Pro feature: verify Bankily/Sedad/Masrvi screenshots automatically for duplicates and recipient match.')
    );
  }
  if (!isPro()) consumeProTrial(tr('فاحص الإيصالات AI', 'Scanner de reçus IA', 'AI Receipt Verifier'));

  if (btn) { btn.disabled = true; btn.textContent = tr('جارٍ الفحص…', 'Analyse…', 'Scanning…'); }
  showBox('ok', esc(tr('جارٍ قراءة الإيصال والتحقق من المبلغ ورقم العملية…', 'Lecture du reçu et vérification en cours…', 'Reading receipt & checking ref/recipient…')));

  try {
    const { base64, mime } = await compressReceiptFile(file);
    const { data: { session } } = await S.db.auth.getSession();
    const curMethod = document.getElementById('payMethodVal')?.value || 'bankily';
    const resp = await fetch(apiUrl('/api/payments/verify-receipt'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({
        workspace_id: S.WS,
        invoice_number: invNum,
        expected_amount: r,
        method_hint: curMethod,
        image_base64: base64,
        image_mime: mime
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.verification) {
      throw new Error(data.error || tr('تعذّر تحليل صورة الإيصال، حاول بصورة أوضح.', 'Impossible d’analyser le reçu.', 'Could not analyze receipt image.'));
    }
    const ver = data.verification;
    if (ver.method && ['bankily', 'sedad', 'masrvi'].includes(ver.method)) {
      const mBtn = document.querySelector(`[data-for="payMethodVal"] button[data-method="${ver.method}"]`);
      if (mBtn) pickMethod('payMethodVal', ver.method, mBtn);
    }
    const amtInp = document.getElementById('payAmtInput');
    const refInp = document.getElementById('payRefInput');
    const det = document.getElementById('payRefDetails');
    if (ver.amount > 0 && amtInp) amtInp.value = Math.min(r, ver.amount);
    if (ver.reference && refInp) { refInp.value = ver.reference; if (det) det.open = true; }
    updatePayRem(r, tot, alreadyPaid);

    const warnHtml = (ver.warnings || []).length
      ? `<ul style="margin:6px 0 0;padding-inline-start:18px;font-weight:600">${ver.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>`
      : '';
    showBox(ver.ok ? 'ok' : 'err', `${esc(ver.summaryAr)}${warnHtml}`);
  } catch (err) {
    showBox('err', esc(err.message || tr('تعذّر فحص الإيصال', 'Échec de vérification', 'Verification failed')));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = tr('فحص إيصال', 'Scanner', 'Scan'); }
  }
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
    inp.placeholder = tr(`أدخل جزءًا من ${r}`, `Montant partiel (max ${r})`, `Partial amount (max ${r})`);
    inp.focus({ preventScroll: true });
  }
  updatePayRem(r, tot, alreadyPaid);
}

export function updatePayRem(r, tot = r, alreadyPaid = 0) {
  const inp = document.getElementById('payAmtInput');
  const out = document.getElementById('payAfterRem');
  const seg = document.getElementById('payNewSeg');
  const pctEl = document.getElementById('payPctPreview');
  const mroEl = document.getElementById('payMroHint');
  const btn = document.getElementById('paySubmitBtn');
  if (!inp || !out) return;
  const val = Math.min(r, Math.max(0, Number(inp.value || 0)));
  const left = Math.max(0, r - val);
  const newPct = tot > 0 ? Math.min(100, Math.round(((alreadyPaid + val) / tot) * 100)) : 0;
  const methodKey = document.getElementById('payMethodVal')?.value || 'bankily';
  if (seg) seg.style.width = `${tot > 0 ? Math.min(100 - (alreadyPaid / tot) * 100, (val / tot) * 100) : 0}%`;
  if (pctEl) pctEl.textContent = `${newPct}%`;
  if (mroEl) mroEl.textContent = mroLine(val);
  out.innerHTML = val > 0
    ? `${t('remaining_lbl')}: <strong class="${left > 0 ? 'overdue' : 'paid'}">${f(left)}</strong>`
    : `${t('remaining_lbl')}: <strong class="overdue">${f(r)}</strong>`;
  if (btn) {
    btn.textContent = val > 0
      ? `${t('btn_collect')} ${f(val)} · ${payMethodLabel(methodKey)} ✓`
      : t('btn_collect');
  }
}

export function addPay(e, n) {
  e.preventDefault();
  const form = e.target;
  const x = Object.fromEntries(new FormData(form));
  x.a = +x.a;
  x.d = x.d || day(0);
  x.r = (x.r || '').trim();
  const v = get(n);
  if (!v || !(x.a > 0) || x.a > rem(v)) return toast(tr('أدخل مبلغًا صحيحًا', 'Entrez un montant valide', 'Enter a valid amount'));

  if (x.r) {
    const dupInvNum = findDuplicateRef(x.r);
    const warnEl = document.getElementById('payDupWarn');
    if (dupInvNum && form.dataset.dupConfirmed !== x.r) {
      form.dataset.dupConfirmed = x.r;
      if (warnEl) {
        warnEl.textContent = `${t('dup_ref_warn')} (${dupInvNum})`;
        warnEl.hidden = false;
      }
      return toast(`${t('dup_ref_warn')} (${dupInvNum})`);
    }
    if (warnEl) warnEl.hidden = true;
  }

  S.pendingPay = x;
  doPay(n);
}

export function doPay(n) {
  const v = get(n);
  const x = S.pendingPay;
  const left = Math.max(0, rem(v) - x.a);
  const offlineMode = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  run(async () => {
    if (S.DEMO) {
      v.pay.push({ id: 'pay-' + Date.now(), a: x.a, m: x.m, d: x.d, r: x.r || '' });
    } else if (isOfflineNow() || S.OFFLINE) {
      v.pay.push({ id: makeTempId('tmp_pay'), a: x.a, m: x.m, d: x.d, r: x.r || '' });
      enqueueOfflineAction(S.WS, 'add_payment', {
        invoiceId: v.id,
        invoiceTempId: String(v.id || '').startsWith('tmp_') ? v.id : '',
        amount: x.a,
        method: x.m,
        ref: x.r || '',
        paidAt: x.d
      });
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
  }, offlineMode
    ? tr('تم تسجيل الدفعة بدون إنترنت وستُزامَن تلقائيًا ✓', 'Paiement enregistré hors ligne (sync auto) ✓', 'Payment saved offline (auto-sync ready) ✓')
    : left > 0
      ? tr('تم تسجيل الدفعة الجزئية بنجاح ✓', 'Acompte enregistré ✓', 'Partial payment recorded ✓')
      : tr('تم سداد الفاتورة بالكامل ✓', 'Facture réglée entièrement ✓', 'Invoice fully paid ✓'));
}

export function delPay(n, payIdx, btn) {
  if (!btn.dataset.ok) {
    btn.dataset.ok = '1';
    btn.textContent = tr('تأكيد؟', 'Confirmer ?', 'Confirm?');
    return;
  }
  const v = get(n);
  const p = v?.pay?.[payIdx];
  if (!p) return;
  run(async () => {
    if (S.DEMO) {
      v.pay.splice(payIdx, 1);
    } else if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف دفعة يتطلب اتصالًا بالإنترنت.', 'La suppression d’un paiement nécessite Internet.', 'Deleting a payment requires internet.'));
    } else if (p.id) {
      ok(await S.db.from('payments').delete().eq('id', p.id));
    }
  }, tr('تم حذف الدفعة', 'Paiement supprimé', 'Payment deleted')).then(() => {
    setTimeout(() => show(n), 150);
  });
}

export function sendReceiptWa(n) {
  if (!requireStarter(
    tr('إرسال إيصال استلام رسمي عبر واتساب', 'Envoyer un reçu officiel WhatsApp', 'Send official WhatsApp receipt'),
    tr('أرسل إيصالات استلام احترافية لزبنائك فور كل دفعة لزيادة الثقة — متاحة في باقة التاجر (600 أوقية) وPro.', 'Envoyez des reçus professionnels sur WhatsApp dès Starter (600 MRU).', 'Send professional payment receipts via WhatsApp starting from Starter (600 MRU).')
  )) return;
  const v = get(n);
  const receiptMsg = [
    tr(`السلام عليكم ${clientName(v.c)}،`, `Bonjour ${clientName(v.c)},`, `Hello ${clientName(v.c)},`),
    tr(`✅ إيصال استلام رسمي من ${S.BIZ}`, `✅ Reçu officiel — ${S.BIZ}`, `✅ Official Receipt — ${S.BIZ}`),
    `${tr('رقم الفاتورة', 'Facture n°', 'Invoice #')}: ${n}`,
    `${t('paid_lbl')}: ${f(paid(v))}`,
    `${t('remaining_lbl')}: ${f(rem(v))}`,
    tr('شكرًا لثقتكم وتعاملُكم معنا!', 'Merci pour votre confiance !', 'Thank you for your business!')
  ].join('\n');
  window.open(wa(clientWa(v.c), receiptMsg), '_blank', 'noopener');
}

export function sendQuoteWa(n) {
  if (!requireStarter(
    tr('إرسال عرض سعر عبر واتساب', 'Envoyer un devis via WhatsApp', 'Send quote via WhatsApp'),
    tr('حوّل مسوداتك إلى عروض أسعار أنيقة جاهزة للإرسال لزبنائك عبر واتساب في باقة التاجر (600 أوقية) أو Pro.', 'Envoyez vos brouillons en devis WhatsApp dès Starter (600 MRU).', 'Turn drafts into quotes ready for WhatsApp starting from Starter (600 MRU).')
  )) return;
  const v = get(n);
  const items = (v.items && v.items.length) ? v.items : [{ description: pn(v), unit_price: v.t }];
  const quoteMsg = [
    tr(`السلام عليكم ${clientName(v.c)}،`, `Bonjour ${clientName(v.c)},`, `Hello ${clientName(v.c)},`),
    tr(`📋 عرض سعر من ${S.BIZ} (${n}):`, `📋 Devis ${S.BIZ} (${n}) :`, `📋 Quote from ${S.BIZ} (${n}):`),
    ...items.map(it => `• ${it.description}: ${f(it.unit_price)}`),
    `${t('total_lbl')}: ${f(v.t)}`,
    tr('نحن جاهزون للبدء فور تأكيدكم!', 'Prêt dès votre confirmation !', 'Ready as soon as you confirm!')
  ].join('\n');
  window.open(wa(clientWa(v.c), quoteMsg), '_blank', 'noopener');
}

export function show(n) {
  const v = get(n);
  if (!v) return;
  const s = st(v);
  const items = (v.items && v.items.length)
    ? v.items
    : [{ description: pn(v), unit_price: v.t }];

  const msg = [
    tr(`السلام عليكم ${clientName(v.c)}،`, `Bonjour ${clientName(v.c)},`, `Hello ${clientName(v.c)},`),
    tr(`فاتورة ${S.BIZ} رقم ${n}`, `Facture ${S.BIZ} n° ${n}`, `${S.BIZ} Invoice #${n}`),
    ...items.map(it => `• ${it.description}: ${f(it.unit_price)}`),
    `${t('total_lbl')}: ${f(v.t)}`,
    `${t('paid_lbl')}: ${f(paid(v))}`,
    `${t('remaining_lbl')}: ${f(rem(v))}`,
    `${t('due_lbl')}: ${v.due}`,
    ...payLines(),
    ...(!hasBusinessTier() ? ['', tr(`— أُصدرت عبر منصة رواج: ${SITE_URL}`, `— Émis via Rawaj : ${SITE_URL}`, `— Issued via Rawaj: ${SITE_URL}`)] : [])
  ].join('\n');

  open_(`
    ${invHead()}
    <div class="row">
      <div>
        <strong style="font-size:18px">${tr('فاتورة', 'Facture', 'Invoice')} <bdi dir="ltr">${esc(n)}</bdi></strong>
        <div class="mut">${esc(clientName(v.c))} · <bdi>${esc(clientWa(v.c))}</bdi></div>
        <div class="mut">${t('due_lbl')}: <bdi dir="ltr">${v.due}</bdi></div>
      </div>
      <span class="tag ${s}">${statusLabel(s)}</span>
    </div>

    ${s === 'paid' ? `<div class="inv-stamp paid">${t('status_paid')} ✓</div>` : ''}

    <table class="mt-2">
      <thead>
        <tr><th>${t('product_lbl')}</th><th style="text-align:end;white-space:nowrap">${t('price_lbl')}</th></tr>
      </thead>
      <tbody>
        ${items.map(it => `<tr><td>${esc(it.description)}</td><td style="text-align:end;white-space:nowrap"><bdi>${f(it.unit_price)}</bdi></td></tr>`).join('')}
        <tr><td><strong>${t('total_lbl')}</strong></td><td style="text-align:end;white-space:nowrap"><strong><bdi>${f(v.t)}</bdi></strong></td></tr>
        ${v.pay.map((p, idx) => `
          <tr>
            <td class="paid">
              <bdi dir="ltr">${p.d}</bdi> · ${payMethodLabel(p.m)} ${esc(p.r)}
              <button type="button" class="del-inline noprint" onclick="delPay('${n}',${idx},this)">${t('btn_delete')}</button>
            </td>
            <td class="paid" style="text-align:end;white-space:nowrap"><bdi dir="ltr">- ${f(p.a)}</bdi></td>
          </tr>
        `).join('')}
        <tr><td><strong>${t('remaining_lbl')}</strong></td><td style="text-align:end;white-space:nowrap"><strong class="${rem(v) > 0 && !v.draft ? 'overdue' : 'paid'}"><bdi>${f(rem(v))}</bdi></strong></td></tr>
      </tbody>
    </table>

    ${payLines().length ? `<div class="card mt-2" style="background:var(--surface-2);font-size:13px;padding:10px 12px"><strong>${t('payment_method_lbl')}:</strong> ${payLines().map(esc).join(' · ')}</div>` : ''}

    ${!hasBusinessTier() ? `<p class="mut noprint" style="text-align:center;font-size:12px;margin:10px 0 0">${tr('أُصدرت عبر رواج', 'Émis via Rawaj', 'Issued via Rawaj')} · <a href="#" onclick="event.preventDefault();showUpgrade('${esc(tr('إزالة علامة رواج', 'Retirer la marque Rawaj', 'Remove Rawaj branding'))}','${esc(tr('اجعل فواتيرك باسم متجرك وشعارك فقط في باقة التاجر (600 أوقية) أو Pro.', 'Affichez uniquement votre boutique dès Starter (600 MRU).', 'Show only your shop branding starting from Starter (600 MRU).'))}',null,'starter')">${tr('أزل العلامة (من 600 أوقية)', 'Retirer (dès 600 MRU)', 'Remove (from 600 MRU)')}</a></p>` : ''}

    <div class="mt-2 noprint">
      ${v.draft ? `
        <div class="grid" style="margin-top:0">
          <button class="p" onclick="issue('${n}')">${t('btn_issue')}</button>
          <button class="acc" onclick="sendQuoteWa('${n}')">${tr('عرض سعر واتساب', 'Devis WhatsApp', 'WhatsApp Quote')} ${bizTag()}</button>
        </div>
      ` : rem(v) > 0 ? `
        <div class="grid" style="margin-top:0">
          <button class="acc" onclick="payForm('${n}','partial')">+ ${t('btn_partial_pay')}</button>
          <button class="p" onclick="payForm('${n}','full')">${t('btn_full_pay')}</button>
        </div>
      ` : `
        <button class="p" style="width:100%" onclick="sendReceiptWa('${n}')">${t('btn_wa_receipt')} ${bizTag()}</button>
      `}

      <div class="inv-tools-grid mt-2">
        ${!v.draft ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(wa(clientWa(v.c), msg))}">${t('btn_wa_msgs')}</a>` : `<button class="sm" onclick="editDraft('${n}')">${t('btn_edit')}</button>`}
        ${!v.draft ? `<button class="sm" onclick="shareInvoice('${n}')">${tr('صورة', 'Image', 'Image')} ${bizTag()}</button>` : `<button class="sm danger" onclick="delDraft('${n}')">${t('btn_delete')}</button>`}
        <button class="sm" onclick="print()">PDF</button>
        <button class="sm" onclick="dupInv('${n}')">${tr('تكرار', 'Dupliquer', 'Duplicate')} ${bizTag()}</button>
      </div>
      <div class="grid mt-1" style="margin-top:8px;gap:8px">
        <button type="button" class="sm" onclick="printThermalReceipt('${n}',58)">🖨️ ${tr('إيصال حراري 58mm', 'Ticket 58mm', 'Thermal 58mm')}</button>
        <button type="button" class="sm" onclick="printThermalReceipt('${n}',80)">🖨️ ${tr('إيصال حراري 80mm', 'Ticket 80mm', 'Thermal 80mm')}</button>
      </div>
      ${(S.WA.qr_connected || S.DEMO) ? `
        <div class="grid mt-1" style="margin-top:8px">
          <button type="button" class="sm p" onclick="sendInvViaAgent('${n}','image')">${tr('إرسال صورة عبر الوكيل', 'Envoyer image (Agent)', 'Send image (Agent)')}</button>
          <button type="button" class="sm acc" onclick="sendInvViaAgent('${n}','pdf')">${tr('إرسال PDF عبر الوكيل', 'Envoyer PDF (Agent)', 'Send PDF (Agent)')}</button>
        </div>
      ` : ''}
      ${!v.draft ? `<button type="button" class="sm danger mt-1" style="width:100%;margin-top:8px" onclick="delInv('${n}')">${t('btn_delete_inv')}</button>` : ''}
    </div>
  `);
}

export function printThermalReceipt(n, widthMm = 80) {
  const v = get(n);
  if (!v) return;
  const items = (v.items && v.items.length) ? v.items : [{ description: pn(v), unit_price: v.t }];
  const s = st(v);
  const taxMeta = [S.BZ?.nif ? `NIF: ${S.BZ.nif}` : '', S.BZ?.rc ? `RC: ${S.BZ.rc}` : ''].filter(Boolean).join(' · ');
  const mroEquiv = v.t > 0 ? `≈ ${(Math.round(v.t * 10)).toLocaleString('en-US')} ${t('mro_equiv')}` : '';

  let el = document.getElementById('thermalPrintRoot');
  if (!el) {
    el = document.createElement('div');
    el.id = 'thermalPrintRoot';
    document.body.appendChild(el);
  }
  el.className = `thermal-ticket ${widthMm === 58 ? 'w58' : 'w80'}`;
  el.innerHTML = `
    <div class="tt-head">
      <div class="tt-shop">${esc(S.BIZ)}</div>
      ${S.BZ?.phone ? `<div class="tt-sub"><bdi dir="ltr">${esc(S.BZ.phone)}</bdi></div>` : ''}
      ${taxMeta ? `<div class="tt-sub"><bdi dir="ltr">${esc(taxMeta)}</bdi></div>` : ''}
    </div>
    <div class="tt-sep"></div>
    <div class="tt-meta">
      <div><strong>${tr('فاتورة', 'Facture', 'Invoice')}:</strong> <bdi dir="ltr">${esc(n)}</bdi></div>
      <div><strong>${t('due_lbl')}:</strong> <bdi dir="ltr">${esc(v.due)}</bdi></div>
      <div><strong>${t('client_name_lbl')}:</strong> ${esc(clientName(v.c))}</div>
      <div><strong>${t('status_lbl')}:</strong> ${esc(statusLabel(s))}</div>
    </div>
    <div class="tt-sep"></div>
    <div class="tt-items">
      ${items.map(it => `<div class="tt-line"><span>${esc(it.description)}</span><strong><bdi>${f(it.unit_price)}</bdi></strong></div>`).join('')}
    </div>
    <div class="tt-sep"></div>
    <div class="tt-line tt-total"><span>${t('total_lbl')}</span><strong><bdi>${f(v.t)}</bdi></strong></div>
    ${mroEquiv ? `<div class="tt-sub" style="text-align:center">${esc(mroEquiv)}</div>` : ''}
    <div class="tt-line"><span>${t('paid_lbl')}</span><span><bdi>${f(paid(v))}</bdi></span></div>
    <div class="tt-line"><span>${t('remaining_lbl')}</span><strong><bdi>${f(rem(v))}</bdi></strong></div>
    ${(v.pay || []).length ? `
      <div class="tt-sep"></div>
      ${v.pay.map(p => `<div class="tt-sub"><bdi dir="ltr">${esc(p.d)}</bdi> · ${esc(payMethodLabel(p.m))}${p.r ? ` (${esc(p.r)})` : ''}: ${f(p.a)}</div>`).join('')}
    ` : ''}
    ${payLines().length ? `<div class="tt-sep"></div><div class="tt-sub">${payLines().map(esc).join('<br>')}</div>` : ''}
    <div class="tt-sep"></div>
    <div class="tt-foot">${tr('شكرًا لتعاملكم معنا', 'Merci pour votre confiance', 'Thank you for your business')}</div>
  `;

  const cls = widthMm === 58 ? 'printing-thermal-58' : 'printing-thermal-80';
  document.body.classList.add('printing-thermal', cls);
  const cleanup = () => {
    document.body.classList.remove('printing-thermal', 'printing-thermal-58', 'printing-thermal-80');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1500);
}

export async function shareInvoice(n) {
  if (!requireStarter(
    tr('مشاركة الفاتورة كصورة PNG فاخرة', 'Partager la facture en image PNG', 'Share Invoice as PNG'),
    tr('حوّل فواتيرك إلى صور احترافية جاهزة للمشاركة الفورية على واتساب بشعار متجرك وألوانك — متاحة في باقة التاجر (600 أوقية) وPro.', 'Transformez vos factures en images PNG prêtes pour WhatsApp dès Starter (600 MRU).', 'Turn invoices into crisp PNG images ready for WhatsApp starting from Starter (600 MRU).')
  )) return;

  const v = get(n);
  const bi = getBrandIdentity();
  const p = { dk: bi.primaryColor || '#0B3A46', lt: '#FFFFFF', ac: bi.accentColor || '#F5A623' };
  const items = (v.items && v.items.length) ? v.items : [{ description: pn(v), unit_price: v.t }];
  const rows = [
    [t('client_name_lbl'), clientName(v.c)],
    ...items.map(it => [it.description, f(it.unit_price)]),
    ...v.pay.map(x => [tr('دفعة ', 'Paiement ', 'Payment ') + x.d, '- ' + f(x.a)]),
    [t('remaining_lbl'), f(rem(v))],
    [t('due_lbl'), v.due]
  ];
  const taxMeta = [S.BZ?.nif ? `NIF: ${S.BZ.nif}` : '', S.BZ?.rc ? `RC: ${S.BZ.rc}` : ''].filter(Boolean).join(' · ');
  const pl = [...payLines(), ...(taxMeta ? [taxMeta] : [])];
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 540 + rows.length * 88 + pl.length * 54;
  const g = c.getContext('2d');
  const ft = (S.BR && hasBusinessTier()) ? font(S.BR.heading_font) : 'Cairo';
  const invWord = tr('فاتورة', 'Facture', 'Invoice');
  const isLtr = document.documentElement.dir === 'ltr';
  await document.fonts.load(`700 60px "${ft}"`, invWord);
  g.direction = isLtr ? 'ltr' : 'rtl';

  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = p.dk;
  g.fillRect(0, 0, 1080, 260);
  g.fillStyle = p.ac;
  g.fillRect(0, 260, 1080, 14);

  let x = isLtr ? 60 : 1020;
  if (bi.effectiveLogo) {
    const im = new Image();
    im.src = bi.effectiveLogo;
    try {
      await im.decode();
      const lx = isLtr ? 60 : 850;
      g.fillStyle = '#fff';
      g.fillRect(lx, 45, 170, 170);
      if (bi.avatarFit === 'cover') {
        g.drawImage(im, lx, 45, 170, 170);
      } else {
        g.drawImage(im, lx + 15, 60, 140, 140);
      }
      x = isLtr ? 260 : 820;
    } catch (_) {}
  }

  g.textAlign = isLtr ? 'left' : 'right';
  g.fillStyle = p.lt;
  g.font = `700 68px "${ft}",Tajawal`;
  const maxHeaderW = isLtr ? (1020 - x) : (x - 60);
  g.fillText(S.BIZ, x, 140, maxHeaderW);
  if (bi.slogan) {
    g.font = `36px "${ft}",Tajawal`;
    g.fillText(bi.slogan, x, 200, maxHeaderW);
  }

  g.fillStyle = '#13232a';
  g.font = '700 50px Tajawal';
  g.textAlign = isLtr ? 'left' : 'right';
  g.fillText(`${invWord} ${n}`, isLtr ? 60 : 1020, 365);

  let y = 465;
  for (const [k, val] of rows) {
    g.font = '38px Tajawal';
    g.textAlign = isLtr ? 'left' : 'right';
    g.fillText(k, isLtr ? 60 : 1020, y, 540);
    g.textAlign = isLtr ? 'right' : 'left';
    g.font = '700 38px Tajawal';
    g.fillText(val, isLtr ? 1020 : 60, y, 420);
    g.fillStyle = '#e5e5e5';
    g.fillRect(60, y + 26, 960, 2);
    g.fillStyle = '#13232a';
    y += 88;
  }

  g.textAlign = isLtr ? 'left' : 'right';
  g.font = '32px Tajawal';
  g.fillStyle = '#4a5a60';
  for (const l of pl) {
    g.fillText(l, isLtr ? 60 : 1020, y, 960);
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
