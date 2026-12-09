# @fetch-tools/fetchproxy-core

FetchTools 统一拦截层。封装设备身份持久化、注册/心跳、信封构造、平台转发与失败兜底直连逻辑，各端 SDK（Web、微信小程序、UniApp、Taro）只负责 hook 对应平台的请求 API，拦截后的处理全部复用本包。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- SDK 架构文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/04-sdks.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install @fetch-tools/fetchproxy-core
```

## 说明

核心入口为 `createProxyEngine(options)`，业务侧一般使用上层 SDK 而非直接调用本包。新增端接入时，只需把平台请求 API 适配到 engine 即可。
