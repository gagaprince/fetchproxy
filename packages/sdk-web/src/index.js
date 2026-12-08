import {
  HEADERS,
  PATHS,
  PROTO_VERSION,
  uuid,
  encodeEnvelope,
  globMatch,
  detectBodyType,
} from '@fetchproxy/shared';
import { mountPanel, loadIdentity, saveIdentity, clearIdentity } from './panel.js';

const CLIENT_KEY = 'fetchproxy:clientId';

export function createFetchProxy(inputConfig = {}) {
  const config = {
    enabled: true,
    failover: 'direct',
    include: [],
    exclude: [],
    floatingBall: true,
    tags: {},
    ...inputConfig,
  };

  const state = {
    identity: loadIdentity(),
    status: loadIdentity()?.status ?? 'idle',
    failoverCount: 0,
    enabled: config.enabled,
    include: config.include,
    exclude: config.exclude,
  };
  const listeners = [];
  let heartbeatTimer = null;
  let installed = false;
  let originalFetch = null;
  let OriginalXHR = null;
  let panel = null;

  const emit = () => {
    const snapshot = getState();
    listeners.forEach((listener) => listener(snapshot));
  };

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

  function getClientId() {
    let clientId = localStorage.getItem(CLIENT_KEY);
    if (!clientId) {
      clientId = uuid();
      localStorage.setItem(CLIENT_KEY, clientId);
    }
    return clientId;
  }

  function fingerprint() {
    return {
      os: navigator.platform,
      deviceModel: navigator.userAgent.includes('Mobile') ? 'Mobile Browser' : 'Desktop Browser',
      userAgent: navigator.userAgent,
      screen: `${window.screen.width}x${window.screen.height}`,
    };
  }

  async function connect(platform = config.platform, code = config.registerCode) {
    if (!platform) throw new Error('platform address required');
    state.status = 'registering';
    emit();
    try {
      const response = await fetch(`${platform}${PATHS.register}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          clientId: getClientId(),
          app: config.app,
          fingerprint: fingerprint(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? 'register failed');
      state.identity = {
        platform,
        clientId: getClientId(),
        deviceId: data.deviceId,
        deviceToken: data.deviceToken,
        name: data.name,
        status: data.status,
        registeredAt: Date.now(),
      };
      state.status = data.status;
      saveIdentity(state.identity);
      startHeartbeat();
      emit();
      return data;
    } catch (error) {
      state.status = 'error';
      emit();
      throw error;
    }
  }

  async function reregister() {
    clearIdentity();
    state.identity = null;
    await connect(state.identity?.platform ?? config.platform, config.registerCode);
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    const beat = async () => {
      if (!state.identity) return;
      try {
        const response = await fetch(`${state.identity.platform}${PATHS.heartbeat}`, {
          method: 'POST',
          headers: {
            [HEADERS.deviceId]: state.identity.deviceId,
            [HEADERS.deviceToken]: state.identity.deviceToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fingerprint: fingerprint() }),
        });
        if (response.status === 401) {
          clearIdentity();
          state.identity = null;
          state.status = 'idle';
          emit();
          return;
        }
        const data = await response.json();
        if (data.status && data.status !== state.status) {
          state.status = data.status;
          state.identity.status = data.status;
          saveIdentity(state.identity);
          emit();
        }
      } catch {
        // 心跳失败不改变状态，等待下次
      }
    };
    heartbeatTimer = setInterval(beat, 60_000);
  }

  function isActive() {
    return installed && state.enabled && state.status === 'active' && Boolean(state.identity);
  }

  function shouldCapture(url) {
    if (state.identity && url.startsWith(state.identity.platform)) return false;
    if (state.exclude.some((pattern) => globMatch(pattern, url))) return false;
    if (state.include.length) return state.include.some((pattern) => globMatch(pattern, url));
    return true;
  }

  function buildEnvelope({ method, url, headers, bodyBuffer, contentType }) {
    return {
      rid: uuid(),
      deviceId: state.identity.deviceId,
      method: method.toUpperCase(),
      url,
      headers,
      bodyMeta: {
        type: detectBodyType(contentType, bodyBuffer && bodyBuffer.byteLength > 0),
        truncated: false,
        fields: [],
      },
      client: {
        sdk: 'sdk-web',
        sdkVersion: '0.1.0',
        platform: 'web',
        os: navigator.userAgent,
        device: navigator.platform,
        page: location.href,
        ts: Date.now(),
      },
      tags: config.tags,
    };
  }

  function relayHeaders(envelope, contentType) {
    const headers = {
      [HEADERS.version]: String(PROTO_VERSION),
      [HEADERS.deviceId]: state.identity.deviceId,
      [HEADERS.deviceToken]: state.identity.deviceToken,
      [HEADERS.requestId]: envelope.rid,
      [HEADERS.envelope]: encodeEnvelope(envelope),
    };
    if (contentType) headers['Content-Type'] = contentType;
    return headers;
  }

  function handlePlatformError(response) {
    const errorCode = response.headers.get(HEADERS.errorCode);
    if (!errorCode) return false;
    if (errorCode === 'DEVICE_PENDING') state.status = 'pending';
    if (errorCode === 'DEVICE_DISABLED') state.status = 'disabled';
    state.failoverCount += 1;
    emit();
    return true;
  }

  function install() {
    if (installed) return controller;
    installed = true;
    originalFetch = window.fetch.bind(window);
    OriginalXHR = window.XMLHttpRequest;
    patchFetch();
    patchXhr();
    if (config.floatingBall && typeof document !== 'undefined') {
      panel = mountPanel(controller);
    }
    if (state.identity) startHeartbeat();
    else if (config.platform) connect().catch(() => {});
    return controller;
  }

  function patchFetch() {
    window.fetch = async (input, init = {}) => {
      const source = input instanceof Request ? input : new Request(input, init);
      if (!isActive() || !shouldCapture(source.url)) return originalFetch(input, init);
      try {
        const method = source.method;
        const contentType = source.headers.get('content-type') ?? '';
        const bodyBuffer = method === 'GET' || method === 'HEAD'
          ? undefined
          : await source.clone().arrayBuffer();
        const headers = Object.fromEntries(source.headers.entries());
        const envelope = buildEnvelope({ method, url: source.url, headers, bodyBuffer, contentType });
        const response = await originalFetch(`${state.identity.platform}${PATHS.relay}`, {
          method,
          headers: relayHeaders(envelope, contentType),
          body: bodyBuffer,
          cache: 'no-store',
        });
        if (handlePlatformError(response)) {
          return originalFetch(input instanceof Request ? input.clone() : input, init);
        }
        return response;
      } catch (error) {
        state.failoverCount += 1;
        emit();
        return originalFetch(input instanceof Request ? input.clone() : input, init);
      }
    };
  }

  function patchXhr() {
    const PatchedXHR = function () {
      const xhr = new OriginalXHR();
      let method = 'GET';
      let url = '';
      let async = true;
      const requestHeaders = {};
      const originalOpen = xhr.open;
      const originalSend = xhr.send;
      const originalSetHeader = xhr.setRequestHeader;
      const originalAbort = xhr.abort;

      xhr.open = function (nextMethod, nextUrl, nextAsync = true, ...rest) {
        method = nextMethod;
        url = new URL(nextUrl, location.href).href;
        async = nextAsync;
        return originalOpen.call(x, nextMethod, nextUrl, nextAsync, ...rest);
      };
      xhr.setRequestHeader = function (name, value) {
        requestHeaders[name] = value;
        return originalSetHeader.call(x, name, value);
      };
      xhr.send = function (body) {
        if (!isActive() || !shouldCapture(url)) return originalSend.call(x, body);
        let inner = new OriginalXHR();
        const relayUrl = `${state.identity.platform}${PATHS.relay}`;
        const contentType = requestHeaders['Content-Type'] ?? requestHeaders['content-type'] ?? '';
        const envelope = buildEnvelope({
          method,
          url,
          headers: requestHeaders,
          bodyBuffer: body instanceof ArrayBuffer ? body : undefined,
          contentType,
        });
        const relayHeaders = relayHeaders(envelope, contentType);
        const failoverToDirect = () => {
          inner = new OriginalXHR();
          originalOpen.call(inner, method, url, async);
          for (const [name, value] of Object.entries(requestHeaders)) originalSetHeader.call(inner, name, value);
          mirror(inner, xhr);
          originalSend.call(inner, body);
        };
        mirror(inner, xhr);
        originalOpen.call(inner, method, relayUrl, async);
        for (const [name, value] of Object.entries(relayHeaders)) originalSetHeader.call(inner, name, value);
        inner.addEventListener('loadend', () => {
          if (inner.getResponseHeader && inner.getResponseHeader(HEADERS.errorCode)) failoverToDirect();
        });
        try {
          originalSend.call(inner, body);
        } catch {
          failoverToDirect();
        }
      };
      xhr.abort = function () {
        return originalAbort.call(x);
      };
      return xhr;
    };
    window.XMLHttpRequest = PatchedXHR;
  }

  function restore() {
    if (!installed) return;
    window.fetch = originalFetch;
    window.XMLHttpRequest = OriginalXHR;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    document.getElementById('fetchproxy-host')?.remove();
    installed = false;
  }

  const controller = {
    connect,
    reregister,
    install,
    restore,
    getState,
    onStateChange: (listener) => listeners.push(listener),
    setEnabled(enabled) {
      state.enabled = enabled;
      emit();
    },
    setRules(key, rules) {
      state[key] = rules;
      emit();
    },
    openPanel() {
      panel?.render?.(getState());
    },
  };
  return controller;
}

function mirror(source, target) {
  const props = ['readyState', 'status', 'statusText', 'responseText', 'response', 'responseURL', 'responseType', 'withCredentials', 'timeout'];
  for (const prop of props) {
    Object.defineProperty(target, prop, {
      configurable: true,
      get: () => source[prop],
    });
  }
  target.getAllResponseHeaders = () => source.getAllResponseHeaders?.() ?? '';
  target.getResponseHeader = (name) => source.getResponseHeader?.(name) ?? null;
  target.abort = () => source.abort();
  const events = ['readystatechange', 'load', 'loadend', 'error', 'timeout', 'abort', 'progress'];
  for (const event of events) {
    source.addEventListener(event, (detail) => {
      target.dispatchEvent(new ProgressEvent(event, { ...detail }));
    });
  }
  if (source.upload && target.upload) {
    for (const event of ['progress', 'load', 'loadend', 'error', 'abort']) {
      source.upload.addEventListener(event, (detail) => {
        target.upload.dispatchEvent(new ProgressEvent(event, { ...detail }));
      });
    }
  }
}
