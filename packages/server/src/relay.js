import dns from 'node:dns';
import net from 'node:net';
import {
  HEADERS,
  ERROR_CODES,
  decodeEnvelope,
  lowerHeaderMap,
  isHopByHop,
  detectBodyType,
  randomId,
} from '@fetch-tools/fetchproxy-shared';
import { maskStoredBody } from './mask.js';
import { httpRequest } from './http-client.js';

function platformError(code, message, requestId, deviceId) {
  const error = new Error(message);
  error.code = code;
  error.requestId = requestId;
  error.deviceId = deviceId;
  return error;
}

function buildStoredBody(buffer, contentType, maxBodySize) {
  const size = buffer?.length ?? 0;
  const type = detectBodyType(contentType, size > 0);
  if (type === 'none') return { type: 'none', truncated: false };
  const truncated = size > maxBodySize;
  const slice = truncated ? buffer.subarray(0, maxBodySize) : buffer;
  if (type === 'binary' || type === 'multipart') {
    return { type, truncated, base64: slice.toString('base64'), size };
  }
  return { type, truncated, text: slice.toString('utf8'), size };
}

async function assertTargetAllowed(urlString, config) {
  const url = new URL(urlString);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw platformError(ERROR_CODES.TARGET_BLOCKED, `unsupported protocol: ${url.protocol}`);
  }
  const { defaults } = config;
  const host = url.hostname;
  const inList = (list) => list.some((pattern) => {
    const regex = pattern.replace(/\./g, '\\.').replace(/\*/g, '[^.]*');
    return new RegExp(`^${regex}$`).test(host);
  });
  if (defaults.targetBlocklist.length && inList(defaults.targetBlocklist)) {
    throw platformError(ERROR_CODES.TARGET_BLOCKED, `host blocked: ${host}`);
  }
  if (defaults.targetAllowlist.length && !inList(defaults.targetAllowlist)) {
    throw platformError(ERROR_CODES.TARGET_BLOCKED, `host not in allowlist: ${host}`);
  }
  if (net.isIP(host)) {
    assertPublicIp(host);
    return;
  }
  const { address } = await dns.promises.lookup(host);
  assertPublicIp(address);
}

function assertPublicIp(ip) {
  if (ip === '169.254.169.254' || ip.startsWith('169.254.')) {
    throw platformError(ERROR_CODES.TARGET_BLOCKED, `blocked link-local address: ${ip}`);
  }
  // 开发/测试环境的真实目标经常是内网 IP，默认仅封禁云元数据链路本地地址；
  // 需要严格模式时在配置里开启 targetAllowlist 白名单。
}

// 转发头一律以 relay 实际收到的头为准：业务请求与 relay 请求经过同一个小程序 / 浏览器运行时
// 网络层，运行时对 header 的自动补全（content-type、user-agent 等）、保留头禁止项、大小写
// 规范化处理结果，与业务直连目标服务时完全一致。信封头只承载 URL / method / bodyMeta 等元信息，
// 不再作为转发权威——业务设了但被运行时拒绝的头（如小程序 Referer）直连同样发不出去。
const FP_HEADER_PREFIX = 'x-fp-';
// 这些头描述的是「端 → 平台」这段连接，转发给真实目标会语义错误：
// referer 在小程序 relay 链路里是开发者工具 / 容器页面地址，与直连目标时的来源页不同；
// cookie 属于平台域，目标域 cookie 运行时根本不会带到 relay 请求上
const CONTEXT_ONLY_HEADERS = new Set(['referer', 'cookie', 'cookie2']);

function forwardHeaders(incomingHeaders = {}) {
  const headers = lowerHeaderMap(incomingHeaders);
  for (const name of Object.keys(headers)) {
    if (name.startsWith(FP_HEADER_PREFIX)
      || isHopByHop(name)
      || CONTEXT_ONLY_HEADERS.has(name)) {
      delete headers[name];
    }
  }
  return headers;
}

function sanitizeResponseHeaders(headers) {
  for (const name of [
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'cache-control',
    'expires',
    'etag',
    'age',
    'last-modified',
    'pragma',
  ]) {
    delete headers[name];
  }
  return headers;
}

