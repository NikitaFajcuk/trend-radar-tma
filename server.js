const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { searchTrends, generateMoreLessPopularTrends } = require('./services/trendEngine');
const { generateAdaptedIdeas } = require('./services/ideaGenerator');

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
const STORE_PATH = path.join(__dirname, 'data', 'store.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
  } catch (_) {
    return { accounts: [], plan: [], apiConfig: {} };
  }
}

function writeStore(data) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        resolve({});
      }
    });
  });
}

// ==========================================
// ВСТРОЕННЫЙ TELEGRAM BOT ENGINE (Long Polling через Telegram Bot API)
// ==========================================
let botPollingTimer = null;
let currentBotToken = '';
let lastUpdateId = 0;

async function tgApiCall(token, method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function handleTelegramUpdate(token, webappUrl, update) {
  if (update.message && update.message.text) {
    const chatId = update.message.chat.id;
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

      await tgApiCall(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'Markdown',
        text:
          `👋 Привет, блогер! Это *TrendRadar* — радар вирусных трендов из *YouTube Shorts, TikTok и Instagram Reels*.\n\n` +
          `• Нажимай *«🔥 Топ-3 взлетающих за 3 дня»* — чтобы получить самые взрывные тренды интернета без привязки к теме!\n` +
          `• Или напиши любое слово в чат (например: \`мемы\`, \`еда\`, \`спорт\`, \`влог\`), чтобы найти тренды по нише.\n\n` +
          `Также ты можешь открыть полноценное UI-приложение кнопкой ниже!`,
        reply_markup: { inline_keyboard }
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
    const chatId = cb.message.chat.id;
    const data = cb.data || '';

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
      // Ищем топ взлетающих за 3 дня по скорости роста (velocity) ВНЕ ЗАВИСИМОСТИ от темы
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

function startTelegramBotPolling(token, webappUrl) {
  if (!token) return;
  if (botPollingTimer) clearInterval(botPollingTimer);
  currentBotToken = token;

  // Автоматически устанавливаем кнопку запуска Mini App (Menu Button) в Telegram-боте
  if (webappUrl && webappUrl.startsWith('https://')) {
    tgApiCall(token, 'setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: '🚀 Открыть TrendRadar',
        web_app: { url: webappUrl }
      }
    });
  }

  botPollingTimer = setInterval(async () => {
    const res = await tgApiCall(currentBotToken, 'getUpdates', {
      offset: lastUpdateId + 1,
      timeout: 1
    });
    if (res && res.ok && Array.isArray(res.result)) {
      for (const upd of res.result) {
        lastUpdateId = upd.update_id;
        await handleTelegramUpdate(currentBotToken, webappUrl, upd);
      }
    }
  }, 2500);
  console.log('🤖 Telegram Bot Long-Polling активирован!');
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
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = parsedUrl.pathname;

  // 1. GET /api/trends
  if (req.method === 'GET' && pathname === '/api/trends') {
    try {
      const store = readStore();
      const apiConfig = {
        youtubeApiKey: store.apiConfig?.youtubeApiKey || process.env.YOUTUBE_API_KEY || '',
        rapidApiKey: store.apiConfig?.rapidApiKey || process.env.RAPIDAPI_KEY || ''
      };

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
        apiConfig
      });

      return sendJson(res, 200, {
        ok: true,
        count: trends.length,
        liveYoutubeActive: Boolean(apiConfig.youtubeApiKey),
        liveRapidApiActive: Boolean(apiConfig.rapidApiKey),
        trends
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // 1b. GET /api/trends/more — Подгрузка дополнительных (менее популярных / незаезженных) идей по кнопке внизу списка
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

  // 2. POST /api/generate-idea
  if (req.method === 'POST' && pathname === '/api/generate-idea') {
    try {
      const body = await parseBody(req);
      const result = generateAdaptedIdeas(body);
      return sendJson(res, 200, { ok: true, result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // 3. GET / POST / PATCH / DELETE /api/plan
  if (req.method === 'GET' && pathname === '/api/plan') {
    const store = readStore();
    return sendJson(res, 200, { ok: true, plan: store.plan || [] });
  }

  if (req.method === 'POST' && pathname === '/api/plan') {
    const store = readStore();
    const body = await parseBody(req);
    const newItem = {
      id: `plan_${Date.now()}`,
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
    store.plan.unshift(newItem);
    writeStore(store);
    return sendJson(res, 200, { ok: true, item: newItem, plan: store.plan });
  }

  if (req.method === 'PATCH' && pathname.startsWith('/api/plan/')) {
    const id = pathname.replace('/api/plan/', '');
    const store = readStore();
    const body = await parseBody(req);
    const idx = store.plan.findIndex(item => item.id === id);
    if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Не найдено' });
    if (body.status) store.plan[idx].status = body.status;
    if (typeof body.notes === 'string') store.plan[idx].notes = body.notes;
    writeStore(store);
    return sendJson(res, 200, { ok: true, item: store.plan[idx], plan: store.plan });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/plan/')) {
    const id = pathname.replace('/api/plan/', '');
    const store = readStore();
    store.plan = store.plan.filter(item => item.id !== id);
    writeStore(store);
    return sendJson(res, 200, { ok: true, plan: store.plan });
  }

  // 4. Аккаунты YouTube, TikTok, Instagram
  if (req.method === 'GET' && pathname === '/api/accounts') {
    const store = readStore();
    const ytKey = store.apiConfig?.youtubeApiKey || process.env.YOUTUBE_API_KEY || '';
    const rpKey = store.apiConfig?.rapidApiKey || process.env.RAPIDAPI_KEY || '';
    const tgTok = store.apiConfig?.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '';
    return sendJson(res, 200, {
      ok: true,
      accounts: store.accounts || [],
      apiConfig: {
        hasYoutubeKey: Boolean(ytKey),
        hasRapidApiKey: Boolean(rpKey),
        hasTelegramToken: Boolean(tgTok),
        maskedYoutubeKey: ytKey ? `${ytKey.slice(0, 4)}...${ytKey.slice(-4)}` : '',
        maskedRapidApiKey: rpKey ? `${rpKey.slice(0, 4)}...${rpKey.slice(-4)}` : '',
        maskedTelegramToken: tgTok ? `${tgTok.slice(0, 5)}...${tgTok.slice(-4)}` : '',
        webappUrl: store.apiConfig?.webappUrl || process.env.WEBAPP_URL || `http://localhost:${PORT}`
      }
    });
  }

  if (req.method === 'POST' && pathname === '/api/accounts/connect') {
    const store = readStore();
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

    const idx = store.accounts.findIndex(a => a.platform === platform);
    if (idx !== -1) store.accounts[idx] = updatedAcc;
    else store.accounts.push(updatedAcc);

    writeStore(store);
    return sendJson(res, 200, { ok: true, account: updatedAcc, accounts: store.accounts });
  }

  if (req.method === 'POST' && pathname === '/api/accounts/disconnect') {
    const store = readStore();
    const { platform } = await parseBody(req);
    const idx = store.accounts.findIndex(a => a.platform === platform);
    if (idx !== -1) {
      store.accounts[idx].connected = false;
      store.accounts[idx].authMethod = 'Не подключен';
      store.accounts[idx].lastSync = '—';
    }
    writeStore(store);
    return sendJson(res, 200, { ok: true, accounts: store.accounts });
  }

  // 5. Настройки API ключей (Вариант 1 + Вариант 2) — не затираем существующий ключ пустой строкой
  if (req.method === 'POST' && pathname === '/api/settings/keys') {
    const store = readStore();
    const { youtubeApiKey, rapidApiKey, telegramBotToken, webappUrl } = await parseBody(req);
    store.apiConfig = {
      ...store.apiConfig,
      ...(typeof youtubeApiKey === 'string' && youtubeApiKey.trim() ? { youtubeApiKey: youtubeApiKey.trim() } : {}),
      ...(typeof rapidApiKey === 'string' && rapidApiKey.trim() ? { rapidApiKey: rapidApiKey.trim() } : {}),
      ...(typeof telegramBotToken === 'string' && telegramBotToken.trim() ? { telegramBotToken: telegramBotToken.trim() } : {}),
      ...(typeof webappUrl === 'string' && webappUrl.trim() ? { webappUrl: webappUrl.trim() } : {})
    };
    writeStore(store);

    if (telegramBotToken && telegramBotToken.trim()) {
      startTelegramBotPolling(telegramBotToken.trim(), store.apiConfig.webappUrl);
    }

    return sendJson(res, 200, {
      ok: true,
      message: 'Настройки Live API успешно сохранены!',
      apiConfig: {
        hasYoutubeKey: Boolean(store.apiConfig.youtubeApiKey),
        hasRapidApiKey: Boolean(store.apiConfig.rapidApiKey),
        hasTelegramToken: Boolean(store.apiConfig.telegramBotToken),
        webappUrl: store.apiConfig.webappUrl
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
});

if (require.main === module) {
  server.listen(PORT, () => {
    const store = readStore();
    const token = store.apiConfig?.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const webappUrl = store.apiConfig?.webappUrl || process.env.WEBAPP_URL;
    if (token) {
      startTelegramBotPolling(token, webappUrl);
    }
    console.log(`🚀 TrendRadar Telegram Mini App UI запущен: http://localhost:${PORT}`);
  });
}

module.exports = { server };
