# @fetch-tools/fetchproxy-plugin-vite

FetchTools Vite 插件：dev 模式自动注入 Web SDK 并打开悬浮球，生产构建零残留，无需业务代码手工初始化。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install -D @fetch-tools/fetchproxy-plugin-vite
```

## 使用

```js
import { fetchTools } from '@fetch-tools/fetchproxy-plugin-vite';

export default {
  plugins: [
    fetchTools({
      platform: 'http://192.168.1.20:8200',
      app: { name: 'my-h5', platform: 'web' },
    }),
  ],
};
```

要求 Vite >= 5，完整配置项见[使用文档](https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md)。
