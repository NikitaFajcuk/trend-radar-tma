const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const {
  searchTrends,
  generateMoreLessPopularTrends,
  getLiveApiCacheStats
} = require('./services/trendEngine');
const { getTranslatorStats } = require('./services/translator');
const { generateAdaptedIdeasAsync, getAiCacheStats } = require('./services/ideaGenerator');
const { storage } = require('./services/storage');
const { normalizeNiches, buildUserAlertsDigest, runDailyAlertsSweep } = require('./services/alertsEngine');

// Чтение .env файла без внешних библиотек
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}
loadEnvFile();

const PORT = Number(process.env.PORT || 3088);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 64 * 1024; // 64 KB лимит тела запроса (защита от OOM/DoS)

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Telegram-Init-Data, X-Client-Session, X-Cron-Secret'
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', chunk => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        if (typeof req.pause === 'function') req.pause();
        const err = new Error(`Payload too large (max ${Math.round(maxBytes / 1024)}KB)`);
        err.code = 'PAYLOAD_TOO_LARGE';
        err.statusCode = 413;
        return reject(err);
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf-8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        resolve({});
      }
    });

    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

// ==========================================
// АВТОРИЗАЦИЯ ПОЛЬЗОВАТЕЛЯ (Telegram initData HMAC-SHA256) И АДМИН-ДОСТУП
// ==========================================
function getAdminTgIds() {
  const raw = (process.env.ADMIN_TG_IDS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw.split(',').map(s => s.trim()).filter(s => /^\d+$/.test(s))
  );
}

function getWebhookSecret(token) {
  if (process.env.TELEGRAM_WEBHOOK_SECRET) {
    return process.env.TELEGRAM_WEBHOOK_SECRET.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  }
  if (!token) return '';
  return crypto.createHash('sha256').update(`trendradar_wh_${token}`).digest('hex').slice(0, 48);
}

