import { t, fmtMoney } from './i18n.js';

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

export const IMG_OK = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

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

export const wa = (n, t) => `https://wa.me/${waNum(n)}?text=${encodeURIComponent(t)}`;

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

export function toast(t) {
  document.querySelectorAll('.toast').forEach(el => el.remove());
  const d = document.createElement('div');
  d.className = 'toast';
  d.setAttribute('role', 'status');
  d.textContent = t;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2500);
}

export function open_(h) {
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<div class="sheet-handle noprint" aria-hidden="true"></div>` + h + `<div class="row mt-2 noprint"><button type="button" style="width:100%" onclick="dlg.close()">${t('btn_close')}</button></div>`;
  if (!dlg.open) dlg.showModal();
}

export function fail(e) {
  open_(`<h2>لم تكتمل العملية</h2><p dir="auto" class="overdue">${esc(e?.message || e)}</p>`);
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
    toast('المظهر: تلقائي حسب النظام');
  } else {
    localStorage.setItem('rawaj_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    toast(next === 'dark' ? 'تم تفعيل الوضع الداكن' : 'تم تفعيل الوضع الفاتح');
  }
}

export const opts = (a, sel) =>
  a.map((t, i) => `<option value="${i}" ${String(i) === String(sel) ? 'selected' : ''}>${esc(t)}</option>`).join('');

export const kv = (o, sel) =>
  Object.entries(o).map(([k, t]) => `<option value="${k}" ${k == sel ? 'selected' : ''}>${esc(t)}</option>`).join('');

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
    let t = esc(s);
    t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    // Clean up any stray unbalanced * markers emitted by AI
    t = t.replace(/\*\*/g, '');
    return t;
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

export function head(t, fn, l) {
  return `<div class="row" style="margin:6px 0 14px"><h2 style="margin:0">${t}</h2>${fn ? `<button class="p" onclick="${fn}">${l}</button>` : ''}</div>`;
}

const EYE_SVG = '<svg class="ri" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_SVG = '<svg class="ri" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-6.2 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.9 10.9 0 0 1 12 5c6.2 0 10 7 10 7a18.6 18.6 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M3 3l18 18"/></svg>';

export function pwInput({ name = 'password', id = '', minlength = 6, required = true, placeholder = '••••••', autocomplete = 'current-password', value = '' } = {}) {
  const idAttr = id ? ` id="${esc(id)}"` : '';
  const minAttr = minlength ? ` minlength="${minlength}"` : '';
  const reqAttr = required ? ' required' : '';
  const valAttr = value ? ` value="${esc(value)}"` : '';
  return `<div class="pw-wrap"><input name="${esc(name)}"${idAttr} type="password" dir="ltr"${minAttr} autocomplete="${esc(autocomplete)}" placeholder="${esc(placeholder)}"${valAttr}${reqAttr}><button type="button" class="pw-toggle" onclick="togglePw(this)" aria-label="إظهار كلمة السر" aria-pressed="false">${EYE_SVG}</button></div>`;
}

export function togglePw(btn) {
  const inp = btn?.closest('.pw-wrap')?.querySelector('input');
  if (!inp) return;
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  btn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
  btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
  btn.setAttribute('aria-label', showing ? 'إظهار كلمة السر' : 'إخفاء كلمة السر');
}

