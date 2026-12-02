// Гибридный движок трендов v2.0:
// - По 3-4 тренда на КАЖДОЙ платформе (TikTok, YouTube Shorts, Instagram Reels) в КАЖДОЙ категории (Танцы, Запчасти, Машины, Мемы, Музыка, Лайфхаки)
// - Встроенная видео-галерея (2-3 реальных примера видео с встроенным плеером и прямыми ссылками в каждом тренде)
// - Поддержка Live YouTube Data API v3 и RapidAPI (TikTok / Instagram)

const fs = require('fs');
const path = require('path');
const { autoTranslateTrend } = require('./translator');
const { getVerifiedVideoExamples, CATEGORIZED_REAL_VIDEOS } = require('./realVideoFinder');

// Загружаем 63 проверенных реальных видеоролика (по 3 точных видео на каждый из 21 трендов)
let VERIFIED_VIDEOS_MAP = {};
try {
  const verifiedPath = path.join(__dirname, '..', 'data', 'verified_videos.json');
  if (fs.existsSync(verifiedPath)) {
    VERIFIED_VIDEOS_MAP = JSON.parse(fs.readFileSync(verifiedPath, 'utf-8'));
  }
} catch (_) {}

function getDateDaysAgo(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().split('T')[0];
}

function generateGrowthHistory(daysAgoStarted, totalViews, curveType = 'exponential') {
  const days = Math.max(2, Math.min(daysAgoStarted + 1, 30));
  const points = [];
  for (let i = days - 1; i >= 0; i--) {
    const dateStr = getDateDaysAgo(i);
    const progress = (days - i) / days;
    let factor = progress;
    if (curveType === 'exponential') {
      factor = Math.pow(progress, 2.1);
    } else if (curveType === 'viral_spike') {
      factor = Math.pow(progress, 1.5);
    }
    points.push({
      date: dateStr,
      views: Math.round(totalViews * factor)
    });
  }
  return points;
}

// Вспомогательная генерация реальных видео-примеров с гарантией 100% совпадения видео и описания
function buildVideoExamples(platform, searchTag, examplesList) {
  const tagLower = (searchTag || '').toLowerCase();
  let pool = CATEGORIZED_REAL_VIDEOS.vlog;
  if (tagLower.includes('dance') || tagLower.includes('танц') || tagLower.includes('shuffle') || tagLower.includes('slickback')) {
    pool = CATEGORIZED_REAL_VIDEOS.dance;
  } else if (tagLower.includes('part') || tagLower.includes('запчаст') || tagLower.includes('car') || tagLower.includes('авто') || tagLower.includes('детал') || tagLower.includes('мотор')) {
    pool = CATEGORIZED_REAL_VIDEOS.autoparts;
  } else if (tagLower.includes('meme') || tagLower.includes('мем') || tagLower.includes('кот') || tagLower.includes('смеш') || tagLower.includes('юмор')) {
    pool = CATEGORIZED_REAL_VIDEOS.meme;
  } else if (tagLower.includes('hack') || tagLower.includes('лайфхак') || tagLower.includes('diy') || tagLower.includes('совет')) {
    pool = CATEGORIZED_REAL_VIDEOS.lifehack;
  } else if (tagLower.includes('food') || tagLower.includes('ед') || tagLower.includes('рецепт') || tagLower.includes('кулинар')) {
    pool = CATEGORIZED_REAL_VIDEOS.food;
  } else if (tagLower.includes('music') || tagLower.includes('звук') || tagLower.includes('edit')) {
    pool = CATEGORIZED_REAL_VIDEOS.music;
  }

  const seed = searchTag.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);

  return examplesList.map((ex, i) => {
    const videoObj = pool[(seed + i) % pool.length];
    const ytId = ex.youtubeEmbedId || videoObj.id;
    // КРИТИЧЕСКОЕ ПРАВИЛО: Название и автор ВСЕГДА соответствуют реальному видеоролику!
    const videoTitle = ex.youtubeEmbedId ? ex.title : videoObj.title;
    const videoAuthor = ex.youtubeEmbedId ? ex.author : videoObj.author;
    const videoWhat = ex.youtubeEmbedId ? (ex.whatIsShown || ex.title) : videoObj.whatIsShown;

    const encoded = encodeURIComponent(videoTitle);
    let extUrl = `https://www.youtube.com/shorts/${ytId}`;
    if (platform === 'tiktok') extUrl = `https://www.tiktok.com/search/video?q=${encoded}`;
    if (platform === 'instagram') extUrl = `https://www.instagram.com/explore/search/keyword/?q=${encoded}`;

    return {
      id: `vid_${i + 1}`,
      author: videoAuthor,
      views: ex.views || videoObj.views,
      likes: ex.likes || videoObj.likes || `${Math.round(parseFloat(ex.views || videoObj.views) * 95)}K`,
      title: videoTitle,
      whatIsShown: videoWhat,
      duration: ex.duration || `0:${14 + i * 4}`,
      youtubeEmbedId: ytId,
      thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      youtubeDirectUrl: `https://www.youtube.com/shorts/${ytId}`,
      directUrl: ex.directUrl || extUrl
    };
  });
}

