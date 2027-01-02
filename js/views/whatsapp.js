import { S, isPro, clientName, clientWa, get as getInv, paid, rem, load } from '../state.js';
import { isOfflineNow } from '../offline.js';
import { esc, f, day, toast, apiUrl, getApiBase, setApiBase, formatChatHTML, waNum, pwInput } from '../utils.js';
import { LIMITS, TRIAL_MS, showUpgrade, getTrialStatus, proTrialLabel, hasProTrial, consumeProTrial, upgradeWaLink } from '../plans.js';
import { t, tr } from '../i18n.js';

const WA_PAY_METHOD_NAMES = {
  bankily: 'Bankily',
  sedad: 'Sedad',
  masrvi: 'Masrvi',
  cash: 'نقداً'
};

function computeLocalInvPayMeta(v) {
  const isDraft = Boolean(v?.draft);
  const total = Number(v?.t || 0);
  const isPaid = !isDraft && total > 0 && rem(v) <= 0.009;
  const paymentStatus = isPaid ? 'paid' : (isDraft ? 'draft' : 'unpaid');
  let paymentRef = '';
  if (isPaid && Array.isArray(v?.pay) && v.pay.length) {
    const sorted = v.pay.slice().sort((a, b) => String(a?.d || '').localeCompare(String(b?.d || '')));
    const last = sorted[sorted.length - 1];
    const mKey = String(last?.m || '').trim().toLowerCase();
    const mLabel = WA_PAY_METHOD_NAMES[mKey] || String(last?.m || '').trim();
    const pDate = String(last?.d || '').trim().slice(0, 10);
    const ref = String(last?.r || '').trim();
    if (mLabel && pDate) paymentRef = `${mLabel} · ${pDate}`;
    else if (mLabel && ref) paymentRef = `${mLabel} · ${ref}`;
    else paymentRef = mLabel || ref || pDate || '';
  }
  return { isDraft, isPaid, paymentStatus, paymentRef };
}

function getBaseSimChips() {
  return [
    tr('السلام عليكم، ما هي خدماتكم وأسعاركم؟', 'Bonjour, quels sont vos produits et vos prix ?', 'Hello, what are your products and prices?'),
    tr('أريد طلب تصوير منتجات احترافي', 'Je veux commander un pack produit', 'I want to order a product'),
    tr('أرسل لي الفاتورة صورة و PDF', 'Envoyez-moi la facture en image et PDF', 'Send me the invoice as image and PDF'),
    tr('كيف الجو اليوم في نواكشوط؟', 'Quel temps fait-il aujourd’hui à Nouakchott ?', 'How is the weather in Nouakchott today?')
  ];
}

function getTrainChips() {
  return [
    tr('التوصيل متوفر داخل نواكشوط خلال ساعتين ومجاني فوق 10 آلاف أوقية', 'Livraison disponible à Nouakchott en 2h, gratuite dès 10 000 MRU', 'Delivery in Nouakchott within 2 hours, free above 10,000 MRU'),
    tr('أوقات العمل يوميًا من 9 صباحًا حتى 10 مساءً', 'Horaires d’ouverture : tous les jours de 9h à 22h', 'Open daily from 9 AM to 10 PM'),
    tr('إذا سألك الزبون عن شيء خارج الموضوع أجب بلطف وذكاء ثم عرّفه بخدماتنا', 'Si un client pose une question hors sujet, réponds poliment puis présente nos services', 'If a customer asks something off-topic, reply politely then introduce our services'),
    tr('نقبل الدفع عبر بنكيلي وسداد، وعند أي طلب أرسل الفاتورة فورًا', 'Nous acceptons Bankily et Sedad, envoie la facture dès qu’une commande est passée', 'We accept Bankily & Sedad, send the invoice immediately on any order')
  ];
}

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

function cacheTrainingLocal(trData) {
  S.WA.training = {
    instructions: String(trData?.instructions || ''),
    rules: Array.isArray(trData?.rules) ? trData.rules : [],
    invoice_media: ['image', 'pdf', 'both', 'none'].includes(trData?.invoice_media) ? trData.invoice_media : 'image'
  };
  try { localStorage.setItem(trainStorageKey(), JSON.stringify(S.WA.training)); } catch (_) {}
}

async function persistWaTraining(trData) {
  cacheTrainingLocal(trData);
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
  if (isOfflineNow()) {
    S.WA.server_online = false;
    S.WA.server_checked = true;
    S.WA.brand_agent_ready = false;
    return false;
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const resp = await fetch(apiUrl('/health'), { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const h = await resp.json().catch(() => null);
      if (h && h.ok && h.service === 'rawaj-app') {
        const prevOtp = Boolean(S.WA.otp_configured);
        S.WA.server_online = true;
        S.WA.server_checked = true;
        S.WA.otp_configured = Boolean(h.whatsapp_otp_configured);
        S.WA.brand_agent_ready = Boolean(h.invoice_agent_ready ?? h.brand_agent_ready ?? h.ai_configured);
        if (prevOtp !== S.WA.otp_configured && !S.WS && !S.DEMO && document.getElementById('authCard') && typeof window.login === 'function') {
          window.login();
        }
        return true;
      }
    }
  } catch (_) {}
  S.WA.server_online = false;
  S.WA.server_checked = true;
  S.WA.otp_configured = false;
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
    return toast(tr('أدخل رابط خادم صالحًا يبدأ بـ https://', 'Entrez une URL serveur valide commençant par https://', 'Enter a valid server URL starting with https://'));
  }
  setApiBase(raw);
  const okLive = await checkServerHealth();
  if (okLive) {
    S.WA.qr_error = '';
    toast(tr('تم ربط خادم رَواج الحي بنجاح ✓ رمز QR جاهز الآن!', 'Serveur Rawaj connecté ✓ Le QR code est prêt !', 'Rawaj live server connected ✓ QR code ready!'));
    if (document.getElementById('dlg')?.open) document.getElementById('dlg').close();
    await loadWhatsApp();
  } else {
    toast(raw ? tr('تعذر الوصول للخادم — تأكد من الرابط', 'Serveur inaccessible — vérifiez le lien', 'Server unreachable — check the URL') : tr('تمت العودة للخادم الافتراضي', 'Retour au serveur par défaut', 'Reverted to default server'));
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
  toast(tr('معاينة تفاعلية لرمز QR', 'Aperçu interactif du QR code', 'Interactive QR preview'));
}

export function pendingWaDrafts() {
  return S.V.filter(v =>
    v.draft && (
      String(v.desc || '').includes('[واتساب]') || String(v.desc || '').includes('[WhatsApp]') ||
      (v.items || []).some(it => String(it.description || '').includes('[واتساب]') || String(it.description || '').includes('[WhatsApp]'))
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
            <strong style="font-size:15.5px">${tr(`طلبات واتساب بانتظار موافقتك (${list.length})`, `Commandes WhatsApp en attente (${list.length})`, `WhatsApp orders awaiting approval (${list.length})`)}</strong>
            <div class="mut">${tr('راجع الطلب واعتمد الفاتورة بضغطة واحدة', 'Vérifiez et validez la facture en un clic', 'Review and issue the invoice in one tap')}</div>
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
            <button class="sm p" onclick="issue('${v.n}')">${tr('موافقة وتأكيد', 'Valider', 'Approve')}</button>
            <button class="sm" onclick="show('${v.n}')">${tr('معاينة', 'Voir', 'Preview')}</button>
            <button class="sm danger" onclick="delDraft('${v.n}')">${tr('رفض', 'Refuser', 'Reject')}</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

export function waOwnerAlertsHTML() {
  const alerts = Array.isArray(S.WA.alerts) && S.WA.alerts.length
    ? S.WA.alerts
    : (Array.isArray(S.BZ?._wa_alerts) ? S.BZ._wa_alerts : []);
  if (!alerts.length) return '';
  return `
    <div class="card wa-alert-card mt-2">
      <div class="row" style="margin-bottom:6px">
        <strong style="font-size:15px">🔔 ${tr(`تنبيهات وكيل واتساب (${alerts.length})`, `Alertes Agent WhatsApp (${alerts.length})`, `WhatsApp Agent Alerts (${alerts.length})`)}</strong>
        <button type="button" class="sm" onclick="clearWaOwnerAlert('')">${tr('مسح الكل', 'Tout effacer', 'Clear all')}</button>
      </div>
      ${alerts.slice(0, 6).map(al => `
        <div class="wa-owner-alert-item">
          <div>
            <strong>${al.type === 'out_of_stock' ? '📦 ' : al.type === 'bankily_manual_confirm' ? '🧾 ' : al.type === 'bankily_draft' ? '💳 ' : '⚠️ '}${esc(al.customer_name || al.customer_phone || '')}</strong>
            <div class="mut">${esc(al.message || '')}</div>
          </div>
          <div class="row-start" style="gap:6px">
            ${al.invoice_number ? `<button type="button" class="sm p" onclick="show('${esc(al.invoice_number)}')">${esc(tr('فتح الفاتورة', 'Ouvrir', 'Open'))}</button>` : ''}
            <button type="button" class="sm" onclick="clearWaOwnerAlert('${esc(al.id || '')}')" aria-label="${esc(tr('إخفاء', 'Fermer', 'Dismiss'))}">✕</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

export async function loadWhatsApp() {
  getWaTraining();
  if (S.BZ && typeof S.BZ._wa_qr_anti_ban === 'boolean') {
    S.WA.qr_anti_ban = S.BZ._wa_qr_anti_ban;
  }
  if (S.BZ && typeof S.BZ._wa_auto_mark_paid === 'boolean') {
    S.WA.auto_mark_paid = S.BZ._wa_auto_mark_paid;
  }
  if (Array.isArray(S.BZ?._wa_alerts)) {
    S.WA.alerts = S.BZ._wa_alerts;
  }
  if (S.DEMO) return;
  if (!S.db || !S.WS) return;
  if (isOfflineNow() || S.OFFLINE) {
    S.WA.server_online = false;
    S.WA.server_checked = true;
    S.WA.loaded = true;
    return;
  }

  await checkServerHealth();

  try {
    const r = await S.db.rpc('get_whatsapp_status', { w: S.WS });
    if (!r.error && r.data) {
      const nextAntiBan = typeof r.data.qr_anti_ban === 'boolean'
        ? r.data.qr_anti_ban
        : (typeof S.BZ?._wa_qr_anti_ban === 'boolean' ? S.BZ._wa_qr_anti_ban : true);
      const nextAutoMarkPaid = typeof r.data.auto_mark_paid === 'boolean'
        ? r.data.auto_mark_paid
        : (typeof S.BZ?._wa_auto_mark_paid === 'boolean' ? S.BZ._wa_auto_mark_paid : true);
      S.WA = { ...S.WA, ...r.data, qr_anti_ban: nextAntiBan, auto_mark_paid: nextAutoMarkPaid, loaded: true };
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
        if (typeof q.qr_anti_ban === 'boolean') S.WA.qr_anti_ban = q.qr_anti_ban;
        if (q.phone) S.WA.display_phone = q.phone;
        if (['qr', 'connecting', 'linking'].includes(q.status)) beginQrPoll();
      }
      if (tResp && tResp.ok) {
        const tRes = await tResp.json();
        if (tRes?.training) cacheTrainingLocal(tRes.training);
        if (typeof tRes?.qr_anti_ban === 'boolean') S.WA.qr_anti_ban = tRes.qr_anti_ban;
        if (typeof tRes?.auto_mark_paid === 'boolean') S.WA.auto_mark_paid = tRes.auto_mark_paid;
        if (Array.isArray(tRes?.alerts)) S.WA.alerts = tRes.alerts;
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
    await new Promise(r => setTimeout(r, 2500));
    return await attempt();
  }
}

export async function startWaQr(force = false) {
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('ربط واتساب يتطلب اتصالًا بالإنترنت — الفواتير والزبناء والدفعات تعمل بدون إنترنت ✓', 'La connexion WhatsApp nécessite Internet — factures, clients et paiements fonctionnent hors ligne ✓', 'Linking WhatsApp requires internet — invoices, clients & payments work offline ✓'));
  }
  if (!S.WA.admin_enabled) return toast(tr('تم إيقاف الوكيل لهذا الحساب من الإدارة', 'Agent désactivé pour ce compte par l’administration', 'Agent disabled for this account by admin'));
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Votre essai gratuit est terminé sans frais. Passez à Pro pour continuer !', 'Your free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }
  if (!isPro()) consumeProTrial(t('nav_whatsapp'));

  if (S.DEMO) {
    S.WA.connection_mode = 'qr';
    S.WA.qr_status = 'qr';
    S.WA.qr_connected = false;
    S.WA.qr_pairing_code = null;
    S.WA.qr_error = '';
    S.WA.qr_data_url = demoQrSvgDataUrl();
    window.render();
    toast(tr('جاهز للمسح — امسح الرمز أو اضغط «محاكاة المسح»', 'Prêt à scanner — scannez ou cliquez « Simuler le scan »', 'Ready to scan — scan QR or tap "Simulate scan"'));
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
    if (!resp.ok) throw new Error(data.error || tr('تعذر إنشاء رمز QR من الخادم.', 'Impossible de générer le QR code.', 'Could not generate QR code.'));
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
    S.WA.qr_error = err.message || tr('الخادم يستيقظ الآن، اضغط «إنشاء رمز QR» مجددًا بعد لحظات.', 'Le serveur démarre, réessayez dans quelques instants.', 'Server is waking up, try again shortly.');
    window.render();
  }
}

export async function startWaPairing(e) {
  e.preventDefault();
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('ربط واتساب يتطلب اتصالًا بالإنترنت — الفواتير والزبناء والدفعات تعمل بدون إنترنت ✓', 'La connexion WhatsApp nécessite Internet — factures, clients et paiements fonctionnent hors ligne ✓', 'Linking WhatsApp requires internet — invoices, clients & payments work offline ✓'));
  }
  if (!S.WA.admin_enabled) return toast(tr('تم إيقاف الوكيل لهذا الحساب من الإدارة', 'Agent désactivé par l’administration', 'Agent disabled by admin'));
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }
  if (!isPro()) consumeProTrial(t('nav_whatsapp'));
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
    toast(tr('تم توليد كود الربط (معاينة)', 'Code d’association généré (aperçu)', 'Pairing code generated (preview)'));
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
    if (!resp.ok) throw new Error(data.error || tr('تعذر توليد كود الربط من الخادم.', 'Impossible de générer le code.', 'Could not generate pairing code.'));
    S.WA.server_online = true;
    S.WA.qr_status = data.status;
    S.WA.qr_data_url = data.qrDataUrl || null;
    S.WA.qr_pairing_code = data.pairingCode || null;
    S.WA.qr_error = data.error || '';
    if (['qr', 'connecting', 'linking'].includes(data.status)) beginQrPoll();
    window.render();
  } catch (err) {
    S.WA.qr_status = 'error';
    S.WA.qr_error = err.message || tr('تعذر توليد كود الربط، أعد المحاولة بعد لحظات.', 'Échec de génération du code, réessayez.', 'Could not generate code, retry shortly.');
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
        toast(tr('تم ربط واتساب كجهاز مصاحب بنجاح ✓', 'WhatsApp connecté avec succès ✓', 'WhatsApp linked successfully ✓'));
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
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }
  if (!isPro()) consumeProTrial(t('nav_whatsapp'));
  S.WA.qr_status = 'connected';
  S.WA.qr_connected = true;
  S.WA.qr_data_url = null;
  S.WA.qr_pairing_code = null;
  S.WA.shop_enabled = true;
  S.WA.display_phone = S.WA.display_phone || S.BZ.phone || '22227690914';
  window.render();
  toast(tr('تم ربط واتساب بنجاح ✓', 'WhatsApp connecté avec succès ✓', 'WhatsApp connected ✓'));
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
    toast(tr('تم فصل الجهاز المصاحب', 'Appareil déconnecté', 'Device disconnected'));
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
    toast(tr('تم فصل الجهاز المصاحب بنجاح', 'Appareil déconnecté ✓', 'Device disconnected ✓'));
  } catch (err) {
    toast(err.message || tr('تعذر فصل الجهاز', 'Impossible de déconnecter', 'Failed to disconnect'));
  }
}

