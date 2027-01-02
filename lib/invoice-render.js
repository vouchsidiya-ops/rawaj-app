import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { PDFDocument } from 'pdf-lib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const FONTS_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const FONT_FILES = [
  path.join(FONTS_DIR, 'Tajawal-Regular.ttf'),
  path.join(FONTS_DIR, 'Tajawal-Bold.ttf')
];

let wasmReadyPromise = null;
let fontBuffersCache = null;

async function ensureRendererReady() {
  if (!wasmReadyPromise) {
    const wasmPath = require.resolve('@resvg/resvg-wasm/index_bg.wasm');
    wasmReadyPromise = fs.readFile(wasmPath).then(buf => initWasm(buf));
  }
  await wasmReadyPromise;
  if (!fontBuffersCache) {
    fontBuffersCache = await Promise.all(FONT_FILES.map(fp => fs.readFile(fp).then(b => new Uint8Array(b))));
  }
  return fontBuffersCache;
}

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMru(n) {
  return `${Number(n || 0).toLocaleString('en-US')} أوقية`;
}

const PAY_LABELS = {
  bankily: 'بنكيلي',
  sedad: 'سداد',
  masrvi: 'مصرفي',
  phone: 'الهاتف'
};

/**
 * Build a crisp Arabic RTL invoice SVG card (900px wide, dynamic height).
 * Rendered via @resvg/resvg-js with bundled Tajawal TTF (HarfBuzz Arabic shaping).
 */