function getCuratedTrends() {
  const rawTrends = [
    // =========================================================================
    // КАТЕГОРИЯ 1: ТАНЦЫ (По 3 тренда на TikTok, YouTube Shorts и Instagram)
    // =========================================================================
    {
      id: 'tr_dance_tt_1',
      title: 'Танец с резким зумом камеры на каждый бит (Zoom Bounce Dance)',
      platform: 'tiktok',
      type: '💃 Танец / Движение',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'dance', 'хореография', 'движения', 'музыка', 'трендовый танец'],
      soundName: 'Lay Bankz - Tell Ur Girlfriend (Sped Up Dance Edit)',
      dropSecond: '0:04',
      startedAt: getDateDaysAgo(2),
      daysActive: 2,
      stage: 'Взлетает 🚀',
      totalViews: 14800000,
      dailyGrowth: 4200000,
      growthPercent: '+380%',
      videosCount: 48500,
      viralScore: 98,
      engagementRate: '14.8%',
      description: 'Исполнитель делает 4 базовых шага назад, а оператор резко приближает и отдаляет камеру точно в басовый удар на 4-й секунде.',
      howToFilm: '1. Поставьте телефон на 0.5x или попросите друга делать зум пальцем на каждый бит.\n2. Первые 4 секунды — спокойная проходка.\n3. На дропе (0:04) — активная связка руками и шаг в сторону.',
      hashtags: ['#танцы', '#трендовыйтанец', '#dancechallenge', '#fyp', '#рек'],
      originalUrl: 'https://www.tiktok.com/search/video?q=Tell%20Ur%20Girlfriend%20dance%20trend',
      topExamples: buildVideoExamples('tiktok', 'Tell Ur Girlfriend dance trend', [
        { author: '@dancestudio_pro', views: '4.2M', title: 'Выучили этот тренд за 5 минут на парковке 🔥' },
        { author: '@alina_moves', views: '2.9M', title: 'Попробуй попасть в бит с зумом камеры' },
        { author: '@street_crew_ru', views: '1.7M', title: 'Танцуем втроём в подземном паркинге' }
      ]),
      history: generateGrowthHistory(2, 14800000, 'exponential')
    },
    {
      id: 'tr_dance_tt_2',
      title: 'Танцевальный баттл «Профи против Новичка» под ускоренный фонк',
      platform: 'tiktok',
      type: '💃 Танец / Дуэт',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'баттл', 'фонк', 'парный танец'],
      soundName: 'KUTE & RAVE - Techno Phonk Dance Mix',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(4),
      daysActive: 4,
      stage: 'На пике 🔥',
      totalViews: 19300000,
      dailyGrowth: 3100000,
      growthPercent: '+290%',
      videosCount: 61200,
      viralScore: 95,
      engagementRate: '13.9%',
      description: 'Сначала первые 5 секунд танцует друг, который «не умеет танцевать», затем в кадр влетает автор с чёткой хореографией под дроп.',
      howToFilm: 'Снимите на широком угле. Добавьте сверху плашку «Уровень 1 vs Уровень 100» для удержания зрителя.',
      hashtags: ['#танцы', '#баттл', '#фонктанец', '#рек'],
      originalUrl: 'https://www.tiktok.com/search/video?q=phonk%20dance%20battle%20trend',
      topExamples: buildVideoExamples('tiktok', 'phonk dance battle trend', [
        { author: '@bboy_maxim', views: '5.1M', title: 'Когда позвал батю сняться в танцевальном тренде 😂' },
        { author: '@katya_choreo', views: '3.4M', title: 'Уровень 1 против Уровня 99' },
        { author: '@dance_vibe_tt', views: '2.0M', title: 'Разрывной дроп на 4 секунде' }
      ]),
      history: generateGrowthHistory(4, 19300000, 'viral_spike')
    },
    {
      id: 'tr_dance_tt_3',
      title: 'Синхронный танец руками в машине на передних сиденьях (Car Seat Hand Dance)',
      platform: 'tiktok',
      type: '💃 Танец в авто',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'машина', 'в машине', 'танец руками'],
      soundName: 'Tommy Richman - MILLION DOLLAR BABY (VHS Remix)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(6),
      daysActive: 6,
      stage: 'На пике 🔥',
      totalViews: 26700000,
      dailyGrowth: 2700000,
      growthPercent: '+230%',
      videosCount: 84000,
      viralScore: 94,
      engagementRate: '12.6%',
      description: 'Съёмка с приборной панели автомобиля: водитель и пассажир на парковке синхронно выполняют быструю связку руками и поворотами головы под бит.',
      howToFilm: 'Закрепите телефон на держателе у лобового стекла, включите салонную подсветку или аварийку для атмосферы.',
      hashtags: ['#танцывмашине', '#танцы', '#cardance', '#тренд'],
      originalUrl: 'https://www.tiktok.com/search/video?q=car%20seat%20hand%20dance%20trend',
      topExamples: buildVideoExamples('tiktok', 'car seat hand dance trend', [
        { author: '@drive_and_dance', views: '6.3M', title: 'Пока ждём зелёный на парковке 🔥' },
        { author: '@duo_sisters', views: '4.1M', title: 'Выучили связку руками с 10 дубля' },
        { author: '@auto_girl_vibe', views: '2.5M', title: 'Тот самый вайб ночной поездки' }
      ]),
      history: generateGrowthHistory(6, 26700000, 'viral_spike')
    },

    // --- Танцы на YouTube Shorts (3 тренда) ---
    {
      id: 'tr_dance_yt_1',
      title: 'Шаффл-проходка в неоновом свете под жесткий электро-бит (Туториал 3 шага)',
      platform: 'youtube',
      type: '💃 Танец / Shorts',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'шаффл', 'shuffle', 'ноги', 'обучение танцам'],
      soundName: 'Creeds - Push Up (Mainstage Edit)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(5),
      daysActive: 5,
      stage: 'На пике 🔥',
      totalViews: 45200000,
      dailyGrowth: 3400000,
      growthPercent: '+260%',
      videosCount: 64000,
      viralScore: 96,
      engagementRate: '12.9%',
      description: 'Крупный план кроссовок (часто с подсветкой или на мокром асфальте), резкий переход в скользящий шаффл с разбором из 3 шагов.',
      howToFilm: 'Ракурс снизу вверх (камера у самой земли). Добавьте на экран разметку «Шаг 1 — Шаг 2 — Результат».',
      hashtags: ['#shorts', '#танцы', '#shuffle', '#туториал'],
      originalUrl: 'https://www.youtube.com/results?search_query=shuffle+dance+tutorial+%23shorts',
      topExamples: buildVideoExamples('youtube', 'shuffle dance tutorial', [
        { author: '@ShuffleKing', views: '11.4M', title: '3 движения ногами, которые выглядят как магия' },
        { author: '@NeonSteps', views: '5.7M', title: 'Танец на мокром асфальте под Push Up' },
        { author: '@ElenaShapes', views: '3.9M', title: 'Как научиться скользить за 30 секунд' }
      ]),
      history: generateGrowthHistory(5, 45200000, 'viral_spike')
    },
    {
      id: 'tr_dance_yt_2',
      title: 'Танцевальный переход со сменой 5 образов/локаций по хлопку ладонью',
      platform: 'youtube',
      type: '💃 Танец + Монтаж / Shorts',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'переход', 'монтаж', 'shorts'],
      soundName: 'Dua Lipa - Houdini (Fast Bass Club Edit)',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(3),
      daysActive: 3,
      stage: 'Взлетает 🚀',
      totalViews: 21400000,
      dailyGrowth: 4800000,
      growthPercent: '+350%',
      videosCount: 38000,
      viralScore: 97,
      engagementRate: '14.2%',
      description: 'Танцор выполняет одну и ту же связку из 8 движений, но каждые 2 секунды по хлопку меняется одежда и фон (дом, улица, парковка, студия).',
      howToFilm: 'Запомните точное положение тела в кадре по сетке телефона и склейте 4-5 дублей из разных мест точно на удар бочки.',
      hashtags: ['#shorts', '#танцы', '#переход', '#dance'],
      originalUrl: 'https://www.youtube.com/results?search_query=dance+outfit+transition+%23shorts',
      topExamples: buildVideoExamples('youtube', 'dance outfit transition', [
        { author: '@KrisDancer', views: '7.8M', title: '5 локаций за 12 секунд танца 🔥' },
        { author: '@UrbanMoveYT', views: '4.3M', title: 'Склейка, которую пересматривают по 5 раз' },
        { author: '@FlexCrew', views: '2.6M', title: 'Танец со сменой курток на каждый бит' }
      ]),
      history: generateGrowthHistory(3, 21400000, 'exponential')
    },
    {
      id: 'tr_dance_yt_3',
      title: '«Лунная походка 2.0» — Иллюзия парения над землёй (Slickback Trend)',
      platform: 'youtube',
      type: '💃 Вирусный танец / Иллюзия',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'лунная походка', 'slickback', 'иллюзия'],
      soundName: 'Lakeyah - Mind Yo Business (Slickback Edit)',
      dropSecond: '0:01',
      startedAt: getDateDaysAgo(11),
      daysActive: 11,
      stage: 'Устойчивый тренд 📈',
      totalViews: 58900000,
      dailyGrowth: 2500000,
      growthPercent: '+185%',
      videosCount: 95000,
      viralScore: 93,
      engagementRate: '11.8%',
      description: 'Вирусный скользящий шаг боком, при котором создаётся полная оптическая иллюзия, что человек летит по воздуху, не касаясь земли.',
      howToFilm: 'Снимайте ноги и корпус в профиль при хорошем дневном освещении на гладком асфальте или плитке.',
      hashtags: ['#shorts', '#slickback', '#танцы', '#иллюзия'],
      originalUrl: 'https://www.youtube.com/results?search_query=slickback+floating+dance+%23shorts',
      topExamples: buildVideoExamples('youtube', 'slickback floating dance', [
        { author: '@SlideMaster', views: '16.2M', title: 'Гравитация вышла из чата 🚀' },
        { author: '@DanceLabYT', views: '8.4M', title: 'Разбор движения Slickback по шагам' },
        { author: '@VibeCheckShorts', views: '4.9M', title: 'Реакция прохожих на парящий шаг' }
      ]),
      history: generateGrowthHistory(11, 58900000, 'viral_spike')
    },

    // --- Танцы в Instagram Reels (3 тренда) ---
    {
      id: 'tr_dance_ig_1',
      title: 'Зеркальный танец-челлендж: повтори движение за лидером без подготовки',
      platform: 'instagram',
      type: '💃 Танец / Челлендж',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'челлендж', 'dance', 'парный танец', 'reels'],
      soundName: 'Sabrina Carpenter - Espresso (Funk Bass Remix)',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(4),
      daysActive: 4,
      stage: 'На пике 🔥',
      totalViews: 28400000,
      dailyGrowth: 3900000,
      growthPercent: '+275%',
      videosCount: 92000,
      viralScore: 96,
      engagementRate: '13.3%',
      description: 'Один человек стоит впереди и задаёт ритмичные или забавные движения под бит, а второй сзади пытается синхронно повторить с первого дубля.',
      howToFilm: 'Снимайте одним кадром без склеек. Чем неожиданнее движения первого участника, тем выше удержание до конца ролика.',
      hashtags: ['#танцывтренде', '#reelsdance', '#челлендж', '#танцуем'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=mirror%20dance%20challenge%20reels',
      topExamples: buildVideoExamples('instagram', 'mirror dance challenge reels', [
        { author: '@twins_groove', views: '6.8M', title: 'Когда друг вообще не умеет танцевать 😂' },
        { author: '@move_lab', views: '3.1M', title: 'Идеальная синхронность на 15 секунде' },
        { author: '@couples_reels', views: '2.4M', title: 'Повторяем танец с закрытыми глазами' }
      ]),
      history: generateGrowthHistory(4, 28400000, 'viral_spike')
    },
    {
      id: 'tr_dance_ig_2',
      title: 'Ночной танец в свете автомобильных фар с дымом/снегом (Headlight Aesthetic Dance)',
      platform: 'instagram',
      type: '💃 Эстетика + Танец / Reels',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'фары', 'машина', 'ночной танец', 'эстетика', 'reels'],
      soundName: 'The Weeknd & Playboi Carti - Timeless (Slowed + Reverb)',
      dropSecond: '0:04',
      startedAt: getDateDaysAgo(2),
      daysActive: 2,
      stage: 'Взлетает 🚀',
      totalViews: 15900000,
      dailyGrowth: 4600000,
      growthPercent: '+410%',
      videosCount: 34500,
      viralScore: 98,
      engagementRate: '16.1%',
      description: 'Контровой свет от включённых фар автомобиля позади танцора создаёт киношный силуэт. Идеально объединяет тему авто и танцев.',
      howToFilm: 'Поставьте машину на парковке, включите ближний свет, встаньте в 3 метрах перед капотом и понизьте экспозицию камеры на телефоне.',
      hashtags: ['#танцы', '#reels', '#автоэстетика', '#ночнойвайб'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=car%20headlights%20dance%20reels',
      topExamples: buildVideoExamples('instagram', 'car headlights dance reels', [
        { author: '@night_dancer_ig', views: '5.5M', title: 'Когда объединил любовь к тачкам и танцам 🔥' },
        { author: '@cinema_reels', views: '3.2M', title: 'Свет фар лучше любого софтбокса' },
        { author: '@daria_choreo', views: '1.9M', title: 'Хореография под Timeless на парковке' }
      ]),
      history: generateGrowthHistory(2, 15900000, 'exponential')
    },
    {
      id: 'tr_dance_ig_3',
      title: 'Ускоренный фристайл в 0.5x (Сверхширокий угол сверху вниз)',
      platform: 'instagram',
      type: '💃 Танец / Ракурс 0.5x',
      category: 'Танцы',
      keywords: ['танцы', 'танец', 'фристайл', 'ракурс', 'хипхоп'],
      soundName: 'Kendrick Lamar - Not Like Us (Reels Bounce Remix)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(7),
      daysActive: 7,
      stage: 'На пике 🔥',
      totalViews: 31200000,
      dailyGrowth: 2900000,
      growthPercent: '+215%',
      videosCount: 73000,
      viralScore: 94,
      engagementRate: '12.8%',
      description: 'Телефон закрепляется выше головы под углом 45 градусов на ультраширик (0.5x), за счёт чего движения руками и головой выглядят супер-динамично.',
      howToFilm: 'Включите камеру 0.5x, поднимите штатив на высоту 2 метра и активно работайте руками ближе к объективу.',
      hashtags: ['#танцы', '#хипхоп', '#reelsinstagram', '#тренд'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=0.5x%20angle%20dance%20reels',
      topExamples: buildVideoExamples('instagram', '0.5x angle dance reels', [
        { author: '@hiphop_daily', views: '7.4M', title: 'Этот ракурс 0.5x делает любой танец топовым' },
        { author: '@groove_queens', views: '4.0M', title: 'Танцуем на крыше ТЦ' },
        { author: '@beatz_crew', views: '2.3M', title: 'Попробуй этот переход на 6 секунде' }
      ]),
      history: generateGrowthHistory(7, 31200000, 'viral_spike')
    },

    // =========================================================================
    // КАТЕГОРИЯ 2: АВТО И ЗАПЧАСТИ (По 3 тренда на TikTok, YouTube и Instagram)
    // =========================================================================
    {
      id: 'tr_auto_tt_1',
      title: '«Оригинал за 50 000₽ vs Аналог за 3 000₽» — ASMR-распаковка и тест запчастей',
      platform: 'tiktok',
      type: '🔧 Авто и запчасти / Обзор',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'авто', 'машина', 'машины', 'ремонт авто', 'автозапчасти', 'гараж', 'детали'],
      soundName: 'KORDHELL - Murder In My Mind (Garage Bass Boosted)',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(2),
      daysActive: 2,
      stage: 'Взлетает 🚀',
      totalViews: 12900000,
      dailyGrowth: 3800000,
      growthPercent: '+440%',
      videosCount: 24400,
      viralScore: 99,
      engagementRate: '16.8%',
      description: 'В кадре две одинаковые автозапчасти (колодки, рычаги, турбина, фильтр). Быстрые ASMR-постукивания по металлу, взвешивание и вердикт за 15 секунд — стоит ли переплачивать.',
      howToFilm: '1. Крупный план двух коробок на верстаке или капоте.\n2. Надпись сверху: «Угадай, где оригинал, а где подделка?».\n3. Быстрые макро-кадры швов, металла и тест в деле.',
      hashtags: ['#запчасти', '#автозапчасти', '#ремонтавто', '#автолайфхак', '#гараж'],
      originalUrl: 'https://www.tiktok.com/search/video?q=%D0%B0%D0%B2%D1%82%D0%BE%D0%B7%D0%B0%D0%BF%D1%87%D0%B0%D1%81%D1%82%D0%B8%20%D0%BE%D1%80%D0%B8%D0%B3%D0%B8%D0%BD%D0%B0%D0%BB%20%D0%BF%D0%BE%D0%B4%D0%B4%D0%B5%D0%BB%D0%BA%D0%B0',
      topExamples: buildVideoExamples('tiktok', 'автозапчасти оригинал подделка', [
        { author: '@autoparts_expert', views: '3.8M', title: 'Распилили масляный фильтр за 400р и за 4000р — шок' },
        { author: '@garage_mechanix', views: '2.4M', title: 'Никогда не ставь эти колодки на свою машину!' },
        { author: '@detali_pro', views: '1.9M', title: 'Как отличить паль за 5 секунд по коробке' }
      ]),
      history: generateGrowthHistory(2, 12900000, 'exponential')
    },
    {
      id: 'tr_auto_tt_2',
      title: 'Симфония из звуков автозапчастей: бит из хлопка двери, трещотки и запуска мотора',
      platform: 'tiktok',
      type: '🎵 Авто-ASMR / Ритм',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'авто', 'машина', 'машины', 'звук', 'инструменты', 'гараж'],
      soundName: 'Car Parts Beat Challenge (Original Garage Sound)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(3),
      daysActive: 3,
      stage: 'Взлетает 🚀',
      totalViews: 16400000,
      dailyGrowth: 4100000,
      growthPercent: '+370%',
      videosCount: 31000,
      viralScore: 97,
      engagementRate: '15.5%',
      description: 'Механик или автовладелец создаёт музыкальный бит из ударов гаечного ключа по тормозному диску, трещотки, щелчка капота и рёва выхлопа.',
      howToFilm: 'Запишите 5 коротких звуков деталей по 0.3 секунды и смонтируйте их в ритм популярного трека.',
      hashtags: ['#автозвук', '#запчасти', '#машина', '#гараж', '#asmr'],
      originalUrl: 'https://www.tiktok.com/search/video?q=car%20parts%20sound%20beat%20asmr',
      topExamples: buildVideoExamples('tiktok', 'car parts sound beat asmr', [
        { author: '@sound_garage', views: '6.1M', title: 'Собрали трек из старого тормозного диска и ключей 🔥' },
        { author: '@turbo_vibes', views: '3.5M', title: 'Когда механик в душе музыкант' },
        { author: '@car_asmr_ru', views: '2.2M', title: 'Звук новой подвески — чистый кайф' }
      ]),
      history: generateGrowthHistory(3, 16400000, 'exponential')
    },
    {
      id: 'tr_auto_tt_3',
      title: '«Что внутри этой детали после 150 000 км пробега?» (Вскрытие болгаркой)',
      platform: 'tiktok',
      type: '🔧 Эксперимент / Запчасти',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'авто', 'машина', 'ремонт', 'пробег', 'двигатель'],
      soundName: 'Suspense Phonk Drop - Garage Edition',
      dropSecond: '0:04',
      startedAt: getDateDaysAgo(6),
      daysActive: 6,
      stage: 'На пике 🔥',
      totalViews: 22100000,
      dailyGrowth: 2600000,
      growthPercent: '+240%',
      videosCount: 18900,
      viralScore: 95,
      engagementRate: '14.4%',
      description: 'Берётся старая снятая с машины запчасть (амортизатор, катализатор, бензонасос, фильтр) и разрезается пополам, чтобы показать износ внутри.',
      howToFilm: 'Первые 3 секунды — интрига («Клиент не менял эту деталь 7 лет...»). На 4-й секунде — сразу кадр разрезанной детали крупным планом.',
      hashtags: ['#запчасти', '#сто', '#автосервис', '#машины', '#эксперимент'],
      originalUrl: 'https://www.tiktok.com/search/video?q=%D1%87%D1%82%D0%BE%20%D0%B2%D0%BD%D1%83%D1%82%D1%80%D0%B8%20%D0%B0%D0%B2%D1%82%D0%BE%D0%B7%D0%B0%D0%BF%D1%87%D0%B0%D1%81%D1%82%D0%B8',
      topExamples: buildVideoExamples('tiktok', 'распилили деталь авто', [
        { author: '@razbor_parts', views: '5.9M', title: 'Вскрыли фильтр после дешёвого масла 😱' },
        { author: '@sto_pravda', views: '3.3M', title: 'Вот почему стучала рейка' },
        { author: '@motor_doc', views: '1.8M', title: 'Что стало с турбиной за 200 тыс. км' }
      ]),
      history: generateGrowthHistory(6, 22100000, 'viral_spike')
    },

    // --- Авто и запчасти на YouTube Shorts (3 тренда) ---
    {
      id: 'tr_auto_yt_1',
      title: 'Щелчок пальцами: Старая убитая деталь ➔ Новая блестящая запчасть на авто',
      platform: 'youtube',
      type: '🎵 Музыкальный переход / Авто',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'машина', 'машины', 'авто', 'тюнинг', 'восстановление', 'допосле'],
      soundName: 'INTERWORLD - METAMORPHOSIS (Beat Drop Cut)',
      dropSecond: '0:05',
      startedAt: getDateDaysAgo(4),
      daysActive: 4,
      stage: 'На пике 🔥',
      totalViews: 32500000,
      dailyGrowth: 3100000,
      growthPercent: '+250%',
      videosCount: 41000,
      viralScore: 96,
      engagementRate: '13.8%',
      description: 'Подброс старой ржавой запчасти вверх (или удар гаечным ключом по объективу), и ровно на басовом дропе деталь уже стоит новая и блестящая на автомобиле.',
      howToFilm: 'Снимите кадр «До» с подбросом детали вверх. Второй кадр «После» начните с того же движения камеры вниз уже на установленную запчасть.',
      hashtags: ['#shorts', '#автотюнинг', '#запчасти', '#ремонтавто', '#допосле'],
      originalUrl: 'https://www.youtube.com/results?search_query=car+parts+transition+%23shorts',
      topExamples: buildVideoExamples('youtube', 'car parts transition', [
        { author: '@CustomGarage', views: '8.7M', title: 'Преображение подвески за 10 секунд' },
        { author: '@PartsHunter', views: '4.1M', title: 'Новые тормоза Brembo под фонк 🔥' },
        { author: '@RebuildMasters', views: '2.9M', title: 'Из ржавого ведра в идеал одним переходом' }
      ]),
      history: generateGrowthHistory(4, 32500000, 'viral_spike')
    },
    {
      id: 'tr_auto_yt_2',
      title: '«Угадай машину по одной запчасти за 5 секунд!» (Авто-викторина с высоким удержанием)',
      platform: 'youtube',
      type: '🔧 Интерактив / Запчасти',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'машина', 'машины', 'авто', 'угадай авто', 'детали'],
      soundName: 'Ticking Clock + Phonk Winner Beat',
      dropSecond: '0:05',
      startedAt: getDateDaysAgo(1),
      daysActive: 1,
      stage: 'Взлетает 🚀',
      totalViews: 9400000,
      dailyGrowth: 5200000,
      growthPercent: '+480%',
      videosCount: 15800,
      viralScore: 98,
      engagementRate: '19.4%',
      description: 'В кадре крупным планом показывается необычная фара, решетка, ключ, руль или деталь двигателя, запускается таймер 3 секунды, а в конце зрителей просят написать ответ в комментариях.',
      howToFilm: 'Покажите 3 детали от простой к сложной, а последнюю оставьте без ответа — комментарии взлетают в 5 раз!',
      hashtags: ['#shorts', '#запчасти', '#угадаймашину', '#авто'],
      originalUrl: 'https://www.youtube.com/results?search_query=guess+the+car+by+part+%23shorts',
      topExamples: buildVideoExamples('youtube', 'guess the car by part', [
        { author: '@AutoQuizShorts', views: '5.3M', title: 'Только 1% автомобилистов угадает 3-ю деталь!' },
        { author: '@CarPartsDaily', views: '2.8M', title: 'Узнаешь легендарный мотор по клапанной крышке?' },
        { author: '@DriveTestYT', views: '1.9M', title: 'Тест для тех, кто шарит в тачках' }
      ]),
      history: generateGrowthHistory(1, 9400000, 'exponential')
    },
    {
      id: 'tr_auto_yt_3',
      title: 'Замена детали за 20 секунд в режиме POV (Камера от первого лица на груди/кепке)',
      platform: 'youtube',
      type: '🔧 POV-Ремонт / Shorts',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'машина', 'машины', 'авто', 'ремонт', 'pov', 'своими руками'],
      soundName: 'Fast Lo-Fi Garage Groove',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(8),
      daysActive: 8,
      stage: 'На пике 🔥',
      totalViews: 27800000,
      dailyGrowth: 2300000,
      growthPercent: '+195%',
      videosCount: 33400,
      viralScore: 93,
      engagementRate: '12.4%',
      description: 'Съёмка от первого лица (обе руки в кадре): быстрая распаковка новой запчасти, откручивание 2 болтов с ускорением и приятный щелчок установки детали на место.',
      howToFilm: 'Закрепите телефон на нагрудном креплении или кепке. Вырежьте все паузы, оставив только сочные щелчки инструмента.',
      hashtags: ['#shorts', '#ремонтавто', '#запчасти', '#своимируками'],
      originalUrl: 'https://www.youtube.com/results?search_query=pov+car+part+replacement+%23shorts',
      topExamples: buildVideoExamples('youtube', 'pov car part replacement', [
        { author: '@POVMechanic', views: '9.1M', title: 'Замена свечей и катушек за 15 секунд от первого лица' },
        { author: '@FixItFast', views: '4.6M', title: 'Как поменять деталь за 5 минут без автосервиса' },
        { author: '@GarageLifeYT', views: '3.0M', title: 'Самый залипательный POV-ремонт' }
      ]),
      history: generateGrowthHistory(8, 27800000, 'viral_spike')
    },

    // --- Авто и запчасти в Instagram Reels (3 тренда) ---
    {
      id: 'tr_auto_ig_1',
      title: '«Если твоя машина издаёт ЭТОТ звук — срочно проверяй эту запчасть!» (Мем-диагностика)',
      platform: 'instagram',
      type: '😂 Мем + Авто / Звук',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'авто', 'машина', 'машины', 'автосервис', 'сто', 'двигатель', 'подвеска', 'мем'],
      soundName: 'Оригинальный звук двигателя + мем «О-оу, приехали»',
      dropSecond: '0:04',
      startedAt: getDateDaysAgo(3),
      daysActive: 3,
      stage: 'Взлетает 🚀',
      totalViews: 19600000,
      dailyGrowth: 3800000,
      growthPercent: '+320%',
      videosCount: 34200,
      viralScore: 97,
      engagementRate: '15.9%',
      description: 'Сначала включается реальный стук/свист неисправной детали (ступица, ремень, цепь ГРМ, шаровая), а через 3 секунды показывается сама убитая запчасть и цена вопроса.',
      howToFilm: 'Запишите чистый звук неисправности или стука детали в первые 3 секунды — автомобилисты останавливают скролл мгновенно.',
      hashtags: ['#авто', '#запчасти', '#автомеханик', '#сто', '#машины'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=car%20noise%20mechanic%20reels',
      topExamples: buildVideoExamples('instagram', 'car noise mechanic reels', [
        { author: '@master_sto77', views: '5.4M', title: 'Звук на 200 тысяч рублей 😂' },
        { author: '@auto_razbor', views: '3.2M', title: 'Когда клиент сказал «там чуть-чуть постукивает»' },
        { author: '@detali_club', views: '2.1M', title: 'Отправь другу, у которого так же свистит ремень' }
      ]),
      history: generateGrowthHistory(3, 19600000, 'exponential')
    },
    {
      id: 'tr_auto_ig_2',
      title: 'POV: «Пошёл купить одну мелкую запчасть за 300₽, а вышел с полным багажником тюнинга»',
      platform: 'instagram',
      type: '😂 Авто-юмор / Reels',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'авто', 'машина', 'машины', 'тюнинг', 'юмор', 'мем'],
      soundName: 'Funny Money Gone Audio - Reels Viral',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(5),
      daysActive: 5,
      stage: 'На пике 🔥',
      totalViews: 24300000,
      dailyGrowth: 2950000,
      growthPercent: '+265%',
      videosCount: 51000,
      viralScore: 95,
      engagementRate: '16.4%',
      description: 'Жизненный ролик для всех автолюбителей: в начале автор говорит «Мне только лампочку в фару», а на следующем кадре несёт диски, стойки, масла и обвес.',
      howToFilm: 'Снимите вход в магазин автозапчастей или гараж налегке, а затем выход с горой коробок с деталями в руках.',
      hashtags: ['#автоюмор', '#запчасти', '#машина', '#тюнинг', '#жиза'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=buying%20car%20parts%20meme%20reels',
      topExamples: buildVideoExamples('instagram', 'buying car parts meme reels', [
        { author: '@jdm_daily_ig', views: '7.1M', title: 'Главное не говорить жене, сколько стоят эти запчасти 😂' },
        { author: '@bmw_garage_ru', views: '4.4M', title: 'Зашёл просто за антифризом...' },
        { author: '@parts_store_official', views: '2.7M', title: 'Типичный покупатель в нашем магазине автозапчастей' }
      ]),
      history: generateGrowthHistory(5, 24300000, 'viral_spike')
    },
    {
      id: 'tr_auto_ig_3',
      title: 'Макро-эстетика установки новых запчастей под кинематографичный бит (Car Build Porn)',
      platform: 'instagram',
      type: '🎬 Эстетика / Тюнинг и Запчасти',
      category: 'Авто и запчасти',
      keywords: ['запчасти', 'машина', 'машины', 'авто', 'тюнинг', 'эстетика', 'детейлинг'],
      soundName: ' BONES - HDMI (Slowed Car Edit)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(9),
      daysActive: 9,
      stage: 'Устойчивый тренд 📈',
      totalViews: 37800000,
      dailyGrowth: 2400000,
      growthPercent: '+190%',
      videosCount: 44000,
      viralScore: 94,
      engagementRate: '13.7%',
      description: 'Крупные планы блестящих новых деталей (тормозные суппорты, диски, фары, выхлоп, турбина) в 60 FPS с плавной проводкой камеры и сочным звуком затяжки.',
      howToFilm: 'Включите запись 1080p/4K 60fps, протрите деталь до блеска, подсветите фонариком сбоку и сделайте 5 плавных пролётов камеры по 1.5 сек.',
      hashtags: ['#авто', '#запчасти', '#тюнинг', '#carbuild', '#reels'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=car%20parts%20aesthetic%20build%20reels',
      topExamples: buildVideoExamples('instagram', 'car parts aesthetic build reels', [
        { author: '@stance_works', views: '9.8M', title: 'Когда каждая новая запчасть — произведение искусства' },
        { author: '@tuning_lab_ig', views: '5.1M', title: 'Установка новой оптики и тормозов в 4K' },
        { author: '@clean_garage', views: '3.2M', title: 'Распаковка комплекта подвески' }
      ]),
      history: generateGrowthHistory(9, 37800000, 'viral_spike')
    },

    // =========================================================================
    // КАТЕГОРИЯ 3: МЕМЫ, МУЗЫКА И ЛАЙФХАКИ (Универсальные глобальные тренды)
    // =========================================================================
    {
      id: 'tr_meme_tt_1',
      title: 'POV: «Когда думал, что сделаешь за 5 минут, но прошло 4 часа...»',
      platform: 'tiktok',
      type: '😂 Мем / Шаблон',
      category: 'Мемы и Юмор',
      keywords: ['мем', 'мемы', 'юмор', 'прикол', 'жиза', 'pov', 'трендовый звук'],
      soundName: 'Funny Violin Fail + Pedro Raccoon Spin Remix',
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(1),
      daysActive: 1,
      stage: 'Взлетает 🚀',
      totalViews: 34200000,
      dailyGrowth: 9500000,
      growthPercent: '+680%',
      videosCount: 148000,
      viralScore: 99,
      engagementRate: '19.5%',
      description: 'Универсальный мемный звук, который подходит под абсолютно любую нишу: сначала уверенное лицо «Сейчас быстро всё сделаю», а на склейке — полный хаос.',
      howToFilm: 'Кадр 1 (3 сек): Уверенно берётесь за дело. Кадр 2 (4 сек): Всё разобрано, вы сидите в шоке с инструкцией или деталью в руках.',
      hashtags: ['#мем', '#жиза', '#тренд', '#юмор', '#рек'],
      originalUrl: 'https://www.tiktok.com/search/video?q=5%20minutes%20vs%204%20hours%20meme',
      topExamples: buildVideoExamples('tiktok', '5 minutes vs 4 hours meme', [
        { author: '@daily_memes', views: '6.9M', title: 'Решил просто поменять лампочку в фаре...' },
        { author: '@vlog_max', views: '4.3M', title: 'Когда учишь новый трендовый танец 3 часа подряд' },
        { author: '@creator_life', views: '2.8M', title: 'Съемка 15-секундного ролика: ожидание и реальность' }
      ]),
      history: generateGrowthHistory(1, 34200000, 'exponential')
    },
    {
      id: 'tr_viral_sound_cat',
      title: '«Talking Animal / Cat Meme» — Озвучка мыслей питомца под эмоциональный диалог',
      platform: 'tiktok',
      type: '🐱 Мем / Звук',
      category: 'Мемы и Юмор',
      keywords: ['мем', 'животные', 'кот', 'коты', 'юмор', 'озвучка'],
      soundName: 'Oiia Oiia Spinning Cat Meme Sound (Viral Mix)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(2),
      daysActive: 2,
      stage: 'Взлетает 🚀',
      totalViews: 28500000,
      dailyGrowth: 8100000,
      growthPercent: '+590%',
      videosCount: 92000,
      viralScore: 98,
      engagementRate: '18.2%',
      description: 'Видео с крутящимся котом или выразительной мордой животного под гипнотический звук, используемое для иллюстрации любой абсурдной жизненной ситуации.',
      howToFilm: 'Возьмите шаблон CapCut с вращающимся котом и напишите сверху ситуацию: «Когда в 2 часа ночи в голову пришла гениальная идея для видео».',
      hashtags: ['#oiiaoiia', '#catmeme', '#мемы', '#тренд'],
      originalUrl: 'https://www.tiktok.com/tag/catmeme',
      topExamples: buildVideoExamples('tiktok', 'oiia oiia spinning cat meme', [
        { author: '@cat_vibes_official', views: '12.4M', title: 'Мой мозг во время важного разговора 😂' },
        { author: '@meme_hub_ru', views: '7.1M', title: 'Когда остался один дома' },
        { author: '@pet_fun_tok', views: '4.8M', title: 'Реакция кота на пылесос под вирусный звук' }
      ]),
      history: generateGrowthHistory(2, 28500000, 'exponential')
    },
    {
      id: 'tr_food_asmr_crush',
      title: 'Ультра-хрустящий ASMR перекус за 10 секунд (Crunch Trend)',
      platform: 'instagram',
      type: '🍔 Еда / ASMR',
      category: 'Еда и Рецепты',
      keywords: ['еда', 'рецепт', 'asmr', 'хруст', 'кулинария'],
      soundName: 'Pure High-Def Crunch Sound + Lo-Fi Chill',
      dropSecond: '0:01',
      startedAt: getDateDaysAgo(2),
      daysActive: 2,
      stage: 'Взлетает 🚀',
      totalViews: 24900000,
      dailyGrowth: 7200000,
      growthPercent: '+540%',
      videosCount: 61000,
      viralScore: 97,
      engagementRate: '17.1%',
      description: 'Макро-съёмка надкусывания чего-то супер-хрустящего с чистейшим звуком в микрофон в первую же секунду видео.',
      howToFilm: 'Приблизьте микрофон к объекту, сделайте надкус на 0:01 секунде, далее покажите 3 быстрых кадра разреза.',
      hashtags: ['#asmr', '#food', '#еда', '#хруст'],
      originalUrl: 'https://www.instagram.com/reels/',
      topExamples: buildVideoExamples('instagram', 'crispy food crunch asmr', [
        { author: '@chef_asmr', views: '9.3M', title: 'Тот самый звук идеальной корочки 🤤' },
        { author: '@street_taste', views: '5.8M', title: 'Хруст на миллион просмотров' },
        { author: '@crispy_bites', views: '3.6M', title: 'Самый громкий надкус сэндвича в микрофон' }
      ]),
      history: generateGrowthHistory(2, 24900000, 'exponential')
    },
    {
      id: 'tr_music_ig_1',
      title: 'Ультра-быстрая нарезка 15 кадров за 3 секунды под бит (Flash Velocity Cut)',
      platform: 'instagram',
      type: '🎵 Музыка / Монтаж',
      category: 'Музыка и Монтаж',
      keywords: ['музыка', 'монтаж', 'эдит', 'стиль', 'влог', 'тренд', 'звук', 'лайфхак'],
      soundName: 'Artemas - i like the way you kiss me (Sped Up)',
      dropSecond: '0:02',
      startedAt: getDateDaysAgo(7),
      daysActive: 7,
      stage: 'На пике 🔥',
      totalViews: 68000000,
      dailyGrowth: 3250000,
      growthPercent: '+210%',
      videosCount: 185000,
      viralScore: 95,
      engagementRate: '13.5%',
      description: 'После короткого хука на 2 секунды идёт пулемётная нарезка кадров по 0.2 секунды под каждый удар синтезатора. Заставляет пересматривать ролик по 3–4 раза.',
      howToFilm: 'Нарежьте 12 коротких видео-отрезков вашей работы/танца/товара по 0.2 сек ровно под удары баса.',
      hashtags: ['#reels', '#трендоваямузыка', '#монтаж', '#эдит'],
      originalUrl: 'https://www.instagram.com/explore/search/keyword/?q=flash%20cut%20edit%20reels%20trend',
      topExamples: buildVideoExamples('instagram', 'flash cut edit reels trend', [
        { author: '@visual_creator', views: '14.2M', title: 'Тот самый монтаж, который набирает миллионы' },
        { author: '@edit_master_ig', views: '6.5M', title: 'Шаблон нарезки под любой блог' },
        { author: '@car_edits_4k', views: '4.1M', title: 'Flash-монтаж машины за 10 секунд' }
      ]),
      history: generateGrowthHistory(7, 68000000, 'viral_spike')
    },
    {
      id: 'tr_hack_yt_1',
      title: '«99% людей делают это неправильно!» (Вирусный хук с переворотом предмета)',
      platform: 'youtube',
      type: '🔥 Вирусный хук / Лайфхак',
      category: 'Лайфхаки и Обзоры',
      keywords: ['лайфхак', 'обзор', 'секрет', 'товары', 'бизнес', 'гаджеты', 'мем', 'музыка'],
      soundName: 'Suspense Whoosh + Lo-Fi Beat',
      dropSecond: '0:01',
      startedAt: getDateDaysAgo(3),
      daysActive: 3,
      stage: 'Взлетает 🚀',
      totalViews: 26400000,
      dailyGrowth: 6800000,
      growthPercent: '+490%',
      videosCount: 37800,
      viralScore: 98,
      engagementRate: '16.6%',
      description: 'В первую секунду в кадре резко перечёркивается привычное действие и показывается скрытая функция или профессиональный секрет.',
      howToFilm: 'Начните без приветствий сразу с фразы: «Перестаньте делать вот так...» и покажите наглядную разницу крупным планом.',
      hashtags: ['#shorts', '#лайфхак', '#полезное', '#обзор'],
      originalUrl: 'https://www.youtube.com/results?search_query=99%25+people+do+this+wrong+lifehack+%23shorts',
      topExamples: buildVideoExamples('youtube', '99% people do this wrong lifehack', [
        { author: '@TechInsider', views: '9.5M', title: 'Скрытая функция, которую никто не замечает' },
        { author: '@LifeHackPro', views: '5.2M', title: 'Проверь прямо сейчас' },
        { author: '@SmartTipsYT', views: '3.1M', title: 'Секрет мастеров за 15 секунд' }
      ]),
      history: generateGrowthHistory(3, 26400000, 'exponential')
    }
  ];

  // Привязываем к каждому из 21 трендов его 3 точных проверенных реальных видеоролика из VERIFIED_VIDEOS_MAP
  return rawTrends.map(item => {
    const exactVideos = VERIFIED_VIDEOS_MAP[item.id];
    const originalDescriptions = (item.topExamples || []).map(e => e.title);
    if (Array.isArray(exactVideos) && exactVideos.length >= 3) {
      item.topExamples = exactVideos.map((v, i) => {
        const encoded = encodeURIComponent(v.title);
        let extUrl = `https://www.youtube.com/shorts/${v.youtubeEmbedId}`;
        if (item.platform === 'tiktok') extUrl = `https://www.tiktok.com/search/video?q=${encoded}`;
        if (item.platform === 'instagram') extUrl = `https://www.instagram.com/explore/search/keyword/?q=${encoded}`;

        // Очищаем описание от рекламных телефонов/ссылок или формируем точное описание кадра
        const rawDesc = (v.descriptionSnippet || '').replace(/https?:\/\/\S+/g, '').trim();
        const hasSpam = /позвонить|адрес|maps|телеграм|telegram|8-\d{3}|\+7|санкт-петербург|ш\.\s*революции|корп\.|наши официальные|подпишитесь|subscribe/i.test(rawDesc);
        const isTooShortOrJunk = !rawDesc || rawDesc.length < 12 || hasSpam;
        const cleanSceneDesc = isTooShortOrJunk
          ? `Сюжет ролика «${v.title}»: наглядная демонстрация и разбор в кадре.`
          : rawDesc;

        return {
          id: `${item.id}_vid_${i + 1}`,
          author: v.author,
          views: v.views,
          likes: v.likes || '15.2K',
          title: v.title,
          whatIsShown: cleanSceneDesc,
          duration: `0:${14 + i * 3}`,
          youtubeEmbedId: v.youtubeEmbedId,
          thumbnailUrl: `https://i.ytimg.com/vi/${v.youtubeEmbedId}/hqdefault.jpg`,
          youtubeDirectUrl: `https://www.youtube.com/shorts/${v.youtubeEmbedId}`,
          directUrl: extUrl
        };
      });
    }
    return item;
  });
}

