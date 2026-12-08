import { HEADERS } from '@fetch-tools/fetchproxy-shared';
import { createProxyEngine } from '@fetch-tools/fetchproxy-core';
import { mountPanel } from './panel.js';

export function createFetchTools(inputConfig = {}) {
  const storage = {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  };

  const engine = createProxyEngine({
    config: inputConfig,
    sdk: { name: 'sdk-web', version: '0.1.0' },
    storage,
    jsonRequest: async ({ url, method, headers, body }) => {
      const response = await fetch(url, { method, headers, body, cache: 'no-store' });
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
        cache: 'no-store',
      });
      return {
        statusCode: response.status,
        getHeader: (name) => response.headers.get(name),
        raw: response,
      };
    },
    fingerprint: () => ({
      os: navigator.platform,
      deviceModel: navigator.userAgent.includes('Mobile') ? 'Mobile Browser' : 'Desktop Browser',
      userAgent: navigator.userAgent,
      screen: `${window.screen.width}x${window.screen.height}`,
    }),
    clientInfo: () => ({
      platform: 'web',
      os: navigator.userAgent,
      device: navigator.platform,
      page: location.href,
    }),
  });

  let installed = false;
  let originalFetch = null;
  let OriginalXHR = null;
  let panel = null;

  function install() {
    if (installed) return controller;
    installed = true;
    originalFetch = window.fetch.bind(window);
    OriginalXHR = window.XMLHttpRequest;
    patchFetch();
    patchXhr();
    if (inputConfig.floatingBall !== false && typeof document !== 'undefined') {
      panel = mountPanel(controller);
    }
    engine.bootstrap();
    return controller;
  }

  function patchFetch() {
    window.fetch = async (input, init = {}) => {
      const source = input instanceof Request ? input : new Request(input, init);
      const method = source.method;
      const contentType = source.headers.get('content-type') ?? '';
      const bodyBuffer = method === 'GET' || method === 'HEAD'
        ? undefined
        : await source.clone().arrayBuffer();
      return engine.dispatch(
        {
          method,
          url: source.url,
          headers: Object.fromEntries(source.headers.entries()),
          data: bodyBuffer,
          contentType,
        },
        () => originalFetch(input instanceof Request ? input.clone() : input, init),
      );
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
        return originalOpen.call(xhr, nextMethod, nextUrl, nextAsync, ...rest);
      };
      xhr.setRequestHeader = function (name, value) {
        requestHeaders[name] = value;
        return originalSetHeader.call(xhr, name, value);
      };
      xhr.send = function (body) {
        if (!engine.shouldIntercept(url)) return originalSend.call(xhr, body);
        let inner = new OriginalXHR();
        const relay = engine.buildRelayRequest({
          method,
          url,
          headers: requestHeaders,
          data: body instanceof ArrayBuffer ? body : undefined,
          contentType: requestHeaders['Content-Type'] ?? requestHeaders['content-type'] ?? '',
        });
        const failoverToDirect = () => {
          inner = new OriginalXHR();
          originalOpen.call(inner, method, url, async);
          for (const [name, value] of Object.entries(requestHeaders)) originalSetHeader.call(inner, name, value);
          mirror(inner, xhr);
          originalSend.call(inner, body);
        };
        mirror(inner, xhr);
        originalOpen.call(inner, relay.method, relay.url, async);
        for (const [name, value] of Object.entries(relay.headers)) originalSetHeader.call(inner, name, value);
        inner.addEventListener('loadend', () => {
          if (!inner.getResponseHeader) return;
          const errorCode = inner.getResponseHeader(HEADERS.errorCode);
          if (errorCode) {
            engine.notifyPlatformError(errorCode);
            failoverToDirect();
          }
        });
        try {
          originalSend.call(inner, relay.body);
        } catch {
          engine.notifyFailover();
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
    engine.stop();
    document.getElementById('fetch-tools-host')?.remove();
    installed = false;
  }

  const controller = {
    connect: engine.connect,
    reregister: engine.reregister,
    install,
    restore,
    getState: engine.getState,
    onStateChange: engine.onStateChange,
    setEnabled: engine.setEnabled,
    setRules: engine.setRules,
    openPanel() {
      panel?.render?.(engine.getState());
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
