// Сервис перевода иностранных описаний и названий трендов
// Правило: Украинский (uk), Русский (ru) и Английский (en) — НЕ считаются иностранными.
// Любые другие языки (испанский, французский, немецкий, хинди, корейский, турецкий, японский и др.)
// считаются иностранными и автоматически переводятся!

const NON_FOREIGN_LANGS = new Set(['ru', 'uk', 'en']);

// Кэш УСПЕШНЫХ переводов с ограничением размера (FIFO/LRU-подобная очистка)
const MAX_CACHE_SIZE = 2000;
const translationCache = new Map();

// Дедупликация одновременных запросов по одинаковому тексту
const inFlightRequests = new Map();

// Ограничитель параллельных HTTP-запросов к внешнему переводчику (защита от 429)
const MAX_CONCURRENT_TRANSLATIONS = 5;
let activeRequests = 0;
const requestQueue = [];

function runWithConcurrencyLimit(fn) {
  return new Promise((resolve, reject) => {
    const execute = async () => {
      activeRequests++;
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      } finally {
        activeRequests--;
        if (requestQueue.length > 0) {
          const next = requestQueue.shift();
          next();
        }
      }
    };

    if (activeRequests < MAX_CONCURRENT_TRANSLATIONS) {
      execute();
    } else {
      requestQueue.push(execute);
    }
  });
}

function setCacheEntry(key, value) {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    // Удаляем самый старый ключ вместо полной очистки кэша
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey !== undefined) translationCache.delete(oldestKey);
  }
  translationCache.set(key, value);
}

/**
 * Извлекает только буквенные символы (удаляя эмодзи, пунктуацию, цифры, валюты и пробелы).
 */
function extractLettersOnly(str) {
  return str
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, '')
    .replace(/[^\p{L}]/gu, '');
}

/**
 * Проверяет текст и переводит его, если язык иностранный (не ru, uk, en).
 * @param {string} text - Исходный текст (название, описание)
 * @returns {Promise<{translatedText: string, originalText: string, isForeign: boolean, detectedLang: string}>}
 */
async function translateIfForeign(text) {
  if (!text || typeof text !== 'string') {
    return { translatedText: text || '', originalText: text || '', isForeign: false, detectedLang: 'ru' };
  }

  const clean = text.trim();
  if (!clean || clean.length < 3) {
    return { translatedText: clean, originalText: clean, isForeign: false, detectedLang: 'en' };
  }

  // Быстрая эвристика без сетевых запросов:
  // 1) Только цифры/эмодзи/пунктуация без букв -> не переводим
  const lettersOnly = extractLettersOnly(clean);
  if (!lettersOnly) {
    return { translatedText: clean, originalText: clean, isForeign: false, detectedLang: 'ru' };
  }

  // 2) Если в тексте есть кириллица (ru/uk) и нет не-кириллических/не-латинских алфавитов (CJK, арабский и т.д.) -> не переводим
  const hasCyrillic = /\p{Script=Cyrillic}/u.test(lettersOnly);
  const hasForeignScript = /[^\p{Script=Cyrillic}\p{Script=Latin}]/u.test(lettersOnly);
  if (hasCyrillic && !hasForeignScript) {
    const isUkrainian = /[єіїґЄІЇҐ]/.test(lettersOnly);
    return {
      translatedText: clean,
      originalText: clean,
      isForeign: false,
      detectedLang: isUkrainian ? 'uk' : 'ru'
    };
  }

  if (translationCache.has(clean)) {
    return translationCache.get(clean);
  }

  // Дедупликация: если перевод этой же строки уже в полёте, ждём его результат
  if (inFlightRequests.has(clean)) {
    return inFlightRequests.get(clean);
  }

  const promise = runWithConcurrencyLimit(async () => {
    try {
      const encoded = encodeURIComponent(clean.slice(0, 500));
      let url = `https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=auto&tl=ru&dt=t&q=${encoded}`;
      let res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (!res.ok) {
        url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t&q=${encoded}`;
        res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const detectedLang = (data[2] || 'en').toLowerCase();
      const isForeign = !NON_FOREIGN_LANGS.has(detectedLang);

      let translated = clean;
      if (isForeign && Array.isArray(data[0])) {
        translated = data[0].map(chunk => chunk[0] || '').join('').trim();
      }

      const result = {
        translatedText: translated || clean,
        originalText: clean,
        isForeign,
        detectedLang
      };

      setCacheEntry(clean, result);
      return result;
    } catch (_) {
      // При таймауте или сетевой ошибке возвращаем оригинал, но НЕ отравляем кэш ошибкой
      return {
        translatedText: clean,
        originalText: clean,
        isForeign: false,
        detectedLang: 'unknown'
      };
    }
  });

  inFlightRequests.set(clean, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(clean);
  }
}

/**
 * Обрабатывает объект тренда: если заголовок или описание на иностранном языке — переводит.
 */
async function autoTranslateTrend(trend) {
  if (!trend) return trend;

  const [titleTrans, descTrans] = await Promise.all([
    translateIfForeign(trend.title),
    translateIfForeign(trend.description)
  ]);

  const isForeign = titleTrans.isForeign || descTrans.isForeign;

  // Также переводим видео-примеры, если они иностранные
  const translatedExamples = await Promise.all((trend.topExamples || []).map(async (ex) => {
    if (!ex) return ex;
    const [exTitleTrans, exDescTrans] = await Promise.all([
      translateIfForeign(ex.title),
      translateIfForeign(ex.whatIsShown)
    ]);
    return {
      ...ex,
      title: exTitleTrans.isForeign ? exTitleTrans.translatedText : ex.title,
      originalTitle: exTitleTrans.isForeign ? exTitleTrans.originalText : undefined,
      whatIsShown: exDescTrans.isForeign ? exDescTrans.translatedText : ex.whatIsShown,
      originalWhatIsShown: exDescTrans.isForeign ? exDescTrans.originalText : undefined,
      isForeign: exTitleTrans.isForeign || exDescTrans.isForeign,
      detectedLang: exTitleTrans.detectedLang || exDescTrans.detectedLang
    };
  }));

  return {
    ...trend,
    title: titleTrans.isForeign ? titleTrans.translatedText : trend.title,
    originalTitle: titleTrans.isForeign ? titleTrans.originalText : undefined,
    description: descTrans.isForeign ? descTrans.translatedText : trend.description,
    originalDescription: descTrans.isForeign ? descTrans.originalText : undefined,
    isForeign,
    foreignLang: isForeign ? (titleTrans.detectedLang !== 'en' && !NON_FOREIGN_LANGS.has(titleTrans.detectedLang) ? titleTrans.detectedLang : descTrans.detectedLang) : null,
    topExamples: translatedExamples
  };
}

function getTranslatorStats() {
  return {
    cacheSize: translationCache.size,
    inFlight: inFlightRequests.size,
    activeRequests,
    queuedRequests: requestQueue.length
  };
}

function clearTranslationCache() {
  translationCache.clear();
}

module.exports = {
  translateIfForeign,
  autoTranslateTrend,
  getTranslatorStats,
  clearTranslationCache
};
