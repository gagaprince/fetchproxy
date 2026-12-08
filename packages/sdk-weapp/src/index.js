import { createProxyEngine, pickHeader } from '@fetch-tools/fetchproxy-core';

export function createWeappProxy(inputConfig = {}) {
  const wxApi = inputConfig.wx ?? globalThis.wx;
  if (!wxApi || typeof wxApi.request !== 'function') {
    throw new Error('当前环境不存在全局 wx.request，sdk-weapp 只能在微信小程序运行时使用');
  }

  const nativeRequest = wxApi.request.bind(wxApi);
  const storage = {
    getItem: (key) => wxApi.getStorageSync(key) || null,
    setItem: (key, value) => wxApi.setStorageSync(key, value),
    removeItem: (key) => wxApi.removeStorageSync(key),
  };

  const engine = createProxyEngine({
    config: inputConfig,
    sdk: { name: 'sdk-weapp', version: '0.1.0' },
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
        const info = wxApi.getSystemInfoSync?.() ?? {};
        return {
          os: info.platform ?? 'weapp',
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
      platform: 'weapp',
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
      wxApi.request = (...args) => hookedRequest(...args);
      installed = true;
      engine.bootstrap();
      return this;
    },
    restore() {
      if (!installed) return this;
      wxApi.request = nativeRequest;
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

export default createWeappProxy;
