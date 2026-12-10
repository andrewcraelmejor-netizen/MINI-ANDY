# MINI-ANDY
BOT
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { exec } = require('child_process');

const BOT_NAME = 'MINI ANDY';
const TEMP_DIR = path.join(__dirname, 'temp_mini_andy');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(`${BOT_NAME} activo`);
}).listen(process.env.PORT || 3000);

function runCmd(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

let pairingRequested = false;

async function startMiniAndy() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_mini_andy');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      pairingRequested = false;
      console.log(`[${BOT_NAME}] ¡Conectado y listo en WhatsApp!`);
    } else if (connection === 'connecting' && !sock.authState.creds.registered && !pairingRequested) {
      const phoneNumber = (process.env.NUMERO_BOT || '').replace(/[^0-9]/g, '');
      if (!phoneNumber) {
        console.log(`[${BOT_NAME}] Falta configurar NUMERO_BOT en Render (ej: 573001234567)`);
        return;
      }
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phoneNumber);
          console.log(`\n========================================`);
          console.log(`[${BOT_NAME}] TU CODIGO DE VINCULACION: ${code}`);
          console.log(`========================================\n`);
        } catch (err) {
          pairingRequested = false;
          console.error(`[${BOT_NAME}] Error pidiendo código:`, err.message);
        }
      }, 3000);
    } else if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      console.log(`[${BOT_NAME}] Desconectado (${code}). Reconectando: ${shouldReconnect}`);
      if (shouldReconnect) {
        setTimeout(() => startMiniAndy(), 5000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const chatId = msg.key.remoteJid;
    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      msg.message.videoMessage?.caption ||
      '';

    const cmd = text.trim().toLowerCase();

    if (cmd === '!menu' || cmd === '!miniandy') {
      await sock.sendMessage(
        chatId,
        {
          text: `*${BOT_NAME}* activo.\nEnvía o responde a un video corto con *!sa* o *!sticker* para convertirlo.`,
        },
        { quoted: msg }
      );
      return;
    }

    if (cmd === '!sa' || cmd === '!sticker') {
      const videoMsg =
        msg.message.videoMessage ||
        msg.message.extendedTextMessage?.contextInfo?.quotedMessage?.videoMessage;

      if (!videoMsg) {
        await sock.sendMessage(
          chatId,
          { text: `*[${BOT_NAME}]* Envía o responde a un video con *!sa*.` },
          { quoted: msg }
        );
        return;
      }

      const id = `${Date.now()}`;
      const inputPath = path.join(TEMP_DIR, `${id}.mp4`);
      const webpPath = path.join(TEMP_DIR, `${id}.webp`);

      try {
        const stream = await downloadContentFromMessage(videoMsg, 'video');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        fs.writeFileSync(inputPath, Buffer.concat(chunks));

        await runCmd(
          `ffmpeg -y -i "${inputPath}" -t 5 -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=15" -loop 0 -preset default -an "${webpPath}"`
        );

        const stickerBuffer = fs.readFileSync(webpPath);
        await sock.sendMessage(chatId, { sticker: stickerBuffer }, { quoted: msg });
      } catch (err) {
        console.error(`[${BOT_NAME}] Error:`, err.message);
        await sock.sendMessage(
          chatId,
          { text: `*[${BOT_NAME}]* Error al procesar el video (revisa que FFmpeg esté disponible).` },
          { quoted: msg }
        );
      } finally {
        for (const f of [inputPath, webpPath]) {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        }
      }
    }
  });
}

startMiniAndy();
