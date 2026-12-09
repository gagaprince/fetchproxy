import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../packages/server/src/server.js';
import { createProxyEngine, IDENTITY_KEY, pickHeader, appendQuery } from '../packages/core/src/index.js';
import { base64UrlEncode, base64UrlDecode, encodeEnvelope, decodeEnvelope, buildRelayPath, HEADERS } from '../packages/shared/src/index.js';
import FetchToolsWebpackPlugin from '../packages/plugin-webpack/src/index.cjs';

const PORT = 8322;
const TARGET_PORT = 9192;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-tools-sdk-smoke-'));
const results = [];
const check = (name, condition) => {
  assert.ok(condition, name);
  results.push(name);
};

// 0. 转发路径构造：/proxy/<host><path>?<query>，端上 network 可直接辨认目标
check('buildRelayPath 拼接 host/path/query',
  buildRelayPath('https://api.example.com:8443/v1/orders?page=2') === '/proxy/api.example.com:8443/v1/orders?page=2');
check('buildRelayPath 根路径补 /',
  buildRelayPath('http://a.example.com') === '/proxy/a.example.com/');
check('buildRelayPath 不二次编码已编码字符，仅转义非 ASCII',
  buildRelayPath('http://a.example.com/s/%E4%B8%AD?k=%E4%B8%AD') === '/proxy/a.example.com/s/%E4%B8%AD?k=%E4%B8%AD'
  && buildRelayPath('http://a.example.com/s/中文') === '/proxy/a.example.com/s/%E4%B8%AD%E6%96%87');

let lastTargetHeaders = null;
const target = http.createServer((req, res) => {
  lastTargetHeaders = req.headers;
  if (req.url.startsWith('/api/local')) {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, from: 'real-target', query: req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '' }));
    return;
  }
  res.statusCode = 404;
  res.end('not found');
});
await new Promise((resolve) => target.listen(TARGET_PORT, '127.0.0.1', resolve));
const server = await createServer({ port: PORT, host: '127.0.0.1', dataDir, logLevel: 'silent' });

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    map,
  };
}

function createEngine(storage, config = {}) {
  return createProxyEngine({
    config: { app: { name: 'sdk-smoke', platform: 'weapp' }, ...config },
    sdk: { name: 'sdk-smoke', version: '0.1.0' },
    storage,
    jsonRequest: async ({ url, method, headers, body }) => {
      const response = await fetch(url, { method, headers, body });
      return {
        statusCode: response.status,
        getHeader: (name) => response.headers.get(name),
        body: await response.json().catch(() => null),
      };
    },
    rawRequest: async (relay) => {
      const response = await fetch(relay.url, {
        method: relay.method,
        headers: relay.headers,
        body: relay.body,
      });
      return {
        statusCode: response.status,
        getHeader: (name) => response.headers.get(name),
        raw: response,
      };
    },
    fingerprint: () => ({ os: 'node', deviceModel: 'ci' }),
    clientInfo: () => ({ platform: 'weapp', page: 'pages/index' }),
  });
}

