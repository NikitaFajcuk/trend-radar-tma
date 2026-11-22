// Клиентская логика Telegram Mini App "TrendRadar"
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

function haptic(type = 'light') {
  try {
    tg?.HapticFeedback?.impactOccurred(type);
  } catch (_) {}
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

// ==========================================
// 1. ЗАГРУЗКА И ОТРИСОВКА ТРЕНДОВ
// ==========================================
async function loadTrends() {
  state.extraPage = 1;
  const loadMoreBtn = document.getElementById('loadMoreTrendsBtn');
  if (loadMoreBtn) {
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
    const data = await res.json();
    state.trends = data.trends || [];

    document.getElementById('count-all').textContent = state.trends.length;
    const badge = document.getElementById('engineStatusBadge');
    if (data.liveYoutubeActive || data.liveRapidApiActive) {
      badge.textContent = '🟢 LIVE API + Smart Engine';
    } else {
      badge.textContent = '⚡ Гибридный движок (Вариант 1+2)';
    }

    const qText = state.query ? ` по запросу «${state.query}»` : '';
    summaryEl.textContent = `Найдено трендов: ${state.trends.length}${qText}`;

    renderTrendsList();
    populateAiTrendSelect();
  } catch (err) {
    summaryEl.textContent = 'Ошибка загрузки трендов';
  }
}

function renderTrendsList() {
  const container = document.getElementById('trendsListContainer');
  if (!state.trends.length) {
    container.innerHTML = `
      <div class="section-box" style="text-align:center; padding: 26px 14px;">
        <p style="font-size:1.05rem; margin-bottom:6px;">По этим фильтрам трендов не найдено</p>
        <p class="muted-text">Попробуйте расширить диапазон дат или выбрать «За всё время».</p>
      </div>
    `;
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

      <h3 class="trend-title">${item.title}</h3>

      <div class="trend-sound-line">
        <span>🎵</span>
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.soundName} (дроп ${item.dropSecond})</span>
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
        <span>🎬 Видео-примеров: <strong>${(item.topExamples || []).length} шт.</strong> • ${item.category}</span>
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
      if (e.target.closest('.btn-quick-ai') || e.target.closest('.btn-quick-plan')) return;
      const trend = state.trends.find(t => t.id === card.dataset.id);
      if (trend) openTrendModal(trend);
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
function openTrendModal(trend) {
  haptic('light');
  state.selectedTrend = trend;

  const badge = document.getElementById('modalPlatformBadge');
  badge.className = `plat-pill ${trend.platform}`;
  badge.textContent = getPlatformLabel(trend.platform);

  document.getElementById('modalTitle').textContent = trend.title;
  document.getElementById('modalStartedAt').textContent = `${trend.startedAt} (${trend.daysActive} дн. назад)`;
  document.getElementById('modalTotalViews').textContent = `${formatViews(trend.totalViews)} (${trend.videosCount.toLocaleString('ru-RU')} клипов)`;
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
  tagsWrap.innerHTML = (trend.hashtags || []).map(tag => `<span class="tag-chip">${tag}</span>`).join('');
  tagsWrap.querySelectorAll('.tag-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      navigator.clipboard?.writeText(chip.textContent);
      const old = chip.textContent;
      chip.textContent = 'Скопировано!';
      setTimeout(() => { chip.textContent = old; }, 900);
    });
  });

  // Примеры реальных видео-оригиналов + встроенный YouTube / HTML5 видеоплеер прямо в карточке тренда
  const examples = trend.topExamples || [];
  const playerBox = document.getElementById('modalVideoPlayerBox');
  const exWrap = document.getElementById('modalExamples');

  function renderActiveVideoPlayer(idx, autoPlayIframe = false) {
    const ex = examples[idx];
    if (!ex) {
      playerBox.innerHTML = '';
      return;
    }

    const ytId = ex.youtubeEmbedId || 'NFoZl3Rdq8A';
    const thumbUrl = ex.thumbnailUrl || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    const ytDirect = ex.youtubeDirectUrl || `https://www.youtube.com/shorts/${ytId}`;
    const embedUrl = `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;

    // Показываем реальный кадр-обложку оригинального видео с большой кнопкой Play (или сразу живой YouTube iframe при нажатии Play)
    const stageContent = autoPlayIframe
      ? `
        <iframe
          width="100%"
          height="310"
          src="${embedUrl}"
          title="${ex.title.replace(/"/g, '&quot;')}"
          frameborder="0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
          style="width:100%; height:310px; display:block; border:none; background:#000;">
        </iframe>
      `
      : `
        <div id="realVideoPosterWrap" style="position:relative; width:100%; height:290px; background:#000; cursor:pointer; overflow:hidden; display:flex; align-items:center; justify-content:center;">
          <img
            src="${thumbUrl}"
            alt="Превью видео"
            style="width:100%; height:100%; object-fit:cover; opacity:0.86; transition:transform 0.25s ease;"
            onerror="this.style.display='none'"
          />
          <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.15) 45%, rgba(0,0,0,0.8) 100%);"></div>

          <div style="position:absolute; top:12px; left:12px; background:rgba(0,0,0,0.7); border:1px solid rgba(255,255,255,0.2); padding:4px 10px; border-radius:8px; font-size:0.75rem; font-weight:700; color:#fff;">
            🎬 Оригинальное видео-пример #${idx + 1} (${trend.platform.toUpperCase()})
          </div>

          <button id="launchRealEmbedBtn" style="position:relative; z-index:2; background:linear-gradient(135deg, #ff2a2a, #e1306c); color:#fff; border:2px solid rgba(255,255,255,0.85); border-radius:99px; padding:14px 26px; font-size:0.95rem; font-weight:800; cursor:pointer; box-shadow:0 8px 25px rgba(255,42,42,0.5); display:flex; align-items:center; gap:9px;">
            ▶️ Воспроизвести оригинальное видео
          </button>

          <div style="position:absolute; bottom:12px; left:14px; right:14px; color:#fff; font-size:0.84rem; font-weight:700; text-shadow:0 2px 6px rgba(0,0,0,0.9);">
            ${ex.author} — ${ex.title}
          </div>
        </div>
      `;

    playerBox.innerHTML = `
      <div class="video-player-stage">
        ${stageContent}
      </div>
      <div class="video-player-caption" style="flex-wrap:wrap;">
        <div style="flex:1; min-width:200px;">
          <strong>🎬 Видео #${idx + 1}: ${ex.author}</strong> — ${ex.title}
          <div style="color:#34d399; font-size:0.74rem; margin-top:3px;">
            👁 ${ex.views} просмотров • ❤️ ${ex.likes || '120K'} • 🎵 ${trend.soundName}
          </div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${!autoPlayIframe ? `<button id="captionPlayHereBtn" class="watch-inline-btn">▶️ Включить плеер здесь</button>` : ''}
          <a href="${ytDirect}" target="_blank" rel="noopener" class="watch-ext-link">
            ▶️ YouTube Shorts
          </a>
          <a href="${ex.directUrl || trend.originalUrl}" target="_blank" rel="noopener" class="watch-ext-link">
            ↗ Поиск в ${trend.platform.toUpperCase()}
          </a>
        </div>
      </div>
    `;

    exWrap.querySelectorAll('.video-card-item').forEach((el, i) => {
      el.classList.toggle('active-video', i === idx);
    });

    const posterWrap = document.getElementById('realVideoPosterWrap');
    const playHereBtn = document.getElementById('captionPlayHereBtn');
    if (posterWrap) {
      posterWrap.addEventListener('click', () => renderActiveVideoPlayer(idx, true));
    }
    if (playHereBtn) {
      playHereBtn.addEventListener('click', () => renderActiveVideoPlayer(idx, true));
    }
  }

  exWrap.innerHTML = examples.map((ex, i) => {
    const ytId = ex.youtubeEmbedId || 'NFoZl3Rdq8A';
    const thumbUrl = ex.thumbnailUrl || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    return `
      <div class="video-card-item ${i === 0 ? 'active-video' : ''}" data-idx="${i}">
        <img
          src="${thumbUrl}"
          alt="Кадр"
          style="width:68px; height:48px; object-fit:cover; border-radius:8px; border:1px solid rgba(255,255,255,0.15); flex-shrink:0;"
          onerror="this.style.display='none'"
        />
        <div class="video-card-info">
          <div class="video-card-title">🎬 Видео #${i + 1}: ${ex.title}</div>
          <div class="video-card-meta">Автор: <strong>${ex.author}</strong> • <span class="text-green">👁 ${ex.views}</span> • ⏱ ${ex.duration || '0:15'}</div>
          ${ex.whatIsShown ? `<div style="font-size:0.72rem; color:#cbd5e1; margin-top:3px; opacity:0.88;">👁 Что на видео: ${escapeHtml(ex.whatIsShown)} ${ex.isForeign ? '<span style="color:#a5b4fc; font-size:0.68rem; margin-left:4px;">(🌐 переведено)</span>' : ''}</div>` : ''}
        </div>
        <div class="video-card-actions">
          <button class="watch-inline-btn" data-idx="${i}">▶️ Смотреть</button>
          <a href="${ex.directUrl || trend.originalUrl}" target="_blank" rel="noopener" class="watch-ext-link">↗ Оригинал</a>
        </div>
      </div>
    `;
  }).join('');

  renderActiveVideoPlayer(0, false);

  exWrap.querySelectorAll('.watch-inline-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      renderActiveVideoPlayer(Number(btn.dataset.idx), true);
    });
  });

  document.getElementById('modalOriginalLink').href = trend.originalUrl || '#';

  document.getElementById('trendModal').classList.remove('hidden');
  renderTrendGrowthChart(trend.history || []);
}

function renderTrendGrowthChart(history) {
  const ctx = document.getElementById('trendGrowthChart').getContext('2d');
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
    `<option value="${t.id}">[${t.platform.toUpperCase()}] ${t.title}</option>`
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
  const selId = document.getElementById('aiTrendSelect').value;
  const trend = state.trends.find(t => t.id === selId) || state.trends[0] || {};
  const userNiche = document.getElementById('aiNicheInput').value.trim() || 'танцы / автозапчасти';

  const container = document.getElementById('aiResultsContainer');
  container.innerHTML = `<div class="section-box">Генерация сценариев под нишу «${userNiche}»...</div>`;

  const res = await fetch('/api/generate-idea', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      trendTitle: trend.title,
      trendSound: trend.soundName,
      platform: trend.platform,
      userNiche
    })
  });
  const data = await res.json();
  if (!data.ok) return;

  const { scenarios, sound } = data.result;
  container.innerHTML = scenarios.map(sc => `
    <div class="ai-scenario-card">
      <span class="scenario-badge">${sc.badge}</span>
      <h3 style="font-size:0.98rem; margin-bottom:6px;">${sc.title}</h3>
      <div class="scenario-step"><strong>🎯 Хук (Первые 3 сек):</strong><br>${sc.hook}</div>
      <div class="scenario-step"><strong>🎬 Основное действие и переход:</strong><br>${sc.action}</div>
      <div class="scenario-step"><strong>💬 Финал / Призыв к комментариям:</strong><br>${sc.cta}</div>
      <button class="mini-action-btn save-sc-btn" style="margin-top:10px; width:100%; padding:9px;"
        data-title="${sc.title.replace(/"/g, '&quot;')}"
        data-notes="${(sc.hook + ' | ' + sc.action).replace(/"/g, '&quot;')}"
        data-sound="${sound.replace(/"/g, '&quot;')}">
        📋 Сохранить этот сценарий в Контент-план
      </button>
    </div>
  `).join('');

  container.querySelectorAll('.save-sc-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: btn.dataset.title,
          platform: trend.platform || 'tiktok',
          category: `ИИ-Адаптация: ${userNiche}`,
          nicheQuery: userNiche,
          notes: btn.dataset.notes,
          soundName: btn.dataset.sound,
          status: 'idea'
        })
      });
      await loadPlan();
      btn.textContent = '✅ Сохранено в Контент-план!';
    });
  });
}

// ==========================================
// 4. КОНТЕНТ-ПЛАН БЛОГЕРА
// ==========================================
async function loadPlan() {
  const res = await fetch('/api/plan');
  const data = await res.json();
  state.plan = data.plan || [];
  document.getElementById('navPlanCount').textContent = state.plan.length;
  renderPlan();
}

async function saveTrendToPlan(trend) {
  haptic('medium');
  await fetch('/api/plan', {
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
  await loadPlan();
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
      <h4 style="font-size:0.95rem; margin-bottom:6px;">${item.title}</h4>
      <div class="trend-sound-line">🎵 ${item.soundName}</div>
      <p class="muted-text" style="margin-bottom:8px;">📝 ${item.notes || 'Без заметок'}</p>
      <div class="card-footer">
        <span>Добавлено: ${item.createdAt}</span>
        <div style="display:flex; gap:6px;">
          <button class="mini-action-btn view-plan-videos-btn" data-trend-id="${item.trendId}" data-title="${item.title.replace(/"/g, '&quot;')}">▶️ Смотреть видео</button>
          <button class="disconnect-btn del-plan-btn" data-id="${item.id}">Удалить</button>
        </div>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.view-plan-videos-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tId = btn.dataset.trendId;
      const found = state.trends.find(t => t.id === tId) || state.trends[0];
      if (found) openTrendModal(found);
    });
  });

  container.querySelectorAll('.plan-status-select').forEach(sel => {
    sel.addEventListener('change', async () => {
      await fetch(`/api/plan/${sel.dataset.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: sel.value })
      });
      await loadPlan();
    });
  });

  container.querySelectorAll('.del-plan-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/plan/${btn.dataset.id}`, { method: 'DELETE' });
      await loadPlan();
    });
  });
}

