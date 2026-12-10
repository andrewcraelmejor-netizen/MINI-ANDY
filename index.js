const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  proto,
} = require('@whiskeysockets/baileys');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFile } = require('child_process');

const BOT_NAME = 'MINI ANDY';
const AUTH_DIR = path.join(__dirname, 'auth_mini_andy');
const TEMP_DIR = path.join(__dirname, 'temp_mini_andy');

const MANUAL_AUDIO_URL = process.env.MANUAL_AUDIO_URL || '';
const MANUAL_CLIP_SECONDS = process.env.MANUAL_CLIP_SECONDS || '90';
const MANUAL_START_SECOND = process.env.MANUAL_START_SECOND || '0';

const MORENITA_IMAGE_CANDIDATES = [
  path.join(__dirname, '20260717_194218.jpg'),
  path.join(__dirname, 'media', '20260717_194218.jpg'),
];

const MANUAL_AUDIO_CANDIDATES = [
  path.join(__dirname, 'manual.ogg'),
  path.join(__dirname, 'manual.mp3'),
  path.join(__dirname, 'Anuel AA - El Manual (Audio Oficial).mp4'),
  path.join(__dirname, 'manual.mp4'),
  path.join(__dirname, 'media', 'manual.ogg'),
  path.join(__dirname, 'media', 'manual.mp3'),
  path.join(__dirname, 'media', 'Anuel AA - El Manual (Audio Oficial).mp4'),
  path.join(__dirname, 'media', 'manual.mp4'),
];

if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

if (process.env.SESSION_BASE64 && fs.readdirSync(AUTH_DIR).length === 0) {
  try {
    const raw = Buffer.from(process.env.SESSION_BASE64, 'base64').toString('utf8');
    const filesMap = JSON.parse(raw);
    for (const [fileName, contentB64] of Object.entries(filesMap)) {
      fs.writeFileSync(path.join(AUTH_DIR, fileName), Buffer.from(contentB64, 'base64'));
    }
    console.log(`[${BOT_NAME}] Sesión restaurada desde SESSION_BASE64.`);
  } catch (e) {
    console.error(`[${BOT_NAME}] No se pudo restaurar SESSION_BASE64:`, e.message);
  }
}

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`${BOT_NAME} en línea`);
}).listen(process.env.PORT || 3000);

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

function findMorenitaImageFile() {
  for (const candidate of MORENITA_IMAGE_CANDIDATES) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).size > 200) {
      return candidate;
    }
  }
  const targetLower = '20260717_194218.jpg';
  for (const dir of [__dirname, path.join(__dirname, 'media')]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.toLowerCase() === targetLower) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isFile() && fs.statSync(full).size > 200) return full;
      }
    }
  }
  return null;
}

function downloadFileToTemp(url, destPath, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https://') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        redirectsLeft > 0
      ) {
        const nextUrl = new URL(res.headers.location, url).toString();
        res.resume();
        return resolve(downloadFileToTemp(nextUrl, destPath, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const fileStream = fs.createWriteStream(destPath);
      res.pipe(fileStream);
      fileStream.on('finish', () => {
        fileStream.close();
        resolve(destPath);
      });
      fileStream.on('error', (err) => {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        reject(err);
      });
    });
    req.on('error', reject);
    req.setTimeout(20000, () => {
      req.destroy(new Error('Tiempo de espera agotado descargando audio'));
    });
  });
}

function findManualByKeywordInDir(dirPath) {
  if (!fs.existsSync(dirPath)) return null;
  const entries = fs.readdirSync(dirPath);
  const oggMatch = entries.find((name) => {
    const lower = name.toLowerCase();
    return lower.includes('manual') && lower.endsWith('.ogg');
  });
  if (oggMatch) {
    const full = path.join(dirPath, oggMatch);
    if (fs.statSync(full).isFile() && fs.statSync(full).size > 200) return full;
  }

  for (const name of entries) {
    const lower = name.toLowerCase();
    const isAudioOrVideo = lower.endsWith('.mp3') || lower.endsWith('.mp4');
    if (lower.includes('manual') && isAudioOrVideo) {
      const full = path.join(dirPath, name);
      if (fs.statSync(full).isFile() && fs.statSync(full).size > 200) {
        return full;
      }
    }
  }
  return null;
}

