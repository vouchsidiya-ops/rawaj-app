import { S, isPro, payLines, run, getGoal, setGoalVal, deductStockForItems } from '../state.js';
import { esc, f, M, day, open_, ok, opts, pal, font, logoURL, toast } from '../utils.js';
import { t } from '../i18n.js';
import { ico } from '../icons.js';
import { requirePro, proTag } from '../plans.js';
import { methodPillsHTML, nextInvoiceNumber } from './invoices.js';

/* --- 1. Quick POS (Instant Sale / الكاشير السريع) [PRO] --- */
export function quickPOS(trialAllowed = false) {
  if (!trialAllowed && !requirePro(
    'كاشير البيع السريع (نقطة البيع الفورية)',
    'أتمّ عمليات البيع وأصدر فاتورة وإيصالًا فوريًا خلال 5 ثوانٍ مع دعم Bankily وSedad وMasrvi — حصريًا في الباقة الاحترافية.',
    () => quickPOS(true)
  )) return;

  if (!S.P.length) {
    return open_(`
      <h2>تجهيز الكاشير السريع</h2>
      <p class="mut">أضف منتجًا واحدًا على الأقل لاستخدام الكاشير السريع.</p>
      <div class="row-start mt-2">
        <button class="p" onclick="dlg.close();go(2);itemForm()">+ ${t('nav_products')}</button>
      </div>
    `);
  }

  S.posCart = [];
  renderPOSModal();
}

