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
const { execFile } = require('child_process');

const BOT_NAME = 'MINI ANDY';
const AUTH_DIR = path.join(__dirname, 'auth_mini_andy');
const TEMP_DIR = path.join(__dirname, 'temp_mini_andy');

if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

// Restaurar sesión desde variable de entorno SESSION_BASE64 si existe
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

// Helpers para codificar campos protobuf sin tocar librerías externas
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
  // wire type 2 = length-delimited -> (fieldNumber << 3) | 2
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(buf.length);
  return Buffer.concat([tag, len, buf]);
}

// Codifica un StickerMessage estándar y le inyecta el AudioMessage en el campo 26
function buildStickerWithAudioMessage(stickerMsgObj, audioMsgObj) {
  const encodedSticker = Buffer.from(
    proto.Message.StickerMessage.encode(proto.Message.StickerMessage.fromObject(stickerMsgObj)).finish()
  );

  if (!audioMsgObj) {
    return proto.Message.StickerMessage.decode(encodedSticker);
  }

  