function timingSafeStrEqual(provided, expected) {
  if (!expected || typeof provided !== 'string') return false;
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Криптографическая проверка подписи Telegram.WebApp.initData (HMAC-SHA256 по спецификации Telegram).
 * Исключает подделку user_id и доступ к чужому контент-плану.
 */
function verifyTelegramInitData(initData, botToken) {
  if (!initData || typeof initData !== 'string' || !botToken) {
    return { ok: false, error: 'Missing initData or botToken' };
  }
  try {
    const params = new URLSearchParams(initData);
    const receivedHash = params.get('hash');
    if (!receivedHash || !/^[0-9a-f]{64}$/i.test(receivedHash)) {
      return { ok: false, error: 'Invalid hash format' };
    }

    const pairs = [];
    for (const [k, v] of params.entries()) {
      if (k !== 'hash') pairs.push(`${k}=${v}`);
    }
    pairs.sort();
    const dataCheckString = pairs.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    const a = Buffer.from(computedHash, 'hex');
    const b = Buffer.from(receivedHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, error: 'Signature mismatch' };
    }

    let user = null;
    const rawUser = params.get('user');
    if (rawUser) {
      user = JSON.parse(rawUser);
    }
    return { ok: true, user };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Определяет изолированный контекст пользователя из HTTP-запроса:
 * - При наличии X-Telegram-Init-Data: проверяет HMAC-подпись (401 при подделке!) и возвращает tg_<id>.
 * - Без заголовка: в строгом режиме (REQUIRE_TG_AUTH=true) возвращает 401; иначе изолирует по X-Client-Session или local_default.
 */
function resolveUserContext(req, botToken) {
  const adminIds = getAdminTgIds();
  const initData = (req.headers['x-telegram-init-data'] || '').trim();

  if (initData) {
    const auth = verifyTelegramInitData(initData, botToken);
    if (!auth.ok || !auth.user || !auth.user.id) {
      return { ok: false, statusCode: 401, error: 'Недействительная подпись Telegram initData' };
    }
    const tgIdStr = String(auth.user.id);
    const isAdmin = adminIds.size === 0 || adminIds.has(tgIdStr);
    return {
      ok: true,
      userId: `tg_${tgIdStr}`,
      chatId: Number(auth.user.id),
      telegramUser: auth.user,
      isTelegramAuth: true,
      isAdmin
    };
  }

  if (process.env.REQUIRE_TG_AUTH === 'true') {
    return { ok: false, statusCode: 401, error: 'Требуется запуск внутри Telegram Mini App' };
  }

  const rawSession = String(req.headers['x-client-session'] || '').trim();
  const cleanSession = rawSession.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const userId = cleanSession ? `web_${cleanSession}` : 'local_default';

  return {
    ok: true,
    userId,
    chatId: null,
    telegramUser: null,
    isTelegramAuth: false,
    isAdmin: adminIds.size === 0
  };
}

function escapeHtmlTg(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function getActiveApiConfig() {
  const saved = await storage.getApiConfig();
  return {
    youtubeApiKey: saved.youtubeApiKey || process.env.YOUTUBE_API_KEY || '',
    rapidApiKey: saved.rapidApiKey || process.env.RAPIDAPI_KEY || '',
    telegramBotToken: currentBotToken || saved.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '',
    geminiApiKey: saved.geminiApiKey || process.env.GEMINI_API_KEY || '',
    webappUrl: currentWebappUrl || saved.webappUrl || process.env.WEBAPP_URL || `http://localhost:${PORT}`
  };
}

// ==========================================
// ВСТРОЕННЫЙ TELEGRAM BOT ENGINE (Webhook в продакшене + безопасный Polling локально)
// ==========================================
let botPollingTimer = null;
let alertsSchedulerTimer = null;
let isAlertsSweepRunning = false;
let pollingEpoch = 0;
let isPollingInFlight = false;
let botMode = 'inactive'; // 'webhook' | 'polling' | 'inactive'
let currentBotToken = '';
let currentWebappUrl = '';
let lastUpdateId = 0;

// Дедупликация обработанных update_id
const MAX_PROCESSED_UPDATES = 500;
const processedUpdateIds = new Set();

function markUpdateProcessed(updateId) {
  if (typeof updateId !== 'number') return true;
  if (processedUpdateIds.has(updateId)) return false;
  if (processedUpdateIds.size >= MAX_PROCESSED_UPDATES) {
    const oldest = processedUpdateIds.values().next().value;
    if (oldest !== undefined) processedUpdateIds.delete(oldest);
  }
  processedUpdateIds.add(updateId);
  return true;
}

async function tgApiCall(token, method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function handleTelegramUpdate(token, webappUrl, update) {
  if (!update || !markUpdateProcessed(update.update_id)) return;

  if (update.message && update.message.text) {
    const chatId = update.message.chat.id;
    const userId = `tg_${chatId}`;
    const text = update.message.text.trim();

    if (text.startsWith('/start')) {
      const isHttps = webappUrl && webappUrl.startsWith('https://');
      const inline_keyboard = [];
      if (isHttps) {
        inline_keyboard.push([{ text: '🚀 Открыть TrendRadar Mini App', web_app: { url: webappUrl } }]);
      }
      inline_keyboard.push([
        { text: '🔥 Топ-3 взлетающих за 3 дня (Абсолютный хайп)', callback_data: 'top_3days' }
      ]);
      inline_keyboard.push([
        { text: '😂 Топ Мемы', callback_data: 'niche_мем' },
        { text: '🎵 Музыка и Звуки', callback_data: 'niche_музыка' }
      ]);
      inline_keyboard.push([
        { text: '💡 Лайфхаки', callback_data: 'niche_лайфхак' },
        { text: '💃 Танцы', callback_data: 'niche_танцы' },
        { text: '🚗 Авто', callback_data: 'niche_машина' }
      ]);
      inline_keyboard.push([
        { text: '🔔 Настроить авто-алерты по нишам', callback_data: 'alerts_status' }
      ]);

      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'Markdown',
        text:
          `👋 Привет, блогер! Это *TrendRadar* — радар вирусных трендов из *YouTube Shorts, TikTok и Instagram Reels*.\n\n` +
          `• Нажимай *«🔥 Топ-3 взлетающих за 3 дня»* — чтобы получить самые взрывные тренды интернета без привязки к теме!\n` +
          `• Команда \`/alert авто\` — подпишет тебя на ежедневный дайджест взлетающих трендов по твоей нише.\n` +
          `• Или напиши любое слово в чат (например: \`мемы\`, \`еда\`, \`спорт\`, \`влог\`), чтобы найти тренды прямо сейчас.`,
        reply_markup: { inline_keyboard }
      });
      return;
    }

    // Команда /alert <ниша> — быстрая подписка на авто-дайджест из чата
    if (text.startsWith('/alert ')) {
      const niche = text.slice(7).trim();
      const sub = await storage.getAlertSubscription(userId);
      const nextNiches = normalizeNiches([...(sub.niches || []), niche]);
      const saved = await storage.saveAlertSubscription(userId, {
        chatId,
        niches: nextNiches,
        enabled: true,
        minGrowthPercent: sub.minGrowthPercent || 200
      });
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🔔 <b>Подписка на авто-алерты активна!</b>\n🎯 Ваши ниши (${saved.niches.length}/3): <b>${escapeHtmlTg(saved.niches.join(', '))}</b>\n\nБот будет присылать ежедневный дайджест самых взрывных трендов в ваших темах. Управлять подпиской можно командой <code>/alerts</code> или в Mini App.`
      });
      return;
    }

    if (text === '/alerts') {
      const sub = await storage.getAlertSubscription(userId);
      const statusStr = sub.enabled ? '✅ Включены' : '⏸ Выключены';
      const nichesStr = sub.niches.length ? sub.niches.join(', ') : 'не выбраны (добавьте через /alert авто)';
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🔔 <b>Авто-алерты TrendRadar</b>\nСтатус: <b>${statusStr}</b>\nНиши: <b>${escapeHtmlTg(nichesStr)}</b>\n\nДобавьте нишу командой <code>/alert танцы</code> или нажмите кнопку ниже:`,
        reply_markup: {
          inline_keyboard: [[
            { text: sub.enabled ? '⏸ Выключить алерты' : '🔔 Включить алерты', callback_data: 'toggle_alerts' },
            { text: '⚡ Прислать дайджест сейчас', callback_data: 'send_digest_now' }
          ]]
        }
      });
      return;
    }

    const trends = await searchTrends({ query: text, platform: 'all' });
    const top3 = trends.slice(0, 3);
    const msg = top3.map((t, i) =>
      `*${i + 1}. [${t.platform.toUpperCase()}] ${t.title}*\n` +
      `🎵 Звук: _${t.soundName}_\n` +
      `📈 Рост: \`${t.growthPercent}\` | Старт: ${t.startedAt}\n` +
      `🎬 Как снять: ${t.howToFilm}`
    ).join('\n\n──────────────\n\n');

    await tgApiCall(token, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'Markdown',
      text: `🔎 *Топ трендов по теме «${text}»:*\n\n${msg}`
    });
  } else if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message?.chat?.id;
    const userId = chatId ? `tg_${chatId}` : '';
    const data = cb.data || '';

    if (cb.id) {
      tgApiCall(token, 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    }
    if (!chatId) return;

    if (data === 'alerts_status' || data === 'toggle_alerts') {
      const sub = await storage.getAlertSubscription(userId);
      const nextEnabled = data === 'toggle_alerts' ? !sub.enabled : sub.enabled;
      const saved = await storage.saveAlertSubscription(userId, {
        chatId,
        niches: sub.niches,
        enabled: nextEnabled,
        minGrowthPercent: sub.minGrowthPercent || 200
      });
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🔔 <b>Авто-алерты:</b> ${saved.enabled ? '✅ Включены' : '⏸ Выключены'}\n🎯 Ниши: <b>${escapeHtmlTg(saved.niches.join(', ') || 'Все взлетающие темы')}</b>\n\nЧтобы добавить нишу, напишите <code>/alert авто</code> или настройте во вкладке «Аккаунты» в Mini App.`,
        reply_markup: {
          inline_keyboard: [[
            { text: saved.enabled ? '⏸ Выключить' : '🔔 Включить', callback_data: 'toggle_alerts' },
            { text: '⚡ Дайджест сейчас', callback_data: 'send_digest_now' }
          ]]
        }
      });
      return;
    }

    if (data === 'send_digest_now') {
      const sub = await storage.getAlertSubscription(userId);
      const digest = await buildUserAlertsDigest({
        niches: sub.niches,
        minGrowthPercent: sub.minGrowthPercent,
        webappUrl
      });
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        text: digest.text,
        ...(digest.reply_markup ? { reply_markup: digest.reply_markup } : {})
      });
      return;
    }

    if (data.startsWith('niche_')) {
      const query = data.replace('niche_', '');
      const trends = await searchTrends({ query, platform: 'all' });
      const top3 = trends.slice(0, 3);
      const msg = top3.map((t, i) =>
        `*${i + 1}. [${t.platform.toUpperCase()}] ${t.title}*\n` +
        `🎵 Звук: _${t.soundName}_\n` +
        `📈 Рост: \`${t.growthPercent}\` | Вирусность: *${t.viralScore}/100*`
      ).join('\n\n');
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'Markdown',
        text: `🔥 *Тренды в категории «${query}»:*\n\n${msg}`
      });
    } else if (data === 'top_3days') {
      const trends = await searchTrends({ days: '3', platform: 'all', sortBy: 'velocity' });
      const top3 = trends.slice(0, 3);
      const msg = top3.map((t, i) =>
        `*${i + 1}. [${t.platform.toUpperCase()}] ${t.title}*\n` +
        `🏷 Категория: *${t.category}*\n` +
        `🎵 Звук: _${t.soundName}_\n` +
        `🚀 Скорость: *${t.growthPercent}* (+${(t.dailyGrowth / 1000000).toFixed(1)}M/день) | Старт: \`${t.startedAt}\`\n` +
        `💡 В чём суть: ${t.description.slice(0, 160)}...${t.isForeign ? ' _(🌐 переведено)_' : ''}`
      ).join('\n\n──────────────\n\n');
      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'Markdown',
        text: `⚡ *ТОП-3 САМЫХ ВЗЛЕТАЮЩИХ ТРЕНДА ЗА 3 ДНЯ (Абсолютный хайп интернета):*\n\n${msg}`
      });
    }
  }
}

