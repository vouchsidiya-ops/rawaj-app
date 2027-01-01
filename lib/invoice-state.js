// حالة الفاتورة المرسلة للزبون تُقرأ من قاعدة البيانات، لا من افتراض.
export async function resolveInvoiceState(db, workspaceId, invoiceNumber, client = {}) {
  const fallback = {
    isDraft: Boolean(client.is_draft),
    paymentStatus: client.is_draft ? 'draft' : (client.payment_status === 'paid' ? 'paid' : 'unpaid'),
    paymentRef: String(client.payment_ref || '').slice(0, 60)
  };
  const number = String(invoiceNumber || '').trim();
  if (!db || !number) return fallback;
  try {
    const { data: row, error } = await db
      .from('invoice_summary')
      .select('id,total,paid,remaining,is_draft')
      .eq('workspace_id', workspaceId)
      .eq('number', number)
      .maybeSingle();
    if (error || !row) return fallback;

    if (row.is_draft) return { isDraft: true, paymentStatus: 'draft', paymentRef: '' };
    const remaining = Number(row.remaining ?? (Number(row.total || 0) - Number(row.paid || 0)));
    if (remaining > 0) return { isDraft: false, paymentStatus: 'unpaid', paymentRef: '' };

    let paymentRef = fallback.paymentRef;
    try {
      const { data: pays } = await db
        .from('payments')
        .select('method,paid_at')
        .eq('workspace_id', workspaceId)
        .eq('invoice_id', row.id)
        .order('paid_at', { ascending: false })
        .limit(1);
      const p = pays?.[0];
      const label = { bankily: 'Bankily', sedad: 'Sedad', masrvi: 'Masrvi', cash: 'نقدًا' }[String(p?.method || '').toLowerCase()] || p?.method;
      if (p) paymentRef = [label, p.paid_at].filter(Boolean).join(' · ').slice(0, 60);
    } catch {}
    return { isDraft: false, paymentStatus: 'paid', paymentRef };
  } catch {
    return fallback;
  }
}
