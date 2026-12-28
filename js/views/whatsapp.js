import { S, isPro, clientName, load } from '../state.js';
import { esc, f, day, toast, apiUrl, getApiBase, setApiBase, formatChatHTML, waNum } from '../utils.js';
import { LIMITS, showUpgrade, proTrialUsed, proTrialLeft, consumeProTrial, upgradeWaLink } from '../plans.js';

const SIM_CHIPS = [
  'السلام عليكم، ما هي خدماتكم وأسعاركم؟',
  'أريد طلب تصوير منتجات احترافي',
  'أريد 2 من طباعة كروت وبانرات محل'
];

let QR_POLL = null;

function stopQrPoll() {
  if (QR_POLL) {
    clearInterval(QR_POLL);
    QR_POLL = null;
  }
}

function demoQrSvgDataUrl() {
  // Crisp decorative QR matrix SVG for interactive preview
  const cells = [
    '111111101011001111111',
    '100000100100101000001',
    '101110101101001011101',
    '101110100011101011101',
    '101110101010001011101',
    '100000101101101000001',
    '111111101010101111111',
    '000000001100100000000',
    '101101110110110101101',
    '010010001001001010010',
    '110110111010110110110',
    '001001010101001001001',
    '101110101110110101110',
    '000000001001000010010',
    '111111101101101011011',
    '100000100010001000100',
    '101110101101111101110',
    '101110100110001010001',
    '101110101001101101101',
    '100000101100100010010',
    '111111100111011011101'
  ];
  let rects = '';
  cells.forEach((row, y) => {
    [...row].forEach((c, x) => {
      if (c === '1') rects += `<rect x="${x + 2}" y="${y + 2}" width="1" height="1" rx="0.22"/>`;
    });
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25"><rect width="25" height="25" fill="#fff"/><g fill="#0b3a46">${rects}</g></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export async function checkServerHealth() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const resp = await fetch(apiUrl('/health'), { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const h = await resp.json().catch(() => null);
      if (h && h.ok && h.service === 'rawaj-app') {
        S.WA.server_online = true;
        S.WA.server_checked = true;
        S.WA.brand_agent_ready = Boolean(h.invoice_agent_ready ?? h.brand_agent_ready ?? h.ai_configured);
        return true;
      }
    }
  } catch (_) {}
  S.WA.server_online = false;
  S.WA.server_checked = true;
  S.WA.brand_agent_ready = false;
  return false;
}

function hasConfiguredBackend() {
  return Boolean(getApiBase()) || !/\.github\.io$/i.test(location.hostname);
}

export async function saveApiServer(e) {
  e.preventDefault();
  const raw = (e.target.api_url?.value || '').trim();
  if (raw && !/^https?:\/\/.+/i.test(raw)) {
    return toast('أدخل رابط خادم صالحًا يبدأ بـ https://');
  }
  setApiBase(raw);
  const okLive = await checkServerHealth();
  if (okLive) {
    S.WA.qr_error = '';
    toast('تم ربط خادم رَواج الحي بنجاح ✓ رمز QR جاهز الآن!');
    if (document.getElementById('dlg')?.open) document.getElementById('dlg').close();
    await loadWhatsApp();
  } else {
    toast(raw ? 'تعذر الوصول للخادم — تأكد من الرابط وتفعيل CORS' : 'تمت العودة للخادم الافتراضي');
  }
  window.render();
}

export function previewQrFlow() {
  S.WA.connection_mode = 'qr';
  S.WA.qr_status = 'qr';
  S.WA.qr_connected = false;
  S.WA.qr_pairing_code = null;
  S.WA.qr_error = '';
  S.WA.qr_data_url = demoQrSvgDataUrl();
  window.render();
  toast('معاينة تفاعلية لتدفق رمز QR — اربط خادم Cloud Run أو Render للمسح الحقيقي');
}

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
  if (S.DEMO) return;
  if (!S.db || !S.WS) return;

  await checkServerHealth();

  try {
    const r = await S.db.rpc('get_whatsapp_status', { w: S.WS });
    if (!r.error && r.data) {
      S.WA = { ...S.WA, ...r.data, loaded: true };
    }
  } catch (_) {
    S.WA.loaded = true;
  }

  if (S.WA.server_online && (isPro() || proTrialLeft() > 0)) {
    try {
      const { data: { session } } = await S.db.auth.getSession();
      const resp = await fetch(apiUrl(`/api/whatsapp/qr/status?workspace_id=${encodeURIComponent(S.WS)}`), {
        headers: { Authorization: `Bearer ${session?.access_token || ''}` }
      });
      if (resp.ok) {
        const q = await resp.json();
        S.WA.qr_status = q.status;
        S.WA.qr_data_url = q.qrDataUrl || null;
        S.WA.qr_pairing_code = q.pairingCode || null;
        S.WA.qr_connected = q.status === 'connected';
        if (q.phone) S.WA.display_phone = q.phone;
        if (['qr', 'connecting', 'linking'].includes(q.status)) beginQrPoll();
      }
    } catch (_) {}
  }

  if (S.tab === 8) window.render();
}

