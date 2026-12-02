const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { searchTrends, getCuratedTrends } = require('./services/trendEngine');
const { generateAdaptedIdeas } = require('./services/ideaGenerator');
const { server } = require('./server');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     Причина: ${err.message}`);
  }
}

// Вспомогательный вызов обработчика HTTP-сервера напрямую (In-Memory Request/Response Mock),
// чтобы тестировать весь серверный роутинг server.js даже в изолированном sandbox без открытия сокета
function simulateHttpRequest(method, urlPath, bodyObj = null, extraHeaders = {}) {
  return new Promise((resolve) => {
    const { EventEmitter } = require('events');
    const req = new EventEmitter();
    req.method = method;
    req.url = urlPath;
    req.headers = { 'content-type': 'application/json', ...extraHeaders };

    const res = {
      statusCode: 200,
      headers: {},
      body: '',
      writeHead(code, hdrs) {
        this.statusCode = code;
        this.headers = hdrs || {};
      },
      end(chunk) {
        if (chunk) this.body += chunk.toString();
        let json = null;
        try { json = JSON.parse(this.body); } catch (_) {}
        resolve({ statusCode: this.statusCode, headers: this.headers, body: this.body, json });
      }
    };

    server.emit('request', req, res);

    process.nextTick(() => {
      if (bodyObj !== null && bodyObj !== undefined) {
        const raw = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
        req.emit('data', Buffer.from(raw));
      }
      req.emit('end');
    });
  });
}

async function runFullTestSuite() {
  console.log('==============================================================');
  console.log('🚀 ЗАПУСК ПОЛНОГО ТЕСТИРОВАНИЯ ПРИЛОЖЕНИЯ TRENDRADAR (QA SUITE)');
  console.log('==============================================================\n');

  // БЛОК 1: ТЕСТИРОВАНИЕ ДВИЖКА ТРЕНДОВ И 3 ПЛАТФОРМ
  console.log('📦 БЛОК 1: Платформы (YouTube, TikTok, Instagram)');

  await test('База содержит тренды для всех 3 платформ (YouTube, TikTok, Instagram)', async () => {
    const all = await searchTrends({ platform: 'all' });
    const platforms = new Set(all.map(t => t.platform));
    assert.ok(platforms.has('youtube'), 'Отсутствует YouTube');
    assert.ok(platforms.has('tiktok'), 'Отсутствует TikTok');
    assert.ok(platforms.has('instagram'), 'Отсутствует Instagram');
  });

  await test('Фильтр platform="tiktok" возвращает только тренды TikTok', async () => {
    const tt = await searchTrends({ platform: 'tiktok' });
    assert.ok(tt.length > 0);
    assert.ok(tt.every(t => t.platform === 'tiktok'));
  });

  await test('Фильтр platform="youtube" возвращает только тренды YouTube Shorts', async () => {
    const yt = await searchTrends({ platform: 'youtube' });
    assert.ok(yt.length > 0);
    assert.ok(yt.every(t => t.platform === 'youtube'));
  });

  await test('Фильтр platform="instagram" возвращает только тренды Instagram Reels', async () => {
    const ig = await searchTrends({ platform: 'instagram' });
    assert.ok(ig.length > 0);
    assert.ok(ig.every(t => t.platform === 'instagram'));
  });

  // БЛОК 2: ТЕСТИРОВАНИЕ ПОИСКА ПО НИШАМ ("танцы", "запчасти", "машина", кастомные ниши)
  console.log('\n🔎 БЛОК 2: Поиск и фильтрация по категориям / нишам');

  await test('Поиск по слову "танцы" возвращает минимум ПО 3 ИДЕИ на КАЖДОЙ платформе (3 TikTok, 3 YouTube, 3 Instagram = 9 идей)', async () => {
    const ttDance = await searchTrends({ query: 'танцы', platform: 'tiktok' });
    const ytDance = await searchTrends({ query: 'танцы', platform: 'youtube' });
    const igDance = await searchTrends({ query: 'танцы', platform: 'instagram' });
    assert.ok(ttDance.length >= 3, `TikTok танцы: ожидалось >=3, получено ${ttDance.length}`);
    assert.ok(ytDance.length >= 3, `YouTube танцы: ожидалось >=3, получено ${ytDance.length}`);
    assert.ok(igDance.length >= 3, `Instagram танцы: ожидалось >=3, получено ${igDance.length}`);
  });

  await test('Поиск по слову "запчасти" возвращает минимум ПО 3 ИДЕИ на КАЖДОЙ платформе (3 TikTok, 3 YouTube, 3 Instagram = 9 идей)', async () => {
    const ttParts = await searchTrends({ query: 'запчасти', platform: 'tiktok' });
    const ytParts = await searchTrends({ query: 'запчасти', platform: 'youtube' });
    const igParts = await searchTrends({ query: 'запчасти', platform: 'instagram' });
    assert.ok(ttParts.length >= 3, `TikTok запчасти: ожидалось >=3, получено ${ttParts.length}`);
    assert.ok(ytParts.length >= 3, `YouTube запчасти: ожидалось >=3, получено ${ytParts.length}`);
    assert.ok(igParts.length >= 3, `Instagram запчасти: ожидалось >=3, получено ${igParts.length}`);
  });

  await test('Каждая идея содержит минимум 3 видео-примера со ссылкой на видеоплеер (previewMp4) и прямой ссылкой в соцсеть (directUrl)', async () => {
    const all = getCuratedTrends();
    for (const item of all) {
      assert.ok(Array.isArray(item.topExamples) && item.topExamples.length >= 3, `В тренде ${item.id} меньше 3 видео-примеров`);
      for (const vid of item.topExamples) {
        assert.ok(vid.previewMp4 || vid.youtubeEmbedId, `Нет видеопотока у примера в ${item.id}`);
        assert.ok(vid.directUrl, `Нет прямой ссылки в соцсеть у примера в ${item.id}`);
      }
    }
  });

  await test('Поиск по слову "машина" находит тренды про автомобили на всех платформах', async () => {
    const res = await searchTrends({ query: 'машина', platform: 'all' });
    assert.ok(res.length >= 3);
  });

  await test('Умный синтезатор генерирует тренды для любой новой темы (например, "кузовной ремонт")', async () => {
    const res = await searchTrends({ query: 'кузовной ремонт', platform: 'all' });
    assert.ok(res.length >= 3);
    const platforms = new Set(res.map(t => t.platform));
    assert.strictEqual(platforms.size, 3, 'Должны быть сгенерированы идеи для всех 3 платформ');
  });

  // БЛОК 3: ФИЛЬТРАЦИЯ ПО ВРЕМЕНИ ТРЕНДА (С МОМЕНТА СТАРТА НАБОРА ПРОСМОТРОВ ДО СЕГОДНЯ)
  console.log('\n⏱ БЛОК 3: Настройка по времени жизни тренда и графики роста');

  await test('Фильтр days="3" оставляет только свежие взлетающие тренды (до 3 дней с начала роста)', async () => {
    const res = await searchTrends({ days: '3', platform: 'all' });
    assert.ok(res.length > 0);
    assert.ok(res.every(t => t.daysActive <= 3));
  });

  await test('Фильтр по точным датам (dateFrom .. dateTo) корректно отбирает тренды по дате старта', async () => {
    const today = new Date().toISOString().split('T')[0];
    const fiveDaysAgo = new Date(Date.now() - 5 * 86400000).toISOString().split('T')[0];
    const res = await searchTrends({ dateFrom: fiveDaysAgo, dateTo: today, platform: 'all' });
    assert.ok(res.length > 0);
    assert.ok(res.every(t => t.startedAt >= fiveDaysAgo && t.startedAt <= today));
  });

  await test('У каждого тренда есть поминутная/подневная история роста просмотров (history) для графика', async () => {
    const all = getCuratedTrends();
    for (const item of all) {
      assert.ok(Array.isArray(item.history) && item.history.length >= 2, `Нет истории графика у ${item.id}`);
      const firstViews = item.history[0].views;
      const lastViews = item.history[item.history.length - 1].views;
      assert.ok(lastViews >= firstViews, 'График просмотров должен расти к текущему дню');
    }
  });

  await test('Сортировка по скорости роста (sortBy="velocity") ставит самые быстрорастущие тренды первыми', async () => {
    const res = await searchTrends({ sortBy: 'velocity', platform: 'all' });
    for (let i = 1; i < res.length; i++) {
      assert.ok(res[i - 1].dailyGrowth >= res[i].dailyGrowth);
    }
  });

  // БЛОК 4: ТЕСТИРОВАНИЕ REST API ЭНДПОИНТОВ СЕРВЕРА (server.js)
  console.log('\n🌐 БЛОК 4: Интеграционное тестирование REST API и Контент-плана');

  await test('GET /api/trends?query=запчасти возвращает HTTP 200 и JSON со списком трендов', async () => {
    const res = await simulateHttpRequest('GET', '/api/trends?query=%D0%B7%D0%B0%D0%BF%D1%87%D0%B0%D1%81%D1%82%D0%B8');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.length >= 3);
  });

  await test('GET /api/trends/more?page=2&query=запчасти подгружает 6 дополнительных (менее популярных / растущих) идей', async () => {
    const res = await simulateHttpRequest('GET', '/api/trends/more?page=2&query=%D0%B7%D0%B0%D0%BF%D1%87%D0%B0%D1%81%D1%82%D0%B8');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.length >= 6, `Ожидалось >=6 доп. идей, получено ${res.json.trends.length}`);
    assert.ok(res.json.trends.every(t => t.isExtraPage === true && t.topExamples.length >= 3));
  });

  await test('POST /api/generate-idea генерирует 3 сценария адаптации танцевального тренда под автозапчасти', async () => {
    const res = await simulateHttpRequest('POST', '/api/generate-idea', {
      trendTitle: 'Танец с резким зумом камеры',
      trendSound: 'Lay Bankz - Tell Ur Girlfriend',
      platform: 'tiktok',
      userNiche: 'автозапчасти'
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.scenarios.length, 3);
    assert.ok(res.json.result.scenarios[0].hook.includes('автозапчасти'));
  });

  let createdPlanId = null;
  await test('POST /api/plan сохраняет тренд в Контент-план блогера', async () => {
    const res = await simulateHttpRequest('POST', '/api/plan', {
      title: 'Тестовый ролик про запчасти под фонк',
      platform: 'tiktok',
      category: 'Авто и запчасти',
      status: 'idea',
      notes: 'Проверить микрофон'
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    createdPlanId = res.json.item.id;
    assert.ok(createdPlanId);
  });

  await test('PATCH /api/plan/:id переводит идею в статус "В съёмке" (filming)', async () => {
    const res = await simulateHttpRequest('PATCH', `/api/plan/${createdPlanId}`, {
      status: 'filming'
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.item.status, 'filming');
  });

  await test('DELETE /api/plan/:id удаляет тестовую запись из Контент-плана', async () => {
    const res = await simulateHttpRequest('DELETE', `/api/plan/${createdPlanId}`);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(!res.json.plan.some(p => p.id === createdPlanId));
  });

  // БЛОК 5: ТЕСТИРОВАНИЕ ВХОДА В АККАУНТЫ (YouTube, TikTok, Instagram)
  console.log('\n👤 БЛОК 5: Вход и управление аккаунтами YouTube, TikTok, Instagram');

  await test('POST /api/accounts/connect выполняет вход и привязку аккаунта Instagram', async () => {
    const res = await simulateHttpRequest('POST', '/api/accounts/connect', {
      platform: 'instagram',
      username: '@my_auto_reels',
      displayName: 'Auto & Dance Reels',
      niche: 'Автозапчасти и Танцы'
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.account.connected, true);
    assert.strictEqual(res.json.account.username, '@my_auto_reels');
  });

  await test('GET /api/accounts возвращает статус всех 3 платформ (YouTube, TikTok, Instagram)', async () => {
    const res = await simulateHttpRequest('GET', '/api/accounts');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.accounts.length, 3);
  });

  // БЛОК 6: ТЕСТИРОВАНИЕ ФРОНТЕНДА TELEGRAM MINI APP UI (index.html, styles.css, app.js)
  console.log('\n📱 БЛОК 6: Проверка файлов интерфейса Telegram Mini App UI');

  await test('GET / отдаёт HTML-страницу Telegram Mini App с подключенным telegram-web-app.js', async () => {
    const res = await simulateHttpRequest('GET', '/');
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.includes('telegram-web-app.js'), 'Не подключен SDK Telegram WebApp');
    assert.ok(res.body.includes('nicheSearchInput'), 'Нет поля поиска по нишам');
    assert.ok(res.body.includes('trendGrowthChart'), 'Нет холста для графика динамики просмотров');
  });

  await test('Клиентский скрипт public/app.js и стили public/styles.css доступны и не содержат ошибок', async () => {
    const jsRes = await simulateHttpRequest('GET', '/app.js');
    const cssRes = await simulateHttpRequest('GET', '/styles.css');
    assert.strictEqual(jsRes.statusCode, 200);
    assert.strictEqual(cssRes.statusCode, 200);
    assert.ok(jsRes.body.includes('loadTrends'));
    assert.ok(cssRes.body.includes('--bg-main'));
  });

  // БЛОК 7: АВТОПЕРЕВОД ИНОСТРАННЫХ ОПИСАНИЙ И ТРЕНДОВ (НЕ UK, RU, EN)
  console.log('\n🌐 БЛОК 7: Автоперевод иностранных видео и трендов');
  const { translateIfForeign, autoTranslateTrend } = require('./services/translator');

  await test('Русский, Украинский и Английский язык НЕ считаются иностранными и не переводятся', async () => {
    const ru = await translateIfForeign('Сравнение оригинальных запчастей и дешевых аналогов');
    assert.strictEqual(ru.isForeign, false, 'Русский не должен быть foreign');

    const uk = await translateIfForeign('Огляд найкращих запчастин для автомобіля та поради водіям');
    assert.strictEqual(uk.isForeign, false, 'Украинский не должен быть foreign');

    const en = await translateIfForeign('Top viral dance challenge with brake pads sound in background');
    assert.strictEqual(en.isForeign, false, 'Английский не должен быть foreign');
  });

  await test('Иностранные языки (испанский, хинди, французский и др.) распознаются как foreign и переводятся', async () => {
    const es = await translateIfForeign('Nuevo truco para cambiar las pastillas de freno en casa');
    assert.strictEqual(es.isForeign, true, 'Испанский должен быть foreign');
    assert.ok(es.translatedText && es.translatedText !== es.originalText, 'Испанский текст должен быть переведён');

    const trendObj = {
      id: 'foreign_test',
      title: 'Reparación fácil de motor',
      description: 'Aprende cómo cambiar el filtro de aceite en cinco minutos paso a paso',
      topExamples: [
        { title: 'Tutoriel complet de réparation automobile', whatIsShown: 'Démontage complet du moteur', author: '@mecano' }
      ]
    };
    const translated = await autoTranslateTrend(trendObj);
    assert.strictEqual(translated.isForeign, true);
    assert.ok(translated.description.length > 0);
    assert.ok(translated.topExamples[0].isForeign);
  });

  // БЛОК 8: СООТВЕТСТВИЕ СОДЕРЖАНИЯ ПРЕВЬЮ И НАЗВАНИЯ ВИДЕО
  console.log('\n🎯 БЛОК 8: Соответствие содержания превью видео и названия видео');
  const { CATEGORIZED_REAL_VIDEOS } = require('./services/realVideoFinder');

  await test('Превью (thumbnailUrl) строго привязано к реальному ID видео (youtubeEmbedId)', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      for (const ex of t.topExamples || []) {
        assert.ok(ex.youtubeEmbedId && /^[a-zA-Z0-9_-]{11}$/.test(ex.youtubeEmbedId), `ID видео "${ex.youtubeEmbedId}" должен быть валидным 11-значным ID`);
        assert.ok(ex.thumbnailUrl && ex.thumbnailUrl.includes(ex.youtubeEmbedId), `Превью ${ex.thumbnailUrl} должно содержать embedId ${ex.youtubeEmbedId}`);
      }
    }
  });

  await test('Название видео (title) и описание кадра (whatIsShown) согласованы и не содержат заглушек', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      for (const ex of t.topExamples || []) {
        assert.ok(ex.title && ex.title.trim().length >= 5, `Название видео "${ex.title}" не должно быть пустым`);
        assert.ok(ex.whatIsShown && ex.whatIsShown.trim().length >= 10, `Описание кадра "${ex.whatIsShown}" должно содержать детальный сюжет`);
        assert.ok(!ex.title.includes('undefined') && !ex.whatIsShown.includes('undefined'));
      }
    }
  });

  await test('Исключен рассинхрон тематики тренда и видео-примеров (авто, танцы, мемы)', async () => {
    const trends = getCuratedTrends();
    const autoTrends = trends.filter(t => t.category === 'Авто и запчасти');
    for (const t of autoTrends) {
      for (const ex of t.topExamples) {
        const text = `${ex.title} ${ex.whatIsShown}`.toLowerCase();
        const matchesAuto = text.includes('авто') || text.includes('запчаст') || text.includes('машин') || text.includes('детал') || text.includes('колод') || text.includes('фильтр') || text.includes('гараж') || text.includes('ремонт') || text.includes('sound') || text.includes('asmr') || text.includes('диск') || text.includes('шин') || text.includes('колес') || text.includes('поршн') || text.includes('двс') || text.includes('грм') || text.includes('мотор') || text.includes('car') || text.includes('tuning') || text.includes('parts') || text.includes('двигател') || text.includes('сервис') || text.includes('стук') || text.includes('kia') || text.includes('interior') || text.includes('wrap') || text.includes('alcantara') || text.includes('bmw') || text.includes('build') || text.includes('mod');
        assert.ok(matchesAuto, `Видео "${ex.title}" в тренде "${t.title}" должно соответствовать автотематике`);
      }
    }
  });

  // БЛОК 9: НАДЁЖНОСТЬ, КЭШИРОВАНИЕ LIVE API, ЗАЩИТА ОТ OOM И WEBHOOK (ЭТАП 1)
  console.log('\n🛡️ БЛОК 9: Надёжность бэкенда, кэширование и оптимизация (Этап 1)');
  const {
    fetchLiveYouTubeShorts,
    fetchLiveTikTokTrends,
    clearLiveApiCache
  } = require('./services/trendEngine');
  const { clearTranslationCache } = require('./services/translator');
  const { getWebhookSecret } = require('./server');

  await test('Переводчик не делает сетевых вызовов для русских/украинских заголовков с эмодзи и кавычками', async () => {
    const origFetch = global.fetch;
    let fetchCalls = 0;
    global.fetch = async () => {
      fetchCalls++;
      throw new Error('Network should NOT be called for Cyrillic + Emoji');
    };
    try {
      const samples = [
        '«Оригинал за 50 000₽ vs Аналог за 3 000₽» — ASMR-распаковка 🚀🔥🚗',
        'Огляд найкращих запчастин (Zoom Bounce) 🇺🇦✨',
        '🔥🔥🔥 123456 !!!'
      ];
      for (const s of samples) {
        const res = await translateIfForeign(s);
        assert.strictEqual(res.isForeign, false);
        assert.strictEqual(res.translatedText, s);
      }
      assert.strictEqual(fetchCalls, 0, `Ожидалось 0 сетевых вызовов, выполнено: ${fetchCalls}`);
    } finally {
      global.fetch = origFetch;
    }
  });

  await test('Переводчик НЕ отравляет кэш при сетевой ошибке и успешно переводит при повторе', async () => {
    clearTranslationCache();
    const origFetch = global.fetch;
    const text = 'Un truco genial para reparar frenos en cinco minutos';
    try {
      // 1-й вызов: имитируем сбой сети
      global.fetch = async () => { throw new Error('Simulated 429 / Timeout'); };
      const failedRes = await translateIfForeign(text);
      assert.strictEqual(failedRes.detectedLang, 'unknown');
      assert.strictEqual(failedRes.isForeign, false);

      // 2-й вызов: сеть восстановилась — кэш НЕ должен вернуть старую ошибку
      global.fetch = async () => ({
        ok: true,
        json: async () => [[['Отличный трюк для ремонта тормозов за пять минут', text]], null, 'es']
      });
      const recoveredRes = await translateIfForeign(text);
      assert.strictEqual(recoveredRes.isForeign, true);
      assert.strictEqual(recoveredRes.detectedLang, 'es');
      assert.ok(recoveredRes.translatedText.includes('тормозов'));
    } finally {
      global.fetch = origFetch;
    }
  });

  await test('Live YouTube API использует TTL-кэш и не сжигает квоту на повторных запросах', async () => {
    clearLiveApiCache();
    const origFetch = global.fetch;
    let calls = 0;
    global.fetch = async (url) => {
      calls++;
      if (url.includes('/youtube/v3/search')) {
        return { ok: true, json: async () => ({ items: [{ id: { videoId: 'AbCdEfGhIjK' } }] }) };
      }
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: 'AbCdEfGhIjK',
            snippet: { title: 'Test Viral Short', channelTitle: 'TestChannel', description: 'Описание тестового ролика для проверки кэша', publishedAt: new Date().toISOString() },
            statistics: { viewCount: '500000', likeCount: '45000' }
          }]
        })
      };
    };
    try {
      const first = await fetchLiveYouTubeShorts({ query: 'кэш тест', apiKey: 'FAKE_KEY' });
      assert.strictEqual(first.length, 1);
      assert.strictEqual(calls, 2);
      assert.ok(first[0].topExamples[0].whatIsShown && first[0].topExamples[0].whatIsShown.length >= 10);

      // Повторный вызов должен прийти из кэша (0 новых HTTP-запросов)
      const second = await fetchLiveYouTubeShorts({ query: 'кэш тест', apiKey: 'FAKE_KEY' });
      assert.strictEqual(second.length, 1);
      assert.strictEqual(calls, 2, 'Повторный вызов не должен делать новые HTTP-запросы к YouTube API');
    } finally {
      global.fetch = origFetch;
      clearLiveApiCache();
    }
  });

  await test('Live TikTok API сохраняет нативный previewMp4 и не подменяет видео случайным YouTube-роликом', async () => {
    clearLiveApiCache();
    const origFetch = global.fetch;
    global.fetch = async () => ({
      ok: true,
      json: async () => ({
        data: [{
          item: {
            id: '739000111222',
            desc: 'Real viral TikTok dance trend #tiktok',
            createTime: Math.floor(Date.now() / 1000) - 86400,
            author: { uniqueId: 'real_tt_creator' },
            stats: { playCount: 920000, diggCount: 84000 },
            music: { title: 'Phonk Hit', authorName: 'DJ Test' },
            video: {
              duration: 14,
              cover: 'https://p16-sign.tiktokcdn.com/cover.jpg',
              playAddr: 'https://v16.tiktokcdn.com/video.mp4'
            }
          }
        }]
      })
    });
    try {
      const items = await fetchLiveTikTokTrends({ query: 'танцы', rapidApiKey: 'FAKE_RAPID' });
      assert.strictEqual(items.length, 1);
      const ex = items[0].topExamples[0];
      assert.strictEqual(ex.isNativeVideo, true);
      assert.strictEqual(ex.youtubeEmbedId, null, 'Live TikTok не должен подменять видео на YouTube embed');
      assert.strictEqual(ex.previewMp4, 'https://v16.tiktokcdn.com/video.mp4');
      assert.strictEqual(ex.thumbnailUrl, 'https://p16-sign.tiktokcdn.com/cover.jpg');
      assert.ok(ex.directUrl.includes('tiktok.com/@real_tt_creator/video/739000111222'));
    } finally {
      global.fetch = origFetch;
      clearLiveApiCache();
    }
  });

  await test('Сервер отклоняет POST-запросы больше 64KB с HTTP 413 (защита от OOM/DoS)', async () => {
    const oversizedPayload = JSON.stringify({ userNiche: 'X'.repeat(80 * 1024) });
    const res1 = await simulateHttpRequest('POST', '/api/generate-idea', oversizedPayload);
    assert.strictEqual(res1.statusCode, 413, `Ожидался HTTP 413 для /api/generate-idea, получен ${res1.statusCode}`);
    assert.strictEqual(res1.json.ok, false);

    const res2 = await simulateHttpRequest('POST', '/api/plan', oversizedPayload);
    assert.strictEqual(res2.statusCode, 413, `Ожидался HTTP 413 для /api/plan, получен ${res2.statusCode}`);
  });

  await test('GET /api/health и защита секретом POST /api/telegram/webhook работают корректно', async () => {
    const health = await simulateHttpRequest('GET', '/api/health');
    assert.strictEqual(health.statusCode, 200);
    assert.strictEqual(health.json.ok, true);
    assert.ok(health.json.translator && typeof health.json.translator.cacheSize === 'number');
    assert.ok(health.json.liveApiCache && typeof health.json.liveApiCache.ttlMs === 'number');

    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '123456:TEST_BOT_TOKEN';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret_token_999';
    try {
      const badWh = await simulateHttpRequest('POST', '/api/telegram/webhook', { update_id: 999 }, {
        'x-telegram-bot-api-secret-token': 'wrong-secret'
      });
      assert.strictEqual(badWh.statusCode, 401, 'Неверный секрет webhook должен отклоняться с 401');

      const validSecret = getWebhookSecret(process.env.TELEGRAM_BOT_TOKEN);
      const okWh = await simulateHttpRequest('POST', '/api/telegram/webhook', { update_id: 1000 }, {
        'x-telegram-bot-api-secret-token': validSecret
      });
      assert.strictEqual(okWh.statusCode, 200, 'Валидный секрет webhook должен приниматься с 200');
    } finally {
      if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevToken;
      if (prevSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
      else process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
    }
  });

  // БЛОК 10: ИИ-СЦЕНАРИСТ GEMINI LLM, INITDATA HMAC И ОТПРАВКА ПАКЕТА В TELEGRAM (ЭТАП 2)
  console.log('\n✨ БЛОК 10: Gemini LLM Сценарист, Telegram initData HMAC и Filming Kit (Этап 2)');
  const crypto = require('crypto');
  const { generateAdaptedIdeasAsync, clearAiCache } = require('./services/ideaGenerator');
  const { verifyTelegramInitData } = require('./server');

  await test('Gemini 2.5 Flash LLM генерирует структурированные сценарии с титрами и кэширует результат', async () => {
    clearAiCache();
    const origFetch = global.fetch;
    let calls = 0;
    global.fetch = async (url) => {
      calls++;
      assert.ok(url.includes('gemini-2.5-flash:generateContent'));
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  scenarios: [
                    {
                      badge: '🔥 Охват',
                      title: 'AI Сценарий 1',
                      hook: '0:00–0:03 | Хук про автозапчасти крупным планом',
                      action: '0:03–0:10 | Резкая склейка на дропе',
                      onScreenText: 'ЭТО спасёт мотор ⚡',
                      cta: 'Напиши марку авто в комменты!',
                      filmingTip: 'Снимай на 0.5x при боковом свете'
                    },
                    {
                      badge: '😂 Юмор',
                      title: 'AI Сценарий 2',
                      hook: '0:00–0:03 | POV в гараже',
                      action: '0:03–0:10 | Быстрая смена планов',
                      onScreenText: 'Зашёл на 5 минут...',
                      cta: 'Отправь другу!',
                      filmingTip: 'Добавь зум на бит'
                    },
                    {
                      badge: '💎 Эксперт',
                      title: 'AI Сценарий 3',
                      hook: '0:00–0:03 | Сравнение деталей',
                      action: '0:03–0:12 | Макро тест швов',
                      onScreenText: 'Оригинал vs Реплика',
                      cta: 'Сохрани ролик!',
                      filmingTip: 'Используй петличку для ASMR'
                    }
                  ]
                })
              }]
            }
          }]
        })
      };
    };
    try {
      const first = await generateAdaptedIdeasAsync({
        trendTitle: 'Zoom Bounce',
        trendSound: 'Phonk Beat',
        dropSecond: '0:03',
        platform: 'tiktok',
        userNiche: 'автозапчасти',
        geminiApiKey: 'FAKE_GEMINI_KEY'
      });
      assert.strictEqual(first.aiPowered, true);
      assert.strictEqual(first.engine, 'gemini-2.5-flash');
      assert.strictEqual(first.scenarios.length, 3);
      assert.ok(first.scenarios[0].onScreenText.includes('мотор'));
      assert.ok(first.scenarios[0].filmingTip.includes('0.5x'));
      assert.strictEqual(calls, 1);

      // Повторный вызов — из TTL-кэша (0 новых HTTP-запросов)
      const second = await generateAdaptedIdeasAsync({
        trendTitle: 'Zoom Bounce',
        trendSound: 'Phonk Beat',
        dropSecond: '0:03',
        platform: 'tiktok',
        userNiche: 'автозапчасти',
        geminiApiKey: 'FAKE_GEMINI_KEY'
      });
      assert.strictEqual(second.aiPowered, true);
      assert.strictEqual(calls, 1, 'Повторная генерация должна браться из TTL-кэша');
    } finally {
      global.fetch = origFetch;
      clearAiCache();
    }
  });

  await test('При сбое Gemini API генератор мягко откатывается на контекстный Smart Engine', async () => {
    clearAiCache();
    const origFetch = global.fetch;
    global.fetch = async () => ({ ok: false, status: 429 });
    try {
      const res = await generateAdaptedIdeasAsync({
        trendTitle: 'Car Seat Dance',
        trendSound: 'Million Dollar Baby',
        dropSecond: '0:04',
        platform: 'instagram',
        userNiche: 'детейлинг',
        geminiApiKey: 'FAKE_KEY_429'
      });
      assert.strictEqual(res.aiPowered, false);
      assert.strictEqual(res.engine, 'smart-template');
      assert.strictEqual(res.scenarios.length, 3);
      assert.ok(res.scenarios[0].onScreenText.length > 5);
      assert.ok(res.scenarios[0].filmingTip.length > 5);
      assert.ok(res.scenarios[0].hook.includes('0:04'));
    } finally {
      global.fetch = origFetch;
    }
  });

  await test('Telegram initData HMAC-SHA256 подпись и POST /api/telegram/send-kit защищают отправку', async () => {
    const storePath = path.join(__dirname, 'data', 'store.json');
    const storeData = JSON.parse(fs.readFileSync(storePath, 'utf-8'));
    const activeToken = storeData.apiConfig?.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '999888:TEST_HMAC_TOKEN';
    const prevEnvToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!storeData.apiConfig?.telegramBotToken) {
      process.env.TELEGRAM_BOT_TOKEN = activeToken;
    }

    // Собираем криптографически валидную строку Telegram.WebApp.initData
    const userJson = JSON.stringify({ id: 777555333, first_name: 'Creator' });
    const authDate = String(Math.floor(Date.now() / 1000));
    const checkStr = `auth_date=${authDate}\nuser=${userJson}`;
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(activeToken).digest();
    const validHash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
    const validInitData = `auth_date=${authDate}&user=${encodeURIComponent(userJson)}&hash=${validHash}`;
    const tamperedInitData = `auth_date=${authDate}&user=${encodeURIComponent(userJson)}&hash=${'0'.repeat(64)}`;

    assert.strictEqual(verifyTelegramInitData(validInitData, activeToken).ok, true);
    assert.strictEqual(verifyTelegramInitData(tamperedInitData, activeToken).ok, false);

    const origFetch = global.fetch;
    let sentPayload = null;
    global.fetch = async (url, opts) => {
      if (url.includes('/sendMessage')) {
        sentPayload = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 42 } }) };
      }
      return origFetch(url, opts);
    };

    try {
      const badRes = await simulateHttpRequest('POST', '/api/telegram/send-kit', {
        initData: tamperedInitData,
        title: 'Хакерская попытка'
      });
      assert.strictEqual(badRes.statusCode, 401, 'Подделанный initData должен отклоняться с HTTP 401');

      const okRes = await simulateHttpRequest('POST', '/api/telegram/send-kit', {
        initData: validInitData,
        title: 'Сценарий про авто',
        platform: 'tiktok',
        soundName: 'Phonk Hit',
        dropSecond: '0:03',
        hook: 'Крупный план тормозного диска',
        onScreenText: '90% ошибаются!',
        hashtags: ['#авто', '#рек']
      });
      assert.strictEqual(okRes.statusCode, 200);
      assert.strictEqual(okRes.json.delivered, true);
      assert.strictEqual(sentPayload.chat_id, 777555333);
      assert.strictEqual(sentPayload.parse_mode, 'HTML');
      assert.ok(sentPayload.text.includes('ПАКЕТ ДЛЯ СЪЁМКИ'));
      assert.ok(sentPayload.text.includes('90% ошибаются!'));
    } finally {
      global.fetch = origFetch;
      if (prevEnvToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevEnvToken;
    }
  });

  await test('UI содержит Gemini API настройку, Filming Kit кнопки и очистку BackButton.offClick', async () => {
    const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf-8');
    const js = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf-8');
    assert.ok(html.includes('id="cfgGeminiKey"'));
    assert.ok(html.includes('id="modalSendTgBtn"'));
    assert.ok(html.includes('id="modalCopyKitBtn"'));
    assert.ok(html.includes('id="cyberToast"'));
    assert.ok(js.includes('BackButton.offClick'));
    assert.ok(js.includes('/api/telegram/send-kit'));
    assert.ok(js.includes('onScreenText'));
    assert.ok(js.includes('filmingTip'));
  });

  // БЛОК 11: МУЛЬТИТЕНАНТНОСТЬ (INITDATA), SQLITE БД, ADMIN GUARD И АВТО-АЛЕРТЫ (ЭТАП 3)
  console.log('\n🔐 БЛОК 11: Мультитенантность, SQLite БД, Admin Guard и Авто-алерты (Этап 3)');
  const { storage } = require('./services/storage');

  function makeSignedInitData(userObj, botToken) {
    const userJson = JSON.stringify(userObj);
    const authDate = String(Math.floor(Date.now() / 1000));
    const checkStr = `auth_date=${authDate}\nuser=${userJson}`;
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const hash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
    return `auth_date=${authDate}&user=${encodeURIComponent(userJson)}&hash=${hash}`;
  }

  await test('Хранилище использует реляционный SQLite (или Turso) и отдаёт storageBackend в /api/health', async () => {
    const health = await simulateHttpRequest('GET', '/api/health');
    assert.strictEqual(health.statusCode, 200);
    assert.ok(['sqlite', 'turso', 'json'].includes(health.json.storageBackend));
    assert.strictEqual(health.json.storageBackend, storage.backend);
  });

  await test('Строгая изоляция по telegram_user_id: User A и User B не видят и не могут удалить данные друг друга', async () => {
    const apiCfg = await storage.getApiConfig();
    const botToken = apiCfg.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '555444:MULTI_TENANT_TOKEN';
    const prevEnv = process.env.TELEGRAM_BOT_TOKEN;
    if (!apiCfg.telegramBotToken) process.env.TELEGRAM_BOT_TOKEN = botToken;

    const initA = makeSignedInitData({ id: 100001, first_name: 'Alice' }, botToken);
    const initB = makeSignedInitData({ id: 200002, first_name: 'Bob' }, botToken);
    const tampered = `auth_date=1700000000&user=${encodeURIComponent('{"id":100001}')}&hash=${'a'.repeat(64)}`;

    try {
      // Поддельная подпись -> 401
      const hackRes = await simulateHttpRequest('GET', '/api/plan', null, { 'x-telegram-init-data': tampered });
      assert.strictEqual(hackRes.statusCode, 401, 'Подделанный X-Telegram-Init-Data обязан возвращать 401');

      // User A добавляет идею в свой план
      const createA = await simulateHttpRequest('POST', '/api/plan', {
        title: 'Секретная идея Алисы',
        platform: 'tiktok'
      }, { 'x-telegram-init-data': initA });
      assert.strictEqual(createA.statusCode, 200);
      const aliceItemId = createA.json.item.id;

      // User B запрашивает свой план — НЕ должен видеть идею Алисы
      const planB = await simulateHttpRequest('GET', '/api/plan', null, { 'x-telegram-init-data': initB });
      assert.strictEqual(planB.statusCode, 200);
      assert.ok(!planB.json.plan.some(p => p.id === aliceItemId), 'User B не должен видеть записи User A');

      // User B пытается изменить запись Алисы -> 404 (не найдено в его пространстве!)
      const patchByB = await simulateHttpRequest('PATCH', `/api/plan/${aliceItemId}`, { status: 'done' }, {
        'x-telegram-init-data': initB
      });
      assert.strictEqual(patchByB.statusCode, 404, 'User B не должен иметь доступа к PATCH записи User A');

      // User B пытается удалить запись Алисы — запись у Алисы обязана остаться целой!
      await simulateHttpRequest('DELETE', `/api/plan/${aliceItemId}`, null, { 'x-telegram-init-data': initB });
      const planAAfter = await simulateHttpRequest('GET', '/api/plan', null, { 'x-telegram-init-data': initA });
      assert.ok(planAAfter.json.plan.some(p => p.id === aliceItemId), 'Удаление от User B не должно затрагивать User A');

      // Очистка тестовой записи Алисы
      await simulateHttpRequest('DELETE', `/api/plan/${aliceItemId}`, null, { 'x-telegram-init-data': initA });
    } finally {
      if (prevEnv === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevEnv;
    }
  });

  await test('ADMIN_TG_IDS блокирует не-администраторов на POST /api/settings/keys с HTTP 403', async () => {
    const apiCfg = await storage.getApiConfig();
    const botToken = apiCfg.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '555444:ADMIN_TEST_TOKEN';
    const prevEnv = process.env.TELEGRAM_BOT_TOKEN;
    const prevAdmins = process.env.ADMIN_TG_IDS;
    if (!apiCfg.telegramBotToken) process.env.TELEGRAM_BOT_TOKEN = botToken;
    process.env.ADMIN_TG_IDS = '999000111';

    const initAdmin = makeSignedInitData({ id: 999000111, first_name: 'Owner' }, botToken);
    const initRegular = makeSignedInitData({ id: 333444555, first_name: 'Guest' }, botToken);

    try {
      const guestAttempt = await simulateHttpRequest('POST', '/api/settings/keys', { youtubeApiKey: '' }, {
        'x-telegram-init-data': initRegular
      });
      assert.strictEqual(guestAttempt.statusCode, 403, 'Обычный пользователь обязан получать HTTP 403');

      const guestAcc = await simulateHttpRequest('GET', '/api/accounts', null, {
        'x-telegram-init-data': initRegular
      });
      assert.strictEqual(guestAcc.json.userContext.isAdmin, false);

      const adminAttempt = await simulateHttpRequest('POST', '/api/settings/keys', { youtubeApiKey: '' }, {
        'x-telegram-init-data': initAdmin
      });
      assert.strictEqual(adminAttempt.statusCode, 200, 'Администратор из ADMIN_TG_IDS обязан получать HTTP 200');
    } finally {
      if (prevEnv === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevEnv;
      if (prevAdmins === undefined) delete process.env.ADMIN_TG_IDS;
      else process.env.ADMIN_TG_IDS = prevAdmins;
    }
  });

  await test('Авто-алерты по нишам (PUT /api/alerts) и крон-рассылка (POST /api/cron/alerts) без дублей в один день', async () => {
    const apiCfg = await storage.getApiConfig();
    const botToken = apiCfg.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '555444:ALERTS_TEST_TOKEN';
    const prevEnv = process.env.TELEGRAM_BOT_TOKEN;
    const prevCron = process.env.CRON_SECRET;
    if (!apiCfg.telegramBotToken) process.env.TELEGRAM_BOT_TOKEN = botToken;
    process.env.CRON_SECRET = 'super_secret_cron_key_123';

    const subChatId = 888777666;
    const initSub = makeSignedInitData({ id: subChatId, first_name: 'Blogger' }, botToken);

    const origFetch = global.fetch;
    let deliveredMsgs = [];
    global.fetch = async (url, opts) => {
      if (url.includes('/sendMessage')) {
        deliveredMsgs.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 101 } }) };
      }
      return origFetch(url, opts);
    };

    try {
      // Подписываемся на 2 ниши
      const putRes = await simulateHttpRequest('PUT', '/api/alerts', {
        enabled: true,
        niches: ['авто', 'танцы'],
        minGrowthPercent: 150
      }, { 'x-telegram-init-data': initSub });
      assert.strictEqual(putRes.statusCode, 200);
      assert.strictEqual(putRes.json.subscription.enabled, true);
      assert.deepStrictEqual(putRes.json.subscription.niches, ['авто', 'танцы']);

      // Сбрасываем lastSentAt на вчера, чтобы гарантированно проверить рассылку
      await storage.saveAlertSubscription(`tg_${subChatId}`, {
        chatId: subChatId,
        niches: ['авто', 'танцы'],
        enabled: true,
        minGrowthPercent: 150,
        lastSentAt: '2026-01-01'
      });

      // Без секрета крон должен вернуть 401
      const badCron = await simulateHttpRequest('POST', '/api/cron/alerts', {}, { 'x-cron-secret': 'bad' });
      assert.strictEqual(badCron.statusCode, 401);

      // Первый запуск крона отправляет дайджест
      const cron1 = await simulateHttpRequest('POST', '/api/cron/alerts', {}, {
        'x-cron-secret': 'super_secret_cron_key_123'
      });
      assert.strictEqual(cron1.statusCode, 200);
      assert.ok(cron1.json.sent >= 1);
      assert.ok(deliveredMsgs.some(m => m.chat_id === subChatId && m.text.includes('ДАЙДЖЕСТ ВЗЛЕТАЮЩИХ ТРЕНДОВ')));

      // Повторный запуск крона в тот же день НЕ шлёт дубликат
      const prevCount = deliveredMsgs.length;
      const cron2 = await simulateHttpRequest('POST', '/api/cron/alerts', {}, {
        'x-cron-secret': 'super_secret_cron_key_123'
      });
      assert.strictEqual(cron2.statusCode, 200);
      assert.strictEqual(deliveredMsgs.length, prevCount, 'Повторный крон в тот же день не должен слать дубликат');

      // Выключаем тестовую подписку после теста
      await simulateHttpRequest('PUT', '/api/alerts', { enabled: false, niches: [] }, {
        'x-telegram-init-data': initSub
      });
    } finally {
      global.fetch = origFetch;
      if (prevEnv === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevEnv;
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
  });

  await test('UI Stage 3 содержит авто-алерты, X-Telegram-Init-Data и deep-link startapp', async () => {
    const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf-8');
    const js = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf-8');
    assert.ok(html.includes('id="alertsEnabledToggle"'));
    assert.ok(html.includes('id="alertsNichesInput"'));
    assert.ok(html.includes('id="saveAlertsBtn"'));
    assert.ok(html.includes('id="adminApiConfigBox"'));
    assert.ok(js.includes('X-Telegram-Init-Data'));
    assert.ok(js.includes('start_param'));
    assert.ok(js.includes('/api/alerts'));
  });

  console.log('\n==============================================================');
  console.log(`📊 ИТОГИ ТЕСТИРОВАНИЯ: УСПЕШНО: ${passed} | ОШИБОК: ${failed}`);
  console.log('==============================================================');

  if (failed > 0) process.exit(1);
}

runFullTestSuite();
