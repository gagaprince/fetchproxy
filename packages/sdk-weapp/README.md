# @fetch-tools/fetchproxy-sdk-weapp

FetchTools 微信小程序 SDK：hook `wx.request`，复用统一拦截层完成信封转发与兜底直连。

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-weapp
```

## 使用

```js
import { createWeappProxy } from '@fetch-tools/fetchproxy-sdk-weapp';

const fp = createWeappProxy({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-weapp', platform: 'weapp' },
});
fp.install();
```

在 `app.js` 入口尽早调用 `install()`，确保业务请求发出前完成 hook。完整接入步骤见仓库 `docs/06-usage.md`。

工程内拿不到全局 `wx` 时，可通过配置项 `wx` 显式传入微信 API 对象（需含 `request` 与同步 Storage 方法）。
