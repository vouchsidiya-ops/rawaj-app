/**
 * Rawaj Offline-First Snapshot & FIFO Auto-Sync Engine (v47)
 * - Persists a local workspace snapshot so installed PWAs open instantly without internet.
 * - Queues offline mutations (clients, products, invoices, payments, expenses, profile/biz)
 *   and replays them strictly FIFO with persistent tempId -> realUuid remapping when online.
 */

const LAST_WS_KEY = 'rawaj_offline_last_ws';
const snapKey = wsId => `rawaj_offline_snap_${wsId}`;
const queueKey = wsId => `rawaj_offline_queue_${wsId}`;
const idMapKey = wsId => `rawaj_offline_idmap_${wsId}`;

function getStore(storage) {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function isOfflineNow() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isNetworkError(err) {
  if (isOfflineNow()) return true;
  const msg = String(err?.message || err || '');
  return /Failed to fetch|NetworkError|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|Network request failed|timeout|AbortError/i.test(msg);
}

export function makeTempId(prefix = 'tmp') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function saveOfflineSnapshot(wsId, data, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId || wsId === 'demo-ws') return false;
  const payload = {
    savedAt: new Date().toISOString(),
    wsId,
    biz: data.biz || '',
    plan: data.plan || 'basic',
    adm: Boolean(data.adm),
    user: data.user || { email: '', phone: '', ownerName: '' },
    bz: data.bz || {},
    br: data.br || null,
    clients: Array.isArray(data.clients) ? data.clients : [],
    products: Array.isArray(data.products) ? data.products : [],
    invoices: Array.isArray(data.invoices) ? data.invoices : [],
    expenses: Array.isArray(data.expenses) ? data.expenses : [],
    stockInvs: Array.isArray(data.stockInvs) ? data.stockInvs : []
  };
  const writeMeta = () => {
    st.setItem(LAST_WS_KEY, JSON.stringify({
      wsId,
      biz: payload.biz,
      plan: payload.plan,
      adm: payload.adm,
      ownerName: payload.user?.ownerName || payload.bz?._owner_name || '',
      phone: payload.user?.phone || payload.bz?.phone || '',
      email: payload.user?.email || '',
      savedAt: payload.savedAt
    }));
  };
  try {
    st.setItem(snapKey(wsId), JSON.stringify(payload));
    writeMeta();
    return true;
  } catch (_) {
    // Quota fallback: strip heavy base64 product photos while preserving all financial data & account avatar
    try {
      const compact = {
        ...payload,
        products: payload.products.map(p => (p && typeof p.photo === 'string' && p.photo.startsWith('data:') ? { ...p, photo: '' } : p))
      };
      st.setItem(snapKey(wsId), JSON.stringify(compact));
      writeMeta();
      return true;
    } catch (_) {
      return false;
    }
  }
}

