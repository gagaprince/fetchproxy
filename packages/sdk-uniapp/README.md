# @fetch-tools/fetchproxy-sdk-uniapp

FetchTools UniApp SDK：hook `uni.request`，一套代码覆盖 UniApp 多端（H5、App、各家小程序）的抓包接入。

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-uniapp
```

## 使用

```js
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

const fp = createUniappProxy({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
});
fp.install();
```

在 `main.js` 入口尽早调用 `install()`。完整接入步骤见仓库 `docs/06-usage.md`。
