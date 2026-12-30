import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  downloadMediaMessage
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

const AUTH_ROOT = process.env.WA_QR_AUTH_DIR || '/tmp/rawaj-wa-qr';
const silentLogger = pino({ level: 'silent' });

function safeWsId(workspaceId) {
  const clean = String(workspaceId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean.length < 4) throw new Error('Invalid workspace_id');
  return clean;
}

function normalizeJidKey(jidOrPhone) {
  const raw = String(jidOrPhone || '').trim();
  const digits = raw.split('@')[0].replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-8) : raw.toLowerCase();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

function randBetween(minMs, maxMs) {
  const lo = Math.max(0, Number(minMs) || 0);
  const hi = Math.max(lo, Number(maxMs) || lo);
  if (hi <= lo) return lo;
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/**
 * Exponential reconnect backoff: 5s -> 10s -> 20s -> 40s -> max 60s (Rule 6).
 */
export function computeReconnectDelayMs(attempt, baseMs = 5000, maxMs = 60000) {
  const n = Math.max(0, Math.floor(Number(attempt) || 0));
  return Math.min(maxMs, baseMs * Math.pow(2, n));
}

/**
 * Decide what to do when the WhatsApp socket closes.
 * - loggedOut (401): session invalid -> wipe and go idle
 * - restartRequired (515): NORMAL right after scanning the QR -> reopen the socket with the saved creds
 * - transient drop while connected/linking -> reconnect automatically (NEVER wipe registered creds)
 */
export function decideOnClose(statusCode, status) {
  if (statusCode === DisconnectReason.loggedOut) return 'logout';
  if (statusCode === DisconnectReason.restartRequired) return 'restart';
  if (status === 'connected' || status === 'linking') return 'restart';
  if (
    statusCode === DisconnectReason.timedOut ||
    statusCode === DisconnectReason.connectionLost ||
    statusCode === DisconnectReason.connectionClosed
  ) {
    return status === 'qr' ? 'error' : 'restart';
  }
  return 'error';
}

async function readAuthDir(dir) {
  const out = {};
  let names = [];
  try { names = await fs.readdir(dir); } catch { return out; }
  for (const n of names) {
    try { out[n] = await fs.readFile(path.join(dir, n), 'utf8'); } catch {}
  }
  return out;
}

async function writeAuthDir(dir, files) {
  await fs.mkdir(dir, { recursive: true });
  for (const [n, content] of Object.entries(files || {})) {
    if (!/^[\w.@-]+$/.test(n)) continue;
    await fs.writeFile(path.join(dir, n), String(content));
  }
}

async function isRegisteredAuthDir(dir) {
  try {
    const raw = await fs.readFile(path.join(dir, 'creds.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.registered && parsed?.me?.id);
  } catch {
    return false;
  }
}

export class WhatsAppQRManager {
  /**
   * @param onIncomingText async handler for customer messages ({ workspaceId, customerPhone, customerName, body, audioBuffer, audioMimeType, imageBuffer, imageMimeType })
   * @param store optional persistent store { load(workspaceId), save(workspaceId, files), remove(workspaceId), listIds?() }
   * @param options optional timing overrides (useful for deterministic fast tests)
   */
  constructor(onIncomingText, store = null, options = {}) {
    this.onIncomingText = onIncomingText;
    this.store = store;
    this.options = {
      readDelayRangeMs: options.readDelayRangeMs || [2000, 4000],     // Rule 1: 2-4s before read receipt
      typingDelayRangeMs: options.typingDelayRangeMs || [4000, 8000], // Rule 1: 4-8s composing presence
      debounceMs: options.debounceMs ?? 5500,                          // Rule 2: 5-6s consecutive message debounce
      minSendGapMs: options.minSendGapMs ?? 4000,                      // Rule 3: >= 4s between consecutive sends
      maxPerMinute: options.maxPerMinute ?? 15,                        // Rule 3: <= 15 sends per minute per shop
      windowMs: options.windowMs ?? 60000,
      reconnectBaseMs: options.reconnectBaseMs ?? 5000,                // Rule 6: 5s -> 10s -> 20s -> 60s
      reconnectMaxMs: options.reconnectMaxMs ?? 60000,
      maxReconnectAttempts: options.maxReconnectAttempts ?? 8,
      nowFn: options.nowFn || (() => Date.now()),
      sleepFn: options.sleepFn || sleep
    };
    this.sessions = new Map();
    this.saveTimers = new Map();
    this.seenMsgIds = new Set();
    this.antiBanMap = new Map();      // workspaceId -> boolean (default: true!)
    this.inboundJids = new Map();     // workspaceId -> Set<normalizedPhoneKey> (Rule 4)
    this.debounceBuffers = new Map(); // `${wsId}:${remoteJid}` -> { timer, parts[], keys[], ... } (Rule 2)
    this.sendQueues = new Map();      // workspaceId -> { tail, timestamps[], lastSentAt, pending } (Rule 3)
    this.reconnectCounts = new Map(); // workspaceId -> consecutive attempts (Rule 6)
    this.cachedVersion = null;
    this.cachedVersionAt = 0;
  }

  setAntiBan(workspaceId, enabled) {
    const id = safeWsId(workspaceId);
    this.antiBanMap.set(id, Boolean(enabled));
    return this.isAntiBanEnabled(id);
  }

  isAntiBanEnabled(workspaceId) {
    const id = safeWsId(workspaceId);
    if (!this.antiBanMap.has(id)) return true; // ON by default (recommended)
    return this.antiBanMap.get(id) !== false;
  }

  registerInboundPhone(workspaceId, jidOrPhone) {
    const id = safeWsId(workspaceId);
    const key = normalizeJidKey(jidOrPhone);
    if (!key) return;
    let set = this.inboundJids.get(id);
    if (!set) {
      set = new Set();
      this.inboundJids.set(id, set);
    }
    set.add(key);
    if (set.size > 5000) {
      const first = set.values().next().value;
      set.delete(first);
    }
  }

  hasInboundHistory(workspaceId, jidOrPhone) {
    const id = safeWsId(workspaceId);
    const key = normalizeJidKey(jidOrPhone);
    if (!key) return false;
    return Boolean(this.inboundJids.get(id)?.has(key));
  }

  markSeen(msgId) {
    if (!msgId) return false;
    if (this.seenMsgIds.has(msgId)) return true;
    this.seenMsgIds.add(msgId);
    if (this.seenMsgIds.size > 600) {
      const first = this.seenMsgIds.values().next().value;
      this.seenMsgIds.delete(first);
    }
    return false;
  }

  _getQueueState(id) {
    let q = this.sendQueues.get(id);
    if (!q) {
      q = { tail: Promise.resolve(), timestamps: [], lastSentAt: 0, pending: 0 };
      this.sendQueues.set(id, q);
    }
    return q;
  }

  /**
   * Rule 3: Independent per-workspace FIFO send queue enforcing:
   * - Max `maxPerMinute` (15) sends per rolling 60s window
   * - Min `minSendGapMs` (4s) spacing between consecutive sends
   * Never drops excess messages; waits cleanly and logs [wa-qr-queue].
   */
  enqueueWorkspaceSend(workspaceId, sendFn, { bypassRateLimit = false } = {}) {
    const id = safeWsId(workspaceId);
    const q = this._getQueueState(id);
    q.pending += 1;

    const runTask = async () => {
      try {
        if (!bypassRateLimit && this.isAntiBanEnabled(id)) {
          const { minSendGapMs, maxPerMinute, windowMs, nowFn, sleepFn } = this.options;
          while (true) {
            const now = nowFn();
            q.timestamps = q.timestamps.filter(ts => now - ts < windowMs);
            let waitMs = 0;

            if (q.lastSentAt > 0 && now - q.lastSentAt < minSendGapMs) {
              waitMs = Math.max(waitMs, minSendGapMs - (now - q.lastSentAt));
            }
            if (q.timestamps.length >= maxPerMinute) {
              const oldest = q.timestamps[0];
              waitMs = Math.max(waitMs, windowMs - (now - oldest) + 50);
            }

            if (waitMs <= 0) break;
            if (waitMs >= 1000) {
              console.log(`[wa-qr-queue] workspace=${id} pending=${q.pending} waitMs=${waitMs}`);
            }
            await sleepFn(waitMs);
          }
          const sentAt = this.options.nowFn();
          q.lastSentAt = sentAt;
          q.timestamps.push(sentAt);
        }
        return await sendFn();
      } finally {
        q.pending = Math.max(0, q.pending - 1);
      }
    };

    const next = q.tail.then(runTask, runTask);
    q.tail = next.catch(() => {});
    return next;
  }

  async _rawSendPayload(sock, remoteJid, reply) {
    if (!reply) return;
    if (typeof reply === 'string') {
      await sock.sendMessage(remoteJid, { text: reply.slice(0, 4096) });
      return;
    }
    const text = String(reply.text || '').trim();
    if (reply.imageBuffer) {
      await sock.sendMessage(remoteJid, {
        image: reply.imageBuffer,
        caption: (reply.imageCaption || text).slice(0, 1024)
      });
    } else if (text) {
      await sock.sendMessage(remoteJid, { text: text.slice(0, 4096) });
    }
    if (reply.pdfBuffer) {
      await sock.sendMessage(remoteJid, {
        document: reply.pdfBuffer,
        mimetype: 'application/pdf',
        fileName: reply.pdfFileName || 'invoice.pdf',
        caption: reply.imageBuffer ? (reply.pdfCaption || '') : (reply.pdfCaption || text).slice(0, 1024)
      });
    }
  }

  /**
   * Outbound QR payload sender — enforces Rule 3 (Queue & Rate Limit) & Rule 4 (Inbound-Only)
   * whenever Anti-Ban is enabled for `workspaceId`.
   */
  async sendReplyPayload(sock, remoteJid, reply, opts = {}) {
    if (!reply) return { sent: false };
    const wsId = opts.workspaceId ? safeWsId(opts.workspaceId) : null;
    const antiBan = wsId ? this.isAntiBanEnabled(wsId) : false;

    // Rule 4: Inbound-Only guard for automatic agent sends
    if (wsId && antiBan && !opts.isMerchantDirect) {
      if (!this.hasInboundHistory(wsId, remoteJid)) {
        console.log(`[wa-qr-inbound-only] workspace=${wsId} blocked unsolicited send to ${remoteJid}`);
        return { sent: false, blocked: 'inbound_only' };
      }
    }

    if (wsId && antiBan) {
      await this.enqueueWorkspaceSend(wsId, () => this._rawSendPayload(sock, remoteJid, reply));
    } else {
      await this._rawSendPayload(sock, remoteJid, reply);
    }
    return { sent: true, jid: remoteJid };
  }

  async sendMediaToPhone(workspaceId, phone, payload, opts = {}) {
    const id = safeWsId(workspaceId);
    const s = this.sessions.get(id);
    if (!s || s.status !== 'connected' || !s.sock) {
      const err = new Error('واتساب غير مربوط حاليًا — اربط جهازك برمز QR أولًا.');
      err.status = 409;
      throw err;
    }
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits || digits.length < 8) {
      const err = new Error('رقم واتساب العميل غير صالح');
      err.status = 400;
      throw err;
    }
    const jid = `${digits}@s.whatsapp.net`;
    const res = await this.sendReplyPayload(s.sock, jid, payload, {
      workspaceId: id,
      isMerchantDirect: Boolean(opts.isMerchantDirect)
    });
    if (res?.blocked === 'inbound_only') {
      return { sent: false, blocked: 'inbound_only', jid };
    }
    return { sent: true, jid };
  }

  /**
   * Section 3 exception to Rule 4 (Inbound-Only):
   * Explicit human-triggered merchant send to a customer-specified phone number.
   * Bypasses Inbound-Only check, STILL passes through per-workspace Rate-Limit Queue (Rule 3).
   */
  async sendDirectToPhone(workspaceId, phone, payload) {
    return this.sendMediaToPhone(workspaceId, phone, payload, { isMerchantDirect: true });
  }

  /**
   * Process a single incoming WhatsApp message (used by Baileys messages.upsert and directly testable).
   * Supports text, audio voice notes, AND image messages (captions + binary).
   * Applies Rule 1 (Human-like Delay + readMessages + composing presence), Rule 2 (Debouncing),
   * Rule 3 (Queue & Rate Limit), and Rule 4 (Inbound-Only tracking) when Anti-Ban is ON.
   */
  async handleIncomingMessage(workspaceId, sock, msg, { downloadMediaFn = null } = {}) {
    const id = safeWsId(workspaceId);
    if (!msg?.message || msg.key?.fromMe) return null;
    if (this.markSeen(msg.key?.id)) return null;
    const remoteJid = String(msg.key?.remoteJid || '');
    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
      return null;
    }

    const audioMsg = msg.message.audioMessage || null;
    const imageMsg = msg.message.imageMessage || null;
    const body = (
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      imageMsg?.caption ||
      ''
    ).trim();

    if (!body && !audioMsg && !imageMsg) return null;

    // Record inbound customer JID for Rule 4 (Inbound-Only)
    this.registerInboundPhone(id, remoteJid);

    const dl = downloadMediaFn || ((m) => downloadMediaMessage(m, 'buffer', {}, { logger: silentLogger, reuploadRequest: sock?.updateMediaMessage }));

    let audioBuffer = null;
    let audioMimeType = '';
    if (!body && audioMsg) {
      try {
        audioBuffer = await dl(msg);
        audioMimeType = audioMsg.mimetype || 'audio/ogg';
      } catch (dlErr) {
        console.error('[whatsapp-qr-audio-dl]', dlErr?.message || dlErr);
        return null;
      }
    }

    let imageBuffer = null;
    let imageMimeType = '';
    if (imageMsg) {
      try {
        imageBuffer = await dl(msg);
        imageMimeType = imageMsg.mimetype || 'image/jpeg';
      } catch (dlErr) {
        console.error('[whatsapp-qr-image-dl]', dlErr?.message || dlErr);
        if (!body) return null;
      }
    }

    const customerPhone = remoteJid.split('@')[0];
    const customerName = msg.pushName || '';
    const antiBan = this.isAntiBanEnabled(id);

    const dispatchEntry = async (merged) => {
      const { readDelayRangeMs, typingDelayRangeMs, sleepFn } = this.options;
      const liveAntiBan = this.isAntiBanEnabled(id);

      if (liveAntiBan) {
        // Rule 1a: Wait random 2-4s before marking messages read
        await sleepFn(randBetween(readDelayRangeMs[0], readDelayRangeMs[1]));
        if (typeof sock?.readMessages === 'function' && merged.keys.length) {
          try { await sock.readMessages(merged.keys); } catch {}
        }
        // Rule 1b: Show "composing..." typing indicator while generating reply + random 4-8s human delay
        if (typeof sock?.sendPresenceUpdate === 'function') {
          try { await sock.sendPresenceUpdate('composing', remoteJid); } catch {}
        }
      }

      const tStartReply = this.options.nowFn();
      const replyPayload = await this.onIncomingText({
        workspaceId: id,
        customerPhone: merged.customerPhone,
        customerName: merged.customerName,
        body: merged.texts.filter(Boolean).join('\n'),
        audioBuffer: merged.audioBuffer,
        audioMimeType: merged.audioMimeType,
        imageBuffer: merged.imageBuffer,
        imageMimeType: merged.imageMimeType
      });

      if (liveAntiBan) {
        const targetTypingMs = randBetween(typingDelayRangeMs[0], typingDelayRangeMs[1]);
        const elapsed = this.options.nowFn() - tStartReply;
        if (elapsed < targetTypingMs) {
          await sleepFn(targetTypingMs - elapsed);
        }
      }

      if (replyPayload) {
        await this.sendReplyPayload(sock, remoteJid, replyPayload, { workspaceId: id });
      }

      if (liveAntiBan && typeof sock?.sendPresenceUpdate === 'function') {
        try { await sock.sendPresenceUpdate('paused', remoteJid); } catch {}
      }
      return replyPayload;
    };

    // Anti-Ban OFF -> immediate direct handling with zero debounce or artificial delay
    if (!antiBan || !(this.options.debounceMs > 0)) {
      return dispatchEntry({
        customerPhone,
        customerName,
        texts: body ? [body] : [],
        keys: msg.key ? [msg.key] : [],
        audioBuffer,
        audioMimeType,
        imageBuffer,
        imageMimeType
      });
    }

    // Rule 2: Debounce consecutive rapid messages per (workspaceId, remoteJid) for 5-6s after LAST message
    const bufKey = `${id}:${remoteJid}`;
    let entry = this.debounceBuffers.get(bufKey);
    if (!entry) {
      entry = {
        timer: null,
        customerPhone,
        customerName,
        texts: [],
        keys: [],
        audioBuffer: null,
        audioMimeType: '',
        imageBuffer: null,
        imageMimeType: '',
        resolvers: []
      };
      this.debounceBuffers.set(bufKey, entry);
    }
    if (body) entry.texts.push(body);
    if (msg.key) entry.keys.push(msg.key);
    if (customerName) entry.customerName = customerName;
    if (audioBuffer) {
      entry.audioBuffer = audioBuffer;
      entry.audioMimeType = audioMimeType;
    }
    if (imageBuffer) {
      entry.imageBuffer = imageBuffer;
      entry.imageMimeType = imageMimeType;
    }

    if (entry.timer) clearTimeout(entry.timer);

    return new Promise((resolve) => {
      entry.resolvers.push(resolve);
      entry.timer = setTimeout(async () => {
        this.debounceBuffers.delete(bufKey);
        let result = null;
        try {
          result = await dispatchEntry(entry);
        } catch (err) {
          console.error('[whatsapp-qr-debounce]', err);
        }
        for (const r of entry.resolvers) r(result);
      }, this.options.debounceMs);
    });
  }

  scheduleSave(id, authDir) {
    if (!this.store) return;
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.set(id, setTimeout(async () => {
      try {
        await this.store.save(id, await readAuthDir(authDir));
      } catch (err) {
        console.error('[wa-store-save]', err?.message);
      }
    }, 2500));
  }

  async getWaVersion() {
    if (this.cachedVersion && Date.now() - this.cachedVersionAt < 6 * 3600 * 1000) {
      return this.cachedVersion;
    }
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise(resolve => setTimeout(() => resolve(null), 4000))
      ]);
      if (latest?.version) {
        this.cachedVersion = latest.version;
        this.cachedVersionAt = Date.now();
        return this.cachedVersion;
      }
    } catch {}
    return this.cachedVersion || undefined;
  }

  getStatus(workspaceId) {
    const id = safeWsId(workspaceId);
    const s = this.sessions.get(id);
    const antiBan = this.isAntiBanEnabled(id);
    if (!s) {
      return { status: 'idle', qrDataUrl: null, pairingCode: null, phone: '', error: '', qrAntiBan: antiBan };
    }
    return {
      status: s.status,
      qrDataUrl: s.qrDataUrl || null,
      pairingCode: s.pairingCode || null,
      phone: s.phone || '',
      error: s.error || '',
      qrAntiBan: antiBan
    };
  }

  async restorePersistedSessions() {
    if (!this.store || typeof this.store.listIds !== 'function') return 0;
    let restored = 0;
    try {
      const ids = await this.store.listIds();
      for (const id of ids || []) {
        try {
          const files = await this.store.load(id);
          if (files?.['creds.json']) {
            const parsed = JSON.parse(files['creds.json']);
            if (parsed?.registered && parsed?.me?.id) {
              this.startSession(id, { force: false }).catch(err => {
                console.error('[wa-restore]', id, err?.message || err);
              });
              restored += 1;
            }
          }
        } catch {}
      }
    } catch (err) {
      console.error('[wa-restore-list]', err?.message || err);
    }
    return restored;
  }

  async startSession(workspaceId, { pairingPhone = '', force = false } = {}) {
    const id = safeWsId(workspaceId);
    const cleanPairPhone = String(pairingPhone || '').replace(/\D/g, '');
    const existing = this.sessions.get(id);

    if (existing && existing.status === 'connected') {
      return this.getStatus(id);
    }
    if (existing && !force && !cleanPairPhone && (existing.status === 'qr' || existing.status === 'linking')) {
      return this.getStatus(id);
    }

    if (existing?.sock) {
      try { existing.sock.end(undefined); } catch {}
    }

    const authDir = path.join(AUTH_ROOT, id);
    await fs.mkdir(authDir, { recursive: true });

    // Rule 6: NEVER wipe a registered auth directory on transient reconnect or error!
    let alreadyRegistered = await isRegisteredAuthDir(authDir);
    if (!alreadyRegistered && this.store) {
      try {
        const files = await this.store.load(id);
        if (files && files['creds.json']) {
          await writeAuthDir(authDir, files);
          alreadyRegistered = await isRegisteredAuthDir(authDir);
        }
      } catch (err) {
        console.error('[wa-store-load]', err?.message);
      }
    }
    if (!alreadyRegistered && (force || cleanPairPhone || existing?.status === 'error')) {
      await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(authDir, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const version = await this.getWaVersion();

    const record = {
      status: 'connecting',
      qrDataUrl: null,
      pairingCode: null,
      phone: '',
      error: '',
      sock: null
    };
    this.sessions.set(id, record);

    const sock = makeWASocket({
      version,
      auth: state,
      logger: silentLogger,
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      printQRInTerminal: false,
      connectTimeoutMs: 25000,
      defaultQueryTimeoutMs: 25000
    });
    record.sock = sock;

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      this.scheduleSave(id, authDir);
    });

    let pairRequested = false;
    const triggerPairing = async () => {
      if (pairRequested || !cleanPairPhone || state.creds?.registered) return;
      if (this.sessions.get(id) !== record || record.status === 'connected') return;
      pairRequested = true;
      try {
        const code = await sock.requestPairingCode(cleanPairPhone);
        if (this.sessions.get(id) !== record) return;
        record.pairingCode = String(code || '').replace(/^(.{4})(.{4})$/, '$1-$2');
        record.status = 'qr';
        record.error = '';
      } catch (err) {
        record.status = 'error';
        record.error = err?.message || 'تعذر توليد كود الربط بالهاتف — تأكد من الرقم مع رمز الدولة (مثال: 22227690914)';
      }
    };

    if (cleanPairPhone && !state.creds?.registered) {
      setTimeout(() => { triggerPairing(); }, 2200);
    }

    sock.ev.on('connection.update', async update => {
      if (this.sessions.get(id) !== record) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (cleanPairPhone) {
          triggerPairing();
        } else {
          try {
            record.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 320,
              margin: 2,
              color: { dark: '#0b3a46', light: '#ffffff' }
            });
            record.status = 'qr';
            record.error = '';
          } catch (err) {
            record.error = err?.message || 'تعذر إنشاء صورة QR';
          }
        }
      }

      if (update.isNewLogin && record.status === 'qr') {
        record.status = 'linking';
        record.qrDataUrl = null;
      }

      if (connection === 'open') {
        record.status = 'connected';
        record.qrDataUrl = null;
        record.pairingCode = null;
        record.error = '';
        record.phone = String(sock.user?.id || '').split(':')[0].split('@')[0];
        this.reconnectCounts.set(id, 0);
        this.scheduleSave(id, authDir);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const action = decideOnClose(statusCode, record.status);
        if (action === 'logout') {
          this.reconnectCounts.set(id, 0);
          record.status = 'idle';
          record.qrDataUrl = null;
          record.pairingCode = null;
          record.phone = '';
          await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
          try { await this.store?.remove(id); } catch {}
        } else if (action === 'restart') {
          const isPostScanRestart = statusCode === DisconnectReason.restartRequired;
          const attempt = isPostScanRestart ? 0 : (this.reconnectCounts.get(id) || 0);
          if (!isPostScanRestart && attempt >= this.options.maxReconnectAttempts) {
            console.error('[whatsapp-qr-reconnect-cap]', { id, attempt });
            record.status = 'error';
            record.error = 'توقفت إعادة الاتصال التلقائي مؤقتًا لحماية رقمك — اضغط تحديث أو إعادة الربط عندما يستقر الإنترنت.';
            return;
          }
          const delayMs = isPostScanRestart
            ? 1500
            : computeReconnectDelayMs(attempt, this.options.reconnectBaseMs, this.options.reconnectMaxMs);
          if (!isPostScanRestart) this.reconnectCounts.set(id, attempt + 1);
          const keepConnected = record.status === 'connected';
          record.status = keepConnected ? 'connected' : 'linking';
          record.qrDataUrl = null;
          setTimeout(() => {
            if (this.sessions.get(id) !== record) return;
            this.sessions.delete(id);
            this.startSession(id).catch(err => {
              this.sessions.set(id, {
                status: 'error',
                qrDataUrl: null,
                pairingCode: null,
                phone: '',
                error: err?.message || 'تعذر إعادة الاتصال بواتساب',
                sock: null
              });
            });
          }, delayMs);
        } else {
          const reasonMsg = lastDisconnect?.error?.message || '';
          console.error('[whatsapp-qr-close]', { id, statusCode, reasonMsg });
          record.status = 'error';
          record.qrDataUrl = null;
          record.pairingCode = null;
          record.error = statusCode === 405
            ? 'رفض واتساب الجلسة مؤقتًا — اضغط «إنشاء رمز QR جديد» للمحاولة مجددًا.'
            : 'انتهت مهلة الجلسة، اضغط «إنشاء رمز QR جديد» للمحاولة مجددًا.';
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' || !Array.isArray(messages)) return;
      for (const msg of messages) {
        try {
          await this.handleIncomingMessage(id, sock, msg);
        } catch (err) {
          console.error('[whatsapp-qr-msg]', err);
        }
      }
    });

    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && record.status === 'connecting') {
      await sleep(250);
    }

    return this.getStatus(id);
  }

  async disconnect(workspaceId) {
    const id = safeWsId(workspaceId);
    const existing = this.sessions.get(id);
    if (existing?.sock) {
      try { await existing.sock.logout(); } catch {}
      try { existing.sock.end(undefined); } catch {}
    }
    this.sessions.delete(id);
    this.reconnectCounts.delete(id);
    for (const [k, buf] of this.debounceBuffers.entries()) {
      if (k.startsWith(`${id}:`)) {
        clearTimeout(buf.timer);
        this.debounceBuffers.delete(k);
      }
    }
    clearTimeout(this.saveTimers.get(id));
    await fs.rm(path.join(AUTH_ROOT, id), { recursive: true, force: true }).catch(() => {});
    try { await this.store?.remove(id); } catch {}
    return this.getStatus(id);
  }
}

export async function generateSampleQrDataUrl(text) {
  return QRCode.toDataURL(text, {
    width: 300,
    margin: 2,
    color: { dark: '#0b3a46', light: '#ffffff' }
  });
}
