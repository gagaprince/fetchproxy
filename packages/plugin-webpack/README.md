# @fetch-tools/fetchproxy-plugin-webpack

FetchTools Webpack 5 插件：dev 模式通过虚拟入口自动注入 Web SDK 并打开悬浮球，生产构建零残留。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install -D @fetch-tools/fetchproxy-plugin-webpack
```

## 使用

```js
const { FetchToolsWebpackPlugin } = require('@fetch-tools/fetchproxy-plugin-webpack');

module.exports = {
  mode: 'development',
  plugins: [
    new FetchToolsWebpackPlugin({
      platform: 'http://192.168.1.20:8200',
      app: { name: 'my-h5', platform: 'web' },
    }),
  ],
};
```

要求 Webpack >= 5，仅在 `mode: 'development'` 下生效。完整配置项见[使用文档](https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md)。