// Динамический генератор: создаёт ПО 3 ТРЕНДА НА КАЖДОЙ ПЛАТФОРМЕ (итого 9 трендов) для ЛЮБОГО запроса пользователя!
async function synthesizeNicheTrends(query) {
  const cleanQuery = (typeof query === 'string' ? query : (query != null ? String(query) : '')).trim() || 'Популярное';
  const qLower = cleanQuery.toLowerCase();
  const slug = encodeURIComponent(cleanQuery);

  const templates = [
    // 3 тренда для TikTok
    {
      platform: 'tiktok',
      suffix: 'tt_1',
      title: `Топ-3 ошибки в теме «${cleanQuery}», из-за которых все теряют деньги (Разбор под бит)`,
      type: '🔥 Нишевый тренд / TikTok',
      sound: 'Phonk Beat Drop - Viral Background 2026',
      days: 2,
      views: 5800000,
      growth: 2100000,
      pct: '+390%',
      score: 97
    },
    {
      platform: 'tiktok',
      suffix: 'tt_2',
      title: `«Дешёвый vs Дорогой вариант» в категории «${cleanQuery}» — честный ASMR-тест за 15 секунд`,
      type: '⚡ Сравнение / TikTok',
      sound: 'KORDHELL - Murder In My Mind (Slowed)',
      days: 4,
      views: 8400000,
      growth: 1900000,
      pct: '+310%',
      score: 95
    },
    {
      platform: 'tiktok',
      suffix: 'tt_3',
      title: `POV-мем: «Когда решил заняться "${cleanQuery}" всего на 5 минут...»`,
      type: '😂 Мем-тренд / TikTok',
      sound: 'Pedro Raccoon Spin + Funny Violin Remix',
      days: 1,
      views: 4200000,
      growth: 2600000,
      pct: '+460%',
      score: 98
    },

    // 3 тренда для YouTube Shorts
    {
      platform: 'youtube',
      suffix: 'yt_1',
      title: `«99% новичков делают ЭТО неправильно в "${cleanQuery}"!» (Вирусный Shorts-хук)`,
      type: '🎬 YouTube Shorts Формат',
      sound: 'Dramatic Whoosh + Lo-Fi Trap Beat',
      days: 3,
      views: 11500000,
      growth: 2800000,
      pct: '+330%',
      score: 96
    },
    {
      platform: 'youtube',
      suffix: 'yt_2',
      title: `Переход по щелчку пальцев «До / После» в теме «${cleanQuery}»`,
      type: '🎵 Музыкальный переход / Shorts',
      sound: 'INTERWORLD - METAMORPHOSIS (Beat Drop)',
      days: 6,
      views: 16200000,
      growth: 2200000,
      pct: '+240%',
      score: 94
    },
    {
      platform: 'youtube',
      suffix: 'yt_3',
      title: `Секретный лайфхак профи в «${cleanQuery}», о котором молчат мастера`,
      type: '💡 Экспертный Shorts',
      sound: 'Fast Paced Synthwave Instrumental',
      days: 5,
      views: 9700000,
      growth: 1750000,
      pct: '+215%',
      score: 93
    },

    // 3 тренда для Instagram Reels
    {
      platform: 'instagram',
      suffix: 'ig_1',
      title: `Ожидание vs Реальность в нише «${cleanQuery}» (Высокие репосты в Direct)`,
      type: '😂 Мем / Переход Reels',
      sound: 'Wait A Minute (Viral Reels Audio Remix)',
      days: 3,
      views: 9200000,
      growth: 2400000,
      pct: '+340%',
      score: 96
    },
    {
      platform: 'instagram',
      suffix: 'ig_2',
      title: `Ультра-быстрая нарезка 12 кадров процесса «${cleanQuery}» под трендовый бит (Flash Cut)`,
      type: '🎵 Эстетика и Монтаж / Reels',
      sound: 'Artemas - i like the way you kiss me (Sped Up)',
      days: 5,
      views: 14100000,
      growth: 2100000,
      pct: '+260%',
      score: 95
    },
    {
      platform: 'instagram',
      suffix: 'ig_3',
      title: `«Отправь другу, который помешан на "${cleanQuery}"» (Триггерный Reels-ролик)`,
      type: '🔥 Вирусный Reels',
      sound: 'Sabrina Carpenter - Espresso (Reels Bass Edit)',
      days: 2,
      views: 6800000,
      growth: 2500000,
      pct: '+380%',
      score: 97
    }
  ];

  return Promise.all(templates.map(async (tpl) => {
    const verifiedExamples = await getVerifiedVideoExamples({
      platform: tpl.platform,
      topic: cleanQuery,
      fallbackTrendTitle: tpl.title
    });

    return {
      id: `tr_synth_${tpl.suffix}_${qLower.replace(/[^a-zа-я0-9]/gi, '')}`,
      title: tpl.title,
      platform: tpl.platform,
      type: tpl.type,
      category: `Ниша: ${cleanQuery}`,
      keywords: [qLower],
      soundName: tpl.sound,
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(tpl.days),
      daysActive: tpl.days,
      stage: tpl.days <= 3 ? 'Взлетает 🚀' : 'На пике 🔥',
      totalViews: tpl.views,
      dailyGrowth: tpl.growth,
      growthPercent: tpl.pct,
      videosCount: Math.round(tpl.views / 420),
      viralScore: tpl.score,
      engagementRate: '14.9%',
      description: `Актуальный вирусный формат специально под запрос «${cleanQuery}» на платформе ${tpl.platform.toUpperCase()}.`,
      howToFilm: `1. Кадр 0:00–0:03: Покажите ключевой предмет/действие из темы «${cleanQuery}» крупным планом.\n2. На 0:03 под бит (${tpl.sound}) сделайте динамичный переход.\n3. Добавьте призыв к комментариям в финале.`,
      hashtags: [`#${cleanQuery.replace(/\s+/g, '')}`, '#тренды', '#рек', '#viral'],
      originalUrl: tpl.platform === 'tiktok'
        ? `https://www.tiktok.com/search/video?q=${slug}`
        : tpl.platform === 'youtube'
          ? `https://www.youtube.com/results?search_query=${slug}+%23shorts`
          : `https://www.instagram.com/explore/search/keyword/?q=${slug}`,
      topExamples: verifiedExamples,
      history: generateGrowthHistory(tpl.days, tpl.views, 'exponential')
    };
  }));
}