export function whatsappView() {
  const isTrialMode = !isPro();
  const trialSt = isTrialMode ? getTrialStatus() : null;
  const trialExpired = isTrialMode && Boolean(trialSt?.expired);

  if (trialExpired) {
    const isStarterAcct = Boolean(trialSt?.isStarter);
    return `
      <section class="app-hero" style="margin-bottom:14px">
        <div>
          <span class="pro-pill lg">${isStarterAcct ? tr('ميزة Pro ✦', 'Fonction Pro ✦', 'Pro Feature ✦') : tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended')}</span>
          <h2 style="margin-top:8px">${isStarterAcct
            ? tr('وكيل واتساب التلقائي متاح في باقة Pro', 'Agent WhatsApp IA inclus dans Pro', 'WhatsApp AI Agent is included in Pro')
            : tr('انتهت التجربة تلقائيًا بدون أي خصم', 'Essai terminé automatiquement sans frais', 'Trial ended automatically with zero charges')}</h2>
          <p>${isStarterAcct
            ? tr('أنت حاليًا على <strong>باقة التاجر (600 أوقية/شهر)</strong> — لديك فواتير وزبناء ومنتجات وتقارير بلا حدود + تذكير واتساب اليدوي ✓. لتفعيل الرد التلقائي بالذكاء الاصطناعي وقراءة الصوت والصور (100 رسالة/شهر)، ارتقِ إلى <strong>Pro (1,100 أوقية)</strong>.', 'Vous êtes sur le <strong>Forfait Commerçant (600 MRU/mois)</strong> — tout est illimité avec rappels WhatsApp manuels ✓. Passez à <strong>Pro (1,100 MRU)</strong> pour l’Agent WhatsApp IA (100 messages/mois).', 'You are on the <strong>Merchant Plan (600 MRU/mo)</strong> — unlimited shop tools & manual WhatsApp reminders ✓. Upgrade to <strong>Pro (1,100 MRU)</strong> for the WhatsApp AI Agent (100 messages/mo).')
            : tr('انتهت فترة الشهر المجاني تلقائيًا دون خصم أي مبلغ. اشترك في <strong>Pro</strong> داخل التطبيق ببانكيلي أو سداد أو مصرفي لربط دائم وحصة <strong>100 رسالة شهريًا</strong>!', 'Votre mois gratuit est terminé sans aucun prélèvement. Passez à <strong>Pro</strong> pour une connexion permanente et <strong>100 messages/mois</strong> !', 'Your free month ended with zero charges. Upgrade to <strong>Pro</strong> for permanent connection and <strong>100 messages/month</strong>!')}</p>
          <div class="row-start">
            <button type="button" class="acc" onclick="proSubscribeModal('monthly','pro')">${t('pay_in_app_btn')}</button>
            ${S.DEMO ? `<button type="button" class="sm" style="background:#144B59;color:#fff;border-color:#266373" onclick="toggleDemoPlan('pro')">${tr('تفعيل PRO في المعاينة', 'Activer PRO (démo)', 'Enable PRO (demo)')}</button>` : ''}
          </div>
        </div>
        <div class="hero-art-stage" style="display:flex;justify-content:center">
          <div class="tile-3d" style="width:136px;height:136px;border-radius:32px;padding:10px">
            <img src="assets/ico-whatsapp.jpg" alt="${esc(t('nav_whatsapp'))}">
          </div>
        </div>
      </section>

      <div class="grid">
        <div class="card">
          <strong>${tr('يسمع الفويس أوفر ويرد بذكاء', 'Écoute les notes vocales & répond', 'Listens to voice notes & replies')}</strong>
          <p class="mut" style="margin:6px 0 0">${tr('يفهم رسائل الزبناء الصوتية وتدرّبه أنت أيضًا بصوتك بدون أي قوالب.', 'Comprend les vocaux clients et se forme librement avec votre voix.', 'Understands customer voice notes and learns directly from your voice.')}</p>
        </div>
        <div class="card">
          <strong>${tr('يرسل الفواتير صورة و PDF', 'Envoie les factures en image & PDF', 'Sends invoices as Image & PDF')}</strong>
          <p class="mut" style="margin:6px 0 0">${tr('يرد بأسعارك الحقيقية ويرسل الفاتورة للزبون تلقائيًا أو بموافقتك.', 'Répond avec vos vrais tarifs et envoie la facture automatiquement ou après validation.', 'Replies with your real prices and sends invoices automatically or on approval.')}</p>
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
  const limit = Number(waCfg.monthly_limit || 100);
  const pct = isTrialMode
    ? (trialSt?.started ? Math.min(100, Math.max(4, Math.round(((TRIAL_MS - trialSt.remainingMs) / TRIAL_MS) * 100))) : 0)
    : Math.min(100, Math.round((used / limit) * 100));
  const liveOrigin = getApiBase() || location.origin;
  const webhookUrl = `${liveOrigin}/api/whatsapp/webhook`;
  const isLiveServer = S.DEMO || waCfg.server_online || hasConfiguredBackend();
  const isConnected = waCfg.qr_connected || waCfg.has_token;

  const statusBadge = !waCfg.admin_enabled
    ? `<span class="tag overdue">${tr('موقوف من إدارة رَواج', 'Désactivé par l’admin', 'Disabled by admin')}</span>`
    : isTrialMode
      ? `<span class="pro-pill">${esc(proTrialLabel())}</span>`
      : waCfg.shop_enabled && (isConnected || S.DEMO)
        ? `<span class="tag paid">${tr('شغّال ويرد على الزبناء ✓', 'Actif et répond aux clients ✓', 'Active & replying ✓')}</span>`
        : `<span class="tag draft">${tr('غير مربوط / متوقف', 'Non connecté / Arrêté', 'Disconnected / Stopped')}</span>`;

  const mediaMode = training.invoice_media || 'image';
  const isRecTrain = WA_REC.active && WA_REC.mode === 'train';
  const isRecSim = WA_REC.active && WA_REC.mode === 'sim';

  const connectSection = `
    <div class="card mt-2">
      <div class="row">
        <strong>${isTrialMode ? t('trial_banner_cta') : tr('الاستهلاك الشهري للوكيل', 'Quota mensuel de l’agent', 'Monthly agent usage')}</strong>
        <strong class="${!isTrialMode && used >= limit ? 'overdue' : 'paid'}">${isTrialMode ? esc(proTrialLabel()) : `${used} / ${limit} ${tr('رسالة', 'msg', 'msg')}`}</strong>
      </div>
      <div class="bar-wrap" style="margin-bottom:4px">
        <div class="bar"><i style="width:${pct}%;${!isTrialMode && used >= limit ? 'background:var(--bad)' : ''}"></i></div>
        <span class="bar-pct">${pct}%</span>
      </div>
      <div class="mut">${isTrialMode ? `${t('trial_banner_cta')} — ${t('trial_no_card_note')}` : tr(`يتجدد الحد تلقائيًا بداية كل شهر ميلادي (${limit} رسالة/شهر).`, `Se renouvelle automatiquement chaque mois (${limit} messages/mois).`, `Resets automatically every month (${limit} messages/month).`)}</div>
    </div>

    <div class="card mt-2">
      <strong style="display:block;margin-bottom:4px">${tr('إرسال الفاتورة تلقائيًا عبر واتساب', 'Envoi automatique des factures WhatsApp', 'Auto-send invoice via WhatsApp')}</strong>
      <p class="mut" style="margin:0 0 8px">${tr('اختر كيف يرسل الوكيل الفاتورة للزبون عند الطلب أو عندما يطلبها:', 'Choisissez le format d’envoi de la facture au client :', 'Choose how the agent sends invoices to customers:')}</p>
      <div class="seg-tabs" id="waMediaTabs">
        <button type="button" class="${mediaMode === 'image' ? 'on' : ''}" onclick="setWaInvoiceMedia('image')">${tr('صورة', 'Image', 'Image')}</button>
        <button type="button" class="${mediaMode === 'pdf' ? 'on' : ''}" onclick="setWaInvoiceMedia('pdf')">PDF</button>
        <button type="button" class="${mediaMode === 'both' ? 'on' : ''}" onclick="setWaInvoiceMedia('both')">${tr('صورة + PDF', 'Image + PDF', 'Image + PDF')}</button>
        <button type="button" class="${mediaMode === 'none' ? 'on' : ''}" onclick="setWaInvoiceMedia('none')">${tr('نص فقط', 'Texte seul', 'Text only')}</button>
      </div>

      <strong style="display:block;margin:12px 0 4px">${tr('طريقة تأكيد الفاتورة', 'Validation des commandes', 'Invoice confirmation mode')}</strong>
      <div class="seg-tabs" id="waIssueTabs">
        <button type="button" class="${!waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(false)">${tr('يسألني أولًا (مسودة)', 'Brouillon d’abord', 'Draft first')}</button>
        <button type="button" class="${waCfg.auto_issue ? 'on' : ''}" onclick="setWaAutoIssue(true)">${tr('يؤكدها فورًا', 'Auto-valider', 'Auto-confirm')}</button>
      </div>

      <strong style="display:block;margin:12px 0 4px">${tr('تعليم الفاتورة مدفوعة', 'Marquage facture payée', 'Mark invoice as paid')}</strong>
      <p class="mut" style="margin:0 0 8px">${waCfg.auto_mark_paid !== false
        ? tr('تلقائي: عند التحقق من إيصال بانكيلي يعلّم الوكيل الفاتورة مدفوعة ويرسل نسخة «مدفوعة ✓» للزبون فورًا.', 'Auto : dès vérification du reçu Bankily, l’agent marque la facture payée et l’envoie.', 'Auto: once a Bankily receipt is verified, the agent marks it paid and sends the paid invoice.')
        : tr('يدوي: يبقي الوكيل الفاتورة غير مدفوعة وينبّهك لتأكيد الدفع وتعليمها مدفوعة بنفسك.', 'Manuel : l’agent garde la facture impayée et vous alerte pour la confirmer manuellement.', 'Manual: the agent keeps the invoice unpaid and alerts you to confirm and mark it paid yourself.')}</p>
      <div class="seg-tabs" id="waMarkPaidTabs">
        <button type="button" class="${waCfg.auto_mark_paid !== false ? 'on' : ''}" onclick="setWaAutoMarkPaid(true)">${tr('تلقائي من الوكيل', 'Automatique (Agent)', 'Automatic (Agent)')}</button>
        <button type="button" class="${waCfg.auto_mark_paid === false ? 'on' : ''}" onclick="setWaAutoMarkPaid(false)">${tr('يدوي مني', 'Manuel (Moi)', 'Manual (Me)')}</button>
      </div>

      <div class="row mt-2" style="padding-top:10px;border-top:1px solid var(--line)">
        <div>
          <strong>${tr('حالة الوكيل لمتجرك', 'État de l’agent', 'Agent status')}</strong>
          <div class="mut">${waCfg.shop_enabled ? tr('الوكيل نشط ويرد على الرسائل النصية والفويس أوفر 🎙️', 'Actif : répond aux textes et vocaux 🎙️', 'Active: replies to text and voice notes 🎙️') : tr('الوكيل متوقف حاليًا', 'Actuellement en pause', 'Currently paused')}</div>
        </div>
        <button type="button" class="sm ${waCfg.shop_enabled ? 'danger' : 'p'}" onclick="toggleWaShop()">${waCfg.shop_enabled ? tr('إيقاف الوكيل', 'Mettre en pause', 'Pause agent') : tr('تشغيل الوكيل', 'Activer l’agent', 'Start agent')}</button>
      </div>
    </div>

    <div class="card mt-2">
      <div class="row" style="margin-bottom:6px">
        <strong>${tr('ربط رقم واتساب محلك', 'Connecter le WhatsApp de votre boutique', 'Connect your shop WhatsApp')}</strong>
        ${!S.DEMO ? `<span class="tag ${waCfg.server_online ? 'paid' : 'unpaid'}">${waCfg.server_online ? tr('متصل ✓', 'En ligne ✓', 'Online ✓') : tr('جاهز ⚡', 'Prêt ⚡', 'Ready ⚡')}</span>` : ''}
      </div>
      <div class="seg-tabs" id="waConnTabs">
        <button type="button" class="${connMode === 'qr' ? 'on' : ''}" onclick="setWaConnMode('qr')">${tr('رمز QR (سريع)', 'QR Code (rapide)', 'QR Code (fast)')}</button>
        <button type="button" class="${connMode === 'cloud_api' ? 'on' : ''}" onclick="setWaConnMode('cloud_api')">${tr('ربط ميتا الرسمي ✓', 'Meta Officiel ✓', 'Official Meta ✓')}</button>
      </div>

      ${connMode === 'qr' ? `
        <div class="qr-risk-box" role="alert">
          <div class="qr-risk-head">
            <span>⚠️</span>
            <strong>${tr('تنبيه مهم: خطورة الحظر عند الربط برمز QR', 'Attention : risque de blocage via QR Code', 'Warning: Ban risk with QR Code linking')}</strong>
          </div>
          <p>${tr('الربط عبر رمز QR غير رسمي من واتساب؛ وقد يعرّض رقمك أحيانًا للتقييد أو الحظر إذا كانت الرسائل كثيرة أو متتالية. <strong>لحماية رقم متجرك الأساسي، الأفضل لك استخدام الربط الرسمي من ميتا (Meta)</strong> لأنه معتمد وآمن 100% بدون خطر حظر.', 'La connexion par QR Code n’est pas officielle et peut exposer votre numéro à une restriction en cas de volume élevé. <strong>Pour protéger votre numéro principal, utilisez la connexion officielle Meta</strong> (100 % sûre, sans risque de blocage).', 'QR Code linking is unofficial and may expose your number to restrictions under heavy messaging. <strong>To protect your main business number, use Official Meta API</strong> (100% safe, zero ban risk).')}</p>
          <button type="button" class="sm acc" onclick="setWaConnMode('cloud_api')">${tr('الانتقال للربط الرسمي من ميتا ‹', 'Passer à Meta Officiel ›', 'Switch to Official Meta ›')}</button>
        </div>

        <div class="anti-ban-card" id="waAntiBanCard">
          <label class="anti-ban-row" for="waAntiBanToggle">
            <div class="anti-ban-copy">
              <strong>🛡️ ${tr('وضع الحماية من الحظر (موصى به)', 'Mode anti-blocage (recommandé)', 'Anti-Ban Protection Mode (Recommended)')}</strong>
              <small>${tr('يُبطئ الرد قليلاً ليبدو طبيعياً ويقلل احتمال تقييد الرقم.', 'Ralentit légèrement les réponses pour paraître naturel et réduire le risque de restriction.', 'Slightly slows replies to feel natural and reduce the risk of number restrictions.')}</small>
            </div>
            <span class="rawaj-switch">
              <input id="waAntiBanToggle" type="checkbox" ${waCfg.qr_anti_ban !== false ? 'checked' : ''} onchange="toggleWaAntiBan(this.checked)" aria-label="${esc(tr('وضع الحماية من الحظر (موصى به)', 'Mode anti-blocage (recommandé)', 'Anti-Ban Protection Mode (Recommended)'))}">
              <span class="rawaj-switch-slider"></span>
            </span>
          </label>
        </div>

        <div class="qr-stage">
          ${waCfg.qr_connected ? `
            <div class="qr-connected-box">
              <div class="tile-3d sm"><img src="assets/ico-whatsapp.jpg" alt=""></div>
              <div>
                <strong class="paid" style="font-size:16px">${tr('واتساب مرتبط بنجاح ✓', 'WhatsApp connecté avec succès ✓', 'WhatsApp connected ✓')}</strong>
                <div class="mut">${tr('الرقم المتصل', 'Numéro connecté', 'Connected number')}: <bdi>${esc(waCfg.display_phone || tr('رقم متجرك', 'Votre numéro', 'Your number'))}</bdi> · ${tr('يسمع الفويس أوفر 🎙️', 'Vocaux activés 🎙️', 'Voice notes enabled 🎙️')}</div>
              </div>
            </div>
            <div class="row-start mt-2" style="justify-content:center">
              <button type="button" class="acc sm" onclick="setWaSubtab('train')">${tr('درّب وكيلك الآن 🧠', 'Former l’agent 🧠', 'Train agent 🧠')}</button>
              <button type="button" class="danger sm" onclick="disconnectWaQr()">${tr('فصل واتساب', 'Déconnecter', 'Disconnect')}</button>
            </div>
          ` : `
            ${!isLiveServer && waCfg.server_checked ? `
              <details class="extra-opts" style="margin-bottom:10px;text-align:start">
                <summary>${tr('إعدادات متقدمة: رابط خادم رَواج', 'Avancé : URL du serveur Rawaj', 'Advanced: Rawaj server URL')}</summary>
                <div class="server-box" style="margin-top:8px">
                  <p class="mut" style="margin:0 0 8px">${tr('الصق رابط خادم رَواج هنا ليعمل رمز QR الحي:', 'Collez l’URL du serveur Rawaj pour activer le QR code :', 'Paste your Rawaj server URL to enable live QR:')}</p>
                  <form onsubmit="saveApiServer(event)" class="row" style="gap:6px;flex-wrap:nowrap">
                    <input name="api_url" type="url" dir="ltr" value="${esc(getApiBase())}" placeholder="https://rawaj-app.onrender.com" style="flex:1;min-width:0;min-height:40px">
                    <button class="p sm">${t('btn_save')}</button>
                  </form>
                </div>
              </details>
            ` : ''}

            <ol class="qr-steps">
              <li>${tr('افتح <strong>واتساب</strong> على هاتف محلك', 'Ouvrez <strong>WhatsApp</strong> sur le téléphone de la boutique', 'Open <strong>WhatsApp</strong> on your shop phone')}</li>
              <li>${tr('اضغط <strong>⋮</strong> (أو الإعدادات) ← <strong>الأجهزة المرتبطة</strong>', 'Allez dans <strong>⋮</strong> (ou Réglages) → <strong>Appareils connectés</strong>', 'Tap <strong>⋮</strong> (or Settings) → <strong>Linked Devices</strong>')}</li>
              <li>${tr('اضغط <strong>ربط جهاز</strong> وامسح رمز QR (أو استخدم كود الـ 8 أرقام)', 'Appuyez sur <strong>Connecter un appareil</strong> et scannez le QR code', 'Tap <strong>Link a Device</strong> and scan the QR code')}</li>
            </ol>

            ${waCfg.qr_status === 'connecting' ? `
              <p class="mut" style="margin:14px 0">${tr('جارٍ تجهيز رمز QR من واتساب… انتظر لحظات.', 'Génération du QR code WhatsApp… patientez.', 'Generating WhatsApp QR code… please wait.')}</p>
            ` : waCfg.qr_status === 'linking' ? `
              <p class="paid" style="margin:14px 0;font-weight:700">${tr('تم مسح الرمز ✓ جارٍ إتمام الربط مع واتساب… انتظر بضع ثوانٍ.', 'Code scanné ✓ Finalisation de la connexion…', 'QR scanned ✓ Finalizing WhatsApp link…')}</p>
              <div class="row-start" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">${tr('توليد رمز جديد', 'Nouveau QR code', 'Generate new QR')}</button>
              </div>
            ` : waCfg.qr_data_url ? `
              <div class="qr-frame">
                <img src="${waCfg.qr_data_url}" alt="${esc(tr('رمز QR لربط واتساب', 'QR Code WhatsApp', 'WhatsApp QR Code'))}">
              </div>
              <p class="mut" style="margin:8px 0">${isLiveServer && !S.DEMO ? tr('امسح هذا الرمز الآن بكاميرا واتساب.', 'Scannez ce QR code maintenant avec WhatsApp.', 'Scan this code now with WhatsApp.') : tr('معاينة شكل رمز QR.', 'Aperçu du QR code.', 'QR code preview.')}</p>
              <div class="row-start" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">${tr('تحديث الرمز', 'Actualiser', 'Refresh QR')}</button>
                ${S.DEMO ? `<button type="button" class="sm acc" onclick="demoCompleteQr()">${tr('محاكاة مسح الرمز والربط ✓', 'Simuler le scan ✓', 'Simulate scan ✓')}</button>` : ''}
              </div>
            ` : waCfg.qr_pairing_code ? `
              <div class="pair-code-box">
                <span class="mut">${tr('أدخل هذا الكود في واتساب ← الأجهزة المرتبطة ← الربط برقم الهاتف:', 'Entrez ce code dans WhatsApp → Appareils connectés → Associer avec un numéro :', 'Enter this code in WhatsApp → Linked Devices → Link with phone number:')}</span>
                <strong dir="ltr">${esc(waCfg.qr_pairing_code)}</strong>
              </div>
              <div class="row-start mt-1" style="justify-content:center">
                <button type="button" class="sm" onclick="startWaQr(true)">${tr('العودة لرمز QR', 'Retour au QR', 'Back to QR')}</button>
                ${S.DEMO ? `<button type="button" class="sm acc" onclick="demoCompleteQr()">${tr('محاكاة تأكيد الربط ✓', 'Simuler la connexion ✓', 'Simulate link ✓')}</button>` : ''}
              </div>
            ` : `
              <button type="button" class="p" style="width:100%" onclick="startWaQr(false)">${tr('إنشاء رمز QR للربط', 'Générer le QR code', 'Generate QR Code')}</button>
            `}

            ${waCfg.qr_error ? `<p class="overdue mt-1" style="margin-bottom:0">${esc(waCfg.qr_error)}</p>` : ''}

            <details class="extra-opts mt-2" style="text-align:start">
              <summary>${tr('تستخدم هاتفًا واحدًا؟ اربط بكود من 8 أرقام بدون كاميرا', 'Un seul téléphone ? Connectez avec un code à 8 chiffres', 'Using one phone? Link with an 8-digit code')}</summary>
              <form onsubmit="startWaPairing(event)" class="mt-1">
                <label style="margin:0">${tr('رقم واتساب المحل (مع رمز الدولة، مثال: 22227690914)', 'Numéro WhatsApp (avec indicatif, ex : 22227690914)', 'Shop WhatsApp number (with country code, e.g. 22227690914)')}
                  <input name="pair_phone" dir="ltr" inputmode="tel" required value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22227690914">
                </label>
                <button class="acc sm mt-1" style="width:100%">${tr('توليد كود الربط (8 أرقام)', 'Générer le code (8 chiffres)', 'Generate pairing code')}</button>
              </form>
            </details>
          `}
        </div>
      ` : `
        <div class="mt-1">
          <div class="qr-safe-box">
            <strong>🛡️ ${tr('الربط الرسمي من ميتا (Meta Cloud API) — موصى به', 'Connexion Officielle Meta Cloud API — Recommandée', 'Official Meta Cloud API — Recommended')}</strong>
            <div class="mut" style="margin-top:3px">${tr('معتمد رسميًا من واتساب وميتا بدون خطر حظر رقمك، ويدعم سماع الفويس أوفر والرد التلقائي على مدار الساعة.', 'Officiellement approuvé par Meta sans risque de blocage, avec vocaux et réponses 24h/24.', 'Officially approved by Meta with zero ban risk, supporting voice notes and 24/7 replies.')}</div>
          </div>
          <div class="row mt-1">
            <span class="mut">${tr('رابط الاستقبال لإعدادات ميتا:', 'URL Webhook pour Meta :', 'Webhook URL for Meta:')}</span>
            <span class="tag ${waCfg.has_token ? 'paid' : 'draft'}">${waCfg.has_token ? tr('محفوظ 🔒', 'Enregistré 🔒', 'Saved 🔒') : tr('غير مربوط', 'Non connecté', 'Not linked')}</span>
          </div>
          <div class="row mt-1" style="background:var(--surface-2);padding:8px 10px;border-radius:12px;margin-bottom:10px">
            <code dir="ltr" style="font-size:12.5px;overflow-wrap:anywhere;flex:1">${esc(webhookUrl)}</code>
            <button type="button" class="sm" onclick="navigator.clipboard.writeText('${esc(webhookUrl)}');toast('${esc(tr('تم النسخ ✓', 'Copié ✓', 'Copied ✓'))}')">${tr('نسخ', 'Copier', 'Copy')}</button>
          </div>
          <form onsubmit="saveWaConfig(event)">
            <label>${tr('معرّف رقم واتساب من ميتا (Phone Number ID)', 'Phone Number ID (Meta)', 'Meta Phone Number ID')}
              <input name="phone_number_id" dir="ltr" inputmode="numeric" value="${esc(waCfg.phone_number_id || '')}" placeholder="109876543210987">
            </label>
            <label>${tr('رقم واتساب المحل', 'Numéro WhatsApp de la boutique', 'Shop WhatsApp number')}
              <input name="display_phone" dir="ltr" inputmode="tel" value="${esc(waCfg.display_phone || S.BZ.phone || '')}" placeholder="22227690914">
            </label>
            <label>${tr('رمز الوصول الرسمي (Meta Access Token)', 'Jeton d’accès Meta (Access Token)', 'Meta Access Token')}
              ${pwInput({ name: 'access_token', minlength: 0, required: false, autocomplete: 'off', placeholder: waCfg.has_token ? tr('•••••••• (محفوظ)', '•••••••• (enregistré)', '•••••••• (saved)') : tr('الصق الرمز هنا', 'Collez le jeton ici', 'Paste token here') })}
            </label>
            <label>${tr('ترحيب المتجر (اختياري)', 'Message d’accueil (optionnel)', 'Shop greeting (optional)')}
              <textarea name="greeting" rows="2" maxlength="400" placeholder="${esc(tr('مثال: نعمل يوميًا من 9 صباحًا حتى 10 مساءً', 'Ex : Ouvert tous les jours de 9h à 22h', 'e.g. Open daily 9 AM – 10 PM'))}">${esc(waCfg.greeting || '')}</textarea>
            </label>
            <button class="p mt-1" style="width:100%">${tr('حفظ الربط الرسمي', 'Enregistrer la connexion officielle', 'Save Official Link')}</button>
          </form>
        </div>
      `}
    </div>
  `;

  const savedNotesCount = training.rules.length + (training.instructions ? training.instructions.split('\n').filter(Boolean).length : 0);

  const trainSection = `
    <div class="card mt-2">
      <strong>🧠 ${tr('تحدّث مع وكيلك أو أرسل له فويس أوفر (بدون أي قوالب)', 'Parlez ou envoyez un vocal à votre agent (libre)', 'Chat or send a voice note to train your agent')}</strong>
      <p class="mut" style="margin:4px 0 10px">${tr('تكلّم معه بحرّية بالكتابة أو بالصوت 🎙️ كأنه مساعد ذكي يعمل معك — أخبره عن متجرك وأسلوبك وسيحفظ كل شيء فورًا ويجيب حتى على الأسئلة خارج الموضوع بلطف وذكاء:', 'Parlez-lui librement par écrit ou vocal 🎙️ : expliquez vos tarifs, horaires et style, il mémorise tout instantanément :', 'Talk freely via text or voice 🎙️ — tell them about your shop, prices, and style and they remember everything:')}</p>

      <div id="waTrainLog">
        ${trainChat.length
          ? trainChat.slice(-10).map(m => `
              <div class="msg ${m.role === 'user' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.role === 'user' ? tr('أنت (صاحب المتجر)', 'Vous (commerçant)', 'You (owner)') : tr('وكيلك 🤖', 'Votre agent 🤖', 'Your agent 🤖')}</div>
                ${m.role === 'user' ? `<div class="msg-txt">${esc(m.content)}</div>` : formatChatHTML(m.content)}
              </div>
            `).join('')
          : `<div class="msg">${tr('أهلًا بك! أنا وكيلك الذكي على واتساب 👋 كلّمني بحرّية أو اضغط زر المايك 🎙️ وأرسل لي فويس أوفر — اشرح لي كيف تحب أن أتعامل مع زبائنك، وماذا أقول عن التوصيل والأسعار وحتى لو سأل الزبون عن موضوع خارج المتجر!', 'Bonjour ! Je suis votre agent WhatsApp 👋 Parlez-moi librement ou envoyez un vocal 🎙️ pour m’expliquer comment répondre à vos clients (livraison, tarifs, horaires...).', 'Hi! I’m your WhatsApp Agent 👋 Chat freely or tap the mic 🎙️ to send a voice note — tell me how to answer your customers!')}</div>`
        }
        ${waCfg.train_wait ? `<div class="msg msg-wait">${tr('جارٍ الاستماع والفهم وتحديث ذاكرة الوكيل…', 'Écoute et mise à jour de la mémoire…', 'Listening and updating agent memory…')}</div>` : ''}
      </div>

      <div class="chips">${getTrainChips().map((c, i) => `<button type="button" onclick="pickWaTrainChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="sendWaTrain(event)" class="mt-1">
        <textarea id="waTrainInput" name="tmsg" rows="2" required maxlength="1000" placeholder="${esc(tr('اكتب كلامك العادي لوكيلك أو اضغط 🎙️ لتسجيل فويس أوفر…', 'Écrivez librement à votre agent ou appuyez sur 🎙️ pour un vocal…', 'Type freely to your agent or tap 🎙️ for a voice note…'))}"></textarea>
        <div class="row-start mt-1" style="flex-wrap:wrap">
          <button type="button" id="waTrainMicBtn" class="mic-btn ${isRecTrain ? 'rec' : ''}" onclick="toggleWaVoiceRec('train')" ${waCfg.train_wait ? 'disabled' : ''}>
            ${isRecTrain ? tr('⏹ إيقاف وإرسال الصوت', '⏹ Arrêter et envoyer', '⏹ Stop & send voice') : tr('🎙️ سجّل فويس أوفر', '🎙️ Enregistrer vocal', '🎙️ Record voice')}
          </button>
          <button class="p" ${waCfg.train_wait || isRecTrain ? 'disabled' : ''}>${tr('أرسل لوكيلك', 'Envoyer', 'Send')}</button>
          <button type="button" class="sm" onclick="setWaSubtab('test')">${tr('جرّب ردوده الآن ‹', 'Tester les réponses ›', 'Test replies ›')}</button>
        </div>
      </form>
    </div>

    <details class="card mt-2 extra-opts">
      <summary style="font-weight:800;cursor:pointer">🗂️ ${tr('عرض أو تعديل ذاكرة الوكيل المحفوظة', 'Voir ou modifier la mémoire enregistrée', 'View or edit saved agent memory')} (${savedNotesCount})</summary>
      <div class="mt-2">
        ${training.rules.length
          ? training.rules.map((r, i) => `
              <div class="train-rule-card">
                <div>
                  <div><strong>${tr('الموضوع:', 'Sujet :', 'Topic:')}</strong> ${esc(r.q || tr('ملاحظة عامة', 'Note générale', 'General note'))}</div>
                  <div class="mut" style="margin-top:3px"><strong>${tr('ما حفظه الوكيل:', 'Réponse mémorisée :', 'Saved answer:')}</strong> ${esc(r.a)}</div>
                </div>
                <button type="button" class="sm danger" onclick="delWaRule(${i})">${t('btn_delete')}</button>
              </div>
            `).join('')
          : `<p class="mut" style="margin:4px 0">${tr('أي شيء تخبره به في المحادثة أو بالفويس أوفر سيُحفظ هنا تلقائيًا.', 'Tout ce que vous dites par texte ou vocal sera mémorisé ici.', 'Anything you share via text or voice will be saved here automatically.')}</p>`
        }

        <form onsubmit="saveWaInstructions(event)" class="mt-2" style="padding-top:10px;border-top:1px solid var(--line)">
          <label style="margin:0"><strong>${tr('ذاكرة الوكيل وتعليماته الحرة', 'Instructions libres de l’agent', 'Freeform agent instructions')}</strong>
            <textarea name="instr" rows="3" maxlength="3000" placeholder="${esc(tr('تُضاف هنا تلقائيًا كل توجيهاتك الصوتية والنصية ويمكنك تعديلها بحرية…', 'Vos consignes vocales et écrites apparaissent ici…', 'Your voice and text guidelines appear here…'))}">${esc(training.instructions || '')}</textarea>
          </label>
          <button class="p sm mt-1">${tr('حفظ التعديلات', 'Enregistrer', 'Save changes')}</button>
        </form>
      </div>
    </details>
  `;

  const testSection = `
    <div class="card mt-2">
      <strong>${tr('جرّب ردود وكيلك الآن (نص أو فويس أوفر 🎙️)', 'Testez votre agent maintenant (texte ou vocal 🎙️)', 'Test your agent now (text or voice 🎙️)')}</strong>
      <p class="mut" style="margin:4px 0 8px">${tr('الوكيل يسمع رسائل الزبائن الصوتية على واتساب تلقائيًا، ويرد بذكاء حتى على الأسئلة خارج الموضوع. جرّبه هنا كزبون:', 'L’agent écoute les vocaux clients et répond intelligemment. Testez-le ici comme un client :', 'The agent understands customer voice notes and replies naturally. Test it here as a customer:')}</p>
      <div class="chips">${getSimChips().map((c, i) => `<button type="button" onclick="pickWaSimChip(${i})">${esc(c)}</button>`).join('')}</div>
      <form onsubmit="runWaSim(event)" class="mt-1">
        <div class="row" style="gap:6px;flex-wrap:nowrap">
          <button type="button" id="waSimMicBtn" class="mic-btn icon-only ${isRecSim ? 'rec' : ''}" title="${esc(tr('سجّل رسالة صوتية كزبون', 'Enregistrer un vocal client', 'Record customer voice note'))}" onclick="toggleWaVoiceRec('sim')">${isRecSim ? '⏹' : '🎙️'}</button>
          <input id="waSimInput" name="msg" required maxlength="500" placeholder="${esc(isRecSim ? tr('جارٍ التسجيل… اضغط ⏹ للإرسال', 'Enregistrement… cliquez ⏹ pour envoyer', 'Recording… tap ⏹ to send') : tr(`اكتب رسالة زبون (مثال: أريد طلب ${S.P[0]?.name || 'خدمة'})`, `Écrivez un message client (ex : Je veux ${S.P[0]?.name || 'un produit'})`, `Type a customer message (e.g. I want ${S.P[0]?.name || 'a product'})`))}" style="flex:1;min-width:0">
          <button class="acc" id="waSimBtn" ${isRecSim ? 'disabled' : ''}>${tr('إرسال', 'Envoyer', 'Send')}</button>
        </div>
      </form>
      <div id="waChatLog" class="mt-2">
        ${(waCfg.messages || []).length
          ? waCfg.messages.slice(0, 14).slice().reverse().map(m => `
              <div class="msg ${m.direction === 'in' ? 'me' : ''}">
                <div style="font-size:11px;opacity:0.75;margin-bottom:2px">${m.direction === 'in' ? esc(m.customer_name || m.customer_phone || t('client_name_lbl')) : `${t('nav_whatsapp')} 🤖`}</div>
                ${m.direction === 'in' ? `<div class="msg-txt">${esc(m.body)}</div>` : formatChatHTML(m.body)}
                ${(m.png_data_url || m.pdf_data_url) ? `
                  <div class="wa-media-box">
                    ${m.png_data_url ? `<img class="wa-media-img" src="${m.png_data_url}" alt="${esc(tr('صورة الفاتورة', 'Image facture', 'Invoice image'))}">` : ''}
                    <div class="row-start">
                      ${m.png_data_url ? `<a class="btn sm" download="${esc((m.pdf_name || 'invoice').replace(/\.pdf$/i, ''))}.png" href="${m.png_data_url}">${tr('تحميل الصورة', 'Télécharger PNG', 'Download PNG')}</a>` : ''}
                      ${m.pdf_data_url ? `<a class="btn sm acc" download="${esc(m.pdf_name || 'invoice.pdf')}" href="${m.pdf_data_url}">${tr('تحميل الفاتورة PDF', 'Télécharger PDF', 'Download PDF')}</a>` : ''}
                    </div>
                  </div>
                ` : ''}
              </div>
            `).join('')
          : `<p class="mut" style="margin:6px 0 0">${tr('ستظهر هنا محادثات وكيل واتساب (النصية والصوتية) وصور الفواتير وملفات PDF التي يرسلها.', 'Les discussions WhatsApp (texte, vocal) et les factures PNG/PDF apparaîtront ici.', 'WhatsApp conversations (text & voice) and sent PNG/PDF invoices will appear here.')}</p>`
        }
      </div>
    </div>

    ${S.V.length ? `
      <div class="card mt-2">
        <strong>🧾 ${tr('أرسل فاتورة لزبونك عبر الوكيل (صورة أو PDF)', 'Envoyer une facture via l’agent (Image ou PDF)', 'Send an invoice via Agent (Image or PDF)')}</strong>
        <p class="mut" style="margin:4px 0 8px">${tr('اختر أي فاتورة من فواتيرك وأرسلها مباشرة إلى واتساب الزبون:', 'Choisissez une facture et envoyez-la directement sur WhatsApp :', 'Pick any invoice and send it directly to the client’s WhatsApp:')}</p>
        <form onsubmit="sendSelectedInvViaAgent(event)">
          <label>${tr('اختر الفاتورة', 'Choisir la facture', 'Select invoice')}
            <select name="inv_num">
              ${S.V.slice().reverse().slice(0, 20).map(v => `<option value="${esc(v.n)}">${esc(v.n)} — ${esc(clientName(v.c))} (${f(v.t)})</option>`).join('')}
            </select>
          </label>
          <label>${tr('الصيغة', 'Format', 'Format')}
            <select name="fmt">
              <option value="image" ${mediaMode === 'image' ? 'selected' : ''}>${tr('صورة الفاتورة (PNG)', 'Image facture (PNG)', 'Invoice image (PNG)')}</option>
              <option value="pdf" ${mediaMode === 'pdf' ? 'selected' : ''}>${tr('ملف PDF', 'Fichier PDF', 'PDF file')}</option>
              <option value="both" ${mediaMode === 'both' ? 'selected' : ''}>${tr('صورة + ملف PDF معًا', 'Image + PDF', 'Image + PDF')}</option>
            </select>
          </label>
          <button class="p mt-1" style="width:100%">${tr('إرسال الفاتورة الآن', 'Envoyer la facture', 'Send invoice now')}</button>
        </form>
      </div>
    ` : ''}
  `;

  const directResult = waCfg.direct_result || null;
  const sendSection = `
    <div class="card mt-2">
      <strong>📤 ${tr('أرسل عبر الوكيل إلى زبون محدد', 'Envoyer via l’agent à un client', 'Send via Agent to a customer')}</strong>
      <p class="mut" style="margin:4px 0 10px">${tr('أرسل نصًا أو صورة أو رابطًا أو فاتورة مباشرة من رقم واتساب محلك المربوط إلى أي زبون — ويُسجَّل الإرسال في سجل المحادثات ضمن حصتك الشهرية.', 'Envoyez un texte, une image, un lien ou une facture directement depuis votre WhatsApp connecté à un client.', 'Send text, a photo, a clickable link, or an invoice directly from your linked shop WhatsApp to any customer.')}</p>

      <form onsubmit="sendWaDirect(event)" id="waDirectForm">
        ${S.C.length ? `
          <label>${tr('اختر من قائمة زبناء المحل (اختياري)', 'Choisir un client de la boutique (optionnel)', 'Pick from shop clients (optional)')}
            <select id="waDirectClientPick" onchange="onWaDirectClientSelect(this.value)">
              <option value="">${tr('— أو اكتب رقم الزبون مباشرة أدناه —', '— Ou saisissez le numéro ci-dessous —', '— Or type customer number below —')}</option>
              ${S.C.map((c, idx) => `<option value="${idx}" ${waCfg.direct_phone && waNum(c[1]) === waNum(waCfg.direct_phone) ? 'selected' : ''}>${esc(c[0])}${c[1] ? ' · ' + esc(c[1]) : ''}</option>`).join('')}
            </select>
          </label>
        ` : ''}

        <label>${tr('رقم واتساب الزبون (8 أرقام موريتانية أو 222 + الرقم)', 'Numéro WhatsApp du client (8 chiffres ou 222 + numéro)', 'Customer WhatsApp number (8 digits or 222 + number)')}
          <input id="waDirectPhone" name="customer_phone" dir="ltr" inputmode="tel" required value="${esc(waCfg.direct_phone || '')}" placeholder="22246123456">
        </label>

        <input type="hidden" id="waDirectClientName" name="customer_name" value="${esc(waCfg.direct_client_name || '')}">

        <label>${tr('الرسالة', 'Message', 'Message')}
          <textarea name="message" rows="3" maxlength="3000" placeholder="${esc(tr('اكتب رسالتك للزبون هنا…', 'Écrivez votre message au client ici…', 'Write your message to the customer here…'))}"></textarea>
        </label>

        <label>${tr('رابط قابل للنقر (اختياري)', 'Lien cliquable (optionnel)', 'Clickable link (optional)')}
          <input name="link" type="text" dir="ltr" maxlength="1000" placeholder="https://rawaj-app.onrender.com">
        </label>

        <label>${tr('إرفاق صورة من الهاتف (اختياري)', 'Joindre une photo (optionnel)', 'Attach photo from phone (optional)')}
          <input id="waDirectPhotoInput" type="file" accept="image/*" onchange="pickWaDirectPhoto(event)">
        </label>

        ${waCfg.direct_img ? `
          <div class="wa-direct-photo-preview">
            <img src="${waCfg.direct_img}" alt="">
            <div style="flex:1">
              <strong>${tr('صورة مرفقة وجاهزة للإرسال ✓', 'Photo prête à envoyer ✓', 'Photo ready to send ✓')}</strong>
              <div class="mut">${tr('مضغوطة تلقائيًا للوصول السريع', 'Compressée automatiquement', 'Auto-compressed for fast delivery')}</div>
            </div>
            <button type="button" class="sm danger" onclick="clearWaDirectPhoto()">${tr('إزالة', 'Retirer', 'Remove')}</button>
          </div>
        ` : ''}

        ${S.V.length ? `
          <label class="mt-1">${tr('إرفاق فاتورة (اختياري)', 'Joindre une facture (optionnel)', 'Attach invoice (optional)')}
            <select name="invoice_num">
              <option value="">${tr('— بدون فاتورة —', '— Sans facture —', '— No invoice —')}</option>
              ${S.V.slice().reverse().slice(0, 25).map(v => `<option value="${esc(v.n)}">${esc(v.n)} — ${esc(clientName(v.c))} (${f(v.t)})</option>`).join('')}
            </select>
          </label>
        ` : ''}

        <details class="extra-opts mt-1">
          <summary>${tr('خيار متقدم (Meta): اسم قالب معتمد بعد مرور 24 ساعة', 'Option Meta : modèle approuvé (après 24h)', 'Advanced (Meta): approved template name (after 24h)')}</summary>
          <label class="mt-1" style="margin-bottom:0">${tr('اسم قالب Meta (اختياري عند استخدام API الرسمي)', 'Nom du modèle Meta (optionnel)', 'Meta template name (optional)')}
            <input name="template_name" dir="ltr" maxlength="100" placeholder="hello_world">
          </label>
        </details>

        <button type="submit" id="waDirectSendBtn" class="acc mt-2" style="width:100%" ${waCfg.direct_sending ? 'disabled' : ''}>
          ${waCfg.direct_sending ? tr('جارٍ الإرسال عبر الوكيل…', 'Envoi via l’agent…', 'Sending via Agent…') : tr('أرسل عبر الوكيل', 'Envoyer via l’agent', 'Send via Agent')}
        </button>

        ${directResult ? `
          <div class="wa-direct-result ${directResult.ok ? 'ok' : 'err'}" role="status">${esc(directResult.text)}</div>
        ` : ''}
      </form>
    </div>
  `;

  return `
    <div class="page-head-3d">
      <div class="row-start">
        <div class="tile-3d"><img src="assets/ico-whatsapp.jpg" alt=""></div>
        <div>
          <h2 style="margin:0">${tr('وكيل واتساب الذكي', 'Agent WhatsApp IA', 'Smart WhatsApp Agent')}</h2>
          <div class="mut">${tr('يقرأ الصور وإيصالات بانكيلي، يسمع الفويس أوفر 🎙️، يبيع من المخزون ويرسل الفواتير صورة و PDF', 'Lit les photos & reçus Bankily, écoute les vocaux 🎙️, vend du stock et envoie factures PNG & PDF', 'Reads photos & Bankily receipts, listens to voice notes 🎙️, sells from stock & sends PNG/PDF invoices')}</div>
        </div>
      </div>
      ${statusBadge}
    </div>

    ${isTrialMode ? `
      <div class="trial-pill-bar mt-2">
        <div class="row" style="gap:8px">
          <span><strong>${t('trial_banner_cta')}:</strong> ${esc(proTrialLabel())}</span>
          <button type="button" class="sm acc" onclick="plans()">PRO</button>
        </div>
      </div>
    ` : ''}

    ${pendingWaAlertHTML()}
    ${waOwnerAlertsHTML()}

    <div class="seg-tabs mt-2" id="waMainTabs">
      <button type="button" class="${subtab === 'connect' ? 'on' : ''}" onclick="setWaSubtab('connect')">${tr('ربط واتساب', 'Connexion', 'Connect')}</button>
      <button type="button" class="${subtab === 'send' ? 'on' : ''}" onclick="setWaSubtab('send')">${tr('إرسال لزبون 📤', 'Envoyer 📤', 'Send 📤')}</button>
      <button type="button" class="${subtab === 'train' ? 'on' : ''}" onclick="setWaSubtab('train')">${tr('درّب وكيلك 🧠', 'Former 🧠', 'Train 🧠')}</button>
      <button type="button" class="${subtab === 'test' ? 'on' : ''}" onclick="setWaSubtab('test')">${tr('جرّب الردود', 'Tester', 'Test')}</button>
    </div>

    ${subtab === 'send' ? sendSection : subtab === 'train' ? trainSection : subtab === 'test' ? testSection : connectSection}
  `;
}

function getSimChips() {
  const base = getBaseSimChips();
  return [
    base[0],
    S.P[0]?.name ? tr(`أريد طلب ${S.P[0].name}`, `Je veux commander ${S.P[0].name}`, `I want to order ${S.P[0].name}`) : base[1],
    base[2],
    base[3]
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
    toast(autoIssue
      ? tr('تم التبديل: تأكيد تلقائي فوري لفواتير واتساب', 'Mode activé : validation automatique des factures WhatsApp', 'Switched: auto-confirm WhatsApp invoices')
      : tr('تم التبديل: سيسألك الوكيل للموافقة قبل تأكيد كل فاتورة', 'Mode activé : l’agent demandera votre accord avant validation', 'Switched: agent asks for approval before confirming'));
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
    toast(autoIssue ? tr('تم التفعيل: تأكيد تلقائي فوري', 'Validation automatique activée ✓', 'Auto-confirm enabled ✓') : tr('تم التفعيل: موافقة التاجر قبل التأكيد', 'Approbation manuelle activée ✓', 'Manual approval enabled ✓'));
  } catch (e) {
    window.render();
    toast(autoIssue ? tr('تم التفعيل محليًا', 'Activé localement', 'Enabled locally') : tr('تم التبديل لموافقة التاجر', 'Passé en approbation manuelle', 'Switched to manual approval'));
  }
}

export async function toggleWaShop() {
  if (!S.WA.admin_enabled) return toast(tr('تم إيقاف الوكيل لهذا الحساب من إدارة رَواج', 'Agent désactivé par l’admin Rawaj', 'Agent disabled by Rawaj admin'));
  S.WA.shop_enabled = !S.WA.shop_enabled;
  if (S.DEMO) {
    window.render();
    toast(S.WA.shop_enabled ? tr('تم تشغيل وكيل واتساب', 'Agent WhatsApp activé', 'WhatsApp agent enabled') : tr('تم إيقاف وكيل واتساب', 'Agent WhatsApp en pause', 'WhatsApp agent paused'));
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
    toast(S.WA.shop_enabled ? tr('تم تشغيل وكيل واتساب', 'Agent WhatsApp activé', 'WhatsApp agent enabled') : tr('تم إيقاف وكيل واتساب', 'Agent WhatsApp en pause', 'WhatsApp agent paused'));
  } catch (e) {
    window.render();
    toast(S.WA.shop_enabled ? tr('تم التشغيل', 'Activé', 'Enabled') : tr('تم الإيقاف', 'En pause', 'Paused'));
  }
}

export async function saveWaConfig(e) {
  e.preventDefault();
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }
  if (!isPro()) consumeProTrial(t('nav_whatsapp'));
  const x = Object.fromEntries(new FormData(e.target));
  if (S.DEMO) {
    S.WA.connection_mode = 'cloud_api';
    S.WA.phone_number_id = x.phone_number_id.trim() || '109876543210987';
    S.WA.display_phone = x.display_phone.trim();
    if (x.access_token.trim()) S.WA.has_token = true;
    S.WA.greeting = x.greeting.trim();
    S.WA.shop_enabled = true;
    window.render();
    toast(tr('تم حفظ إعدادات ميتا الرسمية المشفّرة (معاينة)', 'Configuration Meta officielle enregistrée (aperçu)', 'Official Meta settings saved (preview)'));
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
        auto_mark_paid: S.WA.auto_mark_paid !== false,
        greeting: x.greeting.trim()
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || tr('تعذر حفظ إعدادات ميتا على الخادم.', 'Échec de l’enregistrement Meta.', 'Could not save Meta settings.'));
    await loadWhatsApp();
    toast(tr('تم حفظ وربط رقم واتساب الرسمي من ميتا بنجاح 🔒', 'WhatsApp officiel Meta connecté avec succès 🔒', 'Official Meta WhatsApp linked ✓ 🔒'));
  } catch (err) {
    toast(err.message || tr('تعذر الاتصال بالخادم', 'Serveur inaccessible', 'Could not reach server'));
  }
}

function matchCatalogItems(msg) {
  const norm = msg.toLowerCase();
  const wantsOrder = /(أريد|اريد|اطلب|أطلب|احجز|أحجز|ابغى|أبغى|سجل لي|اعمل لي|بغيت|نريد|veux|command|achet|want|order|buy)/i.test(norm);
  const matched = [];
  for (const s of S.P) {
    const nameL = String(s.name || '').toLowerCase();
    const tokens = nameL.split(/\s+/).filter(w => w.length >= 3);
    const hits = tokens.filter(tTok => norm.includes(tTok)).length;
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
  const pm = computeLocalInvPayMeta(inv);
  const badgeBg = pm.paymentStatus === 'paid' ? '#e7f7ef' : pm.paymentStatus === 'draft' ? '#fff3da' : '#fdecec';
  const badgeStroke = pm.paymentStatus === 'paid' ? '#137a4b' : pm.paymentStatus === 'draft' ? '#b06b00' : '#c0392b';
  const badgeText = pm.paymentStatus === 'paid'
    ? (pm.paymentRef ? tr(`مدفوعة ✓ (${pm.paymentRef})`, `Payée ✓ (${pm.paymentRef})`, `Paid ✓ (${pm.paymentRef})`) : tr('مدفوعة ✓', 'Payée ✓', 'Paid ✓'))
    : (pm.paymentStatus === 'draft'
      ? tr('مسودة بانتظار موافقة المتجر', 'Brouillon en attente de validation', 'Draft awaiting shop approval')
      : tr('لم يتم الدفع بعد', 'Non payée', 'Not paid yet'));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="320" viewBox="0 0 540 320">
    <rect width="540" height="320" rx="18" fill="#ffffff" stroke="#d8e3e7" stroke-width="2"/>
    <rect width="540" height="78" rx="18" fill="#0b3a46"/>
    <text x="515" y="38" text-anchor="end" font-family="Tajawal,sans-serif" font-size="22" font-weight="700" fill="#fff">${escX(S.BIZ)}</text>
    <text x="515" y="62" text-anchor="end" font-family="Tajawal,sans-serif" font-size="13" fill="#cbe1e6">${escX(tr('فاتورة عبر وكيل واتساب', 'Facture via Agent WhatsApp', 'Invoice via WhatsApp Agent'))}</text>
    <text x="26" y="48" font-family="Tajawal,sans-serif" font-size="20" font-weight="700" fill="#ffca63">${escX(inv.n)}</text>
    <text x="515" y="122" text-anchor="end" font-family="Tajawal,sans-serif" font-size="16" font-weight="700" fill="#0b3a46">${escX(inv.desc || t('product_lbl'))}</text>
    <text x="515" y="154" text-anchor="end" font-family="Tajawal,sans-serif" font-size="14" fill="#5c767e">${escX(t('due_lbl'))}: ${escX(inv.due || day(3))}</text>
    <rect x="24" y="196" width="492" height="58" rx="14" fill="#0b3a46"/>
    <text x="496" y="232" text-anchor="end" font-family="Tajawal,sans-serif" font-size="18" fill="#cbe1e6">${escX(pm.paymentStatus === 'paid' ? tr('الإجمالي المدفوع ✓', 'Total payé ✓', 'Total paid ✓') : t('total_lbl'))}</text>
    <text x="44" y="233" font-family="Tajawal,sans-serif" font-size="22" font-weight="700" fill="#ffca63">${escX(f(inv.t))}</text>
    <rect x="70" y="268" width="400" height="36" rx="18" fill="${badgeBg}" stroke="${badgeStroke}" stroke-width="1.5"/>
    <text x="270" y="291" text-anchor="middle" font-family="Tajawal,sans-serif" font-size="13" font-weight="700" fill="${badgeStroke}">${escX(badgeText)}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function localCatalogSimulate(msg) {
  const trData = getWaTraining();
  const nMsg = normAr(msg);

  // 1. Check merchant's trained custom rules first!
  const stem = w => w.replace(/^ال(?=[\u0621-\u064A]{3,})/, '');
  const nMsgStem = nMsg.split(/[\s،,؟?!/]+/).map(stem).join(' ');
  for (const r of trData.rules || []) {
    const rq = normAr(r.q);
    if (!rq) continue;
    const rqStem = rq.split(/[\s،,؟?!/]+/).map(stem).join(' ');
    const tokens = rq.split(/[\s،,؟?!/]+/).map(stem).filter(w => w.length >= 3);
    const hit = nMsg.includes(rq) || nMsgStem.includes(rqStem) || (tokens.length && tokens.some(tk => nMsgStem.includes(tk)));
    if (hit) return { reply: r.a, invoice: null, matched: [], png_data_url: null };
  }

  // 2. Order status follow-up
  if (/(وافق|موافق|حاله الطلب|طلبي|statut|valid|status|order)/i.test(nMsg)) {
    const latest = S.V[S.V.length - 1];
    if (latest) {
      return {
        reply: latest.draft
          ? tr(`طلبك رقم **${latest.n}** ما زال بانتظار موافقة صاحب المتجر، وسنؤكده لك فورًا.`, `Votre commande **${latest.n}** attend la validation du commerçant.`, `Your order **${latest.n}** is awaiting shop approval.`)
          : tr(`نعم، تمت الموافقة على فاتورتك رقم **${latest.n}** بإجمالي **${f(latest.t)}** ✓`, `Oui, votre facture **${latest.n}** de **${f(latest.t)}** est validée ✓`, `Yes, your invoice **${latest.n}** for **${f(latest.t)}** is approved ✓`),
        invoice: null,
        matched: [],
        png_data_url: !latest.draft && trData.invoice_media !== 'none' ? demoInvoiceSvgUrl(latest) : null
      };
    }
  }

  // 3. Explicit invoice image/PDF request
  if (/(فاتور|pdf|بي دي اف|صوره|ايصال|facture|invoice|receipt)/i.test(nMsg) && S.V.length) {
    const latest = S.V[S.V.length - 1];
    return {
      reply: tr(
        `تفضل فاتورتك رقم **${latest.n}** بإجمالي **${f(latest.t)}** (${latest.draft ? 'مسودة بانتظار الموافقة' : 'مؤكدة ✓'}).`,
        `Voici votre facture **${latest.n}** d’un total de **${f(latest.t)}** (${latest.draft ? 'brouillon' : 'validée ✓'}).`,
        `Here is your invoice **${latest.n}** totaling **${f(latest.t)}** (${latest.draft ? 'draft' : 'confirmed ✓'}).`
      ),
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
      desc: `${matched[0].svc.name}${matched[0].qty > 1 ? ` (×${matched[0].qty})` : ''} [WhatsApp]`,
      items: matched.map((m, idx) => ({
        id: 'iwa-' + Date.now() + '-' + idx,
        service_id: m.svc.id,
        description: `${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''} [WhatsApp]`,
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
      reply: tr(
        `مرحبًا بك في **${S.BIZ}**!\nتم استلام طلبك بالأسعار الحالية:\n${lines}\n**الإجمالي:** ${f(total)}\n🧾 رقم الفاتورة: **${nextNum}** ${inv.draft ? '(مسودة بانتظار موافقة التاجر)' : '(مؤكدة تلقائيًا ✓)'}`,
        `Bienvenue chez **${S.BIZ}** !\nVotre commande a bien été enregistrée :\n${lines}\n**Total :** ${f(total)}\n🧾 Facture : **${nextNum}** ${inv.draft ? '(brouillon en attente)' : '(validée ✓)'}`,
        `Welcome to **${S.BIZ}**!\nOrder received with our official prices:\n${lines}\n**Total:** ${f(total)}\n🧾 Invoice: **${nextNum}** ${inv.draft ? '(draft awaiting approval)' : '(auto-confirmed ✓)'}`
      ),
      invoice: inv,
      matched,
      png_data_url: trData.invoice_media !== 'none' ? demoInvoiceSvgUrl(inv) : null
    };
  }

  // 4. Asking about catalog / prices / services
  if (/(خدمات|منتجات|اسعار|سعر|بكم|كم|قائمه|كتالوج|تبيع|عرض|السلام|مرحبا|هلا|اهلا|bonjour|prix|tarif|produit|service|hello|price|catalog)/i.test(nMsg)) {
    const cat = S.P.length
      ? S.P.map(s => `• ${s.name}: **${f(s.price)}**`).join('\n')
      : tr('لم تُضف منتجات بعد في قسم المنتجات.', 'Aucun produit ajouté pour le moment.', 'No products added yet.');
    return {
      reply: tr(
        `أهلًا بك في **${S.BIZ}**!\nمنتجاتنا وأسعارنا الحالية:\n${cat}\nأرسل «أريد طلب ...» وسأجهّز فاتورتك فورًا.`,
        `Bienvenue chez **${S.BIZ}** !\nNos produits et tarifs officiels :\n${cat}\nÉcrivez « Je veux commander ... » pour préparer votre facture.`,
        `Welcome to **${S.BIZ}**!\nOur real catalog & prices:\n${cat}\nReply "I want to order ..." and I’ll prepare your invoice immediately.`
      ),
      invoice: null,
      matched: [],
      png_data_url: null
    };
  }

  // 5. Polite, human off-topic response
  return {
    reply: tr(
      `شكرًا لسؤالك الجميل! 😊 بالنسبة لـ «${msg.slice(0, 60)}»، أنا في الأساس مساعد متجر **${S.BIZ}** المختص بخدماتنا وطلباتكم، لكن يسعدني دائمًا مساعدتك. إذا احتجت معرفة أسعارنا أو طلب أي خدمة أخبرني وسأكون في خدمتك فورًا!`,
      `Merci pour votre message ! 😊 Je suis l’assistant de **${S.BIZ}**. N’hésitez pas si vous souhaitez connaître nos tarifs ou passer une commande !`,
      `Thanks for asking! 😊 I’m the assistant for **${S.BIZ}**. Let me know anytime if you’d like our prices or to place an order!`
    ),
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
      name: tr('زبون تجريبي (واتساب)', 'Client test (WhatsApp)', 'Test Client (WhatsApp)'),
      whatsapp: waNum(S.BZ.phone || '22227690914'),
      business: tr('طلب عبر واتساب', 'Commande WhatsApp', 'WhatsApp Order')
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
    description: `${m.svc.name}${m.qty > 1 ? ` (×${m.qty})` : ''} [WhatsApp]`,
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
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('تجربة وكيل واتساب الذكي تتطلب اتصالًا بالإنترنت.', 'Le simulateur d’agent WhatsApp nécessite Internet.', 'Testing the WhatsApp AI agent requires internet.'));
  }
  if (!S.WA.admin_enabled) return toast(tr('الوكيل موقوف لهذا الحساب من الإدارة', 'Agent désactivé par l’admin', 'Agent disabled by admin'));

  if (!isPro()) {
    if (!hasProTrial()) {
      window.render();
      return showUpgrade(
        tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
        tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
      );
    }
  } else if ((S.WA.monthly_used || 0) >= (S.WA.monthly_limit || 100)) {
    return toast(tr('وصلت إلى حد 100 رسالة لوكيل واتساب هذا الشهر.', 'Limite de 100 messages atteinte ce mois-ci.', 'Reached 100 WhatsApp messages this month.'));
  }

  e.target.msg.value = '';

  if (S.DEMO) {
    const res = localCatalogSimulate(msg);
    const custLbl = tr('زبون واتساب', 'Client WhatsApp', 'WhatsApp Customer');
    S.WA.messages = [
      { direction: 'out', body: res.reply, png_data_url: res.png_data_url || null, customer_name: custLbl, created_at: new Date().toISOString() },
      { direction: 'in', body: msg, customer_name: custLbl, created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    if (!isPro()) {
      consumeProTrial(t('nav_whatsapp'));
    } else {
      S.WA.monthly_used = (S.WA.monthly_used || 0) + 1;
    }
    window.render();
    if (res.invoice) {
      toast(res.invoice.draft
        ? tr(`أُنشئت مسودة ${res.invoice.n} بانتظار موافقتك!`, `Brouillon ${res.invoice.n} créé en attente !`, `Draft ${res.invoice.n} created awaiting approval!`)
        : tr(`أُصدرت الفاتورة ${res.invoice.n} تلقائيًا ✓`, `Facture ${res.invoice.n} validée automatiquement ✓`, `Invoice ${res.invoice.n} auto-issued ✓`));
    }
    return;
  }

  const btn = document.getElementById('waSimBtn');
  if (btn) btn.disabled = true;
  const histSnap = (S.WA.messages || []).slice(0, 14).slice().reverse().map(m => ({ direction: m.direction, body: m.body }));
  const testLbl = tr('تجربة', 'Test', 'Test');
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
            customer_name: testLbl,
            created_at: new Date().toISOString()
          },
          { direction: 'in', body: msg, customer_name: testLbl, created_at: new Date().toISOString() },
          ...(S.WA.messages || [])
        ];
        if (!isPro()) consumeProTrial(t('nav_whatsapp'));
        if (data.invoice) {
          await load();
          toast(data.invoice.is_draft
            ? tr(`أُنشئت مسودة ${data.invoice.number} بانتظار موافقتك`, `Brouillon ${data.invoice.number} en attente`, `Draft ${data.invoice.number} awaiting approval`)
            : tr(`أُصدرت ${data.invoice.number} تلقائيًا ✓`, `Facture ${data.invoice.number} validée ✓`, `Invoice ${data.invoice.number} issued ✓`));
        } else {
          window.render();
        }
        return;
      }
      if (resp.status === 403) {
        const errData = await resp.json().catch(() => ({}));
        toast(errData.error || tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'));
        window.render();
        return;
      }
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || tr('تعذر الرد من خادم الذكاء الاصطناعي، أعد المحاولة بعد لحظات.', 'Le serveur IA n’a pas répondu, réessayez.', 'AI server did not respond, please retry.'));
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
      { direction: 'out', body: finalBody, png_data_url: local.png_data_url || null, customer_name: testLbl, created_at: new Date().toISOString() },
      { direction: 'in', body: msg, customer_name: testLbl, created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    if (!isPro()) consumeProTrial(t('nav_whatsapp'));
    if (created) {
      await load();
      toast(created.is_draft
        ? tr(`أُنشئت مسودة حقيقية ${created.number} بانتظار موافقتك ✓`, `Brouillon ${created.number} créé ✓`, `Draft ${created.number} created ✓`)
        : tr(`أُصدرت الفاتورة ${created.number} تلقائيًا ✓`, `Facture ${created.number} validée ✓`, `Invoice ${created.number} issued ✓`));
    } else {
      window.render();
    }
  } catch (err) {
    toast(err.message || tr('تعذر تشغيل المحاكاة', 'Échec de la simulation', 'Simulation failed'));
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
    reader.onerror = () => reject(new Error(tr('تعذر قراءة التسجيل الصوتي', 'Impossible de lire l’audio', 'Could not read audio')));
    reader.readAsDataURL(blob);
  });
}

async function submitRecordedVoice(mode, blob, mimeType) {
  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  if (S.DEMO || !hasConfiguredBackend()) {
    const demoText = mode === 'train'
      ? tr('التوصيل متوفر يوميًا داخل نواكشوط خلال ساعتين، وإذا سألك الزبون عن موضوع خارج المتجر أجب بلطف.', 'Livraison disponible chaque jour à Nouakchott en 2h, réponds toujours poliment.', 'Delivery daily in Nouakchott within 2 hours, always reply politely.')
      : tr('السلام عليكم، أريد معرفة أسعاركم وهل عندكم توصيل؟', 'Bonjour, quels sont vos prix et faites-vous la livraison ?', 'Hello, what are your prices and do you deliver?');
    if (mode === 'train') {
      const trData = getWaTraining();
      trData.instructions = [trData.instructions, demoText].filter(Boolean).join('\n');
      await persistWaTraining(trData);
      S.WA.train_chat = Array.isArray(S.WA.train_chat) ? S.WA.train_chat : [];
      S.WA.train_chat.push({ role: 'user', content: `🎙️ ${tr('فويس أوفر', 'Vocal', 'Voice')}: «${demoText}»` });
      S.WA.train_chat.push({ role: 'assistant', content: tr('سمعت فويس أوفر وفهمت كل شيء ✓ حفظته في ذاكرتي وسأرد به طبيعيًا على زبائنك!', 'Vocal bien compris ✓ Mémorisé pour répondre naturellement à vos clients !', 'Voice note understood ✓ Saved to memory for customer replies!') });
      toast(tr('سمع الوكيل الفويس أوفر وحفظ التدريب ✓', 'Vocal mémorisé ✓', 'Voice training saved ✓'));
    } else {
      const res = localCatalogSimulate(demoText);
      const custLbl = tr('زبون واتساب', 'Client WhatsApp', 'WhatsApp Customer');
      S.WA.messages = [
        { direction: 'out', body: res.reply, png_data_url: res.png_data_url || null, customer_name: custLbl, created_at: new Date().toISOString() },
        { direction: 'in', body: `🎙️ ${tr('فويس أوفر', 'Vocal', 'Voice')}: «${demoText}»`, customer_name: custLbl, created_at: new Date().toISOString() },
        ...(S.WA.messages || [])
      ];
      toast(tr('سمع الوكيل الرسالة الصوتية وردّ عليها ✓', 'Vocal écouté et répondu ✓', 'Voice note heard & replied ✓'));
    }
    window.render();
    return;
  }

  const audioBase64 = await blobToBase64(blob);
  if (!audioBase64) return toast(tr('التسجيل فارغ، حاول التحدث لفترة أطول قليلًا.', 'Enregistrement vide, parlez un peu plus longtemps.', 'Recording empty, please speak slightly longer.'));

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
      if (!resp.ok) throw new Error(data.error || tr('تعذر سماع التسجيل الصوتي', 'Impossible de traiter le vocal', 'Could not process voice note'));
      S.WA.server_online = true;
      if (data.training) cacheTrainingLocal(data.training);
      S.WA.train_chat = Array.isArray(S.WA.train_chat) ? S.WA.train_chat : [];
      S.WA.train_chat.push({ role: 'user', content: `🎙️ ${tr('فويس أوفر', 'Vocal', 'Voice')}: «${data.transcript || '...'}»` });
      S.WA.train_chat.push({ role: 'assistant', content: data.reply || tr('سمعتك وحفظت ذلك ✓', 'Bien reçu et mémorisé ✓', 'Heard and saved ✓') });
      if (!isPro()) consumeProTrial(t('nav_whatsapp'));
      toast(tr('سمع الوكيل الفويس أوفر وحفظ توجيهاتك ✓', 'Vocal traité et mémorisé ✓', 'Voice guidelines saved ✓'));
    } catch (err) {
      toast(err.message || tr('تعذر معالجة الفويس أوفر', 'Échec du traitement audio', 'Voice processing failed'));
    } finally {
      S.WA.train_wait = false;
      window.render();
    }
  } else {
    toast(tr('جارٍ سماع الفويس أوفر وتجهيز الرد…', 'Écoute du vocal et préparation…', 'Listening to voice note…'));
    try {
      const resp = await postWaApi('/api/whatsapp/simulate-voice', {
        workspace_id: S.WS,
        audio_base64: audioBase64,
        mime_type: cleanMime
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || tr('تعذر سماع التسجيل الصوتي', 'Impossible de traiter le vocal', 'Could not process voice note'));
      S.WA.server_online = true;
      S.WA.messages = [
        { direction: 'out', body: data.reply, customer_name: tr('تجربة صوتية', 'Test vocal', 'Voice test'), created_at: new Date().toISOString() },
        { direction: 'in', body: `🎙️ ${tr('فويس أوفر', 'Vocal', 'Voice')}: «${data.transcript || '...'}»`, customer_name: tr('زبون (صوت)', 'Client (vocal)', 'Customer (voice)'), created_at: new Date().toISOString() },
        ...(S.WA.messages || [])
      ];
      if (!isPro()) consumeProTrial(t('nav_whatsapp'));
      toast(tr('سمع الوكيل الفويس أوفر وردّ عليه ✓', 'Vocal répondu ✓', 'Voice note replied ✓'));
      window.render();
    } catch (err) {
      toast(err.message || tr('تعذر معالجة الفويس أوفر', 'Échec du traitement vocal', 'Voice processing failed'));
    }
  }
}

export async function toggleWaVoiceRec(mode = 'train') {
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }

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
    return toast(tr('متصفحك لا يدعم التسجيل الصوتي المباشر، يمكنك الكتابة أو التحديث لمتصفح أحدث.', 'Votre navigateur ne supporte pas l’enregistrement vocal.', 'Your browser does not support voice recording.'));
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
      try { stream.getTracks().forEach(tk => tk.stop()); } catch (_) {}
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
        toast(tr('التسجيل قصير جدًا، اضغط المايك وتحدث بوضوح ثم اضغط إيقاف.', 'Enregistrement trop court, parlez plus clairement.', 'Recording too short, please speak clearly.'));
        window.render();
      }
    };

    recorder.start();
    window.render();
    toast(tr('🎙️ جارٍ التسجيل الآن… تكلّم بحرية ثم اضغط ⏹ للإرسال', '🎙️ Enregistrement en cours… appuyez sur ⏹ pour envoyer', '🎙️ Recording… tap ⏹ to send'));
  } catch (err) {
    WA_REC.active = false;
    WA_REC.mode = null;
    if (S.DEMO) {
      return submitRecordedVoice(mode, new Blob(), 'audio/webm');
    }
    toast(tr('اسمح للتطبيق باستخدام الميكروفون من إعدادات المتصفح لتسجيل فويس أوفر.', 'Autorisez l’accès au micro dans les paramètres du navigateur.', 'Allow microphone access in your browser settings.'));
  }
}