export function buildInvoiceSvg({
  shopName = 'رَواج',
  invoiceNumber = 'RW-101',
  date = new Date().toISOString().slice(0, 10),
  dueDate = '',
  customerName = 'زبون واتساب',
  customerPhone = '',
  items = [],
  total = 0,
  isDraft = true,
  paymentStatus = '',
  paymentRef = '',
  transferAccounts = {}
}) {
  const safeItems = (items || []).slice(0, 12);
  const computedTotal = total || safeItems.reduce((a, b) => a + Number(b.unit_price || 0), 0);
  const payRows = Object.entries(PAY_LABELS)
    .filter(([k]) => transferAccounts?.[k])
    .map(([k, lbl]) => `${lbl}: ${transferAccounts[k]}`);

  const rowH = 54;
  const tableStartY = 365;
  const tableBodyY = tableStartY + 46;
  const rowsHeight = Math.max(1, safeItems.length) * rowH;
  const totalBoxY = tableBodyY + rowsHeight + 24;
  const payBoxY = totalBoxY + 106;
  const payBoxH = payRows.length ? 54 + payRows.length * 30 : 0;
  const footerY = (payRows.length ? payBoxY + payBoxH + 28 : totalBoxY + 110);
  const height = Math.max(760, footerY + 70);

  const effStatus = paymentStatus || (isDraft ? 'draft' : 'issued');
  const badgeBg = effStatus === 'paid' ? '#dcfce7' : effStatus === 'unpaid' ? '#fee2e2' : effStatus === 'draft' ? '#fff3d6' : '#dcfce7';
  const badgeFg = effStatus === 'paid' ? '#137a4b' : effStatus === 'unpaid' ? '#b91c1c' : effStatus === 'draft' ? '#9a5b00' : '#137a4b';
  const badgeText = effStatus === 'paid'
    ? (paymentRef ? `مدفوعة (${String(paymentRef).slice(0, 28)})` : 'فاتورة مدفوعة')
    : effStatus === 'unpaid'
      ? 'لم يتم الدفع بعد'
      : effStatus === 'draft'
        ? 'مسودة بانتظار موافقة المتجر'
        : 'فاتورة مؤكدة';

  const itemsSvg = safeItems.map((it, idx) => {
    const y = tableBodyY + idx * rowH;
    const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
    const desc = String(it.description || it.name || 'خدمة').replace(/\s*\[واتساب\]\s*/g, '').slice(0, 44);
    const price = fmtMru(it.unit_price);
    return `
      <rect x="48" y="${y}" width="804" height="${rowH}" fill="${bg}"/>
      <line x1="48" y1="${y + rowH}" x2="852" y2="${y + rowH}" stroke="#e2e8f0" stroke-width="1"/>
      <text x="832" y="${y + 34}" text-anchor="end" font-size="20" font-weight="500" fill="#102a33">${escXml(desc)}</text>
      <text x="68" y="${y + 34}" text-anchor="start" font-size="20" font-weight="700" fill="#0b3a46">${escXml(price)}</text>
    `;
  }).join('');

  const paySvg = payRows.length ? `
    <rect x="48" y="${payBoxY}" width="804" height="${payBoxH}" rx="18" fill="#f7f4ee" stroke="#e5dec9" stroke-width="1.5"/>
    <text x="828" y="${payBoxY + 34}" text-anchor="end" font-size="19" font-weight="700" fill="#0b3a46">حسابات الدفع المتاحة</text>
    ${payRows.map((line, i) => `
      <text x="828" y="${payBoxY + 66 + i * 30}" text-anchor="end" font-size="18" font-weight="500" fill="#2c4a52">${escXml(line)}</text>
    `).join('')}
  ` : '';

  const safeAvatar = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(transferAccounts?._avatar || ''))
    ? String(transferAccounts._avatar)
    : '';
  const safeFit = transferAccounts?._avatar_fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet';
  const brandPrimary = /^#[0-9a-f]{6}$/i.test(String(transferAccounts?._brand_color || ''))
    ? String(transferAccounts._brand_color)
    : '#0b3a46';
  const brandAccent = /^#[0-9a-f]{6}$/i.test(String(transferAccounts?._brand_accent || ''))
    ? String(transferAccounts._brand_accent)
    : '#f5a623';
  const nifTxt = String(transferAccounts?.nif || '').trim().slice(0, 32);
  const rcTxt = String(transferAccounts?.rc || '').trim().slice(0, 32);
  const taxMeta = [nifTxt ? `NIF: ${nifTxt}` : '', rcTxt ? `RC: ${rcTxt}` : ''].filter(Boolean).join(' · ');
  const baseSlogan = String(transferAccounts?._brand_slogan || '').trim().slice(0, 60) || 'فاتورة رسمية عبر منصة رَواج';
  const brandSlogan = (taxMeta ? `${baseSlogan} — ${taxMeta}` : baseSlogan).slice(0, 90);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${height}" viewBox="0 0 900 ${height}">
    <defs>
      <linearGradient id="hdr" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${escXml(brandPrimary)}"/>
        <stop offset="100%" stop-color="${escXml(brandPrimary)}"/>
      </linearGradient>
      <clipPath id="shopLogoClip">
        <rect x="756" y="60" width="76" height="76" rx="16"/>
      </clipPath>
    </defs>

    <!-- Background -->
    <rect width="900" height="${height}" fill="#f1f5f7"/>
    <rect x="24" y="24" width="852" height="${height - 48}" rx="28" fill="#ffffff" stroke="#d8e3e7" stroke-width="2"/>

    <!-- Header Banner -->
    <rect x="24" y="24" width="852" height="170" rx="28" fill="url(#hdr)"/>
    <rect x="24" y="150" width="852" height="44" fill="url(#hdr)"/>
    <rect x="24" y="190" width="852" height="6" fill="${escXml(brandAccent)}"/>

    <!-- Brand mark or uploaded shop visual identity logo (right side for RTL) -->
    ${safeAvatar
      ? `<rect x="752" y="56" width="84" height="84" rx="20" fill="#ffffff" stroke="${escXml(brandAccent)}" stroke-width="2.5"/>
         <image href="${safeAvatar}" x="756" y="60" width="76" height="76" preserveAspectRatio="${safeFit}" clip-path="url(#shopLogoClip)"/>`
      : `<rect x="752" y="56" width="84" height="84" rx="20" fill="#072730" stroke="${escXml(brandAccent)}" stroke-width="2"/>
         <rect x="802" y="102" width="12" height="24" rx="6" fill="${escXml(brandAccent)}"/>
         <rect x="784" y="90" width="12" height="36" rx="6" fill="${escXml(brandAccent)}"/>
         <rect x="766" y="76" width="12" height="50" rx="6" fill="${escXml(brandAccent)}"/>
         <circle cx="808" cy="82" r="7" fill="#f7f4ee"/>`
    }

    <text x="732" y="98" text-anchor="end" font-size="34" font-weight="700" fill="#ffffff">${escXml(shopName)}</text>
    <text x="732" y="132" text-anchor="end" font-size="18" font-weight="500" fill="#cbe1e6">${escXml(brandSlogan)}</text>

    <!-- Invoice number pill (left side) -->
    <rect x="52" y="60" width="220" height="78" rx="18" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.25)"/>
    <text x="162" y="92" text-anchor="middle" font-size="16" fill="${escXml(brandAccent)}">رقم الفاتورة</text>
    <text x="162" y="124" text-anchor="middle" font-size="26" font-weight="700" fill="#ffffff">${escXml(invoiceNumber)}</text>

    <!-- Status Badge + Metadata -->
    <rect x="52" y="220" width="380" height="44" rx="22" fill="${badgeBg}"/>
    ${effStatus === 'paid' ? '<path d="M68 242 l6 6 l12 -13" fill="none" stroke="#137a4b" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' : ''}
    <text x="${effStatus === 'paid' ? 254 : 242}" y="248" text-anchor="middle" font-size="${badgeText.length > 26 ? 16 : 18}" font-weight="700" fill="${badgeFg}">${escXml(badgeText)}</text>

    <text x="832" y="242" text-anchor="end" font-size="18" fill="#5c767e">الزبون</text>
    <text x="832" y="274" text-anchor="end" font-size="24" font-weight="700" fill="${escXml(brandPrimary)}">${escXml(customerName)}</text>
    ${customerPhone ? `<text x="832" y="304" text-anchor="end" font-size="17" fill="#5c767e">${escXml(customerPhone)}</text>` : ''}

    <text x="52" y="294" text-anchor="start" font-size="17" fill="#5c767e">التاريخ: ${escXml(date)}${dueDate ? `  |  الاستحقاق: ${escXml(dueDate)}` : ''}</text>

    <!-- Items Table Header -->
    <rect x="48" y="${tableStartY}" width="804" height="46" rx="12" fill="${escXml(brandPrimary)}"/>
    <text x="832" y="${tableStartY + 30}" text-anchor="end" font-size="19" font-weight="700" fill="#ffffff">الخدمة / البند</text>
    <text x="68" y="${tableStartY + 30}" text-anchor="start" font-size="19" font-weight="700" fill="${escXml(brandAccent)}">المبلغ</text>

    <!-- Items Rows -->
    ${itemsSvg}

    <!-- Total Box -->
    <rect x="48" y="${totalBoxY}" width="804" height="82" rx="18" fill="${escXml(brandPrimary)}"/>
    <text x="828" y="${totalBoxY + 50}" text-anchor="end" font-size="24" font-weight="700" fill="#cbe1e6">${effStatus === 'paid' ? 'الإجمالي المدفوع' : 'الإجمالي المستحق'}</text>
    <text x="72" y="${totalBoxY + 52}" text-anchor="start" font-size="32" font-weight="700" fill="${escXml(brandAccent)}">${escXml(fmtMru(computedTotal))}</text>

    <!-- Payment Details -->
    ${paySvg}

    <!-- Footer -->
    <text x="450" y="${footerY + 14}" text-anchor="middle" font-size="16" fill="#6b838a">شكرًا لتعاملكم مع ${escXml(shopName)} — منصة رَواج · rawaj-app.onrender.com</text>
  </svg>`;
}

/**
 * Render an invoice to a crisp PNG Buffer using universal @resvg/resvg-wasm + Tajawal Arabic fonts.
 */
export async function renderInvoicePng(invoiceData) {
  const fontBuffers = await ensureRendererReady();
  const svg = buildInvoiceSvg(invoiceData);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1080 },
    font: {
      fontBuffers,
      loadSystemFonts: false,
      defaultFontFamily: 'Tajawal'
    }
  });
  const rendered = resvg.render();
  const pngBytes = rendered.asPng();
  return {
    pngBuffer: Buffer.from(pngBytes),
    width: rendered.width,
    height: rendered.height
  };
}

/**
 * Render an invoice to a valid A4 PDF Buffer (embeds the high-res Arabic PNG so every phone/OS PDF viewer shows perfect RTL Arabic).
 */
export async function renderInvoicePdf(invoiceData, existingPng = null) {
  const pngBuffer = existingPng || (await renderInvoicePng(invoiceData)).pngBuffer;
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`فاتورة ${invoiceData.invoiceNumber || 'RW'}`);
  pdfDoc.setCreator('Rawaj App');

  const pngImage = await pdfDoc.embedPng(pngBuffer);
  // A4 width = 595.28pt, fit proportionally with clean margins
  const pageW = 595.28;
  const margin = 24;
  const drawW = pageW - margin * 2;
  const drawH = (pngImage.height / pngImage.width) * drawW;
  const pageH = Math.max(841.89, drawH + margin * 2);

  const page = pdfDoc.addPage([pageW, pageH]);
  page.drawImage(pngImage, {
    x: margin,
    y: pageH - margin - drawH,
    width: drawW,
    height: drawH
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
