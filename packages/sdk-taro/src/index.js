import { createProxyEngine, pickHeader } from '@fetch-tools/fetchproxy-core';

export function createTaroProxy(inputConfig = {}) {
  const taro = inputConfig.Taro ?? inputConfig.taro ?? globalThis.Taro;
  if (!taro || typeof taro.request !== 'function') {
    throw new Error('当前环境不存在全局 Taro.request，sdk-taro 只能在 Taro 运行时使用');
  }

  const nativeRequest = taro.request.bind(taro);
  const storage = {
    getItem: (key) => taro.getStorageSync(key) || null,
    setItem: (key, value) => taro.setStorageSync(key, value),
    removeItem: (key) => taro.removeStorageSync(key),
  };

  const engine = createProxyEngine({
    config: inputConfig,
    sdk: { name: 'sdk-taro', version: '0.1.0' },
    storage,
    jsonRequest: async ({ url, method, headers, body }) => {
      const response = await nativeRequest({
        url,
        method,
        header: headers,
        data: body,
      });
      return {
        statusCode: response.statusCode,
        getHeader: (name) => pickHeader(response.header, name),
        body: response.data,
      };
    },
    fingerprint: () => {
      try {
        const info = taro.getSystemInfoSync?.() ?? {};
        return {
          os: info.platform ?? 'taro',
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
      platform: 'taro',
      page: typeof globalThis.getCurrentPages === 'function'
        ? globalThis.getCurrentPages().slice(-1)[0]?.route ?? ''
        : '',
    }),
  });

  const hookedRequest = engine.createPromiseHook(nativeRequest);
  let installed = false;

  return {
    install() {
      if (installed) return this;
      taro.request = (...args) => hookedRequest(...args);
      installed = true;
      engine.bootstrap();
      return this;
    },
    restore() {
      if (!installed) return this;
      taro.request = nativeRequest;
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

export default createTaroProxy;
