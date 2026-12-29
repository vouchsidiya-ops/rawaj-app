import { S, isPro, clientName, clientWa, get as getInv, load } from '../state.js';
import { esc, f, day, toast, apiUrl, getApiBase, setApiBase, formatChatHTML, waNum } from '../utils.js';
import { LIMITS, TRIAL_MS, showUpgrade, getTrialStatus, proTrialLabel, hasProTrial, consumeProTrial, upgradeWaLink } from '../plans.js';

const SIM_CHIPS = [
  'السلام عليكم، ما هي خدماتكم وأسعاركم؟',
  'أريد طلب تصوير منتجات احترافي',
  'أرسل لي الفاتورة صورة وPDF',
  'كيف الجو اليوم في نواكشوط؟'
];

const TRAIN_CHIPS = [
  'التوصيل متوفر داخل نواكشوط خلال ساعتين ومجاني فوق 10 آلاف أوقية',
  'أوقات العمل يوميًا من 9 صباحًا حتى 10 مساءً',
  'إذا سألك الزبون عن شيء خارج الموضوع أجب بلطف وذكاء ثم عرّفه بخدماتنا',
  'نقبل الدفع عبر بنكيلي وسداد، وعند أي طلب أرسل الفاتورة فورًا'
];

let QR_POLL = null;
const WA_REC = { active: false, mode: null, recorder: null, stream: null, chunks: [] };

function trainStorageKey() {
  return `rawaj_wa_training_${S.WS || 'demo'}`;
}

export function getWaTraining() {
  if (!S.WA.training || typeof S.WA.training !== 'object') {
    let fromLocal = null;
    try { fromLocal = JSON.parse(localStorage.getItem(trainStorageKey()) || 'null'); } catch (_) {}
    const fromBz = S.BZ?._wa_training && typeof S.BZ._wa_training === 'object' ? S.BZ._wa_training : null;
    const base = fromBz || fromLocal || {};
    S.WA.training = {
      instructions: String(base.instructions || ''),
      rules: Array.isArray(base.rules) ? base.rules : [],
      invoice_media: ['image', 'pdf', 'both', 'none'].includes(base.invoice_media) ? base.invoice_media : 'image'
    };
  }
  return S.WA.training;
}

function cacheTrainingLocal(tr) {
  S.WA.training = {
    instructions: String(tr?.instructions || ''),
    rules: Array.isArray(tr?.rules) ? tr.rules : [],
    invoice_media: ['image', 'pdf', 'both', 'none'].includes(tr?.invoice_media) ? tr.invoice_media : 'image'
  };
  try { localStorage.setItem(trainStorageKey(), JSON.stringify(S.WA.training)); } catch (_) {}
}

async function persistWaTraining(tr) {
  cacheTrainingLocal(tr);
  if (S.DEMO || !S.WS) return;
  try {
    const { data: { session } } = await S.db.auth.getSession();
    const resp = await fetch(apiUrl('/api/whatsapp/training'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({ workspace_id: S.WS, training: S.WA.training })
    });
    if (resp.ok) {
      const d = await resp.json().catch(() => ({}));
      if (d.training) cacheTrainingLocal(d.training);
    }
  } catch (_) {}
}

function stopQrPoll() {
  if (QR_POLL) {
    clearInterval(QR_POLL);
    QR_POLL = null;
  }
}

function demoQrSvgDataUrl() {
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
    toast(raw ? 'تعذر الوصول للخادم — تأكد من الرابط' : 'تمت العودة للخادم الافتراضي');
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
  toast('معاينة تفاعلية لرمز QR');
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
  getWaTraining();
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

  if (S.WA.server_online && (isPro() || hasProTrial())) {
    try {
      const { data: { session } } = await S.db.auth.getSession();
      const authHeaders = { Authorization: `Bearer ${session?.access_token || ''}` };
      const [qResp, tResp] = await Promise.all([
        fetch(apiUrl(`/api/whatsapp/qr/status?workspace_id=${encodeURIComponent(S.WS)}`), { headers: authHeaders }).catch(() => null),
        fetch(apiUrl(`/api/whatsapp/training?workspace_id=${encodeURIComponent(S.WS)}`), { headers: authHeaders }).catch(() => null)
      ]);
      if (qResp && qResp.ok) {
        const q = await qResp.json();
        S.WA.qr_status = q.status;
        S.WA.qr_data_url = q.qrDataUrl || null;
        S.WA.qr_pairing_code = q.pairingCode || null;
        S.WA.qr_connected = q.status === 'connected';
        if (q.phone) S.WA.display_phone = q.phone;
        if (['qr', 'connecting', 'linking'].includes(q.status)) beginQrPoll();
      }
      if (tResp && tResp.ok) {
        const t = await tResp.json();
        if (t?.training) cacheTrainingLocal(t.training);
      }
    } catch (_) {}
  }

  if (S.tab === 8) window.render();
}

