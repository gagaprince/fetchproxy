import { createProxyEngine, pickHeader } from '@fetch-tools/fetchproxy-core';

export function createUniappProxy(inputConfig = {}) {
  const uniApi = inputConfig.uni ?? globalThis.uni;
  if (!uniApi || typeof uniApi.request !== 'function') {
    throw new Error('当前环境不存在全局 uni.request，sdk-uniapp 只能在 UniApp 运行时使用');
  }

  const nativeRequest = uniApi.request.bind(uniApi);
  const storage = {
    getItem: (key) => uniApi.getStorageSync(key) || null,
    setItem: (key, value) => uniApi.setStorageSync(key, value),
    removeItem: (key) => uniApi.removeStorageSync(key),
  };

  const engine = createProxyEngine({
    config: inputConfig,
    sdk: { name: 'sdk-uniapp', version: '0.1.0' },
    storage,
    jsonRequest: ({ url, method, headers, body }) => new Promise((resolve, reject) => {
      nativeRequest({
        url,
        method,
        header: headers,
        data: body,
        success: (response) => resolve({
          statusCode: response.statusCode,
          getHeader: (name) => pickHeader(response.header, name),
          body: response.data,
        }),
        fail: reject,
      });
    }),
    fingerprint: () => {
      try {
        const info = uniApi.getSystemInfoSync?.() ?? {};
        return {
          os: info.platform ?? 'uniapp',
          deviceModel: info.model ?? '',
          userAgent: info.system ?? '',
          screen: info.screenWidth ? `${info.screenWidth}x${info.screenHeight}` : '',
          sdkVersion: info.SDKVersion ?? '',
        };
      } catch {
        return {};
      }
    },
    clientInfo: () => ({
      platform: 'uniapp',
      page: typeof globalThis.getCurrentPages === 'function'
        ? globalThis.getCurrentPages().slice(-1)[0]?.route ?? ''
        : '',
    }),
  });

  const hookedRequest = engine.createCallbackHook(nativeRequest);
  let installed = false;

  return {
    install() {
      if (installed) return this;
      uniApi.request = (...args) => hookedRequest(...args);
      installed = true;
      engine.bootstrap();
      return this;
    },
    restore() {
      if (!installed) return this;
      uniApi.request = nativeRequest;
      engine.stop();
      installed = false;
      return this;
    },
    connect: engine.connect,
    reregister: engine.reregister,
    getState: engine.getState,
    onStateChange: engine.onStateChange,
    setEnabled: engine.setEnabled,
    setRules: engine.setRules,
  };
}

export default createUniappProxy;
