/**
 * test-backend-stress.js
 * Comprehensive Backend API, Engine, Translator & Concurrency Stress Test Suite
 *
 * Covers:
 * 1. Boundary conditions on search queries (extreme length, empty, special chars, SQL/XSS, emojis)
 * 2. Translator edge cases (ru/uk/en non-foreign rule, foreign detection & translation, numbers, emojis, timeout simulation, caching)
 * 3. Pagination, date filters (out-of-bounds, invalid formats), and sorting (velocity vs viralScore vs views vs newest)
 * 4. Idea Generator resilience (empty body, nulls, numbers, extreme length, XSS)
 * 5. High-concurrency stress test (simultaneous bursts to /api/trends, /api/trends/more, /api/generate-idea) with detailed latency percentiles
 */

const assert = require('assert');
const { EventEmitter } = require('events');
const { server } = require('./server');
const { searchTrends, generateMoreLessPopularTrends, getCuratedTrends } = require('./services/trendEngine');
const { translateIfForeign, autoTranslateTrend } = require('./services/translator');
const { generateAdaptedIdeas } = require('./services/ideaGenerator');

// Statistics tracker
let totalTests = 0;
let passedTests = 0;
let failedTests = 0;
const failureDetails = [];

async function it(title, fn) {
  totalTests++;
  const start = performance.now();
  try {
    await fn();
    const elapsed = (performance.now() - start).toFixed(2);
    passedTests++;
    console.log(`  ✅ [PASS] ${title} (${elapsed}ms)`);
  } catch (err) {
    const elapsed = (performance.now() - start).toFixed(2);
    failedTests++;
    failureDetails.push({ title, error: err.message, stack: err.stack });
    console.error(`  ❌ [FAIL] ${title} (${elapsed}ms)`);
    console.error(`     Error: ${err.message}`);
  }
}

// In-memory HTTP simulator that executes server.js request pipeline directly
function makeRequest(method, urlPath, body = null) {
  return new Promise((resolve) => {
    const start = performance.now();
    const req = new EventEmitter();
    req.method = method;
    req.url = urlPath;
    req.headers = {
      'content-type': 'application/json',
      'host': 'localhost:3088'
    };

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
        const latency = performance.now() - start;
        let json = null;
        try { json = JSON.parse(this.body); } catch (_) {}
        resolve({
          statusCode: this.statusCode,
          headers: this.headers,
          body: this.body,
          json,
          latency
        });
      }
    };

    server.emit('request', req, res);

    process.nextTick(() => {
      if (body !== null) {
        const payload = typeof body === 'string' ? body : JSON.stringify(body);
        req.emit('data', Buffer.from(payload));
      }
      req.emit('end');
    });
  });
}

function calculatePercentiles(latencies) {
  if (latencies.length === 0) return { min: 0, max: 0, mean: 0, p50: 0, p90: 0, p95: 0, p99: 0 };
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const getP = (p) => {
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx];
  };

  return {
    min: sorted[0].toFixed(2),
    max: sorted[sorted.length - 1].toFixed(2),
    mean: (sum / sorted.length).toFixed(2),
    p50: getP(50).toFixed(2),
    p90: getP(90).toFixed(2),
    p95: getP(95).toFixed(2),
    p99: getP(99).toFixed(2)
  };
}

