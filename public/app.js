// Клиентская логика Telegram Mini App "TrendRadar"
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  try {
    if (tg.setHeaderColor) tg.setHeaderColor('secondary_bg_color');
    if (tg.setBackgroundColor) tg.setBackgroundColor('bg_color');
  } catch (_) {}
}

function haptic(type = 'light') {
  try {
    tg?.HapticFeedback?.impactOccurred(type);
  } catch (_) {}
}

function hapticNotification(type = 'success') {
  try {
    tg?.HapticFeedback?.notificationOccurred(type);
  } catch (_) {}
}

function hapticSelection() {
  try {
    tg?.HapticFeedback?.selectionChanged();
  } catch (_) {}
}

// Изолированная авторизация запросов: в Telegram передаёт подписанный initData, в браузере — локальный ID сессии
function getClientSessionId() {
  try {
    let sid = localStorage.getItem('tr_client_session');
    if (!sid) {
      sid = 's_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('tr_client_session', sid);
    }
    return sid;
  } catch (_) {
    return '';
  }
}

function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (tg?.initData) {
    headers['X-Telegram-Init-Data'] = tg.initData;
  } else {
    const sid = getClientSessionId();
    if (sid) headers['X-Client-Session'] = sid;
  }
  return fetch(url, { ...options, headers });
}

// Состояние приложения
const state = {
  platform: 'all',
  query: '',
  days: 'all',
  dateFrom: '',
  dateTo: '',
  sortBy: 'viralScore',
  extraPage: 1,
  trends: [],
  selectedTrend: null,
  plan: [],
  planFilter: 'all',
  accounts: [],
  authTargetPlatform: null
};

let growthChartInstance = null;

// Форматирование больших чисел просмотров (14800000 -> 14.8M)
function formatViews(num) {
  if (!num && num !== 0) return '0';
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return String(num);
}

function getPlatformLabel(platform) {
  if (platform === 'tiktok') return '🎵 TikTok';
  if (platform === 'youtube') return '▶️ YouTube Shorts';
  if (platform === 'instagram') return '📸 Instagram Reels';
  return platform;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Управление модальными окнами и Telegram BackButton (без утечки слушателей)
function openModal(modalId) {
  haptic('light');
  document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.add('hidden'));
  document.getElementById(modalId)?.classList.remove('hidden');
  document.body.classList.add('modal-open');

  if (tg?.BackButton) {
    try { tg.BackButton.offClick(closeAllModals); } catch (_) {}
    tg.BackButton.onClick(closeAllModals);
    tg.BackButton.show();
  }
}

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.add('hidden'));
  document.body.classList.remove('modal-open');

  // Устранение утечки звука: останавливаем и очищаем плеер YouTube / HTML5 video
  const playerBox = document.getElementById('modalVideoPlayerBox');
  if (playerBox) {
    playerBox.innerHTML = '';
  }

  if (tg?.BackButton) {
    try { tg.BackButton.offClick(closeAllModals); } catch (_) {}
    tg.BackButton.hide();
  }
}

let toastTimer = null;
function showToast(message, isError = false) {
  const el = document.getElementById('cyberToast');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('toast-error', Boolean(isError));
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 2800);
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

function formatFilmingKitText(kit) {
  return [
    `🎬 ПАКЕТ ДЛЯ СЪЁМКИ — TrendRadar`,
    `📌 ${kit.title || 'Идея для видео'}`,
    kit.platform ? `📱 Платформа: ${String(kit.platform).toUpperCase()}` : '',
    kit.soundName ? `🎵 Звук: ${kit.soundName}` : '',
    kit.dropSecond ? `⚡ Точка дропа: ${kit.dropSecond}` : '',
    kit.hook ? `\n🎯 Хук (0:00–0:03):\n${kit.hook}` : '',
    kit.action ? `\n🎬 Действие / Переход:\n${kit.action}` : '',
    kit.onScreenText ? `\n📝 Титры на экране:\n${kit.onScreenText}` : '',
    kit.cta ? `\n💬 Финал / CTA:\n${kit.cta}` : '',
    kit.filmingTip ? `\n🎥 Совет по съёмке:\n${kit.filmingTip}` : '',
    kit.howToFilm ? `\n📋 Пошагово:\n${kit.howToFilm}` : '',
    Array.isArray(kit.hashtags) && kit.hashtags.length ? `\n🏷 ${kit.hashtags.join(' ')}` : '',
    kit.originalUrl ? `\n🔗 Оригинал: ${kit.originalUrl}` : ''
  ].filter(Boolean).join('\n');
}

async function sendFilmingKitToTelegram(kit, triggerBtn = null) {
  haptic('medium');
  const initData = tg?.initData || '';
  if (!initData) {
    // Открыто в обычном браузере вне Telegram — копируем в буфер и честно предупреждаем
    await copyTextToClipboard(formatFilmingKitText(kit));
    hapticNotification('success');
    showToast('📋 Скопировано в буфер (отправка ботом работает внутри Telegram)');
    return;
  }

  const prevText = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '⏳ Отправка...';
  }
  try {
    const res = await apiFetch('/api/telegram/send-kit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...kit, initData })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Не удалось отправить в Telegram');
    }
    hapticNotification('success');
    showToast('✈️ Пакет для съёмки отправлен в ваш чат с ботом!');
    if (triggerBtn) triggerBtn.textContent = '✅ Отправлено!';
  } catch (err) {
    hapticNotification('error');
    await copyTextToClipboard(formatFilmingKitText(kit));
    showToast(`⚠️ ${err.message} — пакет скопирован в буфер`, true);
    if (triggerBtn) triggerBtn.textContent = prevText;
  } finally {
    if (triggerBtn) {
      setTimeout(() => {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevText;
      }, 1800);
    }
  }
}

// Сброс всех фильтров поиска
function resetAllFilters() {
  state.query = '';
  state.days = 'all';
  state.dateFrom = '';
  state.dateTo = '';
  state.platform = 'all';

  const searchInput = document.getElementById('nicheSearchInput');
  if (searchInput) searchInput.value = '';
  document.getElementById('clearSearchBtn')?.classList.add('hidden');

  document.querySelectorAll('.plat-btn').forEach(b => {
    const isAll = b.dataset.platform === 'all';
    b.classList.toggle('active', isAll);
    b.setAttribute('aria-selected', isAll ? 'true' : 'false');
  });

  document.querySelectorAll('.chip').forEach(c => {
    c.classList.toggle('active', c.dataset.query === '');
  });

  document.querySelectorAll('.time-pill').forEach(p => {
    p.classList.toggle('active', p.dataset.days === 'all');
  });

  document.getElementById('customDatesRow')?.classList.add('hidden');
  loadTrends();
}