export function createRelayHandler(deps) {
  const { persistentStore, sessionStore, mockEngine, hub, config } = deps;

  return async function relayHandler(request, reply) {
    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }
    const requestId = request.headers[HEADERS.requestId] || randomId('req');
    const deviceId = request.headers[HEADERS.deviceId];
    const deviceToken = request.headers[HEADERS.deviceToken];
    const serverRecvAt = Date.now();

    const fail = (error) => {
      const session = sessionStore.get(requestId);
      if (session) {
        sessionStore.update(requestId, {
          status: null,
          errorCode: error.code,
          errorMessage: error.message,
          timing: { ...session.timing, durationMs: Date.now() - serverRecvAt },
        });
        hub.broadcast('session.error', { id: requestId, deviceId, errorCode: error.code });
      }
      reply.header(HEADERS.errorCode, error.code);
      reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, requestId, deviceId },
      });
    };

    try {
      const version = Number(request.headers[HEADERS.version]);
      if (version !== 1) {
        const error = platformError(ERROR_CODES.VERSION_UNSUPPORTED, `unsupported proto version: ${version}`, requestId, deviceId);
        error.statusCode = 426;
        return fail(error);
      }
      const device = persistentStore.getDevice(deviceId);
      if (!device || device.deviceToken !== deviceToken) {
        const error = platformError(ERROR_CODES.DEVICE_TOKEN_INVALID, 'device token invalid', requestId, deviceId);
        error.statusCode = 401;
        return fail(error);
      }
      if (device.status === 'pending') {
        const error = platformError(ERROR_CODES.DEVICE_PENDING, 'device pending approval', requestId, deviceId);
        error.statusCode = 403;
        return fail(error);
      }
      if (device.status === 'disabled') {
        const error = platformError(ERROR_CODES.DEVICE_DISABLED, 'device disabled', requestId, deviceId);
        error.statusCode = 403;
        return fail(error);
      }

      let envelope;
      try {
        envelope = decodeEnvelope(request.headers[HEADERS.envelope]);
      } catch {
        const error = platformError(ERROR_CODES.ENVELOPE_INVALID, 'envelope decode failed', requestId, deviceId);
        error.statusCode = 400;
        return fail(error);
      }

      const targetUrl = new URL(envelope.url);
      let requestBuffer = request.body;
      if (!Buffer.isBuffer(requestBuffer)) {
        requestBuffer = Buffer.from(requestBuffer === undefined ? '' : JSON.stringify(requestBuffer));
      }
      const forwardedRequestHeaders = forwardHeaders(request.headers);
      const requestContentType = forwardedRequestHeaders['content-type'] ?? '';
      const maxBodySize = config.session.maxBodySize;
      const requestBody = buildStoredBody(requestBuffer, String(requestContentType), maxBodySize);

      const session = {
        id: requestId,
        deviceId,
        deviceName: device.name,
        method: envelope.method.toUpperCase(),
        url: envelope.url,
        host: targetUrl.hostname,
        path: targetUrl.pathname,
        query: Object.fromEntries(targetUrl.searchParams),
        requestHeaders: forwardedRequestHeaders,
        requestBody: maskStoredBody(requestBody, config.maskRules),
        requestSize: requestBuffer.length,
        status: null,
        responseHeaders: {},
        responseBody: { type: 'none', truncated: false },
        responseSize: 0,
        mocked: false,
        redirectChain: [],
        client: envelope.client ?? {},
        tags: envelope.tags ?? {},
        timing: { clientTs: envelope.client?.ts ?? serverRecvAt, serverRecvAt, targetStartAt: 0, targetEndAt: 0, durationMs: 0, ttfbMs: 0 },
        createdAt: serverRecvAt,
        updatedAt: serverRecvAt,
      };
      sessionStore.create(session);
      hub.broadcast('session.created', {
        id: requestId, deviceId, deviceName: device.name, method: session.method,
        host: session.host, path: session.path, createdAt: serverRecvAt,
      });
      persistentStore.updateDevice(deviceId, { lastSeenAt: Date.now() });

      const mockRule = mockEngine.match(device, envelope);
      if (mockRule) {
        await new Promise((resolve) => setTimeout(resolve, mockRule.response.delayMs ?? 0));
        mockEngine.recordHit(mockRule);
        const mockHeaders = sanitizeResponseHeaders(
          lowerHeaderMap(mockRule.response.headers ?? { 'content-type': 'application/json' }),
        );
        reply.code(mockRule.response.status ?? 200);
        for (const [name, value] of Object.entries(mockHeaders)) reply.header(name, value);
        reply.header('cache-control', 'no-store');
        reply.header(HEADERS.requestId, requestId);
        reply.header(HEADERS.deviceId, deviceId);
        reply.header(HEADERS.mocked, 'true');
        const bodyString = mockRule.response.body ?? '';
        const responseBody = buildStoredBody(Buffer.from(bodyString), mockHeaders['content-type'] ?? '', maxBodySize);
        sessionStore.update(requestId, {
          status: mockRule.response.status ?? 200,
          responseHeaders: mockHeaders,
          responseBody,
          responseSize: Buffer.byteLength(bodyString),
          mocked: true,
          mockRuleId: mockRule.id,
          timing: { ...session.timing, targetStartAt: serverRecvAt, targetEndAt: Date.now(), durationMs: Date.now() - serverRecvAt, ttfbMs: 0 },
        });
        hub.broadcast('session.updated', { id: requestId, deviceId, status: session.status, mocked: true, durationMs: Date.now() - serverRecvAt });
        return reply.send(bodyString);
      }

      await assertTargetAllowed(envelope.url, config);
      const targetStartAt = Date.now();
      let targetResponse;
      try {
        targetResponse = await httpRequest(envelope.url, {
          method: envelope.method,
          headers: forwardedRequestHeaders,
          body: requestBuffer.length ? requestBuffer : undefined,
          timeoutMs: config.defaults.timeoutMs,
        });
      } catch (error) {
        const code = error.name === 'FetchToolsTimeout' || /timeout/i.test(error.message)
          ? ERROR_CODES.TARGET_TIMEOUT
          : ERROR_CODES.TARGET_UNREACHABLE;
        const wrapped = platformError(code, error.message, requestId, deviceId);
        wrapped.statusCode = code === ERROR_CODES.TARGET_TIMEOUT ? 504 : 502;
        return fail(wrapped);
      }
      const targetEndAt = Date.now();

      const responseBuffer = targetResponse.body;
      const responseHeaders = {};
      for (const [name, value] of Object.entries(targetResponse.headers)) {
        if (!isHopByHop(name)) responseHeaders[name] = value;
      }
      sanitizeResponseHeaders(responseHeaders);
      const responseBody = buildStoredBody(responseBuffer, responseHeaders['content-type'] ?? '', maxBodySize);

      reply.code(targetResponse.status);
      for (const [name, value] of Object.entries(responseHeaders)) reply.header(name, value);
      reply.header('cache-control', 'no-store');
      reply.header(HEADERS.requestId, requestId);
      reply.header(HEADERS.deviceId, deviceId);
      reply.header(HEADERS.durationMs, String(targetEndAt - targetStartAt));

      sessionStore.update(requestId, {
        status: targetResponse.status,
        responseHeaders,
        responseBody: maskStoredBody(responseBody, config.maskRules),
        responseSize: responseBuffer.length,
        timing: {
          ...session.timing,
          targetStartAt,
          targetEndAt,
          ttfbMs: targetStartAt - serverRecvAt,
          durationMs: targetEndAt - serverRecvAt,
        },
      });
      hub.broadcast('session.updated', {
        id: requestId, deviceId, status: targetResponse.status, mocked: false,
        durationMs: targetEndAt - serverRecvAt, responseSize: responseBuffer.length,
      });
      return reply.send(responseBuffer);
    } catch (error) {
      const wrapped = platformError(ERROR_CODES.CAP_INTERNAL, error.message, requestId, deviceId);
      wrapped.statusCode = 500;
      return fail(wrapped);
    }
  };
}
