import { S, isPro, payLines, run, getGoal, setGoalVal, deductStockForItems } from '../state.js';
import { esc, f, M, day, open_, ok, opts, pal, font, logoURL, toast } from '../utils.js';
import { requirePro, proTag } from '../plans.js';

/* --- 1. Quick POS (Instant Sale / الكاشير السريع) [PRO] --- */
export function quickPOS(trialAllowed = false) {
  if (!trialAllowed && !requirePro(
    'كاشير البيع السريع (نقطة البيع الفورية)',
    'أتمّ عمليات البيع وأصدر فاتورة وإيصالًا فوريًا خلال 5 ثوانٍ مع دعم بنكيلي وسداد ومصرفي — حصريًا في الباقة الاحترافية.',
    () => quickPOS(true)
  )) return;

  if (!S.C.length || !S.P.length) {
    return open_(`
      <h2>تجهيز الكاشير السريع</h2>
      <p class="mut">أضف عميلًا واحدًا وخدمة/منتجًا واحدًا على الأقل لاستخدام الكاشير السريع.</p>
      <div class="row-start mt-2">
        ${!S.C.length ? '<button class="p" onclick="dlg.close();go(3);clientForm()">+ إضافة عميل</button>' : ''}
        ${!S.P.length ? '<button class="p" onclick="dlg.close();go(2);itemForm()">+ إضافة خدمة</button>' : ''}
      </div>
    `);
  }

  S.posCart = [];
  renderPOSModal();
}