export function loadOfflineSnapshot(wsId, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId) return null;
  try {
    const raw = st.getItem(snapKey(wsId));
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function getLastOfflineSession(storage = null) {
  const st = getStore(storage);
  if (!st) return null;
  try {
    const raw = st.getItem(LAST_WS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function getOfflineQueue(wsId, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId) return [];
  try {
    const raw = st.getItem(queueKey(wsId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveOfflineQueue(wsId, list, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId) return;
  try {
    if (!list.length) st.removeItem(queueKey(wsId));
    else st.setItem(queueKey(wsId), JSON.stringify(list));
  } catch (_) {}
}

function loadIdMap(wsId, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId) return {};
  try {
    const raw = st.getItem(idMapKey(wsId));
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch (_) {
    return {};
  }
}

function saveIdMap(wsId, map, storage = null) {
  const st = getStore(storage);
  if (!st || !wsId) return;
  try {
    if (!Object.keys(map).length) st.removeItem(idMapKey(wsId));
    else st.setItem(idMapKey(wsId), JSON.stringify(map));
  } catch (_) {}
}

export function enqueueOfflineAction(wsId, type, payload, storage = null) {
  const list = getOfflineQueue(wsId, storage);
  if (type === 'update_inventory_meta' && list.length && list[list.length - 1].type === 'update_inventory_meta') {
    list[list.length - 1].payload = payload || {};
    list[list.length - 1].createdAt = new Date().toISOString();
    saveOfflineQueue(wsId, list, storage);
    return list[list.length - 1];
  }
  const item = {
    qid: makeTempId('q'),
    type,
    payload: payload || {},
    createdAt: new Date().toISOString()
  };
  list.push(item);
  saveOfflineQueue(wsId, list, storage);
  return item;
}

export function clearOfflineWorkspace(wsId = null, storage = null) {
  const st = getStore(storage);
  if (!st) return;
  try {
    const last = getLastOfflineSession(st);
    const ids = new Set([wsId, last?.wsId].filter(Boolean));
    for (const id of ids) {
      st.removeItem(snapKey(id));
      st.removeItem(queueKey(id));
      st.removeItem(idMapKey(id));
    }
    st.removeItem(LAST_WS_KEY);
  } catch (_) {}
}

function resolveMappedId(rawId, idMap) {
  if (!rawId) return null;
  if (idMap[rawId]) return idMap[rawId];
  if (String(rawId).startsWith('tmp_')) return null;
  return rawId;
}

async function execOneQueuedAction({ db, wsId, item, idMap, isAdmin }) {
  const { type, payload } = item;

  if (type === 'add_client') {
    const { data, error } = await db.from('clients').insert({
      workspace_id: wsId,
      name: payload.name,
      whatsapp: payload.whatsapp || '',
      business: payload.business || '',
      notes: payload.notes || ''
    }).select('id').single();
    if (error) throw error;
    if (payload.tempId && data?.id) idMap[payload.tempId] = data.id;
    return;
  }

  if (type === 'add_product') {
    const row = {
      workspace_id: wsId,
      name: payload.name,
      url: payload.url || '',
      category: payload.cat || 'منتجات',
      default_price: Number(payload.price || 0),
      cycle: payload.cycle || 'campaign',
      status: payload.status || 'available',
      client_id: null,
      period_end: null
    };
    const { data, error } = await db.from('services_or_pages').insert(row).select('id').single();
    if (error) throw error;
    if (payload.tempId && data?.id) idMap[payload.tempId] = data.id;
    // Also persist cost/qty/minQty/photo/barcode inside workspaces.transfer_accounts._inventory
    if (data?.id && (payload.cost !== undefined || payload.qty !== undefined || payload.photo || payload.barcode)) {
      try {
        const { data: wsRow } = await db.from('workspaces').select('transfer_accounts').eq('id', wsId).maybeSingle();
        const curTa = wsRow?.transfer_accounts || {};
        const invMeta = curTa._inventory && typeof curTa._inventory === 'object' ? curTa._inventory : { items: {}, stock_invoices: [] };
        const itemsMap = { ...(invMeta.items || {}) };
        itemsMap[data.id] = {
          cost: Math.max(0, Number(payload.cost) || 0),
          qty: Math.max(0, Math.round(Number(payload.qty) || 0)),
          minQty: Math.max(0, Math.round(Number(payload.minQty ?? 3) || 0)),
          soldQty: 0,
          photo: typeof payload.photo === 'string' ? payload.photo : '',
          barcode: String(payload.barcode || '').trim().slice(0, 64)
        };
        const safeTa = mergePreservingLockedTransferKeys(curTa, { ...curTa, _inventory: { ...invMeta, items: itemsMap } });
        await db.from('workspaces').update({ transfer_accounts: safeTa }).eq('id', wsId);
      } catch (_) {}
    }
    return;
  }

  if (type === 'add_invoice') {
    let clientId = resolveMappedId(payload.clientTempId || payload.clientId, idMap);
    if (!clientId && payload.clientName) {
      const { data: cRow, error: cErr } = await db.from('clients').insert({
        workspace_id: wsId,
        name: payload.clientName,
        whatsapp: payload.clientWa || '',
        business: '',
        notes: ''
      }).select('id').single();
      if (cErr) throw cErr;
      clientId = cRow?.id || null;
      if (payload.clientTempId && clientId) idMap[payload.clientTempId] = clientId;
    }

    let invNumber = String(payload.number || `RW-${Date.now().toString().slice(-4)}`);
    // Prevent duplicate invoice number collisions across devices
    try {
      const { data: clash } = await db.from('invoices').select('id').eq('workspace_id', wsId).eq('number', invNumber).maybeSingle();
      if (clash?.id) {
        invNumber = `${invNumber}-${Math.floor(10 + Math.random() * 89)}`;
      }
    } catch (_) {}

    const { data: inv, error: invErr } = await db.from('invoices').insert({
      workspace_id: wsId,
      number: invNumber,
      client_id: clientId,
      due_date: payload.dueDate,
      is_draft: true
    }).select('id').single();
    if (invErr) throw invErr;

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const dbItems = rawItems.map(it => ({
      workspace_id: wsId,
      invoice_id: inv.id,
      service_id: resolveMappedId(it.service_id, idMap),
      description: String(it.description || 'منتج').trim(),
      unit_price: Math.max(0, Number(it.unit_price || 0))
    }));
    if (dbItems.length) {
      let itRes = await db.from('invoice_items').insert(dbItems);
      if (itRes.error && /not-null|service_id/i.test(String(itRes.error.message || ''))) {
        const { data: fbSvc } = await db.from('services_or_pages').select('id').eq('workspace_id', wsId).limit(1);
        let fbId = fbSvc?.[0]?.id || null;
        if (!fbId) {
          const { data: createdSvc } = await db.from('services_or_pages')
            .insert({ workspace_id: wsId, name: dbItems[0].description || 'عام', default_price: dbItems[0].unit_price || 0, category: 'عام' })
            .select('id')
            .single();
          fbId = createdSvc?.id || null;
        }
        if (fbId) {
          itRes = await db.from('invoice_items').insert(dbItems.map(r => ({ ...r, service_id: r.service_id || fbId })));
        }
      }
      if (itRes.error) {
        await db.from('invoices').delete().eq('id', inv.id);
        throw itRes.error;
      }
    }

    if (!payload.isDraft) {
      const { error: issErr } = await db.from('invoices').update({ is_draft: false }).eq('id', inv.id);
      if (issErr) throw issErr;
    }

    if (!payload.isDraft && payload.initPayment && Number(payload.initPayment.amount) > 0) {
      const { error: payErr } = await db.from('payments').insert({
        workspace_id: wsId,
        invoice_id: inv.id,
        amount: Number(payload.initPayment.amount),
        method: payload.initPayment.method || 'bankily',
        reference: payload.initPayment.ref || '',
        paid_at: payload.initPayment.paidAt || new Date().toISOString().slice(0, 10)
      });
      if (payErr) throw payErr;
    }

    if (payload.tempId && inv?.id) idMap[payload.tempId] = inv.id;
    return;
  }

  if (type === 'add_payment') {
    const invId = resolveMappedId(payload.invoiceTempId || payload.invoiceId, idMap);
    if (!invId) {
      throw new Error('لم يتم العثور على الفاتورة المرتبطة بهذه الدفعة');
    }
    const { error } = await db.from('payments').insert({
      workspace_id: wsId,
      invoice_id: invId,
      amount: Number(payload.amount || 0),
      method: payload.method || 'bankily',
      reference: payload.ref || '',
      paid_at: payload.paidAt || new Date().toISOString().slice(0, 10)
    });
    if (error) throw error;
    return;
  }

  if (type === 'add_expense') {
    const { error } = await db.from('expenses').insert({
      workspace_id: wsId,
      title: payload.title,
      amount: Number(payload.amount || 0),
      spent_on: payload.spentOn || new Date().toISOString().slice(0, 10)
    });
    if (error) throw error;
    return;
  }

  if (type === 'update_owner_profile') {
    const { data: wsRow } = await db.from('workspaces').select('transfer_accounts').eq('id', wsId).maybeSingle();
    const safeTa = mergePreservingLockedTransferKeys(wsRow?.transfer_accounts || {}, payload.transferAccounts || {});
    const upd = { transfer_accounts: safeTa };
    if (!isAdmin && payload.shopName) upd.name = payload.shopName;
    const { error } = await db.from('workspaces').update(upd).eq('id', wsId);
    if (error) throw error;
    try {
      if (db.auth?.updateUser) {
        await db.auth.updateUser({
          data: {
            owner_name: payload.ownerName || '',
            shop_name: payload.shopName || '',
            ...(payload.phone ? { whatsapp: payload.phone } : {})
          }
        });
      }
    } catch (_) {}
    return;
  }

  if (type === 'update_biz') {
    const { data: wsRow } = await db.from('workspaces').select('transfer_accounts').eq('id', wsId).maybeSingle();
    const safeTa = mergePreservingLockedTransferKeys(wsRow?.transfer_accounts || {}, payload.transferAccounts || {});
    const { error } = await db.from('workspaces').update({ transfer_accounts: safeTa }).eq('id', wsId);
    if (error) throw error;
    return;
  }

  if (type === 'update_inventory_meta') {
    const { data: wsRow } = await db.from('workspaces').select('transfer_accounts').eq('id', wsId).maybeSingle();
    const curTa = wsRow?.transfer_accounts || {};
    const curInv = curTa._inventory && typeof curTa._inventory === 'object' ? curTa._inventory : { items: {}, stock_invoices: [] };
    const incomingInv = payload?.inventory && typeof payload.inventory === 'object' ? payload.inventory : {};
    const nextItems = { ...(curInv.items || {}) };
    if (incomingInv.items && typeof incomingInv.items === 'object') {
      for (const [rawPid, meta] of Object.entries(incomingInv.items)) {
        const mappedPid = resolveMappedId(rawPid, idMap);
        if (!mappedPid || !meta || typeof meta !== 'object') continue;
        nextItems[mappedPid] = {
          cost: Math.max(0, Number(meta.cost) || 0),
          qty: Math.max(0, Math.round(Number(meta.qty) || 0)),
          minQty: Math.max(0, Math.round(Number(meta.minQty ?? 3) || 0)),
          soldQty: Math.max(0, Math.round(Number(meta.soldQty) || 0)),
          photo: typeof meta.photo === 'string' ? meta.photo : '',
          barcode: String(meta.barcode || '').trim().slice(0, 64)
        };
      }
    }
    const nextStockInvs = Array.isArray(incomingInv.stock_invoices)
      ? incomingInv.stock_invoices.slice(-40)
      : (Array.isArray(curInv.stock_invoices) ? curInv.stock_invoices : []);
    const safeTa = mergePreservingLockedTransferKeys(curTa, {
      ...curTa,
      _inventory: { items: nextItems, stock_invoices: nextStockInvs }
    });
    const { error } = await db.from('workspaces').update({ transfer_accounts: safeTa }).eq('id', wsId);
    if (error) throw error;
    return;
  }
}

export const LOCKED_TRANSFER_ACCOUNT_KEYS = [
  '_plan_tier',
  '_trial_started_at',
  '_trial_days',
  '_trial_revoked',
  '_pro_expires_at',
  '_pro_payment_request',
  '_signup_source',
  '_signup_at',
  '_signup_email'
];

export function mergePreservingLockedTransferKeys(freshTa = {}, incomingTa = {}) {
  const base = freshTa && typeof freshTa === 'object' ? freshTa : {};
  const next = { ...(incomingTa && typeof incomingTa === 'object' ? incomingTa : {}) };
  for (const k of LOCKED_TRANSFER_ACCOUNT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(base, k)) {
      next[k] = base[k];
    } else {
      delete next[k];
    }
  }
  return next;
}

let SYNC_LOCK = false;

export async function syncOfflineQueue({ db, wsId, storage = null, isAdmin = false }) {
  if (!db || !wsId || wsId === 'demo-ws' || isOfflineNow()) {
    return { synced: 0, remaining: getOfflineQueue(wsId, storage).length, errors: [] };
  }
  if (SYNC_LOCK) {
    return { synced: 0, remaining: getOfflineQueue(wsId, storage).length, errors: [], busy: true };
  }
  SYNC_LOCK = true;
  let synced = 0;
  const errors = [];
  try {
    const queue = getOfflineQueue(wsId, storage);
    if (!queue.length) {
      saveIdMap(wsId, {}, storage);
      return { synced: 0, remaining: 0, errors: [] };
    }
    const idMap = loadIdMap(wsId, storage);
    const remaining = [];
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        await execOneQueuedAction({ db, wsId, item, idMap, isAdmin });
        synced++;
        // Persist progress immediately after each synced item so partial drops never duplicate!
        saveIdMap(wsId, idMap, storage);
        saveOfflineQueue(wsId, queue.slice(i + 1), storage);
      } catch (err) {
        if (isNetworkError(err)) {
          remaining.push(...queue.slice(i));
          saveOfflineQueue(wsId, remaining, storage);
          return { synced, remaining: remaining.length, errors };
        }
        errors.push({ qid: item.qid, type: item.type, message: err?.message || String(err) });
        // Drop non-network permanent validation error only if retried 3+ times; otherwise keep for manual retry
        const retries = Number(item.retries || 0) + 1;
        if (retries < 3) {
          remaining.push({ ...item, retries, lastError: err?.message || '' });
        }
      }
    }
    saveOfflineQueue(wsId, remaining, storage);
    if (!remaining.length) saveIdMap(wsId, {}, storage);
    return { synced, remaining: remaining.length, errors };
  } finally {
    SYNC_LOCK = false;
  }
}
