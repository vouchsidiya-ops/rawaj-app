import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

const AUTH_ROOT = process.env.WA_QR_AUTH_DIR || '/tmp/rawaj-wa-qr';
const silentLogger = pino({ level: 'silent' });

function safeWsId(workspaceId) {
  const clean = String(workspaceId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean.length < 4) throw new Error('Invalid workspace_id');
  return clean;
}

export class WhatsAppQRManager {
  constructor(onIncomingText) {
    this.onIncomingText = onIncomingText;
    this.sessions = new Map();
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

  async startSession(workspaceId, { pairingPhone = '' } = {}) {
    const id = safeWsId(workspaceId);
    const existing = this.sessions.get(id);
    if (existing && (existing.status === 'connected' || (existing.status === 'qr' && !pairingPhone))) {
      return this.getStatus(id);
    }

    // Close stale socket if re-initializing
    if (existing?.sock) {
      try { existing.sock.end(undefined); } catch {}
    }

    const authDir = path.join(AUTH_ROOT, id);
    await fs.mkdir(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest?.version;
    } catch {}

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
      browser: ['رَواج للأعمال', 'Chrome', '24.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      printQRInTerminal: false
    });
    record.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    // Optional 8-digit pairing code (for linking on a single phone without camera)
    const cleanPairPhone = String(pairingPhone || '').replace(/\D/g, '');
    if (cleanPairPhone && !state.creds?.registered) {
      setTimeout(async () => {
        try {
          if (this.sessions.get(id) !== record || record.status === 'connected') return;
          const code = await sock.requestPairingCode(cleanPairPhone);
          record.pairingCode = String(code || '').replace(/^(.{4})(.{4})$/, '$1-$2');
          record.status = 'qr';
        } catch (err) {
          record.error = err?.message || 'تعذر توليد كود الربط بالهاتف';
        }
      }, 2000);
    }

    sock.ev.on('connection.update', async update => {
      if (this.sessions.get(id) !== record) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr && !cleanPairPhone) {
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

      if (connection === 'open') {
        record.status = 'connected';
        record.qrDataUrl = null;
        record.pairingCode = null;
        record.error = '';
        record.phone = String(sock.user?.id || '').split(':')[0].split('@')[0];
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        if (loggedOut) {
          record.status = 'idle';
          record.qrDataUrl = null;
          record.pairingCode = null;
          record.phone = '';
          await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
        } else if (record.status === 'connected') {
          // Transient drop: reconnect automatically
          setTimeout(() => this.startSession(id).catch(() => {}), 3000);
        } else {
          record.status = 'error';
          record.error = 'انتهت مهلة الجلسة، اضغط «إنشاء رمز QR جديد» للمحاولة مجددًا.';
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' || !Array.isArray(messages)) return;
      for (const msg of messages) {
        try {
          if (!msg?.message || msg.key?.fromMe) continue;
          const remoteJid = String(msg.key?.remoteJid || '');
          if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
            continue;
          }
          const body = (
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            ''
          ).trim();
          if (!body) continue;

          const customerPhone = remoteJid.split('@')[0];
          const customerName = msg.pushName || '';
          const replyText = await this.onIncomingText({
            workspaceId: id,
            customerPhone,
            customerName,
            body
          });
          if (replyText) {
            await sock.sendMessage(remoteJid, { text: String(replyText).slice(0, 4096) });
          }
        } catch (err) {
          console.error('[whatsapp-qr-msg]', err);
        }
      }
    });

    // Wait briefly (up to 5s) for initial QR, pairing code, or connection so first API call returns immediately when ready
    const deadline = Date.now() + 5000;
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
    await fs.rm(path.join(AUTH_ROOT, id), { recursive: true, force: true }).catch(() => {});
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