// =========================================================================
// TTL-КЭШ ДЛЯ ЖИВЫХ API (YouTube Data API v3 и TikTok RapidAPI)
// Защищает дневную квоту YouTube (100 units/search) и исключает повторные запросы
// =========================================================================
const LIVE_API_CACHE_TTL_MS = 30 * 60 * 1000; // 30 минут
const MAX_LIVE_CACHE_ENTRIES = 100;
const liveApiCache = new Map();
const liveApiInFlight = new Map();

function getCachedLiveResult(cacheKey) {
  const entry = liveApiCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    liveApiCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function setCachedLiveResult(cacheKey, data) {
  if (!Array.isArray(data) || data.length === 0) return; // не кэшируем пустые/ошибочные ответы
  if (liveApiCache.size >= MAX_LIVE_CACHE_ENTRIES) {
    const oldestKey = liveApiCache.keys().next().value;
    if (oldestKey !== undefined) liveApiCache.delete(oldestKey);
  }
  liveApiCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + LIVE_API_CACHE_TTL_MS
  });
}

function clearLiveApiCache() {
  liveApiCache.clear();
}

function getLiveApiCacheStats() {
  return {
    entries: liveApiCache.size,
    inFlight: liveApiInFlight.size,
    ttlMs: LIVE_API_CACHE_TTL_MS
  };
}