export function setWaConnMode(mode) {
  S.WA.connection_mode = mode;
  window.render();
}

async function fetchQrStart(bodyPayload) {
  const { data: { session } } = await S.db.auth.getSession();
  const attempt = () => fetch(apiUrl('/api/whatsapp/qr/start'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token || ''}`
    },
    body: JSON.stringify(bodyPayload)
  });
  try {
    return await attempt();
  } catch (_) {
    // Render free tier cold-start retry once after short pause
    await new Promise(r => setTimeout(r, 2500));
    return await attempt();
  }
}

export async function startWaQr(force = false) {
  if (!S.WA.admin_enabled) return toast('تم إيقاف الوكيل لهذا الحساب من الإدارة');
  if (!isPro() && proTrialLeft() <= 0) {
    return showUpgrade('انتهت التجربة المجانية لوكيل واتساب (2/2)', 'جربت وكيل واتساب مرتين مجانًا. ارتقِ إلى PRO الآن لربط دائم + 40 رسالة شهريًا!');
  }

  if (S.DEMO) {
    S.WA.connection_mode = 'qr';
    S.WA.qr_status = 'qr';
    S.WA.qr_connected = false;
    S.WA.qr_pairing_code = null;
    S.WA.qr_error = '';
    S.WA.qr_data_url = demoQrSvgDataUrl();
    window.render();
    toast('جاهز للمسح — امسح الرمز أو اضغط «محاكاة المسح»');
    return;
  }

  if (!hasConfiguredBackend()) {
    previewQrFlow();
    return;
  }

  S.WA.qr_status = 'connecting';
  S.WA.qr_data_url = null;
  S.WA.qr_pairing_code = null;
  S.WA.qr_error = '';
  window.render();
  try {
    const resp = await fetchQrStart({ workspace_id: S.WS, force: Boolean(force) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'تعذر إنشاء رمز QR من الخادم.');
    S.WA.server_online = true;
    S.WA.qr_status = data.status;
    S.WA.qr_data_url = data.qrDataUrl || null;
    S.WA.qr_pairing_code = data.pairingCode || null;
    S.WA.qr_connected = data.status === 'connected';
    S.WA.qr_error = data.error || '';
    if (data.phone) S.WA.display_phone = data.phone;
    if (['qr', 'connecting', 'linking'].includes(data.status)) beginQrPoll();
    window.render();
  } catch (err) {
    S.WA.qr_status = 'error';
    S.WA.qr_error = err.message || 'الخادم يستيقظ الآن، اضغط «إنشاء رمز QR» مجددًا بعد لحظات.';
    window.render();
  }
}

export async function startWaPairing(e) {
  e.preventDefault();
  if (!S.WA.admin_enabled) return toast('تم إيقاف الوكيل لهذا الحساب من الإدارة');
  if (!isPro() && proTrialLeft() <= 0) {
    return showUpgrade('انتهت التجربة المجانية لوكيل واتساب (2/2)', 'جربت وكيل واتساب مرتين مجانًا. ارتقِ إلى PRO الآن لربط دائم + 40 رسالة شهريًا!');
  }
  const phone = e.target.pair_phone.value.trim();
  if (!phone) return;

  if (S.DEMO || !hasConfiguredBackend()) {
    S.WA.connection_mode = 'qr';
    S.WA.qr_status = 'qr';
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = 'RWJ4-92K8';
    S.WA.display_phone = phone;
    window.render();
    toast(S.DEMO ? 'تم توليد كود الربط (معاينة)' : 'معاينة كود الربط');
    return;
  }

  S.WA.qr_status = 'connecting';
  S.WA.qr_data_url = null;
  S.WA.qr_pairing_code = null;
  S.WA.qr_error = '';
  window.render();
  try {
    const resp = await fetchQrStart({ workspace_id: S.WS, pairing_phone: phone, force: true });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'تعذر توليد كود الربط من الخادم.');
    S.WA.server_online = true;
    S.WA.qr_status = data.status;
    S.WA.qr_data_url = data.qrDataUrl || null;
    S.WA.qr_pairing_code = data.pairingCode || null;
    S.WA.qr_error = data.error || '';
    if (['qr', 'connecting', 'linking'].includes(data.status)) beginQrPoll();
    window.render();
  } catch (err) {
    S.WA.qr_status = 'error';
    S.WA.qr_error = err.message || 'تعذر توليد كود الربط، أعد المحاولة بعد لحظات.';
    window.render();
  }
}

function beginQrPoll() {
  stopQrPoll();
  let ticks = 0;
  QR_POLL = setInterval(async () => {
    ticks += 1;
    if (ticks > 72 || S.tab !== 8 || S.DEMO || !S.WA.server_online) {
      stopQrPoll();
      return;
    }
    try {
      const { data: { session } } = await S.db.auth.getSession();
      const resp = await fetch(apiUrl(`/api/whatsapp/qr/status?workspace_id=${encodeURIComponent(S.WS)}`), {
        headers: { Authorization: `Bearer ${session?.access_token || ''}` }
      });
      if (!resp.ok) return;
      const data = await resp.json();
      S.WA.qr_status = data.status;
      S.WA.qr_data_url = data.qrDataUrl || null;
      S.WA.qr_pairing_code = data.pairingCode || null;
      S.WA.qr_error = data.error || '';
      if (data.status === 'connected') {
        S.WA.qr_connected = true;
        S.WA.shop_enabled = true;
        if (data.phone) S.WA.display_phone = data.phone;
        stopQrPoll();
        toast('تم ربط واتساب كجهاز مصاحب بنجاح ✓');
      } else if (data.status === 'error' || data.status === 'idle') {
        stopQrPoll();
      }
      if (S.tab === 8) window.render();
    } catch (_) {}
  }, 2500);
}

export function demoCompleteQr() {
  if (!S.DEMO && S.WA.server_online) return;
  if (!isPro() && proTrialLeft() <= 0) {
    return showUpgrade('انتهت التجربة المجانية (2/2)', 'ارتقِ لباقة PRO لربط واتساب بشكل دائم + 40 رسالة شهريًا.');
  }
  S.WA.qr_status = 'connected';
  S.WA.qr_connected = true;
  S.WA.qr_data_url = null;
  S.WA.qr_pairing_code = null;
  S.WA.shop_enabled = true;
  S.WA.display_phone = S.WA.display_phone || S.BZ.phone || '22227690914';
  window.render();
  toast(S.DEMO ? 'تم ربط واتساب كجهاز مصاحب بنجاح ✓' : 'تمت معاينة الربط بنجاح ✓');
}

export async function disconnectWaQr() {
  stopQrPoll();
  if (S.DEMO || !S.WA.server_online) {
    S.WA.qr_status = 'idle';
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.shop_enabled = false;
    window.render();
    toast('تم فصل الجهاز المصاحب');
    return;
  }
  try {
    const { data: { session } } = await S.db.auth.getSession();
    await fetch(apiUrl('/api/whatsapp/qr/disconnect'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`
      },
      body: JSON.stringify({ workspace_id: S.WS })
    });
    S.WA.qr_status = 'idle';
    S.WA.qr_connected = false;
    S.WA.qr_data_url = null;
    S.WA.qr_pairing_code = null;
    S.WA.shop_enabled = false;
    window.render();
    toast('تم فصل الجهاز المصاحب بنجاح');
  } catch (err) {
    toast(err.message || 'تعذر فصل الجهاز');
  }
}

