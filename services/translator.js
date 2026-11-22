// Сервис перевода иностранных описаний и названий трендов
// Правило: Украинский (uk), Русский (ru) и Английский (en) — НЕ считаются иностранными.
// Любые другие языки (испанский, французский, немецкий, хинди, корейский, турецкий, японский и др.)
// считаются иностранными и автоматически переводятся!

const NON_FOREIGN_LANGS = new Set(['ru', 'uk', 'en']);

// Кэш переводов в памяти, чтобы не нагружать сеть
const translationCache = new Map();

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

  // Быстрая эвристика: если в тексте есть кириллица (русский / украинский буквы є, і, ї, ґ) — не переводим
  const hasCyrillic = /[\u0400-\u04FF]/.test(clean);
  // Если чистый ASCII без латинских диакритических знаков (типичный английский) и нет экзотических знаков
  const hasNonLatinNonCyrillic = /[^\u0000-\u007F\u0400-\u04FF\s\d.,!?'"()#@\-:;/]/.test(clean);

  if (hasCyrillic && !hasNonLatinNonCyrillic) {
    return { translatedText: clean, originalText: clean, isForeign: false, detectedLang: 'ru' };
  }

  if (translationCache.has(clean)) {
    return translationCache.get(clean);
  }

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

    if (translationCache.size > 2000) translationCache.clear();
    translationCache.set(clean, result);
    return result;
  } catch (err) {
    // При таймауте или сетевой ошибке оставляем оригинальный текст
    const fallback = { translatedText: clean, originalText: clean, isForeign: false, detectedLang: 'unknown' };
    translationCache.set(clean, fallback);
    return fallback;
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

module.exports = {
  translateIfForeign,
  autoTranslateTrend
};
