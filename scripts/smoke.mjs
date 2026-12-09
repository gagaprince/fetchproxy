import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createServer } from '../packages/server/src/server.js';
import { encodeEnvelope, uuid, HEADERS, PATHS, buildRelayPath } from '../packages/shared/src/index.js';

const PORT = 8321;
const TARGET_PORT = 9191;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-tools-smoke-'));

const target = http.createServer((req, res) => {
  if (req.url === '/api/local') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, from: 'real-target' }));
    return;
  }
  if (req.url === '/echo' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ echoed: JSON.parse(body) }));
    });
    return;
  }
  if (req.url === '/gzip') {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ ok: true, encoding: 'gzip' })));
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': gz.length,
    });
    res.end(gz);
    return;
  }
  res.statusCode = 404;
  res.end('not found');
});
await new Promise((resolve) => target.listen(TARGET_PORT, '127.0.0.1', resolve));

const server = await createServer({ port: PORT, host: '127.0.0.1', dataDir, logLevel: 'silent' });
const results = [];
const check = (name, condition) => {
  assert.ok(condition, name);
  results.push(name);
};

async function json(url, options = {}) {
  const body = options.body && typeof options.body === 'object' && !(options.body instanceof Buffer)
    ? JSON.stringify(options.body)
    : options.body;
  const response = await fetch(url, {
    ...options,
    body,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, data };
}

function relayHeaders(identity, envelope) {
  return {
    [HEADERS.version]: '1',
    [HEADERS.deviceId]: identity.deviceId,
    [HEADERS.deviceToken]: identity.deviceToken,
    [HEADERS.requestId]: envelope.rid,
    [HEADERS.envelope]: encodeEnvelope(envelope),
  };
}

const app = { name: 'smoke-app', platform: 'web', version: '1.0.0' };
const fingerprint = { os: 'node', deviceModel: 'ci', userAgent: 'node', screen: '0x0' };

// 1. 手动注册 → pending，转发被拒
const manual = await json(`${BASE}/api/devices/register`, {
  method: 'POST',
  body: { clientId: uuid(), app, fingerprint },
});
check('手动注册返回 pending', manual.data.status === 'pending');
const deviceId = manual.data.deviceId;

const envelope1 = {
  rid: uuid(), deviceId, method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
  headers: {}, bodyMeta: { type: 'none', truncated: false },
  client: { sdk: 'smoke', platform: 'node', ts: Date.now() }, tags: {},
};
const blocked = await json(`${BASE}${PATHS.relay}`, { method: 'GET', headers: relayHeaders(manual.data, envelope1) });
check('pending 设备转发被拒 DEVICE_PENDING', blocked.status === 403 && blocked.data.error.code === 'DEVICE_PENDING');

// 2. 审批后转发成功
await json(`${BASE}/api/devices/${deviceId}`, { method: 'PATCH', body: { status: 'active' } });
const ok = await fetch(`${BASE}${PATHS.relay}`, { method: 'GET', headers: relayHeaders(manual.data, envelope1) });
const payload = await ok.json();
check('active 设备透传真实响应', ok.status === 200 && payload.from === 'real-target');
const proxyPath = buildRelayPath(envelope1.url);
check('新通配路径形如 /proxy/<host><path>', proxyPath === `/proxy/127.0.0.1:${TARGET_PORT}/api/local`);
const viaProxy = await fetch(`${BASE}${proxyPath}`, { method: 'GET', headers: relayHeaders(manual.data, envelope1) });
const proxyPayload = await viaProxy.json();
check('/proxy 通配路径同样透传真实响应', viaProxy.status === 200 && proxyPayload.from === 'real-target');
check('响应带 request id', ok.headers.get(HEADERS.requestId) === envelope1.rid);
check('转发响应强制 no-store 且不带缓存校验头',
  ok.headers.get('cache-control') === 'no-store'
  && ok.headers.get('etag') === null
  && ok.headers.get('expires') === null);

// 3. POST body 透传
const envelope2 = {
  rid: uuid(), deviceId, method: 'POST', url: `http://127.0.0.1:${TARGET_PORT}/echo`,
  headers: { 'content-type': 'application/json' },
  bodyMeta: { type: 'json', truncated: false },
  client: { sdk: 'smoke', platform: 'node', ts: Date.now() }, tags: {},
};
const post = await fetch(`${BASE}${PATHS.relay}`, {
  method: 'POST',
  headers: { ...relayHeaders(manual.data, envelope2), 'content-type': 'application/json' },
  body: JSON.stringify({ hello: 'fetch-tools' }),
});
const postData = await post.json();
check('POST 请求体字节透传', postData.echoed.hello === 'fetch-tools');

// 3.1 gzip 响应：平台自动解压后不能再透传 content-encoding，否则浏览器二次解码失败
const gzipEnvelope = {
  rid: uuid(), deviceId, method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/gzip`,
  headers: {}, bodyMeta: { type: 'none', truncated: false },
  client: { sdk: 'smoke', platform: 'node', ts: Date.now() }, tags: {},
};
const gzipResp = await fetch(`${BASE}${PATHS.relay}`, {
  method: 'GET',
  headers: relayHeaders(manual.data, gzipEnvelope),
});
const gzipText = await gzipResp.text();
check('gzip 响应已剥离 content-encoding', gzipResp.headers.get('content-encoding') === null);
check('gzip 响应体为解压后明文', JSON.parse(gzipText).encoding === 'gzip');

// 3.2 Mock 规则响应头里的编码类 hop 头会被清洗
const gzipMockRule = await json(`${BASE}/api/mock-rules`, {
  method: 'POST',
  body: {
    name: 'gzip-header-mock', scope: 'global',
    match: { method: 'GET', urlPattern: '**/gzip*' },
    response: {
      status: 200,
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': '999' },
      body: '{"mocked":true}',
    },
    enabled: true,
  },
});
const mockedGzip = await fetch(`${BASE}${PATHS.relay}`, {
  method: 'GET',
  headers: relayHeaders(manual.data, gzipEnvelope),
});
check('Mock 响应剥离 content-encoding/content-length',
  mockedGzip.headers.get('content-encoding') === null && mockedGzip.headers.get('content-length') !== '999');
check('Mock 清洗规则后仍正常返回', (await mockedGzip.json()).mocked === true);
await json(`${BASE}/api/mock-rules/${gzipMockRule.data.id}`, { method: 'DELETE' });

// 4. 会话落内存且按设备归类
const sessions = await json(`${BASE}/api/sessions?deviceId=${deviceId}`);
check('会话按设备记录', sessions.data.total >= 2);

// 5. 注册码注册 → 直接 active
const codeInfo = await json(`${BASE}/api/devices/register-code`);
check('注册码链接使用请求 Host 而非 localhost', codeInfo.data.registerUrl.startsWith(BASE));
const qr = await json(`${BASE}/api/devices/register`, {
  method: 'POST',
  body: { code: codeInfo.data.code, clientId: uuid(), app, fingerprint },
});
check('带注册码注册直接 active', qr.data.status === 'active');

// 5.1 History 路由回退：前端路径刷新返回 index.html，未知 API 仍为 JSON 404
const spa = await fetch(`${BASE}/sessions`);
const spaText = await spa.text();
check('前端路由回退返回看板 HTML', spa.status === 200 && spaText.includes('FetchTools'));
const api404 = await fetch(`${BASE}/api/nonexistent`);
const api404Body = await api404.json();
check('未知 API 路径仍是 JSON 404', api404.status === 404 && api404Body.error.code === 'NOT_FOUND');

// 6. Mock 规则命中
const preflight = await fetch(`${BASE}${PATHS.relay}`, {
  method: 'OPTIONS',
  headers: { Origin: 'http://localhost:5280', 'Access-Control-Request-Method': 'POST' },
});
check('OPTIONS 预检返回 204', preflight.status === 204);
check('预检响应带 CORS 头', Boolean(preflight.headers.get('access-control-allow-origin')));

const rule = await json(`${BASE}/api/mock-rules`, {
  method: 'POST',
  body: {
    name: 'local-mock', scope: 'device', deviceId,
    match: { method: 'GET', urlPattern: `**/api/local*` },
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"mocked":true}', delayMs: 0 },
    enabled: true,
  },
});
const mocked = await fetch(`${BASE}${PATHS.relay}`, { method: 'GET', headers: relayHeaders(manual.data, envelope1) });
const mockedData = await mocked.json();
check('Mock 命中返回模拟响应', mocked.headers.get(HEADERS.mocked) === 'true' && mockedData.mocked === true);
check('Mock 响应同样 no-store', mocked.headers.get('cache-control') === 'no-store');
const ruleList = await json(`${BASE}/api/mock-rules`);
const ruleAfter = ruleList.data.list.find((item) => item.id === rule.data.id);
check('Mock 命中计数 +1', ruleAfter.hitCount === 1);
const mockedSession = await json(`${BASE}/api/sessions?deviceId=${deviceId}&mocked=true`);
check('Mock 会话带标记可筛选', mockedSession.data.list[0].mocked === true);

// 6.1 同一请求的 Mock 规则互斥：最多一条启用
const rule2 = await json(`${BASE}/api/mock-rules`, {
  method: 'POST',
  body: {
    name: 'local-mock-2', scope: 'global',
    match: { method: 'GET', urlPattern: `**/api/local*` },
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"mocked":"second"}' },
    enabled: true,
  },
});
const afterSecond = (await json(`${BASE}/api/mock-rules`)).data.list;
const relatedEnabled = afterSecond.filter((item) => item.enabled && item.match.urlPattern.includes('api/local'));
check('新建启用规则后同请求仅一条启用', relatedEnabled.length === 1 && relatedEnabled[0].id === rule2.data.id);

await json(`${BASE}/api/mock-rules/${rule.data.id}/toggle`, {
  method: 'POST',
  body: { context: { url: `http://127.0.0.1:${TARGET_PORT}/api/local`, method: 'GET' } },
});
const afterToggle = (await json(`${BASE}/api/mock-rules`)).data.list;
const relatedEnabled2 = afterToggle.filter((item) => item.enabled && item.match.urlPattern.includes('api/local'));
check('toggle 启用时自动停用同请求其他规则', relatedEnabled2.length === 1 && relatedEnabled2[0].id === rule.data.id);

await json(`${BASE}/api/mock-rules/${rule.data.id}/toggle`, { method: 'POST', body: {} });
const stopMock = await fetch(`${BASE}${PATHS.relay}`, { method: 'GET', headers: relayHeaders(manual.data, envelope1) });
check('停止后再次请求不再带 MOCK 头', stopMock.headers.get(HEADERS.mocked) === null);

// 7. 设备批量管理
const devices = await json(`${BASE}/api/devices`);
check('设备列表包含 2 台', devices.data.total === 2);
await json(`${BASE}/api/devices/batch-delete`, { method: 'POST', body: { ids: [qr.data.deviceId] } });
const afterDelete = await json(`${BASE}/api/devices`);
check('批量删除生效', afterDelete.data.total === 1);
await json(`${BASE}/api/devices/clear`, { method: 'POST' });
check('一键清空设备', (await json(`${BASE}/api/devices`)).data.total === 0);

await server.close();
target.close();
fs.rmSync(dataDir, { recursive: true, force: true });

console.log('\n✅ 冒烟测试全部通过：');
for (const name of results) console.log(`  - ${name}`);
