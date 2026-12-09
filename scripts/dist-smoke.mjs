import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeEnvelope, uuid, HEADERS, buildRelayPath } from '../packages/shared/dist/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const port = 8422;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-tools-dist-'));

const server = spawn(process.execPath, [
  path.join(root, 'packages/server/bin/fetch-tools.js'),
  'start', '--port', String(port), '--host', '127.0.0.1', '--data-dir', dataDir,
], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });

for (let i = 0; i < 50; i += 1) {
  try {
    const probe = await fetch(`${base}/capture/health`);
    if (probe.ok) break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

try {
  await runChecks();
} finally {
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

async function runChecks() {
const j = async (url, opt = {}) => fetch(url, {
  headers: { 'content-type': 'application/json', ...(opt.headers || {}) },
  ...opt,
  body: opt.body ? JSON.stringify(opt.body) : undefined,
});

const health = await (await fetch(`${base}/capture/health`)).json();
console.log('health:', JSON.stringify(health));

const reg = await (await j(`${base}/api/devices/register`, {
  method: 'POST',
  body: { clientId: uuid(), app: { name: 'dist-check', platform: 'node' }, fingerprint: {} },
})).json();
await j(`${base}/api/devices/${reg.deviceId}`, { method: 'PATCH', body: { status: 'active' } });

let lastTargetHeaders = null;
const target = http.createServer((req, res) => {
  lastTargetHeaders = req.headers;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, via: 'dist', path: req.url }));
});
await new Promise((resolve) => target.listen(9199, '127.0.0.1', resolve));

const envelope = {
  rid: uuid(), deviceId: reg.deviceId, method: 'GET',
  url: 'http://127.0.0.1:9199/dist-target?x=1', headers: {},
  bodyMeta: { type: 'none' }, client: { sdk: 'dist-smoke', ts: Date.now() }, tags: {},
};
const relayUrl = base + buildRelayPath(envelope.url);
console.log('relay url:', relayUrl);
const response = await fetch(relayUrl, {
  headers: {
    [HEADERS.version]: '1',
    [HEADERS.deviceId]: reg.deviceId,
    [HEADERS.deviceToken]: reg.deviceToken,
    [HEADERS.requestId]: envelope.rid,
    [HEADERS.envelope]: encodeEnvelope(envelope),
  },
});
const data = await response.json();

if (response.status !== 200 || data.via !== 'dist' || data.path !== '/dist-target?x=1') {
  console.error('dist e2e FAILED', response.status, data);
  process.exit(1);
}
console.log('dist e2e OK');

// 转发头以 relay 实际收到的头为准：信封独有头不转发，实际独有头转发，协议头/上下文头剔除
const fallbackEnvelope = {
  rid: uuid(), deviceId: reg.deviceId, method: 'POST',
  url: 'http://127.0.0.1:9199/dist-target',
  headers: { 'X-Trace-Id': 't9', 'x-envelope-only': 'from-envelope' },
  bodyMeta: { type: 'binary', truncated: false, fields: [] },
  client: { sdk: 'sdk-uniapp', ts: Date.now() }, tags: {},
};
const fallbackResponse = await fetch(base + buildRelayPath(fallbackEnvelope.url), {
  method: 'POST',
  headers: {
    [HEADERS.version]: '1',
    [HEADERS.deviceId]: reg.deviceId,
    [HEADERS.deviceToken]: reg.deviceToken,
    [HEADERS.requestId]: fallbackEnvelope.rid,
    [HEADERS.envelope]: encodeEnvelope(fallbackEnvelope),
    'content-type': 'application/json',
    'user-agent': 'mini-runtime-ua/1.0',
    referer: 'http://127.0.0.1:13709/',
    'x-runtime-only': 'from-wire',
    userid: '21236',
    source: '2',
  },
  body: JSON.stringify({ a: 1 }),
});
const fallbackOk = fallbackResponse.status === 200
  && lastTargetHeaders['content-type'] === 'application/json'
  && lastTargetHeaders['user-agent'] === 'mini-runtime-ua/1.0'
  && lastTargetHeaders['x-runtime-only'] === 'from-wire'
  && lastTargetHeaders['x-envelope-only'] === undefined
  && lastTargetHeaders['referer'] === undefined
  && lastTargetHeaders['userid'] === '21236'
  && lastTargetHeaders['source'] === '2'
  && Object.keys(lastTargetHeaders).every((name) => !name.startsWith('x-fp-'));
if (!fallbackOk) {
  console.error('dist header fallback FAILED', fallbackResponse.status, lastTargetHeaders);
  process.exit(1);
}
console.log('dist header fallback OK');
target.close();
}