function renderPOSModal() {
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  const mroTxt = total > 0 ? `≈ ${(Math.round(total * 10)).toLocaleString('en-US')} ${t('mro_equiv')}` : '';
  const clientOpts = [
    ...S.C.map((c, i) => `<option value="${i}">${esc(c[0])}</option>`),
    `<option value="__walkin__" ${S.C.length ? '' : 'selected'}>عميل نقدي عابر</option>`
  ].join('');

  open_(`
    <div class="row-start" style="gap:10px;margin-bottom:10px">
      <span class="set-ico acc">${ico('bolt', 20)}</span>
      <div>
        <h2 style="margin:0">${t('quick_pos')}</h2>
        <div class="mut">اضغط على المنتجات لإضافتها وعدّل السعر عند المساومة</div>
      </div>
    </div>

    <div class="pos-grid">
      ${S.P.map((p, i) => {
        const inCart = S.posCart.find(x => x.idx === i);
        return `
          <button type="button" class="pos-chip ${inCart ? 'on' : ''}" onclick="posTap(${i})">
            <span class="pos-name">${esc(p.name)}</span>
            <strong class="pos-price"><bdi>${f(p.price)}</bdi></strong>
            ${inCart ? `<span class="pos-qty">×${inCart.qty}</span>` : ''}
          </button>
        `;
      }).join('')}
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
        : '<p class="mut" style="margin:0;text-align:center">اختر منتجًا من الأعلى للبدء</p>'
      }
      <div class="row mt-1" style="padding-top:6px">
        <div>
          <strong>${t('total_lbl')}</strong>
          ${mroTxt ? `<span class="mro-hint" style="margin:0">${mroTxt}</span>` : ''}
        </div>
        <strong style="font-size:19px;color:var(--pri)"><bdi>${f(total)}</bdi></strong>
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
          <option value="credit">آجل (كريدي / دين)</option>
        </select>
      </label>
      <div id="posPartWrap" hidden>
        <label>${t('paid_now_lbl')}
          <input name="part_amt" type="number" min="1" max="${Math.max(1, total)}" step="0.01" placeholder="${esc(t('paid_now_lbl'))}">
        </label>
      </div>
      <button class="acc mt-1" style="width:100%" ${total > 0 ? '' : 'disabled'}>إتمام البيع وإصدار الإيصال (${f(total)})</button>
    </form>
  `);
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
  if (!S.posCart.length) return toast('اختر منتجًا أولًا');
  const form = e.target;
  const rawC = form.c.value;
  const method = form.m.value;
  const pmode = form.pmode.value;
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  const payAmt = pmode === 'credit' ? 0 : (pmode === 'partial' ? +form.part_amt.value : total);
  if (pmode !== 'credit' && (!(payAmt > 0) || payAmt > total)) return toast('أدخل مبلغ دفع صحيح');

  let createdNum = '';
  run(async () => {
    let clientIdx = rawC === '__walkin__' ? S.C.findIndex(c => c[0] === 'عميل نقدي') : +rawC;
    let dbClientId = clientIdx >= 0 ? S.C[clientIdx]?.[4] : null;
    if (clientIdx < 0) {
      if (S.DEMO) {
        const cid = 'c-walkin-' + Date.now();
        S.C.push(['عميل نقدي', '', '', '', cid]);
        clientIdx = S.C.length - 1;
        dbClientId = cid;
      } else {
        const ins = ok(await S.db.from('clients').insert({ workspace_id: S.WS, name: 'عميل نقدي', whatsapp: '', business: '', notes: '' }).select('id').single());
        dbClientId = ins.id;
        S.C.push(['عميل نقدي', '', '', '', dbClientId]);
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

    if (S.DEMO) {
      S.V.push({
        id: 'v-' + Date.now(),
        n: createdNum,
        c: clientIdx,
        p: S.posCart[0].idx,
        desc: lines[0].description,
        items: lines.map((l, idx) => ({ id: 'i-' + Date.now() + '-' + idx, ...l })),
        t: total,
        due: pmode === 'credit' ? day(7) : day(0),
        created_at: day(0),
        draft: false,
        pay: payAmt > 0 ? [{ id: 'pay-' + Date.now(), a: payAmt, m: method, d: day(0), r: 'POS' }] : []
      });
      await deductStockForItems(cartSnapshot);
      S.posCart = [];
      return;
    }

    const inv = ok(
      await S.db.from('invoices')
        .insert({ workspace_id: S.WS, client_id: dbClientId, number: createdNum, due_date: pmode === 'credit' ? day(7) : day(0) })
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
  }, pmode === 'credit' ? 'تم تسجيل الفاتورة الآجلة ✓' : 'تم إتمام البيع وإصدار الإيصال ✓').then(() => {
    if (createdNum && window.show) setTimeout(() => window.show(createdNum), 180);
  });
}

export function copyPayCardText() {
  const shareTxt = [
    `حسابات الدفع لـ ${S.BIZ}:`,
    ...payLines(),
    'يرجى إرسال رقم العملية بعد التحويل للتأكيد السريع. شكرًا لتعاملكم معنا!'
  ].join('\n');
  navigator.clipboard.writeText(shareTxt).then(() => toast('تم نسخ حسابات الدفع ✓')).catch(() => toast('تعذر النسخ'));
}

/* --- 2. Digital Payment Card (Bankily / Sedad / Masrvi) --- */
export function paymentCardModal() {
  const accounts = [
    ['Bankily', S.BZ.bankily],
    ['Sedad', S.BZ.sedad],
    ['Masrvi', S.BZ.masrvi],
    ['الهاتف', S.BZ.phone]
  ].filter(([, v]) => v);

  const shareTxt = [
    `حسابات الدفع لـ ${S.BIZ}:`,
    ...payLines(),
    'يرجى إرسال رقم العملية بعد التحويل للتأكيد السريع. شكرًا لتعاملكم معنا!'
  ].join('\n');

  open_(`
    <div class="row-start" style="gap:10px;margin-bottom:10px">
      <span class="set-ico acc">${ico('card', 20)}</span>
      <div>
        <h2 style="margin:0">${t('pay_card')}</h2>
        <div class="mut">شارك حسابات Bankily وSedad وMasrvi بضغطة واحدة</div>
      </div>
    </div>

    <div class="pay-card-3d">
      <div class="row">
        <div>
          <strong style="font-size:20px;color:#fff">${esc(S.BIZ)}</strong>
          <div style="color:#cfe2e6;font-size:12.5px">${esc(S.BZ.address || 'موريتانيا · حسابات التحويل الرسمية')}</div>
        </div>
        <span class="chip-gold"></span>
      </div>

      ${accounts.length
        ? `<div class="pay-card-nums">
            ${accounts.map(([lbl, num]) => `
              <button type="button" class="pay-num-row" onclick="navigator.clipboard.writeText('${esc(num)}');toast('تم نسخ رقم ${esc(lbl)}')">
                <span>${esc(lbl)}</span>
                <strong dir="ltr">${esc(num)}</strong>
              </button>
            `).join('')}
          </div>`
        : `<p style="color:#cfe2e6;margin:18px 0">لم تُضف أرقام Bankily أو Sedad بعد.</p>`
      }
    </div>

    <div class="row-start mt-2">
      ${accounts.length
        ? `<button class="p" onclick="copyPayCardText()">نسخ الكل</button>
           <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(shareTxt)}">مشاركة واتساب</a>
           <button class="acc" onclick="downloadPayCardPNG()">تنزيل PNG ${proTag()}</button>`
        : ''
      }
      <button onclick="bizForm()">تعديل الحسابات</button>
    </div>
  `);
}

export async function downloadPayCardPNG() {
  if (!requirePro(
    'تنزيل بطاقة الدفع الرقمية كصورة PNG',
    'حمّل بطاقة دفع فاخرة بشعارك وأرقام بنكيلي وسداد ومصرفي لإرسالها مباشرة في واتساب — حصرية للباقة الاحترافية.'
  )) return;

  const p = (S.BR && isPro()) ? pal(S.BR) : { dk: '#0b3a46', lt: '#f7f4ee', ac: '#f5a623' };
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 680;
  const g = c.getContext('2d');
  const ft = (S.BR && isPro()) ? font(S.BR.heading_font) : 'Tajawal';
  await document.fonts.load(`700 54px "${ft}"`, S.BIZ);

  const grad = g.createLinearGradient(0, 0, 1080, 680);
  grad.addColorStop(0, p.dk);
  grad.addColorStop(1, '#061f26');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1080, 680);

  g.fillStyle = p.ac;
  g.fillRect(0, 0, 1080, 18);
  g.fillRect(0, 662, 1080, 18);

  g.direction = 'rtl';
  g.textAlign = 'right';
  let x = 1000;
  if (S.BR && isPro()) {
    const im = new Image();
    im.src = logoURL(S.BR);
    try {
      await im.decode();
      g.fillStyle = '#fff';
      g.fillRect(855, 65, 145, 145);
      g.drawImage(im, 870, 80, 115, 115);
      x = 825;
    } catch (_) {}
  }

  g.fillStyle = '#ffffff';
  g.font = `700 60px "${ft}",Tajawal`;
  g.fillText(S.BIZ, x, 138, x - 60);
  g.fillStyle = '#cfe2e6';
  g.font = `400 32px "${ft}",Tajawal`;
  g.fillText('حسابات الدفع والتحويل الرسمية', x, 195, x - 60);

  const lines = payLines();
  let y = 310;
  for (const line of lines.slice(0, 5)) {
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.fillRect(70, y - 48, 940, 68);
    g.fillStyle = '#ffca63';
    g.font = '700 36px Tajawal';
    g.fillText(line, 980, y, 880);
    y += 82;
  }

  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = 'rawaj-payment-card.png';
  a.click();
  toast('تم تنزيل بطاقة الدفع الرقمية');
}

/* --- 3. Monthly Revenue Goal Modal --- */
export function goalForm() {
  const cur = getGoal();
  open_(`
    <h2>هدف المبيعات الشهري 🎯</h2>
    <p class="mut">حدد المبلغ الذي تطمح لتحصيله هذا الشهر ليتابع رَواج تقدمك يوميًا.</p>
    <form onsubmit="saveGoal(event)">
      <label>الهدف الشهري (بالأوقية)
        <input name="g" type="number" min="0" step="100" value="${cur || 50000}" required>
      </label>
      <div class="row-start mt-1">
        <button type="button" class="sm" onclick="this.form.g.value=30000">30,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=50000">50,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=100000">100,000</button>
        <button type="button" class="sm" onclick="this.form.g.value=250000">250,000</button>
      </div>
      <button class="p mt-2" style="width:100%">حفظ الهدف</button>
    </form>
  `);
}

export function saveGoal(e) {
  e.preventDefault();
  setGoalVal(+e.target.g.value);
  document.getElementById('dlg').close();
  window.render();
  toast('تم تحديث هدف المبيعات الشهري');
}
