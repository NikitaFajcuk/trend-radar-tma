// Мультитенантный слой хранения данных TrendRadar (Zero-Dependency)
// Приоритет бэкендов:
//   1. Turso / libSQL Cloud HTTP API (если заданы TURSO_DATABASE_URL и TURSO_AUTH_TOKEN) — переживает любые редеплои Render
//   2. Встроенный Node.js SQLite (node:sqlite, WAL-режим, файл data/trendradar.db или $DATA_DIR/trendradar.db)
//   3. Резервный партиционированный JSON (data/store.json) — для старых версий Node < 22.5 без node:sqlite
//
// Все пользовательские данные (Контент-план, Аккаунты, Подписки на алерты) строго изолированы по user_id.

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

const LEGACY_STORE_PATH = path.join(DATA_DIR, 'store.json');
const SQLITE_DB_PATH = path.join(DATA_DIR, 'trendradar.db');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

// =========================================================================
// 1. TURSO / LIBSQL HTTP ADAPTER (Cloud SQL over HTTPS, 0 dependencies)
// =========================================================================
class TursoStorage {
  constructor(rawUrl, authToken) {
    this.backend = 'turso';
    this.authToken = authToken;
    // Преобразуем libsql://xxx.turso.io -> https://xxx.turso.io/v2/pipeline
    const httpBase = rawUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
    this.pipelineUrl = `${httpBase}/v2/pipeline`;
    this.initialized = false;
  }

  _encodeArg(val) {
    if (val === null || val === undefined) return { type: 'null' };
    if (typeof val === 'number' && Number.isInteger(val)) return { type: 'integer', value: String(val) };
    if (typeof val === 'number') return { type: 'float', value: val };
    if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
    return { type: 'text', value: String(val) };
  }

  _decodeRows(resultObj) {
    const cols = (resultObj?.cols || []).map(c => c.name);
    const rows = resultObj?.rows || [];
    return rows.map(r => {
      const obj = {};
      cols.forEach((col, i) => {
        const cell = r[i];
        if (!cell || cell.type === 'null') obj[col] = null;
        else if (cell.type === 'integer') obj[col] = Number(cell.value);
        else if (cell.type === 'float') obj[col] = Number(cell.value);
        else obj[col] = cell.value;
      });
      return obj;
    });
  }

  async _exec(sql, args = []) {
    const res = await fetch(this.pipelineUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.authToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        requests: [
          { type: 'execute', stmt: { sql, args: args.map(a => this._encodeArg(a)) } },
          { type: 'close' }
        ]
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) throw new Error(`Turso HTTP ${res.status}`);
    const data = await res.json();
    const first = data?.results?.[0];
    if (first?.type === 'error') {
      throw new Error(`Turso SQL error: ${first.error?.message || 'unknown'}`);
    }
    return this._decodeRows(first?.response?.result);
  }

  async init() {
    if (this.initialized) return;
    await this._exec(`CREATE TABLE IF NOT EXISTS content_plan (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      trend_id TEXT,
      title TEXT NOT NULL,
      platform TEXT NOT NULL,
      category TEXT,
      niche_query TEXT,
      status TEXT NOT NULL DEFAULT 'idea',
      notes TEXT DEFAULT '',
      sound_name TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    )`);
    await this._exec(`CREATE INDEX IF NOT EXISTS idx_plan_user ON content_plan(user_id, sort_order DESC)`);
    await this._exec(`CREATE TABLE IF NOT EXISTS social_accounts (
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (user_id, platform)
    )`);
    await this._exec(`CREATE TABLE IF NOT EXISTS alert_subscriptions (
      user_id TEXT PRIMARY KEY,
      chat_id TEXT,
      niches_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 0,
      min_growth INTEGER NOT NULL DEFAULT 200,
      last_sent_at TEXT DEFAULT ''
    )`);
    await this._exec(`CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`);
    this.initialized = true;
  }