export function setWaSubtab(tab) {
  S.WA.subtab = tab;
  window.render();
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
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'مضى يومان (48 ساعة) على تجربتك المجانية وتم سحب صلاحيات PRO تلقائيًا. اشترك في PRO للاستمرار!');
  }
  if (!isPro()) consumeProTrial('وكيل واتساب');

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
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'مضى يومان (48 ساعة) على تجربتك المجانية وتم سحب صلاحيات PRO تلقائيًا. اشترك في PRO للاستمرار!');
  }
  if (!isPro()) consumeProTrial('وكيل واتساب');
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
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد انتهاء اليومين. اشترك في PRO للاستمرار!');
  }
  if (!isPro()) consumeProTrial('وكيل واتساب');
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
  const trialSt = isTrialMode ? getTrialStatus() : null;
  const trialExpired = isTrialMode && Boolean(trialSt?.expired);

  if (trialExpired) {
    const upgLink = upgradeWaLink('فتح وكيل واتساب الذكي بعد انتهاء التجربة المجانية (يومان)');
    return `
      <section class="app-hero" style="margin-bottom:14px">
        <div>
          <span class="pro-pill lg">انتهت التجربة المجانية (يومان)</span>
          <h2 style="margin-top:8px">تم سحب صلاحيات PRO تلقائيًا</h2>
          <p>انتهت مدة تجربتك المجانية (<strong>يومان / 48 ساعة</strong>) وتم إيقاف وكيل واتساب تلقائيًا. اشترك في <strong>PRO</strong> الآن لربط دائم عبر <strong>ميتا الرسمي</strong> أو <strong>QR</strong> مع دعم الفويس أوفر والفواتير!</p>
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
          <strong>🎙️ يسمع الفويس أوفر ويرد بذكاء</strong>
          <p class="mut" style="margin:6px 0 0">يفهم رسائل الزبائن الصوتية وتدرّبه أنت أيضًا بصوتك بدون أي قوالب.</p>
        </div>
        <div class="card">
          <strong>🧾 يرسل الفواتير صورة وPDF</strong>
          <p class="mut" style="margin:6px 0 0">يرد بأسعارك الحقيقية ويرسل الفاتورة للزبون تلقائيًا أو بموافقتك.</p>
        </div>
      </div>
    `;
  }

  const waCfg = S.WA;
  const subtab = waCfg.subtab || 'connect';
  const training = getWaTraining();
  const trainChat = Array.isArray(waCfg.train_chat) ? waCfg.train_chat : [];
  const connMode = waCfg.connection_mode || 'qr';
  const used = Number(waCfg.monthly_used || 0);
  const limit = Number(waCfg.monthly_limit || 40);
  const pct = isTrialMode
    ? (trialSt?.started ? Math.min(100, Math.max(4, Math.round(((TRIAL_MS - trialSt.remainingMs) / TRIAL_MS) * 100))) : 0)
    : Math.min(100, Math.round((used / limit) * 100));
  const liveOrigin = getApiBase() || location.origin;
  const webhookUrl = `${liveOrigin}/api/whatsapp/webhook`;
  const isLiveServer = S.DEMO || waCfg.server_online || hasConfiguredBackend();
  const isConnected = waCfg.qr_connected || waCfg.has_token;

  const statusBadge = !waCfg.admin_enabled
    ? '<span class="tag overdue">موقوف من إدارة رَواج</span>'
    : isTrialMode
      ? `<span class="pro-pill">${esc(proTrialLabel())}</span>`
      : waCfg.shop_enabled && (isConnected || S.DEMO)
        ? '<span class="tag paid">شغّال ويرد على الزبائن ✓</span>'
        : '<span class="tag draft">غير مربوط / متوقف</span>';

  const mediaMode = training.invoice_media || 'image';
  const isRecTrain = WA_REC.active && WA_REC.mode === 'train';
  const isRecSim = WA_REC.active && WA_REC.mode === 'sim';

  const connectSection = `
    <div class="card mt-2">
      <div class="row">
        <strong>${isTrialMode ? 'مدة التجربة المجانية (يومان)' : 'الاستهلاك الشهري للوكيل'}</strong>
        <strong class="${!isTrialMode && used >= limit ? 'overdue' : 'paid'}">${isTrialMode ? esc(proTrialLabel()) : `${used} / ${limit} رسالة`}</strong>
      </div>
      <div class="bar-wrap" style="margin-bottom:4px">
        <div class="bar"><i style="width:${pct}%;${!isTrialMode && used >= limit ? 'background:var(--bad)' : ''}"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="mut">${isTrialMode ? 'التجربة المجانية تمنحك كل مزايا PRO لمدة يومين كاملين (48 ساعة)، وبعدها تُسحب الصلاحيات تلقائيًا.' : `يتجدد الحد تلقائيًا بداية كل شهر ميلادي (${limit} رسالة/شهر).`}</div>
    </div>

    <div class="card mt-2">
      <strong style="display:block;margin-bottom:4px">إرسال الفاتورة تلقائيًا عبر واتساب</strong>
      <p class="mut" style="margin:0 0 8px">اختر كيف يرسل الوكيل الفاتورة للزبون عند الطلب أو عندما يطلبها:</p>
      <div class="seg-tabs" id="waMediaTabs">
        <button type="button" class="${mediaMode === 'image' ? 'on' : ''}" onclick="setWaInvoiceMedia('image')">صورة</button>
        <button type="button" class="${mediaMode === 'pdf' ? 'on' : ''}" onclick="setWaInvoiceMedia('pdf')">PDF</button>
        <button type="button" class="${mediaMode === 'both' ? 'on' : ''}" onclick="setWaInvoiceMedia('both')">صورة + PDF</button>
        <button type="button" class="${mediaMode === 'none' ? 'on' : ''}" onclick="setWaInvoiceMedia('none')">نص فقط</button>
      </div>

      <strong style="display:block;margin:12px 0 4px">طريقة اعتماد الفاتورة</strong>
      <div class="seg-tabs" id="waIssueTabs">
        <button type="button" class="${!waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(false)">يسألني أولًا (مسودة)</button>
        <button type="button" class="${waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(true)">يعتمدها فورًا</button>
      </div>

      <div class="row mt-2" style="padding-top:10px;border-top:1px solid var(--line)">
        <div>
          <strong>حالة الوكيل لمتجرك</strong>
          <div class="mut">${waCfg.shop_enabled ? 'الوكيل نشط ويرد على الرسائل النصية والفويس أوفر 🎙️' : 'الوكيل متوقف حاليًا'}</div>
        </div>
        <button type="button" class="sm ${waCfg.shop_enabled ? 'danger' : 'p'}" onclick="toggleWaShop()">${waCfg.shop_enabled ? 'إيقاف الوكيل' : 'تشغيل الوكيل'}</button>
      </div>
    </div>

    <div class="card mt-2">
      <div class="row" style="margin-bottom:6px">
        <strong>ربط رقم واتساب محلك</strong>
        ${!S.DEMO ? `<span class="tag ${waCfg.server_online ? 'paid' : 'unpaid'}">${waCfg.server_online ? 'متصل ✓' : 'جاهز ⚡'}</span>` : ''}
      </div>
      <div class="seg-tabs" id="waConnTabs">
        <button type="button" class="${connMode === 'qr' ? 'on' : ''}" onclick="setWaConnMode('qr')">رمز QR (سريع)</button>
        <button type="button" class="${connMode === 'cloud_api' ? 'on' : ''}" onclick="setWaConnMode('cloud_api')">ربط ميتا الرسمي ✓</button>
      </div>

      ${connMode === 'qr' ? `
        <div class="qr-risk-box" role="alert">
          <div class="qr-risk-head">
            <span>⚠️</span>
            <strong>تنبيه مهم: خطورة الحظر عند الربط برمز QR</strong>
          </div>
          <p>الربط عبر رمز QR غير رسمي من واتساب؛ وقد يعرّض رقمك أحيانًا للتقييد أو الحظر إذا كانت الرسائل كثيرة أو متتالية. <strong>لحماية رقم متجرك الأساسي، الأفضل لك استخدام الربط الرسمي من ميتا (Meta)</strong> لأنه معتمد وآمن 100% بدون خطر حظر.</p>
          <button type="button" class="sm acc" onclick="setWaConnMode('cloud_api')">الانتقال للربط الرسمي من ميتا ‹</button>
        </div>

        <div class="qr-stage">
          ${waCfg.qr_connected ? `
            <div class="qr-connected-box">
              <div class="tile-3d sm"><img src="assets/ico-whatsapp.jpg" alt=""></div>
              <div>
                <strong class="paid" style="font-size:16px">واتساب مرتبط بنجاح ✓</strong>
                <div class="mut">الرقم المتصل: <bdi>${esc(waCfg.display_phone || 'رقم متجرك')}</bdi> · يسمع الفويس أوفر 🎙️</div>
              </div>
            </div>
            <div class="row-start mt-2" style="justify-content:center">
              <button type="button" class="acc sm" onclick="setWaSubtab('train')">درّب وكيلك الآن 🧠</button>
              <button type="button" class="danger sm" onclick="disconnectWaQr()">فصل واتساب</button>
            </div>
          ` : `
            ${!isLiveServer && waCfg.server_checked ? `
              <details class="extra-opts" style="margin-bottom:10px;text-align:start">
                <summary>إعدادات متقدمة: رابط خادم رَواج</summary>
                <div class="server-box" style="margin-top:8px">
                  <p class="mut" style="margin:0 0 8px">الصق رابط خادم رَواج هنا ليعمل رمز QR الحي:</p>
                  <form onsubmit="saveApiServer(event)" class="row" style="gap:6px;flex-wrap:nowrap">
                    <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app.onrender.com" style="flex:1;min-width:0;min-height:40px">
                    <button class="p sm">حفظ</button>
                  </form>
                </div>
              </details>
            ` : ''}

            <ol class="qr-steps">
              <li>افتح <strong>واتساب</strong> على هاتف محلك</li>
              <li>اضغط <strong>⋮</strong> (أو الإعدادات) ← <strong>الأجهزة المرتبطة</strong></li>
              <li>اضغط <strong>ربط جهاز</strong> وامسح رمز QR (أو استخدم كود الـ 8 أرقام)</li>
            </ol>

            ${waCfg.qr_status === 'connecting' ? `
              <p class="mut" style="margin:14px 0">جارٍ تجهيز رمز QR من واتساب… انتظر لحظات.</p>
            ` : waCfg.qr_status === 'linking' ? `
              <p class="paid" style="margin:14px 0;font-weight:700">تم مسح الرمز ✓ جارٍ إتمام الربط مع واتساب… انتظر بضع ثوانٍ.</p>
              <div class="row-start" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">توليد رمز جديد</button>
              </div>
            ` : waCfg.qr_data_url ? `
              <div class="qr-frame">
                <img src="${waCfg.qr_data_url}" alt="رمز QR لربط واتساب">
              </div>
              <p class="mut" style="margin:8px 0">${isLiveServer && !S.DEMO ? 'امسح هذا الرمز الآن بكاميرا واتساب.' : 'معاينة شكل رمز QR.'}</p>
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
              <button type="button" class="p" style="width:100%" onclick="startWaQr(false)">إنشاء رمز QR للربط</button>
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
          <div class="qr-safe-box">
            <strong>🛡️ الربط الرسمي من ميتا (Meta Cloud API) — موصى به</strong>
            <div class="mut" style="margin-top:3px">معتمد رسميًا من واتساب وميتا بدون خطر حظر رقمك، ويدعم سماع الفويس أوفر والرد التلقائي على مدار الساعة.</div>
          </div>
          <div class="row mt-1">
            <span class="mut">رابط الاستقبال لإعدادات ميتا:</span>
            <span class="tag ${waCfg.has_token ? 'paid' : 'draft'}">${waCfg.has_token ? 'محفوظ 🔒' : 'غير مربوط'}</span>
          </div>
          <div class="row mt-1" style="background:var(--surface-2);padding:8px 10px;border-radius:12px;margin-bottom:10px">
            <code dir="ltr" style="font-size:12.5px;overflow-wrap:anywhere;flex:1">${esc(webhookUrl)}</code>
            <button type="button" class="sm" onclick="navigator.clipboard.writeText('${esc(webhookUrl)}');toast('تم النسخ ✓')">نسخ</button>
          </div>
          <form onsubmit="saveWaConfig(event)">
            <label>معرّف رقم واتساب من ميتا (Phone Number ID)
              <input name="phone_number_id" dir="ltr" inputmode="numeric" value="${esc(waCfg.phone_number_id || '')}" placeholder="مثال: 109876543210987">
            </label>
            <label>رقم واتساب المحل
              <input name="display_phone" dir="ltr" inputmode="tel" value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22227690914">
            </label>
            <label>رمز الوصول الرسمي (Meta Access Token)
              <input name="access_token" type="password" dir="ltr" autocomplete="off" placeholder="${waCfg.has_token ? '•••••••• (محفوظ)' : 'الصق الرمز هنا'}">
            </label>
            <label>ترحيب المتجر (اختياري)
              <textarea name="greeting" rows="2" maxlength="400" placeholder="مثال: نعمل يوميًا من 9 صباحًا حتى 10 مساءً">${esc(waCfg.greeting || '')}</textarea>
            </label>
            <button class="p mt-1" style="width:100%">حفظ الربط الرسمي</button>
          </form>
        </div>
      `}
    </div>
  `;

  const savedNotesCount = training.rules.length + (training.instructions ? training.instructions.split('\n').filter(Boolean).length : 0);

  const trainSection = `
    <div class="card mt-2">
      <strong>🧠 تحدّث مع وكيلك أو أرسل له فويس أوفر (بدون أي قوالب)</strong>
      <p class="mut" style="margin:4px 0 10px">تكلّم معه بحرّية بالكتابة أو بالصوت 🎙️ كأنه مساعد ذكي يعمل معك — أخبره عن متجرك وأسلوبك وسيحفظ كل شيء فورًا ويجيب حتى على الأسئلة خارج الموضوع بلطف وذكاء:</p>

      <div id="waTrainLog">
        ${trainChat.length
          ? trainChat.slice(-10).map(m => `
              <div class="msg ${m.role === 'user' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.role === 'user' ? 'أنت (صاحب المتجر)' : 'وكيلك 🤖'}</div>
                ${m.role === 'user' ? `<div class="msg-txt">${esc(m.content)}</div>` : formatChatHTML(m.content)}
              </div>
            `).join('')
          : '<div class="msg">أهلًا بك! أنا وكيلك الذكي على واتساب 👋 كلّمني بحرّية أو اضغط زر المايك 🎙️ وأرسل لي فويس أوفر — اشرح لي كيف تحب أن أتعامل مع زبائنك، وماذا أقول عن التوصيل والأسعار وحتى لو سأل الزبون عن موضوع خارج المتجر!</div>'
        }
        ${waCfg.train_wait ? '<div class="msg msg-wait">جارٍ الاستماع والفهم وتحديث ذاكرة الوكيل…</div>' : ''}
      </div>

      <div class="chips">${TRAIN_CHIPS.map((c, i) => `<button type="button" onclick="pickWaTrainChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="sendWaTrain(event)" class="mt-1">
        <textarea id="waTrainInput" name="tmsg" rows="2" required maxlength="1000" placeholder="اكتب كلامك العادي لوكيلك أو اضغط 🎙️ لتسجيل فويس أوفر…"></textarea>
        <div class="row-start mt-1" style="flex-wrap:wrap">
          <button type="button" id="waTrainMicBtn" class="mic-btn ${isRecTrain ? 'rec' : ''}" onclick="toggleWaVoiceRec('train')" ${waCfg.train_wait ? 'disabled' : ''}>
            ${isRecTrain ? '⏹ إيقاف وإرسال الصوت' : '🎙️ سجّل فويس أوفر'}
          </button>
          <button class="p" ${waCfg.train_wait || isRecTrain ? 'disabled' : ''}>أرسل لوكيلك</button>
          <button type="button" class="sm" onclick="setWaSubtab('test')">جرّب ردوده الآن ‹</button>
        </div>
      </form>
    </div>

    <details class="card mt-2 extra-opts">
      <summary style="font-weight:800;cursor:pointer">🗂️ عرض أو تعديل ذاكرة الوكيل المحفوظة (${savedNotesCount})</summary>
      <div class="mt-2">
        ${training.rules.length
          ? training.rules.map((r, i) => `
              <div class="train-rule-card">
                <div>
                  <div><strong>الموضوع:</strong> ${esc(r.q || 'ملاحظة عامة')}</div>
                  <div class="mut" style="margin-top:3px"><strong>ما حفظه الوكيل:</strong> ${esc(r.a)}</div>
                </div>
                <button type="button" class="sm danger" onclick="delWaRule(${i})">حذف</button>
              </div>
            `).join('')
          : '<p class="mut" style="margin:4px 0">أي شيء تخبره به في المحادثة أو بالفويس أوفر سيُحفظ هنا تلقائيًا.</p>'
        }

        <form onsubmit="saveWaInstructions(event)" class="mt-2" style="padding-top:10px;border-top:1px solid var(--line)">
          <label style="margin:0"><strong>ذاكرة الوكيل وتعليماته الحرة</strong>
            <textarea name="instr" rows="3" maxlength="3000" placeholder="تُضاف هنا تلقائيًا كل توجيهاتك الصوتية والنصية ويمكنك تعديلها بحرية…">${esc(training.instructions || '')}</textarea>
          </label>
          <button class="p sm mt-1">حفظ التعديلات</button>
        </form>
      </div>
    </details>
  `;

  const testSection = `
    <div class="card mt-2">
      <strong>جرّب ردود وكيلك الآن (نص أو فويس أوفر 🎙️)</strong>
      <p class="mut" style="margin:4px 0 8px">الوكيل يسمع رسائل الزبائن الصوتية على واتساب تلقائيًا، ويرد بذكاء حتى على الأسئلة خارج الموضوع. جرّبه هنا كزبون:</p>
      <div class="chips">${getSimChips().map((c, i) => `<button type="button" onclick="pickWaSimChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="runWaSim(event)" class="mt-1">
        <div class="row" style="gap:6px;flex-wrap:nowrap">
          <button type="button" id="waSimMicBtn" class="mic-btn icon-only ${isRecSim ? 'rec' : ''}" title="سجّل رسالة صوتية كزبون" onclick="toggleWaVoiceRec('sim')">${isRecSim ? '⏹' : '🎙️'}</button>
          <input id="waSimInput" name="msg" required maxlength="500" placeholder="${isRecSim ? 'جارٍ التسجيل… اضغط ⏹ للإرسال' : `اكتب رسالة زبون (مثال: أريد طلب ${esc(S.P[0]?.name || 'خدمة')})`}" style="flex:1;min-width:0">
          <button class="acc" id="waSimBtn" ${isRecSim ? 'disabled' : ''}>إرسال</button>
        </div>
      </form>
      <div id="waChatLog" class="mt-2">
        ${(waCfg.messages || []).length
          ? waCfg.messages.slice(0, 14).slice().reverse().map(m => `
              <div class="msg ${m.direction === 'in' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.direction === 'in' ? esc(m.customer_name || m.customer_phone || 'زبون') : 'وكيل واتساب 🤖'}</div>
                ${m.direction === 'in' ? `<div class="msg-txt">${esc(m.body)}</div>` : formatChatHTML(m.body)}
                ${(m.png_data_url || m.pdf_data_url) ? `
                  <div class="wa-media-box">
                    ${m.png_data_url ? `<img class="wa-media-img" src="${m.png_data_url}" alt="صورة الفاتورة">` : ''}
                    <div class="row-start">
                      ${m.png_data_url ? `<a class="btn sm" download="${esc((m.pdf_name || 'invoice').replace(/\.pdf$/i, ''))}.png" href="${m.png_data_url}">تحميل الصورة</a>` : ''}
                      ${m.pdf_data_url ? `<a class="btn sm acc" download="${esc(m.pdf_name || 'invoice.pdf')}" href="${m.pdf_data_url}">تحميل الفاتورة PDF</a>` : ''}
                    </div>
                  </div>
                ` : ''}
              </div>
            `).join('')
          : '<p class="mut" style="margin:6px 0 0">ستظهر هنا محادثات وكيل واتساب (النصية والصوتية) وصور الفواتير وملفات PDF التي يرسلها.</p>'
        }
      </div>
    </div>

    ${S.V.length ? `
      <div class="card mt-2">
        <strong>🧾 أرسل فاتورة لعميلك عبر الوكيل (صورة أو PDF)</strong>
        <p class="mut" style="margin:4px 0 8px">اختر أي فاتورة من فواتيرك وأرسلها مباشرة إلى واتساب العميل:</p>
        <form onsubmit="sendSelectedInvViaAgent(event)">
          <label>اختر الفاتورة
            <select name="inv_num">
              ${S.V.slice().reverse().slice(0, 20).map(v => `<option value="${esc(v.n)}">${esc(v.n)} — ${esc(clientName(v.c))} (${f(v.t)})</option>`).join('')}
            </select>
          </label>
          <label>الصيغة
            <select name="fmt">
              <option value="image" ${mediaMode === 'image' ? 'selected' : ''}>صورة الفاتورة (PNG)</option>
              <option value="pdf" ${mediaMode === 'pdf' ? 'selected' : ''}>ملف PDF</option>
              <option value="both" ${mediaMode === 'both' ? 'selected' : ''}>صورة + ملف PDF معًا</option>
            </select>
          </label>
          <button class="p mt-1" style="width:100%">إرسال الفاتورة الآن</button>
        </form>
      </div>
    ` : ''}
  `;

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-whatsapp.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">وكيل واتساب الذكي</h2>
          <div class="mut">يسمع الفويس أوفر 🎙️، يرد بحرّية بدون قوالب، ويرسل الفواتير صورة وPDF</div>
        </div>
      </div>
      ${statusBadge}
    </div>

    ${isTrialMode ? `
      <div class="trial-pill-bar mt-2">
        <div class="row" style="gap:8px">
          <span>🎁 <strong>تجربة مجانية لمدة يومين:</strong> ${esc(proTrialLabel())} (تُسحب تلقائيًا بعدها)</span>
          <button type="button" class="sm acc" onclick="plans()">ترقية لـ PRO</button>
        </div>
      </div>
    ` : ''}

    ${pendingWaAlertHTML()}

    <div class="seg-tabs mt-2" id="waMainTabs">
      <button type="button" class="${subtab === 'connect' ? 'on' : ''}" onclick="setWaSubtab('connect')">ربط واتساب</button>
      <button type="button" class="${subtab === 'train' ? 'on' : ''}" onclick="setWaSubtab('train')">درّب وكيلك 🧠</button>
      <button type="button" class="${subtab === 'test' ? 'on' : ''}" onclick="setWaSubtab('test')">جرّب الردود</button>
    </div>

    ${subtab === 'train' ? trainSection : subtab === 'test' ? testSection : connectSection}
  `;
}

function getSimChips() {
  return [
    SIM_CHIPS[0],
    S.P[0]?.name ? `أريد طلب ${S.P[0].name}` : SIM_CHIPS[1],
    SIM_CHIPS[2],
    SIM_CHIPS[3]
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
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد انتهاء اليومين. اشترك في PRO للاستمرار!');
  }
  if (!isPro()) consumeProTrial('وكيل واتساب');
  const x = Object.fromEntries(new FormData(e.target));
  if (S.DEMO) {
    S.WA.connection_mode = 'cloud_api';
    S.WA.phone_number_id = x.phone_number_id.trim() || '109876543210987';
    S.WA.display_phone = x.display_phone.trim();
    if (x.access_token.trim()) S.WA.has_token = true;
    S.WA.greeting = x.greeting.trim();
    S.WA.shop_enabled = true;
    window.render();
    toast('تم حفظ إعدادات ميتا الرسمية المشفّرة (معاينة)');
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
    if (!resp.ok) throw new Error(data.error || 'تعذر حفظ إعدادات ميتا على الخادم.');
    await loadWhatsApp();
    toast('تم حفظ وربط رقم واتساب الرسمي من ميتا بنجاح 🔒');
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

function normAr(s) {
  return String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
}

function demoInvoiceSvgUrl(inv) {
  const escX = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="320" viewBox="0 0 540 320">
    <rect width="540" height="320" rx="18" fill="#ffffff" stroke="#d8e3e7" stroke-width="2"/>
    <rect width="540" height="78" rx="18" fill="#0b3a46"/>
    <text x="515" y="38" text-anchor="end" font-family="Tajawal,sans-serif" font-size="22" font-weight="700" fill="#fff">${escX(S.BIZ)}</text>
    <text x="515" y="62" text-anchor="end" font-family="Tajawal,sans-serif" font-size="13" fill="#cbe1e6">فاتورة عبر وكيل واتساب</text>
    <text x="26" y="48" font-family="Tajawal,sans-serif" font-size="20" font-weight="700" fill="#ffca63">${escX(inv.n)}</text>
    <text x="515" y="122" text-anchor="end" font-family="Tajawal,sans-serif" font-size="16" font-weight="700" fill="#0b3a46">${escX(inv.desc || 'خدمة')}</text>
    <text x="515" y="154" text-anchor="end" font-family="Tajawal,sans-serif" font-size="14" fill="#5c767e">الاستحقاق: ${escX(inv.due || day(3))}</text>
    <rect x="24" y="196" width="492" height="58" rx="14" fill="#0b3a46"/>
    <text x="496" y="232" text-anchor="end" font-family="Tajawal,sans-serif" font-size="18" fill="#cbe1e6">الإجمالي</text>
    <text x="44" y="233" font-family="Tajawal,sans-serif" font-size="22" font-weight="700" fill="#ffca63">${escX(f(inv.t))}</text>
    <text x="270" y="294" text-anchor="middle" font-family="Tajawal,sans-serif" font-size="12" fill="#6b838a">${inv.draft ? 'مسودة بانتظار موافقة المتجر' : 'فاتورة معتمدة ✓'}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function localCatalogSimulate(msg) {
  const tr = getWaTraining();
  const nMsg = normAr(msg);

  // 1. Check merchant's trained custom rules first!
  const stem = w => w.replace(/^ال(?=[\u0621-\u064A]{3,})/, '');
  const nMsgStem = nMsg.split(/[\s،,؟?!/]+/).map(stem).join(' ');
  for (const r of tr.rules || []) {
    const rq = normAr(r.q);
    if (!rq) continue;
    const rqStem = rq.split(/[\s،,؟?!/]+/).map(stem).join(' ');
    const tokens = rq.split(/[\s،,؟?!/]+/).map(stem).filter(w => w.length >= 3);
    const hit = nMsg.includes(rq) || nMsgStem.includes(rqStem) || (tokens.length && tokens.some(t => nMsgStem.includes(t)));
    if (hit) return { reply: r.a, invoice: null, matched: [], png_data_url: null };
  }

  // 2. Order status follow-up ("هل وافق؟")
  if (/(وافق|موافق|حاله الطلب|طلبي)/.test(nMsg)) {
    const latest = S.V[S.V.length - 1];
    if (latest) {
      return {
        reply: latest.draft
          ? `طلبك رقم **${latest.n}** ما زال بانتظار موافقة صاحب المتجر، وسنؤكده لك فورًا.`
          : `نعم، تمت الموافقة على فاتورتك رقم **${latest.n}** بإجمالي **${f(latest.t)}** ✓`,
        invoice: null,
        matched: [],
        png_data_url: !latest.draft && tr.invoice_media !== 'none' ? demoInvoiceSvgUrl(latest) : null
      };
    }
  }

  // 3. Explicit invoice image/PDF request
  if (/(فاتور|pdf|بي دي اف|صوره|ايصال)/.test(nMsg) && S.V.length) {
    const latest = S.V[S.V.length - 1];
    return {
      reply: `تفضل فاتورتك رقم **${latest.n}** بإجمالي **${f(latest.t)}** (${latest.draft ? 'مسودة بانتظار الموافقة' : 'معتمدة ✓'}).`,
      invoice: null,
      matched: [],
      png_data_url: demoInvoiceSvgUrl(latest)
    };
  }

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
      matched,
      png_data_url: tr.invoice_media !== 'none' ? demoInvoiceSvgUrl(inv) : null
    };
  }

  // 4. Asking about catalog / prices / services
  if (/(خدمات|منتجات|اسعار|سعر|بكم|كم|قائمه|كتالوج|تبيع|عرض|السلام|مرحبا|هلا|اهلا)/.test(nMsg)) {
    const cat = S.P.length
      ? S.P.map(s => `• ${s.name}: **${f(s.price)}**`).join('\n')
      : 'لم تُضف خدمات بعد في قسم «الخدمات والمنتجات». أضف خدماتك وسيرد بها الوكيل فورًا!';
    return {
      reply: `أهلًا بك في **${S.BIZ}**!\nخدماتنا وأسعارنا الحقيقية المعتمدة:\n${cat}\nأرسل «أريد طلب ...» وسأجهّز فاتورتك فورًا.`,
      invoice: null,
      matched: [],
      png_data_url: null
    };
  }

  // 5. Polite, human off-topic response (no rigid template!)
  return {
    reply: `شكرًا لسؤالك الجميل! 😊 بالنسبة لـ «${msg.slice(0, 60)}»، أنا في الأساس مساعد متجر **${S.BIZ}** المختص بخدماتنا وطلباتكم، لكن يسعدني دائمًا مساعدتك. إذا احتجت معرفة أسعارنا أو طلب أي خدمة أخبرني وسأكون في خدمتك فورًا!`,
    invoice: null,
    matched: [],
    png_data_url: null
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

async function postWaApi(path, bodyPayload) {
  const { data: { session } } = await S.db.auth.getSession();
  const attempt = () => fetch(apiUrl(path), {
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
    await new Promise(r => setTimeout(r, 2500));
    return await attempt();
  }
}

export async function runWaSim(e) {
  e.preventDefault();
  const msg = e.target.msg.value.trim();
  if (!msg) return;
  if (!S.WA.admin_enabled) return toast('الوكيل موقوف لهذا الحساب من الإدارة');

  if (!isPro()) {
    if (!hasProTrial()) {
      window.render();
      return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد انتهاء اليومين. اشترك في PRO للاستمرار!');
    }
  } else if ((S.WA.monthly_used || 0) >= (S.WA.monthly_limit || 40)) {
    return toast('وصلت إلى حد 40 رسالة لوكيل واتساب هذا الشهر.');
  }

  e.target.msg.value = '';

  if (S.DEMO) {
    const res = localCatalogSimulate(msg);
    S.WA.messages = [
      { direction: 'out', body: res.reply, png_data_url: res.png_data_url || null, customer_name: 'زبون واتساب', created_at: new Date().toISOString() },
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
  const histSnap = (S.WA.messages || []).slice(0, 14).slice().reverse().map(m => ({ direction: m.direction, body: m.body }));
  try {
    if (hasConfiguredBackend()) {
      const resp = await postWaApi('/api/whatsapp/simulate', {
        workspace_id: S.WS,
        message: msg,
        create_order: true,
        history: histSnap
      });
      if (resp.ok) {
        S.WA.server_online = true;
        const data = await resp.json();
        S.WA.messages = [
          {
            direction: 'out',
            body: data.reply,
            png_data_url: data.invoice_png_data_url || null,
            pdf_data_url: data.invoice_pdf_data_url || null,
            pdf_name: data.invoice_pdf_name || 'invoice.pdf',
            customer_name: 'تجربة',
            created_at: new Date().toISOString()
          },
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
        toast(errData.error || 'انتهت التجربة المجانية (يومان)');
        window.render();
        return;
      }
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || 'تعذر الرد من خادم الذكاء الاصطناعي، أعد المحاولة بعد لحظات.');
    }

    const local = localCatalogSimulate(msg);
    let created = null;
    if (local.matched.length) {
      created = await createRealSimInvoice(local.matched);
    }
    const finalBody = created
      ? local.reply.replace(/RW-\d+/, created.number)
      : local.reply;
    S.WA.messages = [
      { direction: 'out', body: finalBody, png_data_url: local.png_data_url || null, customer_name: 'تجربة', created_at: new Date().toISOString() },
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

/* ---------- Voice Note Recorder (Train Agent & Simulate Customer Voice) ---------- */
function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch (_) {}
  }
  return '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة التسجيل الصوتي'));
    reader.readAsDataURL(blob);
  });
}

async function submitRecordedVoice(mode, blob, mimeType) {
  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  if (S.DEMO || !hasConfiguredBackend()) {
    const demoText = mode === 'train'
      ? 'التوصيل متوفر يوميًا داخل نواكشوط خلال ساعتين، وإذا سألك الزبون عن موضوع خارج المتجر أجب بلطف.'
      : 'السلام عليكم، أريد معرفة أسعاركم وهل عندكم توصيل؟';
    if (mode === 'train') {
      const tr = getWaTraining();
      tr.instructions = [tr.instructions, demoText].filter(Boolean).join('\n');
      await persistWaTraining(tr);
      S.WA.train_chat = Array.isArray(S.WA.train_chat) ? S.WA.train_chat : [];
      S.WA.train_chat.push({ role: 'user', content: `🎙️ فويس أوفر: «${demoText}»` });
      S.WA.train_chat.push({ role: 'assistant', content: 'سمعت فويس أوفر وفهمت كل شيء ✓ حفظته في ذاكرتي وسأرد به طبيعيًا على زبائنك!' });
      toast('سمع الوكيل الفويس أوفر وحفظ التدريب (معاينة) ✓');
    } else {
      const res = localCatalogSimulate(demoText);
      S.WA.messages = [
        { direction: 'out', body: res.reply, png_data_url: res.png_data_url || null, customer_name: 'زبون واتساب', created_at: new Date().toISOString() },
        { direction: 'in', body: `🎙️ فويس أوفر: «${demoText}»`, customer_name: 'زبون واتساب', created_at: new Date().toISOString() },
        ...(S.WA.messages || [])
      ];
      toast('سمع الوكيل الرسالة الصوتية وردّ عليها (معاينة) ✓');
    }
    window.render();
    return;
  }

  const audioBase64 = await blobToBase64(blob);
  if (!audioBase64) return toast('التسجيل فارغ، حاول التحدث لفترة أطول قليلًا.');

  if (mode === 'train') {
    S.WA.train_wait = true;
    window.render();
    try {
      const resp = await postWaApi('/api/whatsapp/train-voice', {
        workspace_id: S.WS,
        audio_base64: audioBase64,
        mime_type: cleanMime,
        history: (S.WA.train_chat || []).slice(-10)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'تعذر سماع التسجيل الصوتي');
      S.WA.server_online = true;
      if (data.training) cacheTrainingLocal(data.training);
      S.WA.train_chat = Array.isArray(S.WA.train_chat) ? S.WA.train_chat : [];
      S.WA.train_chat.push({ role: 'user', content: `🎙️ فويس أوفر: «${data.transcript || '...'}»` });
      S.WA.train_chat.push({ role: 'assistant', content: data.reply || 'سمعتك وحفظت ذلك ✓' });
      if (!isPro()) consumeProTrial('وكيل واتساب');
      toast('سمع الوكيل الفويس أوفر وحفظ توجيهاتك ✓');
    } catch (err) {
      toast(err.message || 'تعذر معالجة الفويس أوفر');
    } finally {
      S.WA.train_wait = false;
      window.render();
    }
  } else {
    toast('جارٍ سماع الفويس أوفر وتجهيز الرد…');
    try {
      const resp = await postWaApi('/api/whatsapp/simulate-voice', {
        workspace_id: S.WS,
        audio_base64: audioBase64,
        mime_type: cleanMime
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'تعذر سماع التسجيل الصوتي');
      S.WA.server_online = true;
      S.WA.messages = [
        { direction: 'out', body: data.reply, customer_name: 'تجربة صوتية', created_at: new Date().toISOString() },
        { direction: 'in', body: `🎙️ فويس أوفر: «${data.transcript || '...'}»`, customer_name: 'زبون (صوت)', created_at: new Date().toISOString() },
        ...(S.WA.messages || [])
      ];
      if (!isPro()) consumeProTrial('وكيل واتساب');
      toast('سمع الوكيل الفويس أوفر وردّ عليه ✓');
      window.render();
    } catch (err) {
      toast(err.message || 'تعذر معالجة الفويس أوفر');
    }
  }
}

export async function toggleWaVoiceRec(mode = 'train') {
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد انتهاء اليومين. اشترك في PRO للاستمرار!');
  }

  // Stop existing recording and submit
  if (WA_REC.active) {
    const rec = WA_REC.recorder;
    WA_REC.active = false;
    try {
      if (rec && rec.state !== 'inactive') rec.stop();
    } catch (_) {}
    window.render();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    if (S.DEMO) {
      return submitRecordedVoice(mode, new Blob(), 'audio/webm');
    }
    return toast('متصفحك لا يدعم التسجيل الصوتي المباشر، يمكنك الكتابة أو التحديث لمتصفح أحدث.');
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferredMime = pickRecorderMime();
    const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
    WA_REC.active = true;
    WA_REC.mode = mode;
    WA_REC.recorder = recorder;
    WA_REC.stream = stream;
    WA_REC.chunks = [];

    recorder.ondataavailable = ev => {
      if (ev.data && ev.data.size > 0) WA_REC.chunks.push(ev.data);
    };
    recorder.onstop = async () => {
      try { stream.getTracks().forEach(t => t.stop()); } catch (_) {}
      const finalMime = recorder.mimeType || preferredMime || 'audio/webm';
      const blob = new Blob(WA_REC.chunks, { type: finalMime });
      WA_REC.chunks = [];
      WA_REC.recorder = null;
      WA_REC.stream = null;
      WA_REC.active = false;
      WA_REC.mode = null;
      if (blob.size > 400) {
        await submitRecordedVoice(mode, blob, finalMime);
      } else {
        toast('التسجيل قصير جدًا، اضغط المايك وتحدث بوضوح ثم اضغط إيقاف.');
        window.render();
      }
    };

    recorder.start();
    window.render();
    toast('🎙️ جارٍ التسجيل الآن… تكلّم بحرية ثم اضغط ⏹ للإرسال');
  } catch (err) {
    WA_REC.active = false;
    WA_REC.mode = null;
    if (S.DEMO) {
      return submitRecordedVoice(mode, new Blob(), 'audio/webm');
    }
    toast('اسمح للتطبيق باستخدام الميكروفون من إعدادات المتصفح لتسجيل فويس أوفر.');
  }
}

/* ---------- Interactive Agent Training Handlers ---------- */
export async function setWaInvoiceMedia(mode) {
  const tr = getWaTraining();
  tr.invoice_media = mode;
  await persistWaTraining(tr);
  window.render();
  const labels = { image: 'صورة (PNG)', pdf: 'ملف PDF', both: 'صورة + PDF معًا', none: 'نص فقط' };
  toast(`تم الضبط: يرسل الوكيل الفاتورة كـ ${labels[mode] || mode} ✓`);
}

export function pickWaTrainChip(i) {
  const inp = document.getElementById('waTrainInput');
  if (inp && TRAIN_CHIPS[i]) {
    inp.value = TRAIN_CHIPS[i];
    inp.focus();
  }
}

function localParseTraining(msg) {
  const m = msg.match(/(?:اذا|إذا|لو|عندما)\s+(?:سال|سأل|يسال|يسأل|طلب|سألك|سالك)(?:\s+الزبون|\s+العميل)?(?:\s+عن)?\s+(.+?)\s+(?:قل له|قول له|اجب|أجب|رد عليه|اخبره|أخبره|اجبه|أجبه)(?:\s+بـ|\s+ان|\s+أن)?[:\s،]*(.+)/i);
  if (m && m[1] && m[2]) {
    const q = m[1].trim();
    const a = m[2].trim();
    return { reply: `فهمت وحفظت ذلك ✓ من الآن إذا سأل الزبون عن «${q}» سأجيبه:\n«${a}»`, added_rules: [{ q, a }], append_instruction: '' };
  }
  return { reply: `حفظت هذه المعلومة في ذاكرة الوكيل ✓ وسألتزم بها مع كل الزبائن:\n«${msg}»`, added_rules: [], append_instruction: msg };
}

export async function sendWaTrain(e) {
  e.preventDefault();
  if (S.WA.train_wait) return;
  if (!isPro() && !hasProTrial()) {
    return showUpgrade('انتهت تجربتك المجانية (يومان)', 'تم سحب صلاحيات PRO تلقائيًا بعد انتهاء اليومين. اشترك في PRO للاستمرار!');
  }
  const msg = e.target.tmsg.value.trim();
  if (!msg) return;
  e.target.tmsg.value = '';

  S.WA.train_chat = Array.isArray(S.WA.train_chat) ? S.WA.train_chat : [];
  const prevHistory = S.WA.train_chat.slice(-10);
  S.WA.train_chat.push({ role: 'user', content: msg });
  S.WA.train_wait = true;
  window.render();

  try {
    const tr = getWaTraining();
    if (!S.DEMO && hasConfiguredBackend()) {
      const resp = await postWaApi('/api/whatsapp/train', {
        workspace_id: S.WS,
        message: msg,
        history: prevHistory
      });
      if (resp.ok) {
        S.WA.server_online = true;
        const data = await resp.json();
        if (data.training) cacheTrainingLocal(data.training);
        S.WA.train_chat.push({ role: 'assistant', content: data.reply || 'فهمت وحفظت ذلك ✓' });
        if (!isPro()) consumeProTrial('وكيل واتساب');
        toast('تفاعل الوكيل وحفظ التحديث ✓');
        return;
      }
      if (resp.status === 403) {
        const errData = await resp.json().catch(() => ({}));
        toast(errData.error || 'انتهت التجربة المجانية (يومان)');
        return;
      }
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || 'تعذر الاتصال بخادم الذكاء الاصطناعي، أعد المحاولة.');
    }
    const parsed = localParseTraining(msg);
    for (const r of parsed.added_rules) {
      tr.rules.push({ id: 'r-' + Date.now(), q: r.q, a: r.a });
    }
    if (parsed.append_instruction) {
      tr.instructions = [tr.instructions, parsed.append_instruction].filter(Boolean).join('\n');
    }
    await persistWaTraining(tr);
    if (!isPro()) consumeProTrial('وكيل واتساب');
    S.WA.train_chat.push({ role: 'assistant', content: parsed.reply });
    toast('تعلّم الوكيل المعلومة الجديدة ✓');
  } catch (err) {
    toast(err.message || 'تعذر حفظ التدريب');
  } finally {
    S.WA.train_wait = false;
    window.render();
  }
}

export async function addWaRuleForm(e) {
  e.preventDefault();
  const q = e.target.rq.value.trim();
  const a = e.target.ra.value.trim();
  if (!q || !a) return;
  const tr = getWaTraining();
  tr.rules.push({ id: 'r-' + Date.now(), q, a });
  e.target.reset();
  await persistWaTraining(tr);
  window.render();
  toast('تم حفظ السؤال والجواب في ذاكرة الوكيل ✓');
}

export async function delWaRule(idx) {
  const tr = getWaTraining();
  tr.rules.splice(idx, 1);
  await persistWaTraining(tr);
  window.render();
  toast('تم حذف الإجابة');
}

export async function saveWaInstructions(e) {
  e.preventDefault();
  const tr = getWaTraining();
  tr.instructions = e.target.instr.value.trim();
  await persistWaTraining(tr);
  window.render();
  toast('تم حفظ التعليمات العامة للوكيل ✓');
}

/* ---------- Send Existing Invoice as PNG / PDF via Agent ---------- */
export async function sendInvViaAgent(invNum, format = 'image') {
  const v = getInv(invNum);
  if (!v) return toast('الفاتورة غير موجودة');
  const phone = clientWa(v.c);
  const cName = clientName(v.c);

  if (S.DEMO) {
    const imgUrl = demoInvoiceSvgUrl(v);
    S.WA.subtab = 'test';
    S.WA.messages = [
      {
        direction: 'out',
        body: `تم إرسال الفاتورة **${v.n}** (${format === 'pdf' ? 'ملف PDF' : format === 'both' ? 'صورة + PDF' : 'صورة'}) إلى **${cName}** ✓`,
        png_data_url: imgUrl,
        customer_name: cName,
        created_at: new Date().toISOString()
      },
      ...(S.WA.messages || [])
    ];
    if (document.getElementById('dlg')?.open) document.getElementById('dlg').close();
    toast(`تم تجهيز وإرسال الفاتورة ${v.n} (${format === 'pdf' ? 'PDF' : 'صورة'}) ✓`);
    if (S.tab === 8) window.render();
    return;
  }

  if (!phone) return toast('لا يوجد رقم واتساب مسجّل لهذا العميل');
  toast('جارٍ تجهيز وإرسال الفاتورة…');
  try {
    const { data: { session } } = await S.db.auth.getSession();
    const items = (v.items && v.items.length) ? v.items : [{ description: v.desc || 'خدمة', unit_price: v.t }];
    const resp = await fetch(apiUrl('/api/whatsapp/send-invoice'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({
        workspace_id: S.WS,
        invoice_number: v.n,
        customer_name: cName,
        customer_phone: phone,
        items,
        total: v.t,
        date: v.created_at || day(0),
        due_date: v.due,
        is_draft: Boolean(v.draft),
        format,
        send_to_whatsapp: Boolean(S.WA.qr_connected)
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'تعذر إرسال الفاتورة');

    S.WA.messages = [
      {
        direction: 'out',
        body: data.sent
          ? `تم إرسال الفاتورة **${v.n}** مباشرة إلى واتساب **${cName}** ✓`
          : `تم تجهيز الفاتورة **${v.n}** (اربط واتساب برمز QR للإرسال التلقائي المباشر):`,
        png_data_url: data.png_data_url || null,
        pdf_data_url: data.pdf_data_url || null,
        pdf_name: data.pdf_name || `${v.n}.pdf`,
        customer_name: cName,
        created_at: new Date().toISOString()
      },
      ...(S.WA.messages || [])
    ];
    toast(data.sent ? `أُرسلت الفاتورة ${v.n} عبر واتساب بنجاح ✓` : `جهّزت الفاتورة ${v.n} بنجاح ✓`);
    if (S.tab === 8) window.render();
  } catch (err) {
    toast(err.message || 'تعذر إرسال الفاتورة');
  }
}

export async function sendSelectedInvViaAgent(e) {
  e.preventDefault();
  const invNum = e.target.inv_num.value;
  const fmt = e.target.fmt.value;
  return sendInvViaAgent(invNum, fmt);
}