async function resolveManualAudioSource(tempId) {
  for (const candidate of MANUAL_AUDIO_CANDIDATES) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).size > 200) {
      return { filePath: candidate, cleanupPath: null };
    }
  }

  const rootMatch = findManualByKeywordInDir(__dirname);
  if (rootMatch) {
    return { filePath: rootMatch, cleanupPath: null };
  }

  const mediaMatch = findManualByKeywordInDir(path.join(__dirname, 'media'));
  if (mediaMatch) {
    return { filePath: mediaMatch, cleanupPath: null };
  }

  if (MANUAL_AUDIO_URL && MANUAL_AUDIO_URL.trim()) {
    const dlPath = path.join(TEMP_DIR, `manual_dl_${tempId}.bin`);
    await downloadFileToTemp(MANUAL_AUDIO_URL.trim(), dlPath);
    if (fs.existsSync(dlPath) && fs.statSync(dlPath).size > 200) {
      return { filePath: dlPath, cleanupPath: dlPath };
    }
  }

  return null;
}

function encodeVarint(value) {
  let v = BigInt(value);
  const bytes = [];
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Buffer.from(bytes);
}

function encodeFieldBytes(fieldNumber, dataBuffer) {
  const buf = Buffer.isBuffer(dataBuffer) ? dataBuffer : Buffer.from(dataBuffer);
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(buf.length);
  return Buffer.concat([tag, len, buf]);
}

function buildStickerWithAudioMessage(stickerMsgObj, audioMsgObj) {
  const cleanStickerObj = { ...stickerMsgObj };
  delete cleanStickerObj[26];

  const encodedSticker = Buffer.from(
    proto.Message.StickerMessage.encode(
      proto.Message.StickerMessage.fromObject(cleanStickerObj)
    ).finish()
  );

  if (!audioMsgObj) {
    return proto.Message.StickerMessage.decode(encodedSticker);
  }

  const normalizedAudio = {
    ...audioMsgObj,
    mimetype: audioMsgObj.mimetype || 'audio/ogg; codecs=opus',
    ptt: Boolean(audioMsgObj.ptt),
  };

  const encodedAudio = Buffer.from(
    proto.Message.AudioMessage.encode(
      proto.Message.AudioMessage.fromObject(normalizedAudio)
    ).finish()
  );

  const combinedBytes = Buffer.concat([encodedSticker, encodeFieldBytes(26, encodedAudio)]);
  return proto.Message.StickerMessage.decode(combinedBytes);
}

let activeSock = null;
let isConnected = false;
let isStarting = false;
let manuallyLoggedOut = false;
let lastOpenAt = Date.now();
let pairingAttempted = false;
let reconnectTimer = null;

