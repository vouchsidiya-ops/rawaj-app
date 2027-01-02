/**
 * Bankily Receipt Verification & Inventory Stock Selling Engine (Rawaj v48).
 * Pure, deterministic verification rules:
 *  1) Recipient matches shop Bankily account number
 *  2) Transaction reference is non-empty and NEVER seen before (duplicate prevention)
 *  3) Receipt date matches today (recent same-day transfer)
 *  4) Amount matches an open unpaid/partial invoice for this customer
 *     - Exact match -> 'paid_match' (mark paid + send paid invoice confirmation)
 *     - No open invoice exists (and rules 1-3 pass) -> 'draft_payment' (create DRAFT + alert owner)
 *     - Amount mismatch / wrong recipient / duplicate ref / stale date -> 'rejected' (NEVER mark paid)
 *
 * Honest limit: Bankily has no public bank verification API, so verification matches screenshot
 * details against shop invoices & transfer numbers only. Merchant review in Bankily app is
 * advised for large transfers.
 */

export function normalizeMrPhoneStrict(raw) {
  const ascii = String(raw || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const d = ascii.replace(/\D/g, '').replace(/^00+/, '');
  if (d.length === 8) return '222' + d;
  if (d.length === 11 && d.startsWith('222')) return d;
  if (d.length >= 10 && d.length <= 15) return d;
  return '';
}

export function phonesMatch(a, b) {
  const da = String(a || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '');
  const db = String(b || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '');
  if (da.length < 8 || db.length < 8) return false;
  return da.slice(-8) === db.slice(-8);
}

export function normalizeReceiptDate(raw) {
  const s = String(raw || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .trim();
  if (!s) return '';
  const iso = s.match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y >= 2020 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dmy = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (y >= 2020 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function normalizeRef(raw) {
  return String(raw || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function verifyBankilyReceipt({
  receipt,
  shopBankilyNumber = '',
  customerInvoices = [],
  existingRefs = [],
  todayDate = new Date().toISOString().slice(0, 10)
}) {
  const r = receipt && typeof receipt === 'object' ? receipt : {};
  const amountNum = Number(
    String(r.amount ?? '')
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[^\d.]/g, '')
  );
  const amount = Number.isFinite(amountNum) && amountNum > 0 ? Math.round(amountNum * 100) / 100 : 0;
  const reference = String(r.reference || '').trim().slice(0, 80);
  const refNorm = normalizeRef(reference);
  const date = normalizeReceiptDate(r.date || '');
  const time = String(r.time || '').trim().slice(0, 20);
  const sender = String(r.sender || '').trim().slice(0, 80);
  const recipient = String(r.recipient || '').trim().slice(0, 80);
  const today = normalizeReceiptDate(todayDate) || new Date().toISOString().slice(0, 10);

  // Rule 1: Recipient MUST match shop's Bankily number
  if (shopBankilyNumber && String(shopBankilyNumber).replace(/\D/g, '').length >= 8) {
    if (!recipient || !phonesMatch(recipient, shopBankilyNumber)) {
      return {
        outcome: 'rejected',
        reason: 'wrong_recipient',
        needsOwnerReview: true,
        amount,
        reference,
        date,
        recipient,
        sender,
        reply: 'شكرًا لإرسال الإيصال، لكن رقم المستلم الظاهر فيه لا يطابق رقم بانكيلي الخاص بالمحل. لم نتمكن من اعتماد الدفع — يرجى التأكد من الرقم أو إرسال لقطة أوضح، وسنحولها لصاحب المحل للمراجعة.'
      };
    }
  }

  // Rule 2: Reference MUST be present & NEVER duplicate
  if (!refNorm || refNorm.length < 4) {
    return {
      outcome: 'rejected',
      reason: 'missing_ref',
      needsOwnerReview: true,
      amount,
      reference,
      date,
      recipient,
      sender,
      reply: 'لم نتمكن من قراءة رقم العملية (المرجع) بوضوح من الإيصال. يرجى إرسال لقطة أوضح تُظهر رقم العملية والمبلغ والتاريخ ليتم التحقق، وسنُعلم صاحب المحل للمراجعة.'
    };
  }
  const refSet = new Set((existingRefs || []).map(normalizeRef).filter(Boolean));
  if (refSet.has(refNorm)) {
    return {
      outcome: 'rejected',
      reason: 'duplicate_ref',
      needsOwnerReview: true,
      amount,
      reference,
      date,
      recipient,
      sender,
      reply: `رقم العملية (${reference}) مسجّل لدينا من قبل ولا يمكن اعتماده مرة أخرى. إن كان لديك تحويل جديد يرجى إرسال لقطته، وقد نبّهنا صاحب المحل للمراجعة.`
    };
  }

  // Rule 3: Date MUST be today (recent same-day payment)
  if (!date || date !== today) {
    return {
      outcome: 'rejected',
      reason: 'stale_date',
      needsOwnerReview: true,
      amount,
      reference,
      date,
      todayDate: today,
      recipient,
      sender,
      reply: 'تاريخ الإيصال قديم أو غير مطابق لتاريخ اليوم. لا يمكن اعتماد إيصال سابق تلقائيًا — يرجى إرسال لقطة واضحة لتحويل اليوم، وقد علّمناها لصاحب المحل للمراجعة.'
    };
  }

  // Rule 4: Valid amount & match against customer's open unpaid/partial invoices
  if (!(amount > 0)) {
    return {
      outcome: 'rejected',
      reason: 'invalid_amount',
      needsOwnerReview: true,
      amount: 0,
      reference,
      date,
      recipient,
      sender,
      reply: 'لم نتمكن من قراءة المبلغ بوضوح في الإيصال. يرجى إرسال صورة أوضح لإيصال بانكيلي وسنُعلم صاحب المحل للمراجعة.'
    };
  }

  const openInvoices = (customerInvoices || [])
    .filter(inv => inv && !inv.is_draft)
    .map(inv => {
      const tot = Number(inv.total || 0);
      const paidAmt = Number(inv.paid || 0);
      const remaining = inv.remaining !== undefined ? Math.max(0, Number(inv.remaining)) : Math.max(0, tot - paidAmt);
      return { ...inv, total: tot, paid: paidAmt, remaining };
    })
    .filter(inv => inv.remaining > 0);

  const exactMatch = openInvoices.find(inv => Math.abs(inv.remaining - amount) < 0.01);
  if (exactMatch) {
    return {
      outcome: 'paid_match',
      reason: 'matched_open_invoice',
      needsOwnerReview: false,
      invoice: exactMatch,
      amount,
      reference,
      date,
      time,
      sender,
      recipient,
      reply: `تم استلام الدفع ✅\nتم التحقق من تحويل بانكيلي بمبلغ ${amount.toLocaleString('en-US')} أوقية (مرجع: ${reference}) وتحديث الفاتورة رقم ${exactMatch.number} إلى مدفوعة.`
    };
  }

  // Customer has open invoice(s), but the amount does NOT match -> reject & ask clarification!
  if (openInvoices.length > 0) {
    const expected = openInvoices[0].remaining;
    return {
      outcome: 'rejected',
      reason: 'amount_mismatch',
      needsOwnerReview: true,
      expectedAmount: expected,
      receivedAmount: amount,
      invoice: openInvoices[0],
      amount,
      reference,
      date,
      recipient,
      sender,
      reply: `المبلغ الظاهر في الإيصال (${amount.toLocaleString('en-US')} أوقية) مختلف عن المبلغ المطلوب للفاتورة ${openInvoices[0].number} (${expected.toLocaleString('en-US')} أوقية). لم نسجّل الفاتورة كمدفوعة بعد — يرجى التوضيح، وقد نبّهنا صاحب المحل للمراجعة.`
    };
  }

  // No open invoice exists for this customer, yet recipient + non-duplicate ref + today's date + amount all valid -> DRAFT + owner alert
  return {
    outcome: 'draft_payment',
    reason: 'no_open_invoice',
    needsOwnerReview: true,
    amount,
    reference,
    date,
    time,
    sender,
    recipient,
    reply: 'تم استلام الدفع، وسيؤكد صاحب المحل التفاصيل.'
  };
}

/**
 * Generalized in-app mobile-money receipt verifier for Bankily, Sedad, and Masrvi (Rawaj v54).
 * Checks recipient match, non-duplicate reference, same-day freshness, and amount validity.
 */
export function verifyMobileMoneyReceipt({
  receipt,
  methodHint = 'bankily',
  shopAccounts = {},
  expectedAmount = 0,
  existingRefs = [],
  todayDate = new Date().toISOString().slice(0, 10)
}) {
  const r = receipt && typeof receipt === 'object' ? receipt : {};
  const rawMethod = String(r.method || methodHint || 'bankily').trim().toLowerCase();
  const method = rawMethod.includes('sedad') || rawMethod.includes('سداد')
    ? 'sedad'
    : (rawMethod.includes('masrvi') || rawMethod.includes('مصرفي'))
      ? 'masrvi'
      : 'bankily';
  const methodLabel = method === 'sedad' ? 'Sedad' : method === 'masrvi' ? 'Masrvi' : 'Bankily';

  const amountNum = Number(
    String(r.amount ?? '')
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[^\d.]/g, '')
  );
  const amount = Number.isFinite(amountNum) && amountNum > 0 ? Math.round(amountNum * 100) / 100 : 0;
  const reference = String(r.reference || '').trim().slice(0, 80);
  const refNorm = normalizeRef(reference);
  const date = normalizeReceiptDate(r.date || '');
  const today = normalizeReceiptDate(todayDate) || new Date().toISOString().slice(0, 10);
  const recipient = String(r.recipient || '').trim().slice(0, 80);
  const sender = String(r.sender || '').trim().slice(0, 80);
  const expected = Math.max(0, Number(expectedAmount || 0));

  const warnings = [];
  const reasons = [];
  const shopTarget = String(shopAccounts?.[method] || '').trim();

  if (r.is_receipt === false) {
    reasons.push('not_a_receipt');
    warnings.push('الصورة لا تبدو كإيصال تحويل بنكيلي/سداد/مصرفي واضح.');
  }
  if (shopTarget && shopTarget.replace(/\D/g, '').length >= 8) {
    if (!recipient || !phonesMatch(recipient, shopTarget)) {
      reasons.push('wrong_recipient');
      warnings.push(`رقم المستلم (${recipient || 'غير واضح'}) لا يطابق رقم ${methodLabel} المحل (${shopTarget}).`);
    }
  }
  if (!refNorm || refNorm.length < 4) {
    reasons.push('missing_ref');
    warnings.push('لم يُقرأ رقم العملية (المرجع) بوضوح من الإيصال.');
  } else {
    const refSet = new Set((existingRefs || []).map(normalizeRef).filter(Boolean));
    if (refSet.has(refNorm)) {
      reasons.push('duplicate_ref');
      warnings.push(`تحذير حرج: رقم العملية (${reference}) مسجّل سابقًا في متجرك!`);
    }
  }
  if (!date || date !== today) {
    reasons.push('stale_date');
    warnings.push(date ? `تاريخ الإيصال (${date}) لا يطابق تاريخ اليوم (${today}).` : 'تاريخ التحويل غير واضح في الصورة.');
  }
  if (!(amount > 0)) {
    reasons.push('invalid_amount');
    warnings.push('تعذّر قراءة مبلغ التحويل بوضوح.');
  }

  const hardReject = reasons.some(x => ['not_a_receipt', 'wrong_recipient', 'duplicate_ref', 'invalid_amount'].includes(x));
  let status = 'valid_full';
  if (hardReject) {
    status = 'rejected';
  } else if (reasons.length > 0) {
    status = 'warning';
  } else if (expected > 0 && amount + 0.01 < expected) {
    status = 'valid_partial';
  } else if (expected > 0 && amount > expected + 0.01) {
    status = 'warning';
    reasons.push('amount_exceeds_due');
    warnings.push(`المبلغ (${amount.toLocaleString('en-US')}) أكبر من المتبقي (${expected.toLocaleString('en-US')}).`);
  }

  const summaryAr = status === 'valid_full'
    ? `تم التحقق من إيصال ${methodLabel} ✓ — المبلغ ${amount.toLocaleString('en-US')} أوقية · مرجع ${reference}`
    : status === 'valid_partial'
      ? `إيصال ${methodLabel} صحيح (دفع جزئي) ✓ — ${amount.toLocaleString('en-US')} من أصل ${expected.toLocaleString('en-US')} أوقية · مرجع ${reference}`
      : status === 'warning'
        ? `قُرئ الإيصال (${methodLabel} · ${amount.toLocaleString('en-US')} أوقية) مع تنبيه للمراجعة.`
        : `تحذير: لا يُنصح باعتماد هذا الإيصال قبل التحقق المباشر في تطبيق ${methodLabel}!`;

  return {
    ok: status === 'valid_full' || status === 'valid_partial',
    status,
    method,
    methodLabel,
    amount,
    reference,
    date,
    todayDate: today,
    recipient,
    sender,
    reasons,
    warnings,
    summaryAr
  };
}

/**
 * Merge inventory stock metadata (workspaces.transfer_accounts._inventory.items) into services_or_pages list.
 */
export function mergeCatalogWithStock(services = [], transferAccounts = {}) {
  const invItems = transferAccounts?._inventory?.items && typeof transferAccounts._inventory.items === 'object'
    ? transferAccounts._inventory.items
    : {};
  return (services || []).map(s => {
    const meta = invItems[s.id];
    const hasMeta = meta && typeof meta === 'object' && meta.qty !== undefined && meta.qty !== null;
    const rawQty = s.qty !== undefined && s.qty !== null ? s.qty : (hasMeta ? meta.qty : null);
    return {
      ...s,
      qty: rawQty === null ? null : Math.max(0, Math.round(Number(rawQty) || 0)),
      cost: meta && Number.isFinite(Number(meta.cost)) ? Math.max(0, Number(meta.cost)) : (Number(s.cost) || 0)
    };
  });
}

/**
 * Check requested order items strictly against stock availability BEFORE creating any order/invoice.
 * Suggests up to 2 in-stock alternatives if an item is out of stock or insufficient quantity.
 */
export function checkStockAvailability(verifiedItems = [], catalogWithStock = []) {
  const byId = new Map((catalogWithStock || []).map(p => [String(p.id), p]));
  const availableItems = [];
  const unavailableItems = [];

  for (const item of verifiedItems || []) {
    const prod = byId.get(String(item.service_id));
    if (!prod) continue;
    const reqQty = Math.max(1, Math.round(Number(item.qty || 1)));
    const tracked = prod.qty !== null && prod.qty !== undefined && Number.isFinite(Number(prod.qty));
    const availQty = tracked ? Math.max(0, Math.round(Number(prod.qty))) : Infinity;

    if (tracked && availQty < reqQty) {
      const sameCat = (catalogWithStock || []).filter(p =>
        String(p.id) !== String(prod.id) &&
        (p.qty === null || p.qty === undefined || Number(p.qty) > 0) &&
        prod.category && p.category && String(p.category).toLowerCase() === String(prod.category).toLowerCase()
      );
      const anyInStock = (catalogWithStock || []).filter(p =>
        String(p.id) !== String(prod.id) &&
        (p.qty === null || p.qty === undefined || Number(p.qty) > 0)
      );
      const altPool = sameCat.length ? sameCat : anyInStock;
      unavailableItems.push({
        service_id: prod.id,
        name: prod.name,
        requestedQty: reqQty,
        availableQty: availQty,
        alternatives: altPool.slice(0, 2).map(a => ({ id: a.id, name: a.name, price: Number(a.default_price || 0), qty: a.qty }))
      });
    } else {
      availableItems.push(item);
    }
  }

  return {
    allAvailable: unavailableItems.length === 0 && availableItems.length > 0,
    availableItems,
    unavailableItems
  };
}