// ==========================================
// 1. ЗАГРУЗКА И ОТРИСОВКА ТРЕНДОВ
// ==========================================
async function loadTrends() {
  state.extraPage = 1;
  const loadMoreBtn = document.getElementById('loadMoreTrendsBtn');
  if (loadMoreBtn) {
    loadMoreBtn.disabled = false;
    loadMoreBtn.textContent = '🌱 Показать ещё идеи (менее популярные и незаезженные тренды)';
  }

  const params = new URLSearchParams({
    platform: state.platform,
    query: state.query,
    days: state.days,
    dateFrom: state.dateFrom,
    dateTo: state.dateTo,
    sortBy: state.sortBy
  });

  const summaryEl = document.getElementById('resultsSummaryText');
  summaryEl.textContent = 'Обновление радара трендов...';

  try {
    const res = await fetch(`/api/trends?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.trends = data.trends || [];

    document.getElementById('count-all').textContent = state.trends.length;
    const badge = document.getElementById('engineStatusBadge');
    if (data.liveYoutubeActive || data.liveRapidApiActive) {
      badge.textContent = '🟢 LIVE API + Smart Engine';
    } else {
      badge.textContent = '⚡ Гибридный движок (Вариант 1+2)';
    }

    const qText = state.query ? ` по запросу «${escapeHtml(state.query)}»` : '';
    summaryEl.textContent = `Найдено трендов: ${state.trends.length}${qText}`;

    renderTrendsList();
    populateAiTrendSelect();
  } catch (err) {
    summaryEl.textContent = 'Ошибка загрузки трендов';
    const container = document.getElementById('trendsListContainer');
    if (container) {
      container.innerHTML = `
        <div class="section-box" style="text-align:center; padding: 26px 14px; border-color: rgba(239, 68, 68, 0.4);">
          <p style="font-size:1.05rem; margin-bottom:6px; color:#f87171;">⚠️ Не удалось загрузить тренды</p>
          <p class="muted-text">Проверьте подключение к сети или обновите ленту.</p>
          <button id="retryTrendsBtn" class="primary-search-btn" style="margin-top:10px;">🔄 Повторить попытку</button>
        </div>
      `;
      document.getElementById('retryTrendsBtn')?.addEventListener('click', loadTrends);
    }
  }
}

function renderTrendsList() {
  const container = document.getElementById('trendsListContainer');
  if (!state.trends.length) {
    container.innerHTML = `
      <div class="section-box" style="text-align:center; padding: 26px 14px;">
        <p style="font-size:1.05rem; margin-bottom:6px;">По этим фильтрам трендов не найдено</p>
        <p class="muted-text">Попробуйте расширить диапазон дат или выбрать «За всё время».</p>
        <button id="resetFiltersEmptyBtn" class="primary-search-btn" style="margin-top:10px;">Сбросить фильтры</button>
      </div>
    `;
    document.getElementById('resetFiltersEmptyBtn')?.addEventListener('click', resetAllFilters);
    return;
  }

  container.innerHTML = state.trends.map(item => `
    <article class="trend-card" data-id="${item.id}">
      <div class="card-top">
        <div class="plat-badges-group">
          <span class="plat-pill ${item.platform}">${getPlatformLabel(item.platform)}</span>
          <span class="stage-pill">${item.stage}</span>
          ${item.isForeign ? '<span class="stage-pill" style="background:rgba(99,102,241,0.22); color:#a5b4fc; border:1px solid rgba(99,102,241,0.45); font-weight:600;" title="Описание переведено с иностранного языка">🌐 Переведено</span>' : ''}
        </div>
        <span class="viral-score-badge">🔥 ${item.viralScore}/100</span>
      </div>

      <h3 class="trend-title">${escapeHtml(item.title)}</h3>

      <div class="trend-sound-line">
        <span class="cyber-sound-wave" aria-hidden="true">
          <span class="wave-bar"></span>
          <span class="wave-bar"></span>
          <span class="wave-bar"></span>
          <span class="wave-bar"></span>
        </span>
        <span class="sound-title-txt">${escapeHtml(item.soundName)}</span>
        <span class="sound-drop-tag">⚡ ДРОП ${item.dropSecond || '0:03'}</span>
      </div>

      <div class="trend-metrics-row">
        <div class="metric-cell">
          <span>Просмотры</span>
          <strong>${formatViews(item.totalViews)}</strong>
        </div>
        <div class="metric-cell">
          <span>Рост / сутки</span>
          <strong class="text-green">+${formatViews(item.dailyGrowth)} (${item.growthPercent})</strong>
        </div>
        <div class="metric-cell">
          <span>Старт взлёта</span>
          <strong>${item.startedAt} (${item.daysActive} дн.)</strong>
        </div>
      </div>

      <div class="card-footer">
        <span>🎬 Видео-примеров: <strong>${(item.topExamples || []).length} шт.</strong> • ${escapeHtml(item.category)}</span>
        <div class="card-quick-btns">
          <button class="mini-action-btn btn-quick-watch" data-id="${item.id}">▶️ Видео (${(item.topExamples || []).length})</button>
          <button class="mini-action-btn btn-quick-ai" data-id="${item.id}">✨ Сценарий</button>
          <button class="mini-action-btn btn-quick-plan" data-id="${item.id}">+ В план</button>
        </div>
      </div>
    </article>
  `).join('');

  // Обработчики клика на карточку и быстрые кнопки
  container.querySelectorAll('.trend-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-quick-ai') || e.target.closest('.btn-quick-plan') || e.target.closest('.btn-quick-watch')) return;
      const trend = state.trends.find(t => t.id === card.dataset.id);
      if (trend) openTrendModal(trend, false);
    });
  });

  container.querySelectorAll('.btn-quick-watch').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trend = state.trends.find(t => t.id === btn.dataset.id);
      if (trend) openTrendModal(trend, true);
    });
  });

  container.querySelectorAll('.btn-quick-ai').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trend = state.trends.find(t => t.id === btn.dataset.id);
      if (trend) jumpToAiWithTrend(trend);
    });
  });

  container.querySelectorAll('.btn-quick-plan').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trend = state.trends.find(t => t.id === btn.dataset.id);
      if (trend) {
        await saveTrendToPlan(trend);
        btn.textContent = '✅ В плане';
      }
    });
  });
}

// ==========================================
// 2. МОДАЛЬНОЕ ОКНО ТРЕНДА + ГРАФИК РОСТА
// ==========================================
function openTrendModal(trend, autoPlayVideo = false) {
  state.selectedTrend = trend;

  const badge = document.getElementById('modalPlatformBadge');
  badge.className = `plat-pill ${trend.platform}`;
  badge.textContent = getPlatformLabel(trend.platform);

  document.getElementById('modalTitle').textContent = trend.title;
  document.getElementById('modalStartedAt').textContent = `${trend.startedAt} (${trend.daysActive} дн. назад)`;
  document.getElementById('modalTotalViews').textContent = `${formatViews(trend.totalViews)} (${(trend.videosCount || 0).toLocaleString('ru-RU')} клипов)`;
  document.getElementById('modalGrowth').textContent = `+${formatViews(trend.dailyGrowth)}/день (${trend.growthPercent})`;
  document.getElementById('modalViralScore').textContent = `${trend.viralScore}/100 • ER ${trend.engagementRate}`;

  document.getElementById('modalSoundName').textContent = trend.soundName;
  document.getElementById('modalDropSecond').textContent = trend.dropSecond || '0:03';
  const modalDescEl = document.getElementById('modalDescription');
  if (trend.isForeign && trend.originalDescription) {
    modalDescEl.innerHTML = `${escapeHtml(trend.description)}<div style="margin-top:6px; font-size:0.75rem; color:#a5b4fc; background:rgba(99,102,241,0.12); padding:5px 8px; border-radius:6px; border-left:2px solid #6366f1;">🌐 <em>Переведено с иностранного языка. Оригинал:</em> «${escapeHtml(trend.originalDescription)}»</div>`;
  } else {
    modalDescEl.textContent = trend.description;
  }
  document.getElementById('modalHowToFilm').textContent = trend.howToFilm;

  // Хэштеги
  const tagsWrap = document.getElementById('modalHashtags');
  tagsWrap.innerHTML = (trend.hashtags || []).map(tag => `<span class="tag-chip">${escapeHtml(tag)}</span>`).join('');
  tagsWrap.querySelectorAll('.tag-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      navigator.clipboard?.writeText(chip.textContent);
      hapticNotification('success');
      const old = chip.textContent;
      chip.textContent = 'Скопировано!';
      setTimeout(() => { chip.textContent = old; }, 900);
    });
  });

  // Примеры видео и встроенный YouTube плеер
  const examples = trend.topExamples || [];
  const playerBox = document.getElementById('modalVideoPlayerBox');
  const exWrap = document.getElementById('modalExamples');

  function renderActiveVideoPlayer(idx, autoPlayIframe = false) {
    const ex = examples[idx];
    if (!ex) {
      playerBox.innerHTML = '';
      return;
    }

    const ytId = ex.youtubeEmbedId || '';
    const isNativeVideo = !ytId;
    const thumbUrl = ex.thumbnailUrl || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '');
    const ytDirect = ytId ? (ex.youtubeDirectUrl || `https://www.youtube.com/shorts/${ytId}`) : '';
    const embedUrl = ytId ? `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1&playsinline=1` : '';
    const hasNativeMp4 = Boolean(ex.previewMp4);

    let stageContent = '';
    if (autoPlayIframe && ytId) {
      stageContent = `
        <iframe
          width="100%"
          height="310"
          src="${embedUrl}"
          title="${escapeHtml(ex.title)}"
          frameborder="0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
          style="width:100%; height:310px; display:block; border:none; background:#000;">
        </iframe>
      `;
    } else if (autoPlayIframe && hasNativeMp4) {
      stageContent = `
        <video
          src="${escapeHtml(ex.previewMp4)}"
          poster="${escapeHtml(thumbUrl)}"
          controls
          autoplay
          playsinline
          style="width:100%; height:310px; display:block; background:#000; object-fit:contain;">
        </video>
      `;
    } else {
      const canInlinePlay = Boolean(ytId || hasNativeMp4);
      stageContent = `
        <div id="realVideoPosterWrap" data-playable="${canInlinePlay ? '1' : '0'}" style="position:relative; width:100%; height:290px; background:#08080c; cursor:pointer; overflow:hidden; display:flex; align-items:center; justify-content:center;">
          ${thumbUrl ? `
          <img
            src="${thumbUrl}"
            alt="Превью видео"
            style="width:100%; height:100%; object-fit:cover; opacity:0.86; transition:transform 0.25s ease;"
            onerror="this.style.display='none'"
          />` : ''}
          <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.15) 45%, rgba(0,0,0,0.85) 100%);"></div>

          <div style="position:absolute; top:12px; left:12px; background:rgba(0,0,0,0.7); border:1px solid rgba(255,255,255,0.2); padding:4px 10px; border-radius:8px; font-size:0.75rem; font-weight:700; color:#fff;">
            🎬 Оригинальное видео-пример #${idx + 1} (${trend.platform.toUpperCase()})
          </div>

          ${canInlinePlay ? `
          <button id="launchRealEmbedBtn" style="position:relative; z-index:2; background:linear-gradient(135deg, #ff2a2a, #e1306c); color:#fff; border:2px solid rgba(255,255,255,0.85); border-radius:99px; padding:14px 26px; font-size:0.95rem; font-weight:800; cursor:pointer; box-shadow:0 8px 25px rgba(255,42,42,0.5); display:flex; align-items:center; gap:9px;">
            ▶️ Воспроизвести оригинальное видео
          </button>` : `
          <a href="${ex.directUrl || trend.originalUrl}" target="_blank" rel="noopener" style="position:relative; z-index:2; background:linear-gradient(135deg, #ff2a5f, #2563eb); color:#fff; border:2px solid rgba(255,255,255,0.85); border-radius:99px; padding:14px 26px; font-size:0.95rem; font-weight:800; text-decoration:none; box-shadow:0 8px 25px rgba(37,99,235,0.45); display:flex; align-items:center; gap:9px;">
            ↗ Открыть оригинал в ${trend.platform.toUpperCase()}
          </a>`}

          <div style="position:absolute; bottom:12px; left:14px; right:14px; color:#fff; font-size:0.84rem; font-weight:700; text-shadow:0 2px 6px rgba(0,0,0,0.9);">
            ${escapeHtml(ex.author)} — ${escapeHtml(ex.title)}
          </div>
        </div>
      `;
    }

    const canInlinePlay = Boolean(ytId || hasNativeMp4);
    playerBox.innerHTML = `
      <div class="video-player-stage">
        ${stageContent}
      </div>
      <div class="video-player-caption" style="flex-wrap:wrap;">
        <div style="flex:1; min-width:200px;">
          <strong>🎬 Видео #${idx + 1}: ${escapeHtml(ex.author)}</strong> — ${escapeHtml(ex.title)}
          <div style="color:#34d399; font-size:0.74rem; margin-top:3px;">
            👁 ${escapeHtml(ex.views)} просмотров • ❤️ ${escapeHtml(ex.likes || '120K')} • 🎵 ${escapeHtml(trend.soundName)}
          </div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${!autoPlayIframe && canInlinePlay ? `<button id="captionPlayHereBtn" class="watch-inline-btn">▶️ Включить плеер здесь</button>` : ''}
          ${ytDirect ? `<a href="${ytDirect}" target="_blank" rel="noopener" class="watch-ext-link">▶️ YouTube Shorts</a>` : ''}
          <a href="${ex.directUrl || trend.originalUrl}" target="_blank" rel="noopener" class="watch-ext-link">
            ↗ ${isNativeVideo ? `Открыть в ${trend.platform.toUpperCase()}` : `Поиск в ${trend.platform.toUpperCase()}`}
          </a>
        </div>
      </div>
    `;

    exWrap.querySelectorAll('.video-card-item').forEach((el, i) => {
      el.classList.toggle('active-video', i === idx);
    });

    const posterWrap = document.getElementById('realVideoPosterWrap');
    const playHereBtn = document.getElementById('captionPlayHereBtn');
    if (posterWrap && posterWrap.dataset.playable === '1') {
      posterWrap.addEventListener('click', () => renderActiveVideoPlayer(idx, true));
    }
    if (playHereBtn) {
      playHereBtn.addEventListener('click', () => renderActiveVideoPlayer(idx, true));
    }
  }

  exWrap.innerHTML = examples.map((ex, i) => {
    const ytId = ex.youtubeEmbedId || '';
    const thumbUrl = ex.thumbnailUrl || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '');
    const canInlinePlay = Boolean(ytId || ex.previewMp4);
    return `
      <div class="video-card-item ${i === 0 ? 'active-video' : ''}" data-idx="${i}">
        <div class="video-card-main">
          ${thumbUrl ? `
          <img
            src="${thumbUrl}"
            alt="Кадр"
            class="video-card-thumb"
            onerror="this.style.display='none'"
          />` : ''}
          <div class="video-card-info">
            <div class="video-card-title">🎬 Видео #${i + 1}: ${escapeHtml(ex.title)}</div>
            <div class="video-card-meta">Автор: <strong>${escapeHtml(ex.author)}</strong> • <span class="text-green">👁 ${escapeHtml(ex.views)}</span> • ⏱ ${ex.duration || '0:15'}</div>
            ${ex.whatIsShown ? `<div class="video-card-desc">👁 Что на видео: ${escapeHtml(ex.whatIsShown)} ${ex.isForeign ? '<span style="color:#a5b4fc; font-size:0.68rem; margin-left:4px;">(🌐 переведено)</span>' : ''}</div>` : ''}
          </div>
        </div>
        <div class="video-card-actions">
          ${canInlinePlay ? `<button class="watch-inline-btn" data-idx="${i}">▶️ Смотреть</button>` : ''}
          <a href="${ex.directUrl || trend.originalUrl}" target="_blank" rel="noopener" class="watch-ext-link">↗ Оригинал</a>
        </div>
      </div>
    `;
  }).join('');

  renderActiveVideoPlayer(0, autoPlayVideo);

  exWrap.querySelectorAll('.watch-inline-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      renderActiveVideoPlayer(Number(btn.dataset.idx), true);
    });
  });

  document.getElementById('modalOriginalLink').href = trend.originalUrl || '#';

  openModal('trendModal');
  renderTrendGrowthChart(trend.history || []);

  if (autoPlayVideo) {
    setTimeout(() => {
      document.getElementById('modalVideoPlayerBox')?.scrollIntoView({ behavior: 'smooth' });
    }, 150);
  }
}

