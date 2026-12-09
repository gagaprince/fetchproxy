import {
  HEADERS,
  PATHS,
  buildRelayPath,
  uuid,
  encodeEnvelope,
  globMatch,
  detectBodyType,
} from '@fetch-tools/fetchproxy-shared';

export const IDENTITY_KEY = 'fetch-tools:identity';
export const CLIENT_KEY = 'fetch-tools:clientId';

export function pickHeader(headers, name) {
  if (!headers) return undefined;
  if (headers[name] !== undefined) return headers[name];
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

export function appendQuery(url, params) {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => {
      const normalized = typeof value === 'object' ? JSON.stringify(value) : String(value);
      return `${encodeURIComponent(key)}=${encodeURIComponent(normalized)}`;
    })
    .join('&');
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

export function createProxyEngine(options = {}) {
  const {
    config: inputConfig = {},
    sdk = { name: 'sdk-core', version: '0.1.0' },
    storage,
    jsonRequest,
    fingerprint = () => ({}),
    clientInfo = () => ({}),
    heartbeatInterval = 60_000,
  } = options;

  if (!storage || typeof storage.getItem !== 'function') {
    throw new Error('createProxyEngine: options.storage { getItem, setItem, removeItem } 必填');
  }
  if (typeof jsonRequest !== 'function') {
    throw new Error('createProxyEngine: options.jsonRequest 必填');
  }

  const config = {
    enabled: true,
    failover: 'direct',
    include: [],
    exclude: [],
    tags: {},
    ...inputConfig,
  };

  const initialIdentity = loadIdentity();
  const state = {
    identity: initialIdentity,
    status: initialIdentity?.status ?? 'idle',
    failoverCount: 0,
    enabled: config.enabled,
    include: [...config.include],
    exclude: [...config.exclude],
  };
  const listeners = new Set();
  let heartbeatTimer = null;

  function loadIdentity() {
    try {
      return JSON.parse(storage.getItem(IDENTITY_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  function saveIdentity(identity) {
    storage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  }

  function clearIdentity() {
    storage.removeItem(IDENTITY_KEY);
  }

  function getClientId() {
    let clientId = storage.getItem(CLIENT_KEY);
    if (!clientId) {
      clientId = uuid();
      storage.setItem(CLIENT_KEY, clientId);
    }
    return clientId;
  }

  function emit() {
    const snapshot = getState();
    listeners.forEach((listener) => listener(snapshot));
  }

  function getState() {
    return {
      ...state,
      ...(state.identity ?? {}),
      platform: state.identity?.platform ?? config.platform ?? '',
      enabled: state.enabled,
      include: state.include,
      exclude: state.exclude,
    };
  }

  function onStateChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  async function connect(platform = config.platform, code = config.registerCode) {
    const target = normalizePlatform(platform);
    if (!target) throw new Error('platform address required');
    state.status = 'registering';
    emit();
    let response;
    try {
      response = await jsonRequest({
        url: `${target}${PATHS.register}`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          clientId: getClientId(),
          app: config.app,
          fingerprint: fingerprint(),
        }),
      });
    } catch (error) {
      state.status = 'error';
      emit();
      throw error;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      state.status = 'error';
      emit();
      throw new Error(response.body?.error?.message ?? 'register failed');
    }
    state.identity = {
      platform: target,
      clientId: getClientId(),
      deviceId: response.body.deviceId,
      deviceToken: response.body.deviceToken,
      name: response.body.name,
      status: response.body.status,
      registeredAt: Date.now(),
    };
    state.status = response.body.status;
    saveIdentity(state.identity);
    startHeartbeat();
    emit();
    return response.body;
  }

  async function reregister() {
    clearIdentity();
    const platform = state.identity?.platform ?? config.platform;
    state.identity = null;
    await connect(platform, config.registerCode);
  }

  function startHeartbeat() {
    stopHeartbeat();
    const beat = async () => {
      if (!state.identity) return;
      try {
        const response = await jsonRequest({
          url: `${state.identity.platform}${PATHS.heartbeat}`,
          method: 'POST',
          headers: {
            [HEADERS.deviceId]: state.identity.deviceId,
            [HEADERS.deviceToken]: state.identity.deviceToken,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ fingerprint: fingerprint() }),
        });
        if (response.statusCode === 401) {
          clearIdentity();
          state.identity = null;
          state.status = 'idle';
          stopHeartbeat();
          emit();
          return;
        }
        if (response.body?.status && response.body.status !== state.status) {
          applyStatus(response.body.status);
        }
      } catch {
        // 心跳失败不改变状态，等待下次
      }
    };
    heartbeatTimer = setInterval(beat, heartbeatInterval);
    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function applyStatus(status) {
    state.status = status;
    if (state.identity) {
      state.identity.status = status;
      saveIdentity(state.identity);
    }
    emit();
  }

  function isActive() {
    return state.enabled && state.status === 'active' && Boolean(state.identity);
  }

  // 是否尝试走平台：只看本地身份与开关，设备状态（pending/disabled）以服务端实时判定为准，
  // 平台拒绝时通过错误头回到兜底流程，避免审批后还要等一次心跳才能抓包
  function shouldIntercept(url) {
    return Boolean(state.identity) && state.enabled && canCapture(url);
  }

  function canCapture(url) {
    if (state.identity && url.startsWith(state.identity.platform)) return false;
    if (state.exclude.some((pattern) => globMatch(pattern, url))) return false;
    if (state.include.length) return state.include.some((pattern) => globMatch(pattern, url));
    return true;
  }

  function buildRelayRequest({ method, url, headers = {}, data, contentType }) {
    const upperMethod = (method || 'GET').toUpperCase();
    const resolvedContentType = contentType
      ?? pickHeader(headers, 'content-type')
      ?? '';
    const hasBody = data !== undefined && data !== null
      && !(typeof data === 'string' && data.length === 0);
    const envelope = {
      rid: uuid(),
      deviceId: state.identity.deviceId,
      method: upperMethod,
      url,
      headers,
      bodyMeta: {
        type: detectBodyType(resolvedContentType, hasBody),
        truncated: false,
        fields: [],
      },
      client: {
        sdk: sdk.name,
        sdkVersion: sdk.version,
        ...clientInfo(),
        ts: Date.now(),
      },
      tags: config.tags,
    };
    const relayHeaders = {
      [HEADERS.version]: '1',
      [HEADERS.deviceId]: state.identity.deviceId,
      [HEADERS.deviceToken]: state.identity.deviceToken,
      [HEADERS.requestId]: envelope.rid,
      [HEADERS.envelope]: encodeEnvelope(envelope),
    };
    if (resolvedContentType) relayHeaders['content-type'] = resolvedContentType;
    return {
      url: `${state.identity.platform}${buildRelayPath(url)}`,
      method: upperMethod,
      headers: relayHeaders,
      body: hasBody ? data : undefined,
      envelope,
    };
  }

  async function dispatch(request, fallback) {
    if (!shouldIntercept(request.url)) return fallback();
    try {
      const relay = buildRelayRequest(request);
      const result = await options.rawRequest(relay);
      const errorCode = result.getHeader?.(HEADERS.errorCode);
      if (errorCode) {
        notifyPlatformError(errorCode);
        return fallback();
      }
      if (state.status !== 'active') applyStatus('active');
      return result.raw;
    } catch (error) {
      notifyFailover();
      return fallback();
    }
  }

  function notifyPlatformError(errorCode) {
    if (errorCode === 'DEVICE_PENDING' || errorCode === 'DEVICE_DISABLED') {
      applyStatus(errorCode === 'DEVICE_PENDING' ? 'pending' : 'disabled');
    } else {
      notifyFailover();
    }
  }

  function notifyFailover() {
    state.failoverCount += 1;
    if (state.status === 'active') state.status = 'error';
    emit();
  }

  function setEnabled(enabled) {
    state.enabled = enabled;
    emit();
  }

  function setRules(key, rules) {
    if (key !== 'include' && key !== 'exclude') return;
    state[key] = rules;
    emit();
  }

  function bootstrap() {
    if (state.identity) startHeartbeat();
    else if (config.platform) connect().catch(() => {});
  }

  function stop() {
    stopHeartbeat();
  }

  function normalizeMiniOptions(requestOptions) {
    const method = (requestOptions.method || 'GET').toUpperCase();
    const headers = { ...(requestOptions.header ?? requestOptions.headers ?? {}) };
    let url = requestOptions.url;
    let data = requestOptions.data;
    if ((method === 'GET' || method === 'HEAD') && data && typeof data === 'object') {
      url = appendQuery(url, data);
      data = undefined;
    }
    const hasBody = data !== undefined && data !== null
      && !(typeof data === 'string' && data.length === 0);
    let contentType = pickHeader(headers, 'content-type');
    // wx.request / uni.request / Taro.request 对有 body 的请求默认 content-type 为 application/json，
    // 业务未显式设置时运行时会在原生层自动补，hook 阶段同步补齐，保证信封与运行时最终行为一致
    if (!contentType && hasBody) {
      contentType = 'application/json';
      headers['content-type'] = contentType;
    }
    return { method, url, headers, data, contentType: contentType ?? '' };
  }

  // wx.request / uni.request 风格：success/fail/complete 回调，返回 RequestTask
  function createCallbackHook(nativeRequest) {
    return function hookedRequest(requestOptions) {
      const normalized = normalizeMiniOptions(requestOptions);
      if (!shouldIntercept(normalized.url)) return nativeRequest(requestOptions);
      const relay = buildRelayRequest(normalized);
      const relayOptions = {
        ...requestOptions,
        url: relay.url,
        method: relay.method,
        header: { ...(requestOptions.header ?? {}), ...relay.headers },
        data: relay.body,
        success(response) {
          const errorCode = pickHeader(response.header, HEADERS.errorCode);
          if (errorCode) {
            notifyPlatformError(errorCode);
            nativeRequest(requestOptions);
            return;
          }
          if (state.status !== 'active') applyStatus('active');
          requestOptions.success?.(response);
          requestOptions.complete?.(response);
        },
        fail(error) {
          notifyFailover();
          nativeRequest(requestOptions);
        },
        complete: undefined,
      };
      return nativeRequest(relayOptions);
    };
  }

  // Taro.request 风格：返回 Promise，同时兼容 success/fail/complete 回调
  function createPromiseHook(nativeRequest) {
    return function hookedRequest(requestOptions = {}) {
      const normalized = normalizeMiniOptions(requestOptions);
      if (!shouldIntercept(normalized.url)) return nativeRequest(requestOptions);
      const relay = buildRelayRequest(normalized);
      const { success, fail, complete, ...rest } = requestOptions;
      const relayOptions = {
        ...rest,
        url: relay.url,
        method: relay.method,
        header: { ...(requestOptions.header ?? {}), ...relay.headers },
        data: relay.body,
        success: undefined,
        fail: undefined,
        complete: undefined,
      };
      return nativeRequest(relayOptions).then(
        (response) => {
          const errorCode = pickHeader(response.header, HEADERS.errorCode);
          if (errorCode) {
            notifyPlatformError(errorCode);
            return nativeRequest(requestOptions).then((realResponse) => {
              success?.(realResponse);
              complete?.(realResponse);
              return realResponse;
            });
          }
          if (state.status !== 'active') applyStatus('active');
          success?.(response);
          complete?.(response);
          return response;
        },
        (error) => {
          notifyFailover();
          return nativeRequest(requestOptions).then(
            (realResponse) => {
              success?.(realResponse);
              complete?.(realResponse);
              return realResponse;
            },
            (realError) => {
              fail?.(realError ?? error);
              complete?.(realError ?? error);
              throw realError ?? error;
            },
          );
        },
      );
    };
  }

  return {
    connect,
    reregister,
    getState,
    onStateChange,
    isActive,
    shouldIntercept,
    canCapture,
    buildRelayRequest,
    dispatch,
    notifyPlatformError,
    notifyFailover,
    setEnabled,
    setRules,
    bootstrap,
    stop,
    startHeartbeat,
    stopHeartbeat,
    createCallbackHook,
    createPromiseHook,
  };
}

function normalizePlatform(input) {
  if (!input) return '';
  const value = String(input).trim();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) return value.replace(/\/$/, '');
  return `http://${value}`.replace(/\/$/, '');
}