async function runTestSuite() {
  console.log('========================================================================');
  console.log('🔬 TRENDRADAR BACKEND STRESS & BOUNDARY QA TEST SUITE');
  console.log('========================================================================\n');

  // ========================================================================
  // 1. BOUNDARY CONDITIONS ON SEARCH QUERIES
  // ========================================================================
  console.log('━━━ 1. Search Query Boundary Conditions & Injections ━━━');

  await it('Empty query returns default curated trends array', async () => {
    const res = await makeRequest('GET', '/api/trends?query=');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(Array.isArray(res.json.trends));
    assert.ok(res.json.trends.length > 0);
  });

  await it('Whitespace-only query ("   ") does not trigger corrupt filter', async () => {
    const res = await makeRequest('GET', '/api/trends?query=%20%20%20');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.length > 0);
  });

  await it('Single character query ("a") operates without crash', async () => {
    const res = await makeRequest('GET', '/api/trends?query=a');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.length > 0);
  });

  await it('Massive 2,000 character search query is handled gracefully without OOM', async () => {
    const longQuery = 'x'.repeat(2000);
    const res = await makeRequest('GET', `/api/trends?query=${encodeURIComponent(longQuery)}`);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(Array.isArray(res.json.trends));
  });

  await it('Complex punctuation & special symbols: !@#$%^&*()_+=-{}[]:";\'<>?,./~`', async () => {
    const specials = '!@#$%^&*()_+=-{}[]:";\'<>?,./~`';
    const res = await makeRequest('GET', `/api/trends?query=${encodeURIComponent(specials)}`);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(Array.isArray(res.json.trends));
  });

  await it('SQL injection probes: DROP TABLE, UNION SELECT, OR 1=1', async () => {
    const sqlProbes = [
      "' OR '1'='1",
      "'; DROP TABLE trends; --",
      "\" UNION SELECT * FROM information_schema.tables --",
      "1; SELECT pg_sleep(5)"
    ];
    for (const probe of sqlProbes) {
      const res = await makeRequest('GET', `/api/trends?query=${encodeURIComponent(probe)}`);
      assert.strictEqual(res.statusCode, 200, `Failed on SQL probe: ${probe}`);
      assert.strictEqual(res.json.ok, true);
      assert.ok(Array.isArray(res.json.trends));
    }
  });

  await it('XSS and Script Injection probes in query parameter', async () => {
    const xssProbes = [
      "<script>alert('XSS')</script>",
      "<img src=x onerror=alert(1)>",
      "\"><svg/onload=alert(document.cookie)>",
      "javascript:alert(1)"
    ];
    for (const probe of xssProbes) {
      const res = await makeRequest('GET', `/api/trends?query=${encodeURIComponent(probe)}`);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.json.ok, true);
      assert.ok(Array.isArray(res.json.trends));
    }
  });

  await it('Unicode, Emojis, and Multi-byte strings (RTL, Asian, Cyrillic, Emojis)', async () => {
    const unicodeQueries = [
      "🔥🚀💃✨",
      "🚗 自動車パーツ 튜닝",
      "مرحبا بالعالم",
      "नमस्ते भारत",
      "Українські танці 🇺🇦"
    ];
    for (const uq of unicodeQueries) {
      const res = await makeRequest('GET', `/api/trends?query=${encodeURIComponent(uq)}`);
      assert.strictEqual(res.statusCode, 200, `Failed on unicode: ${uq}`);
      assert.strictEqual(res.json.ok, true);
      assert.ok(res.json.trends.length >= 3);
    }
  });

  // ========================================================================
  // 2. TRANSLATOR EDGE CASES
  // ========================================================================
  console.log('\n━━━ 2. Translator Edge Cases & Non-Foreign Rules ━━━');

  await it('Strict Non-Foreign Rule: Russian (ru) is never translated', async () => {
    const text = 'Трендовый танец с переходом и хлопком под дроп';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
    assert.strictEqual(res.detectedLang, 'ru');
  });

  await it('Strict Non-Foreign Rule: Ukrainian (uk) is never translated', async () => {
    const text = 'Вірусний тренд для ТікТок та Інстаграм Ріллс з розбором';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
  });

  await it('Strict Non-Foreign Rule: English (en) is never translated', async () => {
    const text = 'Viral dance challenge with quick transition and slow motion';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
    assert.strictEqual(res.detectedLang, 'en');
  });

  await it('Foreign Language: Spanish (es) is translated into Russian', async () => {
    const text = 'Cómo hacer un pastel de chocolate delicioso y fácil';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, true);
    assert.strictEqual(res.detectedLang, 'es');
    assert.ok(res.translatedText && res.translatedText !== text);
  });

  await it('Foreign Language: French (fr) is translated into Russian', async () => {
    const text = 'Les secrets des meilleurs créateurs de contenu sur internet';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, true);
    assert.strictEqual(res.detectedLang, 'fr');
    assert.ok(res.translatedText && res.translatedText !== text);
  });

  await it('Foreign Language: German (de) is translated into Russian', async () => {
    const text = 'Wie man ein Auto schnell und sicher repariert';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, true);
    assert.strictEqual(res.detectedLang, 'de');
    assert.ok(res.translatedText && res.translatedText !== text);
  });

  await it('Foreign Language: Japanese (ja) is translated into Russian', async () => {
    const text = '簡単なダンスのステップ解説動画';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, true);
    assert.strictEqual(res.detectedLang, 'ja');
    assert.ok(res.translatedText && res.translatedText !== text);
  });

  await it('Pure numbers ("123456789") are safe and not flagged as foreign', async () => {
    const text = '123456789';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
  });

  await it('Pure emojis ("🔥🔥🔥🚀🚀✨✨") are safe and not mangled', async () => {
    const text = '🔥🔥🔥🚀🚀✨✨';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
  });

  await it('Mixed English and Cyrillic is preserved without corruption', async () => {
    const text = 'CapCut viral tutorial как сделать быстрый монтаж';
    const res = await translateIfForeign(text);
    assert.strictEqual(res.isForeign, false);
    assert.strictEqual(res.translatedText, text);
  });

  await it('In-memory Translation Cache prevents redundant external calls', async () => {
    const sample = 'Un nuevo desafío viral en TikTok para bailar';
    // 1st call (fills cache)
    const t0 = performance.now();
    const res1 = await translateIfForeign(sample);
    const dur1 = performance.now() - t0;

    // 2nd call (must hit cache)
    const t1 = performance.now();
    const res2 = await translateIfForeign(sample);
    const dur2 = performance.now() - t1;

    assert.strictEqual(res1.translatedText, res2.translatedText);
    assert.ok(dur2 < 5, `Cache retrieval took ${dur2}ms (expected < 5ms)`);
  });

  await it('Timeout & Network Failure Simulation falls back gracefully without crash', async () => {
    const originalFetch = global.fetch;
    try {
      // Mock fetch simulating network timeout / abort error
      global.fetch = async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      };

      const unusualText = `Random test text for timeout fallback ${Date.now()}`;
      const res = await translateIfForeign(unusualText);
      assert.strictEqual(res.isForeign, false);
      assert.strictEqual(res.translatedText, unusualText);
      assert.strictEqual(res.detectedLang, 'unknown');
    } finally {
      global.fetch = originalFetch;
    }
  });

  await it('autoTranslateTrend processes entire trend object and nested video examples', async () => {
    const mockTrend = {
      title: 'Comment faire une transition parfaite',
      description: 'Découvrez la méthode étape par étape pour réussir vos vidéos',
      topExamples: [
        { title: 'Tutoriel complet en 15 secondes', whatIsShown: 'Démonstration rapide du ralenti' }
      ]
    };
    const translated = await autoTranslateTrend(mockTrend);
    assert.strictEqual(translated.isForeign, true);
    assert.ok(translated.title && translated.title !== mockTrend.title);
    assert.strictEqual(translated.originalTitle, mockTrend.title);
    assert.ok(translated.description && translated.description !== mockTrend.description);
    assert.strictEqual(translated.originalDescription, mockTrend.description);
    assert.ok(translated.topExamples[0].isForeign);
  });

  // ========================================================================
  // 3. PAGINATION, DATE FILTERS & SORTING
  // ========================================================================
  console.log('\n━━━ 3. Pagination, Date Filters & Sorting Verification ━━━');

  await it('GET /api/trends/more default page returns 6 curated items', async () => {
    const res = await makeRequest('GET', '/api/trends/more');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.page, 2);
    assert.strictEqual(res.json.count, 6);
    assert.strictEqual(res.json.trends.length, 6);
  });

  await it('GET /api/trends/more with invalid or negative page numbers normalizes to page 2', async () => {
    const invalidPages = ['-5', '0', '1', 'NaN', 'abc', 'null'];
    for (const page of invalidPages) {
      const res = await makeRequest('GET', `/api/trends/more?page=${page}`);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.json.ok, true);
      assert.ok(res.json.page >= 2);
      assert.ok(res.json.trends.length > 0);
    }
  });

  await it('GET /api/trends/more with extreme page (99999) handles decay & cycling safely', async () => {
    const res = await makeRequest('GET', '/api/trends/more?page=99999');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.trends.length, 6);
    // Score should be clamped at minimum baseScore (62)
    assert.ok(res.json.trends.every(t => t.viralScore >= 60));
  });

  await it('GET /api/trends/more respects platform filter (tiktok, youtube, instagram)', async () => {
    const platforms = ['tiktok', 'youtube', 'instagram'];
    for (const plat of platforms) {
      const res = await makeRequest('GET', `/api/trends/more?page=2&platform=${plat}`);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.json.ok, true);
      assert.ok(res.json.trends.length > 0);
      assert.ok(res.json.trends.every(t => t.platform === plat), `Not all trends matched ${plat}`);
    }
  });

  await it('GET /api/trends/more propagates custom niche query into trend titles', async () => {
    const niche = 'криптовалюта';
    const res = await makeRequest('GET', `/api/trends/more?page=2&query=${encodeURIComponent(niche)}`);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.some(t => t.title.includes(niche)));
  });

  await it('Date filter: Standard valid date range (dateFrom .. dateTo)', async () => {
    const res = await makeRequest('GET', '/api/trends?dateFrom=2026-11-01&dateTo=2026-11-25');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.ok(res.json.trends.every(t => t.startedAt >= '2026-11-01' && t.startedAt <= '2026-11-25'));
  });

  await it('Date filter: Future date out-of-bounds (dateFrom=2099-01-01) returns empty list safely', async () => {
    const res = await makeRequest('GET', '/api/trends?dateFrom=2099-01-01');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.trends.length, 0);
  });

  await it('Date filter: Past date out-of-bounds (dateTo=1970-01-01) returns empty list safely', async () => {
    const res = await makeRequest('GET', '/api/trends?dateTo=1970-01-01');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.trends.length, 0);
  });

  await it('Date filter: Inverted range (dateFrom > dateTo) returns 0 trends without server error', async () => {
    const res = await makeRequest('GET', '/api/trends?dateFrom=2026-12-01&dateTo=2026-01-01');
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.trends.length, 0);
  });

  await it('Date filter: Malformed / Garbage date parameters do not cause 500 crashes', async () => {
    const malformed = ['not-a-date', '2026-99-99', '<script>', 'true', 'undefined'];
    for (const d of malformed) {
      const res = await makeRequest('GET', `/api/trends?dateFrom=${encodeURIComponent(d)}`);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.json.ok, true);
      assert.ok(Array.isArray(res.json.trends));
    }
  });

  await it('Sorting: sortBy="viralScore" ensures descending order of viralScore', async () => {
    const res = await makeRequest('GET', '/api/trends?sortBy=viralScore');
    assert.strictEqual(res.statusCode, 200);
    const trends = res.json.trends;
    assert.ok(trends.length > 5);
    for (let i = 0; i < trends.length - 1; i++) {
      assert.ok(
        trends[i].viralScore >= trends[i + 1].viralScore,
        `Index ${i} (${trends[i].viralScore}) < Index ${i + 1} (${trends[i + 1].viralScore})`
      );
    }
  });

  await it('Sorting: sortBy="velocity" ensures descending order of dailyGrowth', async () => {
    const res = await makeRequest('GET', '/api/trends?sortBy=velocity');
    assert.strictEqual(res.statusCode, 200);
    const trends = res.json.trends;
    assert.ok(trends.length > 5);
    for (let i = 0; i < trends.length - 1; i++) {
      assert.ok(
        trends[i].dailyGrowth >= trends[i + 1].dailyGrowth,
        `Index ${i} dailyGrowth (${trends[i].dailyGrowth}) < Index ${i + 1} (${trends[i + 1].dailyGrowth})`
      );
    }
  });

  await it('Sorting: sortBy="views" ensures descending order of totalViews', async () => {
    const res = await makeRequest('GET', '/api/trends?sortBy=views');
    assert.strictEqual(res.statusCode, 200);
    const trends = res.json.trends;
    for (let i = 0; i < trends.length - 1; i++) {
      assert.ok(trends[i].totalViews >= trends[i + 1].totalViews);
    }
  });

  await it('Sorting: sortBy="newest" ensures ascending order of daysActive', async () => {
    const res = await makeRequest('GET', '/api/trends?sortBy=newest');
    assert.strictEqual(res.statusCode, 200);
    const trends = res.json.trends;
    for (let i = 0; i < trends.length - 1; i++) {
      assert.ok(trends[i].daysActive <= trends[i + 1].daysActive);
    }
  });

  await it('Sorting: Unknown sortBy defaults gracefully to viralScore sorting', async () => {
    const res = await makeRequest('GET', '/api/trends?sortBy=invalid_dummy_sort');
    assert.strictEqual(res.statusCode, 200);
    const trends = res.json.trends;
    for (let i = 0; i < trends.length - 1; i++) {
      assert.ok(trends[i].viralScore >= trends[i + 1].viralScore);
    }
  });

  // ========================================================================
  // 4. IDEA GENERATOR BOUNDARY CONDITIONS
  // ========================================================================
  console.log('\n━━━ 4. Idea Generator Boundary & Adversarial Inputs ━━━');

  await it('POST /api/generate-idea with standard valid payload returns 3 scenarios', async () => {
    const payload = {
      trendTitle: 'Синхронный танец с шагами',
      trendSound: 'DJ Snake - Viral Beat',
      platform: 'tiktok',
      userNiche: 'кулинария и выпечка'
    };
    const res = await makeRequest('POST', '/api/generate-idea', payload);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.niche, 'кулинария и выпечка');
    assert.strictEqual(res.json.result.scenarios.length, 3);
  });

  await it('POST /api/generate-idea with empty body ({}) defaults safely without crash', async () => {
    const res = await makeRequest('POST', '/api/generate-idea', {});
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.niche, 'Мой блог');
    assert.strictEqual(res.json.result.scenarios.length, 3);
  });

  await it('POST /api/generate-idea with null values in all fields', async () => {
    const payload = {
      trendTitle: null,
      trendSound: null,
      platform: null,
      userNiche: null
    };
    const res = await makeRequest('POST', '/api/generate-idea', payload);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.niche, 'Мой блог');
  });

  await it('POST /api/generate-idea with numeric and boolean inputs (type confusion resilience)', async () => {
    const payload = {
      trendTitle: 12345,
      trendSound: true,
      platform: 99,
      userNiche: 8888
    };
    const res = await makeRequest('POST', '/api/generate-idea', payload);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.niche, '8888');
  });

  await it('POST /api/generate-idea with massive 5,000 character niche string', async () => {
    const payload = {
      trendTitle: 'Long Trend',
      trendSound: 'Long Sound',
      platform: 'youtube',
      userNiche: 'А'.repeat(5000)
    };
    const res = await makeRequest('POST', '/api/generate-idea', payload);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.platform, 'YouTube Shorts');
  });

  await it('POST /api/generate-idea with XSS probes in niche', async () => {
    const payload = {
      trendTitle: '<script>alert(1)</script>',
      trendSound: '<img src=x>',
      platform: 'instagram',
      userNiche: '<b onmouseover=alert(1)>bold</b>'
    };
    const res = await makeRequest('POST', '/api/generate-idea', payload);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.result.platform, 'Instagram Reels');
  });

  // ========================================================================
  // 5. HIGH-CONCURRENCY & LATENCY STRESS TESTING
  // ========================================================================
  console.log('\n━━━ 5. High-Concurrency Stress & Latency Benchmarks ━━━');

  let trendsLatencies = [];
  await it('Burst 1: 50 concurrent requests to GET /api/trends?platform=all', async () => {
    const CONCURRENCY = 50;
    const promises = Array.from({ length: CONCURRENCY }, (_, i) =>
      makeRequest('GET', `/api/trends?platform=all&req_id=${i}`)
    );
    const responses = await Promise.all(promises);

    assert.strictEqual(responses.length, CONCURRENCY);
    for (const r of responses) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.json.ok, true);
      assert.ok(r.json.trends.length > 0);
    }
    trendsLatencies = responses.map(r => r.latency);
  });

  let ideasLatencies = [];
  await it('Burst 2: 50 concurrent requests to POST /api/generate-idea', async () => {
    const CONCURRENCY = 50;
    const niches = ['танцы', 'авто', 'кулинария', 'фитнес', 'IT-разработка'];
    const promises = Array.from({ length: CONCURRENCY }, (_, i) =>
      makeRequest('POST', '/api/generate-idea', {
        trendTitle: `Concurrent Trend #${i}`,
        trendSound: `Beat #${i}`,
        platform: i % 2 === 0 ? 'tiktok' : 'youtube',
        userNiche: niches[i % niches.length]
      })
    );
    const responses = await Promise.all(promises);

    assert.strictEqual(responses.length, CONCURRENCY);
    for (const r of responses) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.json.ok, true);
      assert.strictEqual(r.json.result.scenarios.length, 3);
    }
    ideasLatencies = responses.map(r => r.latency);
  });

  let moreLatencies = [];
  await it('Burst 3: 50 concurrent requests to GET /api/trends/more (pages 2..6)', async () => {
    const CONCURRENCY = 50;
    const promises = Array.from({ length: CONCURRENCY }, (_, i) => {
      const page = 2 + (i % 5);
      return makeRequest('GET', `/api/trends/more?page=${page}&req_id=${i}`);
    });
    const responses = await Promise.all(promises);

    assert.strictEqual(responses.length, CONCURRENCY);
    for (const r of responses) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.json.ok, true);
      assert.strictEqual(r.json.trends.length, 6);
    }
    moreLatencies = responses.map(r => r.latency);
  });

  let mixedLatencies = [];
  await it('Burst 4: 100 simultaneous mixed requests interleaved across all endpoints', async () => {
    const TOTAL_REQUESTS = 100;
    const endpoints = [
      () => makeRequest('GET', '/api/trends?platform=tiktok'),
      () => makeRequest('GET', '/api/trends?query=танцы&sortBy=velocity'),
      () => makeRequest('GET', '/api/trends/more?page=3'),
      () => makeRequest('POST', '/api/generate-idea', { trendTitle: 'Mixed', userNiche: 'Влог' }),
      () => makeRequest('GET', '/api/plan')
    ];

    const promises = Array.from({ length: TOTAL_REQUESTS }, (_, i) =>
      endpoints[i % endpoints.length]()
    );
    const responses = await Promise.all(promises);

    assert.strictEqual(responses.length, TOTAL_REQUESTS);
    for (const r of responses) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.json.ok, true);
    }
    mixedLatencies = responses.map(r => r.latency);
  });

  // ========================================================================
  // LATENCY & SUMMARY REPORT
  // ========================================================================
  const statsTrends = calculatePercentiles(trendsLatencies);
  const statsIdeas = calculatePercentiles(ideasLatencies);
  const statsMore = calculatePercentiles(moreLatencies);
  const statsMixed = calculatePercentiles(mixedLatencies);

  console.log('\n========================================================================');
  console.log('📊 CONCURRENCY LATENCY METRICS BREAKDOWN');
  console.log('========================================================================');
  console.log(`Endpoint: GET /api/trends (50 concurrent)`);
  console.log(`  Min: ${statsTrends.min}ms | Max: ${statsTrends.max}ms | Mean: ${statsTrends.mean}ms`);
  console.log(`  P50: ${statsTrends.p50}ms | P90: ${statsTrends.p90}ms | P95: ${statsTrends.p95}ms | P99: ${statsTrends.p99}ms\n`);

  console.log(`Endpoint: POST /api/generate-idea (50 concurrent)`);
  console.log(`  Min: ${statsIdeas.min}ms | Max: ${statsIdeas.max}ms | Mean: ${statsIdeas.mean}ms`);
  console.log(`  P50: ${statsIdeas.p50}ms | P90: ${statsIdeas.p90}ms | P95: ${statsIdeas.p95}ms | P99: ${statsIdeas.p99}ms\n`);

  console.log(`Endpoint: GET /api/trends/more (50 concurrent)`);
  console.log(`  Min: ${statsMore.min}ms | Max: ${statsMore.max}ms | Mean: ${statsMore.mean}ms`);
  console.log(`  P50: ${statsMore.p50}ms | P90: ${statsMore.p90}ms | P95: ${statsMore.p95}ms | P99: ${statsMore.p99}ms\n`);

  console.log(`Mixed Interleaved Load (100 concurrent across all routes)`);
  console.log(`  Min: ${statsMixed.min}ms | Max: ${statsMixed.max}ms | Mean: ${statsMixed.mean}ms`);
  console.log(`  P50: ${statsMixed.p50}ms | P90: ${statsMixed.p90}ms | P95: ${statsMixed.p95}ms | P99: ${statsMixed.p99}ms`);
  console.log('========================================================================\n');

  console.log('========================================================================');
  console.log(`🏁 FINAL QA SUMMARY: PASSED: ${passedTests} / ${totalTests} | FAILED: ${failedTests}`);
  console.log('========================================================================');

  if (failedTests > 0) {
    console.error('\n❌ FAILURE DETAILS:');
    failureDetails.forEach((f, idx) => {
      console.error(`  ${idx + 1}. ${f.title}`);
      console.error(`     Error: ${f.error}`);
    });
    process.exit(1);
  } else {
    console.log('✨ All boundary, translator, search, sorting, and concurrency stress tests PASSED successfully!');
    process.exit(0);
  }
}

runTestSuite().catch(err => {
  console.error('Fatal Test Suite Error:', err);
  process.exit(1);
});
