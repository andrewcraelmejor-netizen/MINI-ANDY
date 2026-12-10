  // IDs de mensajes enviados por el propio bot para evitar bucles
  const sentBotIds = new Set();

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message) return;

    // Ignorar únicamente mensajes que el bot mismo envió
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
        text: `*${BOT_NAME}* listo.\n• Responde o envía un video corto con *!sa* o *!sticker* para crear un sticker.`,
      });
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

        const stickerBuffer = fs.readFileSync(webpPath);
        await sendBotReply({ sticker: stickerBuffer });
      } catch (err) {
        console.error(`[${BOT_NAME}] Error convirtiendo sticker:`, err.message);
        await sendBotReply({
          text: `*[${BOT_NAME}]* No pude convertir el video. Asegúrate de que sea corto (hasta 5s).`,
        });
      } finally {
        for (const f of [inputPath, webpPath]) {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        }
      }
    }
  });