/* ---------- Interactive Agent Training Handlers ---------- */
export async function setWaInvoiceMedia(mode) {
  const trData = getWaTraining();
  trData.invoice_media = mode;
  await persistWaTraining(trData);
  window.render();
  const labels = {
    image: tr('صورة (PNG)', 'Image (PNG)', 'Image (PNG)'),
    pdf: tr('ملف PDF', 'Fichier PDF', 'PDF file'),
    both: tr('صورة + PDF معًا', 'Image + PDF', 'Image + PDF'),
    none: tr('نص فقط', 'Texte seul', 'Text only')
  };
  toast(`${tr('تم الضبط', 'Format réglé', 'Format updated')}: ${labels[mode] || mode} ✓`);
}

export function pickWaTrainChip(i) {
  const inp = document.getElementById('waTrainInput');
  const chips = getTrainChips();
  if (inp && chips[i]) {
    inp.value = chips[i];
    inp.focus();
  }
}

function localParseTraining(msg) {
  const m = msg.match(/(?:اذا|إذا|لو|عندما)\s+(?:سال|سأل|يسال|يسأل|طلب|سألك|سالك)(?:\s+الزبون|\s+العميل)?(?:\s+عن)?\s+(.+?)\s+(?:قل له|قول له|اجب|أجب|رد عليه|اخبره|أخبره|اجبه|أجبه)(?:\s+بـ|\s+ان|\s+أن)?[:\s،]*(.+)/i);
  if (m && m[1] && m[2]) {
    const q = m[1].trim();
    const a = m[2].trim();
    return {
      reply: tr(`فهمت وحفظت ذلك ✓ من الآن إذا سأل الزبون عن «${q}» سأجيبه:\n«${a}»`, `Compris et mémorisé ✓ Si un client demande « ${q} », je répondrai :\n« ${a} »`, `Got it ✓ If a customer asks about "${q}", I’ll reply:\n"${a}"`),
      added_rules: [{ q, a }],
      append_instruction: ''
    };
  }
  return {
    reply: tr(`حفظت هذه المعلومة في ذاكرة الوكيل ✓ وسألتزم بها مع كل الزبائن:\n«${msg}»`, `Information mémorisée ✓ Je l’appliquerai avec tous vos clients :\n« ${msg} »`, `Saved to agent memory ✓ I’ll follow this with all customers:\n"${msg}"`),
    added_rules: [],
    append_instruction: msg
  };
}