function renderTrendGrowthChart(history) {
  const canvas = document.getElementById('trendGrowthChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (growthChartInstance) {
    growthChartInstance.destroy();
  }

  const labels = history.map(h => h.date.slice(5)); // MM-DD
  const values = history.map(h => h.views);

  growthChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Накопленные просмотры',
        data: values,
        borderColor: '#10b981',
        backgroundColor: 'rgba(16, 185, 129, 0.16)',
        borderWidth: 2.5,
        pointRadius: 3,
        fill: true,
        tension: 0.35
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false }
      },
      scales: {
        x: {
          ticks: { color: '#939bb2', font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.04)' }
        },
        y: {
          ticks: {
            color: '#939bb2',
            font: { size: 10 },
            callback: val => formatViews(val)
          },
          grid: { color: 'rgba(255,255,255,0.05)' }
        }
      }
    }
  });
}

// ==========================================
// 3. ИИ-СЦЕНАРИСТ АДАПТАЦИИ ПОД НИШУ
// ==========================================
function populateAiTrendSelect() {
  const sel = document.getElementById('aiTrendSelect');
  if (!sel) return;
  sel.innerHTML = state.trends.map(t =>
    `<option value="${t.id}">[${t.platform.toUpperCase()}] ${escapeHtml(t.title)}</option>`
  ).join('');
}

