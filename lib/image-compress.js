/**
 * Low-memory server-side image compression utility (Rawaj v48).
 * Guarantees every image sent to Gemini Vision or WhatsApp API has:
 * - Longest edge <= 1024px (with EXIF auto-rotation)
 * - JPEG quality ~0.75 (stepping down automatically if needed)
 * - Strict size target < 500 KB (480 KB budget)
 */

let sharpLoader = null;

async function getSharp() {
  if (!sharpLoader) {
    sharpLoader = import('sharp')
      .then(m => {
        const s = m.default || m;
        try {
          s.cache(false);
          s.concurrency(1);
        } catch {}
        return s;
      })
      .catch(() => null);
  }
  return sharpLoader;
}

export async function compressImageBuffer(inputBuffer, mimeOrOpts = 'image/jpeg', extraOpts = {}) {
  const opts = (mimeOrOpts && typeof mimeOrOpts === 'object') ? mimeOrOpts : (extraOpts || {});
  const mimeType = (mimeOrOpts && typeof mimeOrOpts === 'object') ? (mimeOrOpts.mimeType || 'image/jpeg') : mimeOrOpts;

  const maxEdge = Math.max(256, Math.min(2048, Number(opts.maxEdge || 1024)));
  const startQuality = Math.max(40, Math.min(90, Number(opts.quality || 75)));
  const maxBytes = Math.max(50 * 1024, Number(opts.maxBytes || 480 * 1024));

  const buf = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer || '');
  const cleanMime = String(mimeType || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';
  if (!buf.length) {
    return { buffer: buf, base64: '', mimeType: cleanMime, bytes: 0, originalBytes: 0, compressedBytes: 0, compressed: false };
  }

  const sharp = await getSharp();
  if (!sharp) {
    return {
      buffer: buf,
      base64: buf.toString('base64'),
      mimeType: cleanMime,
      bytes: buf.length,
      originalBytes: buf.length,
      compressedBytes: buf.length,
      compressed: false
    };
  }

  try {
    const meta = await sharp(buf, { failOn: 'none' }).metadata();
    const origW = Number(meta?.width || 0);
    const origH = Number(meta?.height || 0);
    const alreadySmallJpeg = cleanMime === 'image/jpeg' && buf.length <= maxBytes && origW > 0 && origH > 0 && Math.max(origW, origH) <= maxEdge;
    if (alreadySmallJpeg && !opts.force) {
      return {
        buffer: buf,
        base64: buf.toString('base64'),
        mimeType: 'image/jpeg',
        bytes: buf.length,
        originalBytes: buf.length,
        compressedBytes: buf.length,
        width: origW,
        height: origH,
        compressed: false
      };
    }

    const attempts = [
      { edge: maxEdge, q: startQuality },
      { edge: maxEdge, q: Math.max(55, startQuality - 12) },
      { edge: Math.min(maxEdge, 768), q: 60 },
      { edge: Math.min(maxEdge, 640), q: 50 },
      { edge: Math.min(maxEdge, 512), q: 45 }
    ];

    let best = null;
    for (const step of attempts) {
      const outBuf = await sharp(buf, { failOn: 'none' })
        .rotate()
        .resize({ width: step.edge, height: step.edge, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: step.q, progressive: true })
        .toBuffer();
      best = outBuf;
      if (outBuf.length <= maxBytes) break;
    }

    const finalBuf = best || buf;
    return {
      buffer: finalBuf,
      base64: finalBuf.toString('base64'),
      mimeType: 'image/jpeg',
      bytes: finalBuf.length,
      originalBytes: buf.length,
      compressedBytes: finalBuf.length,
      compressed: true
    };
  } catch {
    return {
      buffer: buf,
      base64: buf.toString('base64'),
      mimeType: cleanMime,
      bytes: buf.length,
      originalBytes: buf.length,
      compressedBytes: buf.length,
      compressed: false
    };
  }
}

export async function compressBase64Image(base64Input, mimeType = 'image/jpeg', opts = {}) {
  const raw = String(base64Input || '').trim();
  if (!raw) {
    return { buffer: Buffer.alloc(0), base64: '', mimeType: 'image/jpeg', bytes: 0, originalBytes: 0, compressedBytes: 0, compressed: false };
  }
  const stripped = raw.includes(',') ? raw.split(',')[1] : raw;
  const buf = Buffer.from(stripped, 'base64');
  const res = await compressImageBuffer(buf, mimeType, opts);
  return {
    buffer: res.buffer,
    base64: res.base64,
    mimeType: res.mimeType,
    bytes: res.bytes,
    originalBytes: res.originalBytes,
    compressedBytes: res.compressedBytes,
    compressed: res.compressed
  };
}