export async function sendWaTrain(e) {
  e.preventDefault();
  if (S.WA.train_wait) return;
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('تدريب وكيل واتساب الذكي يتطلب اتصالًا بالإنترنت.', 'L’entraînement de l’agent WhatsApp nécessite Internet.', 'Training the WhatsApp AI agent requires internet.'));
  }
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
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
    const trData = getWaTraining();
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
        S.WA.train_chat.push({ role: 'assistant', content: data.reply || tr('فهمت وحفظت ذلك ✓', 'Compris et mémorisé ✓', 'Understood and saved ✓') });
        if (!isPro()) consumeProTrial(t('nav_whatsapp'));
        toast(tr('تفاعل الوكيل وحفظ التحديث ✓', 'Agent mis à jour ✓', 'Agent updated ✓'));
        return;
      }
      if (resp.status === 403) {
        const errData = await resp.json().catch(() => ({}));
        toast(errData.error || tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'));
        return;
      }
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || tr('تعذر الاتصال بخادم الذكاء الاصطناعي، أعد المحاولة.', 'Serveur IA inaccessible, réessayez.', 'AI server unreachable, retry.'));
    }
    const parsed = localParseTraining(msg);
    for (const r of parsed.added_rules) {
      trData.rules.push({ id: 'r-' + Date.now(), q: r.q, a: r.a });
    }
    if (parsed.append_instruction) {
      trData.instructions = [trData.instructions, parsed.append_instruction].filter(Boolean).join('\n');
    }
    await persistWaTraining(trData);
    if (!isPro()) consumeProTrial(t('nav_whatsapp'));
    S.WA.train_chat.push({ role: 'assistant', content: parsed.reply });
    toast(tr('تعلّم الوكيل المعلومة الجديدة ✓', 'Information enregistrée ✓', 'Agent learned new info ✓'));
  } catch (err) {
    toast(err.message || tr('تعذر حفظ التدريب', 'Échec de l’enregistrement', 'Failed to save training'));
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
  const trData = getWaTraining();
  trData.rules.push({ id: 'r-' + Date.now(), q, a });
  e.target.reset();
  await persistWaTraining(trData);
  window.render();
  toast(tr('تم حفظ السؤال والجواب في ذاكرة الوكيل ✓', 'Règle enregistrée ✓', 'Rule saved ✓'));
}