// [Вариант 1] Реальный поиск через YouTube Data API v3 (если пользователь указал YOUTUBE_API_KEY)
async function fetchLiveYouTubeShorts({ query, dateFrom, apiKey }) {
  if (!apiKey) return [];
  const normQuery = (query || 'тренды').trim().toLowerCase();
  const normDate = dateFrom && !isNaN(Date.parse(dateFrom)) ? new Date(dateFrom).toISOString().split('T')[0] : 'last30d';
  const cacheKey = `yt:${normQuery}:${normDate}`;

  const cached = getCachedLiveResult(cacheKey);
  if (cached) return cached;
  if (liveApiInFlight.has(cacheKey)) return liveApiInFlight.get(cacheKey);

  const task = (async () => {
    try {
      const searchQuery = encodeURIComponent(`${query || 'тренды'} #shorts`);
      const validDate = dateFrom && !isNaN(Date.parse(dateFrom)) ? new Date(dateFrom).toISOString() : new Date(Date.now() - 30 * 86400000).toISOString();
      const publishedAfter = validDate;
      const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoDuration=short&videoEmbeddable=true&order=viewCount&maxResults=6&q=${searchQuery}&publishedAfter=${publishedAfter}&key=${apiKey}`;

      const res = await fetch(searchUrl, { signal: AbortSignal.timeout(3500) });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data.items || data.items.length === 0) return [];

      const videoIds = data.items.map(item => item.id.videoId).filter(Boolean).join(',');
      const statsUrl = `https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=${videoIds}&key=${apiKey}`;
      const statsRes = await fetch(statsUrl, { signal: AbortSignal.timeout(3500) });
      const statsData = statsRes.ok ? await statsRes.json() : { items: [] };
      const allLiveItems = statsData.items || [];

      const mapped = allLiveItems.map((v, idx) => {
        const views = parseInt(v.statistics?.viewCount || '150000', 10);
        const likes = parseInt(v.statistics?.likeCount || '12000', 10);
        const publishedDate = (v.snippet?.publishedAt || new Date().toISOString()).split('T')[0];
        const daysActive = Math.max(1, Math.round((Date.now() - new Date(publishedDate).getTime()) / 86400000));
        const dailyGrowth = Math.round(views / daysActive);
        const er = views > 0 ? ((likes / views) * 100).toFixed(1) + '%' : '9.5%';

        // Собираем 3 реальных видео-примера из найденных по этой теме живых роликов YouTube Shorts
        const relatedVideos = [0, 1, 2].map(offset => {
          const rv = allLiveItems[(idx + offset) % allLiveItems.length] || v;
          const rViews = parseInt(rv.statistics?.viewCount || '120000', 10);
          const rLikes = parseInt(rv.statistics?.likeCount || '9500', 10);
          const rvTitle = rv.snippet?.title || 'Оригинальный YouTube Shorts';
          const rawSnippet = (rv.snippet?.description || '').replace(/https?:\/\/\S+/g, '').trim();
          const rvWhat = rawSnippet.length >= 12
            ? rawSnippet.slice(0, 160)
            : `Реальный YouTube Shorts автора ${rv.snippet?.channelTitle || '@YouTubeCreator'}: «${rvTitle}».`;
          return {
            id: `yt_emb_${rv.id}_${offset}`,
            author: rv.snippet?.channelTitle || '@YouTubeCreator',
            views: `${(rViews / 1000).toFixed(1)}K`,
            likes: `${(rLikes / 1000).toFixed(1)}K`,
            title: rvTitle,
            whatIsShown: rvWhat,
            duration: '0:15',
            youtubeEmbedId: rv.id,
            thumbnailUrl: `https://i.ytimg.com/vi/${rv.id}/hqdefault.jpg`,
            youtubeDirectUrl: `https://www.youtube.com/shorts/${rv.id}`,
            directUrl: `https://www.youtube.com/shorts/${rv.id}`
          };
        });

        return {
          id: `yt_live_${v.id}`,
          title: v.snippet?.title || 'Вирусный YouTube Shorts',
          platform: 'youtube',
          type: '🔴 LIVE YouTube Shorts',
          category: query ? `Живой поиск: ${query}` : 'YouTube Тренды',
          keywords: [query ? query.toLowerCase() : 'тренд'],
          soundName: `Оригинальный звук — ${v.snippet?.channelTitle || 'YouTube Creator'}`,
          dropSecond: '0:03',
          startedAt: publishedDate,
          daysActive,
          stage: daysActive <= 3 ? 'Взлетает 🚀' : 'На пике 🔥',
          totalViews: views,
          dailyGrowth,
          growthPercent: `+${Math.min(500, Math.round((dailyGrowth / Math.max(1, views)) * 300 + 120))}%`,
          videosCount: Math.max(100, Math.round(views / 450)),
          viralScore: Math.min(99, Math.max(84, Math.round(Math.log10(Math.max(10, views)) * 14))),
          engagementRate: er,
          description: v.snippet?.description ? v.snippet.description.slice(0, 220) + '...' : 'Реальное вирусное видео из YouTube Shorts API.',
          howToFilm: 'Нажмите Play в видеоплеере ниже, посмотрите оригинальное видео и повторите структуру хука первых 3 секунд в своём ролике.',
          hashtags: ['#shorts', '#youtube', query ? `#${query.replace(/\s+/g, '')}` : '#тренды'],
          originalUrl: `https://www.youtube.com/shorts/${v.id}`,
          topExamples: relatedVideos,
          history: generateGrowthHistory(daysActive, views, 'exponential'),
          isLiveApi: true
        };
      });

      setCachedLiveResult(cacheKey, mapped);
      return mapped;
    } catch (err) {
      console.error('YouTube Live API Error:', err.message);
      return [];
    }
  })();

  liveApiInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    liveApiInFlight.delete(cacheKey);
  }
}

