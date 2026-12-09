import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import QRCode from 'qrcode';
import {
  PROTO_VERSION,
  PATHS,
  HEADERS,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  randomId,
} from '@fetch-tools/fetchproxy-shared';
import { createPersistentStore } from './persistent-store.js';
import { MemorySessionStore } from './session-store.js';
import { MockEngine } from './mock-engine.js';
import { EventHub } from './ws-hub.js';
import { createRelayHandler } from './relay.js';
import { DEFAULT_CONFIG } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

function cloneConfig(value) {
  return JSON.parse(JSON.stringify(value));
}

export async function createServer(options = {}) {
  const config = {
    ...cloneConfig(DEFAULT_CONFIG),
    ...options,
    session: { ...DEFAULT_CONFIG.session, ...(options.session ?? {}) },
    registration: { ...DEFAULT_CONFIG.registration, ...(options.registration ?? {}) },
    defaults: { ...DEFAULT_CONFIG.defaults, ...(options.defaults ?? {}) },
    maskRules: { ...DEFAULT_CONFIG.maskRules, ...(options.maskRules ?? {}) },
  };
  const dataDir = path.resolve(config.dataDir);
  const persistentStore = await createPersistentStore(dataDir);
  const sessionStore = new MemorySessionStore(config.session.maxSessions);
  const mockEngine = new MockEngine(persistentStore);
  const hub = new EventHub();

  const app = Fastify({
    logger: { level: options.logLevel ?? 'info' },
    bodyLimit: 50 * 1024 * 1024,
    forceClose: true,
  });
  await app.register(cors, {
    origin: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Fp-Version',
      'X-Fp-Device-Id',
      'X-Fp-Device-Token',
      'X-Fp-Request-Id',
      'X-Fp-Envelope',
    ],
  });

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    try {
      done(null, body.length ? JSON.parse(body.toString('utf8')) : {});
    } catch (error) {
      done(error);
    }
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.get(PATHS.version, async () => ({
    current: PROTO_VERSION,
    minSupported: PROTO_VERSION,
    server: serverPackage.version,
  }));
  app.get(PATHS.health, async () => ({ ok: true }));

  // 新通配路径：/proxy/<host><path>?<query>，端上 network 可直接辨认目标接口
  app.all(PATHS.relay, createRelayHandler({ persistentStore, sessionStore, mockEngine, hub, config }));
  app.all(`${PATHS.proxy}/*`, createRelayHandler({ persistentStore, sessionStore, mockEngine, hub, config }));

  app.get('/api/devices/register-code', async (_request, reply) => {
    const record = persistentStore.getRegisterCode();
    const baseUrl = options.publicBaseUrl ?? `${_request.protocol}://${_request.headers.host}`;
    const registerUrl = `${baseUrl}/register?code=${record.code}`;
    const qrDataUrl = await QRCode.toDataURL(registerUrl, { width: 240, margin: 1 });
    reply.send({ ...record, registerUrl, qrDataUrl });
  });

  app.post('/api/devices/register-code', async (_request, reply) => {
    const record = persistentStore.regenerateRegisterCode();
    const baseUrl = options.publicBaseUrl ?? `${_request.protocol}://${_request.headers.host}`;
    const registerUrl = `${baseUrl}/register?code=${record.code}`;
    const qrDataUrl = await QRCode.toDataURL(registerUrl, { width: 240, margin: 1 });
    hub.broadcast('device.updated', { type: 'register-code' });
    reply.send({ ...record, registerUrl, qrDataUrl });
  });

  app.post('/api/devices/register', async (request, reply) => {
    const body = request.body ?? {};
    const existing = persistentStore.findDeviceByClientId(body.clientId);
    if (existing) {
      persistentStore.updateDevice(existing.deviceId, { lastSeenAt: Date.now(), fingerprint: body.fingerprint ?? existing.fingerprint });
      return reply.send(buildIdentity(existing, config));
    }
    if (!body.clientId || !body.app?.name || !body.app?.platform) {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'clientId, app.name, app.platform required' } });
    }
    let status = 'pending';
    let registerSource = 'manual';
    if (body.code) {
      if (!persistentStore.isValidRegisterCode(body.code)) {
        return reply.code(400).send({ error: { code: ERROR_CODES.REGISTER_CODE_INVALID, message: 'register code invalid or revoked' } });
      }
      status = 'active';
      registerSource = 'qrcode';
    } else if (!config.registration.manualRegister) {
      return reply.code(403).send({ error: { code: 'REGISTER_REJECTED', message: 'manual registration disabled' } });
    }
    const now = Date.now();
    const device = {
      deviceId: randomId('dev'),
      deviceToken: randomId('dtk'),
      clientId: body.clientId,
      name: `${body.fingerprint?.deviceModel ?? body.app.platform} · ${body.app.name}`,
      remark: undefined,
      tags: [],
      status,
      registerSource,
      app: body.app,
      fingerprint: body.fingerprint ?? {},
      platform: request.headers.origin ?? request.ip,
      lastSeenAt: now,
      registeredAt: now,
    };
    persistentStore.createDevice(device);
    hub.broadcast('device.registered', publicDevice(device));
    reply.code(201).send(buildIdentity(device, config));
  });

  app.post('/api/devices/heartbeat', async (request, reply) => {
    const deviceId = request.headers[HEADERS.deviceId];
    const deviceToken = request.headers[HEADERS.deviceToken];
    const device = persistentStore.getDevice(deviceId);
    if (!device || device.deviceToken !== deviceToken) {
      return reply.code(401).send({ error: { code: ERROR_CODES.DEVICE_TOKEN_INVALID, message: 'token invalid' } });
    }
    const updated = persistentStore.updateDevice(deviceId, {
      lastSeenAt: Date.now(),
      fingerprint: { ...device.fingerprint, ...(request.body?.fingerprint ?? {}) },
    });
    hub.broadcast('device.updated', publicDevice(updated));
    reply.send({ status: updated.status, config: clientConfig(config) });
  });

  app.get('/api/devices', async (request) => {
    const devices = persistentStore.listDevices(request.query).map((device) => ({
      ...publicDevice(device),
      online: Date.now() - device.lastSeenAt <= 90_000,
      sessionCount: sessionStore.query({ deviceId: device.deviceId }, { page: 1, pageSize: 1 }).total,
    }));
    return { list: devices, total: devices.length };
  });

  app.get('/api/devices/:deviceId', async (request, reply) => {
    const device = persistentStore.getDevice(request.params.deviceId);
    if (!device) return reply.code(404).send({ error: { code: ERROR_CODES.DEVICE_NOT_FOUND, message: 'device not found' } });
    reply.send({ ...publicDevice(device), online: Date.now() - device.lastSeenAt <= 90_000 });
  });

  app.patch('/api/devices/:deviceId', async (request, reply) => {
    const allowed = ['name', 'remark', 'tags', 'status'];
    const patch = Object.fromEntries(Object.entries(request.body ?? {}).filter(([key]) => allowed.includes(key)));
    const device = persistentStore.updateDevice(request.params.deviceId, patch);
    if (!device) return reply.code(404).send({ error: { code: ERROR_CODES.DEVICE_NOT_FOUND, message: 'device not found' } });
    hub.broadcast('device.updated', publicDevice(device));
    reply.send(publicDevice(device));
  });

  app.delete('/api/devices/:deviceId', async (request, reply) => {
    persistentStore.removeDevices([request.params.deviceId]);
    hub.broadcast('device.updated', { removed: request.params.deviceId });
    reply.code(204).send();
  });

  app.post('/api/devices/batch-delete', async (request, reply) => {
    persistentStore.removeDevices(request.body?.ids ?? []);
    hub.broadcast('device.updated', { removedIds: request.body?.ids ?? [] });
    reply.code(204).send();
  });

  app.post('/api/devices/clear', async (_request, reply) => {
    persistentStore.clearDevices();
    hub.broadcast('device.updated', { cleared: true });
    reply.code(204).send();
  });

  app.get('/api/mock-rules', async (request) => ({ list: persistentStore.listMockRules(request.query) }));

  app.post('/api/mock-rules', async (request, reply) => {
    const body = request.body ?? {};
    if (!body.name || !body.match?.urlPattern || !body.response) {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'name, match.urlPattern, response required' } });
    }
    const now = Date.now();
    const rule = {
      id: randomId('mrk'),
      name: body.name,
      enabled: body.enabled ?? false,
      scope: body.scope ?? 'global',
      appName: body.appName,
      deviceId: body.deviceId,
      match: { method: body.match.method ?? '', urlPattern: body.match.urlPattern, query: body.match.query },
      response: {
        status: body.response.status ?? 200,
        headers: sanitizeRuleHeaders(body.response.headers ?? { 'content-type': 'application/json' }),
        body: body.response.body ?? '',
        delayMs: body.response.delayMs ?? 0,
      },
      hitCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    persistentStore.createMockRule(rule);
    if (rule.enabled) {
      mockEngine.disableOthers(rule, { url: rule.match.urlPattern, method: rule.match.method });
    }
    hub.broadcast('mock-rule.updated', { id: rule.id });
    reply.code(201).send(rule);
  });

  app.patch('/api/mock-rules/:id', async (request, reply) => {
    const rule = persistentStore.updateMockRule(request.params.id, request.body ?? {});
    if (!rule) return reply.code(404).send({ error: { code: 'RULE_NOT_FOUND', message: 'mock rule not found' } });
    hub.broadcast('mock-rule.updated', { id: rule.id });
    reply.send(rule);
  });

  app.post('/api/mock-rules/:id/toggle', async (request, reply) => {
    const current = persistentStore.getMockRule(request.params.id);
    if (!current) return reply.code(404).send({ error: { code: 'RULE_NOT_FOUND', message: 'mock rule not found' } });
    const enabling = !current.enabled;
    let rule = persistentStore.updateMockRule(current.id, { enabled: enabling });
    let disabledIds = [];
    if (enabling) {
      disabledIds = mockEngine.disableOthers(rule, request.body?.context ?? { url: rule.match.urlPattern, method: rule.match.method });
      rule = persistentStore.getMockRule(current.id);
    }
    hub.broadcast('mock-rule.updated', { id: rule.id });
    reply.send({ ...rule, disabledIds });
  });

  app.delete('/api/mock-rules/:id', async (request, reply) => {
    persistentStore.deleteMockRule(request.params.id);
    hub.broadcast('mock-rule.updated', { removed: request.params.id });
    reply.code(204).send();
  });

  app.get('/api/sessions', async (request) => {
    const { page, pageSize, ...filter } = request.query;
    return sessionStore.query(filter, { page: Number(page ?? 1), pageSize: Number(pageSize ?? 50) });
  });

  app.get('/api/sessions/:rid', async (request, reply) => {
    const session = sessionStore.get(request.params.rid);
    if (!session) return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'session not found' } });
    reply.send(session);
  });

  app.delete('/api/sessions', async (request, reply) => {
    sessionStore.clear(request.query.deviceId);
    reply.code(204).send();
  });

  app.get('/api/export.har', async (_request, reply) => {
    const { list } = sessionStore.query({}, { page: 1, pageSize: 5000 });
    const entries = list.map((session) => ({
      startedDateTime: new Date(session.createdAt).toISOString(),
      time: session.timing.durationMs,
      request: {
        method: session.method,
        url: session.url,
        headers: Object.entries(session.requestHeaders).map(([name, value]) => ({ name, value: String(value) })),
      },
      response: {
        status: session.status ?? 0,
        headers: Object.entries(session.responseHeaders).map(([name, value]) => ({ name, value: String(value) })),
        content: { text: session.responseBody.text ?? session.responseBody.base64 ?? '', size: session.responseSize },
      },
    }));
    reply.type('application/json').send({ log: { version: '1.3', entries } });
  });

  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);
    const code = error.code && ERROR_HTTP_STATUS[error.code] ? error.code : ERROR_CODES.CAP_INTERNAL;
    reply.code(ERROR_HTTP_STATUS[code] ?? 500).send({
      error: { code, message: error.message, requestId: error.requestId, deviceId: error.deviceId },
    });
  });

  await app.register(fastifyStatic, {
    root: path.join(__dirname, '..', 'public'),
    prefix: '/',
    decorateReply: false,
  });
  app.get('/register', async (_request, reply) => {
    reply.type('text/html').send(fs.readFileSync(path.join(__dirname, '..', 'public', 'register.html')));
  });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/') || request.url.startsWith('/capture/') || request.url.startsWith('/proxy/') || request.url.startsWith('/ws')) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: `${request.method} ${request.url} not found` } });
    }
    return reply.type('text/html').send(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html')));
  });

  await app.listen({ port: config.port, host: config.host });
  hub.attach(app.server);

  return {
    app,
    config,
    persistentStore,
    sessionStore,
    hub,
    async close() {
      hub.close();
      persistentStore.close();
      await app.close();
    },
  };
}

function publicDevice(device) {
  const { deviceToken, ...safe } = device;
  return safe;
}

function buildIdentity(device, config) {
  return {
    deviceId: device.deviceId,
    deviceToken: device.deviceToken,
    name: device.name,
    status: device.status,
    config: clientConfig(config),
  };
}

function clientConfig(config) {
  return {
    maxBodySize: config.session.maxBodySize,
    timeoutMs: config.defaults.timeoutMs,
    maskRules: config.maskRules,
  };
}

function sanitizeRuleHeaders(headers) {
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'cache-control', 'expires', 'etag', 'age', 'last-modified', 'pragma']) {
    delete headers[name];
  }
  return headers;
}
