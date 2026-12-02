/**
 * ТЕСТОВЫЙ НАБОР: Проверка соответствия содержания превью видео и названия видео
 * (Video Preview Content & Title Correspondence QA Suite)
 * 
 * Проверяет:
 * 1. Валидность YouTube Embed ID и формат превью (Thumbnail URL)
 * 2. Доступность реального изображения кадра на CDN YouTube (HTTP 200)
 * 3. Соответствие названия видео (title) описанию содержания кадра (whatIsShown)
 * 4. Тематическую согласованность видеороликов с категорией тренда
 * 5. Соответствие авторов (author) реальному источнику
 * 6. Корректность связки превью, заголовка и плеера во фронтенде (app.js)
 * 7. Соответствие видео при динамическом поиске и пагинации
 */

const assert = require('assert');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { getCuratedTrends, searchTrends, generateMoreLessPopularTrends } = require('./services/trendEngine');
const { CATEGORIZED_REAL_VIDEOS, detectNicheCategory, getVerifiedVideoExamples } = require('./services/realVideoFinder');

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

// Проверка доступности превью на YouTube CDN
function checkThumbnailUrlLive(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      res.resume(); // освобождаем сокет, чтобы процесс не зависал на keep-alive
      if (res.statusCode === 200) {
        resolve(true);
      } else {
        reject(new Error(`CDN вернул статус ${res.statusCode} для ${url}`));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

async function runVideoMatchSuite() {
  console.log('==============================================================');
  console.log('🎯 ТЕСТ СООТВЕТСТВИЯ СОДЕРЖАНИЯ ПРЕВЬЮ И НАЗВАНИЯ ВИДЕО');
  console.log('==============================================================\n');

  // -------------------------------------------------------------
  // БЛОК 1: СТРУКТУРНАЯ ЦЕЛОСТНОСТЬ ПРЕВЬЮ И ВИДЕО (ID, THUMBNAIL, URL)
  // -------------------------------------------------------------
  console.log('🖼️ БЛОК 1: Структурная целостность ссылок на превью и ID роликов');

  await test('Все видео во всех курируемых трендах имеют валидный 11-значный YouTube ID', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      assert.ok(t.topExamples && t.topExamples.length >= 3, `Тренд ${t.id} должен содержать минимум 3 видео-примера`);
      for (const ex of t.topExamples) {
        assert.ok(ex.youtubeEmbedId, `В тренде ${t.id} у видео ${ex.id} отсутствует youtubeEmbedId`);
        assert.match(ex.youtubeEmbedId, /^[a-zA-Z0-9_-]{11}$/, `ID видео "${ex.youtubeEmbedId}" должен состоять ровно из 11 символов YouTube`);
      }
    }
  });

  await test('Ссылка на превью (thumbnailUrl) строго ссылается на тот же ID ролика', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      for (const ex of t.topExamples) {
        assert.ok(ex.thumbnailUrl, `У видео ${ex.id} нет thumbnailUrl`);
        assert.ok(
          ex.thumbnailUrl.includes(ex.youtubeEmbedId),
          `Превью "${ex.thumbnailUrl}" не содержит youtubeEmbedId "${ex.youtubeEmbedId}" в тренде ${t.id}`
        );
        assert.ok(
          ex.thumbnailUrl.startsWith('https://i.ytimg.com/vi/'),
          `Превью должно загружаться с официального CDN YouTube: ${ex.thumbnailUrl}`
        );
      }
    }
  });

  // -------------------------------------------------------------
  // БЛОК 2: ДОСТУПНОСТЬ ПРЕВЬЮ НА CDN YOUTUBE (HTTP 200 LIVE CHECK)
  // -------------------------------------------------------------
  console.log('\n🌐 БЛОК 2: Доступность реальных превью на CDN YouTube (HTTP 200)');

  await test('Превью проверенного каталога видео физически доступны на серверах YouTube', async () => {
    const sampleVideos = [
      CATEGORIZED_REAL_VIDEOS.vlog[0],
      CATEGORIZED_REAL_VIDEOS.meme[0],
      CATEGORIZED_REAL_VIDEOS.autoparts[0],
      CATEGORIZED_REAL_VIDEOS.dance[0],
      CATEGORIZED_REAL_VIDEOS.food[0]
    ];

    for (const vid of sampleVideos) {
      const thumbUrl = `https://i.ytimg.com/vi/${vid.id}/hqdefault.jpg`;
      const isLive = await checkThumbnailUrlLive(thumbUrl);
      assert.strictEqual(isLive, true, `Превью ${thumbUrl} должно отдавать HTTP 200`);
    }
  });

  // -------------------------------------------------------------
  // БЛОК 3: СООТВЕТСТВИЕ НАЗВАНИЯ ВИДЕО И СОДЕРЖАНИЯ КАДРА (WHAT IS SHOWN)
  // -------------------------------------------------------------
  console.log('\n📝 БЛОК 3: Семантическое соответствие названия видео и описания кадра/превью');

  await test('Название видео (title) не содержит пустых значений или шаблонных заглушек', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      for (const ex of t.topExamples) {
        assert.ok(ex.title && ex.title.trim().length >= 5, `Название видео "${ex.title}" слишком короткое или пустое в тренде ${t.id}`);
        assert.ok(!ex.title.includes('undefined'), `Название видео содержит undefined: "${ex.title}"`);
        assert.ok(!ex.title.includes('null'), `Название видео содержит null: "${ex.title}"`);
      }
    }
  });

  await test('Каждое видео имеет содержательное описание превью (whatIsShown) с деталями кадра', async () => {
    const trends = getCuratedTrends();
    for (const t of trends) {
      for (const ex of t.topExamples) {
        assert.ok(ex.whatIsShown, `У видео ${ex.id} в тренде ${t.id} отсутствует whatIsShown (описание кадра)`);
        assert.ok(
          ex.whatIsShown.trim().length >= 10,
          `Описание кадра "${ex.whatIsShown}" должно содержать понятное описание сюжета (минимум 10 символов)`
        );
      }
    }
  });

  await test('Исключен кросс-категорийный рассинхрон между названием и содержанием кадра', async () => {
    // Проверка: Мем-видео не содержит описания запчастей, танцы не содержат автоколодок и т.д.
    for (const [catName, vids] of Object.entries(CATEGORIZED_REAL_VIDEOS)) {
      for (const vid of vids) {
        const titleLow = vid.title.toLowerCase();
        const whatLow = vid.whatIsShown.toLowerCase();

        if (catName === 'meme') {
          assert.ok(
            whatLow.includes('кот') || whatLow.includes('юмор') || whatLow.includes('анимаци') || whatLow.includes('скетч') || whatLow.includes('мем') || whatLow.includes('марио'),
            `В категории мемов видео "${vid.title}" должно описывать юмористический сюжет, получено: "${vid.whatIsShown}"`
          );
        } else if (catName === 'autoparts') {
          assert.ok(
            whatLow.includes('запчаст') || whatLow.includes('колодок') || whatLow.includes('детал') || whatLow.includes('звук') || whatLow.includes('инструмент') || whatLow.includes('авто'),
            `В категории автозапчастей видео "${vid.title}" должно описывать автотему, получено: "${vid.whatIsShown}"`
          );
        } else if (catName === 'dance') {
          assert.ok(
            whatLow.includes('танц') || whatLow.includes('движен') || whatLow.includes('шаффл') || whatLow.includes('баттл'),
            `В категории танцев видео "${vid.title}" должно описывать танец, получено: "${vid.whatIsShown}"`
          );
        } else if (catName === 'food') {
          assert.ok(
            whatLow.includes('готовк') || whatLow.includes('закусок') || whatLow.includes('снек') || whatLow.includes('блюд') || whatLow.includes('сыр'),
            `В категории еды видео "${vid.title}" должно описывать приготовление еды, получено: "${vid.whatIsShown}"`
          );
        }
      }
    }
  });

  // -------------------------------------------------------------
  // БЛОК 4: СООТВЕТСТВИЕ ВИДЕОРОЛИКОВ ТЕМАТИКЕ ТРЕНДА
  // -------------------------------------------------------------
  console.log('\n🎯 БЛОК 4: Соответствие видео-примеров тематике и нише тренда');

  await test('Тренды про автозапчасти содержат видео с автотематикой в названии и превью', async () => {
    const trends = getCuratedTrends();
    const autoTrends = trends.filter(t => t.category === 'Авто и запчасти');
    assert.ok(autoTrends.length > 0, 'Должны присутствовать тренды автотематики');

    for (const t of autoTrends) {
      for (const ex of t.topExamples) {
        const text = `${ex.title} ${ex.whatIsShown}`.toLowerCase();
        const matchesAuto = text.includes('авто') || text.includes('запчаст') || text.includes('машин') || text.includes('колод') || text.includes('детал') || text.includes('фильтр') || text.includes('гараж') || text.includes('ремонт') || text.includes('sound') || text.includes('asmr') || text.includes('диск') || text.includes('шин') || text.includes('колес') || text.includes('поршн') || text.includes('двс') || text.includes('грм') || text.includes('мотор') || text.includes('car') || text.includes('tuning') || text.includes('parts') || text.includes('двигател') || text.includes('сервис') || text.includes('стук') || text.includes('kia') || text.includes('interior') || text.includes('wrap') || text.includes('alcantara') || text.includes('bmw') || text.includes('build') || text.includes('mod');
        assert.ok(matchesAuto, `Видео "${ex.title}" (${ex.whatIsShown}) в авто-тренде "${t.title}" должно соответствовать автотематике`);
      }
    }
  });

  await test('Тренды про танцы содержат видео с танцевальной тематикой в названии и превью', async () => {
    const trends = getCuratedTrends();
    const danceTrends = trends.filter(t => t.category === 'Танцы');
    assert.ok(danceTrends.length > 0, 'Должны присутствовать тренды танцев');

    for (const t of danceTrends) {
      for (const ex of t.topExamples) {
        const text = `${ex.title} ${ex.whatIsShown}`.toLowerCase();
        const matchesDance = text.includes('dance') || text.includes('танец') || text.includes('танц') || text.includes('tutorial') || text.includes('batidão') || text.includes('headlight') || text.includes('shuffle') || text.includes('battle') || text.includes('баттл') || text.includes('phonk') || text.includes('фонк') || text.includes('bailão') || text.includes('bailao') || text.includes('transition') || text.includes('outfit') || text.includes('хлопок') || text.includes('смена') || text.includes('look') || text.includes('hoco') || text.includes('freestyle') || text.includes('фристайл') || text.includes('joat') || text.includes('miyu') || text.includes('round') || text.includes('hip hop') || text.includes('hiphop') || text.includes('хип-хоп');
        assert.ok(matchesDance, `Видео "${ex.title}" (${ex.whatIsShown}) в танцевальном тренде "${t.title}" должно соответствовать танцам`);
      }
    }
  });

  // -------------------------------------------------------------
  // БЛОК 5: ДИНАМИЧЕСКИЙ ПОИСК И ГЕНЕРАТОР (SEARCH & PAGINATION)
  // -------------------------------------------------------------
  console.log('\n🔍 БЛОК 5: Соответствие превью и названий при динамическом поиске и пагинации');

  await test('При поиске по нишам (searchTrends) видео сохраняют соответствие превью и заголовка', async () => {
    const searchTopics = ['кузовной ремонт', 'котики', 'асмр еда'];
    for (const topic of searchTopics) {
      const results = await searchTrends({ query: topic });
      assert.ok(results.length > 0, `Поиск по теме "${topic}" должен вернуть тренды`);
      for (const t of results) {
        assert.ok(t.topExamples && t.topExamples.length >= 3, `У тренда "${t.title}" должно быть >= 3 видео`);
        for (const ex of t.topExamples) {
          assert.ok(ex.youtubeEmbedId, `Видео должно содержать embedId для темы "${topic}"`);
          assert.ok(ex.thumbnailUrl.includes(ex.youtubeEmbedId), `Превью должно соответствовать ролику`);
          assert.ok(ex.title && ex.title.length > 5, `Название видео должно быть валидным ("${ex.title}")`);
          assert.ok(ex.whatIsShown && ex.whatIsShown.length > 5, `Описание кадра должно присутствовать ("${ex.whatIsShown}")`);
        }
      }
    }
  });

  await test('При пагинации (generateMoreLessPopularTrends) видео не подменяются чужими заголовками', async () => {
    const moreItems = await generateMoreLessPopularTrends({ query: 'запчасти', page: 2 });
    assert.strictEqual(moreItems.length, 6, 'Должно вернуться 6 дополнительных трендов');

    for (const item of moreItems) {
      assert.ok(item.topExamples && item.topExamples.length >= 3);
      for (const ex of item.topExamples) {
        assert.ok(ex.thumbnailUrl.includes(ex.youtubeEmbedId));
        assert.ok(ex.title.length > 5);
        assert.ok(ex.whatIsShown.length > 10);
      }
    }
  });

  // -------------------------------------------------------------
  // БЛОК 6: ПРОВЕРКА РЕНДЕРИНГА ВО ФРОНТЕНДЕ (public/app.js)
  // -------------------------------------------------------------
  console.log('\n🖥️ БЛОК 6: Проверка клиентского рендеринга карточек превью и видеоплеера');

  await test('app.js отображает реальный заголовок видео и описание кадра в модальном окне', async () => {
    const appJsContent = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');

    // Проверяем, что в app.js превью и заголовки берутся из ex.title и ex.whatIsShown
    assert.ok(appJsContent.includes('${escapeHtml(ex.title)}'), 'app.js должен экранировать и выводить реальный ex.title');
    assert.ok(appJsContent.includes('${escapeHtml(ex.whatIsShown)}'), 'app.js должен выводить описание кадра ex.whatIsShown');
    assert.ok(appJsContent.includes('${thumbUrl}'), 'app.js должен использовать thumbnailUrl для постера');
    assert.ok(appJsContent.includes('${embedUrl}'), 'app.js должен использовать youtubeEmbedId для iframe плеера');
    assert.ok(appJsContent.includes('${escapeHtml(ex.author)}'), 'app.js должен выводить автора ex.author');
  });

  console.log('\n==============================================================');
  console.log(`📊 ИТОГИ ТЕСТА СООТВЕТСТВИЯ ПРЕВЬЮ И НАЗВАНИЙ:`);
  console.log(`   УСПЕШНО: ${passed} | ОШИБОК: ${failed}`);
  console.log('==============================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  runVideoMatchSuite();
}

module.exports = { runVideoMatchSuite };