// [Вариант 2] Реальный поиск TikTok через RapidAPI (tiktok-api23.p.rapidapi.com)
async function fetchLiveTikTokTrends({ query, rapidApiKey }) {
  if (!rapidApiKey) return [];
  const normQuery = (query || 'тренды').trim().toLowerCase();
  const cacheKey = `tt:${normQuery}`;

  const cached = getCachedLiveResult(cacheKey);
  if (cached) return cached;
  if (liveApiInFlight.has(cacheKey)) return liveApiInFlight.get(cacheKey);

  const task = (async () => {
    try {
      const keyword = encodeURIComponent(query || 'тренды');
      const url = `https://tiktok-api23.p.rapidapi.com/api/search/general?keyword=${keyword}&count=4&cursor=0`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'x-rapidapi-key': rapidApiKey,
          'x-rapidapi-host': 'tiktok-api23.p.rapidapi.com'
        },
        signal: AbortSignal.timeout(3500)
      });
      if (!res.ok) return [];
      const data = await res.json();
      const rawItems = (data.data || []).map(entry => entry.item || entry).filter(it => it && (it.id || it.desc));
      if (!rawItems.length) return [];

      const topRaw = rawItems.slice(0, 4);

      const mapped = topRaw.map((it, idx) => {
        const views = Number(it.stats?.playCount || it.stats?.diggCount * 12 || 480000);
        const likes = Number(it.stats?.diggCount || 35000);
        const createdTs = it.createTime ? it.createTime * 1000 : Date.now() - 3 * 86400000;
        const startedAt = new Date(createdTs).toISOString().split('T')[0];
        const daysActive = Math.max(1, Math.min(30, Math.round((Date.now() - createdTs) / 86400000)));
        const dailyGrowth = Math.round(views / daysActive);
        const videoUrl = it.author?.uniqueId && it.id
          ? `https://www.tiktok.com/@${it.author.uniqueId}/video/${it.id}`
          : `https://www.tiktok.com/search/video?q=${keyword}`;

        // Формируем нативные TikTok примеры из реально найденных роликов БЕЗ подмены на случайные YouTube-ролики
        const nativeExamples = [0, 1, 2].slice(0, topRaw.length).map(offset => {
          const item = topRaw[(idx + offset) % topRaw.length];
          const eViews = Number(item.stats?.playCount || item.stats?.diggCount * 12 || 480000);
          const eLikes = Number(item.stats?.diggCount || 35000);
          const eAuthor = item.author?.uniqueId ? `@${item.author.uniqueId}` : '@tiktok_creator';
          const eTitle = (item.desc || `Оригинальное видео TikTok по теме «${query || 'тренды'}»`).slice(0, 100);
          const eUrl = item.author?.uniqueId && item.id
            ? `https://www.tiktok.com/@${item.author.uniqueId}/video/${item.id}`
            : `https://www.tiktok.com/search/video?q=${encodeURIComponent(eTitle)}`;
          const coverUrl = item.video?.cover || item.video?.originCover || item.video?.dynamicCover || '';
          const mp4Url = item.video?.playAddr || item.video?.downloadAddr || null;

          return {
            id: `tt_vid_${item.id || idx}_${offset}`,
            author: eAuthor,
            views: `${(eViews / 1000).toFixed(1)}K`,
            likes: `${(eLikes / 1000).toFixed(1)}K`,
            title: eTitle,
            whatIsShown: `Оригинальный TikTok-ролик автора ${eAuthor}: «${eTitle}».`,
            duration: item.video?.duration ? `0:${String(Math.min(59, item.video.duration)).padStart(2, '0')}` : '0:15',
            youtubeEmbedId: null,
            previewMp4: mp4Url,
            thumbnailUrl: coverUrl,
            directUrl: eUrl,
            isNativeVideo: true
          };
        });

        return {
          id: `tt_live_${it.id || Date.now()}`,
          title: (it.desc || `Вирусный TikTok тренд: ${query || 'Топ'}`).slice(0, 120),
          platform: 'tiktok',
          type: '🟢 LIVE TikTok API',
          category: query ? `Живой TikTok: ${query}` : 'TikTok Тренды',
          keywords: [query ? query.toLowerCase() : 'тренд'],
          soundName: it.music?.title ? `${it.music.title} — ${it.music.authorName || ''}` : 'Оригинальный звук TikTok',
          dropSecond: '0:03',
          startedAt,
          daysActive,
          stage: daysActive <= 3 ? 'Взлетает 🚀' : 'На пике 🔥',
          totalViews: views,
          dailyGrowth,
          growthPercent: `+${Math.min(550, Math.round((dailyGrowth / Math.max(1, views)) * 320 + 130))}%`,
          videosCount: Math.max(150, Math.round(views / 380)),
          viralScore: Math.min(99, Math.max(85, Math.round(Math.log10(Math.max(10, views)) * 14))),
          engagementRate: views > 0 ? ((likes / views) * 100).toFixed(1) + '%' : '12.4%',
          description: it.desc || 'Реальное вирусное видео из TikTok RapidAPI.',
          howToFilm: 'Откройте оригинальный ролик кнопкой ниже, сохраните звук в избранное TikTok и снимите свою версию с хуком на первых 3 секундах.',
          hashtags: ['#tiktok', '#рек', query ? `#${query.replace(/\s+/g, '')}` : '#тренд'],
          originalUrl: videoUrl,
          topExamples: nativeExamples,
          history: generateGrowthHistory(daysActive, views, 'exponential'),
          isLiveApi: true
        };
      });

      setCachedLiveResult(cacheKey, mapped);
      return mapped;
    } catch (err) {
      console.error('TikTok RapidAPI Error:', err.message);
      return [];
    }
  })();

  liveApiInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    liveApiInFlight.delete(cacheKey);
  }
}

