import { t, tr, fmtMoney, payMethodLabel, statusLabel } from './i18n.js';

export const APP_VERSION = 'v45';

export const FONTS = [
  'Cairo', 'Tajawal', 'Almarai', 'El Messiri',
  'IBM Plex Sans Arabic', 'Reem Kufi', 'Changa', 'Readex Pro'
];

export const M = {
  bankily: 'Bankily',
  sedad: 'Sedad',
  masrvi: 'Masrvi',
  cash: 'نقداً'
};

export const L = {
  draft: 'مسودة',
  unpaid: 'معلقة',
  partial: 'مدفوعة جزئيًا',
  paid: 'مدفوعة',
  overdue: 'متأخرة'
};

export const PS = {
  available: 'متاحة',
  rented: 'مؤجرة',
  stopped: 'متوقفة',
  renewal: 'بانتظار التجديد'
};

export const CY = {
  monthly: 'شهري',
  weekly: 'أسبوعي',
  campaign: 'حملة'
};

export const PAYK = {
  phone: 'هاتف المحل',
  address: 'العنوان',
  bankily: 'Bankily',
  sedad: 'Sedad',
  masrvi: 'Masrvi'
};

export function payKeyLabel(k) {
  if (k === 'phone') return tr('هاتف المحل', 'Téléphone boutique', 'Shop phone');
  if (k === 'address') return tr('العنوان', 'Adresse', 'Address');
  if (k === 'bankily') return 'Bankily';
  if (k === 'sedad') return 'Sedad';
  if (k === 'masrvi') return 'Masrvi';
  return k;
}

export function psLabel(k) {
  if (k === 'available') return tr('متاحة', 'Disponible', 'Available');
  if (k === 'rented') return tr('مؤجرة', 'Louée', 'Rented');
  if (k === 'stopped') return tr('متوقفة', 'Arrêtée', 'Stopped');
  if (k === 'renewal') return tr('بانتظار التجديد', 'À renouveler', 'Pending renewal');
  return k;
}

export function cyLabel(k) {
  if (k === 'monthly') return tr('شهري', 'Mensuel', 'Monthly');
  if (k === 'weekly') return tr('أسبوعي', 'Hebdomadaire', 'Weekly');
  if (k === 'campaign') return tr('حملة', 'Campagne', 'Campaign');
  return k;
}

export const IMG_OK = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function compressAvatarFile(file, fit = 'auto', maxSize = 256) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error(tr('اختر صورة أولًا', 'Choisissez une image d’abord', 'Choose an image first')));
    if (file.size > 10 * 1024 * 1024) {
      return reject(new Error(tr('حجم الصورة كبير جدًا (الحد الأقصى 10 ميغابايت)', 'Image trop volumineuse (max 10 Mo)', 'Image too large (max 10MB)')));
    }
    const rawType = String(file.type || '').toLowerCase();
    const isLogoType = /png|svg|webp/.test(rawType) || /\.(png|svg|webp)$/i.test(file.name || '');
    const effectiveFit = fit === 'cover' ? 'cover' : fit === 'contain' ? 'contain' : (isLogoType ? 'contain' : 'cover');

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(tr('استغرق تجهيز الصورة وقتًا طويلًا، جرّب صورة أصغر.', 'Traitement trop long — essayez une image plus petite.', 'Image processing timed out — try a smaller file.')));
      }
    }, 12000);
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };

    const reader = new FileReader();
    reader.onerror = () => done(reject, new Error(tr('تعذر قراءة الصورة', 'Impossible de lire l’image', 'Could not read image')));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => done(reject, new Error(tr('ملف الصورة غير صالح أو غير مدعوم', 'Fichier image invalide', 'Invalid or unsupported image file')));
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width || maxSize;
          const h = img.naturalHeight || img.height || maxSize;
          const c = document.createElement('canvas');
          c.width = maxSize;
          c.height = maxSize;
          const ctx = c.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          if (effectiveFit === 'contain') {
            const pad = Math.round(maxSize * 0.06);
            const avail = maxSize - pad * 2;
            const scale = Math.min(avail / w, avail / h);
            const dw = Math.max(1, Math.round(w * scale));
            const dh = Math.max(1, Math.round(h * scale));
            const dx = Math.round((maxSize - dw) / 2);
            const dy = Math.round((maxSize - dh) / 2);
            ctx.clearRect(0, 0, maxSize, maxSize);
            ctx.drawImage(img, dx, dy, dw, dh);
            let out = c.toDataURL('image/png');
            if (out.length > 68000) {
              const wp = c.toDataURL('image/webp', 0.86);
              if (wp.startsWith('data:image/webp') && wp.length < out.length) out = wp;
            }
            if (out.length > 72000) {
              const c2 = document.createElement('canvas');
              c2.width = maxSize;
              c2.height = maxSize;
              const g2 = c2.getContext('2d');
              g2.fillStyle = '#ffffff';
              g2.fillRect(0, 0, maxSize, maxSize);
              g2.drawImage(c, 0, 0);
              out = c2.toDataURL('image/jpeg', 0.84);
            }
            return done(resolve, { dataUrl: out, fit: 'contain' });
          }

          const side = Math.min(w, h);
          const sx = Math.round((w - side) / 2);
          const sy = Math.round((h - side) / 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, maxSize, maxSize);
          ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
          let out = c.toDataURL('image/jpeg', 0.82);
          if (out.length > 68000) out = c.toDataURL('image/jpeg', 0.72);
          return done(resolve, { dataUrl: out, fit: 'cover' });
        } catch (err) {
          done(reject, err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function svgToPngDataUrl(svgText, maxSize = 256) {
  return new Promise((resolve, reject) => {
    const clean = String(svgText || '').trim();
    if (!clean) return reject(new Error('Empty SVG'));
    const img = new Image();
    img.onerror = () => reject(new Error('Invalid SVG'));
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = maxSize;
      c.height = maxSize;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, maxSize, maxSize);
      ctx.drawImage(img, 0, 0, maxSize, maxSize);
      resolve(c.toDataURL('image/png'));
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clean);
  });
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

export const day = n => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};