function jumpToAiWithTrend(trend) {
  switchTab('tab-ai');
  const sel = document.getElementById('aiTrendSelect');
  if (sel) sel.value = trend.id;
  if (state.query) {
    document.getElementById('aiNicheInput').value = state.query;
  }
  runAiScenarioGenerator();
}

async function runAiScenarioGenerator() {
  haptic('medium');
  const selId = document.getElementById('aiTrendSelect')?.value;
  const trend = state.trends.find(t => t.id === selId) || state.trends[0] || {};
  const userNiche = document.getElementById('aiNicheInput')?.value.trim() || 'танцы / автозапчасти';

  const container = document.getElementById('aiResultsContainer');
  container.innerHTML = `<div class="section-box">⏳ Генерируем 3 уникальных сценария под нишу «${escapeHtml(userNiche)}»...</div>`;

  try {
    const res = await fetch('/api/generate-idea', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trendTitle: trend.title || 'Трендовый звук',
        trendDescription: trend.description || '',
        trendHowToFilm: trend.howToFilm || '',
        trendSound: trend.soundName || 'Популярная музыка',
        dropSecond: trend.dropSecond || '0:03',
        platform: trend.platform || 'tiktok',
        userNiche
      })
    });
    const data = await res.json();
    if (!data.ok || !data.result) {
      throw new Error(data.error || 'Сбой генерации');
    }

    const { scenarios, sound, dropSecond, aiPowered, engine } = data.result;
    const engineBanner = aiPowered
      ? `<div class="ai-engine-banner ai-live"><span>✨ Сгенерировано живой нейросетью под механику тренда</span><span class="ai-engine-pill">⚡ ${escapeHtml(engine || 'Gemini 2.5 Flash')}</span></div>`
      : `<div class="ai-engine-banner"><span>⚙️ Контекстный режим (добавьте Gemini API Key в «Аккаунты» для живой LLM)</span><span class="ai-engine-pill fallback-pill">Smart Engine</span></div>`;

    container.innerHTML = engineBanner + scenarios.map((sc, idx) => `
      <div class="ai-scenario-card" data-sc-idx="${idx}">
        <span class="scenario-badge">${escapeHtml(sc.badge)}</span>
        <h3 style="font-size:0.98rem; margin-bottom:6px;">${escapeHtml(sc.title)}</h3>
        <div class="scenario-step"><strong>🎯 Хук (0:00–${escapeHtml(dropSecond || '0:03')}):</strong><br>${escapeHtml(sc.hook)}</div>
        <div class="scenario-step"><strong>🎬 Основное действие и переход:</strong><br>${escapeHtml(sc.action)}</div>
        ${sc.onScreenText ? `<div class="scenario-screen-text"><strong>📝 Титры на экране:</strong> ${escapeHtml(sc.onScreenText)}</div>` : ''}
        <div class="scenario-step" style="margin-top:8px;"><strong>💬 Финал / Призыв к комментариям:</strong><br>${escapeHtml(sc.cta)}</div>
        ${sc.filmingTip ? `<div class="scenario-tip-box"><strong>🎥 Совет по съёмке:</strong> ${escapeHtml(sc.filmingTip)}</div>` : ''}
        <div class="scenario-actions-row">
          <button class="mini-action-btn save-sc-btn" data-sc-idx="${idx}">
            🗂 В план
          </button>
          <button class="mini-action-btn kit-copy-btn copy-sc-btn" data-sc-idx="${idx}">
            📋 Копировать
          </button>
          <button class="mini-action-btn kit-tg-btn tg-sc-btn" data-sc-idx="${idx}">
            ✈️ В Telegram
          </button>
        </div>
      </div>
    `).join('');

    const buildKitFromScenario = (sc) => ({
      title: sc.title,
      platform: trend.platform || 'tiktok',
      soundName: sound || trend.soundName || '',
      dropSecond: dropSecond || trend.dropSecond || '0:03',
      hook: sc.hook,
      action: sc.action,
      onScreenText: sc.onScreenText || '',
      cta: sc.cta,
      filmingTip: sc.filmingTip || '',
      hashtags: trend.hashtags || [],
      originalUrl: trend.originalUrl || ''
    });

    container.querySelectorAll('.save-sc-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sc = scenarios[Number(btn.dataset.scIdx)];
        if (!sc) return;
        try {
          await apiFetch('/api/plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              trendId: trend.id || '',
              title: sc.title,
              platform: trend.platform || 'tiktok',
              category: `ИИ-Адаптация: ${userNiche}`,
              nicheQuery: userNiche,
              notes: `${sc.hook}\n${sc.action}${sc.onScreenText ? `\nТитры: ${sc.onScreenText}` : ''}`,
              soundName: sound || '',
              status: 'idea'
            })
          });
          hapticNotification('success');
          showToast('✅ Сценарий добавлен в Контент-план!');
          await loadPlan();
          btn.textContent = '✅ В плане';
        } catch (_) {
          hapticNotification('error');
          btn.textContent = '❌ Ошибка';
        }
      });
    });

    container.querySelectorAll('.copy-sc-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sc = scenarios[Number(btn.dataset.scIdx)];
        if (!sc) return;
        const ok = await copyTextToClipboard(formatFilmingKitText(buildKitFromScenario(sc)));
        if (ok) {
          hapticNotification('success');
          showToast('📋 Сценарий и звук скопированы в буфер!');
          btn.textContent = '✅ Готово';
          setTimeout(() => { btn.textContent = '📋 Копировать'; }, 1500);
        }
      });
    });

    container.querySelectorAll('.tg-sc-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sc = scenarios[Number(btn.dataset.scIdx)];
        if (!sc) return;
        await sendFilmingKitToTelegram(buildKitFromScenario(sc), btn);
      });
    });
  } catch (err) {
    hapticNotification('error');
    container.innerHTML = `
      <div class="section-box" style="border-color: rgba(239, 68, 68, 0.4); text-align: center;">
        <p style="color:#f87171; margin-bottom:8px;">⚠️ Не удалось сгенерировать сценарий</p>
        <p class="muted-text">${escapeHtml(err.message || 'Ошибка сети')}</p>
        <button id="retryAiGenBtn" class="primary-search-btn" style="margin-top:10px;">🔄 Повторить попытку</button>
      </div>
    `;
    document.getElementById('retryAiGenBtn')?.addEventListener('click', runAiScenarioGenerator);
  }
}

