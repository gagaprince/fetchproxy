# @fetch-tools/fetchproxy-sdk-uniapp

FetchTools UniApp SDK：hook `uni.request`，一套代码覆盖 UniApp 多端（H5、App、各家小程序）的抓包接入。平台不可用时自动降级直连，不阻塞开发。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install @fetch-tools/fetchproxy-sdk-uniapp
```

## 重要：uni 对象需要显式传入

**CLI / Vite 工程（vue-cli、vite 构建的 uni-app 项目）中不存在全局 `uni`（`globalThis.uni` 为 `undefined`）**，直接初始化会抛出「当前环境不存在全局 uni.request」。请先从 `@dcloudio/uni-app` 导入 `uni`，通过配置项 `uni` 显式传入：

```js
import uni from '@dcloudio/uni-app';
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

const fp = createUniappProxy({
  uni, // 必填：显式传入 uni API，优先级高于全局 uni
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
  // registerCode: 'rc_xxxx', // 填注册码可注册即激活，免看板审批
  include: ['**/api/**'], // 可选，只拦截匹配的请求
});
fp.install();
```

> 部分工程的导入方式为 `import * as uni from '@dcloudio/uni-app'` 或从 `@dcloudio/uni-h5` 等端包导入，按工程实际情况选择，只要传入对象包含 `request` 与同步 Storage 方法（`getStorageSync` / `setStorageSync` / `removeStorageSync`）即可。

## HBuilderX 工程

HBuilderX 创建的工程里 `uni` 通常是全局对象，可以不传 `uni` 参数，SDK 内部会回退读取全局 `uni`：

```js
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

const fp = createUniappProxy({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
});
fp.install();
```

## 接入要点

- 在 `main.js` 入口、任何业务 `uni.request` 调用**之前**执行 `install()`；
- 微信小程序产物需在开发者工具勾选「详情 → 本地设置 → 不校验合法域名、TLS 版本以及 HTTPS 证书」；
- 拦截范围仅 `uni.request`（HTTP/HTTPS），`uploadFile`、`downloadFile`、WebSocket 暂不支持；
- 完整接入步骤、配置项与故障排查见[使用文档](https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md)。
