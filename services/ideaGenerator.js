// ИИ-Генератор сценариев: адаптирует любой вирусный тренд под конкретную нишу блогера.
// Поддерживает реальную LLM (Google Gemini 2.5 Flash с жёстким JSON-контрактом и TTL-кэшем)
// и умный контекстный резервный движок при отсутствии ключа или сетевом сбое.

const AI_CACHE_TTL_MS = 30 * 60 * 1000; // 30 минут
const MAX_AI_CACHE_ENTRIES = 150;
const aiScenarioCache = new Map();
const aiInFlight = new Map();

function sanitizeStr(val, fallback, maxLen = 400) {
  const s = (typeof val === 'string' ? val : (val != null ? String(val) : '')).trim();
  return (s || fallback).slice(0, maxLen);
}

function getPlatformName(platform) {
  if (platform === 'youtube') return 'YouTube Shorts';
  if (platform === 'instagram') return 'Instagram Reels';
  return 'TikTok';
}

function getCachedAiResult(key) {
  const entry = aiScenarioCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    aiScenarioCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedAiResult(key, data) {
  if (aiScenarioCache.size >= MAX_AI_CACHE_ENTRIES) {
    const oldest = aiScenarioCache.keys().next().value;
    if (oldest !== undefined) aiScenarioCache.delete(oldest);
  }
  aiScenarioCache.set(key, {
    data,
    expiresAt: Date.now() + AI_CACHE_TTL_MS
  });
}

function clearAiCache() {
  aiScenarioCache.clear();
}

function getAiCacheStats() {
  return {
    entries: aiScenarioCache.size,
    inFlight: aiInFlight.size,
    ttlMs: AI_CACHE_TTL_MS
  };
}

/**
 * Контекстный локальный генератор (синхронный, работает мгновенно и служит резервом при отсутствии GEMINI_API_KEY).
 */
function generateAdaptedIdeas({
  trendTitle,
  trendDescription,
  trendHowToFilm,
  trendSound,
  dropSecond,
  platform,
  userNiche
} = {}) {
  const niche = sanitizeStr(userNiche, 'Мой блог', 5000);
  const nicheShort = niche.slice(0, 120);
  const title = sanitizeStr(trendTitle, 'Вирусный тренд с переходом', 180);
  const sound = sanitizeStr(trendSound, 'Трендовый бит с дропом на 0:03', 160);
  const drop = sanitizeStr(dropSecond, '0:03', 12);
  const platName = getPlatformName(platform);
  const descHint = trendDescription ? ` Опирайтесь на механику тренда: ${String(trendDescription).trim().slice(0, 140)}.` : '';
  const filmHint = trendHowToFilm ? String(trendHowToFilm).trim().split('\n')[0].slice(0, 130) : 'Снимайте на 0.5x или крупный план с жёсткой фиксацией горизонта.';

  return {
    niche,
    trendTitle: title,
    sound,
    dropSecond: drop,
    platform: platName,
    aiPowered: false,
    engine: 'smart-template',
    scenarios: [
      {
        id: 'sc_1',
        badge: '🔥 Максимальный охват (Холодная аудитория)',
        title: `Контраст «До / После» под тренд «${title.slice(0, 48)}» в нише «${nicheShort}»`,
        hook: `0:00–${drop} | Крупный план в кадре + триггерная надпись: «90% людей в теме "${nicheShort}" совершают эту ошибку...»`,
        action: `${drop}–0:11 | Точно на дропе (${sound}) делайте резкий переход (щелчок, зум или закрытие объектива) и показывайте готовый результат в «${nicheShort}».${descHint}`,
        onScreenText: `0:00: «90% делают это неправильно в ${nicheShort}» → ${drop}: «А вот как надо ⚡»`,
        cta: `0:11–0:15 | Стоп-кадр на 2 сек + вопрос в титрах: «Вариант 1 или 2? Спорим, в комментах мнения разделятся 👇»`,
        filmingTip: `Формат ${platName}: ${filmHint}`
      },
      {
        id: 'sc_2',
        badge: '😂 Мем + Высокие репосты',
        title: `Жизненный POV-юмор про «${nicheShort}» (механика тренда)`,
        hook: `0:00–${drop} | Уверенный взгляд в камеру. Надпись сверху: «POV: Решил заняться "${nicheShort}" буквально на 5 минут...»`,
        action: `${drop}–0:10 | Под ритм (${sound}) — быстрая нарезка из 4–5 контрастных кадров реальности в «${nicheShort}» со сменой плана каждые 0.8 секунды.`,
        onScreenText: `0:00: «POV: зашёл на 5 минут...» → ${drop}: «Спустя 4 часа 💀»`,
        cta: `0:10–0:13 | Надпись по центру: «Отправь другу, который точно так же залипает в ${nicheShort} 😂».`,
        filmingTip: `Держите динамику кадра: первые 1.5 секунды обязательно движение в кадре, чтобы удержать свайп в ${platName}.`
      },
      {
        id: 'sc_3',
        badge: '💎 Экспертный / Продающий',
        title: `Быстрый тест-разбор «Дешево vs Топ» в теме «${nicheShort}»`,
        hook: `0:00–${drop} | В двух руках два примера из ниши «${nicheShort}». Титр: «Разница в цене — 10x. Где здесь подвох?»`,
        action: `${drop}–0:12 | Под бит (${sound}) даёте 3 макро-кадра отличий с чистым ASMR-звуком и всплывающими оценками (4/10 vs 10/10).`,
        onScreenText: `0:00: «300₽ vs 5000₽» → ${drop}: «Тест #1: Детали» → 0:08: «Вердикт ✅»`,
        cta: `0:12–0:15 | «Сохрани, чтобы не переплатить, а чек-лист уже закреплён в профиле!»`,
        filmingTip: `Запишите 2–3 живых клика/звука в начале ролика — чистый оригинальный звук поверх трека поднимает досмотры на +25%.`
      }
    ]
  };
}

/**
 * Вызывает Gemini 2.5 Flash REST API с жёсткой JSON-схемой для генерации 3 уникальных сценариев.
 */
async function callGeminiScriptwriter({
  niche,
  trendTitle,
  trendDescription,
  trendHowToFilm,
  sound,
  dropSecond,
  platName,
  geminiApiKey
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

  const prompt = [
    `Ты — топовый режиссёр и продюсер коротких вертикальных видео (${platName}).`,
    `Адаптируй конкретный вирусный тренд под нишу блогера и выдай 3 принципиально разных, готовых к съёмке сценария (без воды и шаблонов).`,
    ``,
    `Входные данные:`,
    `- Платформа: ${platName}`,
    `- Ниша блогера: "${niche}"`,
    `- Вирусный тренд: "${trendTitle}"`,
    `- Суть тренда: "${trendDescription || 'Быстрый визуальный переход под бит'}"`,
    `- Как снимают оригинал: "${trendHowToFilm || 'Резкая смена кадра на дропе'}"`,
    `- Звук: "${sound}"`,
    `- Точка дропа (перехода): ${dropSecond}`,
    ``,
    `Требования:`,
    `1. Язык ответа: русский (сохраняй термины ниши).`,
    `2. Сценарий 1 (Охват / Вирусный хук) ОБЯЗАТЕЛЬНО должен содержать слово/фразу ниши "${niche}" в поле hook.`,
    `3. Сценарий 2 — Юмор / Репосты (высокий Share Rate).`,
    `4. Сценарий 3 — Экспертный / Вовлечение и сохранения.`,
    `5. Все тайминги должны жёстко привязываться к дропу на ${dropSecond}.`,
    `6. В onScreenText пиши точный короткий текст титров, который блогер наложит прямо на видео.`,
    `7. В filmingTip давай 1 конкретный технический совет (ракурс, свет, объектив 0.5x, темп монтажа).`
  ].join('\n');

  const requestBody = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          scenarios: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                badge: { type: 'STRING' },
                title: { type: 'STRING' },
                hook: { type: 'STRING' },
                action: { type: 'STRING' },
                onScreenText: { type: 'STRING' },
                cta: { type: 'STRING' },
                filmingTip: { type: 'STRING' }
              },
              required: ['badge', 'title', 'hook', 'action', 'onScreenText', 'cta', 'filmingTip']
            }
          }
        },
        required: ['scenarios']
      }
    }
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(9500)
  });

  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned empty content');
  }

  const parsed = JSON.parse(rawText);
  if (!parsed || !Array.isArray(parsed.scenarios) || parsed.scenarios.length < 3) {
    throw new Error('Gemini API returned invalid scenarios structure');
  }

  return parsed.scenarios.slice(0, 3).map((sc, i) => ({
    id: `ai_sc_${i + 1}`,
    badge: sanitizeStr(sc.badge, `✨ Вариант ${i + 1}`, 80),
    title: sanitizeStr(sc.title, `Сценарий #${i + 1}`, 160),
    hook: sanitizeStr(sc.hook, `0:00–${dropSecond} | Вирусный хук в теме "${niche}"`, 320),
    action: sanitizeStr(sc.action, `${dropSecond}–0:12 | Переход под бит (${sound})`, 480),
    onScreenText: sanitizeStr(sc.onScreenText, `«${niche}» — смотри до конца`, 220),
    cta: sanitizeStr(sc.cta, 'Напиши в комментариях своё мнение!', 240),
    filmingTip: sanitizeStr(sc.filmingTip, 'Снимай при контрастном свете и держи темп смены кадров 1–1.5 сек.', 260)
  }));
}