// Основная функция поиска и фильтрации трендов
async function searchTrends({ platform = 'all', query = '', days = 'all', dateFrom = '', dateTo = '', sortBy = 'viralScore', apiConfig = {} } = {}) {
  let results = getCuratedTrends();
  const q = (typeof query === 'string' ? query : (query != null ? String(query) : '')).trim().toLowerCase();

  // 1. Поиск по ключевому слову / нише
  if (q) {
    const matched = results.filter(item => {
      const inTitle = item.title.toLowerCase().includes(q);
      const inCat = item.category.toLowerCase().includes(q);
      const inDesc = item.description.toLowerCase().includes(q);
      const inSound = item.soundName.toLowerCase().includes(q);
      const inKeywords = (item.keywords || []).some(k => k.includes(q) || q.includes(k));
      return inTitle || inCat || inDesc || inSound || inKeywords;
    });

    // Проверяем, чтобы на КАЖДОЙ из 3 платформ было минимум по 3 идеи!
    const ttCount = matched.filter(m => m.platform === 'tiktok').length;
    const ytCount = matched.filter(m => m.platform === 'youtube').length;
    const igCount = matched.filter(m => m.platform === 'instagram').length;

    if (ttCount < 2 || ytCount < 2 || igCount < 2) {
      const synthesized = await synthesizeNicheTrends(query.trim());
      results = [...matched, ...synthesized];
    } else {
      results = matched;
    }
  }

  // 2. Если подключен реальный ключ YouTube API — подгружаем живые Shorts с YouTube плеером
  if (apiConfig.youtubeApiKey && (platform === 'all' || platform === 'youtube')) {
    const liveYt = await fetchLiveYouTubeShorts({
      query: query || 'тренды',
      dateFrom,
      apiKey: apiConfig.youtubeApiKey
    });
    if (liveYt.length > 0) {
      results = [...liveYt, ...results];
    }
  }

  // 2b. Если подключен реальный ключ RapidAPI — подгружаем живые TikTok тренды
  if (apiConfig.rapidApiKey && (platform === 'all' || platform === 'tiktok')) {
    const liveTt = await fetchLiveTikTokTrends({
      query: query || 'тренды',
      rapidApiKey: apiConfig.rapidApiKey
    });
    if (liveTt.length > 0) {
      results = [...liveTt, ...results];
    }
  }

  // 3. Фильтр по платформе (youtube | tiktok | instagram | all)
  if (platform && platform !== 'all') {
    results = results.filter(item => item.platform === platform);
  }

  // 4. Фильтр по времени жизни тренда (быстрые пресеты: 1, 3, 7, 30 дней)
  if (days && days !== 'all') {
    const maxDays = parseInt(days, 10);
    if (!isNaN(maxDays)) {
      results = results.filter(item => item.daysActive <= maxDays);
    }
  }

  // 5. Точный фильтр по датам старта тренда
  if (dateFrom) {
    results = results.filter(item => item.startedAt >= dateFrom);
  }
  if (dateTo) {
    results = results.filter(item => item.startedAt <= dateTo);
  }

  // 6. Сортировка
  results.sort((a, b) => {
    if (sortBy === 'views') return b.totalViews - a.totalViews;
    if (sortBy === 'velocity') return b.dailyGrowth - a.dailyGrowth;
    if (sortBy === 'newest') return a.daysActive - b.daysActive;
    return b.viralScore - a.viralScore;
  });

  // 7. Автоматический перевод описаний и названий для любых иностранных языков (все, кроме ru, uk, en)
  const translatedResults = await Promise.all(results.map(trend => autoTranslateTrend(trend)));

  return translatedResults;
}

