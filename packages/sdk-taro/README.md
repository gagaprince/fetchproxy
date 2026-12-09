# @fetch-tools/fetchproxy-sdk-taro

FetchTools Taro SDK：hook `Taro.request`，支持 Taro 多端工程的抓包接入。

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-taro
```

## 使用

Taro 工程默认没有全局 `Taro` 对象，必须显式 import 后传入：

```js
import Taro from '@tarojs/taro';
import { createTaroProxy } from '@fetch-tools/fetchproxy-sdk-taro';

const fp = createTaroProxy({
  Taro, // 必填：显式传入 Taro API（也支持小写 taro 配置名）
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-taro', platform: 'taro' },
});
fp.install();
```

在应用入口（`app.tsx` / `app.ts` / `app.vue`）尽早调用 `install()`，保证早于任何业务 `Taro.request`。完整接入步骤（含 React / Vue 示例）见仓库 `docs/06-usage.md`。
