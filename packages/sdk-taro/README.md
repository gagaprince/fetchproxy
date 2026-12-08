# @fetch-tools/fetchproxy-sdk-taro

FetchTools Taro SDK：hook `Taro.request`，支持 Taro 多端工程的抓包接入。

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-taro
```

## 使用

```js
import { createTaroProxy } from '@fetch-tools/fetchproxy-sdk-taro';

const fp = createTaroProxy({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-taro', platform: 'taro' },
});
fp.install();
```

在 `app entry` 入口尽早调用 `install()`。完整接入步骤见仓库 `docs/06-usage.md`。