// 1. 纯 base64 实现支持中文 / emoji 往返，不依赖 btoa / TextEncoder
const unicode = '抓包平台-FetchTools-😀-émoji';
check('base64url 中文与 emoji 往返一致', base64UrlDecode(base64UrlEncode(unicode)) === unicode);
const envelopeRoundtrip = JSON.parse(Buffer.from(encodeEnvelope({ rid: 'r1', method: 'GET', url: 'http://x/抓包' }).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
check('信封编码可被标准 base64 解码', envelopeRoundtrip.url === 'http://x/抓包' && envelopeRoundtrip.v === 1);
check('pickHeader 大小写不敏感', pickHeader({ 'Content-Type': 'application/json' }, 'content-type') === 'application/json');
check('appendQuery 拼接并编码参数', appendQuery('http://x/a', { q: '1 2', z: null }).includes('q=1%202'));

// 2. 引擎注册：手动注册 → pending，dispatch 走兜底
const storage = memoryStorage();
const engine = createEngine(storage, { platform: BASE });
const identity = await engine.connect();
check('手动注册状态为 pending', identity.status === 'pending' && engine.getState().status === 'pending');
const fallbackMarker = { via: 'fallback' };
const blocked = await engine.dispatch(
  { method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/api/local` },
  async () => fallbackMarker,
);
check('pending 设备 dispatch 自动兜底', blocked === fallbackMarker);

// 3. 审批后 dispatch 透传真实响应，引擎状态自动转 active
await fetch(`${BASE}/api/devices/${identity.deviceId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ status: 'active' }),
});
const relayResponse = await engine.dispatch(
  { method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/api/local` },
  async () => fallbackMarker,
);
check('active 设备 dispatch 返回真实响应', relayResponse.status === 200 && (await relayResponse.json()).from === 'real-target');
check('成功透传后引擎状态同步为 active', engine.getState().status === 'active');

// 4. include 规则不匹配时不抓包
engine.setRules('include', ['**/never-match/**']);
const skipped = await engine.dispatch(
  { method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/api/local` },
  async () => fallbackMarker,
);
check('include 不匹配走兜底', skipped === fallbackMarker);
engine.setRules('include', []);

// 5. 平台不可达时 dispatch 失败自动兜底并计数
const deadStorage = memoryStorage();
deadStorage.setItem(IDENTITY_KEY, JSON.stringify({
  platform: 'http://127.0.0.1:1',
  deviceId: identity.deviceId,
  deviceToken: identity.deviceToken,
  status: 'active',
}));
const deadEngine = createEngine(deadStorage, { platform: 'http://127.0.0.1:1' });
const deadResult = await deadEngine.dispatch(
  { method: 'GET', url: `http://127.0.0.1:${TARGET_PORT}/api/local` },
  async () => fallbackMarker,
);
check('平台不可达自动兜底', deadResult === fallbackMarker);
check('兜底次数累加', deadEngine.getState().failoverCount === 1);

// 6. 回调式 hook（wx.request / uni.request 风格）
function callbackNative(options) {
  fetch(options.url, {
    method: options.method,
    headers: options.header,
    body: typeof options.data === 'string' ? options.data : undefined,
  })
    .then(async (response) => options.success({
      statusCode: response.status,
      header: Object.fromEntries(response.headers.entries()),
      data: await response.json().catch(() => null),
    }))
    .catch((error) => options.fail({ errMsg: String(error) }));
  return { abort() {} };
}
const hookedCallback = engine.createCallbackHook(callbackNative);
const callbackOutcome = await new Promise((resolve, reject) => {
  const outcome = {};
  hookedCallback({
    url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
    method: 'GET',
    success: (res) => { outcome.success = res; },
    fail: reject,
    complete: (res) => { outcome.complete = res; resolve(outcome); },
  });
});
check('回调式 hook success/complete 均收到真实响应',
  callbackOutcome.success.data.from === 'real-target' && callbackOutcome.complete.data.from === 'real-target');

// 6.1 回调式 hook：平台返回错误头时自动重新发起原始请求
const pendingStorage = memoryStorage();
const pendingIdentity = await (await fetch(`${BASE}/api/devices/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ clientId: `ci-${Date.now()}`, app: { name: 'sdk-smoke', platform: 'weapp' }, fingerprint: {} }),
})).json();
pendingStorage.setItem(IDENTITY_KEY, JSON.stringify({
  platform: BASE,
  deviceId: pendingIdentity.deviceId,
  deviceToken: pendingIdentity.deviceToken,
  status: 'pending',
}));
const pendingEngine = createEngine(pendingStorage);
let nativeCalls = 0;
const fallbackNative = (options) => {
  nativeCalls += 1;
  if (options.url.includes('/proxy/')) return callbackNative(options);
  setImmediate(() => options.success({ statusCode: 200, header: {}, data: { via: 'direct-fallback' } }));
  return { abort() {} };
};
const pendingHooked = pendingEngine.createCallbackHook(fallbackNative);
const fallbackOutcome = await new Promise((resolve, reject) => {
  pendingHooked({
    url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
    method: 'GET',
    success: resolve,
    fail: reject,
  });
});
check('回调式 hook 错误头触发原始请求重发', fallbackOutcome.data.via === 'direct-fallback' && nativeCalls === 2);

// 6.2 回调式 hook：relay 网络失败时兜底重发
let failCalls = 0;
const flakyNative = (options) => {
  failCalls += 1;
  if (options.url.includes('/proxy/')) {
    setImmediate(() => options.fail({ errMsg: 'request:fail' }));
    return { abort() {} };
  }
  setImmediate(() => options.success({ statusCode: 200, header: {}, data: { via: 'direct-fallback' } }));
  return { abort() {} };
};
const flakyOutcome = await new Promise((resolve, reject) => {
  engine.createCallbackHook(flakyNative)({
    url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
    method: 'GET',
    success: resolve,
    fail: reject,
  });
});
check('回调式 hook 网络失败触发兜底', flakyOutcome.data.via === 'direct-fallback' && failCalls === 2);

// 6.3 回调式 hook：业务未显式设置 content-type 时按小程序运行时默认补 application/json
const capturedMiniOptions = [];
const captureNative = (options) => {
  capturedMiniOptions.push(options);
  setImmediate(() => options.success({ statusCode: 200, header: {}, data: { ok: 1 } }));
  return { abort() {} };
};
const captureHook = engine.createCallbackHook(captureNative);
await new Promise((resolve) => {
  captureHook({
    url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
    method: 'POST',
    header: { 'X-Trace-Id': 't1', userId: 21236 },
    data: { pageNum: 1 },
    success: resolve,
  });
});
const postMiniRelay = capturedMiniOptions.find((item) => item.url.includes('/proxy/'));
const postMiniEnvelope = decodeEnvelope(postMiniRelay.header[HEADERS.envelope]);
check('小程序 hook 缺省 content-type 自动补 application/json 进信封',
  postMiniEnvelope.headers['content-type'] === 'application/json');
check('relay 外层头同步携带 content-type',
  postMiniRelay.header['content-type'] === 'application/json');

await new Promise((resolve) => {
  captureHook({ url: `http://127.0.0.1:${TARGET_PORT}/api/local`, method: 'GET', success: resolve });
});
const getMiniRelay = capturedMiniOptions.filter((item) => item.url.includes('/proxy/')).pop();
const getMiniEnvelope = decodeEnvelope(getMiniRelay.header[HEADERS.envelope]);
check('无 body 的 GET 请求不强制补 content-type',
  getMiniEnvelope.headers['content-type'] === undefined);

// 6.4 转发头以 relay 实际收到的头为准：信封独有头不转发，实际独有头转发，协议头/上下文头剔除
const fallbackEnvelope = encodeEnvelope({
  rid: 'smoke-fallback-1',
  deviceId: identity.deviceId,
  method: 'POST',
  url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
  headers: { 'X-Trace-Id': 't9', 'x-envelope-only': 'from-envelope', userId: 21236 },
  bodyMeta: { type: 'binary', truncated: false, fields: [] },
  client: { sdk: 'sdk-uniapp', ts: Date.now() },
  tags: {},
});
const fallbackResponse = await fetch(`${BASE}/proxy/127.0.0.1:${TARGET_PORT}/api/local`, {
  method: 'POST',
  headers: {
    [HEADERS.version]: '1',
    [HEADERS.deviceId]: identity.deviceId,
    [HEADERS.deviceToken]: identity.deviceToken,
    [HEADERS.requestId]: 'smoke-fallback-1',
    [HEADERS.envelope]: fallbackEnvelope,
    'content-type': 'application/json',
    'user-agent': 'mini-runtime-ua/1.0',
    referer: 'http://127.0.0.1:13709/',
    'x-runtime-only': 'from-wire',
    userid: '21236',
    source: '2',
  },
  body: JSON.stringify({ a: 1 }),
});
check('以实际头为准转发成功', fallbackResponse.status === 200);
check('实际收到的 content-type 与 user-agent 原样透传',
  lastTargetHeaders['content-type'] === 'application/json'
  && lastTargetHeaders['user-agent'] === 'mini-runtime-ua/1.0');
check('信封没有但 relay 实际携带的头会转发',
  lastTargetHeaders['x-runtime-only'] === 'from-wire');
check('信封独有但 relay 实际未发出的头不转发',
  lastTargetHeaders['x-envelope-only'] === undefined);
check('字符串数字头透传且不报错',
  lastTargetHeaders['userid'] === '21236' && lastTargetHeaders['source'] === '2');
check('referer 上下文头不转发', lastTargetHeaders['referer'] === undefined);
check('x-fp 协议头不会泄露给目标服务',
  Object.keys(lastTargetHeaders).every((name) => !name.startsWith('x-fp-')));

// 看板落库的请求头与目标服务实际收到的一致（所见即所收）
const storedSession = await (await fetch(`${BASE}/api/sessions/smoke-fallback-1`)).json();
check('看板会话请求头以实际收到的头为准',
  storedSession.requestHeaders['content-type'] === 'application/json'
  && storedSession.requestHeaders['x-runtime-only'] === 'from-wire'
  && storedSession.requestHeaders['x-envelope-only'] === undefined
  && storedSession.requestHeaders.referer === undefined
  && Object.keys(storedSession.requestHeaders).every((name) => !name.startsWith('x-fp-')));

// 7. Promise 式 hook（Taro 风格）
function promiseNative(options) {
  return fetch(options.url, {
    method: options.method,
    headers: options.header,
    body: typeof options.data === 'string' ? options.data : undefined,
  }).then(async (response) => ({
    statusCode: response.status,
    header: Object.fromEntries(response.headers.entries()),
    data: await response.json().catch(() => null),
  }));
}
const promiseResult = await engine.createPromiseHook(promiseNative)({
  url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
  method: 'GET',
});
check('Promise 式 hook 透传成功', promiseResult.data.from === 'real-target');

// 7.1 Promise 式 hook 失败兜底
const promiseFlaky = (options) => {
  if (options.url.includes('/proxy/')) return Promise.reject(new Error('network down'));
  return promiseNative(options);
};
const promiseFallback = await engine.createPromiseHook(promiseFlaky)({
  url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
  method: 'GET',
});
check('Promise 式 hook 失败自动兜底', promiseFallback.data.from === 'real-target');

// 7.2 GET 请求的 data 对象合并进 URL 查询串
const withQuery = await engine.createPromiseHook(promiseNative)({
  url: `http://127.0.0.1:${TARGET_PORT}/api/local`,
  method: 'GET',
  data: { page: 2, size: 10 },
});
check('GET data 合并为查询参数', withQuery.data.query.includes('page=2') && withQuery.data.query.includes('size=10'));

// 8. webpack 插件：开发模式注入虚拟入口并挂 loader，生产模式零残留
const factoryTaps = {};
const entryCalls = [];
const fakeWebpack = {
  EntryPlugin: class FakeEntryPlugin {
    constructor(context, request, options) { entryCalls.push({ context, request, options }); }
    apply() {}
  },
};
const compiler = {
  options: { mode: 'development', context: '/project' },
  webpack: fakeWebpack,
  hooks: {
    normalModuleFactory: {
      tap: (_name, fn) => {
        factoryTaps.nmf = fn;
      },
    },
  },
};
const plugin = new FetchToolsWebpackPlugin({ platform: BASE, app: { name: 'wp', platform: 'web' } });
plugin.apply(compiler);
const factory = {
  hooks: {
    beforeResolve: { tap: (_name, fn) => { factoryTaps.beforeResolve = fn; } },
    afterResolve: { tap: (_name, fn) => { factoryTaps.afterResolve = fn; } },
  },
};
factoryTaps.nmf(factory);
const resolveData = { request: '@fetch-tools/fetchproxy-virtual-entry' };
factoryTaps.beforeResolve(resolveData);
check('webpack 虚拟请求重写到占位文件', resolveData.request.endsWith('virtual-entry.js'));
const afterData = { createData: { resource: resolveData.request, loaders: [] } };
factoryTaps.afterResolve(afterData);
check('webpack 虚拟入口挂载注入 loader', afterData.createData.loaders[0].loader.endsWith('loader.cjs')
  && afterData.createData.loaders[0].options.config.platform === BASE);
check('webpack 插件注册了独立入口', entryCalls[0].request === '@fetch-tools/fetchproxy-virtual-entry' && entryCalls[0].options.name === 'fetch-tools-init');

const prodTaps = {};
const prodCompiler = {
  options: { mode: 'production', context: '/project' },
  webpack: fakeWebpack,
  hooks: { normalModuleFactory: { tap: (_name, fn) => { prodTaps.fn = fn; } } },
};
new FetchToolsWebpackPlugin({ platform: BASE }).apply(prodCompiler);
check('生产模式 webpack 插件零注入', prodTaps.fn === undefined && entryCalls.length === 1);

// 8.1 loader 产出的源码包含 SDK 初始化
const loaderPath = '../packages/plugin-webpack/src/loader.cjs';
const loader = (await import(`${loaderPath}?t=${Date.now()}`)).default;
const source = loader.call({ getOptions: () => ({ config: { platform: BASE } }) });
check('loader 生成 SDK 初始化代码', source.includes('createFetchTools') && source.includes('fp.install()') && source.includes(BASE));

await server.close();
target.close();
fs.rmSync(dataDir, { recursive: true, force: true });

console.log('\n✅ SDK 冒烟测试全部通过：');
for (const name of results) console.log(`  - ${name}`);