export function whatsappView() {
  const isTrialMode = !isPro();
  const trialUsed = isTrialMode ? proTrialUsed() : 0;
  const trialLeft = isTrialMode ? proTrialLeft() : Infinity;
  const trialExpired = isTrialMode && trialLeft <= 0;

  if (trialExpired) {
    const upgLink = upgradeWaLink('فتح وكيل واتساب الذكي (40 رسالة/شهر) بعد انتهاء التجربة المجانية');
    return `
      <section class="app-hero" style="margin-bottom:14px">
        <div>
          <span class="pro-pill lg">انتهت تجربتك المجانية (2 / 2)</span>
          <h2 style="margin-top:8px">أعجبك وكيل واتساب الذكي؟</h2>
          <p>لقد استهلكت محاولتيك المجانيتين (<strong>2 من 2</strong>) لتجربة باقة PRO. ارتقِ الآن لربط واتساب محلك بشكل دائم بـ <strong>رمز QR</strong> أو <strong>Meta API</strong> مع 40 رسالة ذكية شهريًا!</p>
          <div class="row-start">
            <a class="btn acc" target="_blank" rel="noopener" href="${esc(upgLink)}">اشترك في PRO الآن عبر واتساب</a>
            ${S.DEMO ? '<button type="button" class="sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.25);box-shadow:none" onclick="toggleDemoPlan(\'pro\')">تفعيل PRO في المعاينة</button>' : ''}
          </div>
        </div>
        <div class="hero-art-stage" style="display:flex;justify-content:center">
          <div class="tile-3d" style="width:136px;height:136px;border-radius:32px;padding:10px">
            <img src="assets/ico-whatsapp.jpg" alt="وكيل واتساب">
          </div>
        </div>
      </section>

      <div class="grid">
        <div class="card">
          <strong>📱 ربط دائم برمز QR (جهاز مصاحب)</strong>
          <p class="mut" style="margin:6px 0 0">امسح الرمز أو أدخل كود 8 أرقام بدون قيود التجربة.</p>
        </div>
        <div class="card">
          <strong>💬 40 رسالة ذكية كل شهر</strong>
          <p class="mut" style="margin:6px 0 0">يرد بالعربية بأسعارك الحقيقية وينشئ الفواتير تلقائيًا أو بموافقتك.</p>
        </div>
      </div>
    `;
  }

  const waCfg = S.WA;
  const connMode = waCfg.connection_mode || 'qr';
  const used = isTrialMode ? trialUsed : Number(waCfg.monthly_used || 0);
  const limit = isTrialMode ? LIMITS.proTrialMax : Number(waCfg.monthly_limit || 40);
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const liveOrigin = getApiBase() || location.origin;
  const webhookUrl = `${liveOrigin}/api/whatsapp/webhook`;
  const isLiveServer = S.DEMO || waCfg.server_online || hasConfiguredBackend();
  const isConnected = waCfg.qr_connected || waCfg.has_token;

  const statusBadge = !waCfg.admin_enabled
    ? '<span class="tag overdue">موقوف من إدارة رَواج</span>'
    : isTrialMode
      ? `<span class="pro-pill">تجربة مجانية: ${used}/${limit}</span>`
      : waCfg.shop_enabled && (isConnected || S.DEMO)
        ? '<span class="tag paid">شغّال ويرد على الزبائن ✓</span>'
        : '<span class="tag draft">غير مربوط / متوقف</span>';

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

    ${isTrialMode ? `
      <div class="trial-pill-bar mt-2">
        <div class="row" style="gap:8px">
          <span>🎁 <strong>تجربة مجانية لباقة PRO (مرتان فقط):</strong> يمكنك ربط واتساب وتجربة الوكيل — متبقي لك <strong>${trialLeft} من ${LIMITS.proTrialMax}</strong>!</span>
          <button type="button" class="sm acc" onclick="plans()">ترقية لـ PRO</button>
        </div>
      </div>
    ` : ''}

    ${pendingWaAlertHTML()}

    <div class="card mt-2">
      <div class="row">
        <strong>${isTrialMode ? 'رصيد التجربة المجانية للوكيل' : 'الاستهلاك الشهري للوكيل'}</strong>
        <strong class="${used >= limit ? 'overdue' : 'paid'}">${used} / ${limit} ${isTrialMode ? 'تجربة' : 'رسالة'}</strong>
      </div>
      <div class="bar-wrap" style="margin-bottom:4px">
        <div class="bar"><i style="width:${pct}%;${used >= limit ? 'background:var(--bad)' : ''}"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="mut">${isTrialMode ? 'بعد انتهاء التجربتين المجانيتين (2/2)، يمكنك الاشتراك في PRO للحصول على 40 رسالة كل شهر.' : `يتجدد الحد تلقائيًا بداية كل شهر ميلادي (${limit} رسالة/شهر للباقة الاحترافية).`}</div>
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
      <div class="row" style="margin-bottom:6px">
        <strong>طريقة ربط رقم واتساب محلك</strong>
        ${!S.DEMO ? `<span class="tag ${waCfg.server_online ? 'paid' : 'unpaid'}">${waCfg.server_online ? 'خادم QR متصل ✓' : 'خادم QR جاهز ⚡'}</span>` : ''}
      </div>
      <div class="seg-tabs" id="waConnTabs">
        <button type="button" class="${connMode === 'qr' ? 'on' : ''}" onclick="setWaConnMode('qr')">رمز QR (جهاز مصاحب)</button>
        <button type="button" class="${connMode === 'cloud_api' ? 'on' : ''}" onclick="setWaConnMode('cloud_api')">Meta Cloud API (رسمي)</button>
      </div>

      ${connMode === 'qr' ? `
        <div class="qr-stage">
          ${waCfg.qr_connected ? `
            <div class="qr-connected-box">
              <div class="tile-3d sm"><img src="assets/ico-whatsapp.jpg" alt=""></div>
              <div>
                <strong class="paid" style="font-size:16px">واتساب مرتبط كجهاز مصاحب ✓</strong>
                <div class="mut">الرقم المتصل: <bdi>${esc(waCfg.display_phone || 'رقم متجرك')}</bdi></div>
              </div>
            </div>
            <div class="row-start mt-2" style="justify-content:center">
              <button type="button" class="danger sm" onclick="disconnectWaQr()">فصل الجهاز المصاحب</button>
            </div>
          ` : `
            ${!isLiveServer && waCfg.server_checked ? `
              <div class="server-box">
                <strong>تفعيل رمز QR الحي يتطلب خادم Node.js (Cloud Run أو Render)</strong>
                <p class="mut" style="margin:4px 0 8px">رابط GitHub Pages ثابت فقط؛ بمجرد نشر خادم رَواج الحي ولصق رابطه هنا يعمل رمز QR الحي فورًا!</p>
                <form onsubmit="saveApiServer(event)" class="row" style="gap:6px;flex-wrap:nowrap">
                  <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app.onrender.com" style="flex:1;min-width:0;min-height:40px">
                  <button class="p sm">ربط الخادم</button>
                </form>
              </div>
            ` : ''}

            <ol class="qr-steps">
              <li>افتح تطبيق <strong>واتساب</strong> على هاتف محلك</li>
              <li>اضغط القائمة <strong>⋮</strong> (أو الإعدادات) ← <strong>الأجهزة المرتبطة</strong></li>
              <li>اضغط <strong>ربط جهاز</strong> وامسح رمز QR (أو استخدم كود الربط بالهاتف)</li>
            </ol>

            ${waCfg.qr_status === 'connecting' ? `
              <p class="mut" style="margin:14px 0">جارٍ الاتصال بخادم رَواج وتجهيز رمز QR الحقيقي من واتساب… انتظر لحظات (قد يستغرق 30–50 ثانية إذا كان الخادم يستيقظ).</p>
            ` : waCfg.qr_status === 'linking' ? `
              <p class="paid" style="margin:14px 0;font-weight:700">تم مسح الرمز ✓ جارٍ إتمام الربط مع واتساب… انتظر بضع ثوانٍ.</p>
              <div class="row-start" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">توليد رمز جديد</button>
              </div>
            ` : waCfg.qr_data_url ? `
              <div class="qr-frame">
                <img src="${waCfg.qr_data_url}" alt="رمز QR لربط واتساب كجهاز مصاحب">
              </div>
              <p class="mut" style="margin:8px 0">${isLiveServer && !S.DEMO ? 'امسح هذا الرمز الحقيقي الآن بكاميرا واتساب (يتحدث تلقائيًا عند الربط).' : 'معاينة شكل رمز QR.'}</p>
              <div class="row-start" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">تحديث الرمز</button>
                ${S.DEMO ? '<button type="button" class="sm acc" onclick="demoCompleteQr()">محاكاة مسح الرمز والربط ✓</button>' : ''}
              </div>
            ` : waCfg.qr_pairing_code ? `
              <div class="pair-code-box">
                <span class="mut">أدخل هذا الكود في واتساب ← الأجهزة المرتبطة ← الربط برقم الهاتف:</span>
                <strong dir="ltr">${esc(waCfg.qr_pairing_code)}</strong>
              </div>
              <div class="row-start mt-1" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">العودة لرمز QR</button>
                ${S.DEMO ? '<button type="button" class="sm acc" onclick="demoCompleteQr()">محاكاة تأكيد الربط ✓</button>' : ''}
              </div>
            ` : `
              <button type="button" class="p" style="width:100%" onclick="startWaQr(false)">إنشاء رمز QR للربط كجهاز مصاحب</button>
            `}

            ${waCfg.qr_error ? `<p class="overdue mt-1" style="margin-bottom:0">${esc(waCfg.qr_error)}</p>` : ''}

            <details class="extra-opts mt-2" style="text-align:start">
              <summary>تستخدم هاتفًا واحدًا؟ اربط بكود من 8 أرقام بدون كاميرا</summary>
              <form onsubmit="startWaPairing(event)" class="mt-1">
                <label style="margin:0">رقم واتساب المحل (مع رمز الدولة، مثال: 22227690914)
                  <input name="pair_phone" dir="ltr" inputmode="tel" required value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22227690914">
                </label>
                <button class="acc sm mt-1" style="width:100%">توليد كود الربط (8 أرقام)</button>
              </form>
            </details>
          `}
        </div>
      ` : `
        <div class="mt-1">
          <div class="row">
            <span class="mut">رابط Webhook لإدخاله في إعدادات تطبيق Meta:</span>
            <span class="tag ${waCfg.has_token ? 'paid' : 'draft'}">${waCfg.has_token ? 'رمز مشفّر محفوظ 🔒' : 'غير مربوط بعد'}</span>
          </div>
          <div class="row mt-1" style="background:var(--surface-2);padding:8px 10px;border-radius:12px;margin-bottom:10px">
            <code dir="ltr" style="font-size:12.5px;overflow-wrap:anywhere;flex:1">${esc(webhookUrl)}</code>
            <button type="button" class="sm" onclick="navigator.clipboard.writeText('${esc(webhookUrl)}');toast('تم نسخ رابط Webhook')">نسخ</button>
          </div>
          ${!isLiveServer ? `<p class="mut" style="font-size:12px;margin-top:-4px;margin-bottom:10px">بعد النشر على Cloud Run أو Render اربط رابط الخادم في تبويب QR أو الإعدادات ليظهر رابط Webhook الحي هنا تلقائيًا.</p>` : ''}

          <form onsubmit="saveWaConfig(event)">
            <label>معرّف رقم واتساب (Phone Number ID)
              <input name="phone_number_id" dir="ltr" inputmode="numeric" value="${esc(waCfg.phone_number_id || '')}" placeholder="مثال: 109876543210987">
            </label>
            <label>رقم واتساب المحل (للعرض)
              <input name="display_phone" dir="ltr" inputmode="tel" value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22227690914">
            </label>
            <label>رمز الوصول (Meta Access Token — يُشفّر على الخادم فقط)
              <input name="access_token" type="password" dir="ltr" autocomplete="off" placeholder="${waCfg.has_token ? '•••••••• (محفوظ ومشفّر — اتركه فارغًا للإبقاء عليه)' : 'الصق Meta Access Token هنا'}">
            </label>
            <label>ترحيب وملاحظات للوكيل (اختياري)
              <textarea name="greeting" rows="2" maxlength="400" placeholder="مثال: نعمل يوميًا من 9 صباحًا حتى 10 مساءً مع توصيل داخل نواكشوط">${esc(waCfg.greeting || '')}</textarea>
            </label>
            <button class="p mt-1" style="width:100%">حفظ إعدادات Meta المشفّرة</button>
          </form>
        </div>
      `}
    </div>

    <div class="card mt-2">
      <strong>جرّب وكيل واتساب الآن (محاكاة حية بأسعارك الحقيقية)</strong>
      <p class="mut" style="margin:4px 0 8px">اكتب رسالة وكأنك زبون على واتساب لترى الرد الفوري بأسعارك الحقيقية وإنشاء الفاتورة:</p>
      <div class="chips">${getSimChips().map((c, i) => `<button type="button" onclick="pickWaSimChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="runWaSim(event)" class="mt-1">
        <div class="row" style="gap:8px;flex-wrap:nowrap">
          <input id="waSimInput" name="msg" required maxlength="500" placeholder="مثال: أريد طلب ${esc(S.P[0]?.name || 'خدمة من خدماتك')}" style="flex:1;min-width:0">
          <button class="acc" id="waSimBtn">إرسال</button>
        </div>
      </form>
      <div id="waChatLog" class="mt-2">
        ${(waCfg.messages || []).length
          ? waCfg.messages.slice(0, 12).slice().reverse().map(m => `
              <div class="msg ${m.direction === 'in' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.direction === 'in' ? esc(m.customer_name || m.customer_phone || 'زبون') : 'وكيل واتساب 🤖'}</div>
                ${m.direction === 'in' ? `<div class="msg-txt">${esc(m.body)}</div>` : formatChatHTML(m.body)}
              </div>
            `).join('')
          : '<p class="mut" style="margin:6px 0 0">ستظهر هنا محادثات وكيل واتساب الأخيرة مع زبائنك.</p>'
        }
      </div>
    </div>
  `;
}

function getSimChips() {
  return [
    SIM_CHIPS[0],
    S.P[0]?.name ? `أريد طلب ${S.P[0].name}` : SIM_CHIPS[1],
    S.P[1]?.name ? `أريد 2 من ${S.P[1].name}` : SIM_CHIPS[2]
  ];
}

export function pickWaSimChip(i) {
  const inp = document.getElementById('waSimInput');
  const chips = getSimChips();
  if (inp && chips[i]) {
    inp.value = chips[i];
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
    window.render();
    toast(autoIssue ? 'تم التفعيل محليًا (شغّل whatsapp_agent.sql للحفظ الدائم)' : 'تم التبديل لموافقة التاجر');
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
    window.render();
    toast(S.WA.shop_enabled ? 'تم التشغيل' : 'تم الإيقاف');
  }
}

export async function saveWaConfig(e) {
  e.preventDefault();
  if (!isPro() && proTrialLeft() <= 0) {
    return showUpgrade('انتهت التجربة المجانية لوكيل واتساب (2/2)', 'ارتقِ لباقة PRO لربط دائم و40 رسالة شهريًا.');
  }
  const x = Object.fromEntries(new FormData(e.target));
  if (S.DEMO) {
    S.WA.connection_mode = 'cloud_api';
    S.WA.phone_number_id = x.phone_number_id.trim() || '109876543210987';
    S.WA.display_phone = x.display_phone.trim();
    if (x.access_token.trim()) S.WA.has_token = true;
    S.WA.greeting = x.greeting.trim();
    S.WA.shop_enabled = true;
    window.render();
    toast('تم حفظ إعدادات Meta المشفّرة (معاينة)');
    return;
  }

  try {
    const { data: { session } } = await S.db.auth.getSession();
    const resp = await fetch(apiUrl('/api/whatsapp/config'), {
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
    if (!resp.ok) throw new Error(data.error || 'اربط رابط خادم رَواج الحي (Cloud Run أو Render) أولًا لحفظ الرمز المشفّر بأمان.');
    await loadWhatsApp();
    toast('تم حفظ وربط رقم واتساب المشفّر بنجاح 🔒');
  } catch (err) {
    toast(err.message || 'تعذر الاتصال بالخادم');
  }
}

function matchCatalogItems(msg) {
  const norm = msg.toLowerCase();
  const wantsOrder = /(أريد|اريد|اطلب|أطلب|احجز|أحجز|ابغى|أبغى|سجل لي|اعمل لي|بغيت|نريد)/.test(norm);
  const matched = [];
  for (const s of S.P) {
    const nameL = String(s.name || '').toLowerCase();
    const tokens = nameL.split(/\s+/).filter(w => w.length >= 3);
    const hits = tokens.filter(t => norm.includes(t)).length;
    if (nameL && (norm.includes(nameL) || (tokens.length && hits >= Math.min(2, tokens.length)))) {
      const qm = msg.match(/(\d+)/);
      const qty = qm ? Math.min(99, Math.max(1, Number(qm[1]))) : 1;
      matched.push({ svc: s, qty });
    }
  }
  return { wantsOrder, matched };
}

function localCatalogSimulate(msg) {
  const { wantsOrder, matched } = matchCatalogItems(msg);
  if (wantsOrder && matched.length) {
    const total = matched.reduce((a, m) => a + m.svc.price * m.qty, 0);
    const lines = matched.map(m => `• ${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''}: ${f(m.svc.price * m.qty)}`).join('\n');
    const nextNum = 'RW-' + (Math.max(100, ...S.V.map(v => +String(v.n || '').slice(3) || 0)) + 1);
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
    if (S.DEMO) S.V.push(inv);
    return {
      reply: `مرحبًا بك في **${S.BIZ}**!\nتم استلام طلبك بالأسعار المعتمدة:\n${lines}\n**الإجمالي:** ${f(total)}\n🧾 رقم الفاتورة: **${nextNum}** ${inv.draft ? '(مسودة بانتظار موافقة التاجر)' : '(معتمدة تلقائيًا ✓)'}`,
      invoice: inv,
      matched
    };
  }
  const cat = S.P.length
    ? S.P.map(s => `• ${s.name}: **${f(s.price)}**`).join('\n')
    : 'لم تُضف خدمات بعد في قسم «الخدمات والمنتجات». أضف خدماتك وسيرد بها الوكيل فورًا!';
  return {
    reply: `أهلًا بك في **${S.BIZ}**!\nخدماتنا وأسعارنا الحقيقية المعتمدة:\n${cat}\nأرسل «أريد طلب ...» وسأجهّز فاتورتك فورًا.`,
    invoice: null,
    matched: []
  };
}

async function createRealSimInvoice(matched) {
  if (!S.db || !S.WS || !matched.length) return null;
  let clientId = S.C[0]?.[4];
  if (!clientId) {
    const cr = await S.db.from('clients').insert({
      workspace_id: S.WS,
      name: 'زبون تجريبي (واتساب)',
      whatsapp: waNum(S.BZ.phone || '22227690914'),
      business: 'طلب عبر واتساب'
    }).select('id').single();
    if (cr.error) return null;
    clientId = cr.data.id;
  }
  const nextNum = 'RW-' + (Math.max(100, ...S.V.map(v => +String(v.n || '').slice(3) || 0)) + 1);
  // Trigger-safe sequence: draft invoice -> items -> optional issue
  const ir = await S.db.from('invoices').insert({
    workspace_id: S.WS,
    client_id: clientId,
    number: nextNum,
    due_date: day(3)
  }).select('id, number').single();
  if (ir.error) return null;

  const rows = matched.map(m => ({
    workspace_id: S.WS,
    invoice_id: ir.data.id,
    service_id: m.svc.id,
    description: `${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''} [واتساب]`,
    unit_price: Math.round(m.svc.price * m.qty * 100) / 100
  }));
  const itRes = await S.db.from('invoice_items').insert(rows);
  if (itRes.error) {
    await S.db.from('invoices').delete().eq('id', ir.data.id);
    return null;
  }
  if (S.WA.auto_issue) {
    await S.db.from('invoices').update({ is_draft: false }).eq('id', ir.data.id);
  }
  return { id: ir.data.id, number: ir.data.number, is_draft: !S.WA.auto_issue };
}

export async function runWaSim(e) {
  e.preventDefault();
  const msg = e.target.msg.value.trim();
  if (!msg) return;
  if (!S.WA.admin_enabled) return toast('الوكيل موقوف لهذا الحساب من الإدارة');

  if (!isPro()) {
    if (proTrialLeft() <= 0) {
      window.render();
      return showUpgrade('انتهت التجربة المجانية لوكيل واتساب (2/2)', 'استهلكت تجربتيك المجانيتين (2/2). ارتقِ الآن لـ PRO واحصل على 40 رسالة كل شهر!');
    }
  } else if ((S.WA.monthly_used || 0) >= (S.WA.monthly_limit || 40)) {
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
    if (!isPro()) {
      consumeProTrial('وكيل واتساب');
    } else {
      S.WA.monthly_used = (S.WA.monthly_used || 0) + 1;
    }
    window.render();
    if (res.invoice) {
      toast(res.invoice.draft ? `أُنشئت مسودة ${res.invoice.n} بانتظار موافقتك!` : `أُصدرت الفاتورة ${res.invoice.n} تلقائيًا ✓`);
    }
    return;
  }

  const btn = document.getElementById('waSimBtn');
  if (btn) btn.disabled = true;
  try {
    // Try live Node server first when connected
    if (S.WA.server_online) {
      const { data: { session } } = await S.db.auth.getSession();
      const resp = await fetch(apiUrl('/api/whatsapp/simulate'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({ workspace_id: S.WS, message: msg, create_order: true })
      });
      if (resp.ok) {
        const data = await resp.json();
        S.WA.messages = [
          { direction: 'out', body: data.reply, customer_name: 'تجربة', created_at: new Date().toISOString() },
          { direction: 'in', body: msg, customer_name: 'تجربة', created_at: new Date().toISOString() },
          ...(S.WA.messages || [])
        ];
        if (!isPro()) consumeProTrial('وكيل واتساب');
        if (data.invoice) {
          await load();
          toast(data.invoice.is_draft ? `أُنشئت مسودة ${data.invoice.number} بانتظار موافقتك` : `أُصدرت ${data.invoice.number} تلقائيًا ✓`);
        } else {
          window.render();
        }
        return;
      }
      if (resp.status === 403) {
        const errData = await resp.json().catch(() => ({}));
        toast(errData.error || 'انتهت التجربة المجانية (2/2)');
        window.render();
        return;
      }
    }

    // Seamless real-catalog simulation directly on GitHub Pages (zero 404 errors!)
    const local = localCatalogSimulate(msg);
    let created = null;
    if (local.matched.length) {
      created = await createRealSimInvoice(local.matched);
    }
    const finalBody = created
      ? local.reply.replace(/RW-\d+/, created.number)
      : local.reply;
    S.WA.messages = [
      { direction: 'out', body: finalBody, customer_name: 'تجربة', created_at: new Date().toISOString() },
      { direction: 'in', body: msg, customer_name: 'تجربة', created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    if (!isPro()) consumeProTrial('وكيل واتساب');
    if (created) {
      await load();
      toast(created.is_draft ? `أُنشئت مسودة حقيقية ${created.number} بانتظار موافقتك ✓` : `أُصدرت الفاتورة ${created.number} تلقائيًا ✓`);
    } else {
      window.render();
    }
  } catch (err) {
    toast(err.message || 'تعذر تشغيل المحاكاة');
  } finally {
    if (btn) btn.disabled = false;
  }
}