  async getPlan(userId) {
    await this.init();
    const rows = await this._exec(
      `SELECT id, trend_id, title, platform, category, niche_query, status, notes, sound_name, created_at
       FROM content_plan WHERE user_id = ? ORDER BY sort_order DESC`,
      [userId]
    );
    return rows.map(r => ({
      id: r.id,
      trendId: r.trend_id || '',
      title: r.title,
      platform: r.platform,
      category: r.category || 'Общее',
      nicheQuery: r.niche_query || '',
      status: r.status || 'idea',
      notes: r.notes || '',
      soundName: r.sound_name || 'Оригинальный трендовый звук',
      createdAt: r.created_at
    }));
  }

  async addPlanItem(userId, item) {
    await this.init();
    const sortOrder = Date.now();
    await this._exec(
      `INSERT INTO content_plan (id, user_id, trend_id, title, platform, category, niche_query, status, notes, sound_name, created_at, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id, userId, item.trendId, item.title, item.platform,
        item.category, item.nicheQuery, item.status, item.notes,
        item.soundName, item.createdAt, sortOrder
      ]
    );
    return item;
  }

  async updatePlanItem(userId, id, patch) {
    await this.init();
    const existing = await this._exec(
      `SELECT * FROM content_plan WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
    if (!existing.length) return null;
    const nextStatus = patch.status || existing[0].status;
    const nextNotes = typeof patch.notes === 'string' ? patch.notes : existing[0].notes;
    await this._exec(
      `UPDATE content_plan SET status = ?, notes = ? WHERE id = ? AND user_id = ?`,
      [nextStatus, nextNotes, id, userId]
    );
    return {
      id: existing[0].id,
      trendId: existing[0].trend_id || '',
      title: existing[0].title,
      platform: existing[0].platform,
      category: existing[0].category || 'Общее',
      nicheQuery: existing[0].niche_query || '',
      status: nextStatus,
      notes: nextNotes,
      soundName: existing[0].sound_name || '',
      createdAt: existing[0].created_at
    };
  }

  async deletePlanItem(userId, id) {
    await this.init();
    await this._exec(`DELETE FROM content_plan WHERE id = ? AND user_id = ?`, [id, userId]);
  }

  async getAccounts(userId) {
    await this.init();
    const rows = await this._exec(`SELECT payload FROM social_accounts WHERE user_id = ?`, [userId]);
    return rows.map(r => {
      try { return JSON.parse(r.payload); } catch (_) { return null; }
    }).filter(Boolean);
  }

  async upsertAccount(userId, account) {
    await this.init();
    await this._exec(
      `INSERT INTO social_accounts (user_id, platform, payload) VALUES (?, ?, ?)
       ON CONFLICT(user_id, platform) DO UPDATE SET payload = excluded.payload`,
      [userId, account.platform, JSON.stringify(account)]
    );
    return account;
  }

  async disconnectAccount(userId, platform) {
    await this.init();
    const rows = await this._exec(
      `SELECT payload FROM social_accounts WHERE user_id = ? AND platform = ?`,
      [userId, platform]
    );
    if (!rows.length) return;
    try {
      const acc = JSON.parse(rows[0].payload);
      acc.connected = false;
      acc.authMethod = 'Не подключен';
      acc.lastSync = '—';
      await this.upsertAccount(userId, acc);
    } catch (_) {}
  }

  async getAlertSubscription(userId) {
    await this.init();
    const rows = await this._exec(
      `SELECT user_id, chat_id, niches_json, enabled, min_growth, last_sent_at FROM alert_subscriptions WHERE user_id = ?`,
      [userId]
    );
    if (!rows.length) {
      return { userId, chatId: null, niches: [], enabled: false, minGrowthPercent: 200, lastSentAt: '' };
    }
    const r = rows[0];
    let niches = [];
    try { niches = JSON.parse(r.niches_json || '[]'); } catch (_) {}
    return {
      userId: r.user_id,
      chatId: r.chat_id ? Number(r.chat_id) : null,
      niches: Array.isArray(niches) ? niches : [],
      enabled: Boolean(r.enabled),
      minGrowthPercent: Number(r.min_growth || 200),
      lastSentAt: r.last_sent_at || ''
    };
  }

  async saveAlertSubscription(userId, sub) {
    await this.init();
    await this._exec(
      `INSERT INTO alert_subscriptions (user_id, chat_id, niches_json, enabled, min_growth, last_sent_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         chat_id = COALESCE(excluded.chat_id, alert_subscriptions.chat_id),
         niches_json = excluded.niches_json,
         enabled = excluded.enabled,
         min_growth = excluded.min_growth,
         last_sent_at = CASE WHEN excluded.last_sent_at != '' THEN excluded.last_sent_at ELSE alert_subscriptions.last_sent_at END`,
      [
        userId,
        sub.chatId ? String(sub.chatId) : null,
        JSON.stringify(sub.niches || []),
        sub.enabled ? 1 : 0,
        Number(sub.minGrowthPercent || 200),
        sub.lastSentAt || ''
      ]
    );
    return this.getAlertSubscription(userId);
  }

  async listEnabledAlertSubscriptions() {
    await this.init();
    const rows = await this._exec(
      `SELECT user_id, chat_id, niches_json, enabled, min_growth, last_sent_at
       FROM alert_subscriptions WHERE enabled = 1 AND chat_id IS NOT NULL`
    );
    return rows.map(r => {
      let niches = [];
      try { niches = JSON.parse(r.niches_json || '[]'); } catch (_) {}
      return {
        userId: r.user_id,
        chatId: Number(r.chat_id),
        niches: Array.isArray(niches) ? niches : [],
        enabled: true,
        minGrowthPercent: Number(r.min_growth || 200),
        lastSentAt: r.last_sent_at || ''
      };
    });
  }

  async getApiConfig() {
    await this.init();
    const rows = await this._exec(`SELECT value FROM app_config WHERE key = 'apiConfig'`);
    if (!rows.length) return {};
    try { return JSON.parse(rows[0].value); } catch (_) { return {}; }
  }

  async saveApiConfig(patch) {
    await this.init();
    const current = await this.getApiConfig();
    const merged = { ...current, ...patch };
    await this._exec(
      `INSERT INTO app_config (key, value) VALUES ('apiConfig', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify(merged)]
    );
    return merged;
  }
}

// =========================================================================
// 2. BUILT-IN NODE:SQLITE ADAPTER (Node 22.5+, WAL-режим, 0 dependencies)
// =========================================================================
class SqliteStorage {
  constructor(dbPath = SQLITE_DB_PATH) {
    const { DatabaseSync } = require('node:sqlite');
    ensureDataDir();
    this.backend = 'sqlite';
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this._initSchema();
    this._migrateLegacyJsonIfNeeded();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS content_plan (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        trend_id TEXT,
        title TEXT NOT NULL,
        platform TEXT NOT NULL,
        category TEXT,
        niche_query TEXT,
        status TEXT NOT NULL DEFAULT 'idea',
        notes TEXT DEFAULT '',
        sound_name TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_plan_user ON content_plan(user_id, sort_order DESC);

      CREATE TABLE IF NOT EXISTS social_accounts (
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (user_id, platform)
      );

      CREATE TABLE IF NOT EXISTS alert_subscriptions (
        user_id TEXT PRIMARY KEY,
        chat_id TEXT,
        niches_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 0,
        min_growth INTEGER NOT NULL DEFAULT 200,
        last_sent_at TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  _migrateLegacyJsonIfNeeded() {
    try {
      const migratedRow = this.db.prepare(`SELECT value FROM app_config WHERE key = 'legacy_migrated'`).get();
      if (migratedRow) return;
      if (!fs.existsSync(LEGACY_STORE_PATH)) {
        this.db.prepare(`INSERT OR REPLACE INTO app_config (key, value) VALUES ('legacy_migrated', '1')`).run();
        return;
      }

      const legacy = JSON.parse(fs.readFileSync(LEGACY_STORE_PATH, 'utf-8'));
      const defaultUser = 'local_default';

      if (Array.isArray(legacy.plan)) {
        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO content_plan (id, user_id, trend_id, title, platform, category, niche_query, status, notes, sound_name, created_at, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        legacy.plan.forEach((p, idx) => {
          stmt.run(
            p.id || `plan_mig_${idx}`,
            defaultUser,
            p.trendId || '',
            p.title || 'Идея',
            p.platform || 'tiktok',
            p.category || 'Общее',
            p.nicheQuery || '',
            p.status || 'idea',
            p.notes || '',
            p.soundName || '',
            p.createdAt || new Date().toISOString().split('T')[0],
            Date.now() - idx
          );
        });
      }

      if (Array.isArray(legacy.accounts)) {
        const accStmt = this.db.prepare(
          `INSERT OR IGNORE INTO social_accounts (user_id, platform, payload) VALUES (?, ?, ?)`
        );
        legacy.accounts.forEach(acc => {
          if (acc && acc.platform) {
            accStmt.run(defaultUser, acc.platform, JSON.stringify(acc));
          }
        });
      }

      if (legacy.apiConfig && typeof legacy.apiConfig === 'object') {
        this.db.prepare(`INSERT OR IGNORE INTO app_config (key, value) VALUES ('apiConfig', ?)`)
          .run(JSON.stringify(legacy.apiConfig));
      }

      this.db.prepare(`INSERT OR REPLACE INTO app_config (key, value) VALUES ('legacy_migrated', '1')`).run();
    } catch (_) {}
  }

  async getPlan(userId) {
    const rows = this.db.prepare(
      `SELECT id, trend_id, title, platform, category, niche_query, status, notes, sound_name, created_at
       FROM content_plan WHERE user_id = ? ORDER BY sort_order DESC`
    ).all(userId);
    return rows.map(r => ({
      id: r.id,
      trendId: r.trend_id || '',
      title: r.title,
      platform: r.platform,
      category: r.category || 'Общее',
      nicheQuery: r.niche_query || '',
      status: r.status || 'idea',
      notes: r.notes || '',
      soundName: r.sound_name || 'Оригинальный трендовый звук',
      createdAt: r.created_at
    }));
  }

  async addPlanItem(userId, item) {
    this.db.prepare(
      `INSERT INTO content_plan (id, user_id, trend_id, title, platform, category, niche_query, status, notes, sound_name, created_at, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      item.id, userId, item.trendId, item.title, item.platform,
      item.category, item.nicheQuery, item.status, item.notes,
      item.soundName, item.createdAt, Date.now()
    );
    return item;
  }

  async updatePlanItem(userId, id, patch) {
    const existing = this.db.prepare(
      `SELECT * FROM content_plan WHERE id = ? AND user_id = ?`
    ).get(id, userId);
    if (!existing) return null;
    const nextStatus = patch.status || existing.status;
    const nextNotes = typeof patch.notes === 'string' ? patch.notes : existing.notes;
    this.db.prepare(
      `UPDATE content_plan SET status = ?, notes = ? WHERE id = ? AND user_id = ?`
    ).run(nextStatus, nextNotes, id, userId);
    return {
      id: existing.id,
      trendId: existing.trend_id || '',
      title: existing.title,
      platform: existing.platform,
      category: existing.category || 'Общее',
      nicheQuery: existing.niche_query || '',
      status: nextStatus,
      notes: nextNotes,
      soundName: existing.sound_name || '',
      createdAt: existing.created_at
    };
  }

  async deletePlanItem(userId, id) {
    this.db.prepare(`DELETE FROM content_plan WHERE id = ? AND user_id = ?`).run(id, userId);
  }

  async getAccounts(userId) {
    const rows = this.db.prepare(`SELECT payload FROM social_accounts WHERE user_id = ?`).all(userId);
    return rows.map(r => {
      try { return JSON.parse(r.payload); } catch (_) { return null; }
    }).filter(Boolean);
  }

  async upsertAccount(userId, account) {
    this.db.prepare(
      `INSERT INTO social_accounts (user_id, platform, payload) VALUES (?, ?, ?)
       ON CONFLICT(user_id, platform) DO UPDATE SET payload = excluded.payload`
    ).run(userId, account.platform, JSON.stringify(account));
    return account;
  }

  async disconnectAccount(userId, platform) {
    const row = this.db.prepare(
      `SELECT payload FROM social_accounts WHERE user_id = ? AND platform = ?`
    ).get(userId, platform);
    if (!row) return;
    try {
      const acc = JSON.parse(row.payload);
      acc.connected = false;
      acc.authMethod = 'Не подключен';
      acc.lastSync = '—';
      await this.upsertAccount(userId, acc);
    } catch (_) {}
  }

  async getAlertSubscription(userId) {
    const r = this.db.prepare(
      `SELECT user_id, chat_id, niches_json, enabled, min_growth, last_sent_at
       FROM alert_subscriptions WHERE user_id = ?`
    ).get(userId);
    if (!r) {
      return { userId, chatId: null, niches: [], enabled: false, minGrowthPercent: 200, lastSentAt: '' };
    }
    let niches = [];
    try { niches = JSON.parse(r.niches_json || '[]'); } catch (_) {}
    return {
      userId: r.user_id,
      chatId: r.chat_id ? Number(r.chat_id) : null,
      niches: Array.isArray(niches) ? niches : [],
      enabled: Boolean(r.enabled),
      minGrowthPercent: Number(r.min_growth || 200),
      lastSentAt: r.last_sent_at || ''
    };
  }

  async saveAlertSubscription(userId, sub) {
    const current = await this.getAlertSubscription(userId);
    const chatId = sub.chatId || current.chatId;
    const lastSentAt = sub.lastSentAt !== undefined ? sub.lastSentAt : current.lastSentAt;
    this.db.prepare(
      `INSERT INTO alert_subscriptions (user_id, chat_id, niches_json, enabled, min_growth, last_sent_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         chat_id = excluded.chat_id,
         niches_json = excluded.niches_json,
         enabled = excluded.enabled,
         min_growth = excluded.min_growth,
         last_sent_at = excluded.last_sent_at`
    ).run(
      userId,
      chatId ? String(chatId) : null,
      JSON.stringify(sub.niches || []),
      sub.enabled ? 1 : 0,
      Number(sub.minGrowthPercent || 200),
      lastSentAt || ''
    );
    return this.getAlertSubscription(userId);
  }

  async listEnabledAlertSubscriptions() {
    const rows = this.db.prepare(
      `SELECT user_id, chat_id, niches_json, enabled, min_growth, last_sent_at
       FROM alert_subscriptions WHERE enabled = 1 AND chat_id IS NOT NULL`
    ).all();
    return rows.map(r => {
      let niches = [];
      try { niches = JSON.parse(r.niches_json || '[]'); } catch (_) {}
      return {
        userId: r.user_id,
        chatId: Number(r.chat_id),
        niches: Array.isArray(niches) ? niches : [],
        enabled: true,
        minGrowthPercent: Number(r.min_growth || 200),
        lastSentAt: r.last_sent_at || ''
      };
    });
  }

  async getApiConfig() {
    const row = this.db.prepare(`SELECT value FROM app_config WHERE key = 'apiConfig'`).get();
    if (!row) return {};
    try { return JSON.parse(row.value); } catch (_) { return {}; }
  }

  async saveApiConfig(patch) {
    const current = await this.getApiConfig();
    const merged = { ...current, ...patch };
    this.db.prepare(
      `INSERT INTO app_config (key, value) VALUES ('apiConfig', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(JSON.stringify(merged));
    return merged;
  }
}

// =========================================================================
// 3. PARTITIONED JSON FALLBACK (для Node < 22.5 без node:sqlite)
// =========================================================================
class JsonPartitionedStorage {
  constructor(filePath = LEGACY_STORE_PATH) {
    ensureDataDir();
    this.backend = 'json';
    this.filePath = filePath;
  }

  _read() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
      if (!raw.users) {
        raw.users = {
          local_default: {
            plan: Array.isArray(raw.plan) ? raw.plan : [],
            accounts: Array.isArray(raw.accounts) ? raw.accounts : [],
            alerts: { niches: [], enabled: false, minGrowthPercent: 200, lastSentAt: '', chatId: null }
          }
        };
      }
      if (!raw.apiConfig) raw.apiConfig = {};
      return raw;
    } catch (_) {
      return { users: {}, apiConfig: {} };
    }
  }

  _write(data) {
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf-8');
  }

  _ensureUser(data, userId) {
    if (!data.users[userId]) {
      data.users[userId] = {
        plan: [],
        accounts: [],
        alerts: { niches: [], enabled: false, minGrowthPercent: 200, lastSentAt: '', chatId: null }
      };
    }
    return data.users[userId];
  }

  async getPlan(userId) {
    const data = this._read();
    return this._ensureUser(data, userId).plan || [];
  }

  async addPlanItem(userId, item) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    u.plan.unshift(item);
    this._write(data);
    return item;
  }

  async updatePlanItem(userId, id, patch) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    const idx = u.plan.findIndex(item => item.id === id);
    if (idx === -1) return null;
    if (patch.status) u.plan[idx].status = patch.status;
    if (typeof patch.notes === 'string') u.plan[idx].notes = patch.notes;
    this._write(data);
    return u.plan[idx];
  }

  async deletePlanItem(userId, id) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    u.plan = u.plan.filter(item => item.id !== id);
    this._write(data);
  }

  async getAccounts(userId) {
    const data = this._read();
    return this._ensureUser(data, userId).accounts || [];
  }

  async upsertAccount(userId, account) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    const idx = u.accounts.findIndex(a => a.platform === account.platform);
    if (idx !== -1) u.accounts[idx] = account;
    else u.accounts.push(account);
    this._write(data);
    return account;
  }

  async disconnectAccount(userId, platform) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    const idx = u.accounts.findIndex(a => a.platform === platform);
    if (idx !== -1) {
      u.accounts[idx].connected = false;
      u.accounts[idx].authMethod = 'Не подключен';
      u.accounts[idx].lastSync = '—';
      this._write(data);
    }
  }

  async getAlertSubscription(userId) {
    const data = this._read();
    const a = this._ensureUser(data, userId).alerts || {};
    return {
      userId,
      chatId: a.chatId ? Number(a.chatId) : null,
      niches: Array.isArray(a.niches) ? a.niches : [],
      enabled: Boolean(a.enabled),
      minGrowthPercent: Number(a.minGrowthPercent || 200),
      lastSentAt: a.lastSentAt || ''
    };
  }

  async saveAlertSubscription(userId, sub) {
    const data = this._read();
    const u = this._ensureUser(data, userId);
    const prev = u.alerts || {};
    u.alerts = {
      chatId: sub.chatId || prev.chatId || null,
      niches: Array.isArray(sub.niches) ? sub.niches : [],
      enabled: Boolean(sub.enabled),
      minGrowthPercent: Number(sub.minGrowthPercent || 200),
      lastSentAt: sub.lastSentAt !== undefined ? sub.lastSentAt : (prev.lastSentAt || '')
    };
    this._write(data);
    return this.getAlertSubscription(userId);
  }

  async listEnabledAlertSubscriptions() {
    const data = this._read();
    const list = [];
    for (const [userId, u] of Object.entries(data.users || {})) {
      if (u?.alerts?.enabled && u?.alerts?.chatId) {
        list.push({
          userId,
          chatId: Number(u.alerts.chatId),
          niches: Array.isArray(u.alerts.niches) ? u.alerts.niches : [],
          enabled: true,
          minGrowthPercent: Number(u.alerts.minGrowthPercent || 200),
          lastSentAt: u.alerts.lastSentAt || ''
        });
      }
    }
    return list;
  }

  async getApiConfig() {
    return this._read().apiConfig || {};
  }

  async saveApiConfig(patch) {
    const data = this._read();
    data.apiConfig = { ...data.apiConfig, ...patch };
    this._write(data);
    return data.apiConfig;
  }
}

// Фабрика активного хранилища
function createStorage() {
  const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
  if (tursoUrl && tursoToken) {
    console.log('☁️ Storage Backend: Turso Cloud SQL (libSQL HTTP)');
    return new TursoStorage(tursoUrl, tursoToken);
  }

  try {
    const sqliteStore = new SqliteStorage(SQLITE_DB_PATH);
    console.log(`🗄️ Storage Backend: Node.js SQLite WAL (${SQLITE_DB_PATH})`);
    return sqliteStore;
  } catch (err) {
    console.warn('⚠️ node:sqlite недоступен, использую Partitioned JSON fallback:', err.message);
    return new JsonPartitionedStorage(LEGACY_STORE_PATH);
  }
}

const storage = createStorage();

module.exports = {
  storage,
  TursoStorage,
  SqliteStorage,
  JsonPartitionedStorage
};
