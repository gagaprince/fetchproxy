# @fetch-tools/fetchproxy-shared

FetchTools 跨端共享契约：Proto v1 协议常量、信封编解码、通配符匹配、请求体类型探测等纯函数，平台端与所有 SDK 共同依赖，不含任何运行时环境 API。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 协议文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/02-protocol.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 安装

```bash
npm install @fetch-tools/fetchproxy-shared
```

## 主要导出

- `PROTO_VERSION`、`PATHS`、`HEADERS`、`ERROR_CODES`：协议常量
- `encodeEnvelope` / `decodeEnvelope`：上报信封编解码
- `base64UrlEncode` / `base64UrlDecode`：纯 JS base64url 实现
- `matchUrl` / `globMatch`：Mock 规则 URL 通配匹配

通常不需要单独安装，接入任一 SDK 时会自动带入。