// ==========================================
// 5. АККАУНТЫ YOUTUBE, TIKTOK, INSTAGRAM
// ==========================================
async function loadAccounts() {
  const res = await fetch('/api/accounts');
  const data = await res.json();
  state.accounts = data.accounts || [];

  // Подставляем сохранённые API-ключи в поля ввода, чтобы они не пропадали при обновлении страницы
  if (data.apiConfig) {
    const ytInput = document.getElementById('cfgYoutubeKey');
    const rpInput = document.getElementById('cfgRapidKey');
    const tgInput = document.getElementById('cfgTelegramToken');
    if (ytInput && data.apiConfig.youtubeApiKey) ytInput.value = data.apiConfig.youtubeApiKey;
    if (rpInput && data.apiConfig.rapidApiKey) rpInput.value = data.apiConfig.rapidApiKey;
    if (tgInput && data.apiConfig.telegramBotToken) tgInput.value = data.apiConfig.telegramBotToken;
  }

  renderAccounts();
  renderHeaderAccountPills();
}

function renderHeaderAccountPills() {
  const wrap = document.getElementById('headerAccountsPills');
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
                ? `<strong>${acc.username}</strong> • Ниша: ${acc.niche}`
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
      await fetch('/api/accounts/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: btn.dataset.platform })
      });
      await loadAccounts();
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
  document.getElementById('authModal').classList.remove('hidden');
}