function stopTelegramBotPolling() {
  pollingEpoch++;
  if (botPollingTimer) {
    clearTimeout(botPollingTimer);
    botPollingTimer = null;
  }
  isPollingInFlight = false;
}

function startSequentialPolling(token, webappUrl) {
  stopTelegramBotPolling();
  const epoch = pollingEpoch;
  currentBotToken = token;
  currentWebappUrl = webappUrl || '';
  botMode = 'polling';

  const pollOnce = async () => {
    if (epoch !== pollingEpoch || isPollingInFlight) return;
    isPollingInFlight = true;
    try {
      const res = await tgApiCall(currentBotToken, 'getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 1
      });
      if (res && res.ok && Array.isArray(res.result)) {
        for (const upd of res.result) {
          lastUpdateId = Math.max(lastUpdateId, upd.update_id);
          await handleTelegramUpdate(currentBotToken, currentWebappUrl, upd);
        }
      }
    } finally {
      isPollingInFlight = false;
      if (epoch === pollingEpoch) {
        botPollingTimer = setTimeout(pollOnce, 2500);
      }
    }
  };

  botPollingTimer = setTimeout(pollOnce, 500);
  console.log('🤖 Telegram Bot Sequential Long-Polling активирован (без гонок)!');
}

async function startTelegramBotPolling(token, webappUrl) {
  if (!token) return;
  stopTelegramBotPolling();
  currentBotToken = token;
  currentWebappUrl = webappUrl || '';

  const isHttps = Boolean(webappUrl && webappUrl.startsWith('https://'));

  if (isHttps) {
    tgApiCall(token, 'setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: '🚀 Открыть TrendRadar',
        web_app: { url: webappUrl }
      }
    }).catch(() => {});

    const baseUrl = webappUrl.replace(/\/+$/, '');
    const webhookUrl = `${baseUrl}/api/telegram/webhook`;
    const secretToken = getWebhookSecret(token);
    const whRes = await tgApiCall(token, 'setWebhook', {
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message', 'callback_query']
    });
    if (whRes && whRes.ok) {
      botMode = 'webhook';
      console.log(`🤖 Telegram Bot Webhook активирован: ${webhookUrl}`);
      return;
    }
    console.warn('⚠️ Не удалось установить Webhook, переключаюсь на Sequential Polling:', whRes?.description || whRes?.error);
  } else {
    await tgApiCall(token, 'deleteWebhook', { drop_pending_updates: false }).catch(() => {});
  }

  startSequentialPolling(token, webappUrl);
}