// Генератор дополнительных (менее популярных / андерграундных / растущих) идей при нажатии кнопки «Показать ещё идеи» (page >= 2)
async function generateMoreLessPopularTrends({ page = 2, platform = 'all', query = '' } = {}) {
  const cleanTopic = (typeof query === 'string' ? query : (query != null ? String(query) : '')).trim() || 'Универсальный формат';
  const slug = encodeURIComponent(cleanTopic);
  const pNum = Math.max(2, Number(page) || 2);
  const baseScore = Math.max(62, 89 - (pNum - 2) * 5); // С каждой страницей чуть менее попсовые, но перспективные идеи (88..65/100)

  const batchTemplates = [
    // Страница 2 (Свежие растущие идеи второго эшелона — ещё не заезженные!)
    [
      {
        platform: 'tiktok',
        title: `«Секрет, о котором молчат 90% мастеров» — Разбор нюанса в теме «${cleanTopic}» шёпотом (ASMR-инсайд)`,
        type: '💎 Скрытый тренд / Нишевый',
        sound: 'Dark Ambient Whisper Beat (Low-Key Viral)',
        days: 2,
        views: 420000,
        growth: 145000,
        pct: '+175%',
        desc: 'Формат доверительного инсайда без криков: автор приближается к камере и тихо показывает 1 малоизвестную деталь или хитрость, которая экономит кучу денег.',
        howTo: '1. Начните с фразы вполголоса: «Пока все снимают одно и то же, покажу, как это работает на самом деле...»\n2. Покажите крупным планом скрытую деталь в теме «' + cleanTopic + '».'
      },
      {
        platform: 'youtube',
        title: `«Проверка мифа из интернета» в категории «${cleanTopic}» — Работает или развод?`,
        type: '🧪 Эксперимент / Растущий Shorts',
        sound: 'Mythbusters Suspense + Lo-Fi Hip-Hop',
        days: 5,
        views: 690000,
        growth: 115000,
        pct: '+155%',
        desc: 'Берётся популярный совет или лайфхак по вашей теме и проверяется на практике за 20 секунд с честным вердиктом в конце.',
        howTo: 'Покажите в первые 2 секунды скриншот или видео чужого совета, скажите «Давайте проверим это прямо сейчас» и покажите реальный тест.'
      },
      {
        platform: 'instagram',
        title: `Закулисье за 15 секунд: «Что остаётся за кадром в "${cleanTopic}"» (Честный бэкстейдж)`,
        type: '🎬 Бэкстейдж / Reels',
        sound: 'Chill Aesthetic Guitar Loop (Reels Rising)',
        days: 4,
        views: 510000,
        growth: 120000,
        pct: '+165%',
        desc: 'Неприлизанный живой формат: показ неудачных дублей, подготовки, рабочего беспорядка или реальной рутины, который вызывает максимальное доверие подписчиков.',
        howTo: 'Склейте 4 коротких кадра процесса подготовки и финальный результат с подписью: «Все видят результат, но никто не видит эти 3 часа подготовки».'
      },
      {
        platform: 'tiktok',
        title: `«Угадай цену / результат за 3 секунды» — Интерактив с паузой в нише «${cleanTopic}»`,
        type: '🎯 Байтовый интерактив / TikTok',
        sound: 'Countdown Beep + Phonk Drop',
        days: 3,
        views: 380000,
        growth: 110000,
        pct: '+180%',
        desc: 'Автор показывает предмет, танцевальный элемент или деталь и просит зрителей поставить видео на паузу и написать в комментариях свою догадку до того, как появится ответ.',
        howTo: 'Сделайте интригу на 4-й секунде, вставьте таймер 3..2..1 и покажите неожиданный ответ.'
      },
      {
        platform: 'youtube',
        title: `Топ-3 бюджетных замены / простых движения в теме «${cleanTopic}» для новичков`,
        type: '📚 Полезный гайд / Shorts',
        sound: 'Upbeat Synth Pop Background',
        days: 7,
        views: 830000,
        growth: 98000,
        pct: '+140%',
        desc: 'Короткая подборка «Бери и делай» из 3 простых пунктов, которую зрители массово добавляют в «Сохранённое», чтобы повторить позже.',
        howTo: 'Показывайте на пальцах: «Номер 1... Номер 2... Номер 3...» — динамичная смена ракурса каждые 4 секунды.'
      },
      {
        platform: 'instagram',
        title: `Ответ на хейтерский или глупый комментарий в нише «${cleanTopic}» с иронией`,
        type: '💬 Сторителлинг + Юмор / Reels',
        sound: 'Funny Jazz Lounge Background',
        days: 6,
        views: 460000,
        growth: 85000,
        pct: '+150%',
        desc: 'На экран выводится плашка с провокационным вопросом или мифом («Да это же каждый дурак сделает за минуту!»), а на фоне вы молча с улыбкой показываете сложность процесса.',
        howTo: 'Прикрепите стикер комментария в верхней части кадра и снимите наглядный ироничный ответ действием.'
      }
    ],
    // Страница 3+ (Узконишевые, авторские и свежие микро-тренды)
    [
      {
        platform: 'tiktok',
        title: `Таймлапс 1 часа работы / тренировки в «${cleanTopic}» за 12 секунд с озвучкой мыслей`,
        type: '⏱ Таймлапс + Озвучка',
        sound: 'Speedrun Fast Drum & Bass Loop',
        days: 3,
        views: 270000,
        growth: 78000,
        pct: '+145%',
        desc: 'Ускоренное в 10 раз видео реального процесса, поверх которого наложен спокойный закадровый голос с разбором главных выводов.',
        howTo: 'Поставьте телефон на штатив в угол, запишите весь процесс и ускорьте до 12 секунд.'
      },
      {
        platform: 'youtube',
        title: `«Сделал по совету подписчика из комментариев!» — Эксперимент в теме «${cleanTopic}»`,
        type: '🤝 Комьюнити-формат / Shorts',
        sound: 'Positive Chill Hop Beat',
        days: 4,
        views: 340000,
        growth: 82000,
        pct: '+150%',
        desc: 'Вы проверяете идею, которую якобы написал зритель, и в конце спрашиваете: «Чью идею проверить в следующем ролике? Пишите!»',
        howTo: 'Начните со слов «Подписчик написал мне попробовать вот это...» — это заставляет зрителей писать сотни новых идей в комменты.'
      },
      {
        platform: 'instagram',
        title: `Сравнение «Как я делал это год назад vs Как делаю сейчас» в нише «${cleanTopic}»`,
        type: '📈 Прогресс / Мотивация Reels',
        sound: 'Emotional Piano to Trap Drop',
        days: 8,
        views: 590000,
        growth: 71000,
        pct: '+130%',
        desc: 'Разделение экрана или склейка старого архивного видео с вашим текущим уровнем мастерства, техники или качества деталей.',
        howTo: 'Первые 4 секунды — архивный кадр с подписью «Тогда казалось, что это предел», после дропа — ваш топовый уровень сегодня.'
      },
      {
        platform: 'tiktok',
        title: `Разбор чужого вирусного видео по теме «${cleanTopic}» (Зелёный экран / Дуэт-реакция)`,
        type: '👀 Реакция-разбор / TikTok',
        sound: 'Original Creator Audio + Commentary',
        days: 2,
        views: 310000,
        growth: 95000,
        pct: '+160%',
        desc: 'Вы включаете на фоне громкое видео по вашей теме, останавливаете в ключевых моментах и даёте свой честный комментарий.',
        howTo: 'Используйте эффект «Зелёный экран видео» или вставку сверху, комментируя с живыми эмоциями.'
      },
      {
        platform: 'youtube',
        title: `«Что будет, если...?» — Необычный краш-тест или челлендж в категории «${cleanTopic}»`,
        type: '💥 Челлендж / Shorts',
        sound: 'Epic Suspense Build Up',
        days: 5,
        views: 490000,
        growth: 89000,
        pct: '+142%',
        desc: 'Нестандартное условие: сделать танец в необычном месте или испытать деталь/предмет в экстремальном режиме.',
        howTo: 'Задайте вопрос «Что будет, если...» в первую секунду и не раскрывайте финал до 14-й секунды.'
      },
      {
        platform: 'instagram',
        title: `Эстетика деталей крупным планом со звуками природы/города/гаража без музыки (Pure Raw Reels)`,
        type: '🎧 Чистый звук / Raw Reels',
        sound: '100% Оригинальный живой звук (Без музыки)',
        days: 4,
        views: 295000,
        growth: 68000,
        pct: '+138%',
        desc: 'Формат анти-тренда: когда у всех играет громкая музыка, ролик с кристально чистым естественным звуком шагов, металла или улицы выделяется в ленте.',
        howTo: 'Поднесите микрофон максимально близко к источнику звука и снимите 5 макро-планов по 2 секунды.'
      }
    ]
  ];

  const chosenBatch = batchTemplates[(pNum - 2) % batchTemplates.length];

  let items = await Promise.all(chosenBatch.map(async (tpl, idx) => {
    const score = Math.max(60, baseScore - idx * 2);
    const views = Math.max(85000, Math.round(tpl.views / (pNum - 1)));
    const growth = Math.max(18000, Math.round(tpl.growth / (pNum - 1)));

    const verifiedExamples = await getVerifiedVideoExamples({
      platform: tpl.platform,
      topic: cleanTopic || tpl.title,
      fallbackTrendTitle: tpl.title
    });

    return {
      id: `tr_more_p${pNum}_${tpl.platform}_${idx + 1}`,
      title: pNum > 3 ? `${tpl.title} (Волна #${pNum - 1})` : tpl.title,
      platform: tpl.platform,
      type: tpl.type,
      category: query ? `Ниша: ${cleanTopic} (Доп. идеи)` : 'Свежие / Менее популярные идеи',
      keywords: [cleanTopic.toLowerCase()],
      soundName: tpl.sound,
      dropSecond: '0:03',
      startedAt: getDateDaysAgo(tpl.days),
      daysActive: tpl.days,
      stage: `🌱 Набирает обороты (Не заезжено • Стр. ${pNum})`,
      totalViews: views,
      dailyGrowth: growth,
      growthPercent: tpl.pct,
      videosCount: Math.max(120, Math.round(views / 310)),
      viralScore: score,
      engagementRate: '11.4%',
      description: tpl.desc,
      howToFilm: tpl.howTo,
      hashtags: [query ? `#${cleanTopic.replace(/\s+/g, '')}` : '#свежаяидея', '#новыйтренд', '#идеядлявидео', '#рек'],
      originalUrl: tpl.platform === 'tiktok'
        ? `https://www.tiktok.com/search/video?q=${slug}`
        : tpl.platform === 'youtube'
          ? `https://www.youtube.com/results?search_query=${slug}+%23shorts`
          : `https://www.instagram.com/explore/search/keyword/?q=${slug}`,
      topExamples: verifiedExamples,
      history: generateGrowthHistory(tpl.days, views, 'exponential'),
      isExtraPage: true
    };
  }));

  if (platform && platform !== 'all') {
    items = items.filter(it => it.platform === platform);
  }

  // Автоматический перевод иностранных текстов для дополнительных страниц
  return Promise.all(items.map(trend => autoTranslateTrend(trend)));
}

module.exports = {
  searchTrends,
  getCuratedTrends,
  generateMoreLessPopularTrends,
  fetchLiveYouTubeShorts,
  fetchLiveTikTokTrends,
  clearLiveApiCache,
  getLiveApiCacheStats
};
