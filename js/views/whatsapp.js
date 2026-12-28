import { S, isPro, clientName, load } from '../state.js';
import { esc, f, day, toast } from '../utils.js';
import { showUpgrade } from '../plans.js';

const SIM_CHIPS = [
  'السلام عليكم، ما هي خدماتكم وأسعاركم؟',
  'أريد طلب تصوير منتجات احترافي',
  'أريد 2 من طباعة كروت وبانرات محل'
];

export function pendingWaDrafts() {
  return S.V.filter(v =>
    v.draft && (
      String(v.desc || '').includes('[واتساب]') ||
      (v.items || []).some(it => String(it.description || '').includes('[واتساب]'))
    )
  );
}

export function pendingWaAlertHTML() {
  const list = pendingWaDrafts();
  if (!list.length) return '';
  return `
    <div class="card wa-alert-card mt-2">
      <div class="row" style="margin-bottom:8px">
        <div class="row-start">
          <div class="tile-3d sm"><img src="assets/ico-whatsapp.jpg" alt=""></div>
          <div>
            <strong style="font-size:15.5px">طلبات واتساب بانتظار موافقتك (${list.length})</strong>
            <div class="mut">راجع الطلب واعتمد الفاتورة بضغطة واحدة</div>
          </div>
        </div>
      </div>
      ${list.map(v => `
        <div class="row" style="padding:8px 0;border-top:1px solid var(--line)">
          <div>
            <strong>${esc(v.n)} · ${esc(clientName(v.c))}</strong>
            <div class="mut">${esc(v.desc)} · <strong>${f(v.t)}</strong></div>
          </div>
          <div class="row-start">
            <button class="sm p" onclick="issue('${v.n}')">موافقة واعتماد</button>
            <button class="sm" onclick="show('${v.n}')">معاينة</button>
            <button class="sm danger" onclick="delDraft('${v.n}')">رفض</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

export async function loadWhatsApp() {
  if (S.DEMO || !isPro() || !S.db || !S.WS) return;
  try {
    const r = await S.db.rpc('get_whatsapp_status', { w: S.WS });
    if (!r.error && r.data) {
      S.WA = { ...S.WA, ...r.data, loaded: true };
      if (S.tab === 8) window.render();
    }
  } catch (_) {
    // Migration may not have been run on Supabase yet
    S.WA.loaded = true;
  }
}

export function whatsappView() {
  if (!isPro()) {
    return `
      <section class="app-hero" style="margin-bottom:14px">
        <div>
          <span class="pro-pill lg">حصري للباقة الاحترافية · PRO</span>
          <h2 style="margin-top:8px">وكيل واتساب الذكي لمتجرك</h2>
          <p>يرد تلقائيًا على زبائنك بالعربية من خدماتك وأسعارك الحقيقية فقط، ويحجز الطلبات ويحوّلها إلى فواتير في رَواج!</p>
          <button class="acc" onclick="showUpgrade('وكيل واتساب الذكي للباقة الاحترافية','اربط رقم واتساب بزنس الخاص بمتجرك، ودع الوكيل يرد بالعربية ويأخذ الطلبات وينشئ الفواتير تلقائيًا أو بعد موافقتك (40 رسالة شهريًا).')">افتح وكيل واتساب في PRO</button>
        </div>
        <div class="hero-art-stage" style="display:flex;justify-content:center">
          <div class="tile-3d" style="width:136px;height:136px;border-radius:32px;padding:10px">
            <img src="assets/ico-whatsapp.jpg" alt="وكيل واتساب">
          </div>
        </div>
      </section>

      <div class="grid">
        <div class="card">
          <strong>💬 ردود عربية بأسعارك الحقيقية</strong>
          <p class="mut" style="margin:6px 0 0">يقرأ خدماتك وأسعارك مباشرة من قاعدة البيانات ولا يخترع أي سعر أبدًا.</p>
        </div>
        <div class="card">
          <strong>🧾 فواتير بموافقتك أو تلقائيًا</strong>
          <p class="mut" style="margin:6px 0 0">تختار بنفسك: هل يسألك لموافقة كل طلب (مسودة) أم يعتمد الفاتورة فورًا.</p>
        </div>
        <div class="card">
          <strong>🔐 ربط مشفّر وآمن تمامًا</strong>
          <p class="mut" style="margin:6px 0 0">رمز Meta Access Token يُشفّر على الخادم (AES-256-GCM) ولا يظهر أبدًا في الواجهة.</p>
        </div>
        <div class="card">
          <strong>📊 40 رسالة ذكية كل شهر</strong>
          <p class="mut" style="margin:6px 0 0">مع سجل كامل لمحادثات الزبائن وتحكم فوري بالتشغيل والإيقاف.</p>
        </div>
      </div>
    `;
  }

  const waCfg = S.WA;
  const used = Number(waCfg.monthly_used || 0);
  const limit = Number(waCfg.monthly_limit || 40);
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const webhookUrl = `${location.origin}/api/whatsapp/webhook`;
  const isCloudRun = /\.(run\.app|cloud\.run)$|localhost|127\.0\.0\.1/.test(location.hostname);

  const statusBadge = !waCfg.admin_enabled
    ? '<span class="tag overdue">موقوف من إدارة رَواج</span>'
    : waCfg.shop_enabled && (waCfg.has_token || S.DEMO)
      ? '<span class="tag paid">شغّال ويرد على الزبائن ✓</span>'
      : '<span class="tag draft">متوقف — فعّله أدناه</span>';

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-whatsapp.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">وكيل واتساب الذكي</h2>
          <div class="mut">يرد من خدماتك الحقيقية (${S.P.length} خدمات) ويُنشئ الفواتير</div>
        </div>
      </div>
      ${statusBadge}
    </div>

    ${pendingWaAlertHTML()}

    <div class="card mt-2">
      <div class="row">
        <strong>الاستهلاك الشهري للوكيل</strong>
        <strong class="${used >= limit ? 'overdue' : 'paid'}">${used} / ${limit} رسالة</strong>
      </div>
      <div class="bar-wrap" style="margin-bottom:4px">
        <div class="bar"><i style="width:${pct}%;${used >= limit ? 'background:var(--bad)' : ''}"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="mut">يتجدد الحد تلقائيًا بداية كل شهر ميلادي (${limit} رسالة/شهر للباقة الاحترافية).</div>
    </div>

    <div class="card mt-2">
      <strong style="display:block;margin-bottom:4px">طريقة اعتماد فواتير طلبات واتساب</strong>
      <p class="mut" style="margin:0 0 8px">اختر هل يسألك الوكيل لموافقة كل فاتورة أم يعتمدها تلقائيًا:</p>
      <div class="seg-tabs" id="waIssueTabs">
        <button type="button" class="${!waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(false)">يسألني كل مرة (موافقة التاجر)</button>
        <button type="button" class="${waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(true)">اعتماد تلقائي فوري</button>
      </div>

      <div class="row mt-2" style="padding-top:10px;border-top:1px solid var(--line)">
        <div>
          <strong>حالة الوكيل لمتجرك</strong>
          <div class="mut">${waCfg.shop_enabled ? 'الوكيل نشط وجاهز للرد على رسائل واتساب' : 'الوكيل متوقف حاليًا ولن يرد تلقائيًا'}</div>
        </div>
        <button type="button" class="sm ${waCfg.shop_enabled ? 'danger' : 'p'}" onclick="toggleWaShop()">${waCfg.shop_enabled ? 'إيقاف الوكيل' : 'تشغيل الوكيل'}</button>
      </div>
    </div>

    <div class="card mt-2">
      <div class="row">
        <strong>ربط Meta WhatsApp Cloud API</strong>
        <span class="tag ${waCfg.has_token ? 'paid' : 'draft'}">${waCfg.has_token ? 'رمز مشفّر محفوظ 🔒' : 'غير مربوط بعد'}</span>
      </div>
      <p class="mut" style="margin:6px 0">رابط Webhook لإدخاله في إعدادات تطبيق Meta:</p>
      <div class="row" style="background:var(--surface-2);padding:8px 10px;border-radius:12px;margin-bottom:10px">
        <code dir="ltr" style="font-size:12.5px;overflow-wrap:anywhere;flex:1">${esc(webhookUrl)}</code>
        <button type="button" class="sm" onclick="navigator.clipboard.writeText('${esc(webhookUrl)}');toast('تم نسخ رابط Webhook')">نسخ</button>
      </div>
      ${!isCloudRun ? `<p class="mut" style="font-size:12px;margin-top:-4px;margin-bottom:10px">ملاحظة: عند النشر على Google Cloud Run سيظهر هنا رابط <code>.cloud.run/api/whatsapp/webhook</code> الحي تلقائيًا.</p>` : ''}

      <form onsubmit="saveWaConfig(event)">
        <label>معرّف رقم واتساب (Phone Number ID)
          <input name="phone_number_id" dir="ltr" inputmode="numeric" value="${esc(waCfg.phone_number_id || '')}" placeholder="مثال: 109876543210987">
        </label>
        <label>رقم واتساب المحل (للعرض)
          <input name="display_phone" dir="ltr" inputmode="tel" value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22246123456">
        </label>
        <label>رمز الوصول (Meta Access Token — يُشفّر على الخادم فقط)
          <input name="access_token" type="password" dir="ltr" autocomplete="off" placeholder="${waCfg.has_token ? '•••••••• (محفوظ ومشفّر — اتركه فارغًا للإبقاء عليه)' : 'الصق Meta Access Token هنا'}">
        </label>
        <label>ترحيب وملاحظات للوكيل (اختياري)
          <textarea name="greeting" rows="2" maxlength="400" placeholder="مثال: نعمل يوميًا من 9 صباحًا حتى 10 مساءً مع توصيل داخل نواكشوط">${esc(waCfg.greeting || '')}</textarea>
        </label>
        <button class="p mt-1" style="width:100%">حفظ إعدادات وكيل واتساب المشفّرة</button>
      </form>
    </div>

    <div class="card mt-2">
      <strong>جرّب وكيل واتساب الآن (محاكاة حية بأسعارك الحقيقية)</strong>
      <p class="mut" style="margin:4px 0 8px">اكتب رسالة وكأنك زبون على واتساب لترى الرد وإنشاء الفاتورة فورًا:</p>
      <div class="chips">${SIM_CHIPS.map((c, i) => `<button type="button" onclick="pickWaSimChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="runWaSim(event)" class="mt-1">
        <div class="row" style="gap:8px;flex-wrap:nowrap">
          <input id="waSimInput" name="msg" required maxlength="500" placeholder="مثال: أريد طلب تصوير منتجات احترافي" style="flex:1;min-width:0">
          <button class="acc" id="waSimBtn">إرسال</button>
        </div>
      </form>
      <div id="waChatLog" class="mt-2">
        ${(waCfg.messages || []).length
          ? waCfg.messages.slice(0, 12).slice().reverse().map(m => `
              <div class="msg ${m.direction === 'in' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.direction === 'in' ? esc(m.customer_name || m.customer_phone || 'زبون') : 'وكيل واتساب 🤖'}</div>
                ${esc(m.body)}
              </div>
            `).join('')
          : '<p class="mut" style="margin:6px 0 0">ستظهر هنا محادثات وكيل واتساب الأخيرة مع زبائنك.</p>'
        }
      </div>
    </div>
  `;
}

export function pickWaSimChip(i) {
  const inp = document.getElementById('waSimInput');
  if (inp) {
    inp.value = SIM_CHIPS[i];
    inp.focus();
  }
}

export async function setWaAutoIssue(autoIssue) {
  S.WA.auto_issue = Boolean(autoIssue);
  if (S.DEMO) {
    window.render();
    toast(autoIssue ? 'تم التبديل: اعتماد تلقائي فوري لفواتير واتساب' : 'تم التبديل: سيسألك الوكيل للموافقة قبل اعتماد كل فاتورة');
    return;
  }
  try {
    const r = await S.db.rpc('update_whatsapp_prefs', {
      w: S.WS,
      p_shop_enabled: Boolean(S.WA.shop_enabled),
      p_auto_issue: Boolean(autoIssue),
      p_greeting: S.WA.greeting || ''
    });
    if (r.error) throw r.error;
    window.render();
    toast(autoIssue ? 'تم التفعيل: اعتماد تلقائي فوري' : 'تم التفعيل: موافقة التاجر قبل الاعتماد');
  } catch (e) {
    toast(e.message || 'تأكد من تشغيل ملف supabase/whatsapp_agent.sql أولًا');
  }
}

export async function toggleWaShop() {
  if (!S.WA.admin_enabled) return toast('تم إيقاف الوكيل لهذا الحساب من إدارة رَواج');
  S.WA.shop_enabled = !S.WA.shop_enabled;
  if (S.DEMO) {
    window.render();
    toast(S.WA.shop_enabled ? 'تم تشغيل وكيل واتساب' : 'تم إيقاف وكيل واتساب');
    return;
  }
  try {
    const r = await S.db.rpc('update_whatsapp_prefs', {
      w: S.WS,
      p_shop_enabled: Boolean(S.WA.shop_enabled),
      p_auto_issue: Boolean(S.WA.auto_issue),
      p_greeting: S.WA.greeting || ''
    });
    if (r.error) throw r.error;
    window.render();
    toast(S.WA.shop_enabled ? 'تم تشغيل وكيل واتساب' : 'تم إيقاف وكيل واتساب');
  } catch (e) {
    S.WA.shop_enabled = !S.WA.shop_enabled;
    toast(e.message || 'تعذر تحديث الحالة');
  }
}

export async function saveWaConfig(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  if (S.DEMO) {
    S.WA.phone_number_id = x.phone_number_id.trim() || '109876543210987';
    S.WA.display_phone = x.display_phone.trim();
    if (x.access_token.trim()) S.WA.has_token = true;
    S.WA.greeting = x.greeting.trim();
    S.WA.shop_enabled = true;
    window.render();
    toast('تم حفظ إعدادات وكيل واتساب المشفّرة (معاينة)');
    return;
  }

  try {
    const { data: { session } } = await S.db.auth.getSession();
    const resp = await fetch('/api/whatsapp/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`
      },
      body: JSON.stringify({
        workspace_id: S.WS,
        phone_number_id: x.phone_number_id.trim(),
        display_phone: x.display_phone.trim(),
        access_token: x.access_token.trim(),
        shop_enabled: S.WA.shop_enabled || Boolean(x.phone_number_id.trim()),
        auto_issue: Boolean(S.WA.auto_issue),
        greeting: x.greeting.trim()
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'تأكد من تشغيل التطبيق على خادم Cloud Run لحفظ الرمز المشفّر');
    await loadWhatsApp();
    toast('تم حفظ وربط رقم واتساب المشفّر بنجاح 🔒');
  } catch (err) {
    toast(err.message || 'تعذر الاتصال بخادم Cloud Run');
  }
}

function localCatalogSimulate(msg) {
  const norm = msg.toLowerCase();
  const wantsOrder = /(أريد|اريد|اطلب|أطلب|احجز|أحجز|ابغى|أبغى|سجل لي|اعمل لي|بغيت|نريد)/.test(norm);
  const matched = [];
  for (const s of S.P) {
    const tokens = String(s.name || '').toLowerCase().split(/\s+/).filter(w => w.length >= 3);
    const hits = tokens.filter(t => norm.includes(t)).length;
    if (norm.includes(String(s.name || '').toLowerCase()) || hits >= Math.min(2, tokens.length)) {
      const qm = msg.match(/(\d+)/);
      const qty = qm ? Math.min(99, Math.max(1, Number(qm[1]))) : 1;
      matched.push({ svc: s, qty });
    }
  }
  if (wantsOrder && matched.length) {
    const total = matched.reduce((a, m) => a + m.svc.price * m.qty, 0);
    const lines = matched.map(m => `• ${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''}: ${f(m.svc.price * m.qty)}`).join('\n');
    const nextNum = 'RW-' + (Math.max(100, ...S.V.map(v => +v.n.slice(3) || 0)) + 1);
    const inv = {
      id: 'v-wa-' + Date.now(),
      n: nextNum,
      c: 0,
      p: S.P.indexOf(matched[0].svc),
      desc: `${matched[0].svc.name}${matched[0].qty > 1 ? ` (×${matched[0].qty})` : ''} [واتساب]`,
      items: matched.map((m, idx) => ({
        id: 'iwa-' + Date.now() + '-' + idx,
        service_id: m.svc.id,
        description: `${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''} [واتساب]`,
        unit_price: m.svc.price * m.qty
      })),
      t: total,
      due: day(3),
      created_at: day(0),
      draft: !S.WA.auto_issue,
      pay: []
    };
    S.V.push(inv);
    return {
      reply: `مرحبًا بك في ${S.BIZ}!\nتم استلام طلبك بالأسعار المعتمدة:\n${lines}\nالإجمالي: ${f(total)}\n🧾 رقم الفاتورة: ${nextNum} ${inv.draft ? '(مسودة بانتظار موافقة التاجر)' : '(معتمدة تلقائيًا ✓)'}`,
      invoice: inv
    };
  }
  const cat = S.P.map(s => `• ${s.name}: ${f(s.price)}`).join('\n');
  return {
    reply: `أهلًا بك في ${S.BIZ}!\nخدماتنا وأسعارنا الحقيقية المعتمدة:\n${cat}\nأرسل «أريد طلب ...» وسأجهّز فاتورتك فورًا.`,
    invoice: null
  };
}

export async function runWaSim(e) {
  e.preventDefault();
  const msg = e.target.msg.value.trim();
  if (!msg) return;
  if (!S.WA.admin_enabled) return toast('الوكيل موقوف لهذا الحساب من الإدارة');
  if ((S.WA.monthly_used || 0) >= (S.WA.monthly_limit || 40)) {
    return toast('وصلت إلى حد 40 رسالة لوكيل واتساب هذا الشهر.');
  }

  e.target.msg.value = '';

  if (S.DEMO) {
    const res = localCatalogSimulate(msg);
    S.WA.messages = [
      { direction: 'out', body: res.reply, customer_name: 'زبون واتساب', created_at: new Date().toISOString() },
      { direction: 'in', body: msg, customer_name: 'زبون واتساب', created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    S.WA.monthly_used = (S.WA.monthly_used || 0) + 1;
    window.render();
    if (res.invoice) {
      toast(res.invoice.draft ? `أُنشئت مسودة ${res.invoice.n} بانتظار موافقتك!` : `أُصدرت الفاتورة ${res.invoice.n} تلقائيًا ✓`);
    }
    return;
  }

  const btn = document.getElementById('waSimBtn');
  if (btn) btn.disabled = true;
  try {
    const { data: { session } } = await S.db.auth.getSession();
    const resp = await fetch('/api/whatsapp/simulate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`
      },
      body: JSON.stringify({
        workspace_id: S.WS,
        message: msg,
        create_order: true
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'تعذر الاتصال بخادم المحاكاة');
    S.WA.messages = [
      { direction: 'out', body: data.reply, customer_name: 'تجربة', created_at: new Date().toISOString() },
      { direction: 'in', body: msg, customer_name: 'تجربة', created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    if (data.invoice) {
      await load();
      toast(data.invoice.is_draft ? `أُنشئت مسودة ${data.invoice.number} بانتظار موافقتك` : `أُصدرت ${data.invoice.number} تلقائيًا ✓`);
    } else {
      window.render();
    }
  } catch (err) {
    toast(err.message || 'تعمل المحاكاة الحية على خادم Cloud Run');
  } finally {
    if (btn) btn.disabled = false;
  }
}
