# @fetch-tools/fetchproxy-sdk-taro

FetchTools Taro SDK：hook `Taro.request`，支持 Taro 多端工程（React / Vue，微信小程序 / H5 等）的抓包接入。平台不可用时自动降级直连，不阻塞开发。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-taro
```

## 重要：Taro 对象必须显式传入

**Taro 工程默认不存在全局 `Taro` 对象（`globalThis.Taro` 为 `undefined`）**，必须先 import 再通过配置项传入，否则 SDK 会抛出「当前环境不存在全局 Taro.request」。配置名同时支持大写 `Taro` 与小写 `taro`：

```js
import Taro from '@tarojs/taro';
import { createTaroProxy } from '@fetch-tools/fetchproxy-sdk-taro';

const fp = createTaroProxy({
  Taro, // 必填：显式传入 Taro API
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-taro', platform: 'taro' },
  // registerCode: 'rc_xxxx',
  include: ['**/api/**'],
});
fp.install();
```

## 接入要点

- 在应用入口（`app.tsx` / `app.ts` / `app.vue`）尽早调用 `install()`，保证早于任何业务 `Taro.request`，不要放在业务页面里；
- 传入对象需包含 `request` 与同步 Storage 方法（`getStorageSync` / `setStorageSync` / `removeStorageSync`）；
- hook 的是 Promise 风格 `Taro.request`，同时兼容 `success/fail/complete` 回调写法；
- 微信小程序产物需在开发者工具勾选「不校验合法域名、TLS 版本以及 HTTPS 证书」；
- 拦截范围仅 `Taro.request`（HTTP/HTTPS），`uploadFile`、`downloadFile`、WebSocket 暂不支持；
- React / Vue 完整入口示例、配置项与故障排查见[使用文档](https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md)。