// ==========================================
// 4. КОНТЕНТ-ПЛАН БЛОГЕРА
// ==========================================
async function loadPlan() {
  try {
    const res = await apiFetch('/api/plan');
    const data = await res.json();
    state.plan = data.plan || [];
    document.getElementById('navPlanCount').textContent = state.plan.length;
    renderPlan();
  } catch (err) {
    console.error('loadPlan error', err);
  }
}

async function saveTrendToPlan(trend) {
  haptic('medium');
  try {
    await apiFetch('/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trendId: trend.id,
        title: trend.title,
        platform: trend.platform,
        category: trend.category,
        nicheQuery: state.query || trend.category,
        notes: trend.howToFilm,
        soundName: trend.soundName,
        status: 'idea'
      })
    });
    hapticNotification('success');
    await loadPlan();
  } catch (_) {
    hapticNotification('error');
  }
}

function renderPlan() {
  const container = document.getElementById('planListContainer');
  const filtered = state.planFilter === 'all'
    ? state.plan
    : state.plan.filter(p => p.status === state.planFilter);

  if (!filtered.length) {
    container.innerHTML = `<div class="section-box" style="text-align:center;">В этой категории пока нет сохранённых идей.</div>`;
    return;
  }

  container.innerHTML = filtered.map(item => `
    <div class="plan-card" data-id="${item.id}">
      <div class="card-top">
        <span class="plat-pill ${item.platform}">${getPlatformLabel(item.platform)}</span>
        <select class="plan-status-select" data-id="${item.id}">
          <option value="idea" ${item.status === 'idea' ? 'selected' : ''}>💡 Идея</option>
          <option value="filming" ${item.status === 'filming' ? 'selected' : ''}>🎬 В съёмке</option>
          <option value="done" ${item.status === 'done' ? 'selected' : ''}>✅ Готово</option>
        </select>
      </div>
      <h4 style="font-size:0.95rem; margin-bottom:6px;">${escapeHtml(item.title)}</h4>
      <div class="trend-sound-line">🎵 ${escapeHtml(item.soundName || 'Оригинальный звук')}</div>
      <p class="muted-text" style="margin-bottom:8px;">📝 ${escapeHtml(item.notes || 'Без заметок')}</p>
      <div class="card-footer">
        <span>Добавлено: ${item.createdAt}</span>
        <div style="display:flex; gap:6px;">
          <button class="mini-action-btn view-plan-videos-btn" data-trend-id="${item.trendId || ''}" data-title="${escapeHtml(item.title)}">▶️ Смотреть видео</button>
          <button class="disconnect-btn del-plan-btn" data-id="${item.id}">Удалить</button>
        </div>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.view-plan-videos-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tId = btn.dataset.trendId;
      const found = state.trends.find(t => t.id === tId) || state.trends[0];
      if (found) openTrendModal(found, true);
    });
  });

  container.querySelectorAll('.plan-status-select').forEach(sel => {
    sel.addEventListener('change', async () => {
      try {
        await apiFetch(`/api/plan/${sel.dataset.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value })
        });
        hapticSelection();
        await loadPlan();
      } catch (_) {}
    });
  });

  container.querySelectorAll('.del-plan-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const confirmDelete = () => {
        return new Promise((resolve) => {
          if (tg?.showConfirm) {
            tg.showConfirm('Удалить эту идею из контент-плана?', resolve);
          } else {
            resolve(window.confirm('Удалить эту идею из контент-плана?'));
          }
        });
      };
      const ok = await confirmDelete();
      if (!ok) return;

      try {
        await apiFetch(`/api/plan/${btn.dataset.id}`, { method: 'DELETE' });
        hapticNotification('success');
        await loadPlan();
      } catch (_) {
        hapticNotification('error');
      }
    });
  });
}