function scheduleReconnect(delayMs, reasonLabel = 'reconexión') {
  if (manuallyLoggedOut) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  console.log(`[${BOT_NAME}] Programando ${reasonLabel} en ${Math.round(delayMs / 1000)}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startMiniAndy();
  }, delayMs);
}

function destroyCurrentSocket() {
  if (!activeSock) return;
  try {
    activeSock.ev.removeAllListeners();
    if (typeof activeSock.ws?.close === 'function') {
      activeSock.ws.close();
    }
  } catch (_) {}
  activeSock = null;
  isConnected = false;
}

async function startMiniAndy() {
  if (manuallyLoggedOut || isStarting) return;
  isStarting = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  destroyCurrentSocket();

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: ['Mac OS', 'Chrome', '124.0.0'],
      printQRInTerminal: false,
      keepAliveIntervalMs: 20000,
    });

    activeSock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      if (activeSock !== sock) return;
      const { connection, lastDisconnect } = update;

      if (connection === 'open') {
        isConnected = true;
        lastOpenAt = Date.now();
        pairingAttempted = false;
        console.log(`\n========================================`);
        console.log(`[${BOT_NAME}] ¡CONECTADO Y LISTO EN WHATSAPP!`);
        console.log(`========================================\n`);

        try {
          const files = fs.readdirSync(AUTH_DIR);
          const dump = {};
          for (const f of files) {
            const full = path.join(AUTH_DIR, f);
            if (fs.statSync(full).isFile()) {
              dump[f] = fs.readFileSync(full).toString('base64');
            }
          }
          const b64 = Buffer.from(JSON.stringify(dump)).toString('base64');
          console.log(`[${BOT_NAME}] Guarda esto en SESSION_BASE64 si usas hosting efímero:`);
          console.log(b64.slice(0, 120) + '... (total ' + b64.length + ' chars)');
        } catch (_) {}
      }

      if (connection === 'connecting' && !state.creds.registered && !pairingAttempted) {
        const phoneNumber = (process.env.NUMERO_BOT || '').replace(/[^0-9]/g, '');
        if (!phoneNumber) {
          console.log(`[${BOT_NAME}] Configura NUMERO_BOT con código de país (ej: 573001234567).`);
          return;
        }
        pairingAttempted = true;
        setTimeout(async () => {
          if (activeSock !== sock || isConnected) return;
          try {
            const code = await sock.requestPairingCode(phoneNumber);
            console.log(`\n========================================`);
            console.log(`[${BOT_NAME}] CODIGO DE VINCULACION: ${code}`);
            console.log(`========================================\n`);
          } catch (err) {
            console.error(`[${BOT_NAME}] Error al solicitar pairing code:`, err.message);
          }
        }, 4000);
      }

      if (connection === 'close') {
        isConnected = false;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        console.log(`[${BOT_NAME}] Conexión cerrada. Código: ${statusCode || 'desconocido'}`);

        if (loggedOut) {
          manuallyLoggedOut = true;
          console.log(`[${BOT_NAME}] Sesión cerrada desde WhatsApp. Detenido hasta que vuelvas a vincular.`);
          return;
        }

        const delay = statusCode === 405 ? 20000 : 5000;
        scheduleReconnect(delay, 'reconexión tras cierre');
      }
    });

    const sentBotIds = new Set();

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      const msg = messages[0];
      if (!msg.message) return;

      if (msg.key.id && sentBotIds.has(msg.key.id)) return;

      const chatId = msg.key.remoteJid;
      const m = msg.message;
      const unwrapped =
        m.ephemeralMessage?.message ||
        m.viewOnceMessage?.message ||
        m.viewOnceMessageV2?.message ||
        m;

      const text =
        unwrapped.conversation ||
        unwrapped.extendedTextMessage?.text ||
        unwrapped.videoMessage?.caption ||
        '';

      const cmd = text.trim().toLowerCase();

      async function sendBotReply(content, options = {}) {
        const sent = await sock.sendMessage(chatId, content, { quoted: msg, ...options });
        if (sent?.key?.id) {
          sentBotIds.add(sent.key.id);
          setTimeout(() => sentBotIds.delete(sent.key.id), 60000);
        }
        return sent;
      }

      if (cmd === '!menu' || cmd === '!miniandy') {
        await sendBotReply({
          text:
            `MINI ANDY ACTIVO Y FUNCIONAL PARA EDILMA 💖\n` +
            `• Responde o envía un video corto con *!sa* o *!sticker* para crear un sticker con sonido.\n` +
            `• Escribe *!morenita* para ver su detalle especial.`,
        });
        return;
      }

      if (cmd === '!morenita') {
        const cartaAmor =
          `Hola mi morenita hermosa, ¿qué tal estás? Increíble lo que uno puede hacer cuando está desocupado, ¿no? Jajajaja.\n\n` +
          `Creé este comando porque quería recordarte que eres la mujer más increíble del mundo 🌎. Me llena de orgullo ver todo lo que estás haciendo, cómo te esfuerzas estudiando y sacando adelante a Yandel con tanta fortaleza. De verdad admiro muchísimo la mamá y la mujer que eres.\n\n` +
          `También quería decirte, de todo corazón, que voy a hacer lo imposible para que te sientas cómoda, tranquila y feliz en nuestra relación. Voy a seguir trabajando duro cada día para salir adelante, mejorar en lo que haga falta y construir un buen futuro para los dos.\n\n` +
          `Te amo mucho, mi morenita 💖`;

        const imageFile = findMorenitaImageFile();
        if (imageFile) {
          await sendBotReply({
            image: fs.readFileSync(imageFile),
          });
        } else {
          await sendBotReply({
            text: `_(Sube la foto *20260717_194218.jpg* a la raíz del repositorio para que aparezca primero en *!morenita*.)_`,
          });
        }

        const tempId = `${Date.now()}`;
        const tempOgg = path.join(TEMP_DIR, `manual_${tempId}.ogg`);
        let cleanupPath = null;

        try {
          const source = await resolveManualAudioSource(tempId);
          if (source) {
            cleanupPath = source.cleanupPath;
            const ffmpegArgs = ['-y'];
            if (MANUAL_START_SECOND && Number(MANUAL_START_SECOND) > 0) {
              ffmpegArgs.push('-ss', String(Number(MANUAL_START_SECOND)));
            }
            ffmpegArgs.push('-i', source.filePath);
            if (MANUAL_CLIP_SECONDS && Number(MANUAL_CLIP_SECONDS) > 0) {
              ffmpegArgs.push('-t', String(Number(MANUAL_CLIP_SECONDS)));
            }
            ffmpegArgs.push(
              '-vn',
              '-c:a',
              'libopus',
              '-ar',
              '48000',
              '-ac',
              '1',
              '-b:a',
              '48k',
              '-application',
              'audio',
              tempOgg
            );

            await runFfmpeg(ffmpegArgs);
            const audioBuffer = fs.readFileSync(tempOgg);
            await sendBotReply({
              audio: audioBuffer,
              mimetype: 'audio/ogg; codecs=opus',
              ptt: false,
            });
          } else {
            await sendBotReply({
              text: `_(Sube *Anuel AA - El Manual (Audio Oficial).mp4* o *manual.ogg* al repo para enviar el pedazo de la canción.)_`,
            });
          }
        } catch (err) {
          console.error(`[${BOT_NAME}] Error enviando audio Manual:`, err.message);
          await sendBotReply({
            text: `_(No pude convertir el pedazo de *Manual — Anuel AA* en este intento.)_`,
          });
        } finally {
          for (const f of [tempOgg, cleanupPath]) {
            if (f && fs.existsSync(f)) fs.unlinkSync(f);
          }
        }

        await sendBotReply({ text: cartaAmor });
        return;
      }

      if (cmd === '!sa' || cmd === '!sticker') {
        const videoMsg =
          unwrapped.videoMessage ||
          unwrapped.extendedTextMessage?.contextInfo?.quotedMessage?.videoMessage ||
          unwrapped.extendedTextMessage?.contextInfo?.quotedMessage?.ephemeralMessage?.message?.videoMessage;

        if (!videoMsg) {
          await sendBotReply({
            text: `*[${BOT_NAME}]* Envía o responde a un video con *!sa*.`,
          });
          return;
        }

        const id = `${Date.now()}`;
        const inputPath = path.join(TEMP_DIR, `${id}.mp4`);
        const webpPath = path.join(TEMP_DIR, `${id}.webp`);
        const oggPath = path.join(TEMP_DIR, `${id}.ogg`);
        let audioSeconds = 0;

        try {
          const stream = await downloadContentFromMessage(videoMsg, 'video');
          const chunks = [];
          for await (const chunk of stream) chunks.push(chunk);
          fs.writeFileSync(inputPath, Buffer.concat(chunks));

          await runFfmpeg([
            '-y',
            '-i',
            inputPath,
            '-t',
            '5',
            '-vf',
            'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=15',
            '-loop',
            '0',
            '-preset',
            'default',
            '-an',
            webpPath,
          ]);

          try {
            await runFfmpeg([
              '-y',
              '-i',
              inputPath,
              '-t',
              '5',
              '-vn',
              '-c:a',
              'libopus',
              '-ar',
              '48000',
              '-ac',
              '1',
              '-b:a',
              '64k',
              '-application',
              'audio',
              oggPath,
            ]);
            if (fs.existsSync(oggPath) && fs.statSync(oggPath).size > 200) {
              audioSeconds = Math.min(5, Math.max(1, Math.round(videoMsg.seconds || 5)));
            }
          } catch (_) {
            audioSeconds = 0;
          }

          const stickerBuffer = fs.readFileSync(webpPath);
          const stickerMedia = await prepareWAMessageMedia(
            { sticker: stickerBuffer },
            { upload: sock.waUploadToServer }
          );

          let audioMessageObj = null;
          if (audioSeconds > 0) {
            const audioBuffer = fs.readFileSync(oggPath);
            const audioMedia = await prepareWAMessageMedia(
              {
                audio: audioBuffer,
                mimetype: 'audio/ogg; codecs=opus',
                ptt: false,
                seconds: audioSeconds,
              },
              { upload: sock.waUploadToServer }
            );
            if (audioMedia.audioMessage) {
              audioMessageObj = {
                ...audioMedia.audioMessage,
                mimetype: 'audio/ogg; codecs=opus',
                ptt: false,
                seconds: audioMedia.audioMessage.seconds || audioSeconds,
              };
            }
          }

          const stickerMessage = buildStickerWithAudioMessage(
            stickerMedia.stickerMessage,
            audioMessageObj
          );

          const waMsg = generateWAMessageFromContent(
            chatId,
            { stickerMessage },
            { userJid: sock.user?.id || chatId, quoted: msg }
          );

          await sock.relayMessage(chatId, waMsg.message, { messageId: waMsg.key.id });
          if (waMsg.key?.id) {
            sentBotIds.add(waMsg.key.id);
            setTimeout(() => sentBotIds.delete(waMsg.key.id), 60000);
          }
        } catch (err) {
          console.error(`[${BOT_NAME}] Error convirtiendo sticker:`, err.message);
          await sendBotReply({
            text: `*[${BOT_NAME}]* No pude convertir el video. Asegúrate de que sea corto (hasta 5s).`,
          });
        } finally {
          for (const f of [inputPath, webpPath, oggPath]) {
            if (fs.existsSync(f)) fs.unlinkSync(f);
          }
        }
      }
    });
  } catch (err) {
    console.error(`[${BOT_NAME}] Error iniciando socket:`, err.message);
    isConnected = false;
    scheduleReconnect(8000, 'reintento tras error de inicio');
  } finally {
    isStarting = false;
  }
}

setInterval(() => {
  if (manuallyLoggedOut || isStarting) return;
  const socketReady = Boolean(activeSock?.user) && isConnected;
  const idleTooLong = !socketReady && Date.now() - lastOpenAt > 45000 && !reconnectTimer;
  if (idleTooLong) {
    console.log(`[${BOT_NAME}] Vigilante detectó conexión inactiva; forzando reconexión...`);
    startMiniAndy();
  }
}, 20000);

process.on('unhandledRejection', (err) => {
  console.error(`[${BOT_NAME}] Promesa rechazada:`, err?.message || err);
});

process.on('uncaughtException', (err) => {
  console.error(`[${BOT_NAME}] Excepción no controlada:`, err?.message || err);
  if (!manuallyLoggedOut) {
    isConnected = false;
    scheduleReconnect(5000, 'recuperación tras excepción');
  }
});

startMiniAndy();