export const ym = () => day(0).slice(0, 7);

export const sum = a => a.reduce((s, x) => s + Number(x || 0), 0);

export const f = n => fmtMoney(n);

export const waNum = n => {
  const d = String(n || '').replace(/\D/g, '');
  return d.length === 8 ? '222' + d : d;
};

export const wa = (n, txt) => `https://wa.me/${waNum(n)}?text=${encodeURIComponent(txt)}`;

export const font = x => FONTS.includes(x) ? x : 'Tajawal';

export const hex = x => /^#[0-9a-f]{6}$/i.test(x) ? x : '#888888';

export function useFonts(d) {
  if (!d) return;
  for (const n of [font(d.heading_font), font(d.body_font)]) {
    const id = 'f-' + n.replace(/ /g, '');
    if (!document.getElementById(id)) {
      document.head.insertAdjacentHTML(
        'beforeend',
        `<link id="${id}" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${n.replace(/ /g, '+')}:wght@400;700&display=swap">`
      );
    }
  }
}

export const logoURL = d =>
  IMG_OK.test(d?.logo_img || '')
    ? d.logo_img
    : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(d?.logo_svg || '');

export const lum = h =>
  parseInt(h.slice(1, 3), 16) * 0.3 +
  parseInt(h.slice(3, 5), 16) * 0.59 +
  parseInt(h.slice(5, 7), 16) * 0.11;

export const sat = h => {
  const n = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  return Math.max(...n) - Math.min(...n);
};

export function pal(d) {
  const c = (d?.colors || []).map(x => hex(x.hex)).sort((a, b) => lum(a) - lum(b));
  const dk = c[0] || '#111111';
  const lt = c[c.length - 1] || '#ffffff';
  const ac = c.slice(1, -1).sort((a, b) => sat(b) - sat(a))[0] || dk;
  return { dk, lt, ac };
}

export function toast(msg) {
  document.querySelectorAll('.toast').forEach(el => el.remove());
  const d = document.createElement('div');
  d.className = 'toast';
  d.setAttribute('role', 'status');
  d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2500);
}

