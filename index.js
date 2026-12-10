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
        if (fs.statSync(full).isFile() && fs