function renderPOSModal() {
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  open_(`
    <div class="row-start" style="margin-bottom:10px">
      <div class="tile-3d sm"><img src="assets/ico-pos.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">كاشير البيع السريع ⚡</h2>
        <div class="mut">اضغط على الخدمات لإضافتها ثم أتمّ البيع فورًا</div>
      </div>
    </div>

    <div class="pos-grid">
      ${S.P.map((p, i) => {
        const inCart = S.posCart.find(x => x.idx === i);
        return `
          <button type="button" class="pos-chip ${inCart ? 'on' : ''}" onclick="posTap(${i})">
            <span class="pos-name">${esc(p.name)}</span>
            <strong class="pos-price">${f(p.price)}</strong>
            ${inCart ? `<span class="pos-qty">×${inCart.qty}</span>` : ''}
          </button>
        `;
      }).join('')}
    </div>

    <div class="card mt-2" style="background:var(--surface-2);padding:12px">
      ${S.posCart.length
        ? S.posCart.map((it, idx) => `
            <div class="row" style="padding:5px 0;border-bottom:1px solid var(--line)">
              <span style="font-size:13.5px"><strong>${esc(it.name)}</strong> <span class="mut">(${f(it.price)})</span></span>
              <div class="row-start">
                <button type="button" class="sm" onclick="posQty(${idx},-1)">−</button>
                <strong style="min-width:20px;text-align:center">${it.qty}</strong>
                <button type="button" class="sm" onclick="posQty(${idx},1)">+</button>
              </div>
            </div>
          `).join('')
        : '<p class="mut" style="margin:0;text-align:center">اختر خدمة أو منتجًا من الأعلى للبدء</p>'
      }
      <div class="row mt-1" style="padding-top:6px">
        <strong>الإجمالي</strong>
        <strong style="font-size:19px;color:var(--pri)">${f(total)}</strong>
      </div>
    </div>

    <form onsubmit="posCheckout(event)" class="mt-2">
      <label>العميل
        <select name="c">${opts(S.C.map(c => c[0]), 0)}</select>
      </label>
      <strong style="display:block;font-size:13.5px;margin:8px 0 6px">طريقة الدفع</strong>
      <input type="hidden" id="posMethodVal" name="m" value="bankily">
      <div class="method-pills" data-for="posMethodVal">
        ${Object.entries(M).map(([k, lbl]) => `
          <button type="button" class="method-pill ${k === 'bankily' ? 'on' : ''}" onclick="pickMethod('posMethodVal','${k}',this)">${lbl}</button>
        `).join('')}
      </div>
      <label>نوع الدفع
        <select name="pmode" onchange="document.getElementById('posPartWrap').hidden=this.value!=='partial'">
          <option value="full">دفع كامل</option>
          <option value="partial">دفع جزئي</option>
        </select>
      </label>
      <div id="posPartWrap" hidden>
        <label>المبلغ المدفوع الآن (جزئي)
          <input name="part_amt" type="number" min="1" max="${Math.max(1, total)}" step="0.01" placeholder="أدخل المبلغ المدفوع">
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

export function posQty(cartIdx, delta) {
  const it = S.posCart[cartIdx];
  if (!it) return;
  it.qty += delta;
  if (it.qty <= 0) S.posCart.splice(cartIdx, 1);
  renderPOSModal();
}

export function posCheckout(e) {
  e.preventDefault();
  if (!S.posCart.length) return toast('اختر خدمة أو منتجًا أولًا');
  const form = e.target;
  const clientIdx = +form.c.value;
  const method = form.m.value;
  const pmode = form.pmode.value;
  const total = S.posCart.reduce((a, it) => a + it.qty * it.price, 0);
  const payAmt = pmode === 'partial' ? +form.part_amt.value : total;
  if (!(payAmt > 0) || payAmt > total) return toast('أدخل مبلغ دفع صحيح');

  let createdNum = '';
  run(async () => {
    const nextNum = () => 'RW-' + (Math.max(100, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);
    const lines = S.posCart.map(it => ({
      service_id: it.id,
      description: it.qty > 1 ? `${it.name} (×${it.qty})` : it.name,
      unit_price: it.qty * it.price
    }));

    const cartSnapshot = S.posCart.map(it => ({ service_id: it.id, description: it.name, qty: it.qty }));

    if (S.DEMO) {
      createdNum = nextNum();
      S.V.push({
        id: 'v-' + Date.now(),
        n: createdNum,
        c: clientIdx,
        p: S.posCart[0].idx,
        desc: lines[0].description,
        items: lines.map((l, idx) => ({ id: 'i-' + Date.now() + '-' + idx, ...l })),
        t: total,
        due: day(0),
        created_at: day(0),
        draft: false,
        pay: [{ a: payAmt, m: method, d: day(0), r: 'POS' }]
      });
      await deductStockForItems(cartSnapshot);
      S.posCart = [];
      return;
    }

    let dbMax = 0;
    try {
      const latest = await S.db.from('invoices').select('number').order('number', { ascending: false }).limit(1);
      dbMax = latest.data?.[0] ? +String(latest.data[0].number).slice(3) || 0 : 0;
    } catch (_) {}
    createdNum = 'RW-' + (Math.max(100, dbMax, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);

    const inv = ok(
      await S.db.from('invoices')
        .insert({ workspace_id: S.WS, client_id: S.C[clientIdx][4], number: createdNum, due_date: day(0) })
        .select()
        .single()
    );
    const r = await S.db.from('invoice_items').insert(lines.map(l => ({ workspace_id: S.WS, invoice_id: inv.id, ...l })));
    if (r.error) {
      await S.db.from('invoices').delete().eq('id', inv.id);
      throw r.error;
    }
    ok(await S.db.from('invoices').update({ is_draft: false }).eq('id', inv.id));
    ok(await S.db.from('payments').insert({
      workspace_id: S.WS,
      invoice_id: inv.id,
      amount: payAmt,
      method,
      reference: 'POS',
      paid_at: day(0)
    }));
    await deductStockForItems(cartSnapshot);
    S.posCart = [];
  }, 'تم إتمام البيع وإصدار الإيصال ⚡').then(() => {
    if (createdNum && window.show) setTimeout(() => window.show(createdNum), 180);
  });
}

export function copyPayCardText() {
  const shareTxt = [
    `حسابات الدفع لـ ${S.BIZ}:`,
    ...payLines(),
    'يرجى إرسال لقطة الشاشة بعد التحويل. شكرًا لتعاملكم معنا!'
  ].join('\n');
  navigator.clipboard.writeText(shareTxt).then(() => toast('تم نسخ حسابات الدفع ✓')).catch(() => toast('تعذر النسخ'));
}

/* --- 2. Digital Payment Card (Bankily / Sedad / Masrvi) --- */
export function paymentCardModal() {
  const accounts = [
    ['بنكيلي', S.BZ.bankily],
    ['السداد', S.BZ.sedad],
    ['مصرفي', S.BZ.masrvi],
    ['الهاتف', S.BZ.phone]
  ].filter(([, v]) => v);

  const shareTxt = [
    `حسابات الدفع لـ ${S.BIZ}:`,
    ...payLines(),
    'يرجى إرسال لقطة الشاشة بعد التحويل. شكرًا لتعاملكم معنا!'
  ].join('\n');

  open_(`
    <div class="row-start" style="margin-bottom:10px">
      <div class="tile-3d sm"><img src="assets/ico-paycard.jpg" alt=""></div>
      <div>
        <h2 style="margin:0">بطاقة الدفع الرقمية</h2>
        <div class="mut">شارك حسابات بنكيلي وسداد ومصرفي بضغطة واحدة</div>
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
        : `<p style="color:#cfe2e6;margin:18px 0">لم تُضف أرقام بنكيلي أو سداد بعد.</p>`
      }
    </div>

    <div class="row-start mt-2">
      ${accounts.length
        ? `<button class="p" onclick="copyPayCardText()">نسخ الكل</button>
           <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(shareTxt)}">مشاركة واتساب</a>
           <button class="acc" onclick="downloadPayCardPNG()">تنزيل كصورة PNG ${proTag()}</button>`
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