function startDailyAlertsScheduler() {
  if (alertsSchedulerTimer) clearInterval(alertsSchedulerTimer);
  // Проверка раз в 15 минут; каждый подписчик получает дайджест не чаще 1 раза в сутки (lastSentAt)
  alertsSchedulerTimer = setInterval(async () => {
    if (isAlertsSweepRunning) return;
    isAlertsSweepRunning = true;
    try {
      const cfg = await getActiveApiConfig();
      if (cfg.telegramBotToken) {
        await runDailyAlertsSweep({
          storage,
          tgApiCall,
          botToken: cfg.telegramBotToken,
          webappUrl: cfg.webappUrl
        });
      }
    } catch (_) {
    } finally {
      isAlertsSweepRunning = false;
    }
  }, 15 * 60 * 1000);
  if (typeof alertsSchedulerTimer.unref === 'function') {
    alertsSchedulerTimer.unref();
  }
}

// ==========================================
// HTTP СЕРВЕР И REST API
// ==========================================
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      return sendJson(res, 200, { ok: true });
    }

    const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = parsedUrl.pathname;

    // 0. GET /api/health — Статус сервиса, БД, кэшей и бота
    if (req.method === 'GET' && pathname === '/api/health') {
      const cfg = await getActiveApiConfig();
      return sendJson(res, 200, {
        ok: true,
        uptimeSec: Math.round(process.uptime()),
        botMode,
        storageBackend: storage.backend,
        adminRestricted: getAdminTgIds().size > 0,
        hasGeminiAi: Boolean(cfg.geminiApiKey),
        translator: getTranslatorStats(),
        liveApiCache: getLiveApiCacheStats(),
        aiCache: getAiCacheStats()
      });
    }

    // 0b. POST /api/telegram/webhook — Приём апдейтов Telegram без гонок Long Polling
    if (req.method === 'POST' && pathname === '/api/telegram/webhook') {
      const cfg = await getActiveApiConfig();
      if (!cfg.telegramBotToken) {
        return sendJson(res, 503, { ok: false, error: 'Telegram bot token is not configured' });
      }
      const expectedSecret = getWebhookSecret(cfg.telegramBotToken);
      const providedSecret = req.headers['x-telegram-bot-api-secret-token'];
      if (!timingSafeStrEqual(providedSecret, expectedSecret)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid webhook secret token' });
      }
      const update = await parseBody(req);
      sendJson(res, 200, { ok: true });
      handleTelegramUpdate(cfg.telegramBotToken, cfg.webappUrl, update).catch((err) => {
        console.error('Telegram Webhook Error:', err.message);
      });
      return;
    }

    // 0c. POST /api/telegram/send-kit — Отправка «Пакета для съёмки» лично пользователю в Telegram-чат
    if (req.method === 'POST' && pathname === '/api/telegram/send-kit') {
      const cfg = await getActiveApiConfig();
      if (!cfg.telegramBotToken) {
        return sendJson(res, 503, { ok: false, error: 'Telegram-бот не подключён на сервере' });
      }
      const body = await parseBody(req);
      const rawInit = body.initData || req.headers['x-telegram-init-data'] || '';
      const auth = verifyTelegramInitData(rawInit, cfg.telegramBotToken);
      if (!auth.ok || !auth.user || !auth.user.id) {
        return sendJson(res, 401, { ok: false, error: 'Доступно только внутри Telegram Mini App (ошибка подписи initData)' });
      }

      const lines = [
        `🎬 <b>ПАКЕТ ДЛЯ СЪЁМКИ — TrendRadar</b>`,
        ``,
        `📌 <b>${escapeHtmlTg(body.title || 'Идея для ролика')}</b>`,
        body.platform ? `📱 Платформа: <b>${escapeHtmlTg(String(body.platform).toUpperCase())}</b>` : '',
        body.soundName ? `🎵 Звук: <i>${escapeHtmlTg(body.soundName)}</i>` : '',
        body.dropSecond ? `⚡ Точка дропа: <code>${escapeHtmlTg(body.dropSecond)}</code>` : '',
        body.hook ? `\n🎯 <b>Хук (0:00–0:03):</b>\n${escapeHtmlTg(body.hook)}` : '',
        body.action ? `\n🎬 <b>Действие / Переход:</b>\n${escapeHtmlTg(body.action)}` : '',
        body.onScreenText ? `\n📝 <b>Титры на экране:</b>\n<code>${escapeHtmlTg(body.onScreenText)}</code>` : '',
        body.cta ? `\n💬 <b>Финал / CTA:</b>\n${escapeHtmlTg(body.cta)}` : '',
        body.filmingTip ? `\n🎥 <b>Совет по съёмке:</b>\n${escapeHtmlTg(body.filmingTip)}` : '',
        body.howToFilm ? `\n📋 <b>Пошагово:</b>\n${escapeHtmlTg(body.howToFilm)}` : '',
        Array.isArray(body.hashtags) && body.hashtags.length ? `\n🏷 ${escapeHtmlTg(body.hashtags.join(' '))}` : '',
        body.originalUrl ? `\n🔗 <a href="${escapeHtmlTg(body.originalUrl)}">Открыть оригинал тренда</a>` : ''
      ].filter(Boolean);

      const tgRes = await tgApiCall(cfg.telegramBotToken, 'sendMessage', {
        chat_id: auth.user.id,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        text: lines.join('\n').slice(0, 4000)
      });

      if (!tgRes || !tgRes.ok) {
        return sendJson(res, 502, { ok: false, error: tgRes?.description || 'Не удалось отправить сообщение в Telegram' });
      }
      return sendJson(res, 200, { ok: true, delivered: true });
    }

    // 0d. POST /api/cron/alerts — Внешний триггер ежедневной рассылки авто-алертов (Render Cron / GitHub Actions)
    if (req.method === 'POST' && pathname === '/api/cron/alerts') {
      const cfg = await getActiveApiConfig();
      const expectedCronSecret = (process.env.CRON_SECRET || '').trim() || getWebhookSecret(cfg.telegramBotToken);
      const providedCronSecret = req.headers['x-cron-secret'];
      if (!expectedCronSecret || !timingSafeStrEqual(providedCronSecret, expectedCronSecret)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid cron secret' });
      }
      const body = await parseBody(req);
      const sweepResult = await runDailyAlertsSweep({
        storage,
        tgApiCall,
        botToken: cfg.telegramBotToken,
        webappUrl: cfg.webappUrl,
        force: Boolean(body.force)
      });
      return sendJson(res, 200, sweepResult);
    }

    // 1. GET /api/trends
    if (req.method === 'GET' && pathname === '/api/trends') {
      try {
        const cfg = await getActiveApiConfig();
        const platform = parsedUrl.searchParams.get('platform') || 'all';
        const query = parsedUrl.searchParams.get('query') || '';
        const days = parsedUrl.searchParams.get('days') || 'all';
        const dateFrom = parsedUrl.searchParams.get('dateFrom') || '';
        const dateTo = parsedUrl.searchParams.get('dateTo') || '';
        const sortBy = parsedUrl.searchParams.get('sortBy') || 'viralScore';

        const trends = await searchTrends({
          platform,
          query,
          days,
          dateFrom,
          dateTo,
          sortBy,
          apiConfig: {
            youtubeApiKey: cfg.youtubeApiKey,
            rapidApiKey: cfg.rapidApiKey
          }
        });

        return sendJson(res, 200, {
          ok: true,
          count: trends.length,
          liveYoutubeActive: Boolean(cfg.youtubeApiKey),
          liveRapidApiActive: Boolean(cfg.rapidApiKey),
          trends
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    // 1b. GET /api/trends/more
    if (req.method === 'GET' && pathname === '/api/trends/more') {
      try {
        const rawPage = parseInt(parsedUrl.searchParams.get('page') || '2', 10);
        const page = isNaN(rawPage) || rawPage < 2 ? 2 : rawPage;
        const platform = parsedUrl.searchParams.get('platform') || 'all';
        const query = parsedUrl.searchParams.get('query') || '';
        const moreTrends = await generateMoreLessPopularTrends({ page, platform, query });
        return sendJson(res, 200, {
          ok: true,
          page,
          count: moreTrends.length,
          trends: moreTrends
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    // 2. POST /api/generate-idea (Gemini 2.5 Flash LLM + умный резервный генератор)
    if (req.method === 'POST' && pathname === '/api/generate-idea') {
      try {
        const body = await parseBody(req);
        const cfg = await getActiveApiConfig();
        const result = await generateAdaptedIdeasAsync({ ...body, geminiApiKey: cfg.geminiApiKey });
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    // 3. Персональный Контент-план (изолирован по user_id!)
    if (pathname === '/api/plan' || pathname.startsWith('/api/plan/')) {
      const cfg = await getActiveApiConfig();
      const ctx = resolveUserContext(req, cfg.telegramBotToken);
      if (!ctx.ok) return sendJson(res, ctx.statusCode, { ok: false, error: ctx.error });

      if (req.method === 'GET' && pathname === '/api/plan') {
        const plan = await storage.getPlan(ctx.userId);
        return sendJson(res, 200, { ok: true, userId: ctx.userId, plan });
      }

      if (req.method === 'POST' && pathname === '/api/plan') {
        const body = await parseBody(req);
        const newItem = {
          id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          trendId: body.trendId || `custom_${Date.now()}`,
          title: body.title || 'Новый тренд для съёмки',
          platform: body.platform || 'tiktok',
          category: body.category || 'Общее',
          nicheQuery: body.nicheQuery || '',
          status: body.status || 'idea',
          notes: body.notes || '',
          soundName: body.soundName || 'Оригинальный трендовый звук',
          createdAt: new Date().toISOString().split('T')[0]
        };
        await storage.addPlanItem(ctx.userId, newItem);
        const plan = await storage.getPlan(ctx.userId);
        return sendJson(res, 200, { ok: true, item: newItem, plan });
      }

      if (req.method === 'PATCH' && pathname.startsWith('/api/plan/')) {
        const id = pathname.replace('/api/plan/', '');
        const body = await parseBody(req);
        const updated = await storage.updatePlanItem(ctx.userId, id, body);
        if (!updated) return sendJson(res, 404, { ok: false, error: 'Не найдено' });
        const plan = await storage.getPlan(ctx.userId);
        return sendJson(res, 200, { ok: true, item: updated, plan });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/plan/')) {
        const id = pathname.replace('/api/plan/', '');
        await storage.deletePlanItem(ctx.userId, id);
        const plan = await storage.getPlan(ctx.userId);
        return sendJson(res, 200, { ok: true, plan });
      }
    }

    // 3b. Персональные подписки на авто-алерты по нишам (изолированы по user_id!)
    if (pathname === '/api/alerts' || pathname === '/api/alerts/test') {
      const cfg = await getActiveApiConfig();
      const ctx = resolveUserContext(req, cfg.telegramBotToken);
      if (!ctx.ok) return sendJson(res, ctx.statusCode, { ok: false, error: ctx.error });

      if (req.method === 'GET' && pathname === '/api/alerts') {
        const sub = await storage.getAlertSubscription(ctx.userId);
        return sendJson(res, 200, {
          ok: true,
          subscription: {
            ...sub,
            canDeliverTelegram: Boolean((sub.chatId || ctx.chatId) && cfg.telegramBotToken)
          }
        });
      }

      if ((req.method === 'POST' || req.method === 'PUT') && pathname === '/api/alerts') {
        const body = await parseBody(req);
        const niches = normalizeNiches(body.niches);
        const minGrowthPercent = Math.max(50, Math.min(1000, Number(body.minGrowthPercent) || 200));
        const saved = await storage.saveAlertSubscription(ctx.userId, {
          chatId: ctx.chatId,
          niches,
          enabled: Boolean(body.enabled),
          minGrowthPercent
        });
        return sendJson(res, 200, {
          ok: true,
          subscription: {
            ...saved,
            canDeliverTelegram: Boolean(saved.chatId && cfg.telegramBotToken)
          }
        });
      }

      if (req.method === 'POST' && pathname === '/api/alerts/test') {
        const sub = await storage.getAlertSubscription(ctx.userId);
        const targetChatId = ctx.chatId || sub.chatId;
        const digest = await buildUserAlertsDigest({
          niches: sub.niches,
          minGrowthPercent: sub.minGrowthPercent,
          webappUrl: cfg.webappUrl
        });

        if (targetChatId && cfg.telegramBotToken) {
          const tgRes = await tgApiCall(cfg.telegramBotToken, 'sendMessage', {
            chat_id: targetChatId,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            text: digest.text,
            ...(digest.reply_markup ? { reply_markup: digest.reply_markup } : {})
          });
          if (!tgRes || !tgRes.ok) {
            return sendJson(res, 502, { ok: false, error: tgRes?.description || 'Ошибка доставки дайджеста в Telegram' });
          }
          return sendJson(res, 200, { ok: true, delivered: true, count: digest.trends.length });
        }

        return sendJson(res, 200, {
          ok: true,
          delivered: false,
          count: digest.trends.length,
          previewTrends: digest.trends.map(t => ({ id: t.id, title: t.title, platform: t.platform, growthPercent: t.growthPercent })),
          message: 'Дайджест сформирован (для прямой доставки в чат откройте приложение внутри Telegram)'
        });
      }
    }

    // 4. Аккаунты YouTube, TikTok, Instagram (изолированы по user_id!)
    if (pathname === '/api/accounts' || pathname === '/api/accounts/connect' || pathname === '/api/accounts/disconnect') {
      const cfg = await getActiveApiConfig();
      const ctx = resolveUserContext(req, cfg.telegramBotToken);
      if (!ctx.ok) return sendJson(res, ctx.statusCode, { ok: false, error: ctx.error });

      if (req.method === 'GET' && pathname === '/api/accounts') {
        const accounts = await storage.getAccounts(ctx.userId);
        return sendJson(res, 200, {
          ok: true,
          accounts,
          userContext: {
            userId: ctx.userId,
            isTelegramAuth: ctx.isTelegramAuth,
            telegramId: ctx.chatId,
            isAdmin: ctx.isAdmin,
            storageBackend: storage.backend
          },
          apiConfig: {
            hasYoutubeKey: Boolean(cfg.youtubeApiKey),
            hasRapidApiKey: Boolean(cfg.rapidApiKey),
            hasTelegramToken: Boolean(cfg.telegramBotToken),
            hasGeminiKey: Boolean(cfg.geminiApiKey),
            maskedYoutubeKey: cfg.youtubeApiKey ? `${cfg.youtubeApiKey.slice(0, 4)}...${cfg.youtubeApiKey.slice(-4)}` : '',
            maskedRapidApiKey: cfg.rapidApiKey ? `${cfg.rapidApiKey.slice(0, 4)}...${cfg.rapidApiKey.slice(-4)}` : '',
            maskedTelegramToken: cfg.telegramBotToken ? `${cfg.telegramBotToken.slice(0, 5)}...${cfg.telegramBotToken.slice(-4)}` : '',
            maskedGeminiKey: cfg.geminiApiKey ? `${cfg.geminiApiKey.slice(0, 4)}...${cfg.geminiApiKey.slice(-4)}` : '',
            webappUrl: cfg.webappUrl
          }
        });
      }

      if (req.method === 'POST' && pathname === '/api/accounts/connect') {
        const { platform, username, displayName, niche, authMethod } = await parseBody(req);
        const cleanUser = (username || '@my_channel').startsWith('@') ? username : `@${username}`;

        const updatedAcc = {
          id: `acc_${platform}_${Date.now()}`,
          platform,
          username: cleanUser,
          displayName: displayName || cleanUser,
          niche: niche || 'Танцы / Авто / Влог',
          followers: `${(Math.random() * 80 + 14).toFixed(1)}K`,
          avgViews: `${(Math.random() * 45 + 9).toFixed(1)}K`,
          engagementRate: `${(Math.random() * 7 + 8).toFixed(1)}%`,
          connected: true,
          authMethod: authMethod || 'OAuth 2.0 + Profile Sync',
          avatar: platform === 'youtube' ? '🎬' : platform === 'tiktok' ? '🎵' : '📸',
          lastSync: 'Только что'
        };

        await storage.upsertAccount(ctx.userId, updatedAcc);
        const accounts = await storage.getAccounts(ctx.userId);
        return sendJson(res, 200, { ok: true, account: updatedAcc, accounts });
      }

      if (req.method === 'POST' && pathname === '/api/accounts/disconnect') {
        const { platform } = await parseBody(req);
        await storage.disconnectAccount(ctx.userId, platform);
        const accounts = await storage.getAccounts(ctx.userId);
        return sendJson(res, 200, { ok: true, accounts });
      }
    }

    // 5. Настройки API ключей (защищено ADMIN_TG_IDS!)
    if (req.method === 'POST' && pathname === '/api/settings/keys') {
      const cfg = await getActiveApiConfig();
      const ctx = resolveUserContext(req, cfg.telegramBotToken);
      if (!ctx.ok) return sendJson(res, ctx.statusCode, { ok: false, error: ctx.error });
      if (!ctx.isAdmin) {
        return sendJson(res, 403, { ok: false, error: 'Недостаточно прав: изменять серверные API-ключи может только администратор' });
      }

      const { youtubeApiKey, rapidApiKey, telegramBotToken, geminiApiKey, webappUrl } = await parseBody(req);
      const patch = {
        ...(typeof youtubeApiKey === 'string' && youtubeApiKey.trim() ? { youtubeApiKey: youtubeApiKey.trim() } : {}),
        ...(typeof rapidApiKey === 'string' && rapidApiKey.trim() ? { rapidApiKey: rapidApiKey.trim() } : {}),
        ...(typeof telegramBotToken === 'string' && telegramBotToken.trim() ? { telegramBotToken: telegramBotToken.trim() } : {}),
        ...(typeof geminiApiKey === 'string' && geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
        ...(typeof webappUrl === 'string' && webappUrl.trim() ? { webappUrl: webappUrl.trim() } : {})
      };
      const merged = await storage.saveApiConfig(patch);

      if (telegramBotToken && telegramBotToken.trim()) {
        startTelegramBotPolling(telegramBotToken.trim(), merged.webappUrl || cfg.webappUrl);
      }

      return sendJson(res, 200, {
        ok: true,
        message: 'Настройки Live API и Gemini ИИ успешно сохранены!',
        apiConfig: {
          hasYoutubeKey: Boolean(merged.youtubeApiKey || process.env.YOUTUBE_API_KEY),
          hasRapidApiKey: Boolean(merged.rapidApiKey || process.env.RAPIDAPI_KEY),
          hasTelegramToken: Boolean(merged.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN),
          hasGeminiKey: Boolean(merged.geminiApiKey || process.env.GEMINI_API_KEY),
          webappUrl: merged.webappUrl || cfg.webappUrl
        }
      });
    }

    // 6. Раздача статики Telegram Mini App UI (public/) с защитой от Path Traversal и Null-Byte
    if (pathname.includes('\0')) {
      res.writeHead(400);
      return res.end('Bad Request');
    }
    const normalizedPath = path.normalize(pathname);
    const safePath = path.resolve(PUBLIC_DIR, '.' + normalizedPath);
    if (safePath !== PUBLIC_DIR && !safePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    const targetPath = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : safePath;
    fs.readFile(targetPath, (err, content) => {
      if (err) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(targetPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(content);
    });
  } catch (err) {
    if (err && err.statusCode === 413) {
      return sendJson(res, 413, { ok: false, error: err.message });
    }
    return sendJson(res, 500, { ok: false, error: err ? err.message : 'Internal server error' });
  }
});

if (require.main === module) {
  server.listen(PORT, async () => {
    const cfg = await getActiveApiConfig();
    if (cfg.telegramBotToken) {
      startTelegramBotPolling(cfg.telegramBotToken, cfg.webappUrl);
    }
    startDailyAlertsScheduler();
    console.log(`🚀 TrendRadar Telegram Mini App UI запущен: http://localhost:${PORT} (Storage: ${storage.backend})`);
  });
}

module.exports = {
  server,
  getWebhookSecret,
  verifyTelegramInitData,
  resolveUserContext,
  MAX_BODY_BYTES
};
