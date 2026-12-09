# @fetch-tools/fetchproxy-sdk-web

FetchTools Web SDK：拦截浏览器 `fetch` 与 `XMLHttpRequest`，把业务请求改写为信封请求发往平台，并提供右下角悬浮球配置面板；平台不可用时自动降级直连。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-web
```

## 使用

```js
import { createFetchTools } from '@fetch-tools/fetchproxy-sdk-web';

const fp = createFetchTools({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-h5', platform: 'web' },
  include: ['**/api/**'], // 可选，只拦截匹配的请求
});
fp.install();
```

Vite/Webpack 工程建议改用对应的构建插件，dev 模式自动注入、生产构建零残留。