// ==========================================
// НАВИГАЦИЯ И ИНИЦИАЛИЗАЦИЯ СОБЫТИЙ
// ==========================================
function switchTab(tabId) {
  haptic('light');
  document.querySelectorAll('.tab-view').forEach(v => v.classList.add('hidden'));
  document.getElementById(tabId)?.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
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
      haptic('light');
      document.querySelectorAll('.plat-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.platform = btn.dataset.platform;
      loadTrends();
    });
  });

  // Поисковая строка по нишам (танцы, запчасти, машины...)
  const searchInput = document.getElementById('nicheSearchInput');
  const clearBtn = document.getElementById('clearSearchBtn');

  function triggerSearch(newQuery) {
    state.query = newQuery.trim();
    searchInput.value = state.query;
    clearBtn.classList.toggle('hidden', !state.query);
    document.querySelectorAll('.chip').forEach(c => {
      c.classList.toggle('active', c.dataset.query.toLowerCase() === state.query.toLowerCase());
    });
    loadTrends();
  }

  document.getElementById('runSearchBtn').addEventListener('click', () => {
    triggerSearch(searchInput.value);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerSearch(searchInput.value);
  });

  clearBtn.addEventListener('click', () => {
    triggerSearch('');
  });

  // Быстрые чипы категорий
  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      haptic('light');
      triggerSearch(chip.dataset.query);
    });
  });

  // Фильтр по времени жизни тренда (24ч, 3 дня, 7 дней, 30 дней)
  document.querySelectorAll('.time-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      haptic('light');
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
  document.getElementById('dateToInput').value = todayStr;

  document.getElementById('toggleCustomDatesBtn').addEventListener('click', () => {
    document.getElementById('customDatesRow').classList.toggle('hidden');
  });

  document.getElementById('applyDatesBtn').addEventListener('click', () => {
    state.dateFrom = document.getElementById('dateFromInput').value;
    state.dateTo = document.getElementById('dateToInput').value;
    state.days = 'all';
    document.querySelectorAll('.time-pill').forEach(p => p.classList.remove('active'));
    loadTrends();
  });

  // Сортировка
  document.getElementById('sortBySelect').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    loadTrends();
  });

  // Модальное окно тренда
  document.getElementById('closeModalBtn').addEventListener('click', () => {
    document.getElementById('trendModal').classList.add('hidden');
  });

  document.getElementById('modalAdaptAiBtn').addEventListener('click', () => {
    document.getElementById('trendModal').classList.add('hidden');
    if (state.selectedTrend) jumpToAiWithTrend(state.selectedTrend);
  });

  document.getElementById('modalSavePlanBtn').addEventListener('click', async () => {
    if (state.selectedTrend) {
      await saveTrendToPlan(state.selectedTrend);
      document.getElementById('modalSavePlanBtn').textContent = '✅ Добавлено в план!';
      setTimeout(() => {
        document.getElementById('modalSavePlanBtn').textContent = '📋 В контент-план';
      }, 1500);
    }
  });

  // ИИ-Сценарист
  document.getElementById('generateAiBtn').addEventListener('click', runAiScenarioGenerator);

  // Контент-план
  document.querySelectorAll('.plan-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.plan-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      state.planFilter = tab.dataset.status;
      renderPlan();
    });
  });

  document.getElementById('addCustomPlanBtn').addEventListener('click', async () => {
    const title = prompt('Введите название идеи или тренда для съёмки:');
    if (!title) return;
    const notes = prompt('Короткая заметка (что снять, какой звук или реквизит):') || '';
    await fetch('/api/plan', {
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
    await loadPlan();
  });

  // Вход в аккаунты
  document.getElementById('closeAuthModalBtn').addEventListener('click', () => {
    document.getElementById('authModal').classList.add('hidden');
  });

  document.getElementById('confirmAuthBtn').addEventListener('click', async () => {
    const username = document.getElementById('authUsernameInput').value.trim();
    const displayName = document.getElementById('authDisplayNameInput').value.trim();
    const niche = document.getElementById('authNicheInput').value.trim();

    await fetch('/api/accounts/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: state.authTargetPlatform,
        username,
        displayName,
        niche
      })
    });

    document.getElementById('authModal').classList.add('hidden');
    await loadAccounts();
  });

  // Сохранение API ключей (Вариант 1 + Вариант 2)
  document.getElementById('saveApiKeysBtn').addEventListener('click', async () => {
    const youtubeApiKey = document.getElementById('cfgYoutubeKey').value;
    const rapidApiKey = document.getElementById('cfgRapidKey').value;
    const telegramBotToken = document.getElementById('cfgTelegramToken').value;

    const res = await fetch('/api/settings/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ youtubeApiKey, rapidApiKey, telegramBotToken })
    });
    const data = await res.json();
    const notice = document.getElementById('apiSaveNotice');
    notice.textContent = data.message || 'Ключи сохранены!';
    notice.classList.remove('hidden');
    setTimeout(() => notice.classList.add('hidden'), 3500);
    loadTrends();
  });

  // Первоначальная загрузка данных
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
        if (data.ok && Array.isArray(data.trends) && data.trends.length > 0) {
          state.trends = [...state.trends, ...data.trends];
          document.getElementById('count-all').textContent = state.trends.length;
          const qText = state.query ? ` по запросу «${state.query}»` : '';
          document.getElementById('resultsSummaryText').textContent = `Найдено трендов: ${state.trends.length}${qText}`;
          renderTrendsList();
          populateAiTrendSelect();
          loadMoreBtn.textContent = `🌱 Показать ещё идеи (+${data.trends.length} добавлено • Загрузить волну #${state.extraPage})`;
        }
      } catch (e) {
        loadMoreBtn.textContent = '🌱 Показать ещё идеи (менее популярные и незаезженные тренды)';
      }
    });
  }

  loadTrends();
  loadPlan();
  loadAccounts();
});