// ==========================================
// 5. АККАУНТЫ YOUTUBE, TIKTOK, INSTAGRAM И АВТО-АЛЕРТЫ
// ==========================================
async function loadAccounts() {
  try {
    const res = await apiFetch('/api/accounts');
    const data = await res.json();
    state.accounts = data.accounts || [];

    // Отображение изолированного профиля пользователя и статуса БД
    const isoBadge = document.getElementById('userIsolationBadge');
    if (isoBadge && data.userContext) {
      const uc = data.userContext;
      const dbLabel = uc.storageBackend === 'turso' ? '☁️ Turso Cloud SQL' : uc.storageBackend === 'sqlite' ? '🗄️ SQLite DB' : '📄 Local Store';
      const idLabel = uc.isTelegramAuth
        ? `🔐 Личный профиль Telegram (ID: ${uc.telegramId})`
        : `🌐 Локальная изолированная сессия`;
      isoBadge.innerHTML = `<span>${idLabel}</span><span>${dbLabel}</span>`;
      isoBadge.classList.remove('hidden');

      // Скрываем панель серверных API-ключей для обычных пользователей, если задан ADMIN_TG_IDS
      const adminBox = document.getElementById('adminApiConfigBox');
      if (adminBox && uc.isAdmin === false) {
        adminBox.classList.add('hidden');
      }
    }

    // Подставляем сохранённые API-ключи в поля ввода
    if (data.apiConfig) {
      const gmInput = document.getElementById('cfgGeminiKey');
      const ytInput = document.getElementById('cfgYoutubeKey');
      const rpInput = document.getElementById('cfgRapidKey');
      const tgInput = document.getElementById('cfgTelegramToken');
      if (gmInput && data.apiConfig.hasGeminiKey) gmInput.placeholder = `Активен (${data.apiConfig.maskedGeminiKey || 'OK'})`;
      if (ytInput && data.apiConfig.hasYoutubeKey) ytInput.placeholder = `Активен (${data.apiConfig.maskedYoutubeKey || 'OK'})`;
      if (rpInput && data.apiConfig.hasRapidApiKey) rpInput.placeholder = `Активен (${data.apiConfig.maskedRapidApiKey || 'OK'})`;
      if (tgInput && data.apiConfig.hasTelegramToken) tgInput.placeholder = `Активен (${data.apiConfig.maskedTelegramToken || 'OK'})`;
    }

    renderAccounts();
    renderHeaderAccountPills();
  } catch (err) {
    console.error('loadAccounts error', err);
  }
}

async function loadAlerts() {
  try {
    const res = await apiFetch('/api/alerts');
    const data = await res.json();
    if (!data.ok || !data.subscription) return;
    const sub = data.subscription;
    const toggle = document.getElementById('alertsEnabledToggle');
    const input = document.getElementById('alertsNichesInput');
    const sel = document.getElementById('alertsMinGrowthSelect');
    if (toggle) toggle.checked = Boolean(sub.enabled);
    if (input) input.value = (sub.niches || []).join(', ');
    if (sel && sub.minGrowthPercent) sel.value = String(sub.minGrowthPercent);
  } catch (err) {
    console.error('loadAlerts error', err);
  }
}

function renderHeaderAccountPills() {
  const wrap = document.getElementById('headerAccountsPills');
  if (!wrap) return;
  const icons = { youtube: '▶️', tiktok: '🎵', instagram: '📸' };
  wrap.innerHTML = ['youtube', 'tiktok', 'instagram'].map(plat => {
    const acc = state.accounts.find(a => a.platform === plat);
    const isConn = acc && acc.connected;
    return `
      <span class="acc-mini-pill ${isConn ? 'connected' : ''}">
        ${icons[plat]} ${isConn ? '✓' : '+'}
      </span>
    `;
  }).join('');
}

