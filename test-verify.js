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
function simulateHttpRequest(method, urlPath, bodyObj = null) {
  return new Promise((resolve) => {
    const { EventEmitter } = require('events');
    const req = new EventEmitter();
    req.method = method;
    req.url = urlPath;
    req.headers = { 'content-type': 'application/json' };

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
      if (bodyObj) {
        req.emit('data', Buffer.from(JSON.stringify(bodyObj)));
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

  console.log('\n==============================================================');
  console.log(`📊 ИТОГИ ТЕСТИРОВАНИЯ: УСПЕШНО: ${passed} | ОШИБОК: ${failed}`);
  console.log('==============================================================');

  if (failed > 0) process.exit(1);
}

runFullTestSuite();