/**
 * Асинхронная точка входа: использует Gemini 2.5 Flash при наличии geminiApiKey (с TTL-кэшем),
 * иначе возвращает контекстные сценарии локального движка без ошибок.
 */
async function generateAdaptedIdeasAsync(params = {}) {
  const {
    trendTitle,
    trendDescription,
    trendHowToFilm,
    trendSound,
    dropSecond,
    platform,
    userNiche,
    geminiApiKey
  } = params;

  const fallback = generateAdaptedIdeas(params);
  const apiKey = typeof geminiApiKey === 'string' ? geminiApiKey.trim() : '';

  if (!apiKey) {
    return fallback;
  }

  const cacheKey = [
    fallback.platform,
    fallback.trendTitle.toLowerCase().slice(0, 80),
    fallback.niche.toLowerCase().slice(0, 80)
  ].join('|');

  const cached = getCachedAiResult(cacheKey);
  if (cached) return cached;
  if (aiInFlight.has(cacheKey)) return aiInFlight.get(cacheKey);

  const task = (async () => {
    try {
      const scenarios = await callGeminiScriptwriter({
        niche: fallback.niche.slice(0, 150),
        trendTitle: fallback.trendTitle,
        trendDescription: sanitizeStr(trendDescription, '', 300),
        trendHowToFilm: sanitizeStr(trendHowToFilm, '', 300),
        sound: fallback.sound,
        dropSecond: fallback.dropSecond,
        platName: fallback.platform,
        geminiApiKey: apiKey
      });

      const result = {
        ...fallback,
        aiPowered: true,
        engine: 'gemini-2.5-flash',
        scenarios
      };
      setCachedAiResult(cacheKey, result);
      return result;
    } catch (err) {
      console.warn('Gemini LLM fallback triggered:', err.message);
      return fallback;
    }
  })();

  aiInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(cacheKey);
  }
}

module.exports = {
  generateAdaptedIdeas,
  generateAdaptedIdeasAsync,
  clearAiCache,
  getAiCacheStats
};