export function open_(h) {
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<div class="sheet-handle noprint" aria-hidden="true"></div>` + h + `<div class="row mt-2 noprint"><button type="button" style="width:100%" onclick="dlg.close()">${t('btn_close')}</button></div>`;
  if (!dlg.open) dlg.showModal();
}

export function fail(e) {
  open_(`<h2>${tr('لم تكتمل العملية', 'Opération échouée', 'Operation failed')}</h2><p dir="auto" class="overdue">${esc(e?.message || e)}</p>`);
}

export function ok(r) {
  if (r?.error) throw r.error;
  return r?.data;
}

export function cycleTheme() {
  const cur = localStorage.getItem('rawaj_theme') || 'auto';
  const next = cur === 'auto' ? 'dark' : cur === 'dark' ? 'light' : 'auto';
  if (next === 'auto') {
    localStorage.removeItem('rawaj_theme');
    document.documentElement.removeAttribute('data-theme');
    toast(tr('المظهر: تلقائي حسب النظام', 'Thème : Automatique', 'Theme: Automatic'));
  } else {
    localStorage.setItem('rawaj_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    toast(next === 'dark'
      ? tr('تم تفعيل الوضع الداكن', 'Mode sombre activé', 'Dark mode enabled')
      : tr('تم تفعيل الوضع الفاتح', 'Mode clair activé', 'Light mode enabled'));
  }
}

export const opts = (a, sel) =>
  a.map((txt, i) => `<option value="${i}" ${String(i) === String(sel) ? 'selected' : ''}>${esc(txt)}</option>`).join('');

export const kv = (o, sel) =>
  Object.entries(o).map(([k, txt]) => `<option value="${k}" ${k == sel ? 'selected' : ''}>${esc(txt)}</option>`).join('');

export const SITE_URL = 'https://rawaj-app.onrender.com';
export const DEFAULT_LIVE_API = 'https://rawaj-app.onrender.com';

export function getApiBase() {
  const saved = (localStorage.getItem('rawaj_api_base') || '').trim().replace(/\/+$/, '');
  if (saved) return saved;
  if (/\.github\.io$/i.test(location.hostname)) return DEFAULT_LIVE_API;
  return '';
}

export function setApiBase(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) localStorage.removeItem('rawaj_api_base');
  else localStorage.setItem('rawaj_api_base', clean);
  return clean;
}

export function apiUrl(path) {
  const p = path.startsWith('/') ? path : '/' + path;
  const base = getApiBase();
  return base ? base + p : p;
}

export function formatChatHTML(raw) {
  const lines = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inQuote = false;

  const fmtInline = s => {
    let txt = esc(s);
    txt = txt.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    txt = txt.replace(/`([^`]+)`/g, '<code>$1</code>');
    txt = txt.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    txt = txt.replace(/\*\*/g, '');
    return txt;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^>\s?/.test(trimmed)) {
      if (!inQuote) {
        out.push('<div class="chat-quote">');
        inQuote = true;
      }
      const qBody = trimmed.replace(/^>\s?/, '');
      out.push(qBody ? `<div>${fmtInline(qBody)}</div>` : '<div style="height:6px"></div>');
      continue;
    }
    if (inQuote) {
      out.push('</div>');
      inQuote = false;
    }
    if (!trimmed) {
      out.push('<div style="height:6px"></div>');
    } else if (/^#{1,3}\s+/.test(trimmed)) {
      out.push(`<div class="chat-h">${fmtInline(trimmed.replace(/^#{1,3}\s+/, ''))}</div>`);
    } else if (/^[-*•]\s+/.test(trimmed)) {
      out.push(`<div class="chat-li">• ${fmtInline(trimmed.replace(/^[-*•]\s+/, ''))}</div>`);
    } else {
      out.push(`<div>${fmtInline(line)}</div>`);
    }
  }
  if (inQuote) out.push('</div>');
  return out.join('');
}

export function head(titleText, fn, l) {
  return `<div class="row" style="margin:6px 0 14px"><h2 style="margin:0">${titleText}</h2>${fn ? `<button class="p" onclick="${fn}">${l}</button>` : ''}</div>`;
}

const EYE_SVG = '<svg class="ri" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_SVG = '<svg class="ri" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-6.2 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.9 10.9 0 0 1 12 5c6.2 0 10 7 10 7a18.6 18.6 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M3 3l18 18"/></svg>';

export function pwInput({ name = 'password', id = '', minlength = 6, required = true, placeholder = '••••••', autocomplete = 'current-password', value = '' } = {}) {
  const idAttr = id ? ` id="${esc(id)}"` : '';
  const minAttr = minlength ? ` minlength="${minlength}"` : '';
  const reqAttr = required ? ' required' : '';
  const valAttr = value ? ` value="${esc(value)}"` : '';
  const showLbl = tr('إظهار كلمة السر', 'Afficher le mot de passe', 'Show password');
  return `<div class="pw-wrap"><input name="${esc(name)}"${idAttr} type="password" dir="ltr"${minAttr} autocomplete="${esc(autocomplete)}" placeholder="${esc(placeholder)}"${valAttr}${reqAttr}><button type="button" class="pw-toggle" onclick="togglePw(this)" aria-label="${esc(showLbl)}" title="${esc(showLbl)}" aria-pressed="false">${EYE_SVG}</button></div>`;
}

export function togglePw(btn) {
  const inp = btn?.closest('.pw-wrap')?.querySelector('input');
  if (!inp) return;
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  btn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
  btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
  const lbl = showing
    ? tr('إظهار كلمة السر', 'Afficher le mot de passe', 'Show password')
    : tr('إخفاء كلمة السر', 'Masquer le mot de passe', 'Hide password');
  btn.setAttribute('aria-label', lbl);
  btn.setAttribute('title', lbl);
}

export { payMethodLabel, statusLabel };

