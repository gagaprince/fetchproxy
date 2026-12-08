import fs from 'node:fs';
import path from 'node:path';
import { randomId } from '@fetch-tools/fetchproxy-shared';

export async function createPersistentStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    const module = await import('better-sqlite3');
    const Database = module.default ?? module;
    const dbFile = path.join(dataDir, 'fetch-tools.db');
    return new SqliteStore(new Database(dbFile));
  } catch (error) {
    console.warn(`[fetch-tools] better-sqlite3 不可用（${error.message.split('\n')[0]}），降级为 JSON 文件存储`);
    return new JsonStore(path.join(dataDir, 'state.json'));
  }
}

class SqliteStore {
  constructor(db) {
    this.db = db;
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS devices (
        device_id TEXT PRIMARY KEY, device_token TEXT NOT NULL, client_id TEXT NOT NULL UNIQUE,
        name TEXT, remark TEXT, tags TEXT, status TEXT, register_source TEXT,
        app TEXT, fingerprint TEXT, platform TEXT, last_seen_at INTEGER, registered_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS mock_rules (
        id TEXT PRIMARY KEY, name TEXT, enabled INTEGER, scope TEXT, app_name TEXT, device_id TEXT,
        match_json TEXT, response_json TEXT, hit_count INTEGER, last_hit_at INTEGER,
        created_at INTEGER, updated_at INTEGER
      );`);
  }

  getRegisterCode() {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('registerCode');
    if (row) return JSON.parse(row.value);
    const code = randomId('rc');
    const record = { code, createdAt: Date.now(), revoked: false };
    this.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('registerCode', JSON.stringify(record));
    return record;
  }

  regenerateRegisterCode() {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run('registerCode');
    return this.getRegisterCode();
  }

  isValidRegisterCode(code) {
    const record = this.getRegisterCode();
    return !record.revoked && record.code === code;
  }

  findDeviceByClientId(clientId) {
    const row = this.db.prepare('SELECT * FROM devices WHERE client_id = ?').get(clientId);
    return row ? hydrateDevice(row) : null;
  }

  getDevice(deviceId) {
    const row = this.db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId);
    return row ? hydrateDevice(row) : null;
  }

  createDevice(device) {
    this.db.prepare(`INSERT INTO devices(device_id, device_token, client_id, name, remark, tags, status,
      register_source, app, fingerprint, platform, last_seen_at, registered_at)
      VALUES(@deviceId, @deviceToken, @clientId, @name, @remark, @tags, @status, @registerSource,
      @app, @fingerprint, @platform, @lastSeenAt, @registeredAt)`).run({
      ...device,
      remark: device.remark ?? '',
      tags: JSON.stringify(device.tags ?? []),
      app: JSON.stringify(device.app),
      fingerprint: JSON.stringify(device.fingerprint ?? {}),
    });
    return device;
  }

  listDevices(filter = {}) {
    return this.db.prepare('SELECT * FROM devices ORDER BY registered_at DESC').all().map(hydrateDevice)
      .filter((device) => {
        if (filter.status && device.status !== filter.status) return false;
        if (filter.platform && device.app.platform !== filter.platform) return false;
        if (filter.appName && !device.app.name.includes(filter.appName)) return false;
        if (filter.keyword) {
          const keyword = filter.keyword.toLowerCase();
          const haystack = `${device.name} ${device.deviceId} ${device.app.name} ${device.fingerprint.deviceModel ?? ''}`.toLowerCase();
          if (!haystack.includes(keyword)) return false;
        }
        return true;
      });
  }

  updateDevice(deviceId, patch) {
    const current = this.getDevice(deviceId);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.db.prepare(`UPDATE devices SET name=@name, remark=@remark, tags=@tags, status=@status,
      app=@app, fingerprint=@fingerprint, platform=@platform, last_seen_at=@lastSeenAt WHERE device_id=@deviceId`).run({
      deviceId,
      name: next.name,
      remark: next.remark ?? '',
      tags: JSON.stringify(next.tags ?? []),
      status: next.status,
      app: JSON.stringify(next.app),
      fingerprint: JSON.stringify(next.fingerprint ?? {}),
      platform: next.platform,
      lastSeenAt: next.lastSeenAt,
    });
    return this.getDevice(deviceId);
  }

  removeDevices(ids) {
    const stmt = this.db.prepare('DELETE FROM devices WHERE device_id = ?');
    for (const id of ids) stmt.run(id);
  }

  clearDevices() {
    this.db.prepare('DELETE FROM devices').run();
  }

  listMockRules(filter = {}) {
    return this.db.prepare('SELECT * FROM mock_rules ORDER BY updated_at DESC').all().map(hydrateRule)
      .filter((rule) => {
        if (filter.deviceId && rule.deviceId !== filter.deviceId) return false;
        if (filter.appName && rule.appName !== filter.appName) return false;
        return true;
      });
  }

  getMockRule(id) {
    const row = this.db.prepare('SELECT * FROM mock_rules WHERE id = ?').get(id);
    return row ? hydrateRule(row) : null;
  }

  createMockRule(rule) {
    this.db.prepare(`INSERT INTO mock_rules(id, name, enabled, scope, app_name, device_id, match_json,
      response_json, hit_count, last_hit_at, created_at, updated_at)
      VALUES(@id, @name, @enabled, @scope, @appName, @deviceId, @match, @response,
      @hitCount, @lastHitAt, @createdAt, @updatedAt)`).run({
      id: rule.id, name: rule.name, enabled: rule.enabled ? 1 : 0, scope: rule.scope,
      appName: rule.appName ?? null, deviceId: rule.deviceId ?? null,
      match: JSON.stringify(rule.match), response: JSON.stringify(rule.response),
      hitCount: rule.hitCount, lastHitAt: rule.lastHitAt ?? null,
      createdAt: rule.createdAt, updatedAt: rule.updatedAt,
    });
    return rule;
  }

  updateMockRule(id, patch) {
    const current = this.getMockRule(id);
    if (!current) return null;
    const next = { ...current, ...patch, id, updatedAt: Date.now() };
    this.db.prepare(`UPDATE mock_rules SET name=@name, enabled=@enabled, scope=@scope, app_name=@appName,
      device_id=@deviceId, match_json=@match, response_json=@response, hit_count=@hitCount,
      last_hit_at=@lastHitAt, updated_at=@updatedAt WHERE id=@id`).run({
      id, name: next.name, enabled: next.enabled ? 1 : 0, scope: next.scope,
      appName: next.appName ?? null, deviceId: next.deviceId ?? null,
      match: JSON.stringify(next.match), response: JSON.stringify(next.response),
      hitCount: next.hitCount, lastHitAt: next.lastHitAt ?? null, updatedAt: next.updatedAt,
    });
    return this.getMockRule(id);
  }

  deleteMockRule(id) {
    this.db.prepare('DELETE FROM mock_rules WHERE id = ?').run(id);
  }

  close() {
    this.db.close();
  }
}

function hydrateDevice(row) {
  return {
    deviceId: row.device_id,
    deviceToken: row.device_token,
    clientId: row.client_id,
    name: row.name,
    remark: row.remark || undefined,
    tags: JSON.parse(row.tags || '[]'),
    status: row.status,
    registerSource: row.register_source,
    app: JSON.parse(row.app),
    fingerprint: JSON.parse(row.fingerprint || '{}'),
    platform: row.platform,
    lastSeenAt: row.last_seen_at,
    registeredAt: row.registered_at,
  };
}

function hydrateRule(row) {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled === 1,
    scope: row.scope,
    appName: row.app_name ?? undefined,
    deviceId: row.device_id ?? undefined,
    match: JSON.parse(row.match_json),
    response: JSON.parse(row.response_json),
    hitCount: row.hit_count,
    lastHitAt: row.last_hit_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

class JsonStore {
  constructor(file) {
    this.file = file;
    this.state = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : { meta: {}, devices: [], mockRules: [] };
  }

  persist() {
    fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2));
  }

  getRegisterCode() {
    if (!this.state.meta.registerCode) {
      this.state.meta.registerCode = { code: randomId('rc'), createdAt: Date.now(), revoked: false };
      this.persist();
    }
    return this.state.meta.registerCode;
  }

  regenerateRegisterCode() {
    delete this.state.meta.registerCode;
    this.persist();
    return this.getRegisterCode();
  }

  isValidRegisterCode(code) {
    const record = this.getRegisterCode();
    return !record.revoked && record.code === code;
  }

  findDeviceByClientId(clientId) {
    return this.state.devices.find((device) => device.clientId === clientId) ?? null;
  }

  getDevice(deviceId) {
    return this.state.devices.find((device) => device.deviceId === deviceId) ?? null;
  }

  createDevice(device) {
    this.state.devices.push(device);
    this.persist();
    return device;
  }

  listDevices(filter = {}) {
    return this.state.devices
      .filter((device) => {
        if (filter.status && device.status !== filter.status) return false;
        if (filter.platform && device.app.platform !== filter.platform) return false;
        if (filter.appName && !device.app.name.includes(filter.appName)) return false;
        if (filter.keyword) {
          const keyword = filter.keyword.toLowerCase();
          const haystack = `${device.name} ${device.deviceId} ${device.app.name} ${device.fingerprint.deviceModel ?? ''}`.toLowerCase();
          if (!haystack.includes(keyword)) return false;
        }
        return true;
      })
      .sort((a, b) => b.registeredAt - a.registeredAt);
  }

  updateDevice(deviceId, patch) {
    const index = this.state.devices.findIndex((device) => device.deviceId === deviceId);
    if (index === -1) return null;
    this.state.devices[index] = { ...this.state.devices[index], ...patch };
    this.persist();
    return this.state.devices[index];
  }

  removeDevices(ids) {
    const set = new Set(ids);
    this.state.devices = this.state.devices.filter((device) => !set.has(device.deviceId));
    this.persist();
  }

  clearDevices() {
    this.state.devices = [];
    this.persist();
  }

  listMockRules(filter = {}) {
    return this.state.mockRules
      .filter((rule) => {
        if (filter.deviceId && rule.deviceId !== filter.deviceId) return false;
        if (filter.appName && rule.appName !== filter.appName) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getMockRule(id) {
    return this.state.mockRules.find((rule) => rule.id === id) ?? null;
  }

  createMockRule(rule) {
    this.state.mockRules.push(rule);
    this.persist();
    return rule;
  }

  updateMockRule(id, patch) {
    const index = this.state.mockRules.findIndex((rule) => rule.id === id);
    if (index === -1) return null;
    this.state.mockRules[index] = { ...this.state.mockRules[index], ...patch, id, updatedAt: Date.now() };
    this.persist();
    return this.state.mockRules[index];
  }

  deleteMockRule(id) {
    this.state.mockRules = this.state.mockRules.filter((rule) => rule.id !== id);
    this.persist();
  }

  close() {
    this.persist();
  }
}