export async function delWaRule(idx) {
  const trData = getWaTraining();
  trData.rules.splice(idx, 1);
  await persistWaTraining(trData);
  window.render();
  toast(tr('تم حذف الإجابة', 'Règle supprimée', 'Rule deleted'));
}

export async function saveWaInstructions(e) {
  e.preventDefault();
  const trData = getWaTraining();
  trData.instructions = e.target.instr.value.trim();
  await persistWaTraining(trData);
  window.render();
  toast(tr('تم حفظ التعليمات العامة للوكيل ✓', 'Instructions enregistrées ✓', 'Instructions saved ✓'));
}

/* ---------- Send Existing Invoice as PNG / PDF via Agent ---------- */
export async function sendInvViaAgent(invNum, format = 'image') {
  const v = getInv(invNum);
  if (!v) return toast(tr('الفاتورة غير موجودة', 'Facture introuvable', 'Invoice not found'));
  const phone = clientWa(v.c);
  const cName = clientName(v.c);

  if (S.DEMO) {
    const imgUrl = demoInvoiceSvgUrl(v);
    S.WA.subtab = 'test';
    S.WA.messages = [
      {
        direction: 'out',
        body: tr(
          `تم إرسال الفاتورة **${v.n}** (${format === 'pdf' ? 'ملف PDF' : format === 'both' ? 'صورة + PDF' : 'صورة'}) إلى **${cName}** ✓`,
          `Facture **${v.n}** (${format === 'pdf' ? 'PDF' : format === 'both' ? 'Image + PDF' : 'Image'}) envoyée à **${cName}** ✓`,
          `Invoice **${v.n}** (${format === 'pdf' ? 'PDF' : format === 'both' ? 'Image + PDF' : 'Image'}) sent to **${cName}** ✓`
        ),
        png_data_url: imgUrl,
        customer_name: cName,
        created_at: new Date().toISOString()
      },
      ...(S.WA.messages || [])
    ];
    if (document.getElementById('dlg')?.open) document.getElementById('dlg').close();
    toast(tr(`تم تجهيز وإرسال الفاتورة ${v.n} ✓`, `Facture ${v.n} envoyée ✓`, `Invoice ${v.n} sent ✓`));
    if (S.tab === 8) window.render();
    return;
  }

  if (!phone) return toast(tr('لا يوجد رقم واتساب مسجّل لهذا الزبون', 'Aucun numéro WhatsApp pour ce client', 'No WhatsApp number for this client'));
  toast(tr('جارٍ تجهيز وإرسال الفاتورة…', 'Préparation et envoi de la facture…', 'Preparing & sending invoice…'));
  try {
    const { data: { session } } = await S.db.auth.getSession();
    const items = (v.items && v.items.length) ? v.items : [{ description: v.desc || t('product_lbl'), unit_price: v.t }];
    const pm = computeLocalInvPayMeta(v);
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
        is_draft: pm.isDraft,
        payment_status: pm.paymentStatus,
        payment_ref: pm.paymentRef,
        format,
        send_to_whatsapp: Boolean(S.WA.qr_connected)
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || tr('تعذر إرسال الفاتورة', 'Échec de l’envoi', 'Failed to send invoice'));

    S.WA.messages = [
      {
        direction: 'out',
        body: data.sent
          ? tr(`تم إرسال الفاتورة **${v.n}** مباشرة إلى واتساب **${cName}** ✓`, `Facture **${v.n}** envoyée sur le WhatsApp de **${cName}** ✓`, `Invoice **${v.n}** sent to **${cName}** on WhatsApp ✓`)
          : tr(`تم تجهيز الفاتورة **${v.n}** (اربط واتساب برمز QR للإرسال التلقائي المباشر):`, `Facture **${v.n}** prête (connectez WhatsApp pour l’envoi direct) :`, `Invoice **${v.n}** ready (connect WhatsApp for direct sending):`),
        png_data_url: data.png_data_url || null,
        pdf_data_url: data.pdf_data_url || null,
        pdf_name: data.pdf_name || `${v.n}.pdf`,
        customer_name: cName,
        created_at: new Date().toISOString()
      },
      ...(S.WA.messages || [])
    ];
    toast(data.sent ? tr(`أُرسلت الفاتورة ${v.n} عبر واتساب بنجاح ✓`, `Facture ${v.n} envoyée via WhatsApp ✓`, `Invoice ${v.n} sent via WhatsApp ✓`) : tr(`جهّزت الفاتورة ${v.n} بنجاح ✓`, `Facture ${v.n} prête ✓`, `Invoice ${v.n} ready ✓`));
    if (S.tab === 8) window.render();
  } catch (err) {
    toast(err.message || tr('تعذر إرسال الفاتورة', 'Échec de l’envoi', 'Failed to send invoice'));
  }
}

