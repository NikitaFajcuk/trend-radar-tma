// Движок авто-алертов и ежедневных дайджестов по выбранным нишам пользователя
// Подбирает самые быстрорастущие тренды (24–72ч) по нишам блогера и формирует Telegram HTML-дайджест с deep-links.

const { searchTrends } = require('./trendEngine');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeNiches(input) {
  const arr = Array.isArray(input)
    ? input
    : (typeof input === 'string' ? input.split(',') : []);

  const seen = new Set();
  const result = [];
  for (const raw of arr) {
    const clean = String(raw || '').trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 3) break;
  }
  return result;
}

function parseGrowthNum(growthPercent) {
  const m = String(growthPercent || '').match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Собирает персональный Топ-3 взлетающих трендов по нишам пользователя.
 */
async function buildUserAlertsDigest({ niches = [], minGrowthPercent = 150, webappUrl = '' } = {}) {
  const cleanNiches = normalizeNiches(niches);
  const queries = cleanNiches.length > 0 ? cleanNiches : [''];
  const byId = new Map();

  for (const q of queries) {
    let found = await searchTrends({ query: q, days: '3', platform: 'all', sortBy: 'velocity' });
    if (!found.length) {
      found = await searchTrends({ query: q, days: '7', platform: 'all', sortBy: 'velocity' });
    }
    for (const t of found) {
      if (!byId.has(t.id)) {
        byId.set(t.id, t);
      }
    }
  }

  let ranked = Array.from(byId.values()).sort((a, b) => (b.dailyGrowth || 0) - (a.dailyGrowth || 0));
  const filtered = ranked.filter(t => parseGrowthNum(t.growthPercent) >= Number(minGrowthPercent || 0));
  const top3 = (filtered.length > 0 ? filtered : ranked).slice(0, 3);

  const headerNiche = cleanNiches.length > 0 ? cleanNiches.join(', ') : 'Все взлетающие темы';
  const bodyBlocks = top3.map((t, i) => {
    const dailyM = ((t.dailyGrowth || 0) / 1000000).toFixed(1);
    return (
      `<b>${i + 1}. [${escapeHtml(String(t.platform || '').toUpperCase())}] ${escapeHtml(t.title)}</b>\n` +
      `🚀 Рост: <b>${escapeHtml(t.growthPercent)}</b> (+${dailyM}M/день) • Индекс: <code>${t.viralScore}/100</code>\n` +
      `🎵 Звук: <i>${escapeHtml(t.soundName)}</i> (дроп ${escapeHtml(t.dropSecond || '0:03')})\n` +
      `💡 ${escapeHtml((t.description || '').slice(0, 140))}...`
    );
  });

  const text = [
    `🔔 <b>ДАЙДЖЕСТ ВЗЛЕТАЮЩИХ ТРЕНДОВ — TrendRadar</b>`,
    `🎯 Ваши ниши: <b>${escapeHtml(headerNiche)}</b>`,
    ``,
    bodyBlocks.join('\n\n──────────────\n\n')
  ].join('\n');

  const isHttps = Boolean(webappUrl && webappUrl.startsWith('https://'));
  const baseUrl = isHttps ? webappUrl.replace(/\/+$/, '') : '';
  const inline_keyboard = [];
  if (isHttps && top3.length > 0) {
    top3.forEach((t, i) => {
      inline_keyboard.push([{
        text: `🚀 Открыть тренд #${i + 1} (${String(t.platform || '').toUpperCase()})`,
        web_app: { url: `${baseUrl}/?startapp=trend_${encodeURIComponent(t.id)}` }
      }]);
    });
  }

  return {
    niches: cleanNiches,
    trends: top3,
    text,
    reply_markup: inline_keyboard.length > 0 ? { inline_keyboard } : undefined
  };
}

/**
 * Проходит по всем активным подписчикам и рассылает ежедневный дайджест (не чаще 1 раза в день).
 */
async function runDailyAlertsSweep({ storage, tgApiCall, botToken, webappUrl = '', force = false }) {
  if (!botToken) {
    return { ok: false, error: 'Bot token not configured', checked: 0, sent: 0, skipped: 0, errors: 0 };
  }

  const todayStr = new Date().toISOString().split('T')[0];
  const subs = await storage.listEnabledAlertSubscriptions();

  let sent = 0;
  let skipped = 0;
  let errors = 0;

  for (const sub of subs) {
    if (!force && sub.lastSentAt === todayStr) {
      skipped++;
      continue;
    }

    try {
      const digest = await buildUserAlertsDigest({
        niches: sub.niches,
        minGrowthPercent: sub.minGrowthPercent,
        webappUrl
      });

      if (!digest.trends.length) {
        skipped++;
        continue;
      }

      const payload = {
        chat_id: sub.chatId,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        text: digest.text
      };
      if (digest.reply_markup) {
        payload.reply_markup = digest.reply_markup;
      }

      const res = await tgApiCall(botToken, 'sendMessage', payload);
      if (res && res.ok) {
        await storage.saveAlertSubscription(sub.userId, {
          ...sub,
          lastSentAt: todayStr
        });
        sent++;
      } else {
        errors++;
      }
    } catch (_) {
      errors++;
    }
  }

  return { ok: true, checked: subs.length, sent, skipped, errors };
}

module.exports = {
  normalizeNiches,
  buildUserAlertsDigest,
  runDailyAlertsSweep
};
