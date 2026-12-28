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

/**
 * Decide what to do when the WhatsApp socket closes.
 * - loggedOut (401): session invalid -> wipe and go idle
 * - restartRequired (515): NORMAL right after scanning the QR -> reopen the socket with the saved creds
 * - transient drop while connected/linking -> reconnect automatically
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
   * @param onIncomingText async handler for customer messages
   * @param store optional { load(workspaceId) -> files|null, save(workspaceId, files), remove(workspaceId) }
   */
  constructor(onIncomingText, store = null) {
    this.onIncomingText = onIncomingText;
    this.store = store;
    this.sessions = new Map();
    this.saveTimers = new Map();
    this.seenMsgIds = new Set();
    this.cachedVersion = null;
    this.cachedVersionAt = 0;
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

  async sendReplyPayload(sock, remoteJid, reply) {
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

  async sendMediaToPhone(workspaceId, phone, payload) {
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
    await this.sendReplyPayload(s.sock, jid, payload);
    return { sent: true, jid };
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
    }, 3000));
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
    if (!s) {
      return { status: 'idle', qrDataUrl: null, pairingCode: null, phone: '', error: '' };
    }
    return {
      status: s.status,
      qrDataUrl: s.qrDataUrl || null,
      pairingCode: s.pairingCode || null,
      phone: s.phone || '',
      error: s.error || ''
    };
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

    // Close stale socket if re-initializing
    if (existing?.sock) {
      try { existing.sock.end(undefined); } catch {}
    }

    const authDir = path.join(AUTH_ROOT, id);
    await fs.mkdir(authDir, { recursive: true });

    // Clear stale unregistered credentials when forcing a fresh QR/pairing or recovering from error
    const alreadyRegistered = await isRegisteredAuthDir(authDir);
    if (!alreadyRegistered && (force || cleanPairPhone || existing?.status === 'error')) {
      await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(authDir, { recursive: true });
    } else if (!alreadyRegistered && this.store) {
      try {
        const files = await this.store.load(id);
        if (files && files['creds.json']) await writeAuthDir(authDir, files);
      } catch (err) {
        console.error('[wa-store-load]', err?.message);
      }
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

    // Reliable 8-digit pairing code helper (triggered once socket is ready)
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
        this.scheduleSave(id, authDir);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const action = decideOnClose(statusCode, record.status);
        if (action === 'logout') {
          record.status = 'idle';
          record.qrDataUrl = null;
          record.pairingCode = null;
          record.phone = '';
          await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
          try { await this.store?.remove(id); } catch {}
        } else if (action === 'restart') {
          // Normal right after scanning QR (515) or transient network drop: reopen with saved credentials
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
          }, 1500);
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
          if (!msg?.message || msg.key?.fromMe) continue;
          if (this.markSeen(msg.key?.id)) continue;
          const remoteJid = String(msg.key?.remoteJid || '');
          if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
            continue;
          }
          const body = (
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            ''
          ).trim();
          const audioMsg = msg.message.audioMessage || null;
          if (!body && !audioMsg) continue;

          let audioBuffer = null;
          let audioMimeType = '';
          if (!body && audioMsg) {
            try {
              audioBuffer = await downloadMediaMessage(
                msg,
                'buffer',
                {},
                { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
              );
              audioMimeType = audioMsg.mimetype || 'audio/ogg';
            } catch (dlErr) {
              console.error('[whatsapp-qr-audio-dl]', dlErr?.message || dlErr);
              continue;
            }
          }

          const customerPhone = remoteJid.split('@')[0];
          const customerName = msg.pushName || '';
          const replyPayload = await this.onIncomingText({
            workspaceId: id,
            customerPhone,
            customerName,
            body,
            audioBuffer,
            audioMimeType
          });
          if (replyPayload) {
            await this.sendReplyPayload(sock, remoteJid, replyPayload);
          }
        } catch (err) {
          console.error('[whatsapp-qr-msg]', err);
        }
      }
    });

    // Wait up to 12s for initial QR, pairing code, or open connection so first API response is immediately ready
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && record.status === 'connecting') {
      await new Promise(r => setTimeout(r, 250));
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