export async function sendSelectedInvViaAgent(e) {
  e.preventDefault();
  const invNum = e.target.inv_num.value;
  const fmt = e.target.fmt.value;
  return sendInvViaAgent(invNum, fmt);
}

/* ---------- v48/v49: QR Anti-Ban Toggle, Auto Mark-Paid Mode, Owner Alerts & Merchant Direct Send ---------- */
export async function toggleWaAntiBan(enabled) {
  const next = Boolean(enabled);
  S.WA.qr_anti_ban = next;
  if (S.BZ && typeof S.BZ === 'object') S.BZ._wa_qr_anti_ban = next;

  if (S.DEMO || !S.WS) {
    toast(next
      ? tr('تم تفعيل وضع الحماية من الحظر (موصى به) ✓', 'Mode anti-blocage activé ✓', 'Anti-Ban Protection enabled ✓')
      : tr('تم إيقاف وضع الحماية من الحظر — الرد فوري بدون تأخير', 'Mode anti-blocage désactivé — réponses immédiates', 'Anti-Ban Protection disabled — instant replies'));
    return;
  }

  if (isOfflineNow() || S.OFFLINE) {
    toast(tr('تم حفظ الإعداد محليًا — سيتزامن عند توفر الإنترنت', 'Enregistré localement', 'Saved locally'));
    return;
  }

  try {
    const resp = await postWaApi('/api/whatsapp/config', {
      workspace_id: S.WS,
      qr_anti_ban: next,
      qr_anti_ban_only: true
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || tr('تعذر حفظ إعداد الحماية', 'Impossible d’enregistrer', 'Could not save setting'));
    S.WA.qr_anti_ban = typeof data.qr_anti_ban === 'boolean' ? data.qr_anti_ban : next;
    toast(S.WA.qr_anti_ban
      ? tr('تم تفعيل وضع الحماية من الحظر فوراً ✓', 'Mode anti-blocage activé immédiatement ✓', 'Anti-Ban Protection enabled immediately ✓')
      : tr('تم إيقاف وضع الحماية من الحظر فوراً', 'Mode anti-blocage désactivé immédiatement', 'Anti-Ban Protection disabled immediately'));
  } catch (err) {
    toast(err.message || tr('تعذر تحديث وضع الحماية', 'Échec de la mise à jour', 'Failed to update Anti-Ban'));
  }
}

export async function setWaAutoMarkPaid(enabled) {
  const next = Boolean(enabled);
  S.WA.auto_mark_paid = next;
  if (S.BZ && typeof S.BZ === 'object') S.BZ._wa_auto_mark_paid = next;
  window.render();

  if (S.DEMO || !S.WS) {
    toast(next
      ? tr('تعليم الفاتورة مدفوعة: تلقائي من الوكيل ✓', 'Marquage payé : Automatique (Agent) ✓', 'Mark paid: Automatic (Agent) ✓')
      : tr('تعليم الفاتورة مدفوعة: يدوي مني ✓', 'Marquage payé : Manuel (Moi) ✓', 'Mark paid: Manual (Me) ✓'));
    return;
  }

  if (isOfflineNow() || S.OFFLINE) {
    toast(tr('تم حفظ الإعداد محليًا — سيتزامن عند توفر الإنترنت', 'Enregistré localement', 'Saved locally'));
    return;
  }

  try {
    const resp = await postWaApi('/api/whatsapp/config', {
      workspace_id: S.WS,
      auto_mark_paid: next,
      auto_mark_paid_only: true
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || tr('تعذر حفظ إعداد تعليم الدفع', 'Impossible d’enregistrer', 'Could not save setting'));
    S.WA.auto_mark_paid = typeof data.auto_mark_paid === 'boolean' ? data.auto_mark_paid : next;
    window.render();
    toast(S.WA.auto_mark_paid
      ? tr('تم الحفظ: تعليم الفاتورة مدفوعة تلقائي من الوكيل ✓', 'Enregistré : marquage automatique par l’agent ✓', 'Saved: automatic mark-paid by agent ✓')
      : tr('تم الحفظ: تعليم الفاتورة مدفوعة يدوي مني ✓', 'Enregistré : marquage manuel par vous ✓', 'Saved: manual mark-paid by you ✓'));
  } catch (err) {
    toast(err.message || tr('تعذر حفظ الإعداد', 'Échec de la mise à jour', 'Failed to save setting'));
  }
}

export async function clearWaOwnerAlert(alertId) {
  const cur = Array.isArray(S.WA.alerts) ? S.WA.alerts : [];
  const next = alertId ? cur.filter(a => a.id !== alertId) : [];
  S.WA.alerts = next;
  if (S.BZ && typeof S.BZ === 'object') S.BZ._wa_alerts = next;
  window.render();
  if (S.DEMO || !S.WS || isOfflineNow() || S.OFFLINE) return;
  try {
    await postWaApi('/api/whatsapp/alerts/clear', { workspace_id: S.WS, alert_id: alertId || '' });
  } catch (_) {}
}

export function openWaDirectForClient(clientIndex) {
  const c = S.C[clientIndex];
  if (document.getElementById('dlg')?.open) document.getElementById('dlg').close();
  S.WA.subtab = 'send';
  S.WA.direct_result = null;
  if (c) {
    S.WA.direct_client_name = c[0] || '';
    S.WA.direct_phone = c[1] || '';
  }
  window.go(8);
}

export function onWaDirectClientSelect(idxStr) {
  if (idxStr === '' || idxStr === null || idxStr === undefined) {
    S.WA.direct_client_name = '';
    const nameEl = document.getElementById('waDirectClientName');
    if (nameEl) nameEl.value = '';
    return;
  }
  const c = S.C[Number(idxStr)];
  if (!c) return;
  S.WA.direct_client_name = c[0] || '';
  S.WA.direct_phone = c[1] || '';
  const phoneEl = document.getElementById('waDirectPhone');
  const nameEl = document.getElementById('waDirectClientName');
  if (phoneEl) phoneEl.value = c[1] || '';
  if (nameEl) nameEl.value = c[0] || '';
}

function compressDirectImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tr('تعذر قراءة الصورة', 'Impossible de lire la photo', 'Failed to read photo')));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(tr('ملف صورة غير صالح', 'Image invalide', 'Invalid image file')));
      img.onload = () => {
        let maxEdge = 1024;
        let q = 0.75;
        let dataUrl = '';
        for (let attempt = 0; attempt < 4; attempt++) {
          let w = img.naturalWidth || img.width || 1;
          let h = img.naturalHeight || img.height || 1;
          if (w > maxEdge || h > maxEdge) {
            const ratio = Math.min(maxEdge / w, maxEdge / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          dataUrl = canvas.toDataURL('image/jpeg', q);
          const estBytes = Math.floor(((dataUrl.split(',')[1] || '').length * 3) / 4);
          if (estBytes <= 460 * 1024) break;
          q = Math.max(0.45, q - 0.12);
          maxEdge = Math.max(640, Math.round(maxEdge * 0.8));
        }
        resolve({ dataUrl, mime: 'image/jpeg' });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function pickWaDirectPhoto(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  if (!/^image\//i.test(file.type || '')) {
    return toast(tr('اختر ملف صورة صالحًا', 'Choisissez une image valide', 'Please choose a valid image'));
  }
  try {
    const { dataUrl, mime } = await compressDirectImageFile(file);
    S.WA.direct_img = dataUrl;
    S.WA.direct_img_mime = mime;
    window.render();
  } catch (err) {
    toast(err.message || tr('تعذر تجهيز الصورة', 'Échec du traitement de l’image', 'Failed to process photo'));
  }
}

export function clearWaDirectPhoto() {
  S.WA.direct_img = '';
  const inp = document.getElementById('waDirectPhotoInput');
  if (inp) inp.value = '';
  window.render();
}

export async function sendWaDirect(e) {
  e.preventDefault();
  if (S.WA.direct_sending) return;
  if (!S.DEMO && (isOfflineNow() || S.OFFLINE)) {
    return toast(tr('الإرسال عبر واتساب يتطلب اتصالًا بالإنترنت.', 'L’envoi WhatsApp nécessite Internet.', 'Sending via WhatsApp requires internet.'));
  }
  if (!isPro() && !hasProTrial()) {
    return showUpgrade(
      tr('انتهى الشهر المجاني', 'Mois gratuit terminé', 'Free month ended'),
      tr('انتهت مدة تجربتك المجانية تلقائيًا بدون أي خصم. اشترك في Pro للمتابعة!', 'Essai gratuit terminé sans frais. Passez à Pro pour continuer !', 'Free trial ended with zero charges. Upgrade to Pro to continue!')
    );
  }

  const fd = new FormData(e.target);
  const phone = String(fd.get('customer_phone') || '').trim();
  const cName = String(fd.get('customer_name') || '').trim();
  const message = String(fd.get('message') || '').trim();
  const link = String(fd.get('link') || '').trim();
  const invNum = String(fd.get('invoice_num') || '').trim();
  const templateName = String(fd.get('template_name') || '').trim();

  S.WA.direct_phone = phone;
  S.WA.direct_client_name = cName;

  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) {
    S.WA.direct_result = {
      ok: false,
      text: tr('رقم واتساب غير صالح — أدخل 8 أرقام موريتانية (أو 222 + 8 أرقام).', 'Numéro WhatsApp invalide (8 chiffres ou 222 + 8 chiffres).', 'Invalid WhatsApp number (enter 8 digits or 222 + 8 digits).')
    };
    window.render();
    return;
  }

  if (!message && !link && !S.WA.direct_img && !invNum && !templateName) {
    S.WA.direct_result = {
      ok: false,
      text: tr('اكتب رسالة أو رابطًا أو أرفق صورة أو فاتورة أولًا.', 'Saisissez un message, un lien, une photo ou une facture.', 'Enter a message, link, photo, or invoice first.')
    };
    window.render();
    return;
  }

  if (S.DEMO) {
    const targetLabel = cName || ('+' + (digits.length === 8 ? '222' + digits : digits));
    const summary = [message, link, S.WA.direct_img ? tr('[صورة]', '[Photo]', '[Photo]') : '', invNum ? `[${invNum}]` : ''].filter(Boolean).join(' — ');
    S.WA.messages = [
      { direction: 'out', body: `${tr('[إرسال مباشر]', '[Envoi direct]', '[Direct send]')} ${summary}`, png_data_url: S.WA.direct_img || null, customer_name: targetLabel, created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    S.WA.monthly_used = (S.WA.monthly_used || 0) + 1;
    S.WA.direct_img = '';
    S.WA.direct_result = {
      ok: true,
      text: tr(`تم الإرسال إلى ${targetLabel} ✓`, `Envoyé à ${targetLabel} ✓`, `Sent to ${targetLabel} ✓`)
    };
    e.target.reset();
    window.render();
    toast(S.WA.direct_result.text);
    return;
  }

  let invoicePayload = null;
  if (invNum) {
    const inv = getInv(invNum);
    if (inv) {
      const pm = computeLocalInvPayMeta(inv);
      invoicePayload = {
        invoice_number: inv.n,
        customer_name: cName || clientName(inv.c),
        items: (inv.items && inv.items.length) ? inv.items : [{ description: inv.desc || t('product_lbl'), unit_price: inv.t }],
        total: inv.t,
        date: inv.created_at || day(0),
        due_date: inv.due,
        is_draft: pm.isDraft,
        payment_status: pm.paymentStatus,
        payment_ref: pm.paymentRef,
        format: getWaTraining().invoice_media === 'none' ? 'image' : getWaTraining().invoice_media
      };
    }
  }

  const imgBase64 = S.WA.direct_img ? String(S.WA.direct_img).split(',')[1] || '' : '';

  S.WA.direct_sending = true;
  S.WA.direct_result = null;
  window.render();

  try {
    const resp = await postWaApi('/api/whatsapp/send-direct', {
      workspace_id: S.WS,
      customer_phone: phone,
      customer_name: cName,
      message,
      link,
      image_base64: imgBase64,
      image_mime: S.WA.direct_img_mime || 'image/jpeg',
      invoice_data: invoicePayload,
      template_name: templateName
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || tr('تعذر الإرسال عبر الوكيل', 'Échec de l’envoi via l’agent', 'Failed to send via Agent'));
    }
    const confirmText = data.confirmation
      ? `${data.confirmation} ✓`
      : tr(`تم الإرسال إلى ${cName || ('+' + (data.phone || phone))} ✓`, `Envoyé à ${cName || ('+' + (data.phone || phone))} ✓`, `Sent to ${cName || ('+' + (data.phone || phone))} ✓`);
    S.WA.direct_img = '';
    S.WA.direct_result = { ok: true, text: confirmText };
    if (typeof data.quota_used === 'number') S.WA.monthly_used = data.quota_used;
    const summary = [message, link, imgBase64 ? tr('[صورة]', '[Photo]', '[Photo]') : '', invNum ? `[${invNum}]` : ''].filter(Boolean).join(' — ');
    S.WA.messages = [
      { direction: 'out', body: `${tr('[إرسال مباشر]', '[Envoi direct]', '[Direct send]')} ${summary}`, customer_name: cName || ('+' + (data.phone || phone)), created_at: new Date().toISOString() },
      ...(S.WA.messages || [])
    ];
    toast(confirmText);
  } catch (err) {
    S.WA.direct_result = {
      ok: false,
      text: err.message || tr('تعذر الإرسال عبر الوكيل', 'Échec de l’envoi', 'Failed to send')
    };
    toast(S.WA.direct_result.text);
  } finally {
    S.WA.direct_sending = false;
    window.render();
  }
}