function renderAccounts() {
  const container = document.getElementById('accountsCardsContainer');
  if (!container) return;
  const platformsMeta = [
    { key: 'youtube', title: 'YouTube / Shorts', icon: '▶️' },
    { key: 'tiktok', title: 'TikTok Аккаунт', icon: '🎵' },
    { key: 'instagram', title: 'Instagram Reels', icon: '📸' }
  ];

  container.innerHTML = platformsMeta.map(meta => {
    const acc = state.accounts.find(a => a.platform === meta.key) || { connected: false };
    return `
      <div class="account-card">
        <div class="account-left">
          <div class="acc-avatar">${meta.icon}</div>
          <div class="acc-info">
            <h4>${meta.title} ${acc.connected ? `<span style="color:#34d399; font-size:0.75rem;">● Вход выполнен</span>` : ''}</h4>
            <div class="acc-meta">
              ${acc.connected
                ? `<strong>${escapeHtml(acc.username)}</strong> • Ниша: ${escapeHtml(acc.niche)}`
                : 'Аккаунт не привязан'}
            </div>
            ${acc.connected ? `
              <div class="acc-stats-badges">
                <span>👥 ${acc.followers} подписчиков</span>
                <span>👁 ~${acc.avgViews} просм.</span>
                <span>🔥 ER ${acc.engagementRate}</span>
              </div>
            ` : ''}
          </div>
        </div>
        <div>
          ${acc.connected ? `
            <button class="disconnect-btn btn-acc-disconnect" data-platform="${meta.key}">Выйти</button>
          ` : `
            <button class="connect-btn btn-acc-connect" data-platform="${meta.key}">Войти</button>
          `}
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.btn-acc-connect').forEach(btn => {
    btn.addEventListener('click', () => openAuthModal(btn.dataset.platform));
  });

  container.querySelectorAll('.btn-acc-disconnect').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch('/api/accounts/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ platform: btn.dataset.platform })
        });
        hapticNotification('success');
        await loadAccounts();
      } catch (_) {
        hapticNotification('error');
      }
    });
  });
}

function openAuthModal(platform) {
  state.authTargetPlatform = platform;
  const titles = {
    youtube: '▶️ Вход в аккаунт YouTube',
    tiktok: '🎵 Вход в аккаунт TikTok',
    instagram: '📸 Вход в аккаунт Instagram'
  };
  document.getElementById('authModalTitle').textContent = titles[platform] || 'Вход в аккаунт';
  document.getElementById('authUsernameInput').value = `@my_${platform}_blog`;
  document.getElementById('authDisplayNameInput').value = `Мой ${platform.toUpperCase()} Канал`;
  document.getElementById('authNicheInput').value = 'Танцы, Авто, Запчасти';
  openModal('authModal');
}

function openCustomPlanModal() {
  document.getElementById('customPlanTitleInput').value = '';
  document.getElementById('customPlanNotesInput').value = '';
  openModal('customPlanModal');
}

// ==========================================
// НАВИГАЦИЯ И ИНИЦИАЛИЗАЦИЯ СОБЫТИЙ
// ==========================================
function switchTab(tabId) {
  hapticSelection();
  document.querySelectorAll('.tab-view').forEach(v => v.classList.add('hidden'));
  document.getElementById(tabId)?.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  // Навигация снизу
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Клик по иконкам аккаунтов в шапке
  document.getElementById('headerAccountsPills').addEventListener('click', () => {
    switchTab('tab-accounts');
  });

  // Переключение платформ (Все, TikTok, YouTube, Instagram)
  document.querySelectorAll('.plat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      hapticSelection();
      document.querySelectorAll('.plat-btn').forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      state.platform = btn.dataset.platform;
      loadTrends();
    });
  });

  // Поисковая строка по нишам (танцы, запчасти, машины...)
  const searchInput = document.getElementById('nicheSearchInput');
  const clearBtn = document.getElementById('clearSearchBtn');

  function triggerSearch(newQuery) {
    state.query = newQuery.trim();
    if (searchInput) searchInput.value = state.query;
    clearBtn?.classList.toggle('hidden', !state.query);
    document.querySelectorAll('.chip').forEach(c => {
      c.classList.toggle('active', c.dataset.query.toLowerCase() === state.query.toLowerCase());
    });
    loadTrends();
  }

  document.getElementById('runSearchBtn')?.addEventListener('click', () => {
    triggerSearch(searchInput.value);
  });

  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerSearch(searchInput.value);
  });

  clearBtn?.addEventListener('click', () => {
    triggerSearch('');
  });

  // Быстрые чипы категорий
  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      hapticSelection();
      triggerSearch(chip.dataset.query);
    });
  });

  // Фильтр по времени жизни тренда (24ч, 3 дня, 7 дней, 30 дней)
  document.querySelectorAll('.time-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      hapticSelection();
      document.querySelectorAll('.time-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      state.days = pill.dataset.days;
      state.dateFrom = '';
      state.dateTo = '';
      loadTrends();
    });
  });

  // Точный диапазон дат старта тренда
  const todayStr = new Date().toISOString().split('T')[0];
  const dateToInput = document.getElementById('dateToInput');
  if (dateToInput) dateToInput.value = todayStr;

  document.getElementById('toggleCustomDatesBtn')?.addEventListener('click', () => {
    document.getElementById('customDatesRow')?.classList.toggle('hidden');
  });

  document.getElementById('applyDatesBtn')?.addEventListener('click', () => {
    state.dateFrom = document.getElementById('dateFromInput')?.value || '';
    state.dateTo = document.getElementById('dateToInput')?.value || '';
    state.days = 'all';
    document.querySelectorAll('.time-pill').forEach(p => p.classList.remove('active'));
    loadTrends();
  });

  // Сортировка
  document.getElementById('sortBySelect')?.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    loadTrends();
  });

  // Закрытие модальных окон (кнопки ✕)
  document.getElementById('closeModalBtn')?.addEventListener('click', closeAllModals);
  document.getElementById('closeAuthModalBtn')?.addEventListener('click', closeAllModals);
  document.getElementById('closeCustomPlanModalBtn')?.addEventListener('click', closeAllModals);

  // Закрытие по клику на темный фон (backdrop)
  document.querySelectorAll('.modal-backdrop').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeAllModals();
    });
  });

  // Закрытие по клавише Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  document.getElementById('modalAdaptAiBtn')?.addEventListener('click', () => {
    closeAllModals();
    if (state.selectedTrend) jumpToAiWithTrend(state.selectedTrend);
  });

  document.getElementById('modalSavePlanBtn')?.addEventListener('click', async () => {
    if (state.selectedTrend) {
      await saveTrendToPlan(state.selectedTrend);
      showToast('🗂 Тренд добавлен в Контент-план!');
      const btn = document.getElementById('modalSavePlanBtn');
      if (btn) {
        btn.textContent = '✅ Добавлено в план!';
        setTimeout(() => {
          btn.textContent = '🗂 В контент-план';
        }, 1500);
      }
    }
  });

  document.getElementById('modalCopyKitBtn')?.addEventListener('click', async () => {
    const t = state.selectedTrend;
    if (!t) return;
    const kitText = formatFilmingKitText({
      title: t.title,
      platform: t.platform,
      soundName: t.soundName,
      dropSecond: t.dropSecond || '0:03',
      howToFilm: t.howToFilm,
      hashtags: t.hashtags || [],
      originalUrl: t.originalUrl || ''
    });
    const ok = await copyTextToClipboard(kitText);
    if (ok) {
      hapticNotification('success');
      showToast('📋 Пакет для съёмки скопирован в буфер!');
      const btn = document.getElementById('modalCopyKitBtn');
      if (btn) {
        btn.textContent = '✅ Скопировано!';
        setTimeout(() => { btn.textContent = '📋 Копировать пакет'; }, 1500);
      }
    }
  });

  document.getElementById('modalSendTgBtn')?.addEventListener('click', async () => {
    const t = state.selectedTrend;
    if (!t) return;
    const btn = document.getElementById('modalSendTgBtn');
    await sendFilmingKitToTelegram({
      title: t.title,
      platform: t.platform,
      soundName: t.soundName,
      dropSecond: t.dropSecond || '0:03',
      howToFilm: t.howToFilm,
      hashtags: t.hashtags || [],
      originalUrl: t.originalUrl || ''
    }, btn);
  });

  // ИИ-Сценарист
  document.getElementById('generateAiBtn')?.addEventListener('click', runAiScenarioGenerator);

  // Контент-план фильтрация
  document.querySelectorAll('.plan-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.plan-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      state.planFilter = tab.dataset.status;
      renderPlan();
    });
  });

  // Добавление своей идеи через модальное окно (вместо window.prompt)
  document.getElementById('addCustomPlanBtn')?.addEventListener('click', openCustomPlanModal);

  document.getElementById('confirmAddCustomPlanBtn')?.addEventListener('click', async () => {
    const title = document.getElementById('customPlanTitleInput')?.value.trim();
    const notes = document.getElementById('customPlanNotesInput')?.value.trim() || '';
    if (!title) {
      hapticNotification('error');
      showToast('⚠️ Укажите название идеи или тренда', true);
      return;
    }
    try {
      await apiFetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          platform: 'tiktok',
          category: 'Своя идея',
          notes,
          status: 'idea'
        })
      });
      hapticNotification('success');
      closeAllModals();
      await loadPlan();
    } catch (_) {
      hapticNotification('error');
    }
  });

  // Подтверждение входа в аккаунт
  document.getElementById('confirmAuthBtn')?.addEventListener('click', async () => {
    const username = document.getElementById('authUsernameInput')?.value.trim();
    const displayName = document.getElementById('authDisplayNameInput')?.value.trim();
    const niche = document.getElementById('authNicheInput')?.value.trim();

    try {
      await apiFetch('/api/accounts/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: state.authTargetPlatform,
          username,
          displayName,
          niche
        })
      });
      hapticNotification('success');
      closeAllModals();
      await loadAccounts();
    } catch (_) {
      hapticNotification('error');
    }
  });

  // Быстрое добавление ниш в поле авто-алертов
  document.querySelectorAll('.alert-niche-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      hapticSelection();
      const input = document.getElementById('alertsNichesInput');
      if (!input) return;
      const existing = input.value.split(',').map(s => s.trim()).filter(Boolean);
      const niche = pill.dataset.niche;
      if (!existing.some(e => e.toLowerCase() === niche.toLowerCase())) {
        if (existing.length >= 3) {
          showToast('⚠️ Можно выбрать до 3 ниш для дайджеста', true);
          return;
        }
        existing.push(niche);
        input.value = existing.join(', ');
      }
    });
  });

  // Сохранение подписки на ежедневные алерты
  document.getElementById('saveAlertsBtn')?.addEventListener('click', async () => {
    haptic('medium');
    const enabled = Boolean(document.getElementById('alertsEnabledToggle')?.checked);
    const niches = (document.getElementById('alertsNichesInput')?.value || '')
      .split(',').map(s => s.trim()).filter(Boolean).slice(0, 3);
    const minGrowthPercent = Number(document.getElementById('alertsMinGrowthSelect')?.value || 200);

    try {
      const res = await apiFetch('/api/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, niches, minGrowthPercent })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Ошибка сохранения');
      hapticNotification('success');
      showToast(enabled ? '🔔 Авто-алерты включены!' : '⏸ Авто-алерты сохранены (выключены)');
      const note = document.getElementById('alertsStatusNote');
      if (note) {
        note.textContent = enabled
          ? `Подписка активна: ${data.subscription.niches.join(', ') || 'Все взлетающие тренды'} (от +${minGrowthPercent}%)`
          : 'Подписка сохранена в выключенном состоянии.';
        note.classList.remove('hidden');
        setTimeout(() => note.classList.add('hidden'), 3500);
      }
    } catch (err) {
      hapticNotification('error');
      showToast(`❌ ${err.message}`, true);
    }
  });

  // Тестовая отправка дайджеста прямо сейчас
  document.getElementById('testAlertsBtn')?.addEventListener('click', async () => {
    haptic('medium');
    const btn = document.getElementById('testAlertsBtn');
    const prev = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Собираем...';
    }
    try {
      const res = await apiFetch('/api/alerts/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Ошибка теста');
      hapticNotification('success');
      if (data.delivered) {
        showToast(`✈️ Дайджест (${data.count} тренда) отправлен в ваш чат с ботом!`);
      } else {
        showToast(`⚡ Собрано ${data.count} тренда (прямая доставка работает в Telegram)`);
      }
    } catch (err) {
      hapticNotification('error');
      showToast(`❌ ${err.message}`, true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prev;
      }
    }
  });

  // Сохранение API ключей (только администратор при настроенном ADMIN_TG_IDS)
  document.getElementById('saveApiKeysBtn')?.addEventListener('click', async () => {
    const geminiApiKey = document.getElementById('cfgGeminiKey')?.value || '';
    const youtubeApiKey = document.getElementById('cfgYoutubeKey')?.value || '';
    const rapidApiKey = document.getElementById('cfgRapidKey')?.value || '';
    const telegramBotToken = document.getElementById('cfgTelegramToken')?.value || '';

    try {
      const res = await apiFetch('/api/settings/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ geminiApiKey, youtubeApiKey, rapidApiKey, telegramBotToken })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Доступ запрещён');
      hapticNotification('success');
      showToast('💾 API-ключи сохранены!');
      const notice = document.getElementById('apiSaveNotice');
      if (notice) {
        notice.textContent = data.message || 'Ключи сохранены!';
        notice.classList.remove('hidden');
        setTimeout(() => notice.classList.add('hidden'), 3500);
      }
      loadAccounts();
      loadTrends();
    } catch (err) {
      hapticNotification('error');
      showToast(`❌ ${err.message || 'Ошибка сохранения ключей'}`, true);
    }
  });

  // Подгрузка дополнительных незаезженных идей
  const loadMoreBtn = document.getElementById('loadMoreTrendsBtn');
  if (loadMoreBtn) {
    loadMoreBtn.addEventListener('click', async () => {
      haptic('medium');
      state.extraPage += 1;
      loadMoreBtn.textContent = '⏳ Подбираем ещё свежие незаезженные идеи...';
      try {
        const params = new URLSearchParams({
          page: String(state.extraPage),
          platform: state.platform,
          query: state.query
        });
        const res = await fetch(`/api/trends/more?${params.toString()}`);
        const data = await res.json();
        if (data.ok && Array.isArray(data.trends)) {
          if (data.trends.length > 0) {
            state.trends = [...state.trends, ...data.trends];
            document.getElementById('count-all').textContent = state.trends.length;
            const qText = state.query ? ` по запросу «${escapeHtml(state.query)}»` : '';
            document.getElementById('resultsSummaryText').textContent = `Найдено трендов: ${state.trends.length}${qText}`;
            renderTrendsList();
            populateAiTrendSelect();
            loadMoreBtn.textContent = `🌱 Показать ещё идеи (+${data.trends.length} добавлено • Загрузить волну #${state.extraPage})`;
          } else {
            loadMoreBtn.textContent = 'Больше нет дополнительных идей в этой категории';
            loadMoreBtn.disabled = true;
          }
        }
      } catch (e) {
        loadMoreBtn.textContent = '🌱 Показать ещё идеи (менее популярные и незаезженные тренды)';
      }
    });
  }

  // Deep-link обработка (?startapp=trend_<id> из дайджеста бота)
  const urlParams = new URLSearchParams(window.location.search);
  const startParam = tg?.initDataUnsafe?.start_param || urlParams.get('startapp') || '';

  loadTrends().then(() => {
    if (startParam.startsWith('trend_')) {
      const targetId = startParam.slice(6);
      const found = state.trends.find(t => t.id === targetId);
      if (found) openTrendModal(found, false);
    }
  });
  loadPlan();
  loadAccounts();
  loadAlerts();
});
